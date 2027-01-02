/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

#include "simulationRunner.hpp"
#include "engineProtocol.pb.h"
#include "computeClock.hpp"
#include "dependencyGraph.hpp"
#include "duringRunStabilityMonitor.hpp"
#include "messageArgumentsProtocol.hpp"
#include "executionBackend.hpp"
#include "executionPlan.hpp"
#include "partitionPlan.hpp"
#include "partitionRuntime.hpp"
#include "projectContainer.hpp"
#include "providerRuntime.hpp"
#include "resultWriter.hpp"
#include "sensitivities.hpp"
#include "taskExecutor.hpp"
#include "wholeModelIntegration.hpp"
#include "eventLocation.hpp"
#include "fittedParts.hpp"
#include "jacobianAssembly.hpp"
#include "instantSystem.hpp"
#include "indexReduction.hpp"
#include "modelValidator.hpp"
#include "stabilityAnalysis.hpp"
#include "konjugate/integrators/dormandPrince54.hpp"
#include "konjugate/integrators/tsit5.hpp"
#include "konjugate/integrators/events.hpp"
#include "konjugate/integrators/resets.hpp"
#include "konjugate/integrators/rodas4.hpp"
#include "konjugate/integrators/rodas5p.hpp"
#include "konjugate/integrators/rungeKutta4.hpp"
#include <boost/property_tree/json_parser.hpp>
#include <algorithm>
#include <atomic>
#include <exception>
#include <array>
#include <bit>
#include <chrono>
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <cmath>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <map>
#include <future>
#include <memory>
#include <mutex>
#include <numeric>
#include <functional>
#include <limits>
#include <optional>
#include <openssl/evp.h>
#include <random>
#include <set>
#include <sstream>
#include <stdexcept>
#include <thread>
#include <unordered_map>
#include <unordered_set>
#include <vector>

// The per-step functions of every run start on a cache line of their own, as executionPlan.cpp's do, so code added elsewhere in the engine
// never moves their loops across fetch boundaries (2-3% on node-by-node Lotka-Volterra from layout alone, measured 2026-12-31).
#if defined(__GNUC__) || defined(__clang__)
#define KONJUGATE_HOT_PATH __attribute__((aligned(64)))
#else
#define KONJUGATE_HOT_PATH
#endif
#ifdef __EMSCRIPTEN__
#include <emscripten.h>
#endif

namespace konjugate {
namespace {
void writeFramedEvent(std::ostream& output, const protocol::EngineEvent& event) {
    const auto size = event.ByteSizeLong();
    if (size > 0xffffffffu) throw std::runtime_error("The protocol event is too large.");
    const unsigned char header[4] = {
        static_cast<unsigned char>((size >> 24) & 0xff), static_cast<unsigned char>((size >> 16) & 0xff),
        static_cast<unsigned char>((size >> 8) & 0xff), static_cast<unsigned char>(size & 0xff)
    };
    output.write(reinterpret_cast<const char*>(header), sizeof(header));
    if (!event.SerializeToOstream(&output)) throw std::runtime_error("Could not serialize the protocol event.");
    output.flush();
}
using Values = StateValues;
// `parts`: each recorded part's value at the sample (recordedParts), empty where none were worked out.
struct Sample { double time; Values states; Values parts; };
// Each entry pairs a computational-node-provider-owning node's id with that provider instance's
// opaque checkpoint() payload. Empty for a plan with no computational-node providers.
using ProviderCheckpointStates = std::vector<std::pair<EntityId, std::vector<std::byte>>>;
// The entries of a stiff method's stage matrix with this pattern (makeStiffSystem's: each integrated state's row, the states it reads that
// are integrated, and its diagonal).
std::size_t stagePatternEntries(const std::vector<std::vector<std::size_t>>& reads, const std::vector<unsigned char>& integrated) {
    std::size_t entries = 0;
    for (std::size_t state = 0; state < integrated.size(); ++state) {
        if (!integrated[state]) continue;
        bool diagonal = false;
        if (state < reads.size()) {
            for (const auto read : reads[state]) {
                if (read >= integrated.size() || !integrated[read]) continue;
                ++entries;
                if (read == state) diagonal = true;
            }
        }
        if (!diagonal) ++entries;
    }
    return entries;
}

// A plan whose stage values form a ring keeps what its solves start from in its instant system (InstantSystem::kept): each run gets one
// of its own, so two runs sharing a compiled plan never share it. Every other plan is used as it is.
std::shared_ptr<const ExecutionPlan> withOwnInstantSystem(std::shared_ptr<const ExecutionPlan> plan) {
    if (!plan || !plan->instantSystem) return plan;
    auto own = std::make_shared<ExecutionPlan>(*plan);
    own->instantSystem = freshInstantSystem(*plan->instantSystem);
    return own;
}
// The events an adaptive or stiff step is given when version 2 programs remember something from step to step: the switching conditions'
// (or none), and after each step the method accepts, the programs advanced (docs/proposals/programSdkV2.md, How the engine calls a
// program): whether their memory changed, so the next step's first stage is evaluated again rather than reused. A step rejected, or
// taken again to land on an event, never reaches accepted().
template <typename Inner, typename Accepted>
struct ProgramStepEvents {
    Inner& inner;
    Accepted onAccepted;
    // The inner events' latches, which BDF reads (latchesOf); none for an inner that has none.
    const std::vector<double>& latches = latchesFor(inner);
    static const std::vector<double>& latchesFor(const Inner& events) {
        if constexpr (requires { events.latches; }) return events.latches;
        else {
            static const std::vector<double> none;
            return none;
        }
    }
    bool active() const { return inner.active(); }
    void beginStep(double time, const std::vector<double>& states) { inner.beginStep(time, states); }
    template <typename At>
    bool locate(double from, double to, At&& at, double& when) { return inner.locate(from, to, std::forward<At>(at), when); }
    void fire(double time) { inner.fire(time); }
    bool accepted(double time, double step, const std::vector<double>& states) { return onAccepted(time, step, states); }
    bool reset(double time, std::vector<double>& states) { return integrators::resetAtEvent(inner, time, states); }
    // Where the model jumps with no event located (events.hpp, restartAt): set in the mass-matrix form, which finds its algebraic states
    // again there; none otherwise.
    std::function<bool(double, std::vector<double>&)> onRestart{};
    bool restarting(double time, std::vector<double>& states) { return onRestart ? onRestart(time, states) : false; }
};

// The switching conditions a whole-model step is given when a relationship array's members share functions (recommendation 20): forwarded
// as they are, with where each event's flips start in `fired` marked in `segments`, and where those its location found by probing a reset's
// condition near the step's start begin (Switching::locate lists them after the rest), so the result can list the expanded model's
// functions in the order it would. Only such a model is given it: every other steps exactly as it did.
template <typename Inner>
struct FlatOrderEvents {
    Inner& inner;
    std::vector<std::size_t>& segments;
    const std::vector<double>& latches = inner.latches;
    std::vector<std::size_t>& flipping = inner.flipping;
    // Each reset condition's function waiting, at the last location's start, to move away from zero; the states at its step's end.
    std::vector<unsigned char> probing;
    std::vector<double> endPoint;
    std::vector<double> endValues;
    double endTime = 0;
    bool active() const { return inner.active(); }
    void beginStep(double time, const std::vector<double>& states) { inner.beginStep(time, states); }
    template <typename At>
    bool locate(double from, double to, At&& at, double& when) {
        endPoint.clear();
        probing.assign(inner.armed.size(), 0);
        bool any = false;
        for (std::size_t index = 0; index < inner.resetArming.size(); ++index) {
            if (inner.resetArming[index] && !inner.armed[index]) probing[index] = 1, any = true;
        }
        if (!any) return inner.locate(from, to, std::forward<At>(at), when);
        bool first = true;
        return inner.locate(from, to, [&](double time, std::vector<double>& out) {
            at(time, out);
            if (first) {
                first = false;
                endTime = time;
                endPoint = out;
            }
        }, when);
    }
    void fire(double time) {
        segments.push_back(inner.fired.size());
        // The flips its probing found come after the rest: each one that agrees with its latch at the step's end.
        std::size_t lead = inner.flipping.size();
        if (!endPoint.empty() && std::any_of(inner.flipping.begin(), inner.flipping.end(), [&](std::size_t index) { return index < probing.size() && probing[index]; })) {
            inner.evaluate(endTime, endPoint, endValues);
            lead = 0;
            while (lead < inner.flipping.size() && inner.disagrees(inner.flipping[lead], endValues[inner.flipping[lead]])) ++lead;
        }
        endPoint.clear();
        if (lead < inner.flipping.size()) segments.push_back(inner.fired.size() + lead);
        inner.fire(time);
    }
};

// The events a whole-model step is given when the model has resets (docs/proposals/resetAtEvent.md): the switching conditions', which
// include every comparison of every reset's condition, and after a step that landed on an event is accepted, the resets that fire there,
// applied to the states (`onReset`, whether one changed them).
template <typename Inner, typename Reset>
struct ResettingEvents {
    Inner& inner;
    Reset onReset;
    const std::vector<double>& latches = inner.latches;
    bool active() const { return inner.active(); }
    void beginStep(double time, const std::vector<double>& states) { inner.beginStep(time, states); }
    template <typename At>
    bool locate(double from, double to, At&& at, double& when) { return inner.locate(from, to, std::forward<At>(at), when); }
    void fire(double time) { inner.fire(time); }
    bool reset(double time, std::vector<double>& states) { return onReset(time, states); }
};

// The events a whole-model step is given when the model has nodes with events (an FMU integrated by Konjugate, docs/proposals/modelExchange.md,
// stage 2): the switching conditions' (each FMU's event indicators among them, g = z, located as every condition is); an FMU's event of its
// own put at the instant it happens -- a step event pending, or a time event already due, at the step's very start; its next time event,
// exactly at its time, unless a condition changes before it -- and at every event the instant (`instant`): the FMUs' event updates and the
// resets that fire there, in rounds (Simulation::applyInstant). Where each event was located, on the step's interpolant, is kept in
// `located` (`locatedAt` its time) for an FMU whose indicator the step retaken to land there leaves a rounding on the side it left.
// Once the conditions chatter (`chattering`), an internal step's start reads them as they stand there: an FMU indicator (from
// `firstIndicator` on) that has changed side by then is an event there, put in `chatterFlips` for the instant, not a change the FMU never sees.
template <typename Inner, typename Timed, typename Instant>
struct ExchangeEvents {
    Inner& inner;
    Timed timed;
    Instant instant;
    std::vector<double>& located;
    double& locatedAt;
    const bool& chattering;
    std::vector<std::size_t>& chatterFlips;
    std::size_t firstIndicator;
    const std::vector<double>& latches = inner.latches;
    // The conditions changing at the event located, for the events around these (SensitivityStepEvents): none at an FMU's own event.
    std::vector<std::size_t>& flipping = inner.flipping;
    std::vector<double> before{};
    bool active() const { return true; }
    void beginStep(double time, const std::vector<double>& states) {
        if (!chattering || firstIndicator >= latches.size()) {
            inner.beginStep(time, states);
            return;
        }
        before.assign(latches.begin() + static_cast<std::ptrdiff_t>(firstIndicator), latches.end());
        inner.beginStep(time, states);
        for (std::size_t index = firstIndicator; index < latches.size(); ++index) {
            if (latches[index] != before[index - firstIndicator]) chatterFlips.push_back(index);
        }
    }
    template <typename At>
    bool locate(double from, double to, At&& at, double& when) {
        if (!chatterFlips.empty()) {
            inner.flipping.clear();
            when = from;
            return true;
        }
        double own = 0.0;
        const bool hasOwn = timed(from, to, own);
        if (hasOwn && !(own > from)) {
            inner.flipping.clear();
            when = from;
            return true;
        }
        const double until = hasOwn ? own : to;
        if (inner.active() && inner.locate(from, until, at, when)) {
            located.clear();
            at(when, located);
            locatedAt = when;
            return true;
        }
        if (!hasOwn) return false;
        inner.flipping.clear();
        when = own;
        return true;
    }
    void fire(double time) { inner.fire(time); }
    bool reset(double time, std::vector<double>& states) { return instant(time, states); }
};

// The events a step is given when the run works out its sensitivities (sensitivities.hpp): the switching conditions' (or none), forwarded
// as they are, and around them what the sensitivities need to see -- each event fired with the latches before it, each accepted step
// (and a stiff step's stages) -- none of which changes what the step does: accepted() says nothing changed, as having no hook does.
template <typename Inner, typename Fired, typename Accepted, typename Stages>
struct SensitivityStepEvents {
    Inner& inner;
    Fired onFired;
    Accepted onAccepted;
    Stages onStages;
    // The inner events' latches, which BDF reads (latchesOf); none for an inner that has none.
    const std::vector<double>& latches = ProgramStepEvents<Inner, Accepted>::latchesFor(inner);
    bool active() const { return inner.active(); }
    void beginStep(double time, const std::vector<double>& states) { inner.beginStep(time, states); }
    template <typename At>
    bool locate(double from, double to, At&& at, double& when) { return inner.locate(from, to, std::forward<At>(at), when); }
    void fire(double time) {
        if constexpr (requires { inner.flipping; inner.latches; }) {
            const auto flipping = inner.flipping;
            const auto before = inner.latches;
            inner.fire(time);
            onFired(time, flipping, before);
        } else {
            inner.fire(time);
        }
    }
    // Whether what the next step reads changed: only when the accepted step was projected onto derived conditions (index reduction), as a
    // run without sensitivities says it; a program's memory changing is not said here, as it never was.
    bool accepted(double time, double step, const std::vector<double>& states) {
        if constexpr (std::is_same_v<decltype(onAccepted(time, step, states)), bool>) return onAccepted(time, step, states);
        else {
            onAccepted(time, step, states);
            return false;
        }
    }
    void acceptedRosenbrock(double time, double step, double endStage, const std::vector<double>& states,
                            const std::vector<const std::vector<double>*>& k) {
        onStages(time, step, endStage, states, k);
    }
    // The inner events' instant, when they have one (ExchangeEvents: the FMUs' event updates); false, as having none is, otherwise.
    bool reset(double time, std::vector<double>& states) { return integrators::resetAtEvent(inner, time, states); }
};

// BDF's: the inner events forwarded, as SensitivityStepEvents does, and what BDF does to its table, for the sensitivities' own
// (bdf.hpp's table hooks).
template <typename Inner, typename Fired, typename Table>
struct BdfSensitivityEvents {
    Inner& inner;
    Fired onFired;
    Table table;
    const std::vector<double>& latches = ProgramStepEvents<Inner, Fired>::latchesFor(inner);
    bool active() const { return inner.active(); }
    void beginStep(double time, const std::vector<double>& states) { inner.beginStep(time, states); }
    template <typename At>
    bool locate(double from, double to, At&& at, double& when) { return inner.locate(from, to, std::forward<At>(at), when); }
    void fire(double time) {
        if constexpr (requires { inner.flipping; inner.latches; }) {
            const auto flipping = inner.flipping;
            const auto before = inner.latches;
            inner.fire(time);
            onFired(time, flipping, before);
        } else {
            inner.fire(time);
        }
    }
    void bdfTableStarted(double time, const std::vector<double>& states, double step) { table.started(time, states, step); }
    void bdfTableRescaled(std::size_t order, double factor) { table.rescaled(order, factor); }
    void bdfStepAccepted(double evaluation, double end, double step, std::size_t order, const std::vector<double>& states, bool predicted) {
        table.accepted(evaluation, end, step, order, states, predicted);
    }
    // Nodes with events completing their integrator step after each accepted one (ProgramStepEvents' part), when the model has them.
    std::function<bool(double, double, const std::vector<double>&)> advance;
    bool accepted(double time, double step, const std::vector<double>& states) { return advance ? advance(time, step, states) : false; }
    // The mass-matrix form's hooks, as a run without sensitivities is given them: the algebraic states found again at an event's instant
    // (ResettingEvents' part) and where the model jumps with no event (ProgramStepEvents::onRestart).
    std::function<bool(double, std::vector<double>&)> onReset{};
    std::function<bool(double, std::vector<double>&)> onRestart{};
    bool restarting(double time, std::vector<double>& states) { return onRestart ? onRestart(time, states) : false; }
    bool reset(double time, std::vector<double>& states) { return onReset ? onReset(time, states) : integrators::resetAtEvent(inner, time, states); }
};

// A version 2 program's memory in a result's checkpoint (protocol ProgramMemory), and back: reals as doubles, integers and flags as
// integers, a random stream's seed and counter as words.
void encodeProgramMemory(const ProgramMemoryState& memory, protocol::ProgramMemory& encoded) {
    encoded.set_owner_id(memory.owner);
    encoded.set_owner_kind(static_cast<protocol::ProgramMemory::OwnerKind>(memory.ownerKind));
    encoded.set_layout(memory.layout);
    for (const auto& field : memory.fields) {
        auto* item = encoded.add_fields();
        item->set_name(field.name);
        item->set_type(static_cast<protocol::ProgramMemoryField::Type>(field.type));
        for (const auto word : field.words) {
            if (field.type == 0 || field.type == 3) item->add_reals(std::bit_cast<double>(word));
            else if (field.type == 1 || field.type == 2) item->add_integers(std::bit_cast<std::int64_t>(word));
            else item->add_words(word);
        }
    }
}

ProgramMemoryState decodeProgramMemory(const protocol::ProgramMemory& encoded) {
    ProgramMemoryState memory;
    memory.owner = encoded.owner_id();
    memory.ownerKind = static_cast<std::uint8_t>(encoded.owner_kind());
    memory.layout = encoded.layout();
    for (const auto& item : encoded.fields()) {
        ProgramMemoryField field;
        field.name = std::string(item.name());
        field.type = static_cast<std::uint8_t>(item.type());
        for (const auto value : item.reals()) field.words.push_back(std::bit_cast<std::uint64_t>(value));
        for (const auto value : item.integers()) field.words.push_back(std::bit_cast<std::uint64_t>(value));
        for (const auto value : item.words()) field.words.push_back(value);
        memory.fields.push_back(std::move(field));
    }
    return memory;
}

// startCheckpoint.programMemory: the same shape as JSON ({ ownerId, ownerKind, layout, fields: [{ name, type, reals, integers, words }] }),
// 64-bit integers and words as decimal strings so no digit is lost.
std::vector<ProgramMemoryState> programMemoryFromJson(const boost::property_tree::ptree& tree) {
    std::vector<ProgramMemoryState> memories;
    for (const auto& [unused, entry] : tree) {
        static_cast<void>(unused);
        ProgramMemoryState memory;
        memory.owner = entry.get<EntityId>("ownerId");
        memory.ownerKind = static_cast<std::uint8_t>(entry.get<unsigned>("ownerKind", 0));
        memory.layout = std::stoull(entry.get<std::string>("layout", "0"));
        if (const auto fields = entry.get_child_optional("fields")) for (const auto& [unusedField, item] : *fields) {
            static_cast<void>(unusedField);
            ProgramMemoryField field;
            field.name = item.get<std::string>("name");
            field.type = static_cast<std::uint8_t>(item.get<unsigned>("type", 0));
            if (const auto reals = item.get_child_optional("reals")) for (const auto& value : *reals) field.words.push_back(std::bit_cast<std::uint64_t>(value.second.get_value<double>()));
            if (const auto integers = item.get_child_optional("integers")) for (const auto& value : *integers) field.words.push_back(std::bit_cast<std::uint64_t>(std::stoll(value.second.get_value<std::string>())));
            if (const auto words = item.get_child_optional("words")) for (const auto& value : *words) field.words.push_back(std::stoull(value.second.get_value<std::string>()));
            memory.fields.push_back(std::move(field));
        }
        memories.push_back(std::move(memory));
    }
    return memories;
}

// `solverKind` is the method that made it, empty for this run's own; `solverState` its hidden state (solver_state), empty for none.
// `programMemory`: every version 2 program's memory, kept by the engine (docs/proposals/programSdkV2.md, Automatic memory checkpoints).
struct Checkpoint {
    std::string uuid;
    double time;
    Values states;
    ProviderCheckpointStates providerStates;
    std::string solverState;
    std::string solverKind;
    std::vector<ProgramMemoryState> programMemory;
    // What the update phase started from at `time` (Simulation::settledFrom), in settledFromIndexes' order; empty for a model with none.
    Values settledFrom;
};

// About how many bytes a checkpoint takes in a result: its states, its method's state, its providers' and programs' memory. Its uuid
// counted as 36 characters whether or not it has one yet (a growing result's are given theirs as it is written), so a run is spaced the
// same in either result version.
std::size_t checkpointBytes(const Checkpoint& checkpoint, std::size_t defaultSolverKindBytes = 0) {
    const std::size_t solverKindBytes = checkpoint.solverKind.empty() ? defaultSolverKindBytes : checkpoint.solverKind.size();
    std::size_t bytes = 64 + 36 + solverKindBytes + checkpoint.solverState.size() +
        8 * (checkpoint.states.size() + checkpoint.settledFrom.size());
    for (const auto& provider : checkpoint.providerStates) bytes += 16 + provider.second.size();
    for (const auto& memory : checkpoint.programMemory) {
        bytes += 32;
        for (const auto& field : memory.fields) bytes += 16 + field.name.size() + 8 * field.words.size();
    }
    return bytes;
}
enum class PacingMode { fastest, realTime, limitedRatio };
enum class RunState { running, paused, stopped };
struct Pacing { PacingMode mode = PacingMode::fastest; double ratio = 1; };
struct RunControl {
    Pacing pacing;
    RunState executionState = RunState::running;
    EntityValues parameterValues;
    // Appended to, never overwritten -- see ParameterSchedule's own doc comment for why more than
    // one schedule per parameter is expected (a later intervention layered onto an earlier one).
    std::vector<ParameterSchedule> activeSchedules;
    // Every parameter change applied so far, in order, with the simulation time of the step it took effect at; written into the
    // result (protocol::Intervention) so the record of how the controls were moved is kept with it.
    std::vector<std::pair<double, protocol::EngineCommand>> interventions;
    // Commands held until the run reaches their apply_at time, in the order they are to be carried out (by time, then arrival).
    std::vector<protocol::EngineCommand> held;
    // Euler, node by node: the plan's stepSharedTerms' values at this global step's start, or null (recommendation 20).
    const std::vector<double>* stepSharedValues = nullptr;
};
struct ControlInbox {
    std::mutex mutex;
    std::vector<protocol::EngineCommand> commands;
    std::string error;
    // A session waits on this for its next command (a run polls instead); `ended` is set when the stream closes.
    std::condition_variable ready;
    bool ended = false;
};
struct ExecutionSettings {
    ExecutionBackend requestedBackend = ExecutionBackend::automatic;
    ExecutionBackend backend = ExecutionBackend::serial;
    std::size_t workerThreads = 1;
    std::size_t estimatedOperationsPerSynchronization = 0;
    std::size_t automaticParallelThreshold = 128;
};
struct NodeRuntimeMetrics {
    std::uint64_t invocations = 0;
    std::uint64_t executedSubsteps = 0;
    std::uint64_t evaluatedContributions = 0;
    std::uint64_t computeNanoseconds = 0;
};

EntityId entityIdValue(const boost::property_tree::ptree& tree, const std::string& key) {
    const auto text = tree.get<std::string>(key, "");
    std::size_t consumed = 0;
    const auto result = std::stoull(text, &consumed);
    if (!result || result > 9007199254740991ULL || consumed != text.size()) {
        throw std::runtime_error("Model ids must be positive safe integers.");
    }
    return result;
}

// A restart checkpoint is plain JSON, which has no native bytes type, so a computational-node
// provider's opaque checkpoint payload travels as base64 text -- same convention already used for
// the encrypted-project container header in projectContainer.cpp, though that helper is
// fixed-size-only and local to a different translation unit, hence this small counterpart.
std::vector<std::byte> decodeBase64Bytes(const std::string& encoded) {
    if (encoded.empty()) return {};
    if (encoded.size() % 4) {
        throw std::runtime_error("A computational-node provider checkpoint payload is not valid base64.");
    }
    std::vector<unsigned char> decoded(encoded.size() / 4 * 3);
    const auto size = EVP_DecodeBlock(decoded.data(), reinterpret_cast<const unsigned char*>(encoded.data()),
        static_cast<int>(encoded.size()));
    if (size < 0) throw std::runtime_error("A computational-node provider checkpoint payload is not valid base64.");
    std::size_t actual = static_cast<std::size_t>(size);
    if (encoded.ends_with("==")) actual -= 2;
    else if (encoded.ends_with("=")) actual -= 1;
    decoded.resize(actual);
    std::vector<std::byte> bytes(decoded.size());
    std::transform(decoded.begin(), decoded.end(), bytes.begin(),
        [](unsigned char byte) { return static_cast<std::byte>(byte); });
    return bytes;
}

// The same, for a method's solver_state, which the engine keeps as a byte string.
std::string decodeBase64Text(const std::string& encoded) {
    const auto bytes = decodeBase64Bytes(encoded);
    return std::string(reinterpret_cast<const char*>(bytes.data()), bytes.size());
}

PacingMode pacingModeFromString(const std::string& value) {
    if (value == "fastest") return PacingMode::fastest;
    if (value == "realTime") return PacingMode::realTime;
    if (value == "limitedRatio") return PacingMode::limitedRatio;
    throw std::runtime_error("Pacing mode must be fastest, realTime, or limitedRatio.");
}

std::string_view pacingModeName(PacingMode value) noexcept {
    switch (value) {
        case PacingMode::fastest: return "fastest";
        case PacingMode::realTime: return "realTime";
        case PacingMode::limitedRatio: return "limitedRatio";
    }
    return "fastest";
}

std::string createUuid() {
    static thread_local std::mt19937_64 generator(std::random_device{}());
    std::uniform_int_distribution<unsigned int> octet(0, 255);
    unsigned int bytes[16];
    for (auto& byte : bytes) byte = octet(generator);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    std::ostringstream value;
    value << std::hex << std::setfill('0');
    for (std::size_t index = 0; index < 16; ++index) {
        if (index == 4 || index == 6 || index == 8 || index == 10) value << '-';
        value << std::setw(2) << bytes[index];
    }
    return value.str();
}

std::string escape(const std::string& input) {
    std::string output;
    for (const char character : input) {
        if (character == '\\' || character == '"') output += '\\';
        output += character;
    }
    return output;
}

// The plugins' programs a run runs (docs/proposals/solverPlugins.md, recommendation 6), as the `plugins` of its result's metadata: each
// distinct program once, with its plugin, the plugin's version, its provider, the SHA-256 of the program as the engine was given it (the
// entry file's bytes for a plugin's resolved entry, `sourceIsEntryPath`, as on the desktop; its text otherwise) and what in the model runs it;
// a part running as its fitted version runs none.
// Read from the resolved model, which keeps a plugin reference's pluginId, pluginVersion and providerId beside the program's path, so
// the hash is of what is about to run. Empty when the run runs none, so a result without plugins says what it always said.
std::string pluginProgramsJson(const boost::property_tree::ptree& document) {
    struct Program {
        std::string pluginId, pluginVersion, providerId, sha256;
        std::vector<std::string> usedBy;
    };
    std::vector<Program> programs;
    const auto hashOf = [](const std::string& source, bool entryPath) {
        std::error_code error;
        const std::filesystem::path path(std::u8string(source.begin(), source.end()));
        if (entryPath && source.find('\n') == std::string::npos && !source.empty() && std::filesystem::is_regular_file(path, error)) {
            std::ifstream stream(path, std::ios::binary);
            const std::string bytes{std::istreambuf_iterator<char>(stream), std::istreambuf_iterator<char>()};
            if (stream.good() || stream.eof()) return sha256Hex(bytes);
        }
        return sha256Hex(source);
    };
    const auto note = [&](const boost::property_tree::ptree& holder, const std::string& usedBy) {
        const auto implementation = holder.get_child_optional("implementation");
        if (!implementation) return;
        const auto pluginId = implementation->get<std::string>("pluginId", "");
        // A part running as its fitted version runs no program: the plugin is never loaded (docs/proposals/fittedParts.md).
        if (pluginId.empty() || fittedInUse(*implementation)) return;
        Program program{pluginId, implementation->get<std::string>("pluginVersion", ""), implementation->get<std::string>("providerId", ""),
                        hashOf(implementation->get<std::string>("source", ""), implementation->get<bool>("sourceIsEntryPath", false)), {}};
        const auto same = std::find_if(programs.begin(), programs.end(), [&](const Program& kept) {
            return kept.pluginId == program.pluginId && kept.pluginVersion == program.pluginVersion && kept.providerId == program.providerId && kept.sha256 == program.sha256;
        });
        (same == programs.end() ? programs.emplace_back(std::move(program)) : *same).usedBy.push_back(usedBy);
    };
    std::set<std::string> disabledNodes;
    if (const auto nodes = document.get_child_optional("nodes")) {
        for (const auto& [unused, node] : *nodes) {
            const auto id = node.get<std::string>("id", "");
            if (!node.get<bool>("enabled", true)) { disabledNodes.insert(id); continue; }
            note(node, "{\"kind\":\"node\",\"id\":" + id + "}");
            if (const auto terms = node.get_child_optional("sourceTerms")) {
                for (const auto& [unusedTerm, term] : *terms) note(term, "{\"kind\":\"sourceTerm\",\"nodeId\":" + id + ",\"id\":" + term.get<std::string>("id", "0") + "}");
            }
        }
    }
    if (const auto edges = document.get_child_optional("edges")) {
        for (const auto& [unused, edge] : *edges) {
            if (disabledNodes.contains(edge.get<std::string>("source", "")) || disabledNodes.contains(edge.get<std::string>("target", ""))) continue;
            note(edge, "{\"kind\":\"edge\",\"id\":" + edge.get<std::string>("id", "0") + "}");
        }
    }
    if (const auto arrays = document.get_child_optional("relationshipArrays")) {
        for (const auto& [unused, array] : *arrays) {
            if (const auto definition = array.get_child_optional("definition")) note(*definition, "{\"kind\":\"array\",\"id\":" + array.get<std::string>("id", "0") + "}");
        }
    }
    if (programs.empty()) return {};
    std::string json = ",\"plugins\":[";
    for (std::size_t index = 0; index < programs.size(); ++index) {
        const auto& program = programs[index];
        if (index) json += ',';
        json += "{\"pluginId\":\"" + escape(program.pluginId) + "\",\"pluginVersion\":\"" + escape(program.pluginVersion) + "\",\"providerId\":\"" +
                escape(program.providerId) + "\",\"sha256\":\"" + program.sha256 + "\",\"usedBy\":[";
        for (std::size_t use = 0; use < program.usedBy.size(); ++use) json += (use ? "," : "") + program.usedBy[use];
        json += "]}";
    }
    return json + "]";
}

void atomicWrite(const std::filesystem::path& path, const std::string& content) {
    const auto temporary = path.string() + ".tmp";
    // A buffer of 1 MiB, set before the file is opened: with the stream's own 4 KiB one, macOS's libc++ (the system's, when
    // the engine targets macOS 15) writes a result of tens of megabytes in thousands of small write calls.
    std::vector<char> buffer(std::size_t{1} << 20);
    std::ofstream stream;
    stream.rdbuf()->pubsetbuf(buffer.data(), static_cast<std::streamsize>(buffer.size()));
    stream.open(temporary, std::ios::binary | std::ios::trunc);
    if (!stream) throw CodedError("resultNotCreated", "The simulation result could not be created.");
    stream << content;
    stream.close();
    std::error_code error;
    std::filesystem::rename(temporary, path, error);
    if (error) {
        std::filesystem::remove(path, error);
        std::filesystem::rename(temporary, path);
    }
}

// A result file this engine wrote (docs/resultFileFormat.md), read whole: its header (state table, checkpoints, interventions) and
// every sample, for a run that continues it (Simulation::prependContinuedResult).
struct StoredResult {
    protocol::ResultFile header;
    std::vector<double> times;
    std::vector<std::vector<double>> values;
    // Each sample's recorded parts, in header.part_table()'s order; empty rows when the result recorded none.
    std::vector<std::vector<double>> parts;
};

std::uint32_t storedResultLength(const std::string& content, std::size_t offset) {
    if (offset + 4 > content.size()) throw std::runtime_error("The result of the run to continue is truncated.");
    return (static_cast<std::uint32_t>(static_cast<unsigned char>(content[offset])) << 24) |
        (static_cast<std::uint32_t>(static_cast<unsigned char>(content[offset + 1])) << 16) |
        (static_cast<std::uint32_t>(static_cast<unsigned char>(content[offset + 2])) << 8) |
        static_cast<std::uint32_t>(static_cast<unsigned char>(content[offset + 3]));
}

StoredResult readStoredResult(const std::filesystem::path& path) {
    std::ifstream stream(path, std::ios::binary);
    if (!stream) throw std::runtime_error("The result of the run to continue could not be opened.");
    std::ostringstream buffer;
    buffer << stream.rdbuf();
    const std::string content = buffer.str();
    if (content.size() < 12 || content.compare(0, 4, "KJR\x02", 4) != 0 || content.compare(content.size() - 4, 4, "KJIX") != 0) {
        throw CodedError("continuedResultInvalid", "The result of the run to continue is not a result file.");
    }
    StoredResult result;
    const auto headerLength = storedResultLength(content, 4);
    if (8 + static_cast<std::size_t>(headerLength) > content.size() || !result.header.ParseFromArray(content.data() + 8, static_cast<int>(headerLength))) {
        throw std::runtime_error("The result of the run to continue has a header that cannot be read.");
    }
    const auto indexLengthOffset = content.size() - 8;
    const auto indexLength = storedResultLength(content, indexLengthOffset);
    if (indexLength > indexLengthOffset) throw std::runtime_error("The result of the run to continue has an index that cannot be read.");
    protocol::ResultIndex index;
    if (!index.ParseFromArray(content.data() + indexLengthOffset - indexLength, static_cast<int>(indexLength))) {
        throw std::runtime_error("The result of the run to continue has an index that cannot be read.");
    }
    for (const auto& entry : index.batches()) {
        // The offset is where the batch's 4-byte length begins; its payload follows (see writeResult).
        const auto payloadOffset = entry.offset() + 4;
        protocol::SampleBatch batch;
        if (payloadOffset + entry.length() > content.size() || !batch.ParseFromArray(content.data() + payloadOffset, static_cast<int>(entry.length()))) {
            throw std::runtime_error("The result of the run to continue has samples that cannot be read.");
        }
        const auto stateCount = static_cast<std::size_t>(batch.state_count());
        const auto partCount = static_cast<std::size_t>(batch.part_count());
        const auto hasParts = partCount > 0 && static_cast<std::size_t>(batch.part_values_size()) == partCount * static_cast<std::size_t>(batch.times_size());
        for (int sample = 0; sample < batch.times_size(); ++sample) {
            result.times.push_back(batch.times(sample));
            std::vector<double> row(stateCount);
            for (std::size_t state = 0; state < stateCount; ++state) row[state] = batch.values(static_cast<int>(static_cast<std::size_t>(sample) * stateCount + state));
            result.values.push_back(std::move(row));
            std::vector<double> parts;
            if (hasParts) {
                parts.resize(partCount);
                for (std::size_t part = 0; part < partCount; ++part) parts[part] = batch.part_values(static_cast<int>(static_cast<std::size_t>(sample) * partCount + part));
            }
            result.parts.push_back(std::move(parts));
        }
    }
    return result;
}

// Reads the header and metadata of a stored result (KJR 2 or KJR 3) so a continued run uses the array-part recording
// setting of the run it continues rather than mixing omitted and recorded parts across one result.
bool resolveContinuedRecordArrayParts(const std::filesystem::path& path, const ExecutionPlan& plan, bool requestedRecordArrayParts) {
    protocol::PartTable storedPartTable;
    std::string metadataJson;
    if (isGrowingResult(path)) {
        try {
            const auto stored = readGrowingResultBefore(path, -std::numeric_limits<double>::infinity(),
                [&](const protocol::ResultRunHeader& header, const protocol::ResultFile&, const GrowingCheckpointLayout&) {
                    storedPartTable = header.part_table();
                },
                [](std::uint64_t, double, const std::vector<double>&, const std::vector<double>&, const protocol::ResultCheckpoint*, bool) {});
            metadataJson = stored.note.metadata_json();
        } catch (const std::exception&) {
            return requestedRecordArrayParts;
        }
    } else {
        std::ifstream stream(path, std::ios::binary);
        if (!stream) return requestedRecordArrayParts;
        std::string prefix(8, '\0');
        if (!stream.read(prefix.data(), 8) || prefix.compare(0, 4, "KJR\x02", 4) != 0) return requestedRecordArrayParts;
        const auto headerLength = storedResultLength(prefix, 4);
        std::string payload(headerLength, '\0');
        protocol::ResultFile header;
        if (!stream.read(payload.data(), static_cast<std::streamsize>(headerLength)) ||
            !header.ParseFromArray(payload.data(), static_cast<int>(headerLength))) {
            return requestedRecordArrayParts;
        }
        storedPartTable = std::move(*header.mutable_part_table());
        metadataJson = header.metadata_json();
    }
    if (!metadataJson.empty()) {
        try {
            std::istringstream input(metadataJson);
            boost::property_tree::ptree tree;
            boost::property_tree::read_json(input, tree);
            if (const auto omitted = tree.get_child_optional("omittedArrayParts"); omitted && !omitted->empty()) {
                return false;
            }
        } catch (const std::exception&) {
        }
    }
    const auto wouldOmit = omittedArrayParts(plan, false);
    if (wouldOmit.empty()) return requestedRecordArrayParts;
    std::unordered_set<EntityId> wouldOmitIds;
    for (const auto& array : wouldOmit) wouldOmitIds.insert(array.id);
    std::vector<RecordedPart> candidateParts;
    for (const auto& node : plan.nodes) {
        for (const auto* tasks : {&node.contributions, &node.valueTerms, &node.algebraicTasks}) {
            for (const auto& task : *tasks) {
                if (task.implementation != ContributionImplementation::equation || !wouldOmitIds.contains(task.relationshipArrayId)) continue;
                const auto stateId = task.outputStateId ? task.outputStateId : node.stateIds.at(task.outputStateIndex);
                candidateParts.push_back({task.sourceId, stateId, task.negateOutput});
            }
        }
    }
    if (candidateParts.empty()) return requestedRecordArrayParts;
    const auto lessPart = [](const RecordedPart& left, const RecordedPart& right) {
        if (left.sourceId != right.sourceId) return left.sourceId < right.sourceId;
        if (left.stateId != right.stateId) return left.stateId < right.stateId;
        return left.negated < right.negated;
    };
    std::sort(candidateParts.begin(), candidateParts.end(), lessPart);
    for (const auto& descriptor : storedPartTable.parts()) {
        if (std::binary_search(candidateParts.begin(), candidateParts.end(),
                RecordedPart{descriptor.source_id(), descriptor.state_id(), descriptor.negated()}, lessPart)) {
            return true;
        }
    }
    return false;
}

Pacing pacingFromTree(const boost::property_tree::ptree& tree, const Pacing& fallback = {}) {
    Pacing pacing;
    pacing.mode = pacingModeFromString(tree.get<std::string>(
        "pacing.mode", tree.get<std::string>("mode", std::string(pacingModeName(fallback.mode)))));
    pacing.ratio = tree.get<double>("pacing.simulationSecondsPerWallSecond",
        tree.get<double>("simulationSecondsPerWallSecond", fallback.ratio));
    if (pacing.mode == PacingMode::realTime) pacing.ratio = 1;
    if (pacing.mode == PacingMode::limitedRatio && (!(pacing.ratio > 0) || !std::isfinite(pacing.ratio))) {
        throw std::runtime_error("Limited pacing requires a finite positive simulationSecondsPerWallSecond value.");
    }
    return pacing;
}

// A pacing wait, used below both for the paused-state poll and the real-time/limited-ratio
// per-step throttle. On every platform except the web build this is a plain
// std::this_thread::sleep_for(), a real, ordinary blocking call. Under Emscripten's pthread
// support specifically, that call was confirmed (directly, via a real live run in a real browser)
// to hang indefinitely for any non-negligible duration: the thread that instantiates a
// MODULARIZE'd module -- a dedicated Worker for every caller in this codebase (src/
// webEngineLiveRunWorker.mjs et al.), never the page's own thread -- is still treated by
// Emscripten's pthread support as ITS OWN distinct "main runtime thread", a role that does not
// support genuine blocking the way an ordinary pthread worker does. -sPROXY_TO_PTHREAD=1 is
// Emscripten's textbook fix for exactly this class of problem (it moves callMain() itself onto a
// real, dedicated proxy pthread where blocking works normally) -- also confirmed directly, and
// also confirmed to regress ordinary Module.FS-based batch runs/validate (they started failing
// with ErrnoError: No such file or directory) at the same time, an unacceptable tradeoff for a
// real-time-pacing-only problem, so it is not used. A plain busy-wait against a monotonic clock
// sidesteps the whole question: it needs no blocking primitive at all, so it behaves identically
// regardless of which thread runs it, at the cost of spinning one core for the wait's duration:
// each individual call is capped at a few tens of milliseconds, which is the whole cost for the
// real-time/limited-ratio per-step throttle (bounded by the run's own length), but the
// paused-state poll calls this repeatedly for as long as a web-edition run stays paused, meaning
// this Worker's core stays pegged at 100% for the entire pause, not just each 40ms slice of it --
// a real, known, accepted cost on the web build specifically, not a correctness problem (nothing
// elsewhere on the page is affected; pausing a run natively is unaffected, since this branch never
// compiles in there).
void pacingWait(std::chrono::milliseconds duration) {
#ifdef __EMSCRIPTEN__
    const auto deadline = std::chrono::steady_clock::now() + duration;
    while (std::chrono::steady_clock::now() < deadline) {}
#else
    std::this_thread::sleep_for(duration);
#endif
}

// Validates and pushes one already-length-delimited command frame's payload into inbox, tracking
// previousSequence the same way across calls a caller must maintain -- shared by both the
// native-shaped, thread-plus-blocking-stream reader below and the web build's own polling reader
// (see pollEmscriptenControlBytes()), which differ only in how the raw framed bytes arrive, not in
// how a frame's payload is validated or queued.
void handleControlCommandPayload(const char* payload, std::size_t size, ControlInbox& inbox, std::uint64_t& previousSequence) {
    protocol::EngineCommand command;
    if (!command.ParseFromArray(payload, static_cast<int>(size)) ||
        command.protocol_version() != 1 || !command.sequence() || command.sequence() <= previousSequence ||
        command.payload_case() == protocol::EngineCommand::PAYLOAD_NOT_SET) {
        {
            std::lock_guard lock(inbox.mutex);
            inbox.error = "The engine received an invalid, unsupported or out-of-order command.";
        }
        inbox.ready.notify_all();
        return;
    }
    previousSequence = command.sequence();
    {
        std::lock_guard lock(inbox.mutex);
        inbox.commands.push_back(std::move(command));
    }
    inbox.ready.notify_all();
}

#ifdef __EMSCRIPTEN__
extern "C" {
// Synchronously drains and returns whatever command bytes are currently queued (possibly zero) in
// the live-run job's SharedArrayBuffer-backed ring buffer -- see src/webEngineStdinBuffer.mjs's
// drainStdinBytes() and src/webEngineLiveRunWorker.mjs, which writes this Worker's stdinRing
// reference into Module.controlStreamRing before callMain() runs. Never blocks: unlike the
// native pipe transport's dedicated reader thread, this is called from
// pollEmscriptenControlBytes() below, itself called from the SAME thread running the whole
// simulation loop (see that function's own header comment for why), so it must return
// immediately with whatever is available, exactly like every other per-step check in that loop.
EM_JS(unsigned char*, wasmDrainControlBytes, (int* outLen), {
    if (typeof Module.drainControlStreamBytes !== 'function') {
        HEAP32[outLen >> 2] = 0;
        return 0;
    }
    const bytes = Module.drainControlStreamBytes();
    if (!bytes || bytes.length === 0) {
        HEAP32[outLen >> 2] = 0;
        return 0;
    }
    const buffer = _malloc(bytes.length);
    HEAPU8.set(bytes, buffer);
    HEAP32[outLen >> 2] = bytes.length;
    return buffer;
});
}

// The web build's control-stream reader: docs/proposals/webEdition.md's live-run design initially
// reused the native pipe transport's own std::cin/startControlReader() thread unchanged (matching
// this file's own "no engine changes needed" original plan), on the theory that a real std::thread
// under Emscripten's pthread support becomes a genuine separate Worker whose blocking stdin read
// would work exactly like a native blocking pipe read. Confirmed FALSE by direct testing in a real
// browser: Module.stdin was never invoked at all, and pause/setPacing/setParameterValue commands
// were silently dropped (no error -- the reader thread's own read() call is itself proxied back to
// whichever thread owns Emscripten's FS/TTY state, normally the thread that instantiated the
// module -- but that thread is THIS thread, permanently busy running the very simulation loop the
// proxied call would need to interrupt to be serviced, so it can never actually complete).
// -sPROXY_TO_PTHREAD=1 (Emscripten's textbook fix for "my code needs to block on what would
// otherwise be the main thread") was also tried and also confirmed broken, differently: it made
// ordinary Module.FS-based batch runs/validate fail outright. A synchronous EM_JS poll sidesteps
// the whole question the same way emitEngineEvent (engine/src/main.cpp) already does for the
// output direction: no blocking primitive, no separate thread, no thread-ownership question --
// just a plain, non-blocking, same-thread call, made from inside the main loop's own existing
// per-step refreshRunControl() poll (already gated on the same ~10ms cadence a real read would
// have imposed a syscall's worth of overhead for anyway).
struct EmscriptenControlBuffer {
    std::string pending;
    std::uint64_t previousSequence = 0;
};

void pollEmscriptenControlBytes(ControlInbox& inbox, EmscriptenControlBuffer& buffer) {
    int length = 0;
    unsigned char* bytes = wasmDrainControlBytes(&length);
    if (bytes && length > 0) {
        buffer.pending.append(reinterpret_cast<const char*>(bytes), static_cast<std::size_t>(length));
        std::free(bytes);
    }
    while (buffer.pending.size() >= 4) {
        const auto& header = buffer.pending;
        const auto size = (static_cast<std::uint32_t>(static_cast<unsigned char>(header[0])) << 24) |
            (static_cast<std::uint32_t>(static_cast<unsigned char>(header[1])) << 16) |
            (static_cast<std::uint32_t>(static_cast<unsigned char>(header[2])) << 8) |
             static_cast<std::uint32_t>(static_cast<unsigned char>(header[3]));
        if (!size || size > 1024 * 1024) {
            std::lock_guard lock(inbox.mutex);
            inbox.error = "The engine command frame has an invalid size.";
            return;
        }
        if (buffer.pending.size() < 4 + static_cast<std::size_t>(size)) return; // wait for the rest of this frame
        handleControlCommandPayload(buffer.pending.data() + 4, size, inbox, buffer.previousSequence);
        buffer.pending.erase(0, 4 + size);
    }
}
#endif

// stream must outlive the whole process -- see runSimulation()'s doc comment in
// simulationRunner.hpp. The thread below is deliberately detached rather than joined: joining it
// would mean blocking runSimulation()'s return on stream->read() reaching EOF or an error, which
// for the real caller (stdin, piped from a parent process) may never happen on a clean, one-shot
// successful run if the parent never closes its write end -- exactly the deadlock main.cpp's own
// std::_Exit() comment works around on the shutdown side. Detaching is the reason stream's
// lifetime requirement is "the whole process" rather than "until runSimulation() returns". Never
// actually used on the web build (see pollEmscriptenControlBytes() above for why), so it is
// excluded there entirely rather than left as unreachable dead code.
#ifndef __EMSCRIPTEN__
std::shared_ptr<ControlInbox> startControlReader(std::istream* stream) {
    auto inbox = std::make_shared<ControlInbox>();
    if (!stream) return inbox;
    std::thread([stream, inbox] {
        // However the stream ends, a session waiting for its next command is woken to find it ended.
        struct EndOnExit {
            ControlInbox& inbox;
            ~EndOnExit() {
                {
                    std::lock_guard lock(inbox.mutex);
                    inbox.ended = true;
                }
                inbox.ready.notify_all();
            }
        } endOnExit{*inbox};
        std::uint64_t previousSequence = 0;
        while (true) {
            unsigned char header[4];
            stream->read(reinterpret_cast<char*>(header), sizeof(header));
            const auto headerBytes = stream->gcount();
            if (!headerBytes && stream->eof()) return;
            if (headerBytes != static_cast<std::streamsize>(sizeof(header))) {
                std::lock_guard lock(inbox->mutex);
                inbox->error = "The engine command stream ended inside a frame header.";
                return;
            }
            const auto size = (static_cast<std::uint32_t>(header[0]) << 24) |
                (static_cast<std::uint32_t>(header[1]) << 16) |
                (static_cast<std::uint32_t>(header[2]) << 8) | static_cast<std::uint32_t>(header[3]);
            if (!size || size > 1024 * 1024) {
                std::lock_guard lock(inbox->mutex);
                inbox->error = "The engine command frame has an invalid size.";
                return;
            }
            std::vector<char> payload(size);
            stream->read(payload.data(), static_cast<std::streamsize>(payload.size()));
            if (stream->gcount() != static_cast<std::streamsize>(payload.size())) {
                std::lock_guard lock(inbox->mutex);
                inbox->error = "The engine command stream ended inside a frame payload.";
                return;
            }
            handleControlCommandPayload(payload.data(), payload.size(), *inbox, previousSequence);
        }
    }).detach();
    return inbox;
}
#endif

// Applies one of the commands a run understands (pacing, run state, a parameter set or scheduled) to its controls. A session's
// own commands are not among them and are left alone.
void applyControlCommand(RunControl& current, const protocol::EngineCommand& command, double now) {
    if (command.has_set_pacing()) {
        const auto& update = command.set_pacing();
        if (update.mode() == protocol::PACING_MODE_FASTEST) current.pacing.mode = PacingMode::fastest;
        else if (update.mode() == protocol::PACING_MODE_REAL_TIME) current.pacing.mode = PacingMode::realTime;
        else if (update.mode() == protocol::PACING_MODE_LIMITED_RATIO) current.pacing.mode = PacingMode::limitedRatio;
        else throw std::runtime_error("The engine received an unsupported pacing mode.");
        current.pacing.ratio = current.pacing.mode == PacingMode::realTime ? 1 : update.simulation_seconds_per_wall_second();
        if (!(current.pacing.ratio > 0) || !std::isfinite(current.pacing.ratio)) {
            throw std::runtime_error("The engine received an invalid pacing ratio.");
        }
    } else if (command.has_set_run_state()) {
        const auto state = command.set_run_state().state();
        if (state == protocol::RUN_STATE_RUNNING) current.executionState = RunState::running;
        else if (state == protocol::RUN_STATE_PAUSED) current.executionState = RunState::paused;
        else if (state == protocol::RUN_STATE_STOPPED) current.executionState = RunState::stopped;
        else throw std::runtime_error("The engine received an unsupported run state.");
    } else if (command.has_set_parameter_value()) {
        const auto& update = command.set_parameter_value();
        if (!update.parameter_id() || update.parameter_id() > 9007199254740991ULL || !std::isfinite(update.value())) {
            throw std::runtime_error("The engine received an invalid live parameter value.");
        }
        current.parameterValues[update.parameter_id()] = update.value();
        // Setting a value is the newest decision about this parameter, so it supersedes the schedules and waveforms
        // recorded for it until now. Without this a schedule that has begun would govern forever (a waveform has no
        // end of its own), and the slider could never take the parameter back.
        std::erase_if(current.activeSchedules, [&](const ParameterSchedule& schedule) { return schedule.parameterId == update.parameter_id(); });
        current.interventions.emplace_back(now, command);
    } else if (command.has_schedule_parameter_value()) {
        const auto& update = command.schedule_parameter_value();
        if (!update.parameter_id() || update.parameter_id() > 9007199254740991ULL) {
            throw std::runtime_error("The engine received an invalid parameter schedule identifier.");
        }
        if (!std::isfinite(update.start_time()) || !std::isfinite(update.duration()) ||
            !std::isfinite(update.target_value()) || !std::isfinite(update.base_value())) {
            throw std::runtime_error("The engine received a non-finite parameter schedule value.");
        }
        ParameterSchedule schedule;
        schedule.parameterId = update.parameter_id();
        schedule.startTime = update.start_time();
        schedule.duration = update.duration();
        schedule.targetValue = update.target_value();
        schedule.baseValue = update.base_value();
        switch (update.mode()) {
        case protocol::PARAMETER_SCHEDULE_MODE_STEP: schedule.mode = ParameterSchedule::Mode::step; break;
        case protocol::PARAMETER_SCHEDULE_MODE_RAMP: schedule.mode = ParameterSchedule::Mode::ramp; break;
        case protocol::PARAMETER_SCHEDULE_MODE_PULSE: schedule.mode = ParameterSchedule::Mode::pulse; break;
        case protocol::PARAMETER_SCHEDULE_MODE_WAVEFORM: {
            schedule.mode = ParameterSchedule::Mode::waveform;
            const double amplitude = update.amplitude();
            const double frequency = update.frequency();
            const double duty = update.duty_cycle();
            if (!std::isfinite(amplitude) || amplitude < 0 || !std::isfinite(frequency) || frequency < 0 ||
                !std::isfinite(update.phase_degrees()) || !std::isfinite(duty) || duty < 0 || duty >= 1) {
                throw std::runtime_error("The engine received an invalid waveform parameter schedule.");
            }
            switch (update.waveform_shape()) {
            case protocol::WAVEFORM_SHAPE_SINE: schedule.shape = ParameterSchedule::Shape::sine; break;
            case protocol::WAVEFORM_SHAPE_SQUARE: schedule.shape = ParameterSchedule::Shape::square; break;
            case protocol::WAVEFORM_SHAPE_TRIANGLE: schedule.shape = ParameterSchedule::Shape::triangle; break;
            case protocol::WAVEFORM_SHAPE_SAWTOOTH: schedule.shape = ParameterSchedule::Shape::sawtooth; break;
            case protocol::WAVEFORM_SHAPE_NOISE:
                // Noise draws `frequency` values per second, so none at all is not a signal.
                if (!(frequency > 0)) throw std::runtime_error("A noise parameter schedule needs a positive frequency.");
                schedule.shape = ParameterSchedule::Shape::noise;
                break;
            default:
                throw std::runtime_error("The engine received an unsupported waveform shape.");
            }
            schedule.amplitude = amplitude;
            schedule.frequency = frequency;
            schedule.phaseDegrees = update.phase_degrees();
            schedule.dutyCycle = duty;
            schedule.seed = update.seed();
            break;
        }
        case protocol::PARAMETER_SCHEDULE_MODE_PIECEWISE:
            schedule.mode = ParameterSchedule::Mode::piecewise;
            schedule.samples.reserve(update.samples_size());
            for (const auto& sample : update.samples()) {
                if (!std::isfinite(sample.time()) || !std::isfinite(sample.value())) {
                    throw std::runtime_error("The engine received a non-finite piecewise parameter schedule sample.");
                }
                schedule.samples.emplace_back(sample.time(), sample.value());
            }
            std::sort(schedule.samples.begin(), schedule.samples.end());
            break;
        default:
            throw std::runtime_error("The engine received an unsupported parameter schedule mode.");
        }
        current.activeSchedules.push_back(std::move(schedule));
        current.interventions.emplace_back(now, command);
    }
}

// Carries out the held commands whose time has come, in order: at the first step at or after each one's apply_at, as if it had
// arrived then.
void applyDueHeldCommands(RunControl& current, double now) {
    std::size_t due = 0;
    while (due < current.held.size() && current.held[due].apply_at() <= now) ++due;
    if (!due) return;
    std::vector<protocol::EngineCommand> commands(std::make_move_iterator(current.held.begin()), std::make_move_iterator(current.held.begin() + static_cast<std::ptrdiff_t>(due)));
    current.held.erase(current.held.begin(), current.held.begin() + static_cast<std::ptrdiff_t>(due));
    for (const auto& command : commands) applyControlCommand(current, command, now);
}

RunControl drainRunControl(const std::shared_ptr<ControlInbox>& inbox, RunControl current, double now) {
    std::vector<protocol::EngineCommand> commands;
    {
        std::lock_guard lock(inbox->mutex);
        if (!inbox->error.empty()) throw std::runtime_error(inbox->error);
        commands.swap(inbox->commands);
    }
    applyDueHeldCommands(current, now);
    for (auto& command : commands) {
        if (!std::isfinite(command.apply_at()) || command.apply_at() < 0) throw std::runtime_error("The engine received a command held until a time that is not a finite, non-negative number.");
        if (command.apply_at() > now) {
            // After every held command due at the same time or earlier, so commands for one step keep the order they were sent in.
            const auto at = std::upper_bound(current.held.begin(), current.held.end(), command.apply_at(),
                [](double time, const protocol::EngineCommand& other) { return time < other.apply_at(); });
            current.held.insert(at, std::move(command));
        } else {
            applyControlCommand(current, command, now);
        }
    }
    return current;
}

ExecutionSettings executionSettingsFromTree(const boost::property_tree::ptree& tree, const ExecutionPlan& plan) {
    ExecutionSettings settings;
    settings.requestedBackend = executionBackendFromString(tree.get<std::string>("execution.backend", "automatic"));
    settings.automaticParallelThreshold = tree.get<std::size_t>("execution.automaticParallelThreshold", 128);
    if (!settings.automaticParallelThreshold || settings.automaticParallelThreshold > 1000000) {
        throw std::runtime_error("execution.automaticParallelThreshold must be an integer from 1 through 1000000.");
    }
    for (const auto& node : plan.nodes) {
        settings.estimatedOperationsPerSynchronization += node.estimatedOperationsPerSubstep * node.substeps;
    }
    const auto hardwareThreads = std::max(1u, std::thread::hardware_concurrency());
    const auto requestedThreads = tree.get<std::size_t>("execution.workerThreads", hardwareThreads);
    if (!requestedThreads || requestedThreads > 256) {
        throw std::runtime_error("execution.workerThreads must be an integer from 1 through 256.");
    }
    settings.backend = settings.requestedBackend;
    settings.workerThreads = settings.requestedBackend == ExecutionBackend::serial
        ? 1 : std::min(requestedThreads, std::max<std::size_t>(1, plan.nodes.size()));
    return settings;
}

// How a global step's nodes are integrated: one at a time, on a thread pool, or by partition (docs/parallelExecution.md). Each
// is handed the states the step starts from and hands back what every node reached, and keeps no states of its own between
// steps, so the run's one state vector is the whole truth and restoring it restores every backend. A backend whose partitions
// kept their own states (docs/proposals/liveEngineSession.md, "Where the partitions' states live") would take its share of a
// restored vector in restore() and exchange only boundary states in integrate().
class StepExecutor {
public:
    struct Communication {
        std::uint64_t boundaryMessages = 0;
        std::uint64_t boundaryPayloadBytes = 0;
        std::uint64_t messagePreparationNanoseconds = 0;
        std::uint64_t transportPublishNanoseconds = 0;
        std::uint64_t boundaryWaitNanoseconds = 0;
    };

    virtual ~StepExecutor() = default;
    // `endTime` is the time the step ends at, as the run records it (see integrateNode).
    // The results are the executor's, kept from one step to the next (so their vectors are reused), valid until its next integrate.
    virtual const std::vector<NodeIntegrationResult>& integrate(const Values& snapshot, const RunControl& control, double time,
        double step, double endTime, std::size_t stepIndex, ProviderRuntime* providers) = 0;
    // The states the next step starts from have been set from outside (a restore); nothing to do while the states live in the
    // run's vector.
    virtual void restore(const Values&) {}
    virtual Communication communication() const { return {}; }
    // Whether integrate() times its nodes itself. One that does not (the serial executor) leaves each node's computeNanoseconds 0, and the
    // run shares the step's own time among them with shareStepTime, so a step reads the clock twice rather than four times.
    virtual bool timesItsNodes() const { return true; }
    virtual void shareStepTime(std::uint64_t, std::vector<std::uint64_t>&) {}
    // One stage of a whole-model step (docs/proposals/integrators.md): every node that takes part in stages evaluated at
    // `stageStates`, each reading the same immutable vector, so the derivatives are the same on every backend. Indexed by node;
    // a stepped node's entry is not to be read. The results stay the executor's, valid until its next evaluateStage, so each node's
    // derivatives keep their storage from one stage to the next.
    virtual const std::vector<NodeStageResult>& evaluateStage(const Values& stageStates, const RunControl& control, const StageRequest& request,
        ProviderRuntime* providers) = 0;
    // Whether every node of a stage reads `stageStates` itself, so terms evaluated before the nodes from those states (the whole model's
    // term batches) give each node what it would have worked out. A partition works from its own copy of the states instead.
    virtual bool nodesReadStageStates() const { return true; }

protected:
    explicit StepExecutor(const ExecutionPlan& plan) : plan_(plan), substepSolves_(anySolvesAtSubsteps(plan)) {}
    const ExecutionPlan& plan_;
    // Whether any node solves its own algebraic states at its substeps, worked out once so other models' steps ask nothing per node.
    const bool substepSolves_;
    static bool anySolvesAtSubsteps(const ExecutionPlan& plan) {
        for (std::size_t index = 0; index < plan.nodes.size(); ++index) if (solvesAtSubsteps(plan, index)) return true;
        return false;
    }
    std::vector<NodeStageResult> stageResults_;
    std::vector<NodeIntegrationResult> nodeResults_;
};

class SerialStepExecutor final : public StepExecutor {
public:
    explicit SerialStepExecutor(const ExecutionPlan& plan) : StepExecutor(plan) {}

    const std::vector<NodeIntegrationResult>& integrate(const Values& snapshot, const RunControl& control, double time, double step,
        double endTime, std::size_t, ProviderRuntime* providers) override {
        // The nodes are integrated one after another, so they are not timed here: the run times the whole step and shares its time
        // among them (shareStepTime), as the stages are; timing every node, and then the step again, cost a large part of a small model's run.
        nodeResults_.resize(plan_.nodes.size());
        for (std::size_t index = 0; index < plan_.nodes.size(); ++index) {
            if (substepSolves_ && solvesAtSubsteps(plan_, index)) {
                const std::function<void(double, StateValues&)> atSubstep = [&](double at, StateValues& local) {
                    solveNodeBlocks(plan_, index, local, snapshot, control.parameterValues, control.activeSchedules, at, providers);
                };
                integrateNodeInto(plan_.nodes[index], snapshot, control.parameterValues, time, step, providers, control.activeSchedules,
                    endTime, false, control.stepSharedValues, nodeResults_[index], &atSubstep);
                continue;
            }
            integrateNodeInto(plan_.nodes[index], snapshot, control.parameterValues, time, step, providers, control.activeSchedules,
                endTime, false, control.stepSharedValues, nodeResults_[index]);
        }
        return nodeResults_;
    }

    bool timesItsNodes() const override { return false; }

    // The step's time shared among the nodes by the work each does (estimated operations a substep times substeps).
    void shareStepTime(std::uint64_t elapsed, std::vector<std::uint64_t>& shares) override {
        nodeWeights_.resize(plan_.nodes.size());
        shares.assign(plan_.nodes.size(), 0);
        allNodes_.assign(plan_.nodes.size(), true);
        for (std::size_t index = 0; index < plan_.nodes.size(); ++index) {
            const auto& node = plan_.nodes[index];
            nodeWeights_[index] = static_cast<std::uint64_t>(node.estimatedOperationsPerSubstep) * static_cast<std::uint64_t>(node.substeps);
        }
        shareMeasuredTime(nodeWeights_, allNodes_, elapsed, shares);
    }

    const std::vector<NodeStageResult>& evaluateStage(const Values& stageStates, const RunControl& control, const StageRequest& request,
        ProviderRuntime* providers) override {
        // The nodes are evaluated one after another and not timed here: the run times the whole global step and shares its time among
        // them by the terms each evaluated (timesItsNodes). Timing every node cost about a quarter of a large model's run, and timing every
        // stage a sixth of a small model's with short global steps.
        stageResults_.resize(plan_.nodes.size());
        auto& scratch = threadStageScratch();
        for (const auto index : *request.stageNodes) {
            const auto& wholeNode = request.wholeModel->nodes[index];
            evaluateNodeStageInto(plan_.nodes[index], wholeNode, stageStates, control.parameterValues, control.activeSchedules,
                request.stageTime, request.stepSize, request.evaluateHeld, request.heldStepSize, request.held->at(index), providers, request.latches,
                stageResults_[index], false, request.sharedTermValues, &scratch);
        }
        return stageResults_;
    }

private:
    std::vector<std::uint64_t> nodeWeights_;
    std::vector<bool> allNodes_;
};

class ThreadPoolStepExecutor final : public StepExecutor {
public:
    ThreadPoolStepExecutor(const ExecutionPlan& plan, std::size_t workerThreads) : StepExecutor(plan), taskExecutor_(workerThreads) {}

    const std::vector<NodeIntegrationResult>& integrate(const Values& snapshot, const RunControl& control, double time, double step,
        double endTime, std::size_t, ProviderRuntime* providers) override {
        nodeResults_.resize(plan_.nodes.size());
        const auto parameterValues = control.parameterValues;
        const auto activeSchedules = control.activeSchedules;
        const auto* shared = control.stepSharedValues;
        forEachNode([&](std::size_t index) {
            if (substepSolves_ && solvesAtSubsteps(plan_, index)) {
                const std::function<void(double, StateValues&)> atSubstep = [&](double at, StateValues& local) {
                    solveNodeBlocks(plan_, index, local, snapshot, parameterValues, activeSchedules, at, providers);
                };
                integrateNodeInto(plan_.nodes[index], snapshot, parameterValues, time, step, providers, activeSchedules, endTime, true, shared,
                    nodeResults_[index], &atSubstep);
                return;
            }
            integrateNodeInto(plan_.nodes[index], snapshot, parameterValues, time, step, providers, activeSchedules, endTime, true, shared,
                nodeResults_[index]);
        });
        return nodeResults_;
    }

    const std::vector<NodeStageResult>& evaluateStage(const Values& stageStates, const RunControl& control, const StageRequest& request,
        ProviderRuntime* providers) override {
        stageResults_.resize(plan_.nodes.size());
        const auto* summed = request.summedNodes ? request.summedNodes->data() : nullptr;
        forEachNode([&](std::size_t index) {
            const auto& wholeNode = request.wholeModel->nodes[index];
            if (wholeNode.stepped || (summed && summed[index])) return;
            // Each node writes its own entry only, so the workers never share one.
            evaluateNodeStageInto(plan_.nodes[index], wholeNode, stageStates, control.parameterValues, control.activeSchedules,
                request.stageTime, request.stepSize, request.evaluateHeld, request.heldStepSize, request.held->at(index), providers, request.latches,
                stageResults_[index], true, request.sharedTermValues, &threadStageScratch());
        });
        return stageResults_;
    }

private:
    // Runs `work` for every node, in the plan's submission order, on the pool: one task per worker, each taking the next run of nodes
    // from a shared counter, rather than a task, a future and a queue entry for every node. Every node is run, and the failure thrown
    // is the lowest-numbered node's, as waiting on the nodes' own tasks in node order threw it.
    template <typename Work>
    void forEachNode(Work&& work) {
        const auto& order = plan_.taskSubmissionOrder;
        const auto count = order.size();
        const auto workers = std::max<std::size_t>(1, std::min(taskExecutor_.workerCount(), count));
        // Runs of a few dozen nodes keep the counter off the hot path while still sharing out uneven nodes.
        const auto run = std::clamp<std::size_t>(count / (workers * 16), 1, 256);
        std::atomic<std::size_t> next{0};
        failures_.assign(workers, {});
        workerTasks_.clear();
        for (std::size_t worker = 0; worker < workers; ++worker) {
            workerTasks_.push_back(taskExecutor_.submit([&, worker] {
                auto& failure = failures_[worker];
                for (;;) {
                    const auto begin = next.fetch_add(run, std::memory_order_relaxed);
                    if (begin >= count) return;
                    const auto end = std::min(count, begin + run);
                    for (std::size_t at = begin; at < end; ++at) {
                        const auto index = order[at];
                        try {
                            work(index);
                        } catch (...) {
                            if (!failure.error || index < failure.node) failure = {index, std::current_exception()};
                        }
                    }
                }
            }));
        }
        for (auto& task : workerTasks_) task.get();
        const NodeFailure* first = nullptr;
        for (const auto& failure : failures_) {
            if (failure.error && (!first || failure.node < first->node)) first = &failure;
        }
        if (first) std::rethrow_exception(first->error);
    }

    struct NodeFailure {
        std::size_t node = 0;
        std::exception_ptr error;
    };
    std::vector<NodeFailure> failures_;
    std::vector<std::future<void>> workerTasks_;
    TaskExecutor taskExecutor_;
};

class PartitionedStepExecutor final : public StepExecutor {
public:
    PartitionedStepExecutor(const ExecutionPlan& plan, const PartitionPlan& partitionPlan, const DependencyGraph& dependencyGraph,
                            std::size_t receiveTimeoutMilliseconds)
        : StepExecutor(plan), receiveTimeout_(receiveTimeoutMilliseconds) {
        partitionRuntimes_.reserve(partitionPlan.effectivePartitions);
        partitionNodeIndexes_.resize(partitionPlan.effectivePartitions);
        partitionSnapshotStateIds_.resize(partitionPlan.effectivePartitions);
        std::unordered_map<EntityId, std::size_t> executionNodeIndexes;
        std::unordered_map<EntityId, std::size_t> nodePartitions;
        for (std::size_t index = 0; index < plan.nodes.size(); ++index) {
            executionNodeIndexes[plan.nodes[index].nodeId] = index;
        }
        for (const auto& assignment : partitionPlan.assignments) {
            nodePartitions[assignment.nodeId] = assignment.partition;
            partitionNodeIndexes_[assignment.partition].push_back(executionNodeIndexes.at(assignment.nodeId));
        }
        for (std::size_t partition = 0; partition < partitionNodeIndexes_.size(); ++partition) {
            std::set<EntityId> snapshotStateIds;
            for (const auto nodeIndex : partitionNodeIndexes_[partition]) {
                snapshotStateIds.insert(plan.nodes[nodeIndex].stateIds.begin(), plan.nodes[nodeIndex].stateIds.end());
                // A node solving its own algebraic states at its substeps reads what their parts read (docs/proposals/algebraicConstraints.md).
                if (solvesAtSubsteps(plan, nodeIndex)) {
                    const auto parts = plan.residualTasks.find(plan.nodes[nodeIndex].nodeId);
                    if (parts != plan.residualTasks.end()) {
                        for (const auto& task : parts->second) {
                            for (const auto& binding : task.bindings) if (binding.source == BindingSource::synchronizationSnapshot) snapshotStateIds.insert(binding.valueId);
                        }
                    }
                }
            }
            for (const auto& dependency : dependencyGraph.dependencies) {
                if (nodePartitions.at(dependency.targetNodeId) == partition) {
                    snapshotStateIds.insert(dependency.remoteStateIds.begin(), dependency.remoteStateIds.end());
                }
            }
            partitionSnapshotStateIds_[partition].assign(snapshotStateIds.begin(), snapshotStateIds.end());
        }
        // Each boundary message carries its states as values in an order agreed here, once: the partition's snapshot state ids.
        partitionSnapshotIndexes_.resize(partitionSnapshotStateIds_.size());
        for (std::size_t partition = 0; partition < partitionSnapshotStateIds_.size(); ++partition) {
            for (const auto stateId : partitionSnapshotStateIds_[partition]) partitionSnapshotIndexes_[partition].push_back(plan.stateIndexes.at(stateId));
        }
        for (std::size_t partition = 0; partition < partitionPlan.effectivePartitions; ++partition) {
            partitionRuntimes_.push_back(std::make_unique<PartitionRuntime>(partition, plan, partitionNodeIndexes_[partition]));
            partitionRuntimes_.back()->setBoundaryLayout(partitionSnapshotStateIds_[partition]);
        }
        partitionTransport_ = std::make_unique<InMemoryPartitionTransport>();
    }

    const std::vector<NodeIntegrationResult>& integrate(const Values& snapshot, const RunControl& control, double time, double step,
        double endTime, std::size_t stepIndex, ProviderRuntime* providers) override {
        // The results are kept from one step to the next and each reported node's values copied into its own vectors, which then allocate
        // nothing; a node no partition reports is emptied afterwards, as a fresh result would be.
        auto& nodeResults = nodeResults_;
        nodeResults.resize(plan_.nodes.size());
        reported_.assign(plan_.nodes.size(), false);
        // Each partition worker gets the run's active schedules with the live values, so a
        // scheduled parameter intervention (a scenario fork's changes) applies under this
        // backend as it does under serial and thread-pool execution.
        const auto parameterValues = control.parameterValues;
        const auto activeSchedules = control.activeSchedules;
        for (std::size_t partition = 0; partition < partitionRuntimes_.size(); ++partition) {
            const auto preparationStartedAt = computeClockNanoseconds();
            auto message = boundaryMessage(partition, stepIndex, snapshot);
            communication_.messagePreparationNanoseconds += computeClockSince(preparationStartedAt);
            communication_.boundaryPayloadBytes += partitionMessagePayloadBytes(message);
            ++communication_.boundaryMessages;
            const auto publishStartedAt = computeClockNanoseconds();
            partitionTransport_->publish(std::move(message));
            communication_.transportPublishNanoseconds += computeClockSince(publishStartedAt);
        }
        std::vector<std::future<PartitionResultMessage>> futures;
        futures.reserve(partitionRuntimes_.size());
        for (auto& runtime : partitionRuntimes_) {
            futures.push_back(runtime->submit(
                *partitionTransport_, stepIndex, parameterValues, step, time,
                std::chrono::milliseconds(receiveTimeout_), providers, activeSchedules, endTime));
        }
        for (std::size_t partition = 0; partition < futures.size(); ++partition) {
            auto result = futures[partition].get();
            if (result.version != 1 || result.synchronizationIndex != stepIndex || result.sourcePartition != partition) {
                throw std::runtime_error("A partition returned an incompatible result message.");
            }
            communication_.boundaryWaitNanoseconds += result.boundaryWaitNanoseconds;
            // Each node's values are swapped into the kept results, and the message, holding the storage they had, is handed back to its
            // partition for the next step: no vector is copied, allocated or freed.
            for (auto& nodeResult : result.nodes) {
                auto& kept = nodeResults[nodeResult.nodeIndex];
                kept.states.swap(nodeResult.states);
                kept.computeNanoseconds = nodeResult.computeNanoseconds;
                kept.resets.swap(nodeResult.resets);
                kept.beforeResets.swap(nodeResult.beforeResets);
                reported_[nodeResult.nodeIndex] = true;
            }
            partitionRuntimes_[partition]->recycle(std::move(result));
        }
        for (std::size_t index = 0; index < nodeResults.size(); ++index) {
            if (!reported_[index]) nodeResults[index] = {};
        }
        return nodeResults_;
    }

    Communication communication() const override { return communication_; }

    // A partition's boundary message: its snapshot states' values from `states`, in the order its runtime was given (setBoundaryLayout).
    PartitionBoundaryMessage boundaryMessage(std::size_t partition, std::size_t sequence, const Values& states) const {
        PartitionBoundaryMessage message;
        message.synchronizationIndex = sequence;
        message.targetPartition = partition;
        const auto& indexes = partitionSnapshotIndexes_[partition];
        message.values.resize(indexes.size());
        for (std::size_t at = 0; at < indexes.size(); ++at) message.values[at] = states.at(indexes[at]);
        return message;
    }

    // Each partition evaluates its nodes from its own copy of the states, filled from its boundary message, so its terms are its own.
    bool nodesReadStageStates() const override { return false; }

    // As integrate(), a stage at a time: each partition is sent its nodes' and their neighbours' stage values, one boundary message
    // a stage, on a transport of its own so the stages' messages never meet the node-by-node steps'.
    const std::vector<NodeStageResult>& evaluateStage(const Values& stageStates, const RunControl& control, const StageRequest& request,
        ProviderRuntime* providers) override {
        // Fresh every stage, as before: a node no partition reports stays empty rather than keeping a previous stage's values.
        auto& results = stageResults_;
        results.assign(plan_.nodes.size(), NodeStageResult{});
        const auto sequence = stageSequence_++;
        for (std::size_t partition = 0; partition < partitionRuntimes_.size(); ++partition) {
            const auto preparationStartedAt = computeClockNanoseconds();
            auto message = boundaryMessage(partition, sequence, stageStates);
            communication_.messagePreparationNanoseconds += computeClockSince(preparationStartedAt);
            communication_.boundaryPayloadBytes += partitionMessagePayloadBytes(message);
            ++communication_.boundaryMessages;
            const auto publishStartedAt = computeClockNanoseconds();
            stageTransport_.publish(std::move(message));
            communication_.transportPublishNanoseconds += computeClockSince(publishStartedAt);
        }
        std::vector<std::future<PartitionStageMessage>> futures;
        futures.reserve(partitionRuntimes_.size());
        for (auto& runtime : partitionRuntimes_) {
            futures.push_back(runtime->submitStage(stageTransport_, sequence, control.parameterValues, control.activeSchedules, request,
                std::chrono::milliseconds(receiveTimeout_), providers));
        }
        for (std::size_t partition = 0; partition < futures.size(); ++partition) {
            auto result = futures[partition].get();
            if (result.version != 1 || result.synchronizationIndex != sequence || result.sourcePartition != partition) {
                throw std::runtime_error("A partition returned an incompatible result message.");
            }
            communication_.boundaryWaitNanoseconds += result.boundaryWaitNanoseconds;
            for (auto& [nodeIndex, nodeResult] : result.nodes) results[nodeIndex] = std::move(nodeResult);
        }
        return results;
    }

private:
    std::size_t receiveTimeout_;
    InMemoryPartitionTransport stageTransport_;
    std::size_t stageSequence_ = 0;
    std::vector<std::vector<std::size_t>> partitionNodeIndexes_;
    std::vector<std::vector<EntityId>> partitionSnapshotStateIds_;
    // Each partition's snapshot states' places in the plan's states, in their boundary messages' order.
    std::vector<std::vector<std::size_t>> partitionSnapshotIndexes_;
    std::vector<std::unique_ptr<PartitionRuntime>> partitionRuntimes_;
    std::unique_ptr<InMemoryPartitionTransport> partitionTransport_;
    Communication communication_;
    // Which nodes a step's partitions reported (integrate).
    std::vector<bool> reported_;
};

// Throws the run settings' errors before the model is compiled, so a bad configuration is reported first, as it always was.
// A session has no end time, so only its step and output interval are checked.
bool checkTimeSettings(double targetTime, double globalTimeStep, double outputInterval, bool session) {
    const auto outputRatio = outputInterval / globalTimeStep;
    if (session && (!(globalTimeStep > 0) || !std::isfinite(globalTimeStep) || !(outputInterval > 0) || !std::isfinite(outputInterval))) {
        throw std::runtime_error("A session requires a finite positive globalTimeStep and outputInterval.");
    }
    if (!session && (!(targetTime > 0) || !(globalTimeStep > 0) || globalTimeStep > targetTime || !(outputInterval > 0) ||
        !std::isfinite(targetTime) || !std::isfinite(globalTimeStep) || !std::isfinite(outputInterval))) {
        throw std::runtime_error("A run requires a finite positive targetTime and numerical timestep values.");
    }
    if (outputInterval < globalTimeStep || std::abs(outputRatio - std::round(outputRatio)) > 1e-9) {
        throw CodedError("outputIntervalNotMultiple", "outputInterval must be an integer multiple of globalTimeStep.");
    }
    return true;
}

// One simulation as an object: the compiled model, its providers and execution backend, the states and the time they have
// reached, the controls the run is being driven with, and what it has recorded. runSimulation() drives one from start to
// target time; a session (docs/proposals/liveEngineSession.md) will drive one by commands, going back to its checkpoints.
class Simulation {
public:
    // `session` makes it a session (docs/proposals/liveEngineSession.md): no end time and no result file; it is driven by
    // commands through serveSession() instead.
    Simulation(const boost::property_tree::ptree& document, const boost::property_tree::ptree& configuration,
               const std::filesystem::path& outputPath, std::istream* controlStream, std::ostream* eventStream,
               std::shared_ptr<const ExecutionPlan> compiledPlan, bool session = false);

    std::size_t steps = 0;
    bool wholeSteps = true;
    double startTime = 0;
    double targetTime = 0;
    double globalTimeStep = 0;
    Pacing pacing;
    RunControl runControl;
    double currentTime = 0;

    void refreshRunControl(bool force = false);
    void captureBoundary();
    void writeResult(const std::string& lifecycle, double simulationTime, bool completeSnapshot = false);
    // A run that failed: what a growing result has is ended whole, at its last sample.
    void endFailed();
    void settleIfParametersChanged();
    // Runs the update phase (applyUpdates) on `states` at `time`. A ring that did not settle within its limit is a finding
    // (ringDidNotSettle), one per ring however many steps it fails in, and is said once on standard error.
    void updateStates(double time, bool afterStep, double stepSize);
    void integrateStep(std::size_t step, double synchronizationStep, double elapsed);
    // integrateStep under a whole-model method (docs/proposals/integrators.md).
    void integrateWholeModelStep(double synchronizationStep, double elapsed);
    void paceStep(std::chrono::steady_clock::time_point wallStepStarted, double stepStartTime, double stepEndTime);
    // Where real-time and limited-ratio pacing measure from: the wall-clock moment a simulated time was due, at the pace
    // then set. Reset by a pause, a change of pace, and a run falling far behind (see paceStep).
    struct PacingAnchor { std::chrono::steady_clock::time_point wall; double simulationTime; PacingMode mode; double ratio; };
    std::optional<PacingAnchor> pacingAnchor;
    void recordStepOutput(std::size_t step, double elapsed);
    // When `count` global steps after `base` end. A checkpoint lies a whole number of global steps from the start (k * dt), and a run or
    // a session continued from one counts its steps on from there as the run it came from counts them, (k + count) * dt, not the
    // checkpoint's time plus count * dt, which can differ in the last bit (1.6300000000000001 + 0.01 against 164 * 0.01): its steps, and
    // an adaptive method's within them, then land where the uninterrupted run's do. From the start (k = 0) it is counted as it always was.
    double stepTimeAfter(double base, long long count) const {
        if (globalTimeStep > 0 && std::isfinite(base / globalTimeStep)) {
            const auto origin = std::llround(base / globalTimeStep);
            if (origin >= 0 && static_cast<double>(origin) * globalTimeStep == base) return static_cast<double>(origin + count) * globalTimeStep;
        }
        return base + static_cast<double>(count) * globalTimeStep;
    }
    // Answers commands until the control stream closes.
    void serveSession();

private:
    // A session's commands; each throws, leaving the session as it was, when it cannot be carried out.
    std::uint32_t advanceTo(double time, bool takeCheckpoints, std::uint32_t recordStream = 0);
    // A session's record (protocol StartRecord), when it keeps one.
    std::optional<ResultWriter> record;
    // Why the record ended before it was told to (a full disk): the session goes on without it, and says so to what records next.
    std::string recordFailure;
    void startRecord(const protocol::StartRecord& command);
    void recordSamples(const protocol::RecordSamples& command);
    void flushRecord(bool finish);
    const ProviderCheckpointStates& restoreCheckpoint(const protocol::RestoreCheckpoint& command);
    ProviderCheckpointStates restoreState(const protocol::RestoreState& command);
    // A restore that throws once it has begun changing the session (a re-solve finding no algebraic state, a singular block, conditions
    // that do not settle) puts the session back where it was (`before`, a checkpoint made just before), as a restore of it without
    // overrides would, so a command that cannot be carried out changes nothing.
    void putBack(const Checkpoint& before, double base, long long steps);
    void retainFrom(double time);
    void appendInputSamples(const protocol::AppendInputSamples& command);
    void followStates(double time);
    void startFollowing(double start, double end);
    void settleAt(double time);
    void restoreProviderStates(const std::vector<std::pair<EntityId, std::vector<std::byte>>>& providerStates);
    long long checkpointKey(double time) const;
    std::optional<protocol::EngineCommand> waitForCommand();
    // `restored`, for a restore: the provider states it restored, sent back with the whole state rather than asked for again.
    void reply(const protocol::EngineCommand& command, bool ok, const std::string& message, const ProviderCheckpointStates* restored,
               std::uint64_t computeNanoseconds, std::uint32_t checkpointsTaken = 0);

    void flushSampleEvents();
    void appendStreamRecord(const std::string& type, double time, const Values& recordStates, const std::string& uuid = {});
    ProviderCheckpointStates captureProviderStates();
    // A restore needs every older-format node program's state: one that declines checkpoints stops it, naming its node.
    void refuseRestoreWithoutProgramState() const;
    // A checkpoint of the run as it stands at `time`.
    Checkpoint makeCheckpoint(double time) {
        // (A growing result's checkpoint has its uuid from its run's and its sample's number.)
        Checkpoint checkpoint{growing ? std::string() : createUuid(), time, states, captureProviderStates(), solverState(), {}, {}, {}};
        if (providerRuntime) checkpoint.programMemory = providerRuntime->programMemory();
        checkpoint.settledFrom = settledFrom;
        return checkpoint;
    }
    // Version 2 programs (docs/proposals/programSdkV2.md): each clock's period checked against the global step; at a fresh run's start,
    // the clocks' first tick and the programs' values into Update states; after each global step, the ticks due and those values.
    void checkProgramClocks();
    void startPrograms(double time);
    void afterGlobalStep(double time, double stepSize);
    // The fitted parts' inputs checked against their ranges at the step's end (docs/proposals/fittedParts.md, Outside the range): a finding
    // once an excursion, or the run stopped, as each part says.
    void checkFittedRanges(double time);
    std::vector<bool> fittedOutside;
    // The settling programs' memory at `time`, once the Updates have settled (docs/proposals/updateTiming.md, change 1): every one whose
    // clock ticks, and, after a step (`afterStep`), every one that advances each step; then, if any advanced, the Updates settled again
    // from what they were settled from, so their values follow the memory.
    void advanceSettlingPrograms(double time, double stepSize, bool afterStep);
    // Calls `advance`, noting whether it changed any program's memory, which BDF's table carried across global steps must not outlive.
    template <typename Advance>
    void advanceNotingMemory(Advance&& advance) {
        const bool noted = integration.method == IntegrationMethod::bdf;
        const auto before = noted ? providerRuntime->programMemory() : std::vector<ProgramMemoryState>{};
        advance();
        if (!noted) return;
        const auto after = providerRuntime->programMemory();
        for (std::size_t index = 0; index < before.size() && index < after.size(); ++index) {
            for (std::size_t field = 0; field < before[index].fields.size(); ++field) {
                if (before[index].fields[field].words != after[index].fields[field].words) programMemoryTicked = true;
            }
        }
    }
    // Whether a node program that settles ticks on a clock, and whether one advances every step.
    bool settlingClocksPresent = false;
    bool settlingAdvancesPresent = false;
    // The states whose value before the update phase its settling reads, though the phase changes them: a ring's, swept from where they
    // were left, and those a program sets a step after what it reads. And what each was when the phase last settled at the end of a step.
    // Settling again at the same instant (a run continued from a checkpoint, a parameter moved, a program's memory advanced) starts from
    // these, so it gives what the first gave when nothing changed, whether or not a ring settled.
    std::vector<std::size_t> settledFromIndexes;
    std::vector<EntityId> settledFromIds;
    Values settledFrom;
    void findSettledFromIndexes();
    bool programClocksPresent = false;
    bool programUpdatesPresent = false;
    // Under a whole-model method: whether a version 2 program in a node taking part in the stages advances after every accepted step,
    // and which nodes take part (the others are stepped on their own, and advance their programs in their substeps).
    bool programsAdvanceAtSteps = false;
    // The same without the nodes with events: an FMU in Model Exchange completes its integrator step there (fmi2CompletedIntegratorStep),
    // which changes its continuous dynamics only through an event it then asks for, so its derivatives stay those of its stages.
    bool memoryAdvancesAtSteps = false;
    std::vector<unsigned char> stageNodeMask;
    // A clock's tick changed some program's memory at the last global step's end: BDF's table, carried across global steps, starts again.
    bool programMemoryTicked = false;
    // `values` with the nodes with events' outputs worked out at the stages (applyStageValues) at `time`; `values` itself for a model
    // with none (docs/proposals/modelExchange.md, Q1).
    Values stageValuesScratch;
    // The switching conditions' latches, which an algebraic state's part with a condition reads as the stage terms do; none when events
    // are not located.
    const std::vector<double>* instantLatches() const { return switching ? &switching->latches : nullptr; }
    const Values& withStageValues(const Values& values, double time) {
        if (!hasInstantValues(executionPlan)) return values;
        stageValuesScratch = values;
        applyInstantSystem(executionPlan, stageValuesScratch, runControl.parameterValues, runControl.activeSchedules, time, providerRuntime.get(),
            InstantSolve::stage, instantLatches());
        return stageValuesScratch;
    }
    // The same at a step a whole-model method accepted, at its end: a ring of those outputs (the instant system, docs/proposals/
    // algebraicConstraints.md) keeps its values and its Jacobian there, which every solve until the next accepted point starts from.
    const Values& acceptedStageValues(const Values& values, double time) {
        if (!executionPlan.instantSystem) return withStageValues(values, time);
        stageValuesScratch = values;
        acceptInstantSystem(executionPlan, stageValuesScratch, runControl.parameterValues, runControl.activeSchedules, time, providerRuntime.get(),
            InstantSolve::stage, true, instantLatches());
        return stageValuesScratch;
    }
    // Into `values` at an accepted point of the run's own states (a global step's end, an instant, a start): applyStageValues for a model
    // without a ring, as it always was.
    void acceptStageValues(Values& values, double time, InstantSolve kind) {
        acceptInstantSystem(executionPlan, values, runControl.parameterValues, runControl.activeSchedules, time, providerRuntime.get(), kind, true, instantLatches());
    }
    // The instant system's settings, from the run's method, tolerances and `constraints`.
    void configureInstantSystem(const boost::property_tree::ptree& document, const boost::property_tree::ptree& configuration);
    void floorAlgebraicTolerances(const boost::property_tree::ptree& document, std::vector<double>& absolute) const;
    // The mass-matrix form under Rodas4, Rodas5P and BDF (docs/proposals/algebraicConstraints.md, stage 8): the algebraic states are states
    // of the method's, M y' = F(y, t) with M zero on their rows, each evaluation giving their residuals instead of solving them
    // (constraintFormAsked says when). `massMatrixScratch` holds an evaluation's values (explicit instant values worked out, algebraic
    // states as given) and `massMatrixResiduals` its residuals by plan state.
    bool massMatrixForm = false;
    Values massMatrixScratch;
    Values massMatrixResiduals;
    enum class ConstraintForm { automatic, stateSpace, massMatrix };
    static ConstraintForm constraintFormAsked(const boost::property_tree::ptree& configuration);
    // In the mass-matrix form, a schedule's corner within a rounding of the global step's start or end (no breakpoint there: it is dropped
    // as too close, scheduleBreakpoints): the step's residuals read the schedule as on the side of the corner the step lies on, so a step
    // landing on the end, whose last evaluation is just before it, never sees the jump that belongs to the next global step, and one
    // starting a rounding before the corner sees the value after it. NaN for none.
    double cornerAfterStart = std::numeric_limits<double>::quiet_NaN();
    double cornerBeforeEnd = std::numeric_limits<double>::quiet_NaN();
    double cornerEnd = std::numeric_limits<double>::quiet_NaN();
    double residualTime(double time) const {
        if (time < cornerAfterStart) return cornerAfterStart;
        if (time >= cornerBeforeEnd && time < cornerEnd) return std::nextafter(cornerBeforeEnd, -std::numeric_limits<double>::infinity());
        return time;
    }
    const Values& withResidualValues(const Values& values, double givenTime) {
        const double time = residualTime(givenTime);
        massMatrixScratch = values;
        massMatrixResiduals.assign(values.size(), 0.0);
        evaluateInstantResiduals(executionPlan, massMatrixScratch, runControl.parameterValues, runControl.activeSchedules, time, providerRuntime.get(),
            instantLatches(), massMatrixResiduals);
        return massMatrixScratch;
    }
    // The same for the switching conditions, in a copy of their own: a condition reading such an output is evaluated where the event
    // location asks, inside a step, never at the output's value at the step's start.
    Values switchingStageScratch;
    // Set while the conditions are read at a point whose algebraic states were just found (after a jump's solve, at the first reading of a
    // run or of a state restored): they are read from the values as they are, solving nothing. A solve there would start from the
    // latches the run held before, which at a first reading mean nothing (all false at a start, the session's last position after a
    // restore), and on a hysteresis would move a consistent state to the other branch.
    bool switchingReadsAsGiven = false;
    struct ReadingAsGiven {
        bool& flag;
        bool before;
        explicit ReadingAsGiven(bool& reading) : flag(reading), before(reading) { flag = true; }
        ~ReadingAsGiven() { flag = before; }
    };
    const Values& switchingValues(const Values& values, double time) {
        if (!hasInstantValues(executionPlan)) return values;
        if (switchingReadsAsGiven && executionPlan.instantSystem && executionPlan.instantSystem->implicit) return values;
        switchingStageScratch = values;
        applyInstantSystem(executionPlan, switchingStageScratch, runControl.parameterValues, runControl.activeSchedules, time, providerRuntime.get(),
            InstantSolve::stage, instantLatches());
        return switchingStageScratch;
    }
    // advance() for the programs of the nodes taking part in the stages, after a step an adaptive or stiff method accepted, at `time`
    // with its size, reading the states it reached; whether any program's memory changed.
    bool advanceProgramsAfter(double time, double step, const Values& accepted) {
        // Index reduction (stage 7): the Rate states the step reached moved back onto the derived conditions first, in the method's own
        // vector (whose next step then starts from them, its first stage evaluated again), and the algebraic states found from them.
        lastStepProjected = projectAtAcceptedSteps && projectDerived(time, const_cast<Values&>(accepted));
        if (lastStepProjected) {
            const bool changed = advanceProgramsWithin(time, step, accepted);
            return changed || true;
        }
        return advanceProgramsWithin(time, step, accepted);
    }
    // Index reduction (indexReduction.hpp): `values` projected onto the derived conditions, the sensitivities following; whether it moved.
    // Out of line and cold, so a run without reduction keeps its code as it was; its members are at the class's end.
    [[gnu::noinline, gnu::cold]] bool projectDerived(double time, Values& values, const std::vector<unsigned char>* allowed = nullptr,
                                                    const std::vector<unsigned char>* fixed = nullptr);
    // Whether it moved anything.
    bool startOntoDerivedConditions(double time);
    bool advanceProgramsWithin(double time, double step, const Values& accepted) {
        if (!providerRuntime) {
            acceptedStageValues(accepted, time);
            return false;
        }
        const auto before = providerRuntime->programMemory();
        advancePlanPrograms(executionPlan, acceptedStageValues(accepted, time), runControl.parameterValues, runControl.activeSchedules, time, step, false,
            providerRuntime.get(), stageNodeMask);
        const auto after = providerRuntime->programMemory();
        for (std::size_t index = 0; index < before.size() && index < after.size(); ++index) {
            for (std::size_t field = 0; field < before[index].fields.size(); ++field) {
                if (before[index].fields[field].words != after[index].fields[field].words) return true;
            }
        }
        return false;
    }
    // What was said while restoring programs' memory from a checkpoint (a field added or dropped since), told once on standard error.
    std::vector<std::string> programMemoryNotes;
    void restoreStartCheckpoint(const boost::property_tree::ptree& checkpoint);
    void prependContinuedResult(const std::filesystem::path& path, bool hasConfiguredBudget);
    // A result of version 3 (docs/resultFileFormat.md), when the run was asked for one (`resultVersion` in its configuration): written as
    // the run goes. `samples` and `checkpoints` then hold the newest alone, which may still be revised (settleIfParametersChanged): it
    // is written when the next one comes, and at the end.
    std::optional<ResultWriter> growing;
    // A fit's forward sensitivities (sensitivities.hpp), stepped beside the run when it asks for them; they only read the run.
    SensitivityRequest* sensitivityRequest = nullptr;
    std::unique_ptr<SensitivityTracker> sensitivityTracker;
    bool growingNoted = false;
    // The bytes a run's checkpoints may take (its configuration's `checkpointBudget`, 1 GiB by default), and how many samples apart they
    // are kept to stay within it: 1, a checkpoint at every sample, unless at that they would not fit (docs/proposals/largerProjects.md,
    // recommendation 17). Worked out from each checkpoint kept, and only ever made larger. A fork from a sample without one starts from
    // the one before it, the run being the same to the bit.
    double checkpointBudget = 1073741824.0;
    std::size_t checkpointEvery = 1;
    // The plugins' programs the run runs, as resultHeader writes them (pluginProgramsJson): worked out once, before they start.
    std::string pluginPrograms;
    std::size_t samplesSinceCheckpoint = 0;
    std::size_t keptCheckpointBytes = 0;
    std::size_t checkpointSize(const Checkpoint& checkpoint) const {
        return checkpointBytes(checkpoint, solverKindName(integration.method).size());
    }
    void fitCheckpointsToBudget(const Checkpoint& checkpoint, double atTime) {
        if (sessionMode || !(outputInterval > 0)) return;
        const double remainingSamples = std::max(0.0, std::floor((targetTime - atTime) / outputInterval + 1e-9));
        if (remainingSamples <= 0.0) return;
        const double bytes = static_cast<double>(checkpointSize(checkpoint));
        const double available = checkpointBudget - static_cast<double>(keptCheckpointBytes);
        const double maxFuture = available > 0.0 ? std::floor(available / bytes) : 0.0;
        if (maxFuture >= remainingSamples) return;
        const double wanted = maxFuture >= 1.0 ? std::ceil(remainingSamples / maxFuture) : remainingSamples + 1.0;
        if (wanted > static_cast<double>(checkpointEvery)) checkpointEvery = static_cast<std::size_t>(wanted);
    }
    // A run that ends at its last sample keeps a checkpoint there, whatever its spacing, so it is extended from where it ended.
    void keepLastCheckpoint() {
        if (checkpointEvery == 1 || samples.empty() || checkpoints.empty()) return;
        const double time = samples.back().time;
        if (time <= checkpoints.back().time + 1e-12 || std::abs(currentTime - time) > 1e-12) return;
        if (growing) checkpoints.back() = makeCheckpoint(time);
        else checkpoints.push_back(makeCheckpoint(time));
        keptCheckpointBytes += checkpointSize(checkpoints.back());
    }
    std::vector<std::size_t> stateOrder;
    void startGrowing();
    void writeNewest();
    void recordSample(double time);
    void encodeCheckpoint(const Checkpoint& checkpoint, protocol::ResultCheckpoint& encoded) const;
    std::optional<protocol::ResultCheckpoint> checkpointExtra(const Checkpoint& checkpoint) const;
    protocol::ResultFile resultHeader(const std::string& lifecycle, double simulationTime, bool completeSnapshot, int version);
    void writeSnapshot(const std::filesystem::path& path, protocol::ResultFile result, bool completeSnapshot);

    const boost::property_tree::ptree& configuration;
    std::filesystem::path outputPath;
    std::ostream* eventStream;
    double outputInterval;
    std::shared_ptr<ControlInbox> controlInbox;
#ifdef __EMSCRIPTEN__
    EmscriptenControlBuffer emscriptenControlBuffer;
#endif
    bool timeSettingsChecked;
    // How the run integrates: Euler node by node (the default), or a whole-model method, read and checked with the time settings,
    // before the model is compiled.
    IntegrationSettings integration;
    // A whole-model method's plan: which nodes are stepped, which programs held, which states integrated; and the held programs'
    // values for the step in progress, one list per node.
    WholeModelPlan wholeModel;
    std::vector<std::vector<EvaluatedContribution>> heldValues;
    // Dormand–Prince 5(4) and Tsit5: every state's absolute tolerance, the controller's memory (kept in checkpoints), the stiffness test and the
    // work done, for the result's summary.
    std::vector<double> absoluteToleranceByState;
    // Stage 4 (docs/proposals/modelExchange.md, Jacobians for Stiff): the states given an absolute tolerance of their own (an FMU's state so
    // given keeps it); each other state of an FMU integrated by Konjugate takes rtol times its nominal, read once its FMU has started and
    // again when an event says the nominals changed; the tolerance of the global step in progress, kept with them; how many times they changed.
    std::vector<unsigned char> ownAbsoluteTolerance;
    std::vector<double>* liveAbsoluteTolerance = nullptr;
    bool fmuNominalsRead = false;
    std::size_t fmuNominalChanges = 0;
    bool readFmuNominals(std::size_t eventNode);
    // The whole-model stability pass with the FMUs' derivatives, at a fresh run's start (stage 4): its findings as the validator words them.
    void assessStabilityWithFmus(const boost::property_tree::ptree& document, double time);
    void compileStiffJacobian();
    // At the run's start, each node with events that gives its own derivatives (an FMU's directional derivatives) compared with its finite
    // differences (compareNodeDerivatives): one that clearly disagrees, or cannot be compared, is differenced for the whole run (the stiff
    // methods' Jacobian, the sensitivities and the stability pass), said in a finding (docs/proposals/modelExchange.md, stage 4).
    void checkFmuDerivatives(const boost::property_tree::ptree& document, double time);
    struct FmuDerivativeCheck {
        EntityId nodeId = 0;
        NodeDerivativeComparison comparison;
    };
    std::vector<FmuDerivativeCheck> fmuDerivativeChecks;
    void prepareFmuNominals() {
        if (fmuNominalsRead || eventNodes.empty() || absoluteToleranceByState.empty() || !providerRuntime) return;
        bool all = true;
        for (std::size_t position = 0; position < eventNodes.size(); ++position) all = readFmuNominals(position) && all;
        fmuNominalsRead = all;
    }
    struct LiveTolerance {
        std::vector<double>*& slot;
        LiveTolerance(std::vector<double>*& into, std::vector<double>& tolerance) : slot(into) { slot = &tolerance; }
        ~LiveTolerance() { slot = nullptr; }
        LiveTolerance(const LiveTolerance&) = delete;
        LiveTolerance& operator=(const LiveTolerance&) = delete;
    };
    integrators::DormandPrince54Controller adaptiveController;
    integrators::DormandPrince54Stiffness adaptiveStiffness;
    integrators::DormandPrince54Statistics adaptiveStatistics;
    bool adaptiveStiffnessReported = false;
    // Rodas4: the model's structure worked out once (the integrated states, the Jacobian's pattern from the graph, its colours and
    // the sparse LU's ordering), the controller's memory (kept in checkpoints), the work done, and whether stages read the time.
    std::optional<integrators::Rodas4System> stiffSystem;
    integrators::Rodas4Controller stiffController;
    integrators::Rodas4Statistics stiffStatistics;
    bool stagesReadTimeAlways = false;
    // The stiff methods' exact Jacobian columns (docs/proposals/integrators.md, Jacobians for Rodas4 and BDF): the equations'
    // derivatives, compiled once; and under jacobian "check", the largest difference from finite differences seen, each entry scaled
    // as the error control sees the states and relative to the largest so scaled, where and when, over how many Jacobians.
    JacobianPlan jacobianPlan;
    double jacobianCheckLargest = 0;
    double jacobianCheckTime = 0;
    std::size_t jacobianCheckRow = 0;
    std::size_t jacobianCheckColumn = 0;
    std::size_t jacobianChecks = 0;
    // The Jacobian in the run's summary: how it was worked out, how many of its columns exactly, and the check's finding.
    void writeJacobianSummary(std::ostream& json) const {
        json << ",\"jacobian\":\"" << (integration.jacobian == JacobianMethod::finiteDifference ? "finiteDifference"
            : integration.jacobian == JacobianMethod::check ? "check" : "analytic") << '"'
             << ",\"exactColumns\":" << (stiffSystem ? stiffSystem->exactColumns : 0);
        if (integration.jacobian == JacobianMethod::check) {
            json << ",\"jacobianCheck\":{\"checks\":" << jacobianChecks << ",\"largestDifference\":" << jacobianCheckLargest;
            if (jacobianCheckLargest > 0) {
                // The states by their index in the run (plan.stateIds is sorted by id, not in that order).
                const auto idOf = [&](std::size_t index) {
                    for (const auto& [stateId, at] : executionPlan.stateIndexes) if (at == index) return stateId;
                    return EntityId{};
                };
                json << ",\"time\":" << jacobianCheckTime << ",\"rowStateId\":" << idOf(jacobianCheckRow)
                     << ",\"columnStateId\":" << idOf(jacobianCheckColumn);
            }
            json << '}';
        }
    }
    // Event location (docs/proposals/integrators.md, Event location), under every whole-model method for a model with switching
    // conditions: the conditions, their latches, the events located (how many instants, and the first thousand, each with its
    // condition), and whether a global step has had to stop locating (chattering). Under Euler, node by node, the conditions it does not
    // locate, for the run's summary.
    using SwitchingEvaluate = std::function<void(double, const Values&, std::vector<double>&)>;
    // A check's probe of the whole model's right-hand side (the run configuration's "rateProbe"): at the first global step, after its
    // conditions are latched, the stage derivatives and switching functions at each given (time, states), written to a file, for the Model
    // Exchange export's check that an FMU's derivatives are the engine's to the bit (tests/engine/fmiModelExchangeExport.mjs).
    std::vector<std::pair<double, Values>> rateProbePoints;
    std::string rateProbeOutput;
    EventPlan eventPlan;
    std::optional<integrators::Switching<SwitchingEvaluate>> switching;
    std::size_t eventInstants = 0;
    std::vector<std::pair<double, std::size_t>> eventList;
    // With functions shared by array members (recommendation 20): where each batch of the switching conditions' changes starts in their
    // `fired` (an event's flips, a reading's changes), for eventList to list the expanded model's functions in its order.
    std::vector<std::size_t> firedSegments;
    void markFired() {
        if (eventPlan.shared) firedSegments.push_back(switching->fired.size());
    }
    bool chatteringReported = false;
    std::vector<std::pair<EntityId, EntityId>> unlocated;
    // Nodes with events (an FMU integrated by Konjugate, docs/proposals/modelExchange.md, stage 2): the plan's indexes of the nodes, the
    // first switching function of each one's event indicators (after the event plan's own functions, `planFunctions`) and how many it has
    // (`fmuIndicators` in all). `exchangeEvents` under a whole-model method that locates events: the method is then given ExchangeEvents.
    // Where the last event was located on its step's interpolant (`locatedPoint`, at `locatedTime`). The FMU events taken at instants (a
    // located indicator, a time or step event, an input that changed), how many and the first thousand as (time, node); whether an instant
    // at a global step's start changed a state (BDF then starts its table again). `instantHook`, while an instant's rounds run: what each
    // round of resets is followed by, before the conditions are read again (the FMUs' new states written, the next round's updates run).
    std::vector<std::size_t> eventNodes;
    std::vector<std::size_t> eventNodeFunctions;
    std::vector<std::size_t> eventNodeIndicators;
    std::size_t planFunctions = 0;
    std::size_t fmuIndicators = 0;
    bool exchangeEvents = false;
    Values locatedPoint;
    double locatedTime = std::numeric_limits<double>::quiet_NaN();
    std::size_t fmuEventsTaken = 0;
    std::vector<std::pair<double, EntityId>> fmuEventList;
    bool exchangeJumped = false;
    // While the conditions chatter: the FMU indicators an internal step's start found changed (ExchangeEvents), for the instant there,
    // whether any has been taken so, and the global step it first was in, for the finding said once a run.
    std::vector<std::size_t> fmuChatterFlips;
    bool fmuChatterTaken = false;
    bool fmuChatterReported = false;
    std::function<void(double, Values&)> instantHook;
    // The re-arming record follows the method's own in a checkpoint for a model with resets or FMU indicators.
    bool armingRecorded() const { return hasAnyWholeResets() || fmuIndicators > 0; }
    // A node with events' program inputs, from `values` (stage values applied) at `time`, in its binding order.
    std::vector<double> nodeEventInputs(std::size_t node, const Values& values, double time) const;
    // Every FMU's event indicators at (time, values) after the event plan's functions in `out`.
    void evaluateFmuIndicators(double time, const Values& values, std::vector<double>& out);
    // An FMU's own event in a step from `from` to `to`: true with `when` = `from` for a step event pending or a time event already due,
    // or with the earliest time event in (from, to].
    bool fmuEventIn(double from, double to, double& when);
    // The instant at `time` (docs/proposals/modelExchange.md, Events; docs/proposals/resetAtEvent.md, The instant): every FMU's event update
    // and every reset that fires read the values just before it and are applied together, what they change taken in the next round, until
    // none takes an event and no reset fires. `atEvent` at an event a step landed on (FMUs whose indicators flipped there take an event);
    // otherwise a global step's start (each FMU takes one for an input that jumped there, or one of its own that is due). `withResets` false
    // at a run's start, when the resets' conditions are read without firing. Whether a state changed.
    bool applyInstant(double time, Values& values, bool atEvent, bool withResets = true);
    // Under Euler, node by node, at a global step's start: each FMU's events of its own that are due, and its discrete inputs and
    // parameters that changed there.
    void applyEulerFmuInstant(double time, Values& values, bool resetsFired = false);
    // A live session's restore with states replaced: an external event for every FMU, which takes the new states there.
    void applyRestoreEvent(double time);
    // Back at a checkpoint with its states as they were (a continued run's start, a session's restore without overrides): each FMU that
    // finds a tunable parameter or discrete input changed since the checkpoint takes it in an event update, and the states it reads back
    // there are the run's (a reinit). Nothing at all when none changed, so a continued run is the whole run to the bit.
    void takeFmuChangesSinceCheckpoint(double time);
    void writeFmuEventResult(std::size_t eventNode, const NodeEventResult& result, double time, Values& values);
    // Each FMU's next time event strictly between `from` and `to` added to a method's breakpoints, which stay sorted.
    void addFmuBreakpoints(std::vector<double>& breakpoints, double from, double to);
    // Resets (docs/proposals/resetAtEvent.md), for a model with any. Every reset of the plan, node by node in plan order, as (node, its place
    // among the node's resets). Under a whole-model method, `wholeResets` applies them at located events and at global steps' instants, each
    // condition holding as its switching functions' latches say. Under Euler, node by node, each node applies its own at its substeps' ends,
    // and the run keeps whether each held at the last global step's end (`eulerResetHeld`, by node), so an Update, a control or a schedule
    // that makes one true at the global step's instant fires it there; that is the method's hidden state in a checkpoint.
    // A relationship's reset (stage 3) follows every node's, in plan order, `reset` its place among the plan's relationship resets; under
    // Euler, node by node, it is applied to the whole state vector at global steps (`eulerRelationshipHeld`), since a node's substeps cannot
    // set another node's states.
    // Packed (twelve bytes), since a relationship array may have a million (docs/relationshipArrays.md): a node's or a reset's place
    // beyond 2^32 − 1 is refused when the places are made.
    struct ResetPlace {
        std::uint32_t node = 0;
        std::uint32_t reset = 0;
        bool relationship = false;
        ResetPlace(std::size_t node_, std::size_t reset_, bool relationship_ = false)
            : node(static_cast<std::uint32_t>(node_)), reset(static_cast<std::uint32_t>(reset_)), relationship(relationship_) {
            if (node_ > UINT32_MAX || reset_ > UINT32_MAX) throw std::runtime_error("A model has more resets than a run can place.");
        }
    };
    std::vector<ResetPlace> resetPlaces;
    std::vector<unsigned char> eulerRelationshipHeld;
    // A reset's entry (an array member's made for it, docs/relationshipArrays.md).
    CompiledReset resetAt(std::size_t place) const {
        const auto& at = resetPlaces[place];
        return at.relationship ? executionPlan.relationshipResets->entry(at.reset) : executionPlan.nodes[at.node].resets->resets[at.reset];
    }
    using ResetHeldFunction = std::function<void(double, const Values&, std::vector<unsigned char>&)>;
    using ResetValuesFunction = std::function<void(double, const Values&, const std::vector<unsigned char>&, std::vector<double>&)>;
    std::optional<integrators::Resets<ResetHeldFunction, ResetValuesFunction>> wholeResets;
    // Fan-out reset state for models with relationship arrays (recommendation 20).
    bool wholeArrayResets = false;
    std::vector<unsigned char> plainWholeHeld;
    std::vector<double> prevWholeLatches;
    std::vector<unsigned char> arrayNonCrossingHeld;
    bool anyArrayHasNonCrossings = false;
    struct ArrayNonCrossingMap {
        std::size_t base = 0;
        std::size_t perMember = 0;
        std::vector<std::size_t> resetSlot;
    };
    std::vector<ArrayNonCrossingMap> arrayNonCrossingMaps;
    std::vector<std::size_t> uniqueCrossingFunctions;
    std::vector<std::vector<unsigned char>> eulerUniqueConds;
    std::vector<std::vector<unsigned char>> eulerUniqueSides;
    bool eulerUniqueCondEstablished = false;
    std::vector<std::vector<unsigned char>> eulerResetHeld;
    bool eulerResetsEstablished = false;
    bool hasAnyWholeResets() const noexcept { return wholeResets.has_value() || wholeArrayResets; }
    void establishWholeResets();
    bool applyWholeArrayResets(double time, Values& values, bool atEvent);
    void applyEulerArrayGlobalResets(double time, Values& values, bool flow, const Values* beforeResets);
    bool applyFiringResets(double time, std::size_t round, Values& values, const std::vector<std::size_t>& firingList,
                           const std::vector<double>& firingValues);
    void evaluateFiringResetValues(double time, const Values& values, const std::vector<std::size_t>& firingList,
                                   std::vector<double>& firingValues) const;
    // The resets applied: how many, and the first thousand, each with its place in resetPlaces, round and values before and after.
    struct ResetEvent {
        double time = 0;
        std::size_t reset = 0;
        std::size_t round = 0;
        double before = 0;
        double after = 0;
    };
    std::size_t resetsFired = 0;
    std::vector<ResetEvent> resetEventList;
    // The Zeno guard: each reset's firings in this global step, the first of their times, and its last four.
    std::vector<std::uint32_t> resetFiringsThisStep;
    std::vector<std::uint32_t> firedResetPlacesThisStep;
    std::size_t mostFiredResetThisStep() const noexcept {
        std::size_t best = 0;
        std::uint32_t bestCount = 0;
        for (const auto place : firedResetPlacesThisStep) {
            const auto count = resetFiringsThisStep[place];
            if (count > bestCount || (count == bestCount && place < best)) {
                bestCount = count;
                best = place;
            }
        }
        return best;
    }
    void clearResetFiringsThisStep() noexcept {
        for (const auto place : firedResetPlacesThisStep) resetFiringsThisStep[place] = 0;
        firedResetPlacesThisStep.clear();
    }
    // The first and last four times of each reset that fired in this global step, only for those (a relationship array may have a million
    // resets): the Zeno guard reads them for the step's busiest reset alone.
    struct ResetTimes {
        double first = 0;
        std::array<double, 4> last{};
    };
    std::unordered_map<std::uint32_t, ResetTimes> resetTimesThisStep;
    std::size_t resetsThisGlobalStep = 0;
    bool resetConflictReported = false;
    // Kicks added together (docs/proposals/resetAtEvent.md, Additive kicks): on how many state-instants two or more kicks were added to one
    // state, and the first (its place in resetPlaces, when, how many), for the run's summary.
    std::size_t kickInstants = 0;
    std::size_t kicksPlace = 0;
    double kicksTime = 0;
    std::size_t kicksCount = 0;
    void noteKicks(std::size_t place, double time, std::size_t count, std::size_t instants) {
        if (!instants) return;
        if (!kickInstants) {
            kicksPlace = place;
            kicksTime = time;
            kicksCount = count;
        }
        kickInstants += instants;
    }
    // Records the resets `fired` (Resets' indexes are places in resetPlaces under a whole-model method) and checks the Zeno guard.
    void recordResets(const std::vector<integrators::ResetFiring>& fired);
    void recordResetEvent(std::size_t place, double time, std::size_t round, double before, double after);
    // Under a whole-model method: the resets firing at `time` applied to `values`, the latches read again after each round.
    // `atEvent`: at an event a step landed on, where a crossing that flipped there happened along the flow (never at a global step's instant).
    bool applyWholeResets(double time, Values& values, bool atEvent = false);
    // After a round of resets at an instant: algebraic states found again from the states the round left, from the values just before, by
    // the start's damped Newton, and kept (docs/proposals/algebraicConstraints.md, Consistent reinitialisation), so the next round and the
    // conditions read again see consistent values. Nothing for a model without one.
    // A part with a condition is solved on the branch the conditions take after the jump, not on the branch before it: the conditions read
    // again (their functions reading the algebraic states as solved with the latches they hold), the algebraic states solved with them,
    // and again, until the latches agree with the values; each latch that changed recorded as a change at `time` (`record`: not at a run's
    // first reading), so the relatch that follows a round finds nothing more to change.
    // `fixed` (by plan state): states the projection onto derived conditions keeps where they are (a twin's measured states).
    void resolveConstraintsAfterJump(double time, Values& values, bool record = true, const std::vector<unsigned char>* fixed = nullptr) {
        if (!executionPlan.instantSystem || !executionPlan.instantSystem->implicit) return;
        // After reduction (stage 7), a jump of a constrained Rate state (a pendulum's speed) is followed by projection onto the derived
        // conditions, as an impact is; a state restored as it was kept is on them already, and is not moved.
        projectDerived(time, values, nullptr, fixed);
        if (!switching || !executionPlan.instantSystem->latchedResidualNodes) {
            acceptStageValues(values, time, InstantSolve::jump);
            return;
        }
        const auto before = switching->latches;
        // First found by the jump's damped search with the latches as they are (the branch the run was on), then the conditions read from
        // those values, solving nothing, and found again on the branches they take, until the two agree.
        ReadingAsGiven reading(switchingReadsAsGiven);
        std::vector<double> read = switching->latches;
        acceptStageValues(values, time, InstantSolve::jump);
        // Each algebraic state's least and greatest value over the passes' solves.
        const auto& constrained = executionPlan.constraintStates;
        std::vector<double> lowest(constrained.size()), highest(constrained.size());
        for (std::size_t index = 0; index < constrained.size(); ++index) lowest[index] = highest[index] = values[constrained[index]];
        const auto spread = [&]() {
            for (std::size_t index = 0; index < constrained.size(); ++index) {
                lowest[index] = std::min(lowest[index], values[constrained[index]]);
                highest[index] = std::max(highest[index], values[constrained[index]]);
            }
        };
        constexpr std::size_t passes = 8;
        bool settled = false;
        for (std::size_t pass = 0; pass < passes && !settled; ++pass) {
            switching->relatch(time, values);
            settled = switching->latches == read;
            if (settled) break;
            read = switching->latches;
            acceptStageValues(values, time, InstantSolve::jump);
            spread();
        }
        // Still disagreeing: each branch's values turn the conditions to the other (two switches each turning the other off). There is no
        // consistent point to go on from, so the run stops, naming the algebraic states, rather than going on from the last branch tried
        // (where the conditions, read again at the next event, would flip without end).
        // Unless every branch gave the algebraic states the same values to within a hundred times what the solve finds them to: then the
        // conditions that turn sit on zero to within the solve's own accuracy, finer than a condition waits to move clear of zero after
        // an event (1e-10 of its largest magnitude), so the solve's last digits turn them, not the model. Each is kept on the branch the
        // jump gave it, the states found on it, and it waits to move clear of zero, as after an event.
        if (!settled) {
            switching->relatch(time, values);
            const auto& settings = executionPlan.instantSystem->settings;
            bool withinSolve = true;
            for (std::size_t index = 0; index < constrained.size() && withinSolve; ++index) {
                const auto state = constrained[index];
                withinSolve = highest[index] - lowest[index] <= 100.0 * integrators::instantScale(settings, state, values[state]) * integrators::instantThreshold(settings);
            }
            if (switching->latches != read && withinSolve) {
                std::vector<std::size_t> turning;
                for (std::size_t index = 0; index < read.size(); ++index) {
                    if (switching->latches[index] == read[index]) continue;
                    switching->latches[index] = before[index];
                    turning.push_back(index);
                }
                acceptStageValues(values, time, InstantSolve::jump);
                switching->evaluate(time, values, switching->values);
                for (const auto index : turning) {
                    switching->armed[index] = 0;
                    if (!switching->resetArming.empty() && switching->resetArming[index]) {
                        switching->overshoots[index] = std::max(switching->overshoots[index], std::abs(switching->values[index]));
                    }
                }
            } else if (switching->latches != read) {
                const auto& states = executionPlan.constraintStates;
                std::ostringstream message;
                message << std::setprecision(6) << "At t = " << time << " s the conditions in the equations of " << stateListText(executionPlan, states)
                        << " did not settle after a jump: found on one branch, " << (states.size() == 1 ? "it turns" : "they turn")
                        << " a condition to the other, " << passes << " times over. The equations may have no consistent values there, as with "
                        << "two switches that each turn the other.";
                throw CodedError("constraintConditionsDidNotSettle", message.str(),
                    stateListArguments(executionPlan, states).number("time", time).number("tries", static_cast<double>(passes)));
            }
        }
        if (!record) return;
        markFired();
        for (std::size_t index = 0; index < before.size(); ++index) {
            if (switching->latches[index] != before[index]) switching->fired.emplace_back(time, index);
        }
    }
    // At an event a step landed on, inside a global step: the algebraic states found at the event, from the Rate states there (the step
    // to it is accepted, so they are kept there), for the resets and the FMUs' updates that read them. With a part with a condition, on
    // the branches the conditions take there (resolveConstraintsAfterJump). Nothing for a model without algebraic states.
    void findAlgebraicStatesAtEvent(double time, Values& values) {
        if (!executionPlan.instantSystem || !executionPlan.instantSystem->implicit) return;
        if (switching && executionPlan.instantSystem->latchedResidualNodes) resolveConstraintsAfterJump(time, values);
        else acceptStageValues(values, time, InstantSolve::stage);
    }
    // Crossings (docs/proposals/resetAtEvent.md, Addendum: crossing operators). Under a whole-model method: whether the model has any, and each
    // crossing function put exactly on zero by a jump or at the start, whose next flip is no crossing. After a jump, each crossing function a
    // rounding clear of zero is read as it now is, without counting it (`resyncCrossings`). Under Euler, node by node, with a relationship's
    // crossing: each relationship crossing's side at the global step's start, after its jumps.
    bool wholeCrossings = false;
    std::vector<unsigned char> crossingZero;
    void resyncCrossings(double time, const Values& values);
    std::vector<unsigned char> eulerRelationshipSides;
    // Under Euler, node by node: the resets whose conditions changed at the global step's instant, before its nodes are integrated; and
    // whether each held at its end, after.
    void applyEulerBoundaryResets(double time, Values& values);
    // With relationships' resets (stage 3): every reset, the nodes' and then the relationships', applied together to the whole state vector
    // at a global step's instant, at its start (what an Update, a control or a schedule made true) and at its end, before its Updates.
    void applyEulerGlobalResets(double time, Values& values, bool flow = false, const Values* beforeResets = nullptr);
    void readEulerResetHeld(double time, const Values& values);
    void reportResetConflict(double time, std::size_t taken, std::size_t dropped);
    // A firing of a node's reset under Euler, node by node, or the note of a conflict (ResetFiringRecord::conflict); `offset` is the
    // node's first reset's place in the run's list.
    void recordEulerFiring(std::size_t offset, const ResetFiringRecord& firing);
    [[noreturn]] void throwZeno(std::size_t place, double time) const;
    void writeResetEvent(std::ostream& json, const ResetEvent& event, std::size_t index) const {
        const auto& reset = resetAt(event.reset);
        json << (index ? "," : "") << "{\"time\":" << event.time << ",\"resetId\":" << reset.resetId << ",\"stateId\":" << reset.stateId
             << ",\"round\":" << event.round << ",\"before\":" << event.before << ",\"after\":" << event.after << '}';
    }
    // BDF: its table of differences, order and step (kept in checkpoints), the work done, and the controls as they were at the last
    // global step's end: a live parameter set or a new intervention starts its table again at order 1.
    integrators::BdfHistory bdfHistory;
    integrators::BdfStatistics bdfStatistics;
    EntityValues bdfParameterValues;
    std::size_t bdfSchedules = 0;
    // The switching conditions' latches BDF's table was built under: a condition that flips at a global step's start starts it again.
    std::vector<double> bdfLatches;
    // The hidden state a checkpoint taken now keeps: the controller's memory under Adaptive and Stiff, BDF's table under BDF, and the
    // conditions' latches when events are located; nothing under every other method.
    // With resets under a whole-model method, the record continues with what re-arms their conditions (docs/proposals/resetAtEvent.md,
    // Checkpoints and restart): each switching function's overshoot at its last event, and the instant and point a change was put at a
    // step's start from, little-endian doubles. Written only for a model with resets, so every other record keeps its layout.
    std::size_t resetArmingSize() const { return armingRecorded() ? 8 * (switching->comparisons.size() + 2) : 0; }
    std::string resetArmingRecord() const {
        std::string tail;
        const auto append = [&](double value) {
            std::uint64_t bits = 0;
            std::memcpy(&bits, &value, sizeof bits);
            for (int byte = 0; byte < 8; ++byte) tail.push_back(static_cast<char>((bits >> (8 * byte)) & 0xffU));
        };
        for (const auto overshoot : switching->overshoots) append(overshoot);
        append(switching->floorStart);
        append(switching->floorTime);
        return tail;
    }
    void readResetArming(const std::string& tail) {
        const auto read = [&](std::size_t offset) {
            std::uint64_t bits = 0;
            for (int byte = 7; byte >= 0; --byte) bits = (bits << 8) | static_cast<unsigned char>(tail[offset + static_cast<std::size_t>(byte)]);
            double value = 0;
            std::memcpy(&value, &bits, sizeof value);
            return value;
        };
        for (std::size_t index = 0; index < switching->overshoots.size(); ++index) switching->overshoots[index] = read(8 * index);
        switching->floorStart = read(8 * switching->overshoots.size());
        switching->floorTime = read(8 * switching->overshoots.size() + 8);
    }
    // Past this many resets, Euler's record of which hold is written as runs (version 2) rather than a byte each (version 1).
    static constexpr std::size_t eulerHeldRunsAbove = 4096;
    std::string solverState() const {
        auto record = methodSolverState();
        if (armingRecorded() && switching && !record.empty()) record += resetArmingRecord();
        return record;
    }
    std::string methodSolverState() const {
        // Euler, node by node, with resets: whether each reset's condition held at the global step's end (docs/proposals/resetAtEvent.md,
        // Checkpoints and restart), version byte 1 then a byte per reset in plan order. Every other Euler checkpoint stays empty.
        if (integration.method == IntegrationMethod::nodeByNode) {
            if (resetPlaces.empty()) return {};
            const auto heldAt = [&](const ResetPlace& place) {
                const auto& held = place.relationship ? eulerRelationshipHeld : eulerResetHeld[place.node];
                return held.size() > place.reset && held[place.reset];
            };
            // More resets than a model of its own nodes has (a relationship array's members can number a million): version byte 2, then
            // the lengths of the runs of equal bytes, alternately of 0s and of 1s from a run of 0s (which may be empty), each a LEB128
            // number, so a checkpoint of a million resets that mostly do not hold is a few bytes, not a megabyte.
            if (resetPlaces.size() > eulerHeldRunsAbove) {
                std::string record(1, '\x02');
                const auto write = [&](std::uint64_t length) {
                    do {
                        const auto low = static_cast<unsigned char>(length & 0x7f);
                        length >>= 7;
                        record.push_back(static_cast<char>(length ? low | 0x80 : low));
                    } while (length);
                };
                bool current = false;
                std::uint64_t run = 0;
                for (const auto& place : resetPlaces) {
                    if (heldAt(place) != current) {
                        write(run);
                        current = !current;
                        run = 0;
                    }
                    ++run;
                }
                write(run);
                return record;
            }
            std::string record(1, '\x01');
            for (const auto& place : resetPlaces) record.push_back(heldAt(place) ? 1 : 0);
            return record;
        }
        if (integration.method == IntegrationMethod::bdf) {
            return switching ? encodeBdfSolverState(bdfHistory, &switching->latches, &switching->armed) : encodeBdfSolverState(bdfHistory);
        }
        if (switching) {
            const bool stiff = isStiff(integration);
            return encodeEventSolverState(stiff ? stiffController.proposedStep : isAdaptive(integration) ? adaptiveController.proposedStep : 0.0,
                stiff ? stiffController.previousError : adaptiveController.previousError, stiff ? stiffController.previousStep : 0.0,
                switching->latches, switching->armed);
        }
        if (isStiff(integration)) return encodeStiffSolverState(stiffController.proposedStep, stiffController.previousError, stiffController.previousStep);
        return isAdaptive(integration) ? encodeAdaptiveSolverState(adaptiveController.proposedStep, adaptiveController.previousError) : std::string();
    }
    // The controller started afresh: its first step chosen again by the initial step algorithm; every condition read afresh.
    // The conditions' latches a checkpoint's solver record holds (resetSolverState reads them so), without touching anything else; empty
    // when the record holds none.
    std::vector<double> recordedLatches(const std::string& whole) {
        if (!switching) return {};
        std::string record = whole;
        if (armingRecorded() && record.size() > resetArmingSize()) record.resize(record.size() - resetArmingSize());
        std::vector<double> latches = switching->latches;
        std::vector<unsigned char> armed = switching->armed;
        if (integration.method == IntegrationMethod::bdf) {
            integrators::BdfHistory history;
            if (stiffSystem && decodeBdfSolverState(record, stiffSystem->integratedStates.size(), executionPlan.initialStates.size(), history, &latches, &armed)) return latches;
            return {};
        }
        double proposed = 0, previousError = 0, previousStep = 0;
        if (decodeEventSolverState(record, proposed, previousError, previousStep, latches, armed)) return latches;
        return {};
    }
    void resetSolverState(const std::string& whole = {}) {
        // A model with resets: the conditions' re-arming after the method's own record.
        std::string record = whole;
        std::string arming;
        if (armingRecorded() && switching && record.size() > resetArmingSize()) {
            arming = record.substr(record.size() - resetArmingSize());
            record.resize(record.size() - resetArmingSize());
        }
        if (armingRecorded() && switching) {
            std::fill(switching->overshoots.begin(), switching->overshoots.end(), 0.0);
            switching->floorStart = switching->floorTime = std::numeric_limits<double>::quiet_NaN();
        }
        adaptiveController = {};
        stiffController = {};
        // BDF: its table (and, when events are located, the conditions' latches) from its own record.
        bdfHistory = {};
        bdfParameterValues = runControl.parameterValues;
        bdfSchedules = runControl.activeSchedules.size();
        if (integration.method == IntegrationMethod::bdf) {
            if (switching) switching->reset();
            if (stiffSystem && decodeBdfSolverState(record, stiffSystem->integratedStates.size(), executionPlan.initialStates.size(), bdfHistory,
                    switching ? &switching->latches : nullptr, switching ? &switching->armed : nullptr) && switching) {
                switching->established = true;
                // Each reset's condition holds as its latches say, as it did when the checkpoint was taken.
                if (hasAnyWholeResets()) establishWholeResets();
                if (armingRecorded() && !arming.empty()) readResetArming(arming);
            }
            bdfLatches = switching ? switching->latches : std::vector<double>{};
            return;
        }
        if (switching) {
            switching->reset();
            double proposed = 0;
            double previousError = 0;
            double previousStep = 0;
            if (decodeEventSolverState(record, proposed, previousError, previousStep, switching->latches, switching->armed)) {
                switching->established = true;
                if (hasAnyWholeResets()) establishWholeResets();
                if (armingRecorded() && !arming.empty()) readResetArming(arming);
                if (proposed > 0 && isStiff(integration)) {
                    stiffController.proposedStep = proposed;
                    stiffController.previousError = previousError;
                    stiffController.previousStep = previousStep;
                } else if (proposed > 0 && isAdaptive(integration)) {
                    adaptiveController.proposedStep = proposed;
                    adaptiveController.previousError = previousError;
                }
            }
            return;
        }
        if (isAdaptive(integration)) decodeAdaptiveSolverState(record, adaptiveController.proposedStep, adaptiveController.previousError);
        if (isStiff(integration)) decodeStiffSolverState(record, stiffController.proposedStep, stiffController.previousError, stiffController.previousStep);
        // Euler, node by node, with resets: each condition's state at the checkpoint's global step, or read afresh at the next step's start.
        if (integration.method == IntegrationMethod::nodeByNode && !resetPlaces.empty()) {
            eulerResetsEstablished = false;
            eulerUniqueCondEstablished = false;
            // Each reset's byte, from version 1's bytes or version 2's runs; a record that does not say every reset is not used.
            std::vector<unsigned char> bytes;
            if (record.size() == 1 + resetPlaces.size() && record[0] == 1) {
                bytes.assign(record.begin() + 1, record.end());
            } else if (!record.empty() && record[0] == 2) {
                bool current = false;
                bool intact = true;
                for (std::size_t at = 1; at < record.size() && intact;) {
                    std::uint64_t length = 0;
                    unsigned shift = 0;
                    while (true) {
                        if (at >= record.size() || shift > 63) { intact = false; break; }
                        const auto byte = static_cast<unsigned char>(record[at++]);
                        length |= static_cast<std::uint64_t>(byte & 0x7f) << shift;
                        shift += 7;
                        if (!(byte & 0x80)) break;
                    }
                    if (!intact || length > resetPlaces.size() - bytes.size()) { intact = false; break; }
                    bytes.insert(bytes.end(), length, current ? 1 : 0);
                    current = !current;
                }
                if (!intact || bytes.size() != resetPlaces.size()) bytes.clear();
            }
            if (!bytes.empty() && bytes.size() == resetPlaces.size()) {
                for (std::size_t index = 0; index < resetPlaces.size(); ++index) {
                    const auto& place = resetPlaces[index];
                    auto& held = place.relationship ? eulerRelationshipHeld : eulerResetHeld[place.node];
                    held.resize(place.relationship ? executionPlan.relationshipResets->size() : executionPlan.nodes[place.node].resets->resets.size(), 0);
                    held[place.reset] = bytes[index];
                }
                eulerResetsEstablished = true;
            }
        }
    }
    std::chrono::steady_clock::time_point planningStartedAt;
    std::shared_ptr<const ExecutionPlan> plan;
    const ExecutionPlan& executionPlan;
    std::unique_ptr<ProviderRuntime> providerRuntime;
    DependencyGraph dependencyGraph;
    ExecutionSettings executionSettings;
    PartitionPlan partitionPlan;
    double maximumPartitionCutFraction = 0;
    ExecutionBackendDecision backendDecision;
    std::uint64_t planningNanoseconds = 0;
    std::unique_ptr<StepExecutor> stepExecutor;
    std::size_t activeWorkerThreads = 1;
    Values states;
    std::unordered_map<EntityId, std::size_t> nodeSubsteps;
    std::vector<EntityId> nodeIds;
    std::vector<NodeRuntimeMetrics> nodeMetrics;
    // The stages whose summed nodes (WholeModelPlan::summedNodes) were summed in one pass, and the time their shared values and sums
    // took: added to those nodes' metrics when the metrics are written (settleSummedMetrics), each node's share by its terms.
    std::uint64_t summedStages = 0;
    std::uint64_t summedNanoseconds = 0;
    void settleSummedMetrics();
    // Under an executor that does not time its nodes (the serial one), the terms each node evaluated in the whole-model global steps
    // since the metrics were last settled, its summed stages counted apart, and those steps' time less what their stepped nodes timed
    // themselves: shared among the nodes by these terms when the metrics are written (settleSummedMetrics), not at every step, whose
    // pass over every node cost a large graph's step as much as its sums. And the whole-model global steps taken since, and the
    // integrator steps they took, which every node's invocations and every staged node's substeps count.
    std::vector<std::uint64_t> stepTermWeights;
    std::uint64_t stepSummedStages = 0;
    std::uint64_t stepUntimedNanoseconds = 0;
    std::uint64_t wholeModelSteps = 0;
    std::uint64_t wholeModelTakenSteps = 0;
    std::uint64_t synchronizationComputeNanoseconds = 0;
    std::vector<Sample> samples;
    // The parts recorded with each sample (recordedParts), and their values from the states as they stand at `time`, with the
    // parameters as they stand then. Working them out reads the states and changes nothing.
    bool recordArrayParts = false;
    std::unordered_set<EntityId> omittedArrayIds;
    std::vector<RelationshipArrayInfo> omittedArrays;
    std::vector<RecordedPart> partTable;
    Values partsAt(double time) const {
        return evaluateRecordedParts(executionPlan, states, runControl.parameterValues, runControl.activeSchedules, time, omittedArrayIds);
    }
    std::vector<Checkpoint> checkpoints;
    // The interventions of the run this one continues, before the restart: written first, so the result keeps the whole record.
    std::vector<protocol::Intervention> continuedInterventions;
    std::vector<Sample> pendingEventSamples;
    std::unordered_set<EntityId> stabilityMonitoredNodeIds;
    std::optional<DuringRunStabilityMonitor> stabilityMonitor;
    std::vector<DuringRunStabilityFinding> stabilityFindings;
    std::chrono::steady_clock::time_point lastControlReadAt;
    // The clock is looked at every controlClockStride-th call of refreshRunControl, not at every step: a small model's step lasts well under
    // a microsecond, and a look at the clock each one was a large part of its run. The stride follows the steps' pace, so that the looks
    // stay a quarter of a millisecond to a millisecond apart, well inside the 10 ms at which commands are read.
    std::uint32_t controlClockStride = 1;
    // Each node's share of a serial step's time (StepExecutor::shareStepTime), kept from one step to the next.
    std::vector<std::uint64_t> stepTimeShares;
    // A node-by-node step's start and its shared terms' values, kept from one step to the next (integrateStep).
    Values stepSnapshot;
    std::vector<double> stepSharedScratch;
    std::uint32_t controlCallsUntilClock = 0;
    std::chrono::steady_clock::time_point lastClockLookAt;
    // How many parameter changes the algebraic states were last set with (see settleIfParametersChanged).
    std::size_t settledInterventions = 0;
    // How many times a ring of settling Updates stopped at its limit without settling; for each such ring (by its index in
    // the plan's settleGroups), its finding in stabilityFindings and the steps it failed in; and what to call each state.
    std::size_t ringsUnsettled = 0;
    struct UnsettledRingRecord { std::size_t finding = 0; std::size_t times = 0; double largestChange = 0; EntityId largestState = 0; };
    std::unordered_map<std::size_t, UnsettledRingRecord> unsettledRingRecords;
    std::unordered_map<EntityId, std::string> stateLabels;
    // A session's own: the states it sends samples of, its checkpoints (one every checkpointInterval from the time it began,
    // the latest pass through each kept), the time it was last restored to and how many steps it has taken since, the step
    // counter partitions are told (never reused), and the states the model computes from others, which cannot be set.
    bool sessionMode = false;
    std::vector<std::size_t> reportedIndexes;
    double checkpointInterval = 0;
    double sessionOrigin = 0;
    std::map<long long, Checkpoint> sessionCheckpoints;
    double baseTime = 0;
    long long stepsSinceBase = 0;
    // Global steps between samples: the output interval is a whole number of them (checkTimeSettings). A run samples after every
    // outputSteps-th step counted from its start, so its samples fall on the same steps however long it runs; a time accumulated
    // interval by interval drifted from the step's own time and, late in a long run, missed a sample.
    long long outputSteps = 1;
    std::size_t stepCounter = 0;
    std::unordered_set<std::size_t> algebraicIndexes;

public:
    std::chrono::steady_clock::time_point lastPublishedAt;
    // How long the last publication took: the next waits ten times that (at least 250 ms), so a model whose result header is large (a
    // thousand nodes' metrics, states and dependencies, a megabyte of it) spends at most about a tenth of its run publishing.
    std::chrono::steady_clock::duration lastPublicationCost{};
    // Starts a fit's sensitivities from the run's first sample, or says why it cannot.
    void startSensitivities(SensitivityRequest& request);
    // Gives up the sensitivities for the rest of the run, saying why; the run goes on.
    void dropSensitivities(const std::string& reason);
    // Work on the sensitivities, when the run has them: anything it throws gives them up, and never reaches the run.
    template <typename Work>
    void trackSensitivities(Work&& work) {
        if (!sensitivityTracker) return;
        try {
            work(*sensitivityTracker);
        } catch (const std::exception& error) {
            dropSensitivities(error.what());
        }
    }
    // Stages 6 and 7 (docs/proposals/algebraicConstraints.md), kept after everything a run without them reads, so its layout is as it was.
    // Rings of settling Updates solved at once by Newton (numerics.settleRings "solve"): solves and iterations, for the result's summary.
    UpdateRingStatistics updateRingStatistics;
    // Index reduction: what the projections did, whether the method projects at its accepted steps and whether the last one moved
    // anything, the levels it moved (for the sensitivities), and what the start moved onto the derived conditions (each state and how far).
    ProjectionStatistics projectionStatistics;
    bool projectAtAcceptedSteps = false;
    bool lastStepProjected = false;
    std::vector<ProjectionLevel> projectionApplied;
    std::vector<std::pair<std::size_t, double>> startAdjusted;
    // The start's projection as it was applied (each level's moved states and where they began), for the sensitivities' start.
    std::vector<ProjectionLevel> startProjection;
    // The compute time is measured over a stretch of steps, from the first step's start to the next sample, status, checkpoint or end
    // of an advance (closeTimedStretch), not step by step: a small model's step lasts well under a microsecond, and two clock reads a
    // step were a sixth of its run. The stretch also counts what the run does between its steps there (reading commands, the
    // output step test); a run paced to the clock closes it at each step, so that no wait for the clock is counted.
    bool timedStretchOpen = false;
    std::uint64_t timedStretchStartedAt = 0;
    // What the stretch's stepped nodes measured themselves (a whole-model step), left out of the time shared among the others.
    std::uint64_t timedStretchSteppedNanoseconds = 0;
    void openTimedStretch() {
        if (timedStretchOpen) return;
        timedStretchStartedAt = computeClockNanoseconds();
        timedStretchOpen = true;
    }
    void closeTimedStretch();
};

bool Simulation::projectDerived(double time, Values& values, const std::vector<unsigned char>* allowed, const std::vector<unsigned char>* fixed) {
    if (!executionPlan.indexReduction || !executionPlan.instantSystem) return false;
    if (!runControl.activeSchedules.empty()) refuseVaryingReducedParameters(*executionPlan.indexReduction, runControl.activeSchedules, time);
    // The start's projection is kept (its levels and where each began) for the sensitivities, which follow it once they start.
    const bool moved = projectOntoDerivedConditions(executionPlan, values, runControl.parameterValues, runControl.activeSchedules, time,
        executionPlan.instantSystem->settings, &projectionStatistics, allowed, sensitivityTracker || allowed ? &projectionApplied : nullptr, fixed);
    if (moved && sensitivityTracker) {
        trackSensitivities([&](SensitivityTracker& tracker) {
            tracker.projected(time, values, projectionApplied, runControl.parameterValues, runControl.activeSchedules);
        });
    }
    return moved;
}

Simulation::Simulation(const boost::property_tree::ptree& document, const boost::property_tree::ptree& configuration,
                       const std::filesystem::path& outputPath, std::istream* controlStream, std::ostream* eventStream,
                       std::shared_ptr<const ExecutionPlan> compiledPlan, bool session)
    : targetTime(session ? std::numeric_limits<double>::infinity() : configuration.get<double>("targetTime")),
      globalTimeStep(configuration.get<double>("globalTimeStep", configuration.get<double>("timeStep", 0.01))),
      pacing(pacingFromTree(configuration)),
      // `startPaused` holds the run at its first step (the state is written, nothing is integrated) until it is resumed, so
      // live values can be set before anything moves; unlike a pause command sent just after the start, it cannot lose a race.
      runControl{pacing, configuration.get<bool>("startPaused", false) ? RunState::paused : RunState::running, {}},
      configuration(configuration),
      outputPath(outputPath),
      eventStream(eventStream),
      outputInterval(configuration.get<double>("outputInterval", globalTimeStep)),
#ifdef __EMSCRIPTEN__
      // See pollEmscriptenControlBytes()'s own header comment for why the web build never spawns
      // startControlReader()'s thread at all here (not just why it wouldn't work): a thread that can
      // never make progress would otherwise permanently occupy one of a finite number of pthread
      // pool slots for the rest of the run, competing with slots parallel execution may need.
      controlInbox((static_cast<void>(controlStream), std::make_shared<ControlInbox>())),
#else
      controlInbox(startControlReader(controlStream)),
#endif
      timeSettingsChecked(checkTimeSettings(targetTime, globalTimeStep, outputInterval, session)),
      integration(integrationSettingsFromTree(configuration)),
      planningStartedAt(std::chrono::steady_clock::now()),
      plan(withOwnInstantSystem(compiledPlan ? std::move(compiledPlan) : std::make_shared<const ExecutionPlan>(compileExecutionPlan(document)))),
      executionPlan(*plan),
      recordArrayParts(configuration.get<bool>("recordArrayParts", false)),
      lastControlReadAt(std::chrono::steady_clock::now() - std::chrono::seconds(1)),
      sessionMode(session) {
    pluginPrograms = pluginProgramsJson(document);
    ProviderConfiguration providerConfig;
    if (const auto providers = configuration.get_child_optional("providers")) {
        providerConfig.cppCompiler = providers->get<std::string>("cpp.compiler", "");
        providerConfig.cppSdkPath = providers->get<std::string>("cpp.sdkPath", "");
        providerConfig.pythonInterpreter = providers->get<std::string>("python.interpreter", "");
        providerConfig.pythonSdkPath = providers->get<std::string>("python.sdkPath", "");
        providerConfig.buildDirectory = providers->get<std::string>("buildDirectory", "");
        providerConfig.fmuDirectory = providers->get<std::string>("fmuDirectory", "");
        // See ProviderExecutionMode. Absent or unrecognized always defaults to the
        // always-available pipe transport.
        const auto executionModeText = providers->get<std::string>("executionMode", "");
        providerConfig.executionMode = executionModeText == "inProcess" ? ProviderExecutionMode::inProcess
            : executionModeText == "sharedMemoryWorker" ? ProviderExecutionMode::sharedMemoryWorker
            : ProviderExecutionMode::pipeWorker;
    }
    if (planRequiresProviders(executionPlan)) {
        providerRuntime = std::make_unique<ProviderRuntime>(providerConfig);
        providerRuntime->initialize(executionPlan);
    }
    dependencyGraph = buildDependencyGraph(executionPlan);
    executionSettings = executionSettingsFromTree(configuration, executionPlan);
    for (std::size_t index = 0; index < executionPlan.nodes.size(); ++index) {
        const auto& node = executionPlan.nodes[index];
        if (node.nodeProvider && node.nodeProvider->withEvents) eventNodes.push_back(index);
    }
    if (integration.method != IntegrationMethod::nodeByNode) {
        wholeModel = buildWholeModelPlan(executionPlan, providerRuntime.get());
        heldValues.resize(executionPlan.nodes.size());
        // Rodas4's structure, from the graph: which states each state's derivative reads, so the Jacobian's pattern, its colours
        // and the sparse LU's ordering are worked out once, here.
        if (isRosenbrock(integration.method) || integration.method == IntegrationMethod::bdf) {
            // The form a model with algebraic states is taken in (constraintFormAsked): asked for, or, automatically, the one whose stage
            // matrix has fewer entries.
            const auto asked = constraintFormAsked(configuration);
            std::vector<std::vector<std::size_t>> spaceReads;
            bool haveSpaceReads = false;
            if (asked != ConstraintForm::stateSpace && executionPlan.instantSystem && massMatrixEligible(*executionPlan.instantSystem)) {
                // The algebraic states integrated beside the Rate states, their error measured as every integrated state's (Hairer and
                // Wanner's RODAS measures every component, as DASSL and IDA do), in one group after the nodes', in state order.
                auto integrated = wholeModel.integrated;
                std::vector<unsigned char> algebraic(integrated.size(), 0);
                auto groups = wholeModel.errorGroups;
                groups.emplace_back();
                for (const auto state : executionPlan.constraintStates) {
                    integrated[state] = 1;
                    algebraic[state] = 1;
                    groups.back().push_back(state);
                }
                std::sort(groups.back().begin(), groups.back().end());
                auto reads = massMatrixReads(executionPlan, wholeModel, providerRuntime.get());
                if (asked == ConstraintForm::massMatrix) {
                    massMatrixForm = true;
                } else {
                    spaceReads = stageReads(executionPlan, wholeModel, providerRuntime.get());
                    haveSpaceReads = true;
                    massMatrixForm = stagePatternEntries(reads, integrated) < stagePatternEntries(spaceReads, wholeModel.integrated);
                }
                if (massMatrixForm) stiffSystem = integrators::makeStiffSystem(integrated, reads, groups, algebraic);
            }
            if (!massMatrixForm) {
                stiffSystem = integrators::makeStiffSystem(wholeModel.integrated,
                    haveSpaceReads ? std::move(spaceReads) : stageReads(executionPlan, wholeModel, providerRuntime.get()), wholeModel.errorGroups);
            }
            stagesReadTimeAlways = stagesReadTime(executionPlan, wholeModel);
        } else {
            constraintFormAsked(configuration);
        }
        // A node's work a global step is its work an evaluation times the method's evaluations a step, not its substeps.
        // Adaptive's and Stiff's steps a global step are not known before the run: one is assumed (Stiff's with its Jacobian's).
        const auto evaluations = (integrationMethodStages(integration.method) + (stiffSystem ? stiffSystem->colours : 0)) *
            std::max<std::size_t>(1, integration.stepsPerGlobalStep);
        executionSettings.estimatedOperationsPerSynchronization = 0;
        for (std::size_t index = 0; index < executionPlan.nodes.size(); ++index) {
            const auto& node = executionPlan.nodes[index];
            executionSettings.estimatedOperationsPerSynchronization += node.estimatedOperationsPerSubstep *
                (wholeModel.nodes[index].stepped ? node.substeps : evaluations);
        }
        if (hasTolerance(integration.method)) {
            absoluteToleranceByState = absoluteTolerances(document, executionPlan, integration.absoluteTolerance);
            if (!eventNodes.empty()) ownAbsoluteTolerance = statesWithOwnAbsoluteTolerance(document, executionPlan);
            if (massMatrixForm) floorAlgebraicTolerances(document, absoluteToleranceByState);
        }
        // Switching conditions are located under Runge–Kutta 4, Adaptive and Stiff (not Dormand–Prince or Rodas4 with the error control
        // off, which is for measuring the method's order): their stage terms then read them latched.
        if (integration.method == IntegrationMethod::rungeKutta4 || isAdaptive(integration) || isStiff(integration) || integration.method == IntegrationMethod::bdf) {
            eventPlan = compileEventPlan(executionPlan, wholeModel);
            planFunctions = eventPlan.functionCount();
            // Nodes with events (an FMU in Model Exchange): their indicators switching functions after the plan's, g = z > 0.
            for (const auto index : eventNodes) {
                eventNodeFunctions.push_back(planFunctions + fmuIndicators);
                const auto count = providerRuntime->nodeEventIndicatorCount(executionPlan.nodes[index].nodeId);
                eventNodeIndicators.push_back(count);
                fmuIndicators += count;
            }
            exchangeEvents = !eventNodes.empty();
            if (planFunctions || exchangeEvents) {
                std::vector<unsigned char> comparisons;
                for (std::size_t index = 0; index < planFunctions; ++index) comparisons.push_back(eventPlan.functionComparison(index));
                comparisons.insert(comparisons.end(), fmuIndicators, integrators::switchingGreater);
                switching.emplace([this](double time, const Values& values, std::vector<double>& out) {
                    const auto& at = switchingValues(values, time);
                    evaluateSwitchingFunctions(executionPlan, eventPlan, at, runControl.parameterValues, runControl.activeSchedules, time, out);
                    if (fmuIndicators) evaluateFmuIndicators(time, at, out);
                }, std::move(comparisons));
            }
        }
        // The stage terms are final now that they read their conditions latched: each node's compiled for the stage loop.
        compileStageKernels(executionPlan, wholeModel);
        // The stiff methods' Jacobian: each column whose every term is an equation (or a program supplying its derivatives) from the
        // equations' derivatives, compiled here once the stage terms read their conditions latched; the rest by finite differences.
        compileStiffJacobian();
    } else {
        unlocated = unlocatedConditions(executionPlan);
    }
    configureInstantSystem(document, configuration);
    // Resets (docs/proposals/resetAtEvent.md): every one of the plan, node by node; under a whole-model method each comparison of its
    // condition is a switching function, armed again once clear of what it overshot, and the resets fire at the events located.
    for (std::size_t node = 0; node < executionPlan.nodes.size(); ++node) {
        if (const auto& resets = executionPlan.nodes[node].resets) {
            for (std::size_t reset = 0; reset < resets->resets.size(); ++reset) resetPlaces.push_back({node, reset});
        }
    }
    if (executionPlan.relationshipResets) {
        for (std::size_t reset = 0; reset < executionPlan.relationshipResets->size(); ++reset) {
            resetPlaces.push_back({executionPlan.relationshipResets->nodeAt(reset), reset, true});
        }
    }
    if (!resetPlaces.empty()) {
        resetFiringsThisStep.assign(resetPlaces.size(), 0);
        resetTimesThisStep.clear();
        const bool hasArrays = executionPlan.relationshipResets && !executionPlan.relationshipResets->arrays.empty();
        if (integration.method == IntegrationMethod::nodeByNode) {
            eulerResetHeld.resize(executionPlan.nodes.size());
            if (hasArrays) {
                eulerUniqueConds.resize(executionPlan.relationshipResets->arrays.size());
                eulerUniqueSides.resize(executionPlan.relationshipResets->arrays.size());
            }
        } else {
            if (!switching || eventPlan.resetCount() != resetPlaces.size()) {
                throw CodedError("resetsUnlocated", "Resets need the instants their conditions become true: run this model with Euler, Runge–Kutta 4, "
                    "or Adaptive or Stiff with their error control on.");
            }
            switching->resetArming.assign(switching->comparisons.size(), 0);
            switching->overshoots.assign(switching->comparisons.size(), 0.0);
            for (std::size_t index = 0; index < eventPlan.functionCount(); ++index) if (eventPlan.functionIsReset(index)) switching->resetArming[index] = 1;
            crossingZero.assign(eventPlan.functionCount(), 0);
            if (hasArrays) {
                wholeArrayResets = true;
                std::unordered_set<std::size_t> crossingFnSet;
                for (const auto& cond : eventPlan.resets) {
                    if (cond.crossing) {
                        wholeCrossings = true;
                        if (crossingFnSet.insert(cond.crossingFunction).second) uniqueCrossingFunctions.push_back(cond.crossingFunction);
                    }
                }
                std::size_t nonCrossBase = 0;
                arrayNonCrossingMaps.resize(eventPlan.arrays.size());
                for (std::size_t aIdx = 0; aIdx < eventPlan.arrays.size(); ++aIdx) {
                    const auto& array = eventPlan.arrays[aIdx];
                    auto& map = arrayNonCrossingMaps[aIdx];
                    map.base = nonCrossBase;
                    map.resetSlot.assign(array.resets.size(), std::numeric_limits<std::size_t>::max());
                    for (std::size_t r = 0; r < array.resets.size(); ++r) {
                        if (array.resets[r].crossing) wholeCrossings = true;
                        else map.resetSlot[r] = map.perMember++;
                    }
                    nonCrossBase += array.members * map.perMember;
                    if (array.hasNonCrossings) anyArrayHasNonCrossings = true;
                    for (std::size_t inst = 0; inst < array.instances.size(); ++inst) {
                        if (array.crossingTargetStart[inst] < array.crossingTargetStart[inst + 1]) {
                            const auto fn = array.firstFunction + inst;
                            if (crossingFnSet.insert(fn).second) uniqueCrossingFunctions.push_back(fn);
                        }
                    }
                }
                std::sort(uniqueCrossingFunctions.begin(), uniqueCrossingFunctions.end());
            } else {
                std::vector<std::size_t> resetStates;
                std::vector<unsigned char> resetCrosses;
                std::vector<unsigned char> resetAdds;
                std::vector<unsigned char> resetCrossing;
                for (std::size_t index = 0; index < eventPlan.resetCount(); ++index) {
                    resetStates.push_back(eventPlan.resetStateIndex(index, executionPlan));
                    const auto& compiled = eventPlan.resetIsRelationship(index) ? executionPlan.relationshipResets->kindAt(eventPlan.resetPlace(index))
                        : executionPlan.nodes[eventPlan.resetNode(index, executionPlan)].resets->resets[eventPlan.resetPlace(index)];
                    resetCrosses.push_back(compiled.crosses ? 1 : 0);
                    resetAdds.push_back(compiled.adds ? 1 : 0);
                    resetCrossing.push_back(eventPlan.resetCrossing(index) ? 1 : 0);
                    wholeCrossings = wholeCrossings || eventPlan.resetCrossing(index) != 0;
                }
                wholeResets.emplace(
                    ResetHeldFunction([this](double, const Values&, std::vector<unsigned char>& out) {
                        out.resize(eventPlan.resetCount());
                        for (std::size_t index = 0; index < eventPlan.resetCount(); ++index) out[index] = eventPlan.resetHolds(index, switching->latches) ? 1 : 0;
                    }),
                    ResetValuesFunction([this](double time, const Values& values, const std::vector<unsigned char>& firing, std::vector<double>& out) {
                        // Node by node, in plan order, each node's from its own states just before the instant: the same on every backend.
                        const auto resetCount = eventPlan.resetCount();
                        out.resize(resetCount);
                        std::size_t first = 0;
                        while (first < resetCount) {
                            // The relationships' resets, after every node's, from the whole vector just before the instant (stage 3); the
                            // relationship arrays' among them (docs/relationshipArrays.md).
                            if (eventPlan.resetIsRelationship(first)) {
                                const auto& relationship = *executionPlan.relationshipResets;
                                std::vector<unsigned char> only(relationship.size(), 0);
                                bool any = false;
                                for (auto index = first; index < resetCount; ++index) {
                                    only[eventPlan.resetPlace(index)] = firing[index];
                                    any = any || firing[index];
                                }
                                if (any) {
                                    std::vector<double> relationshipValues;
                                    evaluateAllResetTasks(relationship, ResetTaskKind::value, values, runControl.parameterValues, runControl.activeSchedules, time, &only, relationshipValues);
                                    for (auto index = first; index < resetCount; ++index) out[index] = relationshipValues[eventPlan.resetPlace(index)];
                                }
                                break;
                            }
                            const auto node = eventPlan.resets[first].node;
                            std::size_t last = first;
                            bool any = false;
                            for (; last < eventPlan.resets.size() && !eventPlan.resets[last].relationship && eventPlan.resets[last].node == node; ++last) if (firing[last]) any = true;
                            if (any) {
                                const auto& compiled = executionPlan.nodes[node];
                                Values local(compiled.stateIndexes.size());
                                for (std::size_t index = 0; index < local.size(); ++index) local[index] = values[compiled.stateIndexes[index]];
                                std::vector<unsigned char> only(compiled.resets->resets.size(), 0);
                                for (auto index = first; index < last; ++index) only[eventPlan.resets[index].reset] = firing[index];
                                std::vector<double> nodeValues;
                                evaluateResetTasks(compiled.resets->values, local, runControl.parameterValues, runControl.activeSchedules, time, &only, nodeValues);
                                for (auto index = first; index < last; ++index) out[index] = nodeValues[eventPlan.resets[index].reset];
                            }
                            first = last;
                        }
                    }),
                    std::move(resetStates), std::move(resetCrosses), std::move(resetAdds), std::move(resetCrossing));
            }
        }
    }
    // An FMU's indicator is armed again, after its event, once clear of zero by twice what it was past zero there, as a reset's condition is:
    // a ball's bounce lower than a part of its first height is still seen (docs/proposals/resetAtEvent.md).
    if (switching && fmuIndicators) {
        if (switching->resetArming.empty()) {
            switching->resetArming.assign(switching->comparisons.size(), 0);
            switching->overshoots.assign(switching->comparisons.size(), 0.0);
        }
        for (std::size_t index = planFunctions; index < planFunctions + fmuIndicators; ++index) switching->resetArming[index] = 1;
    }
    const auto requestedPartitions = configuration.get<std::size_t>("execution.partitionCount", executionSettings.workerThreads);
    if (!requestedPartitions || requestedPartitions > 256) {
        throw std::runtime_error("Partition count must be an integer from 1 through 256.");
    }
    const auto executablePartitions = executionSettings.requestedBackend == ExecutionBackend::partitioned ||
        executionSettings.requestedBackend == ExecutionBackend::automatic
        ? std::min(requestedPartitions, executionSettings.workerThreads) : requestedPartitions;
    const auto communicationBias = configuration.get<double>("execution.partitionCommunicationBias", 4);
    const auto partitionAlgorithm = configuration.get<std::string>("execution.partitionAlgorithm", "automatic");
    partitionPlan = createPartitionPlan(dependencyGraph, executablePartitions, communicationBias, partitionAlgorithm);
    partitionPlan.requestedPartitions = requestedPartitions;
    const auto totalCommunicationWeight = std::accumulate(
        dependencyGraph.dependencies.begin(), dependencyGraph.dependencies.end(), std::size_t{0},
        [](std::size_t total, const auto& dependency) { return total + dependency.communicationWeight; });
    maximumPartitionCutFraction = configuration.get<double>("execution.automaticMaximumPartitionCutFraction", 0.25);
    // Under a whole-model method, whether at least half of the stage terms are evaluated in batches (TermBatch), which serial runs fastest.
    bool stageTermsBatched = false;
    if (integration.method != IntegrationMethod::nodeByNode && wholeModel.termBatchSlots) {
        std::size_t stageTerms = 0;
        for (const auto& node : wholeModel.nodes) if (!node.stepped) stageTerms += node.stageNode.contributions.size();
        stageTermsBatched = 2 * wholeModel.termBatchSlots >= stageTerms;
    }
    backendDecision = selectExecutionBackend(
        executionSettings.requestedBackend, executionPlan.nodes.size(),
        executionSettings.estimatedOperationsPerSynchronization, executionSettings.automaticParallelThreshold,
        partitionPlan.selected.communicationCutWeight, totalCommunicationWeight, maximumPartitionCutFraction, executionPlan.stateIds.size(),
        stageTermsBatched);
    executionSettings.backend = backendDecision.backend;
#if defined(__EMSCRIPTEN__) && !defined(__EMSCRIPTEN_PTHREADS__)
    // The default web build (docs/proposals/webEdition.md's "web" preset) has no pthread
    // support at all -- TaskExecutor/PartitionRuntime constructing real std::threads there
    // aborts the whole WASM instance rather than throwing a catchable C++ exception. Only the
    // separate "web-threads" preset (-pthread, a different vcpkg triplet) defines
    // __EMSCRIPTEN_PTHREADS__. Same fail-loud-on-explicit/quietly-downgrade-on-automatic
    // convention as the node-provider/partitioned case just below.
    if (executionSettings.backend == ExecutionBackend::threadPool || executionSettings.backend == ExecutionBackend::partitioned) {
        if (executionSettings.requestedBackend != ExecutionBackend::automatic) {
            throw std::runtime_error("The threadPool and partitioned execution backends require the pthread-enabled web build "
                "(see docs/proposals/webEdition.md's \"web-threads\" preset); this build has no thread support.");
        }
        executionSettings.backend = ExecutionBackend::serial;
    }
#endif
    // Computational-node providers work through the partitioned backend "for free" -- it calls
    // the same evaluateContributionTasks() as serial/threadPool -- but are untested there this
    // release (see docs/pluginDevelopment.md). An explicit request fails loudly; an automatic
    // choice quietly downgrades to threadPool, which is fully supported.
    if (executionSettings.backend == ExecutionBackend::partitioned &&
        std::any_of(executionPlan.nodes.begin(), executionPlan.nodes.end(),
            [](const auto& node) { return node.nodeProvider.has_value(); })) {
        if (executionSettings.requestedBackend == ExecutionBackend::partitioned) {
            throw std::runtime_error("Computational-node providers are not yet supported by the partitioned execution backend.");
        }
        executionSettings.backend = ExecutionBackend::threadPool;
    }
    if (executionSettings.backend == ExecutionBackend::serial) executionSettings.workerThreads = 1;
    planningNanoseconds = static_cast<std::uint64_t>(std::chrono::duration_cast<std::chrono::nanoseconds>(
        std::chrono::steady_clock::now() - planningStartedAt).count());
    const auto partitionReceiveTimeoutMilliseconds = configuration.get<std::size_t>(
        "execution.partitionReceiveTimeoutMilliseconds", 5000);
    if (executionSettings.backend == ExecutionBackend::threadPool) {
        stepExecutor = std::make_unique<ThreadPoolStepExecutor>(executionPlan, executionSettings.workerThreads);
    }
    if (!partitionReceiveTimeoutMilliseconds || partitionReceiveTimeoutMilliseconds > 60000) {
        throw std::runtime_error("execution.partitionReceiveTimeoutMilliseconds must be an integer from 1 through 60000.");
    }
    if (executionSettings.backend == ExecutionBackend::partitioned) {
        stepExecutor = std::make_unique<PartitionedStepExecutor>(executionPlan, partitionPlan, dependencyGraph, partitionReceiveTimeoutMilliseconds);
    }
    if (!stepExecutor) stepExecutor = std::make_unique<SerialStepExecutor>(executionPlan);
    activeWorkerThreads = executionSettings.backend == ExecutionBackend::partitioned
        ? partitionPlan.effectivePartitions : executionSettings.workerThreads;
    states = executionPlan.initialStates;
    for (const auto& node : executionPlan.nodes) {
        nodeSubsteps[node.nodeId] = node.substeps;
    }

    findSettledFromIndexes();
    if (const auto checkpoint = configuration.get_child_optional("startCheckpoint")) restoreStartCheckpoint(*checkpoint);
    if (const auto probe = configuration.get_child_optional("rateProbe")) {
        rateProbeOutput = probe->get<std::string>("output");
        for (const auto& point : probe->get_child("points")) {
            Values values;
            for (const auto& value : point.second.get_child("states")) values.push_back(value.second.get_value<double>());
            if (values.size() != states.size()) throw std::runtime_error("A rate probe's point has " + std::to_string(values.size()) + " states, not " + std::to_string(states.size()) + ".");
            rateProbePoints.emplace_back(point.second.get<double>("time"), std::move(values));
        }
    }
    if (!(startTime >= 0) || !(targetTime > startTime)) throw std::runtime_error("targetTime must be later than the restart checkpoint.");
    checkProgramClocks();
    // Algebraic states keep their values and Jacobian at every step a whole-model method accepts (acceptedStageValues), which the next
    // step's solves start from; through the hook programs advance by, with or without programs.
    if (integration.method != IntegrationMethod::nodeByNode && executionPlan.instantSystem && executionPlan.instantSystem->implicit) programsAdvanceAtSteps = true;
    // Index reduction (stage 7): Dormand–Prince 5(4), Tsit5 and the Rosenbrock methods project at every step they accept (their next step
    // starts from the vector they hand the hook); BDF's table and the mass-matrix form's algebraic states are not moved there, so those
    // project at each global step's end, as Runge–Kutta 4 at its internal steps and Euler at its global steps do.
    projectAtAcceptedSteps = executionPlan.indexReduction && !massMatrixForm && (isExplicitPair(integration.method) ||
        integration.method == IntegrationMethod::rodas4 || integration.method == IntegrationMethod::rodas5p);
    // A fresh run's programs start at its start: their clocks' first tick, then their values into Update states. A run continued from a
    // checkpoint has both in the checkpoint already (it was taken after the step's ticks and Updates), so nothing is repeated.
    if (!configuration.get_child_optional("startCheckpoint")) {
        startPrograms(startTime);
        if (programUpdatesPresent) stepExecutor->restore(states);
    }
    for (const auto& note : programMemoryNotes) std::cerr << "note: " << note << '\n';
    if (toleranceBeyondPrecision(integration)) std::cerr << "warning: " << toleranceBeyondPrecisionMessage << '\n';

    for (const auto& item : nodeSubsteps) nodeIds.push_back(item.first);
    std::sort(nodeIds.begin(), nodeIds.end());

    // A run (or the rest of one, from a checkpoint) that is a whole number of steps, give or take rounding in
    // targetTime - startTime, takes exactly that many full steps: a resumed run then steps exactly as the run it
    // came from, rather than ending on a step a few ulps short.
    if (!sessionMode) {
        const auto stepsExactly = (targetTime - startTime) / globalTimeStep;
        wholeSteps = std::abs(stepsExactly - std::round(stepsExactly)) <= 1e-9 * std::max(1.0, stepsExactly);
        steps = static_cast<std::size_t>(wholeSteps ? std::round(stepsExactly) : std::ceil(stepsExactly));
    }
    nodeMetrics.resize(executionPlan.nodes.size());
    if (std::any_of(executionPlan.settleGroups.begin(), executionPlan.settleGroups.end(), [](const auto& group) { return group.ring; })) {
        if (!executionPlan.stateRingLabels.empty()) {
            stateLabels = executionPlan.stateRingLabels;
        } else if (const auto nodes = document.get_child_optional("nodes")) {
            for (const auto& nodeItem : *nodes) {
                const auto nodeName = nodeItem.second.get<std::string>("name", "");
                if (const auto states = nodeItem.second.get_child_optional("states")) {
                    for (const auto& stateItem : *states) {
                        const auto stateId = stateItem.second.get<EntityId>("id", 0);
                        const auto symbol = stateItem.second.get<std::string>("symbol", stateItem.second.get<std::string>("name", ""));
                        stateLabels[stateId] = nodeName.empty() ? symbol : nodeName + "'s " + symbol;
                    }
                }
            }
        }
    }
    // The settling nodes' Updates are settled before anything is recorded or read, so the first sample, the first
    // checkpoint and every node's first step all see consistent values -- after a restart too, where a fork may have
    // changed the parameters they depend on. An Update worked out once per step starts at its initial value.
    updateStates(startTime, false, globalTimeStep);
    // Then a fresh run's settling programs: their clocks' first tick reads the Updates settled at the start, and their values follow.
    if (!configuration.get_child_optional("startCheckpoint")) advanceSettlingPrograms(startTime, 0, false);
    // A fresh run's imported FMUs are initialized at its start, with their inputs there, and their outputs are the first sample's
    // (FMI review #6: it showed the nodes' initial values). A run from a checkpoint has the FMUs' state in the checkpoint.
    // A fresh run's fitted node programs in the current format set their Update states at its start, as the live programs do.
    if (!configuration.get_child_optional("startCheckpoint") &&
        applyFittedStartValues(executionPlan, states, runControl.parameterValues, runControl.activeSchedules, startTime)) {
        stepExecutor->restore(states);
    }
    bool instantStarted = false;
    const bool initialOutputs = !configuration.get_child_optional("startCheckpoint") && providerRuntime &&
        applyInitialNodeOutputs(executionPlan, states, runControl.parameterValues, runControl.activeSchedules, startTime, providerRuntime.get());
    const bool fmuDerivatives = providerRuntime && std::any_of(executionPlan.nodes.begin(), executionPlan.nodes.end(),
        [](const auto& node) { return node.nodeProvider && node.nodeProvider->withEvents; });
    // Each FMU's own derivatives checked against its finite differences before anything uses them (at every run's start, a continued one's
    // too, so each run decides from where it starts): with a ring, before its first Jacobian, which they make.
    if (fmuDerivatives && executionPlan.instantSystem) checkFmuDerivatives(document, startTime);
    if (initialOutputs) {
        // The nodes with events' outputs worked out at the stages once more, output by output in their order (stageValueOrder): the
        // initial outputs were written node by node, so one reading another node's output may have read it before it was written. A
        // ring of them is solved here (the FMUs in event mode after their initialization) by the start's damped Newton, and kept. Conditions
        // read as they hold here: the latches are read only at the first step, as the start's own solve below reads them.
        acceptInstantSystem(executionPlan, states, runControl.parameterValues, runControl.activeSchedules, startTime, providerRuntime.get(),
            InstantSolve::start, true);
        stepExecutor->restore(states);
        instantStarted = true;
    }
    // A run continued from a checkpoint keeps the ring's values it holds, which are the uninterrupted run's, solving nothing: its first
    // solves then start where the uninterrupted run's did.
    // Index reduction (stage 7): a fresh start on the derived conditions, moving only the states marked starts near.
    if (executionPlan.indexReduction && !configuration.get_child_optional("startCheckpoint")) {
        // States it moves are read by the found states: with the nodes' start outputs already solved for above, solved again from them.
        if (startOntoDerivedConditions(startTime)) instantStarted = false;
        stepExecutor->restore(states);
    }
    if (executionPlan.instantSystem && !instantStarted) {
        const bool fresh = !configuration.get_child_optional("startCheckpoint");
        // Kept with the conditions' latches the checkpoint holds, as the uninterrupted run kept them; a fresh start reads its conditions as
        // they hold (its latches are read at its first step).
        acceptInstantSystem(executionPlan, states, runControl.parameterValues, runControl.activeSchedules, startTime, providerRuntime.get(),
            InstantSolve::start, fresh, fresh || !(switching && switching->established) ? nullptr : instantLatches());
        if (fresh) stepExecutor->restore(states);
    }
    if (fmuDerivatives && !executionPlan.instantSystem) checkFmuDerivatives(document, startTime);
    // A continued run's FMUs take what changed since the checkpoint (a tunable parameter, a discrete input) in an event at its start.
    if (configuration.get_child_optional("startCheckpoint")) takeFmuChangesSinceCheckpoint(startTime);
    // The whole-model stability pass the validator could not make for a model with a node with events (an FMU in Model Exchange, whose
    // derivatives are known only once it runs: docs/proposals/modelExchange.md, stage 4): made here, at a fresh run's start, with the FMUs'
    // derivatives, and said as the validator says it, as findings of the run.
    if (!configuration.get_child_optional("startCheckpoint") && providerRuntime && integration.method != IntegrationMethod::nodeByNode &&
        std::any_of(executionPlan.nodes.begin(), executionPlan.nodes.end(), [](const auto& node) { return node.nodeProvider && node.nodeProvider->withEvents; })) {
        assessStabilityWithFmus(document, startTime);
    }
    const auto continued = configuration.get_optional<std::string>("continuesResult");
    if (continued && !sessionMode) {
        recordArrayParts = resolveContinuedRecordArrayParts(*continued, executionPlan, recordArrayParts);
    }
    omittedArrays = omittedArrayParts(executionPlan, recordArrayParts);
    omittedArrayIds.clear();
    for (const auto& array : omittedArrays) omittedArrayIds.insert(array.id);
    partTable = recordedParts(executionPlan, omittedArrayIds);
    samples = {{startTime, states, partsAt(startTime)}};
    checkpoints = {makeCheckpoint(startTime)};
    keptCheckpointBytes = checkpointSize(checkpoints.front());
    const auto configuredBudget = configuration.get_optional<double>("checkpointBudget");
    if (configuredBudget) checkpointBudget = *configuredBudget;
    if (!(checkpointBudget > 0) || !std::isfinite(checkpointBudget)) throw std::runtime_error("checkpointBudget must be a finite positive number of bytes.");
    if (!sessionMode && configuration.get<int>("resultVersion", 2) == 3) startGrowing();
    // A run extended from its last checkpoint ("Extend simulation"): the run it continues, up to that checkpoint, comes first in
    // this run's result, so the result file holds the whole run and not only the part since the restart -- what is exported,
    // saved, forked from and read back is then all of it. The app passes a copy of that run's result file.
    if (continued && !sessionMode) {
        prependContinuedResult(*continued, configuredBudget.has_value());
    }
    fitCheckpointsToBudget(checkpoints.front(), startTime);
    // During-run phase of docs/proposals/numericalStabilityDiagnostics.md -- entirely opt-in
    // (empty monitoredNodeIds, the default, makes observeGlobalStep() a no-op below) via the run
    // configuration's own stabilityMonitoring.nodeIds, not a project/schema concept: this is about
    // how THIS run is executed, not what the model is, matching pacing/providers' own placement.
    if (const auto stabilityMonitoring = configuration.get_child_optional("stabilityMonitoring.nodeIds")) {
        for (const auto& entry : *stabilityMonitoring) stabilityMonitoredNodeIds.insert(entry.second.get_value<EntityId>());
    }
    // Under a whole-model method the Tier-2 re-check, which judges a node as its own Integration steps it, applies only to the nodes
    // still stepped on their own: the rest are stepped by Runge–Kutta 4, Adaptive or Stiff, which an Explicit Euler verdict does not
    // describe (it would call an oscillation Runge–Kutta 4 keeps bounded growing). Their growth trends (Tier 1) are still reported.
    std::optional<std::unordered_set<EntityId>> rechecked;
    if (integration.method != IntegrationMethod::nodeByNode) {
        rechecked.emplace();
        for (const auto index : wholeModel.steppedNodes) rechecked->insert(executionPlan.nodes[index].nodeId);
    }
    stabilityMonitor.emplace(executionPlan, stabilityMonitoredNodeIds, globalTimeStep, 4, std::move(rechecked));
    if (eventStream) {
        protocol::EngineEvent event;
        event.set_protocol_version(1);
        auto* table = event.mutable_state_table();
        for (const auto stateId : executionPlan.stateIds) table->add_states()->set_state_id(stateId);
        writeFramedEvent(*eventStream, event);
    }
    currentTime = startTime;
    outputSteps = std::llround(outputInterval / globalTimeStep);
    settledInterventions = runControl.interventions.size();
    if (!sessionMode) {
        appendStreamRecord("sample", startTime, states);
        // This run's own first checkpoint: the last one so far, after any of a continued run's.
        appendStreamRecord("checkpoint", startTime, states, checkpoints.back().uuid);
        return;
    }
    // A session: what it reports, how often it keeps a checkpoint, and which states it may not set.
    if (const auto reported = configuration.get_child_optional("reportedStateIds")) {
        for (const auto& entry : *reported) {
            const auto stateIndex = executionPlan.stateIndexes.find(entry.second.get_value<EntityId>());
            if (stateIndex == executionPlan.stateIndexes.end()) throw std::runtime_error("A reported state is not in the model.");
            reportedIndexes.push_back(stateIndex->second);
        }
    } else {
        for (const auto stateId : executionPlan.stateIds) reportedIndexes.push_back(executionPlan.stateIndexes.at(stateId));
    }
    checkpointInterval = configuration.get<double>("checkpointInterval", outputInterval);
    const auto checkpointRatio = checkpointInterval / globalTimeStep;
    if (!(checkpointInterval > 0) || !std::isfinite(checkpointInterval) || std::abs(checkpointRatio - std::round(checkpointRatio)) > 1e-9) {
        throw std::runtime_error("checkpointInterval must be a whole number of time steps.");
    }
    sessionOrigin = startTime;
    baseTime = startTime;
    sessionCheckpoints.emplace(0, checkpoints.front());
    checkpoints.clear();
    samples.clear();
    for (const auto& node : executionPlan.nodes) {
        for (const auto& task : node.algebraicTasks) algebraicIndexes.insert(node.stateIndexes.at(task.outputStateIndex));
        if (node.nodeProvider) {
            for (const auto& output : node.nodeProvider->outputs) {
                if (output.setsValue) algebraicIndexes.insert(executionPlan.stateIndexes.at(output.stateId));
            }
        }
    }
    for (const auto index : executionPlan.algebraicStateIndexes) algebraicIndexes.insert(index);
}

void Simulation::startGrowing() {
    protocol::ResultRunHeader header;
    header.set_result_version(3);
    header.set_run_uuid(createUuid());
    header.set_solver_kind(std::string(solverKindName(integration.method)));
    for (const auto stateId : executionPlan.stateIds) {
        header.mutable_state_table()->add_states()->set_state_id(stateId);
        stateOrder.push_back(executionPlan.stateIndexes.at(stateId));
    }
    for (const auto& part : partTable) {
        auto* descriptor = header.mutable_part_table()->add_parts();
        descriptor->set_source_id(part.sourceId);
        descriptor->set_state_id(part.stateId);
        if (part.negated) descriptor->set_negated(true);
    }
    growing.emplace(outputPath, header);
}

void Simulation::encodeCheckpoint(const Checkpoint& checkpoint, protocol::ResultCheckpoint& encoded) const {
    // The method that made it, and its hidden state: none for Euler and Runge–Kutta 4, the controller's memory for Adaptive,
    // so a run continued from it with the same method continues to the bit. A continued run's earlier checkpoints keep theirs.
    encoded.set_solver_kind(checkpoint.solverKind.empty() ? std::string(solverKindName(integration.method)) : checkpoint.solverKind);
    encoded.set_solver_version(1);
    if (!checkpoint.solverState.empty()) encoded.set_solver_state(checkpoint.solverState);
    for (const auto& [nodeId, payload] : checkpoint.providerStates) {
        auto* providerState = encoded.add_provider_states();
        providerState->set_node_id(nodeId);
        providerState->set_payload(std::string(reinterpret_cast<const char*>(payload.data()), payload.size()));
    }
    for (const auto& memory : checkpoint.programMemory) encodeProgramMemory(memory, *encoded.add_program_memory());
    for (std::size_t index = 0; index < checkpoint.settledFrom.size(); ++index) {
        auto* from = encoded.add_settled_from();
        from->set_state_id(settledFromIds[index]);
        from->set_value(checkpoint.settledFrom[index]);
    }
}

// What a checkpoint needs besides its sample's values: nothing, for most models.
std::optional<protocol::ResultCheckpoint> Simulation::checkpointExtra(const Checkpoint& checkpoint) const {
    const auto ownKind = checkpoint.solverKind.empty() || checkpoint.solverKind == solverKindName(integration.method);
    if (ownKind && checkpoint.solverState.empty() && checkpoint.providerStates.empty() && checkpoint.programMemory.empty() && checkpoint.settledFrom.empty()) return std::nullopt;
    protocol::ResultCheckpoint encoded;
    encodeCheckpoint(checkpoint, encoded);
    if (ownKind) encoded.clear_solver_kind();
    return encoded;
}

// The newest sample, with its checkpoint, into the growing result.
void Simulation::writeNewest() {
    const auto& sample = samples.back();
    const bool checkpointed = checkpoints.back().time == sample.time;
    const auto extra = checkpointed ? checkpointExtra(checkpoints.back()) : std::nullopt;
    growing->add(sample.time, sample.states, stateOrder, sample.parts, extra ? &*extra : nullptr, checkpointed);
}

// The run as it stands at `time`, as a sample and a checkpoint.
void Simulation::recordSample(double time) {
    if (growing) {
        writeNewest();
        samples.back() = {time, states, partsAt(time)};
    } else {
        samples.push_back({time, states, partsAt(time)});
    }
    if (sensitivityTracker) {
        if (growing) sensitivityRequest->samples.back() = sensitivityTracker->sample();
        else sensitivityRequest->samples.push_back(sensitivityTracker->sample());
    }
    appendStreamRecord("sample", time, states);
    // A checkpoint is captured at every output boundary (not only the final step) so any
    // displayed sample is forkable, matching the documented design intent (see "Result
    // output samples already occur at global synchronization boundaries" in
    // docs/resultExploration.md's "Checkpoints and reproducibility" section) -- previously
    // only the first and last checkpoints existed for an uninterrupted run, so "Fork here"
    // at an arbitrary scrubbed time silently snapped to the nearest of just those two.
    if (time > checkpoints.back().time + 1e-12 && ++samplesSinceCheckpoint >= checkpointEvery) {
        samplesSinceCheckpoint = 0;
        if (growing) checkpoints.back() = makeCheckpoint(time);
        else checkpoints.push_back(makeCheckpoint(time));
        appendStreamRecord("checkpoint", time, states, checkpoints.back().uuid);
        keptCheckpointBytes += checkpointSize(checkpoints.back());
        fitCheckpointsToBudget(checkpoints.back(), time);
    }
}

// Everything of the continued run before this run's start: its samples, its checkpoints (so a fork can be made from any of them)
// and its interventions. Its states are matched by id, so a result from another model is refused rather than misread.
void Simulation::prependContinuedResult(const std::filesystem::path& path, bool hasConfiguredBudget) {
    const auto before = [&](double time) { return time < startTime - 1e-12; };
    std::vector<std::size_t> planIndex;
    std::vector<std::size_t> storedPart;
    const auto matchTables = [&](const protocol::StateTable& stateTable, const protocol::PartTable& storedTable) {
        const auto& table = stateTable.states();
        if (static_cast<std::size_t>(table.size()) != states.size()) throw std::runtime_error("The run to continue does not match this model's states.");
        planIndex.reserve(states.size());
        for (const auto& descriptor : table) {
            const auto found = executionPlan.stateIndexes.find(descriptor.state_id());
            if (found == executionPlan.stateIndexes.end()) throw std::runtime_error("The run to continue does not match this model's states.");
            planIndex.push_back(found->second);
        }
        // Its recorded parts, matched to this run's by what each is: a part it did not record (it was written before parts were,
        // or the part is new) is NaN, unknown, rather than worked out again with parameters that may not be the ones it ran with.
        storedPart.assign(partTable.size(), std::numeric_limits<std::size_t>::max());
        const auto& storedParts = storedTable.parts();
        for (std::size_t part = 0; part < partTable.size(); ++part) {
            for (int candidate = 0; candidate < storedParts.size(); ++candidate) {
                const auto& descriptor = storedParts[candidate];
                if (descriptor.source_id() == partTable[part].sourceId && descriptor.state_id() == partTable[part].stateId && descriptor.negated() == partTable[part].negated) {
                    storedPart[part] = static_cast<std::size_t>(candidate);
                    break;
                }
            }
        }
    };
    const auto toPlanOrder = [&](const auto& values) {
        Values ordered(states.size());
        for (std::size_t index = 0; index < planIndex.size() && index < static_cast<std::size_t>(values.size()); ++index) ordered[planIndex[index]] = values[static_cast<int>(index)];
        return ordered;
    };
    const auto sampleOf = [&](double time, const std::vector<double>& values, const std::vector<double>& row) {
        Values ordered(states.size());
        for (std::size_t state = 0; state < planIndex.size() && state < values.size(); ++state) ordered[planIndex[state]] = values[state];
        Values parts(partTable.size(), std::numeric_limits<double>::quiet_NaN());
        for (std::size_t part = 0; part < partTable.size(); ++part) {
            if (storedPart[part] < row.size()) parts[part] = row[storedPart[part]];
        }
        return Sample{time, std::move(ordered), std::move(parts)};
    };
    const auto checkpointOf = [&](const protocol::ResultCheckpoint& stored) {
        Checkpoint earlier;
        earlier.uuid = stored.uuid();
        earlier.time = stored.time();
        earlier.states = toPlanOrder(stored.values());
        for (const auto& providerState : stored.provider_states()) {
            const auto& payload = providerState.payload();
            std::vector<std::byte> bytes(payload.size());
            std::transform(payload.begin(), payload.end(), bytes.begin(), [](char byte) { return static_cast<std::byte>(byte); });
            earlier.providerStates.emplace_back(providerState.node_id(), std::move(bytes));
        }
        earlier.solverKind = stored.solver_kind();
        earlier.solverState = stored.solver_state();
        for (const auto& memory : stored.program_memory()) earlier.programMemory.push_back(decodeProgramMemory(memory));
        for (std::size_t index = 0; index < settledFromIndexes.size(); ++index) {
            for (const auto& item : stored.settled_from()) {
                if (item.state_id() == settledFromIds[index]) earlier.settledFrom.push_back(item.value());
            }
        }
        if (earlier.settledFrom.size() != settledFromIndexes.size()) earlier.settledFrom.clear();
        return earlier;
    };
    std::vector<Sample> earlierSamples;
    std::vector<Checkpoint> earlierCheckpoints;
    const auto parseParentMetadata = [](std::string_view metadataJson) {
        std::size_t every = 1;
        std::optional<double> budget;
        if (metadataJson.empty()) return std::pair{every, budget};
        try {
            std::istringstream input(std::string{metadataJson});
            boost::property_tree::ptree tree;
            boost::property_tree::read_json(input, tree);
            if (const auto readEvery = tree.get_optional<std::size_t>("checkpointEvery"); readEvery && *readEvery > 1) {
                every = *readEvery;
            }
            if (const auto readBudget = tree.get_optional<double>("checkpointBudget"); readBudget && *readBudget > 0 && std::isfinite(*readBudget)) {
                budget = *readBudget;
            }
        } catch (const std::exception&) {
        }
        return std::pair{every, budget};
    };
    const auto frontBytes = checkpointSize(checkpoints.front());
    const double remainingSamples = (outputInterval > 0) ? std::max(0.0, std::floor((targetTime - startTime) / outputInterval + 1e-9)) : 0.0;
    const std::size_t minFutureNeeded = remainingSamples >= 1.0 ? 1 : 0;
    const auto chooseParentStride = [&](std::size_t parentEvery, std::size_t parentCount, const std::function<std::size_t(std::size_t)>& keptBytesFor) {
        std::size_t stride = 1;
        while (stride < parentCount && keptBytesFor(stride) + frontBytes * (1 + minFutureNeeded) > checkpointBudget) {
            ++stride;
        }
        checkpointEvery = std::max(checkpointEvery, stride * std::max<std::size_t>(1, parentEvery));
        return stride;
    };
    std::size_t parentStride = 1;
    std::size_t parentCheckpointIndex = 0;
    // One of the earlier run's samples, with its checkpoint when it has one: straight into a growing result, and else kept.
    const auto take = [&](Sample&& sample, std::optional<Checkpoint>&& checkpoint) {
        if (checkpoint) {
            const bool keep = (parentCheckpointIndex % parentStride == 0);
            ++parentCheckpointIndex;
            if (!keep) checkpoint.reset();
            else keptCheckpointBytes += checkpointSize(*checkpoint);
        }
        if (growing) {
            const auto extra = checkpoint ? checkpointExtra(*checkpoint) : std::nullopt;
            growing->add(sample.time, sample.states, stateOrder, sample.parts, extra ? &*extra : nullptr, checkpoint.has_value());
            return;
        }
        earlierSamples.push_back(std::move(sample));
        if (checkpoint) earlierCheckpoints.push_back(std::move(*checkpoint));
    };
    if (isGrowingResult(path)) {
        protocol::ResultRunHeader header;
        const auto stored = readGrowingResultBefore(path, startTime, [&](const protocol::ResultRunHeader& read, const protocol::ResultFile& note, const GrowingCheckpointLayout& layout) {
            header = read;
            matchTables(header.state_table(), header.part_table());
            const auto [metaEvery, metaBudget] = parseParentMetadata(note.metadata_json());
            if (!hasConfiguredBudget && metaBudget) checkpointBudget = *metaBudget;
            const auto parentEvery = std::max(metaEvery, layout.maxCheckpointGap);
            parentStride = chooseParentStride(parentEvery, layout.checkpointCount, [&](std::size_t stride) {
                const std::size_t kept = layout.checkpointCount ? 1 + (layout.checkpointCount - 1) / stride : 0;
                return kept * frontBytes;
            });
        }, [&](std::uint64_t number, double time, const std::vector<double>& values, const std::vector<double>& row, const protocol::ResultCheckpoint* extra, bool checkpointed) {
            if (!before(time)) return;
            auto sample = sampleOf(time, values, row);
            std::optional<Checkpoint> checkpoint;
            if (checkpointed) {
                checkpoint = checkpointOf(extra ? *extra : protocol::ResultCheckpoint{});
                checkpoint->uuid = checkpointUuid(header.run_uuid(), number);
                checkpoint->time = time;
                checkpoint->states = sample.states;
                if (checkpoint->solverKind.empty()) checkpoint->solverKind = header.solver_kind();
            }
            take(std::move(sample), std::move(checkpoint));
        });
        for (const auto& intervention : stored.note.interventions()) {
            if (before(intervention.applied_time())) continuedInterventions.push_back(intervention);
        }
    } else {
        const auto stored = readStoredResult(path);
        matchTables(stored.header.state_table(), stored.header.part_table());
        const auto [metaEvery, metaBudget] = parseParentMetadata(stored.header.metadata_json());
        if (!hasConfiguredBudget && metaBudget) checkpointBudget = *metaBudget;
        const auto& checkpointList = stored.header.checkpoints();
        std::vector<std::size_t> parentCheckpointSizes;
        std::size_t parentMaxGap = 1;
        std::size_t lastSampleIdx = 0;
        bool hasLastCkpt = false;
        std::size_t parentSamplesBefore = 0;
        int ckptScan = 0;
        for (std::size_t index = 0; index < stored.times.size(); ++index) {
            if (!before(stored.times[index])) continue;
            parentSamplesBefore += 1;
            while (ckptScan < checkpointList.size() && checkpointList[ckptScan].time() < stored.times[index] - 1e-12) ++ckptScan;
            if (ckptScan < checkpointList.size() && std::abs(checkpointList[ckptScan].time() - stored.times[index]) <= 1e-12) {
                if (hasLastCkpt) parentMaxGap = std::max(parentMaxGap, index - lastSampleIdx);
                lastSampleIdx = index;
                hasLastCkpt = true;
                parentCheckpointSizes.push_back(checkpointSize(checkpointOf(checkpointList[ckptScan])));
                ++ckptScan;
            }
        }
        if (hasLastCkpt) parentMaxGap = std::max(parentMaxGap, parentSamplesBefore - lastSampleIdx);
        const auto parentEvery = std::max(metaEvery, parentMaxGap);
        parentStride = chooseParentStride(parentEvery, parentCheckpointSizes.size(), [&](std::size_t stride) {
            std::size_t bytes = 0;
            for (std::size_t i = 0; i < parentCheckpointSizes.size(); i += stride) bytes += parentCheckpointSizes[i];
            return bytes;
        });
        int next = 0;
        for (std::size_t index = 0; index < stored.times.size(); ++index) {
            if (!before(stored.times[index])) continue;
            while (next < checkpointList.size() && checkpointList[next].time() < stored.times[index] - 1e-12) ++next;
            std::optional<Checkpoint> checkpoint;
            if (next < checkpointList.size() && std::abs(checkpointList[next].time() - stored.times[index]) <= 1e-12) {
                checkpoint = checkpointOf(checkpointList[next]);
                ++next;
            }
            take(sampleOf(stored.times[index], stored.values[index], stored.parts[index]), std::move(checkpoint));
        }
        for (const auto& intervention : stored.header.interventions()) {
            if (before(intervention.applied_time())) continuedInterventions.push_back(intervention);
        }
    }
    samples.insert(samples.begin(), std::make_move_iterator(earlierSamples.begin()), std::make_move_iterator(earlierSamples.end()));
    checkpoints.insert(checkpoints.begin(), std::make_move_iterator(earlierCheckpoints.begin()), std::make_move_iterator(earlierCheckpoints.end()));
}

void Simulation::restoreStartCheckpoint(const boost::property_tree::ptree& checkpoint) {
    startTime = checkpoint.get<double>("time");
    std::set<EntityId> restored;
    for (const auto& stateItem : checkpoint.get_child("states")) {
        const auto stateId = entityIdValue(stateItem.second, "stateId");
        const auto stateIndex = executionPlan.stateIndexes.find(stateId);
        if (stateIndex == executionPlan.stateIndexes.end() || !restored.insert(stateId).second) {
            throw std::runtime_error("The restart checkpoint does not match the model state vector.");
        }
        states[stateIndex->second] = stateItem.second.get<double>("value");
    }
    if (restored.size() != states.size()) throw std::runtime_error("The restart checkpoint is missing model states.");
    // The controller's memory, when the checkpoint was made by the method this run uses (its solver_state, as base64): a run continued
    // from it takes the steps the uninterrupted run took. Made by another method, or with none, the controller starts afresh.
    if (checkpoint.get<std::string>("solver.kind", "") == solverKindName(integration.method)) {
        resetSolverState(decodeBase64Text(checkpoint.get<std::string>("solver.state", "")));
    }

    // Opaque provider-owned state (e.g. a controller's integral term) has no analog in the
    // ordinary numeric state vector restored above, so it must be restored explicitly and
    // exhaustively: a missing entry fails loudly here rather than silently resetting a
    // provider instance to its initialize()-time default.
    const auto providerNodeCount = std::count_if(executionPlan.nodes.begin(), executionPlan.nodes.end(),
        [](const auto& node) { return node.nodeProvider.has_value() && node.nodeProvider->programVersion != 2; });
    if (providerNodeCount) {
        refuseRestoreWithoutProgramState();
        const auto providerStatesNode = checkpoint.get_child_optional("providerStates");
        if (!providerStatesNode) {
            throw std::runtime_error("The restart checkpoint is missing computational-node provider state.");
        }
        std::set<EntityId> restoredNodes;
        for (const auto& entry : *providerStatesNode) {
            const auto nodeId = entityIdValue(entry.second, "nodeId");
            const auto nodeIt = std::find_if(executionPlan.nodes.begin(), executionPlan.nodes.end(),
                [&](const auto& node) { return node.nodeId == nodeId; });
            if (nodeIt == executionPlan.nodes.end() || !nodeIt->nodeProvider || nodeIt->nodeProvider->programVersion == 2 || !restoredNodes.insert(nodeId).second) {
                throw std::runtime_error("The restart checkpoint references an unknown computational-node provider.");
            }
            providerRuntime->requestNodeRestore(*nodeIt->nodeProvider,
                decodeBase64Bytes(entry.second.get<std::string>("payload", "")));
        }
        if (static_cast<std::size_t>(providerNodeCount) != restoredNodes.size()) {
            throw std::runtime_error("The restart checkpoint is missing computational-node provider state.");
        }
    }
    // Version 2 programs' memory, by field name; a checkpoint from before a program had memory leaves it at its declared start.
    if (const auto memory = checkpoint.get_child_optional("programMemory"); memory && providerRuntime) {
        providerRuntime->restoreProgramMemory(programMemoryFromJson(*memory), &programMemoryNotes);
    }
    // What the Updates were settled from at the checkpoint; one from before this was kept, or of another model, settles from its values.
    if (const auto from = checkpoint.get_child_optional("settledFrom")) {
        std::unordered_map<EntityId, double> values;
        for (const auto& entry : *from) values[entityIdValue(entry.second, "stateId")] = entry.second.get<double>("value");
        Values read;
        for (const auto stateId : settledFromIds) {
            if (const auto found = values.find(stateId); found != values.end()) read.push_back(found->second);
        }
        if (read.size() == settledFromIndexes.size()) settledFrom = std::move(read);
    }
    stepExecutor->restore(states);
}

ProviderCheckpointStates Simulation::captureProviderStates() {
    ProviderCheckpointStates result;
    if (!providerRuntime) return result;
    for (const auto& node : executionPlan.nodes) {
        // A program that declines checkpoints is not asked: the checkpoint keeps no state for it (docs/proposals/solverPlugins.md,
        // recommendation 4), and a restore from it is refused (refuseRestoreWithoutProgramState).
        if (node.nodeProvider && node.nodeProvider->programVersion != 2 && providerRuntime->nodeKeepsCheckpoints(*node.nodeProvider)) {
            result.emplace_back(node.nodeId, providerRuntime->requestNodeCheckpoint(*node.nodeProvider));
        }
    }
    return result;
}

void Simulation::refuseRestoreWithoutProgramState() const {
    if (!providerRuntime) return;
    for (const auto& node : executionPlan.nodes) {
        if (!node.nodeProvider || node.nodeProvider->programVersion == 2 || providerRuntime->nodeKeepsCheckpoints(*node.nodeProvider)) continue;
        const auto& owner = node.nodeProvider->programOwner;
        const auto name = owner.rfind("node ", 0) == 0 ? owner.substr(5) : owner;
        throw CodedError("nodeProgramNoCheckpoints", "The run cannot go on from a checkpoint: the program of " + owner +
            " does not keep its state in checkpoints. Run it again from the start.", MessageArguments().entity("node", "node", std::to_string(node.nodeId), name));
    }
}

void Simulation::flushSampleEvents() {
    if (!eventStream || pendingEventSamples.empty()) return;
    const auto& stateIds = executionPlan.stateIds;
    protocol::EngineEvent event;
    event.set_protocol_version(1);
    auto* batch = event.mutable_sample_batch();
    batch->set_state_count(static_cast<std::uint32_t>(stateIds.size()));
    constexpr std::size_t maximumLiveBatchSamples = 256;
    const auto transmittedSamples = std::min(pendingEventSamples.size(), maximumLiveBatchSamples);
    for (std::size_t outputIndex = 0; outputIndex < transmittedSamples; ++outputIndex) {
        const auto sampleIndex = transmittedSamples == 1 ? std::size_t{0} : static_cast<std::size_t>(std::llround(
            static_cast<double>(outputIndex) * static_cast<double>(pendingEventSamples.size() - 1) /
            static_cast<double>(transmittedSamples - 1)));
        const auto& sample = pendingEventSamples[sampleIndex];
        batch->add_times(sample.time);
        for (const auto stateId : stateIds) {
            batch->add_values(sample.states.at(executionPlan.stateIndexes.at(stateId)));
        }
    }
    writeFramedEvent(*eventStream, event);
    pendingEventSamples.clear();
}

void Simulation::appendStreamRecord(const std::string& type, double time, const Values& recordStates, const std::string& uuid) {
    if (eventStream && type == "sample") {
        pendingEventSamples.push_back({time, recordStates, {}});
    }
    static_cast<void>(uuid);
}

void Simulation::startSensitivities(SensitivityRequest& request) {
    request.computed = false;
    request.unavailable.clear();
    request.samples.clear();
    const bool wholeModelMethod = integration.method != IntegrationMethod::nodeByNode;
    if (const auto reason = sensitivitiesUnsupported(executionPlan, integration, wholeModelMethod ? &wholeModel : nullptr, switching.has_value())) {
        request.unavailable = reason->message;
        return;
    }
    if (samples.size() != 1 || sessionMode) {
        request.unavailable = "the run continues another";
        return;
    }
    // Under a whole-model method a program advanced after every accepted step changes what the stages read within the global step, along
    // a path the sensitivities' steps do not see.
    if (wholeModelMethod && memoryAdvancesAtSteps) {
        request.unavailable = "a program keeps memory, which its derivatives do not follow";
        return;
    }
    try {
        sensitivityTracker = std::make_unique<SensitivityTracker>(executionPlan, request.parameters, wholeModelMethod ? &wholeModel : nullptr,
            providerRuntime.get(), &integration);
    } catch (const std::exception& error) {
        request.unavailable = error.what();
        return;
    }
    if (switching) sensitivityTracker->setEvents(&eventPlan, &switching->latches);
    sensitivityTracker->setMassMatrixForm(massMatrixForm);
    sensitivityTracker->setResidualTime([this](double time) { return residualTime(time); });
    // The Updates as the run settled them before its first step.
    try {
        // Index reduction (stage 7): the states marked starts near move with a parameter as the start's projection would move them.
        if (executionPlan.indexReduction && !executionPlan.startsNear.empty() && executionPlan.instantSystem) {
            std::vector<unsigned char> allowed(states.size(), 0);
            for (const auto state : executionPlan.startsNear) if (state < allowed.size()) allowed[state] = 1;
            // A level the start moved follows the nearest point it moved to exactly (where it began, from the start's projection).
            auto levels = projectionLevels(executionPlan, states, executionPlan.instantSystem->settings, &allowed);
            for (auto& level : levels) {
                for (const auto& applied : startProjection) if (applied.level == level.level && applied.moves == level.moves) level.entry = applied.entry;
            }
            sensitivityTracker->projected(currentTime, states, levels, runControl.parameterValues, runControl.activeSchedules);
        }
        sensitivityTracker->stageValuesMoved(currentTime, states, runControl.parameterValues, runControl.activeSchedules);
        sensitivityTracker->afterUpdates(states, states, currentTime, false, runControl.parameterValues, runControl.activeSchedules);
        sensitivityTracker->stageValuesMoved(currentTime, states, runControl.parameterValues, runControl.activeSchedules);
    } catch (const std::exception& error) {
        sensitivityTracker.reset();
        request.unavailable = error.what();
        return;
    }
    // Parameters the run found it cannot follow (a program with memory): left to differences, said with why.
    request.differencedInRun = sensitivityTracker->differencedInRun();
    if (const auto& reason = sensitivityTracker->differencedInRunReason()) {
        request.differencedInRunCode = reason->code;
        request.differencedInRunReason = reason->message;
    }
    sensitivityRequest = &request;
    request.computed = true;
    request.samples.push_back(sensitivityTracker->sample());
}

void Simulation::dropSensitivities(const std::string& reason) {
    sensitivityTracker.reset();
    if (!sensitivityRequest) return;
    sensitivityRequest->computed = false;
    sensitivityRequest->unavailable = reason;
    sensitivityRequest->samples.clear();
    sensitivityRequest = nullptr;
}

void Simulation::captureBoundary() {
    if (currentTime > samples.back().time + 1e-12) recordSample(currentTime);
}

// The result's file. A result of version 3 is in `outputPath` from the start, and is finished here when the run is; what is shown of the
// run while it goes is then beside it, in a file of its own replaced each time, as a result without samples always was.
void Simulation::writeResult(const std::string& lifecycle, double simulationTime, bool completeSnapshot) {
    closeTimedStretch();
    flushSampleEvents();
    if (completeSnapshot) keepLastCheckpoint();
    if (growing) {
        if (completeSnapshot) {
            writeNewest();
            growing->finish(resultHeader(lifecycle, simulationTime, true, 3));
        } else if (lifecycle == "paused") {
            growing->flush();
        } else if (!growingNoted) {
            growing->note(resultHeader(lifecycle, simulationTime, false, 3));
            growingNoted = true;
        }
        auto live = outputPath;
        live += ".live";
        writeSnapshot(live, resultHeader(lifecycle, simulationTime, false, 2), false);
        return;
    }
    writeSnapshot(outputPath, resultHeader(lifecycle, simulationTime, completeSnapshot, 2), completeSnapshot);
}

void Simulation::endFailed() {
    if (!growing || samples.empty()) return;
    try {
        writeResult("stopped", samples.back().time, true);
    } catch (const std::exception&) {
        // That this could not be done is not what went wrong.
    }
}

// What a result says besides its samples and checkpoints.
void Simulation::settleSummedMetrics() {
    if (wholeModelSteps) {
        for (std::size_t index = 0; index < nodeMetrics.size(); ++index) {
            nodeMetrics[index].invocations += wholeModelSteps;
            if (!wholeModel.nodes[index].stepped) nodeMetrics[index].executedSubsteps += wholeModelTakenSteps;
        }
        wholeModelSteps = 0;
        wholeModelTakenSteps = 0;
    }
    if (stepUntimedNanoseconds || stepSummedStages) {
        // The steps' time among the nodes that take part in stages, by the terms each evaluated; the shares add up to it exactly.
        stepTermWeights.resize(nodeMetrics.size(), 0);
        for (std::size_t position = 0; position < wholeModel.summedNodeList.size(); ++position) {
            stepTermWeights[wholeModel.summedNodeList[position]] += stepSummedStages * wholeModel.summedTerms[position];
        }
        std::vector<bool> included(nodeMetrics.size(), true);
        for (const auto index : wholeModel.steppedNodes) included[index] = false;
        std::vector<std::uint64_t> shares(nodeMetrics.size(), 0);
        shareMeasuredTime(stepTermWeights, included, stepUntimedNanoseconds, shares);
        for (std::size_t index = 0; index < nodeMetrics.size(); ++index) nodeMetrics[index].computeNanoseconds += shares[index];
        std::fill(stepTermWeights.begin(), stepTermWeights.end(), 0);
        stepSummedStages = 0;
        stepUntimedNanoseconds = 0;
    }
    if (!summedStages && !summedNanoseconds) return;
    const auto& list = wholeModel.summedNodeList;
    std::vector<std::uint64_t> shares(list.size(), 0);
    shareMeasuredTime(wholeModel.summedTerms, std::vector<bool>(list.size(), true), summedNanoseconds, shares);
    for (std::size_t position = 0; position < list.size(); ++position) {
        auto& metrics = nodeMetrics[list[position]];
        metrics.evaluatedContributions += summedStages * wholeModel.summedTerms[position];
        metrics.computeNanoseconds += shares[position];
    }
    summedStages = 0;
    summedNanoseconds = 0;
}

protocol::ResultFile Simulation::resultHeader(const std::string& lifecycle, double simulationTime, bool completeSnapshot, int version) {
    settleSummedMetrics();
    const auto& stateIds = executionPlan.stateIds;
    const auto& stateNodes = executionPlan.stateNodes;
    const auto communication = stepExecutor->communication();
    std::ostringstream json;
    json << std::setprecision(17) << "{\"resultVersion\":" << version << ",\"engineVersion\":\"0.2.0\",\"configurationName\":\""
         << escape(configuration.get<std::string>("name", "Untitled")) << "\",\"snapshotMode\":\"" << (completeSnapshot ? "full" : "live")
         << "\",\"lifecycle\":\"" << lifecycle
         << "\",\"simulationTime\":" << simulationTime << ",\"availableResultTime\":" << samples.back().time
         << ",\"pacing\":{\"mode\":\"" << pacingModeName(pacing.mode) << "\",\"simulationSecondsPerWallSecond\":" << pacing.ratio << "}"
         << ",\"targetTime\":" << targetTime << ",\"globalTimeStep\":" << globalTimeStep << ",\"outputInterval\":" << outputInterval;
    // Written only when its checkpoints were spaced to fit their budget, so every other result says what it always said.
    if (checkpointEvery > 1) json << ",\"checkpointEvery\":" << checkpointEvery << ",\"checkpointBudget\":" << checkpointBudget;
    json << pluginPrograms;
    // A whole-model method, with its settings, the nodes it stepped on their own and the programs it held (docs/proposals/
    // integrators.md): written only when the run used one, so a node-by-node result says what it always said.
    if (integration.method != IntegrationMethod::nodeByNode) {
        json << ",\"integration\":{\"method\":\"" << integrationMethodName(integration.method) << '"';
        if (!hasTolerance(integration.method) || integration.stepsPerGlobalStep) {
            json << ",\"stepsPerGlobalStep\":" << integration.stepsPerGlobalStep;
        }
        // Dormand–Prince: its tolerances (under error control) and the work it did -- the steps it took and rejected, its evaluations
        // of the model, its smallest and largest step -- and when its stiffness test first fired.
        if (isExplicitPair(integration.method)) {
            if (isAdaptive(integration)) {
                json << ",\"tolerance\":{\"relative\":" << integration.relativeTolerance << ",\"absolute\":"
                     << integration.absoluteTolerance << '}';
            }
            json << ",\"steps\":" << adaptiveStatistics.acceptedSteps << ",\"rejectedSteps\":" << adaptiveStatistics.rejectedSteps
                 << ",\"evaluations\":" << adaptiveStatistics.evaluations;
            if (adaptiveStatistics.acceptedSteps) {
                json << ",\"smallestStep\":" << adaptiveStatistics.smallestStep << ",\"largestStep\":"
                     << adaptiveStatistics.largestStep;
            }
            if (!std::isnan(adaptiveStiffness.detectedAt)) json << ",\"stiffnessDetectedAt\":" << adaptiveStiffness.detectedAt;
        }
        // Rodas4 and Rodas5P: the same, and their linear algebra -- the Jacobians worked out and the evaluations each took (one per
        // colour), the factorisations, the size of the system, whether it was solved sparsely, and how often the sparse LU fell back to
        // the dense.
        if (isRosenbrock(integration.method)) {
            if (isStiff(integration)) {
                json << ",\"tolerance\":{\"relative\":" << integration.relativeTolerance << ",\"absolute\":"
                     << integration.absoluteTolerance << '}';
            }
            json << ",\"steps\":" << stiffStatistics.acceptedSteps << ",\"rejectedSteps\":" << stiffStatistics.rejectedSteps
                 << ",\"evaluations\":" << stiffStatistics.evaluations;
            if (stiffStatistics.acceptedSteps) {
                json << ",\"smallestStep\":" << stiffStatistics.smallestStep << ",\"largestStep\":" << stiffStatistics.largestStep;
            }
            writeJacobianSummary(json);
            json << ",\"jacobians\":" << stiffStatistics.jacobians << ",\"jacobianColours\":" << (stiffSystem ? stiffSystem->colours : 0)
                 << ",\"factorisations\":" << stiffStatistics.factorisations << ",\"linearSystemSize\":"
                 << (stiffSystem ? stiffSystem->integratedStates.size() : 0) << ",\"sparse\":" << (stiffSystem && stiffSystem->sparse ? "true" : "false");
            if (stiffStatistics.denseFallbacks) json << ",\"denseFallbacks\":" << stiffStatistics.denseFallbacks;
        }
        // BDF: the same, its Newton iterations, the highest order it reached and how often its table started again at order 1.
        if (integration.method == IntegrationMethod::bdf) {
            json << ",\"tolerance\":{\"relative\":" << integration.relativeTolerance << ",\"absolute\":" << integration.absoluteTolerance << '}'
                 << ",\"steps\":" << bdfStatistics.acceptedSteps << ",\"rejectedSteps\":" << bdfStatistics.rejectedSteps
                 << ",\"evaluations\":" << bdfStatistics.evaluations;
            if (bdfStatistics.acceptedSteps) {
                json << ",\"smallestStep\":" << bdfStatistics.smallestStep << ",\"largestStep\":" << bdfStatistics.largestStep;
            }
            writeJacobianSummary(json);
            json << ",\"jacobians\":" << bdfStatistics.jacobians << ",\"jacobianColours\":" << (stiffSystem ? stiffSystem->colours : 0)
                 << ",\"factorisations\":" << bdfStatistics.factorisations << ",\"newtonIterations\":" << bdfStatistics.newtonIterations
                 << ",\"highestOrder\":" << bdfStatistics.highestOrder << ",\"restarts\":" << bdfStatistics.restarts
                 << ",\"linearSystemSize\":" << (stiffSystem ? stiffSystem->integratedStates.size() : 0)
                 << ",\"sparse\":" << (stiffSystem && stiffSystem->sparse ? "true" : "false");
            if (bdfStatistics.denseFallbacks) json << ",\"denseFallbacks\":" << bdfStatistics.denseFallbacks;
        }
        json << ",\"steppedNodeIds\":[";
        for (std::size_t index = 0; index < wholeModel.steppedNodes.size(); ++index) {
            json << (index ? "," : "") << executionPlan.nodes[wholeModel.steppedNodes[index]].nodeId;
        }
        json << "],\"heldTerms\":[";
        for (std::size_t index = 0; index < wholeModel.heldTerms.size(); ++index) {
            json << (index ? "," : "") << "{\"sourceId\":" << wholeModel.heldTerms[index].sourceId << ",\"stateId\":"
                 << wholeModel.heldTerms[index].stateId << '}';
        }
        json << ']';
        // Event location: how many switching conditions were watched, how many instants located, and the first thousand events, each
        // the term whose condition changed and whether the condition holds after it. Only for a model with switching conditions.
        if (switching) {
            json << ",\"switchingConditions\":" << eventPlan.flatFunctionCount() + fmuIndicators << ",\"events\":" << eventInstants;
            // With resets: how many fired, and each in the list, in time order among the conditions' changes (a change before the resets it
            // fires at the same instant), as its reset, its state, its round and the state's value before and after.
            if (hasAnyWholeResets()) json << ",\"resets\":" << resetsFired;
            json << ",\"eventList\":[";
            std::size_t written = 0;
            std::size_t next = 0;
            for (std::size_t index = 0; index < eventList.size(); ++index) {
                const auto& [time, condition] = eventList[index];
                while (next < resetEventList.size() && resetEventList[next].time < time && written < 1000) writeResetEvent(json, resetEventList[next++], written++);
                if (written >= 1000) break;
                // An FMU's event indicator (after the plan's own functions): its node, and no state.
                if (condition >= eventPlan.flatFunctionCount()) {
                    const auto indicator = condition - eventPlan.flatFunctionCount() + planFunctions;
                    std::size_t position = 0;
                    while (position + 1 < eventNodes.size() && eventNodeFunctions[position + 1] <= indicator) ++position;
                    json << (written++ ? "," : "") << "{\"time\":" << time << ",\"sourceId\":" << executionPlan.nodes[eventNodes[position]].nodeId
                         << ",\"stateId\":0,\"indicator\":" << indicator - eventNodeFunctions[position] << '}';
                    continue;
                }
                json << (written++ ? "," : "") << "{\"time\":" << time << ",\"sourceId\":" << eventPlan.flatFunctionSourceId(condition, executionPlan)
                     << ",\"stateId\":" << eventPlan.flatFunctionStateId(condition, executionPlan) << '}';
            }
            while (next < resetEventList.size() && written < 1000) writeResetEvent(json, resetEventList[next++], written++);
            json << ']';
        }
        json << '}';
    } else if (!unlocated.empty()) {
        // Euler, node by node, does not locate switching conditions: the terms whose conditions it read at each substep instead.
        json << ",\"unlocatedConditions\":[";
        for (std::size_t index = 0; index < unlocated.size(); ++index) {
            json << (index ? "," : "") << "{\"sourceId\":" << unlocated[index].first << ",\"stateId\":" << unlocated[index].second << '}';
        }
        json << ']';
    }
    // Euler, node by node, applies resets at its nodes' substeps' ends (docs/proposals/resetAtEvent.md, Methods): which, how many fired, and
    // the first thousand, for the summary's line and the plots. Only for a model with resets.
    if (integration.method == IntegrationMethod::nodeByNode && !resetPlaces.empty()) {
        // The first thousand resets, as the event list keeps its first thousand firings: a relationship array's members can number a
        // million. With more, how many there are, how many are a relationship's and the latest any is applied are said beside them.
        const auto substepOf = [&](std::size_t index) {
            return resetPlaces[index].relationship ? globalTimeStep : globalTimeStep / static_cast<double>(executionPlan.nodes[resetPlaces[index].node].substeps);
        };
        constexpr std::size_t listedResets = 1000;
        json << ",\"resetsAtSubsteps\":{\"resets\":[";
        for (std::size_t index = 0; index < resetPlaces.size() && index < listedResets; ++index) {
            const auto& reset = resetAt(index);
            // A relationship's reset is applied at global steps, up to one late (stage 3).
            json << (index ? "," : "") << "{\"resetId\":" << reset.resetId << ",\"stateId\":" << reset.stateId << ",\"substep\":" << substepOf(index)
                 << (reset.relationship ? ",\"relationshipId\":" + std::to_string(reset.ownerId) : std::string()) << '}';
        }
        json << ']';
        if (resetPlaces.size() > listedResets) {
            std::size_t relationshipResets = 0;
            double latest = 0;
            for (std::size_t index = 0; index < resetPlaces.size(); ++index) {
                if (resetPlaces[index].relationship) ++relationshipResets;
                latest = std::max(latest, substepOf(index));
            }
            json << ",\"count\":" << resetPlaces.size() << ",\"relationshipResets\":" << relationshipResets << ",\"latestSubstep\":" << latest;
        }
        json << ",\"fired\":" << resetsFired << ",\"eventList\":[";
        for (std::size_t index = 0; index < resetEventList.size(); ++index) writeResetEvent(json, resetEventList[index], index);
        json << "]}";
    }
    // Kicks added together (docs/proposals/resetAtEvent.md, Additive kicks): on how many state-instants two or more kicks were added to one
    // state, and the first, for the summary's line. Written only when it happened.
    if (kickInstants) {
        const auto& reset = resetAt(kicksPlace);
        json << ",\"resetKicks\":{\"instants\":" << kickInstants << ",\"time\":" << kicksTime << ",\"stateId\":" << reset.stateId
             << ",\"count\":" << kicksCount << '}';
    }
    // FMUs integrated by Konjugate (docs/proposals/modelExchange.md, stage 2): the events they took at instants (an indicator located, a time
    // or step event, an input that changed), how many and the first thousand, each its time and node; under Euler, node by node, those at
    // substeps' ends too, with the longest such substep (how late one may be), for the summary's line. Written only when there are some.
    if (!eventNodes.empty()) {
        const auto atSubsteps = providerRuntime ? providerRuntime->substepEvents() : 0;
        if (fmuEventsTaken || atSubsteps) {
            json << ",\"modelExchangeEvents\":{\"taken\":" << fmuEventsTaken + atSubsteps;
            if (fmuNominalChanges) json << ",\"nominalsChanged\":" << fmuNominalChanges;
            if (integration.method == IntegrationMethod::nodeByNode) {
                double latest = 0;
                for (const auto node : eventNodes) latest = std::max(latest, globalTimeStep / static_cast<double>(executionPlan.nodes[node].substeps));
                json << ",\"atSubsteps\":" << atSubsteps << ",\"latestSubstep\":" << latest;
            }
            auto events = fmuEventList;
            if (providerRuntime) {
                const auto substeps = providerRuntime->substepEventList();
                events.insert(events.end(), substeps.begin(), substeps.end());
                std::stable_sort(events.begin(), events.end(), [](const auto& a, const auto& b) { return a.first < b.first; });
                if (events.size() > 1000) events.resize(1000);
            }
            json << ",\"eventList\":[";
            for (std::size_t index = 0; index < events.size(); ++index) {
                json << (index ? "," : "") << "{\"time\":" << events[index].first << ",\"nodeId\":" << events[index].second << '}';
            }
            json << "]}";
        }
    }
    // Rings of FMU outputs solved together (docs/proposals/algebraicConstraints.md, stage 1): each loop's nodes, its unknowns and the outputs
    // Newton iterates on; the solves, their tries, and the Jacobians refreshed for a solve that contracted slowly. Only with a loop.
    // Algebraic states (stage 2): the Newton blocks, the largest, the solves, their tries and the Jacobians refreshed, and each block's states
    // (state ids) and nodes with events; the run's summary says it in words (results.execution.constraints).
    if (executionPlan.instantSystem && executionPlan.instantSystem->implicit) {
        const auto& system = *executionPlan.instantSystem;
        std::size_t blocks = 0;
        for (const auto& block : system.blocks) blocks += block.newton ? 1 : 0;
        InstantStatistics atSubsteps;
        for (const auto& node : system.nodeStatistics) {
            atSubsteps.solves += node.solves;
            atSubsteps.iterations += node.iterations;
            atSubsteps.refreshed += node.refreshed;
        }
        json << ",\"constraints\":{\"states\":" << executionPlan.constraintStates.size() << ",\"blocks\":" << blocks << ",\"largest\":" << system.largestBlock
             << ",\"solves\":" << system.statistics.solves + atSubsteps.solves << ",\"iterations\":" << system.statistics.iterations + atSubsteps.iterations
             << ",\"refreshed\":" << system.statistics.refreshed + atSubsteps.refreshed
             << ",\"atGlobalSteps\":" << (integration.method == IntegrationMethod::nodeByNode ? "true" : "false")
             << ",\"form\":\"" << (massMatrixForm ? "massMatrix" : "stateSpace") << '"';
        // Index reduction (stage 7): what was differentiated, how often, and what the projections did; the states the start moved.
        if (executionPlan.indexReduction) {
            const auto& reduction = *executionPlan.indexReduction;
            json << ",\"reduced\":{\"equations\":" << reduction.equationLabels.size() << ",\"index\":" << reduction.index
                 << ",\"derived\":" << reduction.derived.size() << ",\"projections\":" << projectionStatistics.projections
                 << ",\"iterations\":" << projectionStatistics.iterations << ",\"stateIds\":[";
            for (std::size_t index = 0; index < reduction.equationStates.size(); ++index) json << (index ? "," : "") << executionPlan.stateIds.at(reduction.equationStates[index]);
            json << "]}";
            if (!startAdjusted.empty()) {
                json << ",\"startAdjusted\":[";
                for (std::size_t index = 0; index < startAdjusted.size(); ++index) {
                    json << (index ? "," : "") << "{\"stateId\":" << executionPlan.stateIds.at(startAdjusted[index].first) << ",\"by\":"
                         << startAdjusted[index].second << '}';
                }
                json << ']';
            }
        }
        // Euler, node by node: the solves of blocks within one node at its substeps (docs/proposals/algebraicConstraints.md, Per method).
        if (atSubsteps.solves) json << ",\"atSubsteps\":" << atSubsteps.solves;
        json << ",\"list\":[";
        bool first = true;
        for (const auto& block : system.blocks) {
            if (!block.newton) continue;
            json << (first ? "" : ",") << "{\"stateIds\":[";
            first = false;
            bool firstState = true;
            for (const auto entry : block.entries) {
                const auto& at = system.entries[entry];
                const auto& node = executionPlan.nodes[at.node];
                for (std::size_t local = 0; local < node.stateIndexes.size(); ++local) {
                    if (node.stateIndexes[local] != at.state) continue;
                    json << (firstState ? "" : ",") << node.stateIds[local];
                    firstState = false;
                }
            }
            // The nodes whose parts or outputs the block solves together, each once.
            std::vector<EntityId> together;
            for (const auto node : block.residualNodes) together.push_back(executionPlan.nodes[node].nodeId);
            for (const auto node : block.nodes) together.push_back(executionPlan.nodes[node].nodeId);
            std::sort(together.begin(), together.end());
            together.erase(std::unique(together.begin(), together.end()), together.end());
            json << "],\"nodeIds\":[";
            for (std::size_t index = 0; index < together.size(); ++index) json << (index ? "," : "") << together[index];
            json << "],\"unknowns\":" << block.entries.size() << '}';
        }
        json << "]}";
    } else if (executionPlan.instantSystem) {
        const auto& system = *executionPlan.instantSystem;
        json << ",\"modelExchangeLoops\":{\"solves\":" << system.statistics.solves << ",\"iterations\":" << system.statistics.iterations
             << ",\"refreshed\":" << system.statistics.refreshed << ",\"atGlobalSteps\":" << (integration.method == IntegrationMethod::nodeByNode ? "true" : "false")
             << ",\"loops\":[";
        bool first = true;
        for (const auto& block : system.blocks) {
            if (!block.newton) continue;
            json << (first ? "" : ",") << "{\"nodeIds\":[";
            first = false;
            for (std::size_t index = 0; index < block.nodes.size(); ++index) json << (index ? "," : "") << executionPlan.nodes[block.nodes[index]].nodeId;
            json << "],\"unknowns\":" << block.entries.size() << ",\"tears\":" << block.tears.size() << '}';
        }
        json << "]}";
    }
    // Rings of settling Updates solved at once by Newton (docs/proposals/algebraicConstraints.md, Settled Updates solved by Newton): how many,
    // the solves and their tries, for the run's summary (results.execution.solvedRings). Only with such a ring.
    {
        std::size_t solvedRings = 0;
        for (const auto& group : executionPlan.settleGroups) solvedRings += group.solve ? 1 : 0;
        if (solvedRings) {
            json << ",\"solvedRings\":{\"rings\":" << solvedRings << ",\"solves\":" << updateRingStatistics.solves << ",\"iterations\":" << updateRingStatistics.iterations << '}';
        }
    }
    // Each FMU's own derivatives against its finite differences at the run's start (stage 4): the entry furthest past its bound, and whether
    // the run differenced it instead.
    if (!fmuDerivativeChecks.empty()) {
        const auto finite = [](double value) { return std::isfinite(value) ? value : std::numeric_limits<double>::max(); };
        json << ",\"modelExchangeDerivatives\":[";
        for (std::size_t index = 0; index < fmuDerivativeChecks.size(); ++index) {
            const auto& [nodeId, comparison] = fmuDerivativeChecks[index];
            json << (index ? "," : "") << "{\"nodeId\":" << nodeId << ",\"differenced\":" << (comparison.differs ? "true" : "false")
                 << ",\"failed\":" << (comparison.failed ? "true" : "false") << ",\"ratio\":" << finite(comparison.ratio)
                 << ",\"mismatch\":" << finite(comparison.mismatch) << ",\"bound\":" << finite(comparison.bound) << ",\"exact\":" << finite(comparison.exact)
                 << ",\"differences\":" << finite(comparison.differences) << ",\"row\":" << comparison.row << ",\"column\":" << comparison.column << '}';
        }
        json << ']';
    }
    // The older program format's hazards that change no number (docs/proposals/programSdkV2.md, decision 8): written only
    // when there are some, so a result without them says what it always said. Ids only; the app names them.
    if (providerRuntime && !providerRuntime->warnings().empty()) {
        json << ",\"programWarnings\":[";
        const auto& warnings = providerRuntime->warnings();
        for (std::size_t index = 0; index < warnings.size(); ++index) {
            const auto& warning = warnings[index];
            json << (index ? "," : "") << "{\"code\":\"" << warning.code << "\",\"language\":\""
                 << (warning.implementation == ContributionImplementation::cppProvider ? "cpp" : "python") << "\",\"entityIds\":[";
            for (std::size_t entity = 0; entity < warning.entityIds.size(); ++entity) json << (entity ? "," : "") << warning.entityIds[entity];
            json << "]";
            if (!warning.port.empty()) json << ",\"port\":\"" << escape(warning.port) << '"';
            json << '}';
        }
        json << ']';
    }
    if (!omittedArrays.empty()) {
        json << ",\"omittedArrayParts\":[";
        for (std::size_t index = 0; index < omittedArrays.size(); ++index) {
            json << (index ? "," : "") << "{\"id\":" << omittedArrays[index].id << ",\"name\":\"" << escape(omittedArrays[index].name) << "\"}";
        }
        json << ']';
    }
    json
         << ",\"execution\":{\"planVersion\":1,\"requestedBackend\":\"" << executionBackendName(executionSettings.requestedBackend)
         << "\",\"backend\":\"" << executionBackendName(executionSettings.backend)
         << "\",\"workerThreads\":" << activeWorkerThreads << ",\"planningNanoseconds\":" << planningNanoseconds;
    // A relationship array's one-ended conditions and terms evaluated once per node (recommendation 20): the switching functions and
    // shared terms actually evaluated, against the expanded model's switchingConditions above. Only for such a model.
    if (switching && eventPlan.shared) json << ",\"evaluatedSwitchingFunctions\":" << eventPlan.functionCount();
    const auto sharedTerms = integration.method == IntegrationMethod::nodeByNode ? executionPlan.stepSharedTerms.size() : wholeModel.sharedArrayTerms.size();
    if (sharedTerms) json << ",\"sharedArrayTerms\":" << sharedTerms;
    // The stage terms evaluated in batches of the same program (TermBatch), when a whole-model method's stages read them.
    if (integration.method != IntegrationMethod::nodeByNode && wholeModel.termBatchSlots && stepExecutor && stepExecutor->nodesReadStageStates()) {
        json << ",\"batchedTerms\":" << wholeModel.termBatchSlots;
    }
    // And the terms that read another of their node's equal to them in its evaluation instead of working themselves out.
    std::size_t readFromNode = 0;
    for (const auto& node : executionPlan.nodes) {
        std::vector<unsigned char> seen;
        for (const auto& task : node.contributions) {
            if (task.nodeSharedGroup == std::numeric_limits<std::uint32_t>::max()) continue;
            if (seen.size() <= task.nodeSharedGroup) seen.resize(task.nodeSharedGroup + 1, 0);
            if (seen[task.nodeSharedGroup]++) ++readFromNode;
        }
    }
    if (readFromNode) json << ",\"nodeSharedTerms\":" << readFromNode;
    json
         << ",\"estimatedOperationsPerSynchronization\":" << executionSettings.estimatedOperationsPerSynchronization
         << ",\"automaticParallelThreshold\":" << executionSettings.automaticParallelThreshold
         << ",\"selectionReason\":\"" << backendSelectionReasonName(backendDecision.reason) << "\",\"communicationCutFraction\":"
         << backendDecision.communicationCutFraction << ",\"automaticMaximumPartitionCutFraction\":"
         << maximumPartitionCutFraction
         << ",\"schedulingPolicy\":\"" << (executionSettings.backend == ExecutionBackend::partitioned
             ? "partitionAffinity" : "largestEstimatedWorkFirst")
         << "\",\"synchronizationComputeNanoseconds\":"
         << synchronizationComputeNanoseconds << ",\"partitionCommunication\":{\"messageVersion\":1,\"transport\":\"inMemory\""
         << ",\"boundaryMessages\":" << communication.boundaryMessages << ",\"boundaryPayloadBytes\":"
         << communication.boundaryPayloadBytes << ",\"messagePreparationNanoseconds\":"
         << communication.messagePreparationNanoseconds << ",\"serializationNanoseconds\":0,\"transportPublishNanoseconds\":"
         << communication.transportPublishNanoseconds << ",\"boundaryWaitNanoseconds\":"
         << communication.boundaryWaitNanoseconds << "},\"nodeMetrics\":[";
    for (std::size_t index = 0; index < executionPlan.nodes.size(); ++index) {
        if (index) json << ',';
        const auto& node = executionPlan.nodes[index];
        const auto& metrics = nodeMetrics[index];
        json << "{\"nodeId\":" << node.nodeId << ",\"estimatedOperationsPerSubstep\":"
             << node.estimatedOperationsPerSubstep << ",\"invocations\":" << metrics.invocations
             << ",\"executedSubsteps\":" << metrics.executedSubsteps << ",\"evaluatedContributions\":"
             << metrics.evaluatedContributions << ",\"computeNanoseconds\":" << metrics.computeNanoseconds << '}';
    }
    json << "]},\"dependencyGraph\":{\"version\":" << dependencyGraph.version << ",\"componentCount\":"
         << dependencyGraph.componentCount << ",\"nodes\":[";
    for (std::size_t index = 0; index < dependencyGraph.nodes.size(); ++index) {
        if (index) json << ',';
        const auto& node = dependencyGraph.nodes[index];
        json << "{\"nodeId\":" << node.nodeId << ",\"stateCount\":" << node.stateCount
             << ",\"substeps\":" << node.substeps << ",\"estimatedOperationsPerSynchronization\":"
             << node.estimatedOperationsPerSynchronization << ",\"component\":" << node.component << '}';
    }
    json << "],\"dependencies\":[";
    for (std::size_t index = 0; index < dependencyGraph.dependencies.size(); ++index) {
        if (index) json << ',';
        const auto& dependency = dependencyGraph.dependencies[index];
        json << "{\"sourceNodeId\":" << dependency.sourceNodeId << ",\"targetNodeId\":"
             << dependency.targetNodeId << ",\"remoteStateIds\":[";
        for (std::size_t stateIndex = 0; stateIndex < dependency.remoteStateIds.size(); ++stateIndex) {
            if (stateIndex) json << ',';
            json << dependency.remoteStateIds[stateIndex];
        }
        json << "],\"contributionTaskCount\":" << dependency.contributionTaskCount << ",\"remoteBindingsPerSubstep\":"
             << dependency.remoteBindingsPerSubstep << ",\"estimatedDependentOperationsPerSynchronization\":"
             << dependency.estimatedDependentOperationsPerSynchronization << ",\"communicationWeight\":"
             << dependency.communicationWeight << '}';
    }
    json << "]},\"partitionPlan\":{\"version\":" << partitionPlan.version << ",\"algorithm\":\""
         << partitionPlan.algorithm << "\",\"algorithmVersion\":\"" << partitionPlan.algorithmVersion
         << "\",\"requestedAlgorithm\":\"" << partitionPlan.requestedAlgorithm
         << "\",\"fallbackReason\":\"" << escape(partitionPlan.fallbackReason)
         << "\",\"metisAvailable\":" << (metisPartitionerAvailable() ? "true" : "false")
         << ",\"requestedPartitions\":" << partitionPlan.requestedPartitions
         << ",\"effectivePartitions\":" << partitionPlan.effectivePartitions << ",\"communicationBias\":"
         << partitionPlan.communicationBias << ",\"assignments\":[";
    for (std::size_t index = 0; index < partitionPlan.assignments.size(); ++index) {
        if (index) json << ',';
        json << "{\"nodeId\":" << partitionPlan.assignments[index].nodeId << ",\"partition\":"
             << partitionPlan.assignments[index].partition << '}';
    }
    json << "],\"partitions\":[";
    for (std::size_t index = 0; index < partitionPlan.partitions.size(); ++index) {
        if (index) json << ',';
        const auto& partition = partitionPlan.partitions[index];
        json << "{\"partition\":" << partition.partition << ",\"nodeCount\":" << partition.nodeCount
             << ",\"computeWeight\":" << partition.computeWeight << ",\"localStateCount\":"
             << partition.localStateCount << ",\"boundaryStateCount\":" << partition.boundaryStateCount << '}';
    }
    const auto appendComparison = [&json](const PartitionComparison& comparison) {
        json << "{\"communicationCutWeight\":" << comparison.communicationCutWeight
             << ",\"cutDependencyCount\":" << comparison.cutDependencyCount
             << ",\"computeImbalance\":" << comparison.computeImbalance << '}';
    };
    json << "],\"selected\":";
    appendComparison(partitionPlan.selected);
    json << ",\"greedy\":";
    appendComparison(partitionPlan.greedy);
    json << ",\"roundRobin\":";
    appendComparison(partitionPlan.roundRobin);
    json << '}'
         << ",\"globalSteps\":" << steps << ",\"nodeTimesteps\":[";
    for (std::size_t index = 0; index < nodeIds.size(); ++index) {
        if (index) json << ',';
        const auto& nodeId = nodeIds[index];
        json << "{\"nodeId\":" << nodeId << ",\"substepsPerGlobalStep\":" << nodeSubsteps.at(nodeId)
             << ",\"effectiveTimeStep\":" << globalTimeStep / static_cast<double>(nodeSubsteps.at(nodeId)) << '}';
    }
    json << "],\"states\":[";
    for (std::size_t index = 0; index < stateIds.size(); ++index) {
        if (index) json << ',';
        const auto& stateId = stateIds[index];
        json << "{\"nodeId\":" << stateNodes.at(stateId) << ",\"stateId\":" << stateId
             << ",\"value\":" << states.at(executionPlan.stateIndexes.at(stateId)) << '}';
    }
    json << "]}";
    protocol::ResultFile result;
    result.set_result_version(static_cast<std::uint32_t>(version));
    result.set_metadata_json(json.str());
    for (const auto& intervention : continuedInterventions) *result.add_interventions() = intervention;
    for (const auto& [appliedTime, command] : runControl.interventions) {
        auto* intervention = result.add_interventions();
        intervention->set_applied_time(appliedTime);
        if (command.has_set_parameter_value()) *intervention->mutable_set_value() = command.set_parameter_value();
        else *intervention->mutable_schedule() = command.schedule_parameter_value();
    }
    // (A result of version 3 has its tables in the header at its start.)
    if (version == 2) {
        for (const auto stateId : stateIds) result.mutable_state_table()->add_states()->set_state_id(stateId);
        for (const auto& part : partTable) {
            auto* descriptor = result.mutable_part_table()->add_parts();
            descriptor->set_source_id(part.sourceId);
            descriptor->set_state_id(part.stateId);
            if (part.negated) descriptor->set_negated(true);
        }
    }
    // During-run phase of docs/proposals/numericalStabilityDiagnostics.md -- a real protobuf
    // field on ResultFile, not a JSON string: doubles (globalTime, and any future numeric
    // finding data) natively represent Infinity/NaN in protobuf, the same reason the one-shot
    // report messages moved off hand-written JSON (see engineProtocol.proto's own comment on
    // ValidationIssueReport and friends) -- a diverging amplification factor should never be
    // able to produce output a JSON parser rejects outright.
    for (const auto& finding : stabilityFindings) {
        auto* report = result.add_stability_findings();
        report->set_node_id(finding.nodeId);
        report->set_state_id(finding.stateId);
        report->set_code(finding.code);
        report->set_message(finding.message);
        report->set_global_time(finding.globalTime);
        writeMessageArguments(finding.arguments, report->mutable_arguments());
    }
    return result;
}

// A result of version 2, whole: its header, every sample in batches, and where each batch is.
void Simulation::writeSnapshot(const std::filesystem::path& path, protocol::ResultFile result, bool completeSnapshot) {
    const auto& stateIds = executionPlan.stateIds;
    if (completeSnapshot) {
        for (const auto& checkpoint : checkpoints) {
            auto* encoded = result.add_checkpoints();
            encoded->set_uuid(checkpoint.uuid);
            encoded->set_time(checkpoint.time);
            encodeCheckpoint(checkpoint, *encoded);
            for (const auto stateId : stateIds) encoded->add_values(checkpoint.states.at(executionPlan.stateIndexes.at(stateId)));
        }
    }
    const auto appendLength = [](std::string& target, std::size_t size) {
        if (size > 0xffffffffu) throw std::runtime_error("A binary result section is too large to serialize.");
        const auto length = static_cast<std::uint32_t>(size);
        target.push_back(static_cast<char>((length >> 24) & 0xff));
        target.push_back(static_cast<char>((length >> 16) & 0xff));
        target.push_back(static_cast<char>((length >> 8) & 0xff));
        target.push_back(static_cast<char>(length & 0xff));
    };
    std::string header;
    if (!result.SerializeToString(&header)) throw std::runtime_error("The binary result header could not be serialized.");
    std::string container("KJR\x02", 4);
    appendLength(container, header.size());
    container += header;
    protocol::ResultIndex index;
    index.set_result_version(2);
    index.set_sample_count(completeSnapshot ? samples.size() : 0);
    constexpr std::size_t samplesPerResultBatch = 4096;
    if (completeSnapshot) {
        for (std::size_t start = 0; start < samples.size(); start += samplesPerResultBatch) {
            const auto end = std::min(samples.size(), start + samplesPerResultBatch);
            protocol::SampleBatch batch;
            batch.set_state_count(static_cast<std::uint32_t>(stateIds.size()));
            for (std::size_t sampleIndex = start; sampleIndex < end; ++sampleIndex) {
                const auto& sample = samples[sampleIndex];
                batch.add_times(sample.time);
                for (const auto stateId : stateIds) {
                    batch.add_values(sample.states.at(executionPlan.stateIndexes.at(stateId)));
                }
            }
            // Each sample's recorded parts, NaN where a sample has none (one recorded before a parameter was settled, say).
            if (!partTable.empty()) {
                batch.set_part_count(static_cast<std::uint32_t>(partTable.size()));
                for (std::size_t sampleIndex = start; sampleIndex < end; ++sampleIndex) {
                    const auto& parts = samples[sampleIndex].parts;
                    for (std::size_t part = 0; part < partTable.size(); ++part) {
                        batch.add_part_values(parts.size() == partTable.size() ? parts[part] : std::numeric_limits<double>::quiet_NaN());
                    }
                }
            }
            std::string payload;
            if (!batch.SerializeToString(&payload)) throw std::runtime_error("A result sample batch could not be serialized.");
            auto* entry = index.add_batches();
            entry->set_start_time(samples[start].time);
            entry->set_end_time(samples[end - 1].time);
            entry->set_offset(container.size());
            entry->set_length(static_cast<std::uint32_t>(payload.size()));
            entry->set_sample_count(static_cast<std::uint32_t>(end - start));
            appendLength(container, payload.size());
            container += payload;
        }
    }
    std::string indexPayload;
    if (!index.SerializeToString(&indexPayload)) throw std::runtime_error("The binary result index could not be serialized.");
    container += indexPayload;
    appendLength(container, indexPayload.size());
    container += "KJIX";
    atomicWrite(path, container);
}

void Simulation::refreshRunControl(bool force) {
    if (!force && controlCallsUntilClock > 0) {
        --controlCallsUntilClock;
        // A held command is carried out at its own step, however long since the clock was last looked at.
        applyDueHeldCommands(runControl, currentTime);
        return;
    }
    const auto now = std::chrono::steady_clock::now();
    if (!force) {
        constexpr std::uint32_t mostCalls = 1024;
        const auto sinceLook = now - lastClockLookAt;
        if (sinceLook < std::chrono::microseconds(250) && controlClockStride < mostCalls) controlClockStride *= 2;
        else if (sinceLook > std::chrono::milliseconds(1) && controlClockStride > 1) controlClockStride /= 2;
    }
    lastClockLookAt = now;
    controlCallsUntilClock = controlClockStride - 1;
    if (force || now - lastControlReadAt >= std::chrono::milliseconds(10)) {
#ifdef __EMSCRIPTEN__
        pollEmscriptenControlBytes(*controlInbox, emscriptenControlBuffer);
#endif
        runControl = drainRunControl(controlInbox, std::move(runControl), currentTime);
        lastControlReadAt = now;
    } else {
        // A held command is carried out at its own step, however long since the inbox was last read.
        applyDueHeldCommands(runControl, currentTime);
    }
}

// A parameter changed since the algebraic states were last set (a fork's changes, made while it was held before
// its first step; a slider moved during the run): they are set again from the new values before the step reads
// them, so the step starts from states that agree with its parameters, as a run started with those values would,
// rather than from states set with the old values a step before. At a time already recorded (the fork point),
// the sample and the checkpoint there show them too.
void Simulation::settleIfParametersChanged() {
    if (runControl.interventions.size() == settledInterventions) return;
    settledInterventions = runControl.interventions.size();
    updateStates(currentTime, false, globalTimeStep);
    // Algebraic states found again with the new values (a change that leaves them unsolvable stops the run, naming them).
    resolveConstraintsAfterJump(currentTime, states, switching && switching->established);
    if (!samples.empty() && samples.back().time == currentTime) {
        samples.back().states = states;
        samples.back().parts = partsAt(currentTime);
    }
    if (!checkpoints.empty() && checkpoints.back().time == currentTime) {
        checkpoints.back().states = states;
        checkpoints.back().settledFrom = settledFrom;
    }
}

// One global step: every node integrated from the step's starting snapshot by the execution backend, the results gathered into
// the state vector, then the algebraic relationships set at the step's end and the stability monitor told. `elapsed` is the
// time the step ends at, worked out by the caller from the step count rather than by adding steps up.
void Simulation::checkProgramClocks() {
    if (!providerRuntime) return;
    programUpdatesPresent = planHasProgramUpdates(executionPlan);
    if (integration.method != IntegrationMethod::nodeByNode) {
        stageNodeMask.assign(executionPlan.nodes.size(), 0);
        for (std::size_t index = 0; index < executionPlan.nodes.size(); ++index) {
            const auto& node = executionPlan.nodes[index];
            if (wholeModel.nodes[index].stepped || !node.hasVersion2Programs) continue;
            stageNodeMask[index] = 1;
            for (const auto* tasks : {&node.contributions, &node.algebraicTasks, &node.valueTerms, &node.residualPrograms}) {
                for (const auto& task : *tasks) {
                    if (task.programVersion == 2 && providerRuntime->programAdvancesEachStep(task.sourceId)) programsAdvanceAtSteps = memoryAdvancesAtSteps = true;
                }
            }
            if (node.nodeProvider && (node.nodeProvider->programVersion == 2 || node.nodeProvider->withEvents) && !node.nodeProvider->settles &&
                providerRuntime->programAdvancesEachStep(node.nodeId)) {
                programsAdvanceAtSteps = true;
                if (!node.nodeProvider->withEvents) memoryAdvancesAtSteps = true;
            }
        }
    }
    for (const auto& node : executionPlan.nodes) {
        if (!node.nodeProvider || !node.nodeProvider->settles) continue;
        if (providerRuntime->programClockPeriod(node.nodeId) > 0) settlingClocksPresent = true;
        else if (providerRuntime->programAdvancesEachStep(node.nodeId)) settlingAdvancesPresent = true;
    }
    for (const auto& [owner, period] : providerRuntime->programClocks()) {
        programClocksPresent = true;
        const double ratio = period / globalTimeStep;
        const double whole = std::round(ratio);
        if (whole >= 1 && std::abs(ratio - whole) <= 1e-9 * whole) continue;
        const double below = std::max(1.0, std::floor(ratio)) * globalTimeStep;
        const double above = std::max(1.0, std::ceil(ratio)) * globalTimeStep;
        std::ostringstream message;
        message << std::setprecision(10) << "The clock of " << providerRuntime->programName(owner) << " ticks every " << period
                << " s, which is not a whole number of the run's time steps (" << globalTimeStep << " s). Use a period of " << below << " s";
        if (above != below) message << " or " << above << " s";
        message << " in the program, or a time step that divides " << period << " s.";
        auto arguments = providerRuntime->programArguments(owner);
        arguments.number("period", period).number("step", globalTimeStep).number("below", below).flag("twoPeriods", above != below).number("above", above);
        throw CodedError("programClockPeriod", message.str(), std::move(arguments));
    }
}

void Simulation::startPrograms(double time) {
    if (!providerRuntime) return;
    if (programClocksPresent) {
        advancePlanPrograms(executionPlan, states, runControl.parameterValues, runControl.activeSchedules, time, 0, true, providerRuntime.get());
    }
    if (programUpdatesPresent) {
        const auto read = states;
        applyProgramUpdates(executionPlan, read, states, runControl.parameterValues, runControl.activeSchedules, time, providerRuntime.get());
    }
}

// The end of a global step: the clocks that tick at it, then the update phase, version 2 programs' values into Update states read from
// the states as the update phase reads them (Rate states at the step's end, Update states at its start); between them, once the Updates
// have settled, the memory of the programs that settle.
KONJUGATE_HOT_PATH void Simulation::afterGlobalStep(double time, double stepSize) {
    // Index reduction (stage 7): the Rate states the step reached on the derived conditions. A method projecting at its accepted steps has
    // left them there; BDF, whose table its accepted steps cannot move, and Euler, node by node, are projected here once a global step.
    if (executionPlan.indexReduction) [[unlikely]] projectDerived(time, states);
    // The nodes with events' outputs worked out at the stages, at the step's end from the states it reached, before anything reads them.
    if (hasInstantValues(executionPlan)) {
        acceptStageValues(states, time, InstantSolve::stage);
        trackSensitivities([&](SensitivityTracker& tracker) { tracker.stageValuesMoved(time, states, runControl.parameterValues, runControl.activeSchedules); });
    }
    if (programClocksPresent) {
        advanceNotingMemory([&] {
            advancePlanPrograms(executionPlan, states, runControl.parameterValues, runControl.activeSchedules, time, 0, true, providerRuntime.get());
        });
    }
    // Once the Updates have landed, those outputs again from what they read now, so a sample shows them with the step's Updates.
    // A condition in a part the Updates turned (u > 0.5 with u an Update) is read again here and the algebraic states found on its new branch
    // (resolveConstraintsAfterJump), so the sample shows them there and the next step starts from them; each latch that changed is an event
    // at this instant, as the next step's start would have found it.
    const auto restage = [&] {
        if (hasInstantValues(executionPlan)) {
            if (switching && switching->established && executionPlan.instantSystem && executionPlan.instantSystem->implicit &&
                executionPlan.instantSystem->latchedResidualNodes) {
                const auto before = switching->latches;
                resolveConstraintsAfterJump(time, states, false);
                for (std::size_t index = 0; index < before.size(); ++index) {
                    if (switching->latches[index] != before[index]) switching->fired.emplace_back(time, index);
                }
            } else {
                acceptStageValues(states, time, InstantSolve::jump);
            }
            trackSensitivities([&](SensitivityTracker& tracker) { tracker.stageValuesMoved(time, states, runControl.parameterValues, runControl.activeSchedules); });
        }
    };
    if (!programUpdatesPresent) {
        updateStates(time, true, stepSize);
        advanceSettlingPrograms(time, stepSize, true);
        restage();
        return;
    }
    const auto read = states;
    updateStates(time, true, stepSize);
    advanceSettlingPrograms(time, stepSize, true);
    applyProgramUpdates(executionPlan, read, states, runControl.parameterValues, runControl.activeSchedules, time, providerRuntime.get());
    restage();
}

void Simulation::advanceSettlingPrograms(double time, double stepSize, bool afterStep) {
    if (!providerRuntime) return;
    const auto advances = [&](bool clocked) {
        advanceNotingMemory([&] {
            advancePlanPrograms(executionPlan, states, runControl.parameterValues, runControl.activeSchedules, time, clocked ? 0 : stepSize, clocked,
                providerRuntime.get(), {}, AdvancedPrograms::settling);
        });
    };
    bool advanced = false;
    if (settlingClocksPresent) {
        for (const auto& node : executionPlan.nodes) {
            if (node.nodeProvider && node.nodeProvider->settles && clockTicksAt(providerRuntime->programClockPeriod(node.nodeId), time)) advanced = true;
        }
        if (advanced) advances(true);
    }
    if (afterStep && settlingAdvancesPresent) {
        advances(false);
        advanced = true;
    }
    if (advanced) updateStates(time, false, stepSize);
}

void Simulation::findSettledFromIndexes() {
    std::set<std::size_t> indexes;
    for (const auto& group : executionPlan.settleGroups) {
        if (group.ring) for (const auto step : group.steps) indexes.insert(executionPlan.updateSteps[step].writes);
    }
    if (!executionPlan.settleGroups.empty()) {
        for (const auto& node : executionPlan.nodes) {
            if (!node.nodeProvider || node.nodeProvider->programVersion != 2 || node.nodeProvider->settles) continue;
            for (const auto& output : node.nodeProvider->outputs) if (output.setsValue) indexes.insert(node.stateIndexes.at(output.stateIndex));
        }
    }
    settledFromIndexes.assign(indexes.begin(), indexes.end());
    settledFromIds.assign(settledFromIndexes.size(), 0);
    for (const auto& [stateId, index] : executionPlan.stateIndexes) {
        const auto found = std::lower_bound(settledFromIndexes.begin(), settledFromIndexes.end(), index);
        if (found != settledFromIndexes.end() && *found == index) settledFromIds[static_cast<std::size_t>(found - settledFromIndexes.begin())] = stateId;
    }
}

void Simulation::recordResetEvent(std::size_t place, double time, std::size_t round, double before, double after) {
    ++resetsFired;
    // The stability monitor reads a state a reset set as a jump, not as growth (docs/proposals/resetAtEvent.md).
    if (stabilityMonitor) {
        const auto& reset = resetAt(place);
        stabilityMonitor->noteReset(reset.relationship ? reset.localState : executionPlan.nodes[resetPlaces[place].node].stateIndexes.at(reset.localState));
    }
    ++resetsThisGlobalStep;
    if (resetEventList.size() < 1000) resetEventList.push_back({time, place, round, before, after});
    auto& times = resetTimesThisStep[static_cast<std::uint32_t>(place)];
    if (!resetFiringsThisStep[place]++) {
        times.first = time;
        firedResetPlacesThisStep.push_back(static_cast<std::uint32_t>(place));
    }
    times.last = {times.last[1], times.last[2], times.last[3], time};
}

void Simulation::recordResets(const std::vector<integrators::ResetFiring>& fired) {
    for (const auto& firing : fired) recordResetEvent(firing.reset, firing.time, firing.round, firing.before, firing.after);
}

void Simulation::checkFittedRanges(double time) {
    if (executionPlan.fittedRanges.empty()) return;
    std::size_t inputCount = 0;
    std::vector<std::size_t> firstInput;
    for (const auto& range : executionPlan.fittedRanges) {
        firstInput.push_back(inputCount);
        inputCount += range.inputs.size();
    }
    if (fittedOutside.size() != inputCount) fittedOutside.assign(inputCount, false);
    std::vector<bool> outsideNow(inputCount, false);
    for (const auto& excursion : fittedRangeExcursions(executionPlan, states, runControl.parameterValues, runControl.activeSchedules, time)) {
        const auto slot = firstInput[excursion.range] + excursion.input;
        outsideNow[slot] = true;
        if (fittedOutside[slot]) continue;
        const auto& range = executionPlan.fittedRanges[excursion.range];
        const auto& input = range.inputs[excursion.input];
        MessageArguments arguments;
        arguments.entity("part", range.ownerKind == "relationship" ? "relationship" : "node", std::to_string(range.ownerId), range.ownerName)
            .variant(range.ownerKind).text("input", input.key).number("value", excursion.value).number("time", time)
            .number("minimum", input.minimum).number("maximum", input.maximum);
        const auto message = fittedRangeExcursionText(executionPlan, excursion, time);
        if (range.policy != CompiledFittedRange::Policy::warn) throw CodedError("fittedInputOutOfRange", message, std::move(arguments));
        DuringRunStabilityFinding finding;
        finding.nodeId = range.ownerKind == "relationship" ? 0 : range.ownerId;
        finding.code = "fittedInputOutOfRange";
        finding.globalTime = time;
        finding.message = message;
        finding.arguments = std::move(arguments);
        stabilityFindings.push_back(std::move(finding));
    }
    fittedOutside = std::move(outsideNow);
}

void Simulation::reportResetConflict(double time, std::size_t taken, std::size_t dropped) {
    if (resetConflictReported) return;
    resetConflictReported = true;
    const auto& takenReset = resetAt(taken);
    DuringRunStabilityFinding finding;
    finding.code = "resetsConflict";
    finding.globalTime = time;
    std::ostringstream message;
    message << std::setprecision(10) << takenReset.stateName << " had two resets at " << time << " s; the first listed under it was taken.";
    finding.message = message.str();
    finding.arguments.entity("state", "state", std::to_string(takenReset.stateId), takenReset.stateName).number("time", time)
        .text("takenResetId", std::to_string(takenReset.resetId))
        .text("droppedResetId", std::to_string(resetAt(dropped).resetId));
    stabilityFindings.push_back(std::move(finding));
}

void Simulation::recordEulerFiring(std::size_t offset, const ResetFiringRecord& firing) {
    if (firing.kicks) noteKicks(offset + firing.reset, firing.time, firing.kicks, firing.kickInstants);
    else if (firing.conflict) reportResetConflict(firing.time, offset + firing.reset, offset + firing.dropped);
    else recordResetEvent(offset + firing.reset, firing.time, firing.round, firing.before, firing.after);
}

void Simulation::throwZeno(std::size_t place, double time) const {
    const auto& reset = resetAt(place);
    const auto count = resetFiringsThisStep[place];
    const auto found = resetTimesThisStep.find(static_cast<std::uint32_t>(place));
    const ResetTimes times = found != resetTimesThisStep.end() ? found->second : ResetTimes{};
    const auto& last = times.last;
    const double from = times.first;
    const double to = last[3];
    // The accumulation instant from the last three intervals taken as a geometric series: t_n + Δ_n r / (1 - r).
    const double before = last[2] - last[1];
    const double latest = last[3] - last[2];
    const double ratio = count >= 4 && before > 0 ? latest / before : std::numeric_limits<double>::quiet_NaN();
    const bool accumulates = ratio > 0 && ratio < 1;
    const double pileUp = accumulates ? to + latest * ratio / (1 - ratio) : to;
    std::ostringstream message;
    message << std::setprecision(5) << reset.nodeName << "'s reset of " << reset.stateName << " fired " << count << " times between " << from
            << " s and " << to << " s";
    if (accumulates) {
        message << ", each interval about " << std::setprecision(2) << ratio << std::setprecision(5) << " of the one before, so they would pile up at about "
                << pileUp << " s: the model asks for infinitely many resets in a finite time.";
    } else {
        message << ", faster than their instants can be located: the model asks for more resets than a run can take.";
    }
    message << " Give it a way to come to rest, for example a rest speed below which " << reset.stateName << " becomes 0, and a rate that stays 0 "
            << "while it rests (see the Bouncing ball example). The run stopped at " << time << " s.";
    MessageArguments arguments;
    arguments.variant(accumulates ? "accumulates" : "tooFast").entity("node", reset.relationship ? "relationship" : "node", reset.relationship ? std::to_string(reset.ownerId) : "", reset.nodeName)
        .entity("state", "state", std::to_string(reset.stateId), reset.stateName).number("count", static_cast<double>(count)).number("from", from)
        .number("to", to).number("time", time).text("resetId", std::to_string(reset.resetId));
    if (accumulates) arguments.number("ratio", ratio).number("pileUp", pileUp);
    throw CodedError("resetsZeno", message.str(), std::move(arguments));
}

void Simulation::resyncCrossings(double time, const Values& values) {
    if (!wholeCrossings) return;
    std::vector<double> g;
    evaluateSwitchingFunctions(executionPlan, eventPlan, switchingValues(values, time), runControl.parameterValues, runControl.activeSchedules, time, g);
    const auto updateCrossing = [&](std::size_t function) {
        // One still within rounding of the event that latched it is where that event put it, on the side it crossed to even when its value is a
        // hair short of zero (which, read as it is, would be located as the same crossing again, at once).
        if (!switching->armed[function] && std::abs(g[function]) <= 2.0 * switching->overshoots[function]) return;
        if (g[function] == 0.0) {
            crossingZero[function] = 1;
            return;
        }
        const double latch = g[function] >= 0.0 ? 1.0 : 0.0;
        if (switching->latches[function] != latch) {
            switching->latches[function] = latch;
            switching->armed[function] = std::abs(g[function]) > 2.0 * switching->overshoots[function] ? 1 : 0;
        }
    };
    if (wholeArrayResets) {
        for (const auto function : uniqueCrossingFunctions) updateCrossing(function);
        return;
    }
    for (std::size_t index = 0; index < eventPlan.resetCount(); ++index) {
        if (!eventPlan.resetCrossing(index)) continue;
        updateCrossing(eventPlan.resetCrossingFunction(index));
    }
}

void Simulation::establishWholeResets() {
    if (!wholeArrayResets) {
        wholeResets->establish(currentTime, states);
        return;
    }
    plainWholeHeld.resize(eventPlan.resets.size());
    for (std::size_t i = 0; i < eventPlan.resets.size(); ++i) plainWholeHeld[i] = eventPlan.resetHolds(i, switching->latches) ? 1 : 0;
    if (anyArrayHasNonCrossings) {
        std::size_t totalNonCross = 0;
        if (!arrayNonCrossingMaps.empty()) {
            const auto last = eventPlan.arrays.size() - 1;
            totalNonCross = arrayNonCrossingMaps[last].base + eventPlan.arrays[last].members * arrayNonCrossingMaps[last].perMember;
        }
        arrayNonCrossingHeld.resize(totalNonCross);
        for (std::size_t aIdx = 0; aIdx < eventPlan.arrays.size(); ++aIdx) {
            const auto& made = eventPlan.arrays[aIdx];
            if (!made.hasNonCrossings) continue;
            const auto& map = arrayNonCrossingMaps[aIdx];
            for (std::size_t member = 0; member < made.members; ++member) {
                for (std::size_t r = 0; r < made.resets.size(); ++r) {
                    const auto slot = map.resetSlot[r];
                    if (slot == std::numeric_limits<std::size_t>::max()) continue;
                    arrayNonCrossingHeld[map.base + member * map.perMember + slot] = arrayResetHolds(made, member, r, switching->latches) ? 1 : 0;
                }
            }
        }
    }
    prevWholeLatches = switching->latches;
}

void Simulation::evaluateFiringResetValues(double time, const Values& values, const std::vector<std::size_t>& firingList,
                                           std::vector<double>& firingValues) const {
    firingValues.resize(firingList.size());
    std::size_t pos = 0;
    while (pos < firingList.size()) {
        const auto firstPlace = firingList[pos];
        const auto& firstAt = resetPlaces[firstPlace];
        if (!firstAt.relationship) {
            const auto node = firstAt.node;
            const auto& compiled = executionPlan.nodes[node];
            std::size_t end = pos;
            while (end < firingList.size() && !resetPlaces[firingList[end]].relationship && resetPlaces[firingList[end]].node == node) ++end;
            Values local(compiled.stateIndexes.size());
            for (std::size_t i = 0; i < local.size(); ++i) local[i] = values[compiled.stateIndexes[i]];
            std::vector<unsigned char> only(compiled.resets->resets.size(), 0);
            for (std::size_t k = pos; k < end; ++k) only[resetPlaces[firingList[k]].reset] = 1;
            std::vector<double> nodeValues;
            evaluateResetTasks(compiled.resets->values, local, runControl.parameterValues, runControl.activeSchedules, time, &only, nodeValues);
            for (std::size_t k = pos; k < end; ++k) firingValues[k] = nodeValues[resetPlaces[firingList[k]].reset];
            pos = end;
            continue;
        }
        const auto& relationship = *executionPlan.relationshipResets;
        if (firstAt.reset < relationship.resets.size()) {
            std::size_t end = pos;
            while (end < firingList.size() && resetPlaces[firingList[end]].relationship && resetPlaces[firingList[end]].reset < relationship.resets.size()) ++end;
            std::vector<unsigned char> only(relationship.resets.size(), 0);
            for (std::size_t k = pos; k < end; ++k) only[resetPlaces[firingList[k]].reset] = 1;
            std::vector<double> relValues;
            evaluateResetTasks(relationship.values, values, runControl.parameterValues, runControl.activeSchedules, time, &only, relValues);
            for (std::size_t k = pos; k < end; ++k) firingValues[k] = relValues[resetPlaces[firingList[k]].reset];
            pos = end;
            continue;
        }
        // Array member reset values: evaluated only for the firing members, resolving shared parameters once per array.
        std::vector<double> parameters;
        std::size_t lastArray = std::numeric_limits<std::size_t>::max();
        bool sharedResolved = false;
        for (; pos < firingList.size(); ++pos) {
            const auto relReset = resetPlaces[firingList[pos]].reset;
            const auto place = relationship.place(relReset);
            const auto& array = relationship.arrays[place.array];
            if (place.array != lastArray) {
                lastArray = place.array;
                sharedResolved = false;
            }
            if (array.parametersShared) {
                if (!sharedResolved) {
                    resolveArrayMemberParameters(array, 0, runControl.parameterValues, runControl.activeSchedules, time, parameters);
                    sharedResolved = true;
                }
            } else {
                resolveArrayMemberParameters(array, place.member, runControl.parameterValues, runControl.activeSchedules, time, parameters);
            }
            firingValues[pos] = evaluateArrayResetTask(array, place.member, place.reset, array.values[place.reset], values, parameters, time);
        }
    }
}

bool Simulation::applyFiringResets(double time, std::size_t round, Values& values, const std::vector<std::size_t>& firingList,
                                   const std::vector<double>& firingValues) {
    if (firingList.empty()) return false;
    struct StateAcc {
        std::size_t state = 0;
        std::size_t firstTakenPlace = 0;
        bool hasSetting = false;
        std::size_t settingPlace = 0;
        double settingValue = 0.0;
        double finalValue = 0.0;
        std::size_t kickCount = 0;
        std::vector<double> kicks;
    };
    thread_local std::vector<StateAcc> touched;
    thread_local std::vector<std::uint32_t> stateSlot;
    thread_local std::vector<std::uint32_t> stateStamp;
    thread_local std::uint32_t currentStamp = 0;
    thread_local std::vector<unsigned char> taken;
    thread_local std::vector<std::uint32_t> firingStateAcc;
    if (stateSlot.size() < values.size()) {
        stateSlot.assign(values.size(), 0);
        stateStamp.assign(values.size(), 0);
    }
    if (!++currentStamp) {
        std::fill(stateStamp.begin(), stateStamp.end(), 0);
        currentStamp = 1;
    }
    touched.clear();
    taken.assign(firingList.size(), 0);
    firingStateAcc.resize(firingList.size());
    const auto* rel = executionPlan.relationshipResets.get();
    for (std::size_t k = 0; k < firingList.size(); ++k) {
        const auto place = firingList[k];
        const double val = firingValues[k];
        if (!std::isfinite(val)) throwResetValueNotFinite(resetAt(place), time);
        const auto& at = resetPlaces[place];
        const auto& compiled = at.relationship ? rel->kindAt(at.reset) : executionPlan.nodes[at.node].resets->resets[at.reset];
        const std::size_t state = at.relationship ? rel->localStateAt(at.reset) : executionPlan.nodes[at.node].stateIndexes.at(compiled.localState);
        std::uint32_t slot = 0;
        if (stateStamp[state] != currentStamp) {
            stateStamp[state] = currentStamp;
            slot = static_cast<std::uint32_t>(touched.size());
            stateSlot[state] = slot;
            touched.push_back({state, place, false, 0, 0.0, 0.0, 0, {}});
        } else {
            slot = stateSlot[state];
        }
        auto& acc = touched[slot];
        firingStateAcc[k] = slot;
        if (compiled.adds) {
            taken[k] = 1;
            acc.kicks.push_back(val);
            ++acc.kickCount;
        } else if (acc.hasSetting) {
            reportResetConflict(time, acc.settingPlace, place);
        } else {
            acc.hasSetting = true;
            acc.settingPlace = place;
            acc.settingValue = val;
            taken[k] = 1;
        }
    }
    for (auto& acc : touched) {
        double result = acc.hasSetting ? acc.settingValue : values[acc.state];
        for (const double kick : acc.kicks) result += kick;
        if (acc.kickCount > 1) noteKicks(acc.firstTakenPlace, time, acc.kickCount, 1);
        acc.finalValue = result;
    }
    for (std::size_t k = 0; k < firingList.size(); ++k) {
        if (!taken[k]) continue;
        const auto& acc = touched[firingStateAcc[k]];
        recordResetEvent(firingList[k], time, round, values[acc.state], acc.finalValue);
    }
    for (const auto& acc : touched) values[acc.state] = acc.finalValue;
    return true;
}

bool Simulation::applyWholeArrayResets(double time, Values& values, bool atEvent) {
    bool changed = false;
    const bool here = atEvent && switching->lastFired == time;
    thread_local std::vector<std::size_t> firingList;
    thread_local std::vector<double> firingValues;
    thread_local std::vector<std::uint32_t> seenStamp;
    thread_local std::uint32_t stamp = 0;
    const auto& rel = *executionPlan.relationshipResets;
    const std::size_t plainCount = eventPlan.resets.size();
    for (std::size_t round = 0;; ++round) {
        firingList.clear();
        for (std::size_t i = 0; i < plainCount; ++i) {
            const auto& cond = eventPlan.resets[i];
            const auto& at = resetPlaces[i];
            const auto& compiled = at.relationship ? rel.resets[at.reset] : executionPlan.nodes[at.node].resets->resets[at.reset];
            if (cond.crossing) {
                if (round != 0 || !here) continue;
                const auto fn = cond.crossingFunction;
                if (std::find(switching->lastFlipped.begin(), switching->lastFlipped.end(), fn) == switching->lastFlipped.end()) continue;
                const bool rose = switching->latches[fn] != 0.0;
                const bool crossed = !crossingZero[fn] && (cond.crossing == 2 || (cond.crossing == 1) == rose);
                if (crossed && eventPlan.resetHolds(i, switching->latches)) firingList.push_back(i);
            } else {
                const unsigned char now = eventPlan.resetHolds(i, switching->latches) ? 1 : 0;
                const bool edge = compiled.crosses ? (now != plainWholeHeld[i]) : (now && !plainWholeHeld[i]);
                plainWholeHeld[i] = now;
                if (edge) firingList.push_back(i);
            }
        }
        if (round == 0 && here && wholeCrossings) {
            for (const auto fn : switching->lastFlipped) {
                if (fn < eventPlan.functions.size()) continue;
                for (const auto& made : eventPlan.arrays) {
                    if (fn < made.firstFunction || fn >= made.firstFunction + made.instances.size()) continue;
                    const auto local = fn - made.firstFunction;
                    if (!crossingZero[fn]) {
                        const bool rose = switching->latches[fn] != 0.0;
                        const auto tCount = made.resets.size();
                        for (auto pos = made.crossingTargetStart[local]; pos < made.crossingTargetStart[local + 1]; ++pos) {
                            const auto flat = made.crossingTargets[pos];
                            const auto member = flat / tCount;
                            const auto r = flat % tCount;
                            const int dir = made.resets[r].crossing;
                            if ((dir == 2 || (dir == 1) == rose) && arrayResetHolds(made, member, r, switching->latches)) {
                                firingList.push_back(made.firstReset + flat);
                            }
                        }
                    }
                    break;
                }
            }
            for (const auto fn : switching->lastFlipped) crossingZero[fn] = 0;
        }
        if (anyArrayHasNonCrossings) {
            for (std::size_t aIdx = 0; aIdx < eventPlan.arrays.size(); ++aIdx) {
                const auto& made = eventPlan.arrays[aIdx];
                if (!made.hasNonCrossings) continue;
                const auto& array = rel.arrays[made.array];
                const auto& map = arrayNonCrossingMaps[aIdx];
                const auto tCount = made.resets.size();
                if (seenStamp.size() < made.members * tCount) seenStamp.resize(made.members * tCount, 0);
                if (!++stamp) {
                    std::fill(seenStamp.begin(), seenStamp.end(), 0);
                    stamp = 1;
                }
                for (std::size_t local = 0; local < made.instances.size(); ++local) {
                    const auto fn = made.firstFunction + local;
                    if (switching->latches[fn] == prevWholeLatches[fn]) continue;
                    for (auto pos = made.guardTargetStart[local]; pos < made.guardTargetStart[local + 1]; ++pos) {
                        const auto flat = made.guardTargets[pos];
                        if (seenStamp[flat] == stamp) continue;
                        seenStamp[flat] = stamp;
                        const auto member = flat / tCount;
                        const auto r = flat % tCount;
                        const unsigned char now = arrayResetHolds(made, member, r, switching->latches) ? 1 : 0;
                        const auto hIdx = map.base + member * map.perMember + map.resetSlot[r];
                        const bool edge = array.resets[r].crosses ? (now != arrayNonCrossingHeld[hIdx]) : (now && !arrayNonCrossingHeld[hIdx]);
                        arrayNonCrossingHeld[hIdx] = now;
                        if (edge) firingList.push_back(made.firstReset + flat);
                    }
                }
            }
        }
        prevWholeLatches = switching->latches;
        if (firingList.empty()) break;
        std::sort(firingList.begin(), firingList.end());
        if (round >= 100) throwResetsCascade(resetAt(firingList.front()), time, 100);
        evaluateFiringResetValues(time, values, firingList, firingValues);
        if (applyFiringResets(time, round, values, firingList, firingValues)) changed = true;
        if (instantHook) instantHook(time, values);
        resolveConstraintsAfterJump(time, values);
        markFired();
        switching->relatch(time, values, true);
    }
    if (changed || !atEvent) resyncCrossings(time, values);
    if (switching->chattering && resetsThisGlobalStep) throwZeno(mostFiredResetThisStep(), time);
    return changed;
}

bool Simulation::applyWholeResets(double time, Values& values, bool atEvent) {
    if (wholeArrayResets) return applyWholeArrayResets(time, values, atEvent);
    auto& resets = *wholeResets;
    // The crossings that happened along the flow at this event: a crossing function flipped here, in its reset's direction, unless it had been
    // put exactly on zero (by a jump, or at the start), from which its leaving is no crossing.
    if (wholeCrossings) {
        const bool here = atEvent && switching->lastFired == time;
        for (std::size_t index = 0; index < eventPlan.resetCount(); ++index) {
            const auto crossingDirection = eventPlan.resetCrossing(index);
            if (!crossingDirection) continue;
            const auto function = eventPlan.resetCrossingFunction(index);
            const bool flipped = here && std::find(switching->lastFlipped.begin(), switching->lastFlipped.end(), function) != switching->lastFlipped.end();
            if (!flipped) continue;
            const bool rose = switching->latches[function] != 0.0;
            resets.crossed[index] = !crossingZero[function] && (crossingDirection == 2 || (crossingDirection == 1) == rose) ? 1 : 0;
            crossingZero[function] = 0;
        }
    }
    const bool changed = resets.apply(time, values, [this](double when, Values& reached) {
        // At an instant with FMUs integrated by Konjugate: their updates of this round written beside the resets', the next round's run.
        if (instantHook) instantHook(when, reached);
        resolveConstraintsAfterJump(when, reached);
        markFired();
        switching->relatch(when, reached, true);
    });
    if (resets.conflict) {
        reportResetConflict(resets.conflictTime, resets.conflictTaken, resets.conflictDropped);
        resets.conflict = false;
    }
    noteKicks(resets.kicksReset, resets.kicksTime, resets.kicksCount, resets.kickInstants);
    resets.kickInstants = 0;
    if (changed || !atEvent) resyncCrossings(time, values);
    recordResets(resets.fired);
    resets.fired.clear();
    const auto culprit = [&] { return resetAt(resets.culprit); };
    if (resets.endless) throwResetsCascade(culprit(), time, resets.roundLimit);
    if (resets.notFinite) throwResetValueNotFinite(culprit(), time);
    // The Zeno guard (docs/proposals/resetAtEvent.md, Zeno behaviour): a global step that has used up its events while resets fire in it
    // stops the run, rather than carrying on unlocated and skipping them.
    if (switching->chattering && resetsThisGlobalStep) throwZeno(mostFiredResetThisStep(), time);
    return changed;
}

std::vector<double> Simulation::nodeEventInputs(std::size_t node, const Values& values, double time) const {
    const auto& compiled = executionPlan.nodes[node];
    const auto& task = *compiled.nodeProvider;
    Values local(compiled.stateIndexes.size());
    for (std::size_t index = 0; index < local.size(); ++index) local[index] = values[compiled.stateIndexes[index]];
    return programInputs(task.bindings, local, values, resolveTaskParameterValues(task.parameters, runControl.parameterValues, runControl.activeSchedules, time), time);
}

void Simulation::evaluateFmuIndicators(double time, const Values& values, std::vector<double>& out) {
    out.resize(planFunctions + fmuIndicators, 0.0);
    for (std::size_t position = 0; position < eventNodes.size(); ++position) {
        if (!eventNodeIndicators[position]) continue;
        const auto node = eventNodes[position];
        const auto inputs = nodeEventInputs(node, values, time);
        providerRuntime->nodeEventIndicators(executionPlan.nodes[node].nodeId, inputs, time, out.data() + eventNodeFunctions[position]);
        for (std::size_t index = 0; index < eventNodeIndicators[position]; ++index) {
            if (!std::isfinite(out[eventNodeFunctions[position] + index])) {
                throw CodedError("nodeProgramNonFinite", "A computational-node provider produced a non-finite value.",
                    MessageArguments().entity("node", "node", std::to_string(executionPlan.nodes[node].nodeId), "").text("output", "event indicator"));
            }
        }
    }
}

// How far apart two times may be and still be one instant: the rounding of a time built from steps (k h), as an FMU integrated by Konjugate
// takes its time events (fmiModelExchangeNode.hpp, roundingOf). A time event a rounding past a step's start is taken at it, and one a rounding
// short of a step's end at the end, so no method is left a step shorter than it can take.
static double instantRounding(double time) { return 1e3 * std::numeric_limits<double>::epsilon() * std::max(1.0, std::abs(time)); }

bool Simulation::fmuEventIn(double from, double to, double& when) {
    bool found = false;
    double earliest = std::numeric_limits<double>::infinity();
    for (const auto node : eventNodes) {
        double next = 0.0;
        bool pending = false;
        const bool defined = providerRuntime->nodeNextEventTime(executionPlan.nodes[node].nodeId, next, pending);
        if (pending || (defined && !(next - from > instantRounding(from)))) {
            when = from;
            return true;
        }
        // A time event within a rounding of the step's end, on either side, is taken there: a host's t_n + H and an FMU's are the same
        // instant however each rounds it (a Model Exchange FMU exported by Konjugate puts its global steps' Updates there).
        if (defined && std::abs(to - next) <= instantRounding(to)) next = to;
        if (defined && next <= to && next < earliest) {
            earliest = next;
            found = true;
        }
    }
    if (found) when = earliest;
    return found;
}

void Simulation::addFmuBreakpoints(std::vector<double>& breakpoints, double from, double to) {
    bool added = false;
    for (const auto node : eventNodes) {
        double next = 0.0;
        bool pending = false;
        if (providerRuntime->nodeNextEventTime(executionPlan.nodes[node].nodeId, next, pending) && next - from > instantRounding(from) &&
            to - next > instantRounding(to)) {
            breakpoints.push_back(next);
            added = true;
        }
    }
    if (!added) return;
    std::sort(breakpoints.begin(), breakpoints.end());
    breakpoints.erase(std::unique(breakpoints.begin(), breakpoints.end()), breakpoints.end());
}

void Simulation::writeFmuEventResult(std::size_t eventNode, const NodeEventResult& result, double time, Values& values) {
    const auto& node = executionPlan.nodes[eventNodes[eventNode]];
    ++fmuEventsTaken;
    if (fmuEventList.size() < 1000) fmuEventList.emplace_back(time, node.nodeId);
    bool jumped = false;
    // Whether a parameter followed moves the node: one of its states, or a state it reads (its new value may be worked out from them).
    std::optional<bool> reached;
    const auto nodeReached = [&]() {
        if (!reached) {
            reached = std::any_of(node.stateIndexes.begin(), node.stateIndexes.end(), [&](std::size_t state) { return sensitivityTracker->moves(state); });
            for (const auto& bound : node.nodeProvider->bindings) {
                if (*reached) break;
                if (bound.source == BindingSource::localState) reached = sensitivityTracker->moves(node.stateIndexes.at(bound.valueIndex));
                else if (bound.source == BindingSource::synchronizationSnapshot) reached = sensitivityTracker->moves(bound.valueIndex);
            }
        }
        return *reached;
    };
    writeNodeEventStates(*node.nodeProvider, result, [&](std::size_t local, double value) {
        const auto state = node.stateIndexes.at(local);
        // A state jumped at the FMU's event, where a parameter followed moves the node: the jump is not differentiated (sensitivities.hpp),
        // whether the state moved before it or is set from what moves.
        const auto& outputs = node.nodeProvider->outputs;
        const bool atStages = std::any_of(outputs.begin(), outputs.end(), [&](const auto& output) { return output.stageValue && output.stateIndex == local; });
        if (sensitivityTracker && !atStages && !(values[state] == value) && nodeReached()) jumped = true;
        values[state] = value;
    });
    if (jumped) dropSensitivities("an FMU's event jumped a state, whose jump is not differentiated yet");
    if (result.nominalsChanged) {
        ++fmuNominalChanges;
        if (!absoluteToleranceByState.empty()) readFmuNominals(eventNode);
    }
}

// In the mass-matrix form each algebraic state without an absolute tolerance of its own is measured, by the method and by the solves where
// the run reads it, to at least the relative tolerance as its absolute one (as an FMU's state of nominal 1 is): the run's absolute tolerance,
// chosen for the Rate states (a charge near a microcoulomb), would ask a junction's voltage near its zero crossing for less than its
// residual's rounding, which neither BDF's Newton iteration nor the solve then settles under (stage 4 review). The state's own wins.
void Simulation::floorAlgebraicTolerances(const boost::property_tree::ptree& document, std::vector<double>& absolute) const {
    const auto own = statesWithOwnAbsoluteTolerance(document, executionPlan);
    for (const auto state : executionPlan.constraintStates) {
        if (state < absolute.size() && !(state < own.size() && own[state])) absolute[state] = std::max(absolute[state], integration.relativeTolerance);
    }
}

// How the instant system's Newton solves stop (docs/proposals/algebraicConstraints.md, Newton blocks): under Adaptive and Stiff at the
// run's tolerances, two orders under the step's; under Euler and Runge–Kutta 4 at relative 1e-10 and each state's own absolute
// tolerance; a run configuration's `constraints: { tolerance, iterationLimit }` instead, when it says them.
// Index reduction (docs/proposals/algebraicConstraints.md, Consistent initialisation, stage 7): derived conditions restrict Rate states too
// (a pendulum's speed along its rod), so a fresh start that does not meet them moves the states marked starts near (initialValueFixed:
// false) the least distance that does, saying how far (constraintStartAdjusted, the result's startAdjusted); fixed values that cannot
// meet them are refused (constraintStartInconsistent), never quietly moved.
bool Simulation::startOntoDerivedConditions(double time) {
    if (!executionPlan.indexReduction || !executionPlan.instantSystem) return false;
    const auto& settings = executionPlan.instantSystem->settings;
    const double threshold = instantThreshold(settings);
    const auto violation = [&] {
        return derivedConditionViolation(executionPlan, states, runControl.parameterValues, runControl.activeSchedules, time, settings);
    };
    if (violation() <= threshold) return false;
    const auto before = states;
    bool met = false;
    if (!executionPlan.startsNear.empty()) {
        std::vector<unsigned char> allowed(states.size(), 0);
        for (const auto state : executionPlan.startsNear) if (state < allowed.size()) allowed[state] = 1;
        try {
            projectDerived(time, states, &allowed);
            met = violation() <= threshold;
            startProjection = projectionApplied;
        } catch (const CodedError&) {
            met = false;
        }
    }
    const auto& reduction = *executionPlan.indexReduction;
    std::vector<std::string> labels;
    for (const auto& label : reduction.equationLabels) if (std::find(labels.begin(), labels.end(), label) == labels.end()) labels.push_back(label);
    std::string names;
    for (std::size_t index = 0; index < labels.size() && index < 3; ++index) {
        names += (index ? (index + 1 == std::min<std::size_t>(labels.size(), 3) ? " and " : ", ") : "") + labels[index];
    }
    if (!met) {
        states = before;
        std::vector<std::size_t> read;
        for (const auto& moves : reduction.levelMoves) read.insert(read.end(), moves.begin(), moves.end());
        std::sort(read.begin(), read.end());
        read.erase(std::unique(read.begin(), read.end()), read.end());
        throw CodedError("constraintStartInconsistent", "The start values of " + stateListText(executionPlan, read) + " do not meet " + names +
            " and what follows from it in time (its rate and, for a position, its speed), and " +
            (executionPlan.startsNear.empty() ? std::string("none of them is marked starts near, so none may be moved")
                                              : std::string("the states marked starts near cannot be moved to meet them")) +
            ". Change the start values, or mark the states that may move as starts near.",
            stateListArguments(executionPlan, read).text("equations", names).flag("startsNear", !executionPlan.startsNear.empty()));
    }
    for (std::size_t state = 0; state < states.size(); ++state) if (states[state] != before[state]) startAdjusted.emplace_back(state, states[state] - before[state]);
    return !startAdjusted.empty();
}

void Simulation::configureInstantSystem(const boost::property_tree::ptree& document, const boost::property_tree::ptree& configuration) {
    if (!executionPlan.instantSystem) return;
    auto& settings = executionPlan.instantSystem->settings;
    settings.errorControlled = hasTolerance(integration.method);
    settings.relative = integration.relativeTolerance;
    settings.absolute = absoluteTolerances(document, executionPlan, integration.absoluteTolerance);
    settings.ownAbsolute = statesWithOwnAbsoluteTolerance(document, executionPlan);
    if (massMatrixForm) floorAlgebraicTolerances(document, settings.absolute);
    if (const auto constraints = configuration.get_child_optional("constraints")) {
        if (const auto tolerance = constraints->get_optional<double>("tolerance")) {
            if (!(*tolerance > 0) || !std::isfinite(*tolerance)) throw std::runtime_error("constraints.tolerance must be a finite positive number.");
            settings.tolerance = *tolerance;
        }
        if (const auto limit = constraints->get_optional<double>("iterationLimit")) {
            if (!(*limit >= 1 && *limit <= 1e6) || *limit != std::floor(*limit)) {
                throw std::runtime_error("constraints.iterationLimit must be a whole number from 1 to 1000000.");
            }
            settings.iterationLimit = static_cast<std::size_t>(*limit);
        }
    }
}

// The form a model with algebraic states is taken in under Rodas4, Rodas5P and BDF (docs/proposals/algebraicConstraints.md, State-space form
// or mass matrix; stage 8): a run configuration's `constraints.form`, "stateSpace", "massMatrix" or "automatic" (the default). Automatically
// the mass-matrix form, M y' = F(y, t) with M zero on the algebraic states' rows, where the instant system allows it (every Newton block one
// of algebraic states alone: a ring through FMUs' outputs is solved inside each evaluation, as under every other method) and its stage
// matrix has fewer entries than the state-space form's (stagePatternEntries): where a block joins many Rate states, the reduced Jacobian
// f_x - f_z g_z^-1 g_x is dense among them while the mass-matrix form keeps the model's own sparsity; a small block (a diode clamp, a
// linkage) keeps the state-space form, its matrix the smaller. "massMatrix" takes the mass-matrix form wherever the instant system allows
// it. Explicit methods always take the state-space form.
Simulation::ConstraintForm Simulation::constraintFormAsked(const boost::property_tree::ptree& configuration) {
    if (const auto constraints = configuration.get_child_optional("constraints")) {
        if (const auto given = constraints->get_optional<std::string>("form")) {
            if (*given == "automatic") return ConstraintForm::automatic;
            if (*given == "stateSpace") return ConstraintForm::stateSpace;
            if (*given == "massMatrix") return ConstraintForm::massMatrix;
            throw std::runtime_error("constraints.form must be \"automatic\", \"stateSpace\" or \"massMatrix\".");
        }
    }
    return ConstraintForm::automatic;
}

// The stiff methods' Jacobian: each column whose every term is an equation (or a program supplying its derivatives) from the equations'
// derivatives; the rest by finite differences. Compiled once the stage terms read their conditions latched, and again when a node's own
// derivatives are found to disagree with its finite differences at the run's start (checkFmuDerivatives).
void Simulation::compileStiffJacobian() {
    if (stiffSystem && stiffSystem->exactColumns > 0) {
        // Again: every column differenced first, as the system began (its first colouring), the exact columns then chosen anew.
        stiffSystem->colourColumns = stiffSystem->allColourColumns;
        integrators::useExactColumns(*stiffSystem, std::vector<unsigned char>(stiffSystem->integratedStates.size(), 0));
        stiffSystem->exact = {};
    }
    if (stiffSystem && integration.jacobian != JacobianMethod::finiteDifference) {
        jacobianPlan = compileJacobianPlan(executionPlan, wholeModel, *stiffSystem, providerRuntime.get());
        if (std::any_of(jacobianPlan.exactColumn.begin(), jacobianPlan.exactColumn.end(), [](unsigned char exact) { return exact != 0; })) {
            integrators::useExactColumns(*stiffSystem, jacobianPlan.exactColumn);
            stiffSystem->exact = [this](double time, const Values& states, std::vector<double>& jacobian, std::vector<double>* dT) {
                // With nodes with events' outputs worked out at the stages, those outputs as of this point first (the evaluation just
                // made at it is not asked of the FMU again: it keeps its last evaluation).
                // In the mass-matrix form the algebraic rows at the time the residuals are read at (residualTime), as withResidualValues reads them.
                evaluateExactJacobian(executionPlan, wholeModel, jacobianPlan, time, massMatrixForm ? withResidualValues(states, time) : withStageValues(states, time), runControl.parameterValues,
                    runControl.activeSchedules, switching ? &switching->latches : nullptr, jacobian, dT, providerRuntime.get(),
                    massMatrixForm ? residualTime(time) : std::numeric_limits<double>::quiet_NaN());
            };
        }
        if (integration.jacobian == JacobianMethod::check) {
            stiffSystem->check = [this](double time, const std::vector<double>& states, const std::vector<double>& exact,
                                        const std::vector<double>& differences) {
                // Each entry as the error control sees it, J_ij s_j / s_i with s = absolute + relative |y|, and the largest difference
                // relative to the largest such entry: a check of the step's linear algebra, not of entries too small to matter.
                ++jacobianChecks;
                const auto& system = *stiffSystem;
                const auto scaleOf = [&](std::size_t position) {
                    const auto index = system.integratedStates[position];
                    return absoluteToleranceByState[index] + integration.relativeTolerance * std::abs(states[index]);
                };
                double largestEntry = 0;
                double largestDifference = 0;
                std::size_t row = 0, column = 0;
                for (std::size_t position = 0; position < system.integratedStates.size(); ++position) {
                    const double rowScale = scaleOf(position);
                    for (std::size_t entry = system.rowStart[position]; entry < system.rowStart[position + 1]; ++entry) {
                        const auto other = system.rows[position][entry - system.rowStart[position]];
                        const double weight = scaleOf(other) / rowScale;
                        largestEntry = std::max(largestEntry, std::abs(exact[entry]) * weight);
                        const double difference = std::abs(exact[entry] - differences[entry]) * weight;
                        if (difference > largestDifference) {
                            largestDifference = difference;
                            row = position;
                            column = other;
                        }
                    }
                }
                if (!(largestEntry > 0)) return;
                const double relative = largestDifference / largestEntry;
                if (relative > jacobianCheckLargest) {
                    jacobianCheckLargest = relative;
                    jacobianCheckTime = time;
                    jacobianCheckRow = system.integratedStates[row];
                    jacobianCheckColumn = system.integratedStates[column];
                }
            };
        }
    }
}

namespace {

// A number to `digits` significant digits, written out without an exponent, as the app writes such a message's numbers
// (engineMessages.mjs, digits): 17000000, 0.0005, 1.
std::string significantDigitsText(double value, int digits) {
    std::ostringstream text;
    if (value == 0.0 || !std::isfinite(value)) {
        text << value;
        return text.str();
    }
    const int exponent = static_cast<int>(std::floor(std::log10(std::abs(value))));
    const double scale = std::pow(10.0, exponent - digits + 1);
    text << std::fixed << std::setprecision(std::max(0, digits - 1 - exponent)) << std::round(value / scale) * scale;
    auto written = text.str();
    if (written.find('.') != std::string::npos) {
        while (written.back() == '0') written.pop_back();
        if (written.back() == '.') written.pop_back();
    }
    return written;
}

}

void Simulation::checkFmuDerivatives(const boost::property_tree::ptree& document, double time) {
    // A mismatch more than ten times what the differences, and an FMU working its own out by forward differences, may err by (the bound
    // is an estimate, from Richardson's extrapolation and the evaluations' sizes, good to a factor of a few; an FMU's wrong derivatives miss
    // by orders of magnitude more: docs/proposals/modelExchange.md, stage 4).
    constexpr double safety = 10.0;
    // With a ring, at the values `states` holds (the FMUs' initial outputs, or a checkpoint's): solving it would use the derivatives checked.
    const auto& at = executionPlan.instantSystem ? states : withStageValues(states, time);
    bool distrusted = false;
    for (const auto& node : executionPlan.nodes) {
        if (!node.nodeProvider || !node.nodeProvider->withEvents || !providerRuntime->nodeSuppliesJacobian(node.nodeId)) continue;
        const auto& provider = *node.nodeProvider;
        StateValues local(node.stateIndexes.size());
        for (std::size_t state = 0; state < local.size(); ++state) local[state] = at.at(node.stateIndexes[state]);
        const auto inputs = programInputs(provider.bindings, local, at, resolveTaskParameterValues(provider.parameters, runControl.parameterValues, runControl.activeSchedules, time), time);
        auto comparison = compareNodeDerivatives(node, inputs, time, *providerRuntime, safety);
        fmuDerivativeChecks.push_back({node.nodeId, comparison});
        if (!comparison.differs) continue;
        providerRuntime->distrustNodeJacobian(node.nodeId);
        distrusted = true;
        std::string name;
        if (const auto nodes = document.get_child_optional("nodes")) {
            for (const auto& entry : *nodes) if (entry.second.get<EntityId>("id", 0) == node.nodeId) name = entry.second.get<std::string>("name", "");
        }
        DuringRunStabilityFinding finding;
        finding.nodeId = node.nodeId;
        finding.globalTime = time;
        finding.arguments.entity("node", "node", std::to_string(node.nodeId), name);
        std::ostringstream message;
        if (comparison.failed) {
            finding.code = "modelExchangeDerivativesUnchecked";
            message << "The FMU of node " << name << " could not be compared with its finite differences at the run's start (an evaluation failed or "
                    << "was not a number), so this run works its derivatives out by finite differences instead of using its own.";
        } else {
            finding.code = "modelExchangeDerivativesDiffer";
            finding.arguments.number("mismatch", comparison.mismatch).number("ratio", comparison.ratio);
            message << "The FMU of node " << name << " gives derivatives that differ from its finite differences by a relative "
                    << significantDigitsText(comparison.mismatch, 2) << " at the run's start, " << significantDigitsText(comparison.ratio, 2)
                    << " times what the differences can err by, so this run works its derivatives out by finite differences instead of using its own.";
        }
        finding.message = message.str();
        stabilityFindings.push_back(std::move(finding));
    }
    if (distrusted) compileStiffJacobian();
}

void Simulation::assessStabilityWithFmus(const boost::property_tree::ptree& document, double time) {
    // Advice only: it never fails a run. An FMU without directional derivatives is differentiated by evaluating it at points beside the
    // run's, which the Stiff methods and BDF do anyway; under the others the run would never ask it there (an FMU may fail, or give what is
    // not a number, at such a point, and an FMU that has failed cannot go on), so then nothing is assessed.
    const bool differencedAnyway = isRosenbrock(integration.method) || integration.method == IntegrationMethod::bdf;
    for (const auto& node : executionPlan.nodes) {
        if (node.nodeProvider && node.nodeProvider->withEvents && !differencedAnyway && !providerRuntime->nodeSuppliesJacobian(node.nodeId)) return;
    }
    std::optional<WholeModelStabilityAssessment> assessment;
    try {
        assessment = assessWholeModelStability(executionPlan, withStageValues(states, time), globalTimeStep, integration.stepsPerGlobalStep, 400,
            integration.method, providerRuntime.get(), &runControl.parameterValues, time);
    } catch (const std::exception&) {
        return;
    }
    if (!assessment) return;
    std::string symbol;
    if (const auto nodes = document.get_child_optional("nodes")) {
        for (const auto& node : *nodes) {
            if (const auto states = node.second.get_child_optional("states")) {
                for (const auto& state : *states) {
                    if (state.second.get<EntityId>("id", 0) == assessment->dominantStateId) symbol = state.second.get<std::string>("symbol", "");
                }
            }
        }
    }
    describeWholeModelStability(*assessment, symbol, integration, [&](const std::string& code, const std::string& message) -> MessageArguments& {
        DuringRunStabilityFinding finding;
        finding.nodeId = assessment->dominantNodeId;
        finding.code = code;
        finding.message = message;
        finding.globalTime = time;
        stabilityFindings.push_back(std::move(finding));
        return stabilityFindings.back().arguments;
    });
}

bool Simulation::readFmuNominals(std::size_t eventNode) {
    const auto& node = executionPlan.nodes[eventNodes[eventNode]];
    std::vector<double> nominals;
    if (!providerRuntime->nodeStateNominals(node.nodeId, nominals)) return false;
    const auto& outputs = node.nodeProvider->outputs;
    for (std::size_t output = 0; output < outputs.size() && output < nominals.size(); ++output) {
        if (outputs[output].stageValue || outputs[output].setsValue || outputs[output].residual) continue;
        const auto state = node.stateIndexes.at(outputs[output].stateIndex);
        if (state < ownAbsoluteTolerance.size() && ownAbsoluteTolerance[state]) continue;
        const double tolerance = integration.relativeTolerance * nominals[output];
        absoluteToleranceByState[state] = tolerance;
        if (liveAbsoluteTolerance) (*liveAbsoluteTolerance)[state] = tolerance;
    }
    return true;
}

bool Simulation::applyInstant(double time, Values& values, bool atEvent, bool withResets) {
    const bool resets = withResets && hasAnyWholeResets();
    if (eventNodes.empty()) return resets ? applyWholeResets(time, values, atEvent) : false;
    if (atEvent && switching) switching->landed(time, values);
    // Each FMU's event in the next round: an event for one whose indicator changed side, else one for an input that jumped (under the
    // whole-model methods, where an input reading a Rate state is continuous across an instant) or one of its own that is due.
    // konjugate::sdk::v1::EventUpdateKind: 0 due, 1 jumped, 2 event.
    const int jumped = integration.method == IntegrationMethod::nodeByNode ? 0 : 1;
    const int event = 2;
    std::vector<int> kinds(eventNodes.size(), jumped);
    const auto nodeOfFunction = [&](std::size_t function) {
        std::size_t position = 0;
        while (position + 1 < eventNodes.size() && eventNodeFunctions[position + 1] <= function) ++position;
        return position;
    };
    // The FMUs that took an event in the round just settled: their own indicators changing side through their own jump (a ball put back
    // above the floor) is the end of their update, which their loop already ran to its fixed point, not a new event.
    std::vector<char> justTook(eventNodes.size(), 0);
    std::vector<char> tookHere(eventNodes.size(), 0);
    std::vector<char> movedHere(eventNodes.size(), 0);
    // The FMU indicators the conditions' reading at `time` changed, since the `from`th change it recorded.
    const auto markFlips = [&](std::size_t from) {
        if (!switching) return;
        for (std::size_t at = from; at < switching->fired.size(); ++at) {
            const auto& [when, function] = switching->fired[at];
            if (when != time || function < planFunctions) continue;
            const auto position = nodeOfFunction(function);
            if (!justTook[position]) kinds[position] = event;
        }
    };
    if (atEvent && switching && switching->lastFired == time) {
        for (const auto function : switching->lastFlipped) if (function >= planFunctions) kinds[nodeOfFunction(function)] = event;
    }
    if (!fmuChatterFlips.empty()) {
        for (const auto function : fmuChatterFlips) kinds[nodeOfFunction(function)] = event;
        fmuChatterFlips.clear();
        fmuChatterTaken = true;
    }
    if (!atEvent) markFlips(0);
    // The values the FMUs read: the stages' outputs worked out from the states as they are.
    Values staged;
    const auto stagedOf = [&](const Values& at) -> const Values& {
        if (!hasInstantValues(executionPlan)) return at;
        staged = at;
        applyInstantSystem(executionPlan, staged, runControl.parameterValues, runControl.activeSchedules, time, providerRuntime.get(), InstantSolve::jump, instantLatches());
        return staged;
    };
    // An FMU whose indicator flipped at the event, which the step retaken to land there leaves a rounding on the side it left (a ball a hair
    // above the floor it is to bounce on, which the FMU's own update would not bounce): its states as the event was located, on the step's
    // interpolant, where the indicator has changed side, as an integrator with root finding (CVODE) hands them to it.
    if (atEvent && switching && locatedTime == time && locatedPoint.size() == values.size()) {
        std::vector<double> indicators(planFunctions + fmuIndicators, 0.0);
        bool read = false;
        for (std::size_t position = 0; position < eventNodes.size(); ++position) {
            if (kinds[position] != event || !eventNodeIndicators[position]) continue;
            if (!read) {
                evaluateFmuIndicators(time, stagedOf(values), indicators);
                read = true;
            }
            bool short_ = false;
            for (std::size_t index = eventNodeFunctions[position]; index < eventNodeFunctions[position] + eventNodeIndicators[position]; ++index) {
                const bool flipped = std::find(switching->lastFlipped.begin(), switching->lastFlipped.end(), index) != switching->lastFlipped.end();
                if (flipped && switching->disagrees(index, indicators[index])) short_ = true;
            }
            if (!short_) continue;
            const auto& node = executionPlan.nodes[eventNodes[position]];
            for (const auto& output : node.nodeProvider->outputs) {
                if (output.stageValue || output.setsValue || output.residual) continue;
                const auto state = node.stateIndexes.at(output.stateIndex);
                values[state] = locatedPoint[state];
            }
        }
    }
    std::vector<std::pair<std::size_t, NodeEventResult>> pending;
    const auto run = [&](const Values& at) {
        pending.clear();
        const auto& read = stagedOf(at);
        for (std::size_t position = 0; position < eventNodes.size(); ++position) {
            const auto node = eventNodes[position];
            auto result = providerRuntime->nodeEventUpdate(executionPlan.nodes[node].nodeId, nodeEventInputs(node, read, time), time, kinds[position]);
            kinds[position] = jumped;
            if (result.took) pending.emplace_back(position, std::move(result));
        }
    };
    bool changed = false;
    bool resetsFiredHere = false;
    // Where the conditions' changes settle made start (an algebraic state's condition read again with the FMUs' new states), for reread.
    std::size_t settledFlips = std::numeric_limits<std::size_t>::max();
    const auto settle = [&](Values& at) {
        if (pending.empty()) return false;
        for (const auto& [position, result] : pending) {
            writeFmuEventResult(position, result, time, at);
            justTook[position] = 1;
            tookHere[position] = 1;
            if (result.statesChanged) changed = true, movedHere[position] = 1;
        }
        pending.clear();
        if (executionPlan.instantSystem && executionPlan.instantSystem->implicit) {
            if (switching) settledFlips = switching->fired.size();
            resolveConstraintsAfterJump(time, at);
        } else if (hasInstantValues(executionPlan)) {
            acceptStageValues(at, time, InstantSolve::jump);
        }
        return true;
    };
    const auto reread = [&](Values& at) {
        if (!switching) return;
        const auto mark = std::min(switching->fired.size(), settledFlips);
        settledFlips = std::numeric_limits<std::size_t>::max();
        markFired();
        switching->relatch(time, at, true);
        markFlips(mark);
        std::fill(justTook.begin(), justTook.end(), 0);
    };
    // At an event a step landed on: the algebraic states found there first, for the resets that read them (the FMUs read stagedOf's).
    if (atEvent) findAlgebraicStatesAtEvent(time, values);
    run(values);
    for (std::size_t pass = 0;; ++pass) {
        if (pass == 100) {
            std::ostringstream message;
            message << std::setprecision(17) << "The FMUs integrated by Konjugate kept taking events at t = " << time
                    << " s for 100 rounds, each changing what the next reads, so the run stops.";
            throw CodedError("modelExchangeEventsEndless", message.str(), MessageArguments().number("time", time).number("rounds", 100));
        }
        bool fired = false;
        if (resets) {
            // Each round of resets is followed by the FMU updates read from the same values, written beside them; the conditions read again; and
            // the next round's FMU updates, from the values that round left.
            instantHook = [&](double, Values& reached) {
                settle(reached);
                reread(reached);
                run(reached);
            };
            try {
                fired = applyWholeResets(time, values, atEvent && pass == 0);
            } catch (...) {
                instantHook = {};
                throw;
            }
            instantHook = {};
        }
        if (fired) changed = true, resetsFiredHere = true;
        if (pending.empty()) break;
        settle(values);
        reread(values);
        run(values);
        if (!resets && pending.empty()) break;
    }
    // A ring's values and Jacobian kept after a jump by resets, as after one an FMU took: solved from the states the resets left.
    if (resetsFiredHere && executionPlan.instantSystem) acceptStageValues(values, time, InstantSolve::jump);
    if (changed && !resets) resyncCrossings(time, values);
    // The indicators of every FMU that took an event here latched as they read now and armed: the next sign change from these is its next
    // event (a ball put back above the floor is not an event of its own when it rises). But one still at zero, to rounding, of an FMU whose
    // update did not move its states (a condition only crossing) keeps the latch its event gave it and waits to move away, as every
    // condition does: read a rounding on the side it left, where its event was put at a step's start, it would be taken again and again.
    if (switching && std::find(tookHere.begin(), tookHere.end(), 1) != tookHere.end()) {
        std::vector<double> indicators(planFunctions + fmuIndicators, 0.0);
        evaluateFmuIndicators(time, stagedOf(values), indicators);
        for (std::size_t position = 0; position < eventNodes.size(); ++position) {
            if (!tookHere[position]) continue;
            for (std::size_t index = eventNodeFunctions[position]; index < eventNodeFunctions[position] + eventNodeIndicators[position]; ++index) {
                if (!movedHere[position] && std::abs(indicators[index]) <= 1e-10 * switching->scales[index]) continue;
                switching->latches[index] = integrators::switchingHolds(switching->comparisons[index], indicators[index]) ? 1.0 : 0.0;
                switching->armed[index] = 1;
            }
        }
    }
    return changed;
}

void Simulation::applyEulerFmuInstant(double time, Values& values, bool resetsFired) {
    Values staged = values;
    if (hasInstantValues(executionPlan)) {
        applyInstantSystem(executionPlan, staged, runControl.parameterValues, runControl.activeSchedules, time, providerRuntime.get(), InstantSolve::jump, instantLatches());
    }
    bool any = false;
    for (std::size_t position = 0; position < eventNodes.size(); ++position) {
        const auto node = eventNodes[position];
        const auto result = providerRuntime->nodeEventUpdate(executionPlan.nodes[node].nodeId, nodeEventInputs(node, staged, time), time,
            0);
        if (!result.took) continue;
        writeFmuEventResult(position, result, time, values);
        any = true;
    }
    // After a jump, by an FMU's event or by resets just before (a ring's values then solved from the states they left).
    if ((any || (resetsFired && executionPlan.instantSystem)) && hasInstantValues(executionPlan)) acceptStageValues(values, time, InstantSolve::jump);
}

void Simulation::applyRestoreEvent(double time) {
    if (eventNodes.empty()) return;
    Values staged = states;
    // Algebraic states with conditions are found on the branches the conditions take at the restored point (resolveConstraintsAfterJump),
    // before the FMUs read them and again after their event.
    const bool relatching = switching && executionPlan.instantSystem && executionPlan.instantSystem->implicit && executionPlan.instantSystem->latchedResidualNodes;
    if (relatching) {
        resolveConstraintsAfterJump(time, staged, false);
    } else if (hasInstantValues(executionPlan)) {
        applyInstantSystem(executionPlan, staged, runControl.parameterValues, runControl.activeSchedules, time, providerRuntime.get(), InstantSolve::jump, instantLatches());
    }
    for (std::size_t position = 0; position < eventNodes.size(); ++position) {
        const auto node = eventNodes[position];
        const auto result = providerRuntime->nodeEventUpdate(executionPlan.nodes[node].nodeId, nodeEventInputs(node, staged, time), time,
            2);
        if (result.took) writeFmuEventResult(position, result, time, states);
    }
    if (relatching) resolveConstraintsAfterJump(time, states, false);
    else if (hasInstantValues(executionPlan)) acceptStageValues(states, time, InstantSolve::jump);
}

void Simulation::takeFmuChangesSinceCheckpoint(double time) {
    if (eventNodes.empty() || !providerRuntime) return;
    bool took = false;
    for (std::size_t position = 0; position < eventNodes.size(); ++position) {
        const auto node = eventNodes[position];
        const auto result = providerRuntime->nodeEventUpdate(executionPlan.nodes[node].nodeId, nodeEventInputs(node, states, time), time, 0);
        if (!result.took) continue;
        writeFmuEventResult(position, result, time, states);
        took = true;
    }
    if (!took) return;
    if (executionPlan.instantSystem && executionPlan.instantSystem->implicit) resolveConstraintsAfterJump(time, states, false);
    else if (hasInstantValues(executionPlan)) acceptStageValues(states, time, InstantSolve::jump);
    stepExecutor->restore(states);
}

void Simulation::applyEulerBoundaryResets(double time, Values& values) {
    std::size_t offset = 0;
    for (std::size_t node = 0; node < executionPlan.nodes.size(); ++node) {
        const auto& compiled = executionPlan.nodes[node];
        if (!compiled.resets) continue;
        Values local(compiled.stateIndexes.size());
        for (std::size_t index = 0; index < local.size(); ++index) local[index] = values[compiled.stateIndexes[index]];
        if (!eulerResetsEstablished) {
            readNodeResetConditions(*compiled.resets, local, runControl.parameterValues, runControl.activeSchedules, time, eulerResetHeld[node]);
        } else {
            std::vector<ResetFiringRecord> firings;
            applyNodeResets(*compiled.resets, local, runControl.parameterValues, runControl.activeSchedules, time, eulerResetHeld[node], firings);
            for (std::size_t index = 0; index < local.size(); ++index) values[compiled.stateIndexes[index]] = local[index];
            for (const auto& firing : firings) recordEulerFiring(offset, firing);
        }
        offset += compiled.resets->resets.size();
    }
    eulerResetsEstablished = true;
}

void Simulation::applyEulerArrayGlobalResets(double time, Values& values, bool flow, const Values* beforeResets) {
    const auto& relationship = *executionPlan.relationshipResets;
    const auto plainRelCount = relationship.resets.size();
    std::size_t plainNodeResetCount = 0;
    for (const auto& compiled : executionPlan.nodes) if (compiled.resets) plainNodeResetCount += compiled.resets->resets.size();
    const std::size_t firstArrayPlace = plainNodeResetCount + plainRelCount;

    const auto evalUniqueConds = [&](double when, const Values& at, std::vector<std::vector<unsigned char>>& out) {
        out.resize(relationship.arrays.size());
        std::vector<double> params;
        for (std::size_t aIdx = 0; aIdx < relationship.arrays.size(); ++aIdx) {
            const auto& array = relationship.arrays[aIdx];
            out[aIdx].resize(array.uniqueConditions.size());
            if (array.parametersShared && !array.uniqueConditions.empty()) {
                resolveArrayMemberParameters(array, 0, runControl.parameterValues, runControl.activeSchedules, when, params);
            }
            for (std::size_t u = 0; u < array.uniqueConditions.size(); ++u) {
                const auto& entry = array.uniqueConditions[u];
                if (!array.parametersShared) resolveArrayMemberParameters(array, entry.sampleMember, runControl.parameterValues, runControl.activeSchedules, when, params);
                out[aIdx][u] = evaluateArrayResetTask(array, entry.sampleMember, entry.reset, array.conditions[entry.reset], at, params, when) != 0.0 ? 1 : 0;
            }
        }
    };
    const auto evalUniqueSides = [&](double when, const Values& at, std::vector<std::vector<unsigned char>>& out) {
        out.resize(relationship.arrays.size());
        if (!relationship.hasCrossings) return;
        std::vector<double> params;
        for (std::size_t aIdx = 0; aIdx < relationship.arrays.size(); ++aIdx) {
            const auto& array = relationship.arrays[aIdx];
            out[aIdx].resize(array.uniqueCrossings.size());
            if (array.parametersShared && !array.uniqueCrossings.empty()) {
                resolveArrayMemberParameters(array, 0, runControl.parameterValues, runControl.activeSchedules, when, params);
            }
            for (std::size_t u = 0; u < array.uniqueCrossings.size(); ++u) {
                const auto& entry = array.uniqueCrossings[u];
                if (!array.parametersShared) resolveArrayMemberParameters(array, entry.sampleMember, runControl.parameterValues, runControl.activeSchedules, when, params);
                out[aIdx][u] = crossingSide(evaluateArrayResetTask(array, entry.sampleMember, entry.reset, array.crossings[entry.reset], at, params, when));
            }
        }
    };
    const auto evalPlainSides = [&](double when, const Values& at, std::vector<unsigned char>& sides) {
        sides.assign(plainRelCount, 2);
        if (!relationship.hasCrossings || !plainRelCount) return;
        std::vector<unsigned char> only(plainRelCount, 0);
        bool any = false;
        for (std::size_t i = 0; i < plainRelCount; ++i) if (relationship.resets[i].crossing) { only[i] = 1; any = true; }
        if (!any) return;
        std::vector<double> vals;
        evaluateResetTasks(relationship.crossings, at, runControl.parameterValues, runControl.activeSchedules, when, &only, vals);
        for (std::size_t i = 0; i < plainRelCount; ++i) if (only[i]) sides[i] = crossingSide(vals[i]);
    };
    const auto localOf = [&](const NodeExecutionPlan& compiled, const Values& at) {
        Values local(compiled.stateIndexes.size());
        for (std::size_t index = 0; index < local.size(); ++index) local[index] = at[compiled.stateIndexes[index]];
        return local;
    };

    std::vector<std::vector<unsigned char>> nowUniqueConds;
    evalUniqueConds(time, values, nowUniqueConds);

    if (!eulerResetsEstablished) {
        eulerRelationshipHeld.resize(relationship.size(), 0);
        for (std::size_t node = 0; node < executionPlan.nodes.size(); ++node) {
            const auto& compiled = executionPlan.nodes[node];
            if (!compiled.resets) continue;
            readNodeResetConditions(*compiled.resets, localOf(compiled, values), runControl.parameterValues, runControl.activeSchedules, time, eulerResetHeld[node]);
        }
        if (plainRelCount) {
            std::vector<unsigned char> plainHeld;
            std::vector<double> vals;
            evaluateResetTasks(relationship.conditions, values, runControl.parameterValues, runControl.activeSchedules, time, nullptr, vals);
            for (std::size_t i = 0; i < plainRelCount; ++i) eulerRelationshipHeld[i] = vals[i] != 0.0 ? 1 : 0;
        }
        std::size_t relOffset = plainRelCount;
        std::vector<double> params;
        for (std::size_t aIdx = 0; aIdx < relationship.arrays.size(); ++aIdx) {
            const auto& array = relationship.arrays[aIdx];
            const auto count = array.resets.size();
            for (std::size_t member = 0; member < array.members(); ++member, relOffset += count) {
                bool resolved = false;
                for (std::size_t r = 0; r < count; ++r) {
                    const auto u = array.memberCondition[member * count + r];
                    if (u != std::numeric_limits<std::uint32_t>::max()) {
                        eulerRelationshipHeld[relOffset + r] = nowUniqueConds[aIdx][u];
                    } else {
                        if (!resolved) { resolveArrayMemberParameters(array, member, runControl.parameterValues, runControl.activeSchedules, time, params); resolved = true; }
                        eulerRelationshipHeld[relOffset + r] = evaluateArrayResetTask(array, member, r, array.conditions[r], values, params, time) != 0.0 ? 1 : 0;
                    }
                }
            }
        }
        eulerUniqueConds = std::move(nowUniqueConds);
        eulerUniqueCondEstablished = true;
        eulerResetsEstablished = true;
        if (relationship.hasCrossings) {
            evalPlainSides(time, values, eulerRelationshipSides);
            evalUniqueSides(time, values, eulerUniqueSides);
            // Also track any two-ended plain/array perMemberCrossings in eulerRelationshipSides after plainRelCount if needed.
            std::size_t extraCrossings = 0;
            for (const auto& array : relationship.arrays) extraCrossings += array.perMemberCrossings.size();
            if (extraCrossings) {
                eulerRelationshipSides.resize(plainRelCount + extraCrossings, 2);
                std::size_t slot = plainRelCount;
                for (const auto& array : relationship.arrays) {
                    for (const auto flat : array.perMemberCrossings) {
                        const auto member = flat / array.resets.size();
                        const auto r = flat % array.resets.size();
                        resolveArrayMemberParameters(array, member, runControl.parameterValues, runControl.activeSchedules, time, params);
                        eulerRelationshipSides[slot++] = crossingSide(evaluateArrayResetTask(array, member, r, array.crossings[r], values, params, time));
                    }
                }
            }
        }
        return;
    }

    std::vector<std::vector<unsigned char>> nowUniqueSides;
    std::vector<unsigned char> nowPlainSides;
    std::vector<unsigned char> nowExtraSides;
    if (flow && relationship.hasCrossings) {
        const Values& sideAt = beforeResets ? *beforeResets : values;
        evalPlainSides(time, sideAt, nowPlainSides);
        evalUniqueSides(time, sideAt, nowUniqueSides);
        std::vector<double> params;
        for (const auto& array : relationship.arrays) {
            for (const auto flat : array.perMemberCrossings) {
                const auto member = flat / array.resets.size();
                const auto r = flat % array.resets.size();
                resolveArrayMemberParameters(array, member, runControl.parameterValues, runControl.activeSchedules, time, params);
                nowExtraSides.push_back(crossingSide(evaluateArrayResetTask(array, member, r, array.crossings[r], sideAt, params, time)));
            }
        }
    }

    thread_local std::vector<std::size_t> firingList;
    thread_local std::vector<double> firingValues;
    std::vector<double> params;
    for (std::size_t round = 0;; ++round) {
        firingList.clear();
        // 1. Plain node resets
        std::size_t nodeOffset = 0;
        for (std::size_t node = 0; node < executionPlan.nodes.size(); ++node) {
            const auto& compiled = executionPlan.nodes[node];
            if (!compiled.resets) continue;
            std::vector<unsigned char> part;
            readNodeResetConditions(*compiled.resets, localOf(compiled, values), runControl.parameterValues, runControl.activeSchedules, time, part);
            auto& held = eulerResetHeld[node];
            held.resize(part.size(), 0);
            for (std::size_t r = 0; r < part.size(); ++r) {
                const auto& reset = compiled.resets->resets[r];
                const bool edge = reset.crossing ? false : reset.crosses ? (part[r] != held[r]) : (part[r] && !held[r]);
                held[r] = part[r];
                if (edge) firingList.push_back(nodeOffset + r);
            }
            nodeOffset += part.size();
        }
        // 2. Plain relationship resets
        if (plainRelCount) {
            std::vector<double> vals;
            evaluateResetTasks(relationship.conditions, values, runControl.parameterValues, runControl.activeSchedules, time, nullptr, vals);
            eulerRelationshipHeld.resize(relationship.size(), 0);
            for (std::size_t i = 0; i < plainRelCount; ++i) {
                const unsigned char now = vals[i] != 0.0 ? 1 : 0;
                const auto& reset = relationship.resets[i];
                bool edge = false;
                if (reset.crossing) {
                    edge = round == 0 && flow && i < nowPlainSides.size() && i < eulerRelationshipSides.size()
                        && crossingFires(reset.crossing, eulerRelationshipSides[i], nowPlainSides[i]) && now;
                } else {
                    edge = reset.crosses ? (now != eulerRelationshipHeld[i]) : (now && !eulerRelationshipHeld[i]);
                }
                eulerRelationshipHeld[i] = now;
                if (edge) firingList.push_back(plainNodeResetCount + i);
            }
        }
        // 3. Array resets
        std::size_t arrayRelOffset = firstArrayPlace;
        std::size_t extraSlot = plainRelCount;
        for (std::size_t aIdx = 0; aIdx < relationship.arrays.size(); ++aIdx) {
            const auto& array = relationship.arrays[aIdx];
            const auto count = array.resets.size();
            const auto total = array.members() * count;
            const auto evalCondMember = [&](std::size_t flat) -> unsigned char {
                const auto u = array.memberCondition[flat];
                if (u != std::numeric_limits<std::uint32_t>::max()) return nowUniqueConds[aIdx][u];
                const auto member = flat / count;
                const auto r = flat % count;
                resolveArrayMemberParameters(array, member, runControl.parameterValues, runControl.activeSchedules, time, params);
                return evaluateArrayResetTask(array, member, r, array.conditions[r], values, params, time) != 0.0 ? 1 : 0;
            };
            // Crossings in round 0
            if (round == 0 && flow && relationship.hasCrossings) {
                for (std::size_t u = 0; u < array.uniqueCrossings.size(); ++u) {
                    const auto prevSide = eulerUniqueSides[aIdx][u];
                    const auto nowSide = nowUniqueSides[aIdx][u];
                    if (prevSide == nowSide) continue;
                    if (!crossingFires(1, prevSide, nowSide) && !crossingFires(-1, prevSide, nowSide) && !crossingFires(2, prevSide, nowSide)) continue;
                    for (auto pos = array.crossingTargetStart[u]; pos < array.crossingTargetStart[u + 1]; ++pos) {
                        const auto flat = array.crossingTargets[pos];
                        const auto r = flat % count;
                        if (crossingFires(array.resets[r].crossing, prevSide, nowSide) && evalCondMember(flat)) {
                            firingList.push_back(arrayRelOffset + flat);
                        }
                    }
                }
                for (const auto flat : array.perMemberCrossings) {
                    const auto r = flat % count;
                    const auto prevSide = eulerRelationshipSides[extraSlot];
                    const auto nowSide = nowExtraSides[extraSlot - plainRelCount];
                    ++extraSlot;
                    if (crossingFires(array.resets[r].crossing, prevSide, nowSide) && evalCondMember(flat)) {
                        firingList.push_back(arrayRelOffset + flat);
                    }
                }
            }
            // Condition changes (keep eulerRelationshipHeld up to date and fire non-crossings)
            if (!eulerUniqueCondEstablished) {
                for (std::size_t u = 0; u < array.uniqueConditions.size(); ++u) {
                    const unsigned char now = nowUniqueConds[aIdx][u];
                    for (auto pos = array.conditionTargetStart[u]; pos < array.conditionTargetStart[u + 1]; ++pos) {
                        const auto flat = array.conditionTargets[pos];
                        const auto r = flat % count;
                        const auto heldIdx = (arrayRelOffset - plainNodeResetCount) + flat;
                        const bool edge = !array.resets[r].crossing && (array.resets[r].crosses ? (now != eulerRelationshipHeld[heldIdx]) : (now && !eulerRelationshipHeld[heldIdx]));
                        eulerRelationshipHeld[heldIdx] = now;
                        if (edge) firingList.push_back(arrayRelOffset + flat);
                    }
                }
            } else {
                for (std::size_t u = 0; u < array.uniqueConditions.size(); ++u) {
                    const unsigned char now = nowUniqueConds[aIdx][u];
                    if (now == eulerUniqueConds[aIdx][u]) continue;
                    for (auto pos = array.conditionTargetStart[u]; pos < array.conditionTargetStart[u + 1]; ++pos) {
                        const auto flat = array.conditionTargets[pos];
                        const auto r = flat % count;
                        const auto heldIdx = (arrayRelOffset - plainNodeResetCount) + flat;
                        const bool edge = !array.resets[r].crossing && (array.resets[r].crosses ? (now != eulerRelationshipHeld[heldIdx]) : (now && !eulerRelationshipHeld[heldIdx]));
                        eulerRelationshipHeld[heldIdx] = now;
                        if (edge) firingList.push_back(arrayRelOffset + flat);
                    }
                }
            }
            for (const auto flat : array.perMemberNonCrossings) {
                const auto r = flat % count;
                const auto heldIdx = (arrayRelOffset - plainNodeResetCount) + flat;
                const unsigned char now = evalCondMember(flat);
                const bool edge = array.resets[r].crosses ? (now != eulerRelationshipHeld[heldIdx]) : (now && !eulerRelationshipHeld[heldIdx]);
                eulerRelationshipHeld[heldIdx] = now;
                if (edge) firingList.push_back(arrayRelOffset + flat);
            }
            arrayRelOffset += total;
        }
        eulerUniqueConds = nowUniqueConds;
        eulerUniqueCondEstablished = true;
        if (firingList.empty()) break;
        std::sort(firingList.begin(), firingList.end());
        if (round >= 100) throwResetsCascade(resetAt(firingList.front()), time, 100);
        evaluateFiringResetValues(time, values, firingList, firingValues);
        applyFiringResets(time, round, values, firingList, firingValues);
        evalUniqueConds(time, values, nowUniqueConds);
    }
    if (relationship.hasCrossings) {
        evalPlainSides(time, values, eulerRelationshipSides);
        evalUniqueSides(time, values, eulerUniqueSides);
        std::size_t extraCrossings = 0;
        for (const auto& array : relationship.arrays) extraCrossings += array.perMemberCrossings.size();
        if (extraCrossings) {
            eulerRelationshipSides.resize(plainRelCount + extraCrossings, 2);
            std::size_t slot = plainRelCount;
            for (const auto& array : relationship.arrays) {
                for (const auto flat : array.perMemberCrossings) {
                    const auto member = flat / array.resets.size();
                    const auto r = flat % array.resets.size();
                    resolveArrayMemberParameters(array, member, runControl.parameterValues, runControl.activeSchedules, time, params);
                    eulerRelationshipSides[slot++] = crossingSide(evaluateArrayResetTask(array, member, r, array.crossings[r], values, params, time));
                }
            }
        }
    }
}

void Simulation::applyEulerGlobalResets(double time, Values& values, bool flow, const Values* beforeResets) {
    const auto& relationship = *executionPlan.relationshipResets;
    if (!relationship.arrays.empty()) {
        applyEulerArrayGlobalResets(time, values, flow, beforeResets);
        return;
    }
    // A relationship's crossings across the global step, along the flow (at its end): each one's side at its start, after that instant's
    // jumps, against its side now, before this instant's resets, a node's own at its last substep's end among them.
    std::vector<unsigned char> sidesNow;
    if (relationship.hasCrossings) readResetCrossingSides(relationship, beforeResets ? *beforeResets : values, runControl.parameterValues, runControl.activeSchedules, time, sidesNow);
    std::vector<std::size_t> states;
    std::vector<unsigned char> crosses;
    std::vector<unsigned char> adds;
    std::vector<unsigned char> crossing;
    for (std::size_t place = 0; place < resetPlaces.size(); ++place) {
        const auto& at = resetPlaces[place];
        // The flags of the reset, or its array's template's, without making the entry (docs/relationshipArrays.md).
        const auto& reset = at.relationship ? relationship.kindAt(at.reset) : executionPlan.nodes[at.node].resets->resets[at.reset];
        states.push_back(at.relationship ? relationship.localStateAt(at.reset) : executionPlan.nodes[at.node].stateIndexes.at(reset.localState));
        crosses.push_back(reset.crosses ? 1 : 0);
        adds.push_back(reset.adds ? 1 : 0);
        crossing.push_back(reset.crossing ? 1 : 0);
    }
    // Node by node in plan order, each node's from its own states, then the relationships' from the whole vector: as the run's list has them.
    const auto localOf = [&](const NodeExecutionPlan& compiled, const Values& at) {
        Values local(compiled.stateIndexes.size());
        for (std::size_t index = 0; index < local.size(); ++index) local[index] = at[compiled.stateIndexes[index]];
        return local;
    };
    const auto heldOf = [&](double when, const Values& at, std::vector<unsigned char>& out) {
        out.assign(resetPlaces.size(), 0);
        std::size_t offset = 0;
        std::vector<unsigned char> part;
        for (const auto& compiled : executionPlan.nodes) {
            if (!compiled.resets) continue;
            readNodeResetConditions(*compiled.resets, localOf(compiled, at), runControl.parameterValues, runControl.activeSchedules, when, part);
            std::copy(part.begin(), part.end(), out.begin() + static_cast<std::ptrdiff_t>(offset));
            offset += part.size();
        }
        readNodeResetConditions(relationship, at, runControl.parameterValues, runControl.activeSchedules, when, part);
        std::copy(part.begin(), part.end(), out.begin() + static_cast<std::ptrdiff_t>(offset));
    };
    const auto valuesOf = [&](double when, const Values& at, const std::vector<unsigned char>& firing, std::vector<double>& out) {
        out.assign(resetPlaces.size(), 0.0);
        std::size_t offset = 0;
        std::vector<double> part;
        const auto evaluate = [&](const NodeResets& resets, const Values& read) {
            const auto count = resets.size();
            std::vector<unsigned char> only(firing.begin() + static_cast<std::ptrdiff_t>(offset), firing.begin() + static_cast<std::ptrdiff_t>(offset + count));
            if (std::any_of(only.begin(), only.end(), [](unsigned char value) { return value != 0; })) {
                evaluateAllResetTasks(resets, ResetTaskKind::value, read, runControl.parameterValues, runControl.activeSchedules, when, &only, part);
                for (std::size_t index = 0; index < count; ++index) if (only[index]) out[offset + index] = part[index];
            }
            offset += count;
        };
        for (const auto& compiled : executionPlan.nodes) if (compiled.resets) evaluate(*compiled.resets, localOf(compiled, at));
        evaluate(relationship, at);
    };
    integrators::Resets<decltype(heldOf), decltype(valuesOf)> resets(heldOf, valuesOf, std::move(states), std::move(crosses), std::move(adds), std::move(crossing));
    const auto split = [&] {
        for (std::size_t place = 0; place < resetPlaces.size(); ++place) {
            const auto& at = resetPlaces[place];
            auto& held = at.relationship ? eulerRelationshipHeld : eulerResetHeld[at.node];
            held.resize(at.relationship ? relationship.size() : executionPlan.nodes[at.node].resets->resets.size(), 0);
            held[at.reset] = resets.held[place];
        }
    };
    if (!eulerResetsEstablished) {
        resets.establish(time, values);
        split();
        eulerResetsEstablished = true;
        if (relationship.hasCrossings) readResetCrossingSides(relationship, values, runControl.parameterValues, runControl.activeSchedules, time, eulerRelationshipSides);
        return;
    }
    if (flow && relationship.hasCrossings && eulerRelationshipSides.size() == sidesNow.size()) {
        for (std::size_t place = 0; place < resetPlaces.size(); ++place) {
            const auto& at = resetPlaces[place];
            if (!at.relationship || !relationship.crossingAt(at.reset)) continue;
            resets.crossed[place] = crossingFires(relationship.crossingAt(at.reset), eulerRelationshipSides[at.reset], sidesNow[at.reset]) ? 1 : 0;
        }
    }
    for (std::size_t place = 0; place < resetPlaces.size(); ++place) {
        const auto& at = resetPlaces[place];
        const auto& held = at.relationship ? eulerRelationshipHeld : eulerResetHeld[at.node];
        resets.held[place] = held.size() > at.reset ? held[at.reset] : 0;
    }
    resets.apply(time, values, [](double, Values&) {});
    split();
    // Each relationship crossing's side after this instant's jumps (a node's own at its last substep among them), for the next step's end to
    // compare with: read from the states as they are, so it is never more than they say (nothing for a checkpoint to keep).
    if (relationship.hasCrossings) readResetCrossingSides(relationship, values, runControl.parameterValues, runControl.activeSchedules, time, eulerRelationshipSides);
    if (resets.conflict) reportResetConflict(resets.conflictTime, resets.conflictTaken, resets.conflictDropped);
    noteKicks(resets.kicksReset, resets.kicksTime, resets.kicksCount, resets.kickInstants);
    recordResets(resets.fired);
    if (resets.endless) throwResetsCascade(resetAt(resets.culprit), time, resets.roundLimit);
    if (resets.notFinite) throwResetValueNotFinite(resetAt(resets.culprit), time);
}

void Simulation::readEulerResetHeld(double time, const Values& values) {
    for (std::size_t node = 0; node < executionPlan.nodes.size(); ++node) {
        const auto& compiled = executionPlan.nodes[node];
        if (!compiled.resets) continue;
        Values local(compiled.stateIndexes.size());
        for (std::size_t index = 0; index < local.size(); ++index) local[index] = values[compiled.stateIndexes[index]];
        readNodeResetConditions(*compiled.resets, local, runControl.parameterValues, runControl.activeSchedules, time, eulerResetHeld[node]);
    }
}

// The stretch's time added to the run's compute time and, where the executor does not time its nodes, shared among them: node by
// node by the work each does a step (shareStepTime), a whole-model method's when the metrics are settled (stepUntimedNanoseconds).
void Simulation::closeTimedStretch() {
    if (!timedStretchOpen) return;
    timedStretchOpen = false;
    const auto stretchNanoseconds = computeClockSince(timedStretchStartedAt);
    const auto steppedNanoseconds = timedStretchSteppedNanoseconds;
    timedStretchSteppedNanoseconds = 0;
    synchronizationComputeNanoseconds += stretchNanoseconds;
    if (stepExecutor->timesItsNodes()) return;
    if (integration.method == IntegrationMethod::nodeByNode) {
        stepExecutor->shareStepTime(stretchNanoseconds, stepTimeShares);
        for (std::size_t index = 0; index < stepTimeShares.size(); ++index) nodeMetrics[index].computeNanoseconds += stepTimeShares[index];
    } else {
        stepUntimedNanoseconds += stretchNanoseconds > steppedNanoseconds ? stretchNanoseconds - steppedNanoseconds : 0;
    }
}

void Simulation::integrateStep(std::size_t step, double synchronizationStep, double elapsed) {
    if (integration.method != IntegrationMethod::nodeByNode) {
        integrateWholeModelStep(synchronizationStep, elapsed);
        if (pacing.mode != PacingMode::fastest) closeTimedStretch();
        return;
    }
    openTimedStretch();
    // Resets whose conditions an Update, a control or a schedule changed at this instant fire here, before the nodes step.
    if (!resetPlaces.empty()) {
        clearResetFiringsThisStep();
        resetTimesThisStep.clear();
        resetsThisGlobalStep = 0;
        if (executionPlan.relationshipResets) applyEulerGlobalResets(currentTime, states);
        else applyEulerBoundaryResets(currentTime, states);
        // Algebraic states found again from the states the resets left (docs/proposals/algebraicConstraints.md, Consistent reinitialisation),
        // before the nodes read them through the step; with FMUs, applyEulerFmuInstant does it after their events.
        if (resetsThisGlobalStep > 0 && eventNodes.empty()) {
            // After reduction, onto the derived conditions first, as after any jump (a kick along a rod taken off before the step).
            const bool projected = executionPlan.indexReduction && projectDerived(currentTime, states);
            if (projected || (executionPlan.instantSystem && executionPlan.instantSystem->implicit)) acceptStageValues(states, currentTime, InstantSolve::jump);
        }
    }
    // FMUs integrated by Konjugate: their events of their own that are due here, and the discrete inputs and parameters that changed.
    if (!eventNodes.empty()) applyEulerFmuInstant(currentTime, states, !resetPlaces.empty() && resetsThisGlobalStep > 0);
    // The step's start, which every node reads, kept from one step to the next so a step allocates nothing for it; the nodes' results are
    // written into `states` itself, which until then holds the same values.
    stepSnapshot = states;
    const auto& snapshot = stepSnapshot;
    // FMUs' events at substeps' ends (Euler, node by node) are not differentiated: one taken in this step ends the sensitivities.
    const auto substepEventsBefore = sensitivityTracker && providerRuntime && !eventNodes.empty() ? providerRuntime->substepEvents() : 0;
    // A relationship array's one-ended terms that hold through the step, each worked out once for every node reading it (recommendation 20):
    // while no schedule is active, which could move a parameter they read within the step.
    auto& stepShared = stepSharedScratch;
    runControl.stepSharedValues = nullptr;
    if (!executionPlan.stepSharedTerms.empty() && runControl.activeSchedules.empty()) {
        evaluateSharedTerms(executionPlan.stepSharedTerms, snapshot, runControl.parameterValues, runControl.activeSchedules, currentTime, nullptr, stepShared);
        runControl.stepSharedValues = &stepShared;
    }
    const auto& nodeResults = stepExecutor->integrate(snapshot, runControl, currentTime, synchronizationStep, elapsed, step, providerRuntime.get());
    runControl.stepSharedValues = nullptr;
    // The resets the nodes applied at their substeps' ends, node by node in plan order.
    if (!resetPlaces.empty()) {
        std::size_t offset = 0;
        for (std::size_t index = 0; index < executionPlan.nodes.size(); ++index) {
            if (!executionPlan.nodes[index].resets) continue;
            for (const auto& firing : nodeResults[index].resets) recordEulerFiring(offset, firing);
            offset += executionPlan.nodes[index].resets->resets.size();
        }
    }
    for (std::size_t index = 0; index < executionPlan.nodes.size(); ++index) {
        const auto& node = executionPlan.nodes[index];
        const auto& result = nodeResults[index];
        for (std::size_t stateIndex = 0; stateIndex < node.stateIndexes.size(); ++stateIndex) {
            states[node.stateIndexes[stateIndex]] = result.states.at(stateIndex);
        }
        auto& metrics = nodeMetrics[index];
        ++metrics.invocations;
        metrics.executedSubsteps += node.substeps;
        metrics.evaluatedContributions += node.substeps * (node.contributions.size() + node.algebraicTasks.size());
        // A Verlet node reads its first part's equations once more a global step: at the start of its first substep.
        if (node.verlet) metrics.evaluatedContributions += static_cast<std::uint64_t>(std::count_if(node.contributions.begin(), node.contributions.end(),
            [&](const auto& task) { return task.implementation == ContributionImplementation::equation && node.verletKicked[task.outputStateIndex]; }));
        metrics.computeNanoseconds += result.computeNanoseconds;
    }
    if (pacing.mode != PacingMode::fastest) closeTimedStretch();
    if (sensitivityTracker && providerRuntime && !eventNodes.empty() && providerRuntime->substepEvents() != substepEventsBefore) {
        dropSensitivities("an FMU took an event inside a step, whose jump is not differentiated yet");
    }
    trackSensitivities([&](SensitivityTracker& tracker) {
        tracker.afterNodeByNodeStep(snapshot, currentTime, synchronizationStep, runControl.parameterValues, runControl.activeSchedules);
    });
    currentTime = elapsed;
    // Whether each reset's condition held as the step ended, before its Updates: the next step fires those an Update makes true.
    if (!resetPlaces.empty()) readEulerResetHeld(currentTime, states);
    // The relationships' resets at the step's end, before its Updates (docs/proposals/resetAtEvent.md, stage 3): a node's substeps cannot set
    // another node's states, so a collision is seen at the global step after it, up to one global step late, and set there together with
    // any reset of a node it makes true.
    if (executionPlan.relationshipResets) {
        Values beforeResets;
        if (executionPlan.relationshipResets->hasCrossings) {
            beforeResets = states;
            for (std::size_t index = 0; index < executionPlan.nodes.size(); ++index) {
                const auto& before = nodeResults[index].beforeResets;
                for (std::size_t stateIndex = 0; stateIndex < before.size(); ++stateIndex) beforeResets[executionPlan.nodes[index].stateIndexes[stateIndex]] = before[stateIndex];
            }
        }
        applyEulerGlobalResets(currentTime, states, true, executionPlan.relationshipResets->hasCrossings ? &beforeResets : nullptr);
    }
    // The states algebraic relationships set, from the states the step reached, at its end: every
    // node reads them from the next step's synchronization snapshot.
    afterGlobalStep(currentTime, synchronizationStep);
    checkFittedRanges(currentTime);
    if (!stabilityMonitoredNodeIds.empty()) {
        auto newFindings = stabilityMonitor->observeGlobalStep(states, currentTime);
        stabilityFindings.insert(stabilityFindings.end(),
            std::make_move_iterator(newFindings.begin()), std::make_move_iterator(newFindings.end()));
    }
}

// One global step of a whole-model method (docs/proposals/integrators.md): the stepped nodes integrated node by node from the
// step's start; every other node's integrated states taken through the method's stages, every stage evaluated by the execution
// backend from one immutable vector of stage values; every other state held. Then, as node by node, the Updates set at the step's
// end and the stability monitor told: the global step stays the instant at which Updates, controls, samples and checkpoints happen.
void Simulation::integrateWholeModelStep(double synchronizationStep, double elapsed) {
    openTimedStretch();
    const auto snapshot = states;
    std::vector<NodeIntegrationResult> stepped;
    stepped.reserve(wholeModel.steppedNodes.size());
    for (const auto index : wholeModel.steppedNodes) {
        stepped.push_back(integrateNode(executionPlan.nodes[index], snapshot, runControl.parameterValues, currentTime, synchronizationStep,
            providerRuntime.get(), runControl.activeSchedules, elapsed));
    }
    auto reached = snapshot;
    trackSensitivities([&](SensitivityTracker& tracker) {
        // The step programs at stages are given, as the stages give it (StageRequest below).
        tracker.beginWholeModelStep(currentTime, reached, runControl.parameterValues, runControl.activeSchedules,
            integration.method == IntegrationMethod::rungeKutta4 ? synchronizationStep / static_cast<double>(std::max<std::size_t>(1, integration.stepsPerGlobalStep))
                                                                 : synchronizationStep);
    });
    const auto steps = integration.stepsPerGlobalStep;
    const auto internalStep = synchronizationStep / static_cast<double>(std::max<std::size_t>(1, steps));
    // Programs evaluated at stages are given the method's step: Runge–Kutta 4's, or under Dormand–Prince the global step, its largest.
    StageRequest request{&wholeModel, &heldValues, 0, integration.method == IntegrationMethod::rungeKutta4 ? internalStep : synchronizationStep,
        false, synchronizationStep};
    // What a program's message names as where it was called from. Only a run with programs has readers for it, and it is one process-wide
    // place: a run without them writes to its own, so batch rows run on threads (docs/engineCli.md, batch; only projects naming no
    // implementation run there) never write to the shared one at once.
    ProgramCallContext ownCallContext;
    auto& callContext = providerRuntime ? programCallContext() : ownCallContext;
    callContext = {integration.method == IntegrationMethod::rungeKutta4 ? "Runge–Kutta 4" : integration.method == IntegrationMethod::bdf ? "Stiff, BDF"
        : integration.method == IntegrationMethod::rodas5p ? "Stiff, Rodas5P"
        : isStiff(integration) || integration.method == IntegrationMethod::rodas4 ? "Stiff, Rodas4"
        : integration.method == IntegrationMethod::tsit5 ? "Adaptive, Tsit5" : "Adaptive, Dormand–Prince 5(4)", 0,
        integrationMethodStages(integration.method)};
    std::vector<double> sharedTermValues;
    // Terms many nodes share a program with, evaluated together before the nodes (TermBatch), on a backend whose nodes read the stage's
    // states; on any other each node's kernel evaluates them.
    const bool batchTerms = !wholeModel.termBatches.empty() && stepExecutor->nodesReadStageStates();
    // And the nodes whose every term then has a slot, summed from the slots in one pass (sumSharedTerms) rather than node by node.
    const bool sumShared = batchTerms && !wholeModel.sharedSumStates.empty();
    // Whether the executor times its nodes; when not, the whole step's time is shared among them at its end, by the terms each evaluated.
    const bool timesNodes = stepExecutor->timesItsNodes();
    if (!timesNodes) stepTermWeights.resize(executionPlan.nodes.size(), 0);
    // A fitted part that refuses the step outside its range (docs/proposals/fittedParts.md, Outside the range) raises OutOfDomain at the
    // stage, so an adaptive method shortens the step, as a program refusing its inputs does.
    const bool refusesOutside = std::any_of(executionPlan.fittedRanges.begin(), executionPlan.fittedRanges.end(),
        [](const auto& range) { return range.policy == CompiledFittedRange::Policy::refuse; });
    const auto refuseOutside = [&](double time, const Values& stageStates) {
        if (!refusesOutside) return;
        for (const auto& excursion : fittedRangeExcursions(executionPlan, stageStates, runControl.parameterValues, runControl.activeSchedules, time)) {
            const auto& range = executionPlan.fittedRanges[excursion.range];
            if (range.policy != CompiledFittedRange::Policy::refuse) continue;
            const auto& input = range.inputs[excursion.input];
            MessageArguments arguments;
            arguments.entity("part", range.ownerKind == "relationship" ? "relationship" : "node", std::to_string(range.ownerId), range.ownerName)
                .variant(range.ownerKind).text("input", input.key).number("value", excursion.value).number("time", time)
                .number("minimum", input.minimum).number("maximum", input.maximum);
            throw ProgramOutOfDomain(fittedRangeExcursionText(executionPlan, excursion, time), "fittedInputOutOfRange", std::move(arguments));
        }
    };
    // The mass-matrix form: an algebraic state's slot holds its residual at the stage's values (written last, below).
    const auto residualsInto = [&](Values& derivatives) {
        for (const auto state : executionPlan.constraintStates) derivatives[state] = massMatrixResiduals[state];
    };
    const auto evaluateAt = [&](bool atStart, double time, const Values& givenStates, Values& derivatives) {
        // The nodes with events' outputs worked out at this stage first, from its states, so the nodes reading them read them as of now. In
        // the mass-matrix form the algebraic states are read as given, their residuals kept for their slots.
        const Values& stageStates = massMatrixForm ? withResidualValues(givenStates, time) : withStageValues(givenStates, time);
        request.stageTime = time;
        refuseOutside(time, stageStates);
        request.evaluateHeld = atStart;
        request.summedNodes = nullptr;
        request.stageNodes = &wholeModel.stageNodeList;
        if (!wholeModel.sharedArrayTerms.empty() || batchTerms) {
            const auto startedAt = sumShared && timesNodes ? computeClockNanoseconds() : std::uint64_t{0};
            evaluateSharedArrayTerms(wholeModel, stageStates, runControl.parameterValues, runControl.activeSchedules, time, request.latches, sharedTermValues);
            if (batchTerms) evaluateTermBatches(wholeModel, stageStates, runControl.parameterValues, runControl.activeSchedules, time, sharedTermValues);
            request.sharedTermValues = &sharedTermValues;
            // The nodes whose every term now has its value: summed here in one pass. A value that is not finite leaves the whole stage to
            // the nodes, which refuse it as they always have.
            if (sumShared && sumSharedTerms(wholeModel, sharedTermValues, derivatives)) {
                request.summedNodes = &wholeModel.summedNodes;
                request.stageNodes = &wholeModel.unsummedNodeList;
                ++summedStages;
                if (timesNodes) summedNanoseconds += computeClockSince(startedAt);
                else ++stepSummedStages;
            }
        } else {
            request.sharedTermValues = nullptr;
        }
        if (request.summedNodes && wholeModel.everyNodeSummed) {
            if (massMatrixForm) residualsInto(derivatives);
            return;
        }
        const auto& results = stepExecutor->evaluateStage(stageStates, runControl, request, providerRuntime.get());
        for (const auto index : *request.stageNodes) {
            const auto& wholeNode = wholeModel.nodes[index];
            const auto& node = executionPlan.nodes[index];
            for (const auto state : wholeNode.integratedStates) derivatives[state] = 0;
            for (const auto& [local, value] : results[index].derivatives) derivatives[node.stateIndexes[local]] = value;
            auto& metrics = nodeMetrics[index];
            metrics.evaluatedContributions += results[index].evaluatedContributions;
            if (timesNodes) metrics.computeNanoseconds += results[index].computeNanoseconds;
            else stepTermWeights[index] += results[index].evaluatedContributions;
        }
        if (massMatrixForm) residualsInto(derivatives);
    };
    // The steps taken inside this global step, for each node's substep count.
    std::size_t takenSteps = steps;
    // Switching conditions latched as they hold at the global step's start (Updates, controls and schedules may have moved them since).
    if (switching) {
        request.latches = &switching->latches;
        const bool first = !switching->established;
        markFired();
        {
            // The first reading of a run, or of a state restored: the algebraic states were found there with the conditions as they hold
            // (the start's solve, restoreState's), so the conditions are read from them as they are.
            std::optional<ReadingAsGiven> reading;
            if (first) reading.emplace(switchingReadsAsGiven);
            const auto latchesBefore = massMatrixForm && !first ? switching->latches : std::vector<double>{};
            switching->beginGlobalStep(currentTime, reached);
            // In the mass-matrix form the method carries the algebraic states: a condition a control or a schedule turned here has them found
            // on its new branch before the method starts from them (the state-space form finds them at every evaluation).
            if (massMatrixForm && !first && switching->latches != latchesBefore && executionPlan.instantSystem && executionPlan.instantSystem->implicit) {
                acceptStageValues(reached, currentTime, InstantSolve::jump);
                trackSensitivities([&](SensitivityTracker& tracker) { tracker.stageValuesMoved(currentTime, reached, runControl.parameterValues, runControl.activeSchedules); });
            }
        }
        // Resets: read without firing at a run's start (or once its states were replaced); otherwise those whose conditions an Update, a
        // control or a schedule changed at this instant fire here.
        if (hasAnyWholeResets()) {
            clearResetFiringsThisStep();
            resetTimesThisStep.clear();
            resetsThisGlobalStep = 0;
            if (first) {
                establishWholeResets();
                resyncCrossings(currentTime, reached);
            } else if (!exchangeEvents) {
                applyWholeResets(currentTime, reached);
            }
        }
        // FMUs integrated by Konjugate: their events at this instant (an input that jumped, a time or step event due), in the same rounds as
        // the resets that fire here (none at a run's start, where their conditions are read without firing).
        if (exchangeEvents && applyInstant(currentTime, reached, false, !first)) exchangeJumped = true;
    } else if (!eventNodes.empty()) {
        // Dormand–Prince or Rodas4 with the error control off (for measuring the method's order) locates no events: an FMU's are taken at the
        // global steps' instants.
        if (applyInstant(currentTime, reached, false, false)) exchangeJumped = true;
    }
    if (!rateProbePoints.empty()) {
        std::ofstream probe(rateProbeOutput);
        probe << std::setprecision(17) << "{\"points\":[";
        for (std::size_t point = 0; point < rateProbePoints.size(); ++point) {
            const auto& [time, values] = rateProbePoints[point];
            Values derivatives(values.size(), 0.0);
            evaluateAt(true, time, values, derivatives);
            std::vector<double> functions;
            if (switching) {
                functions.resize(switching->comparisons.size(), 0.0);
                switching->evaluate(time, values, functions);
            }
            const auto list = [&](const auto& numbers) {
                probe << '[';
                for (std::size_t index = 0; index < numbers.size(); ++index) probe << (index ? "," : "") << static_cast<double>(numbers[index]);
                probe << ']';
            };
            probe << (point ? "," : "") << "{\"derivatives\":";
            list(derivatives);
            probe << ",\"functions\":";
            list(functions);
            probe << ",\"latches\":";
            list(switching ? switching->latches : std::vector<double>{});
            probe << '}';
        }
        probe << "]}\n";
        rateProbePoints.clear();
    }
    // At an event a step landed on: what the landed state reads of the conditions that flipped there is part of the event, then the resets.
    // An algebraic state read by a part with a condition jumps with the conditions that flipped there: it is found again on their new branch
    // and the conditions read again at the instant, so one reading it (a reset's condition on it) changes at this event, not at a later
    // step's as a function that jumped (whose re-arming would then wait for it to clear twice that jump).
    // Every algebraic state is found at the event before the resets read it: the method's state vector holds them as the global step's
    // start left them (no stage writes them there).
    const auto resetHook = [this](double time, Values& values) {
        switching->landed(time, values);
        findAlgebraicStatesAtEvent(time, values);
        return applyWholeResets(time, values, true);
    };
    // In the mass-matrix form the method carries the algebraic states as states of its own: at an event a step landed on (or one found at a
    // step's start) they are found again from the Rate states there, on the conditions' new branches, before the resets read them, and the
    // method then starts from the values found (a change of any is said, as a reset's is), so every step starts consistent.
    const auto massMatrixHook = [this](double time, Values& values) {
        switching->landed(time, values);
        const Values before = values;
        findAlgebraicStatesAtEvent(time, values);
        bool changed = false;
        for (const auto state : executionPlan.constraintStates) {
            if (std::bit_cast<std::uint64_t>(values[state]) != std::bit_cast<std::uint64_t>(before[state])) changed = true;
        }
        if (hasAnyWholeResets() && applyWholeResets(time, values, true)) changed = true;
        return changed;
    };
    // In the mass-matrix form, where the model jumps with no event located (a schedule's corner a step landed on or a global step starts on,
    // a condition read afresh at a step's start): the algebraic states found again on the model as it now is, so the method restarts from
    // consistent values, as at an event; whether any moved.
    const auto massMatrixRestart = [this](double time, Values& values) {
        const Values before = values;
        findAlgebraicStatesAtEvent(time, values);
        bool changed = false;
        for (const auto state : executionPlan.constraintStates) {
            if (std::bit_cast<std::uint64_t>(values[state]) != std::bit_cast<std::uint64_t>(before[state])) changed = true;
        }
        return changed;
    };
    // In the mass-matrix form, the schedules' corners within a rounding of the global step's start and end (residualTime), and at a corner
    // at the start the algebraic states found again on the schedules' values after it, the method starting from them.
    const auto cornersAtEnds = [&] {
        cornerAfterStart = cornerBeforeEnd = cornerEnd = std::numeric_limits<double>::quiet_NaN();
        if (!massMatrixForm) return;
        const auto near = [&](double corner, double at) {
            return std::abs(corner - at) <= std::max(1e-9 * globalTimeStep, 1e3 * std::numeric_limits<double>::epsilon() * std::abs(at));
        };
        bool atStart = false;
        for (const auto corner : scheduleBreakpoints(executionPlan, runControl.activeSchedules, currentTime - globalTimeStep, elapsed + globalTimeStep)) {
            if (near(corner, currentTime)) {
                atStart = true;
                if (corner > currentTime) cornerAfterStart = corner;
            }
            if (near(corner, elapsed) && corner < elapsed) {
                cornerBeforeEnd = corner;
                cornerEnd = elapsed;
            }
        }
        if (atStart) {
            const double at = std::isnan(cornerAfterStart) ? currentTime : cornerAfterStart;
            massMatrixRestart(at, reached);
            // The algebraic states found again: their sensitivities too (stage 4).
            trackSensitivities([&](SensitivityTracker& tracker) { tracker.stageValuesMoved(at, reached, runControl.parameterValues, runControl.activeSchedules); });
        }
    };
    struct ClearingCorners {
        Simulation& simulation;
        ~ClearingCorners() { simulation.cornerAfterStart = simulation.cornerBeforeEnd = simulation.cornerEnd = std::numeric_limits<double>::quiet_NaN(); }
    };
    // The switching conditions as the method is given them: with the resets applied at the events located when the model has any, and as
    // they are otherwise, so a model without resets steps exactly as it did.
    // With FMUs integrated by Konjugate: their own events put at their instants, every event's instant their updates and the resets together.
    const auto fmuTimed = [this](double from, double to, double& when) { return fmuEventIn(from, to, when); };
    const auto fmuInstant = [this](double time, Values& values) { return applyInstant(time, values, true); };
    const auto withSwitching = [&](auto&& body) {
        using Inner = std::remove_reference_t<decltype(*switching)>;
        if (exchangeEvents) {
            fmuChatterFlips.clear();
            if (eventPlan.shared) {
                FlatOrderEvents<Inner> flat{*switching, firedSegments};
                ExchangeEvents<FlatOrderEvents<Inner>, decltype(fmuTimed), decltype(fmuInstant)> exchange{flat, fmuTimed, fmuInstant, locatedPoint, locatedTime,
                    switching->chattering, fmuChatterFlips, planFunctions};
                body(exchange);
            } else {
                ExchangeEvents<Inner, decltype(fmuTimed), decltype(fmuInstant)> exchange{*switching, fmuTimed, fmuInstant, locatedPoint, locatedTime,
                    switching->chattering, fmuChatterFlips, planFunctions};
                body(exchange);
            }
            return;
        }
        if (massMatrixForm) {
            if (eventPlan.shared) {
                FlatOrderEvents<Inner> flat{*switching, firedSegments};
                ResettingEvents<FlatOrderEvents<Inner>, decltype(massMatrixHook)> resetting{flat, massMatrixHook};
                body(resetting);
            } else {
                ResettingEvents<Inner, decltype(massMatrixHook)> resetting{*switching, massMatrixHook};
                body(resetting);
            }
            return;
        }
        if (eventPlan.shared) {
            FlatOrderEvents<Inner> flat{*switching, firedSegments};
            if (hasAnyWholeResets()) {
                ResettingEvents<FlatOrderEvents<Inner>, decltype(resetHook)> resetting{flat, resetHook};
                body(resetting);
            } else {
                body(flat);
            }
        } else if (hasAnyWholeResets()) {
            ResettingEvents<Inner, decltype(resetHook)> resetting{*switching, resetHook};
            body(resetting);
        } else {
            body(*switching);
        }
    };
    if (isExplicitPair(integration.method)) {
        // Every step lands on the global step's end and on every corner of a schedule within it; the controller's memory carries
        // from one global step to the next (and into checkpoints). The held programs are evaluated at the first evaluation, the
        // global step's start.
        auto breakpoints = isAdaptive(integration)
            ? scheduleBreakpoints(executionPlan, runControl.activeSchedules, currentTime, elapsed) : std::vector<double>{};
        if (isAdaptive(integration)) addFmuBreakpoints(breakpoints, currentTime, elapsed);
        const auto acceptedBefore = adaptiveStatistics.acceptedSteps;
        prepareFmuNominals();
        integrators::DormandPrince54Tolerance tolerance{integration.relativeTolerance, absoluteToleranceByState};
        const LiveTolerance live(liveAbsoluteTolerance, tolerance.absolute);
        // Samples stay on global steps, where Updates are set too: the dense output is not used for them (it is kept for event
        // location), so no sample shows a Rate state between global steps beside an Update still at its value from the step's start.
        const auto evaluateDormandPrince = [&](std::size_t evaluation, double time, const Values& stageStates, Values& derivatives) {
            evaluateAt(evaluation == 0, time, stageStates, derivatives);
            trackSensitivities([&](SensitivityTracker& tracker) { tracker.explicitPairStage(time, stageStates); });
        };
        // Dormand–Prince 5(4) or Tsit5: the same arguments, the same controller and memory, another tableau.
        const auto globalStepWith = [&](auto& events) {
            if (integration.method == IntegrationMethod::tsit5) {
                integrators::tsit5GlobalStepWithEvents(currentTime, elapsed, reached, wholeModel.integrated, wholeModel.errorGroups, tolerance,
                    breakpoints, {}, integration.stepsPerGlobalStep, adaptiveController, adaptiveStiffness, adaptiveStatistics, events,
                    evaluateDormandPrince, [](double, const Values&) {});
            } else {
                integrators::dormandPrince54GlobalStepWithEvents(currentTime, elapsed, reached, wholeModel.integrated, wholeModel.errorGroups, tolerance,
                    breakpoints, {}, integration.stepsPerGlobalStep, adaptiveController, adaptiveStiffness, adaptiveStatistics, events,
                    evaluateDormandPrince, [](double, const Values&) {});
            }
        };
        integrators::DormandPrince54NoEvents none;
        if (programsAdvanceAtSteps && !sensitivityTracker) {
            const auto advance = [&](double time, double step, const Values& accepted) { return advanceProgramsAfter(time, step, accepted); };
            if (switching) {
                withSwitching([&](auto& inner) {
                    ProgramStepEvents<std::remove_reference_t<decltype(inner)>, decltype(advance)> events{inner, advance};
                    globalStepWith(events);
                });
            } else {
                ProgramStepEvents<integrators::DormandPrince54NoEvents, decltype(advance)> events{none, advance};
                globalStepWith(events);
            }
        } else if (sensitivityTracker) {
            // Each accepted step differentiated from the stages it used, and each event's jump (sensitivities.hpp).
            const auto differentiate = [&](double time, double step, const Values& accepted) {
                trackSensitivities([&](SensitivityTracker& tracker) {
                    if (integration.method == IntegrationMethod::tsit5) {
                        tracker.explicitPairAccepted(time, step, accepted, &integrators::Tsit5Tableau::a[0][0], integrators::Tsit5Tableau::b, 7);
                    } else {
                        tracker.explicitPairAccepted(time, step, accepted, &integrators::DormandPrince54Tableau::a[0][0],
                            integrators::DormandPrince54Tableau::b, 7);
                    }
                });
                // Nodes with events complete their integrator step (the only programs advanced at steps a followed run has).
                if (programsAdvanceAtSteps) advanceProgramsAfter(time, step, accepted);
                return programsAdvanceAtSteps && lastStepProjected;
            };
            const auto fired = [&](double time, const std::vector<std::size_t>& flipping, const std::vector<double>& before) {
                trackSensitivities([&](SensitivityTracker& tracker) { tracker.eventFired(time, flipping, before); });
            };
            const auto noStages = [](double, double, double, const Values&, const std::vector<const Values*>&) {};
            if (switching && exchangeEvents) {
                // The FMUs' own events at their instants and their updates there, as a run without sensitivities takes them.
                withSwitching([&](auto& inner) {
                    SensitivityStepEvents<std::remove_reference_t<decltype(inner)>, decltype(fired), decltype(differentiate), decltype(noStages)>
                        events{inner, fired, differentiate, noStages};
                    globalStepWith(events);
                });
            } else if (switching) {
                SensitivityStepEvents<std::remove_reference_t<decltype(*switching)>, decltype(fired), decltype(differentiate), decltype(noStages)>
                    events{*switching, fired, differentiate, noStages};
                globalStepWith(events);
            } else {
                SensitivityStepEvents<integrators::DormandPrince54NoEvents, decltype(fired), decltype(differentiate), decltype(noStages)>
                    events{none, fired, differentiate, noStages};
                globalStepWith(events);
            }
        } else if (switching) {
            withSwitching([&](auto& events) { globalStepWith(events); });
        } else {
            globalStepWith(none);
        }
        takenSteps = adaptiveStatistics.acceptedSteps - acceptedBefore;
        // Hairer's stiffness test said so: once a run, as a finding about the whole model, with what to do about it.
        if (!adaptiveStiffnessReported && !std::isnan(adaptiveStiffness.detectedAt)) {
            adaptiveStiffnessReported = true;
            DuringRunStabilityFinding finding;
            finding.code = "adaptiveStepsLimitedByStiffness";
            finding.globalTime = adaptiveStiffness.detectedAt;
            finding.message = "This model looks stiff: Adaptive is taking steps limited by stability, not accuracy -- many small steps even "
                "where its fastest parts have settled, which a looser tolerance will not make fewer.";
            stabilityFindings.push_back(std::move(finding));
        }
    } else if (isRosenbrock(integration.method)) {
        // As Adaptive: landing on the global step's end and every corner of a schedule within it, the controller's memory carried on,
        // the held programs evaluated at the first evaluation. df/dt is worked out when a stage may read the time, a recorded
        // intervention included. Rodas4 and Rodas5P share everything here but the step itself.
        auto breakpoints = isStiff(integration)
            ? scheduleBreakpoints(executionPlan, runControl.activeSchedules, currentTime, elapsed) : std::vector<double>{};
        if (isStiff(integration)) addFmuBreakpoints(breakpoints, currentTime, elapsed);
        const auto acceptedBefore = stiffStatistics.acceptedSteps;
        prepareFmuNominals();
        integrators::Rodas4Tolerance tolerance{integration.relativeTolerance, absoluteToleranceByState};
        const LiveTolerance live(liveAbsoluteTolerance, tolerance.absolute);
        const auto evaluateRodas = [&](std::size_t evaluation, double time, const Values& stageStates, Values& derivatives) {
            evaluateAt(evaluation == 0, time, stageStates, derivatives);
        };
        const bool readsTime = stagesReadTimeAlways || !runControl.activeSchedules.empty();
        // df/dt from the equations' derivatives, unless a recorded intervention or a program makes the time matter otherwise.
        stiffSystem->exactTime = jacobianPlan.exactTime && runControl.activeSchedules.empty();
        const auto globalStepWith = [&](auto& events) {
            if (integration.method == IntegrationMethod::rodas5p) {
                integrators::rodas5pGlobalStepWithEvents(currentTime, elapsed, reached, *stiffSystem, tolerance, breakpoints, {},
                    integration.stepsPerGlobalStep, readsTime, stiffController, stiffStatistics, events, evaluateRodas, [](double, const Values&) {});
            } else {
                integrators::rodas4GlobalStepWithEvents(currentTime, elapsed, reached, *stiffSystem, tolerance, breakpoints, {},
                    integration.stepsPerGlobalStep, readsTime, stiffController, stiffStatistics, events, evaluateRodas, [](double, const Values&) {});
            }
        };
        integrators::Rodas4NoEvents none;
        cornersAtEnds();
        const ClearingCorners clearing{*this};
        if (programsAdvanceAtSteps) {
            const auto advance = [&](double time, double step, const Values& accepted) { return advanceProgramsAfter(time, step, accepted); };
            if (switching) {
                withSwitching([&](auto& inner) {
                    ProgramStepEvents<std::remove_reference_t<decltype(inner)>, decltype(advance)> events{inner, advance};
                    if (massMatrixForm) events.onRestart = massMatrixRestart;
                    globalStepWith(events);
                });
            } else {
                ProgramStepEvents<integrators::Rodas4NoEvents, decltype(advance)> events{none, advance};
                if (massMatrixForm) events.onRestart = massMatrixRestart;
                globalStepWith(events);
            }
        } else if (sensitivityTracker) {
            // Each accepted step differentiated from its stages, before its event (if any) fires, and each event's jump (sensitivities.hpp).
            const auto stages = [&](double time, double step, double endStage, const Values& start, const std::vector<const Values*>& k) {
                trackSensitivities([&](SensitivityTracker& tracker) {
                    tracker.rosenbrockAccepted(integration.method == IntegrationMethod::rodas5p, time, step, endStage, start, k, stiffSystem->integratedStates);
                });
            };
            const auto reachedThere = [&](double time, double, const Values& accepted) {
                trackSensitivities([&](SensitivityTracker& tracker) { tracker.reached(time, accepted); });
            };
            const auto fired = [&](double time, const std::vector<std::size_t>& flipping, const std::vector<double>& before) {
                trackSensitivities([&](SensitivityTracker& tracker) { tracker.eventFired(time, flipping, before); });
            };
            if (switching) {
                SensitivityStepEvents<std::remove_reference_t<decltype(*switching)>, decltype(fired), decltype(reachedThere), decltype(stages)>
                    events{*switching, fired, reachedThere, stages};
                globalStepWith(events);
            } else {
                SensitivityStepEvents<integrators::Rodas4NoEvents, decltype(fired), decltype(reachedThere), decltype(stages)>
                    events{none, fired, reachedThere, stages};
                globalStepWith(events);
            }
        } else if (switching) {
            withSwitching([&](auto& events) { globalStepWith(events); });
        } else {
            globalStepWith(none);
        }
        takenSteps = stiffStatistics.acceptedSteps - acceptedBefore;
    } else if (integration.method == IntegrationMethod::bdf) {
        // As Stiff: landing on the global step's end and every corner of a schedule within it, the held programs evaluated at the first
        // evaluation. Its table carries on from the last global step unless the controls changed there: a live parameter set, a new
        // intervention, or a schedule turning a corner at this very instant.
        auto breakpoints = scheduleBreakpoints(executionPlan, runControl.activeSchedules, currentTime, elapsed);
        addFmuBreakpoints(breakpoints, currentTime, elapsed);
        if (exchangeEvents && stiffSystem->integratedStates.empty()) {
            // With no state to integrate BDF takes no step; the FMUs' time events within the global step are taken at their instants all the
            // same (docs/proposals/modelExchange.md, stage 2).
            for (double from = currentTime;;) {
                double when = 0.0;
                if (!fmuEventIn(from, elapsed, when) || !(when > from)) break;
                if (applyInstant(when, reached, false, true)) exchangeJumped = true;
                from = when;
            }
        }
        const auto around = scheduleBreakpoints(executionPlan, runControl.activeSchedules, currentTime - globalTimeStep, currentTime + globalTimeStep);
        const bool cornerHere = std::any_of(around.begin(), around.end(), [&](double time) {
            return std::abs(time - currentTime) <= std::max(1e-9 * globalTimeStep, 1e3 * std::numeric_limits<double>::epsilon() * std::abs(currentTime));
        });
        cornersAtEnds();
        const ClearingCorners clearing{*this};
        const bool restart = cornerHere || runControl.parameterValues != bdfParameterValues || runControl.activeSchedules.size() != bdfSchedules
            || (switching && switching->latches != bdfLatches) || programMemoryTicked || exchangeJumped;
        programMemoryTicked = false;
        const auto acceptedBefore = bdfStatistics.acceptedSteps;
        prepareFmuNominals();
        integrators::BdfTolerance tolerance{integration.relativeTolerance, absoluteToleranceByState};
        const LiveTolerance live(liveAbsoluteTolerance, tolerance.absolute);
        const auto evaluateBdf = [&](std::size_t evaluation, double time, const Values& stageStates, Values& derivatives) {
            evaluateAt(evaluation == 0, time, stageStates, derivatives);
        };
        if (programsAdvanceAtSteps && !sensitivityTracker) {
            integrators::BdfNoEvents none;
            const auto advance = [&](double time, double step, const Values& accepted) { return advanceProgramsAfter(time, step, accepted); };
            if (switching) {
                withSwitching([&](auto& inner) {
                    ProgramStepEvents<std::remove_reference_t<decltype(inner)>, decltype(advance)> events{inner, advance};
                    if (massMatrixForm) events.onRestart = massMatrixRestart;
                    integrators::bdfGlobalStepWithEvents(currentTime, elapsed, reached, *stiffSystem, tolerance, breakpoints, {}, restart, bdfHistory,
                        bdfStatistics, events, evaluateBdf, [](double, const Values&) {});
                });
            } else {
                ProgramStepEvents<integrators::BdfNoEvents, decltype(advance)> events{none, advance};
                if (massMatrixForm) events.onRestart = massMatrixRestart;
                integrators::bdfGlobalStepWithEvents(currentTime, elapsed, reached, *stiffSystem, tolerance, breakpoints, {}, restart, bdfHistory,
                    bdfStatistics, events, evaluateBdf, [](double, const Values&) {});
            }
        } else if (sensitivityTracker) {
            // Every operation on the table followed by the sensitivities' own, and each event's jump (sensitivities.hpp).
            const auto fired = [&](double time, const std::vector<std::size_t>& flipping, const std::vector<double>& before) {
                trackSensitivities([&](SensitivityTracker& tracker) { tracker.eventFired(time, flipping, before); });
            };
            struct Table {
                Simulation& simulation;
                void started(double time, const Values& states, double step) {
                    simulation.trackSensitivities([&](SensitivityTracker& tracker) { tracker.bdfTableStarted(time, states, step, simulation.stiffSystem->integratedStates); });
                }
                void rescaled(std::size_t order, double factor) {
                    simulation.trackSensitivities([&](SensitivityTracker& tracker) { tracker.bdfTableRescaled(order, factor); });
                }
                void accepted(double evaluation, double end, double step, std::size_t order, const Values& states, bool predicted) {
                    simulation.trackSensitivities([&](SensitivityTracker& tracker) {
                        tracker.bdfStepAccepted(evaluation, end, step, order, states, predicted, simulation.stiffSystem->integratedStates);
                    });
                }
            };
            Table table{*this};
            std::function<bool(double, double, const std::vector<double>&)> advance;
            if (programsAdvanceAtSteps) advance = [&](double time, double step, const Values& accepted) { return advanceProgramsAfter(time, step, accepted); };
            // The mass-matrix form (stage 8): the algebraic states found again at an event and where the model jumps without one, as without
            // sensitivities, and their sensitivities with them (stage 4).
            std::function<bool(double, std::vector<double>&)> foundAgainAtEvent, foundAgainAtRestart;
            if (massMatrixForm) {
                const auto followed = [this](double time, Values& values, bool changed) {
                    trackSensitivities([&](SensitivityTracker& tracker) { tracker.stageValuesMoved(time, values, runControl.parameterValues, runControl.activeSchedules); });
                    return changed;
                };
                foundAgainAtRestart = [&, followed](double time, Values& values) { return followed(time, values, massMatrixRestart(time, values)); };
                if (switching) foundAgainAtEvent = [&, followed](double time, Values& values) { return followed(time, values, massMatrixHook(time, values)); };
            }
            if (switching && exchangeEvents) {
                withSwitching([&](auto& inner) {
                    BdfSensitivityEvents<std::remove_reference_t<decltype(inner)>, decltype(fired), Table> events{inner, fired, table};
                    events.advance = advance;
                    // As without sensitivities (ProgramStepEvents' onRestart); an event's instant is the FMUs' (ExchangeEvents' own reset).
                    events.onRestart = foundAgainAtRestart;
                    integrators::bdfGlobalStepWithEvents(currentTime, elapsed, reached, *stiffSystem, tolerance, breakpoints, {}, restart, bdfHistory,
                        bdfStatistics, events, evaluateBdf, [](double, const Values&) {});
                });
            } else if (switching) {
                BdfSensitivityEvents<std::remove_reference_t<decltype(*switching)>, decltype(fired), Table> events{*switching, fired, table};
                events.advance = advance;
                events.onReset = foundAgainAtEvent;
                events.onRestart = foundAgainAtRestart;
                integrators::bdfGlobalStepWithEvents(currentTime, elapsed, reached, *stiffSystem, tolerance, breakpoints, {}, restart, bdfHistory,
                    bdfStatistics, events, evaluateBdf, [](double, const Values&) {});
            } else {
                integrators::BdfNoEvents none;
                BdfSensitivityEvents<integrators::BdfNoEvents, decltype(fired), Table> events{none, fired, table};
                events.advance = advance;
                events.onRestart = foundAgainAtRestart;
                integrators::bdfGlobalStepWithEvents(currentTime, elapsed, reached, *stiffSystem, tolerance, breakpoints, {}, restart, bdfHistory,
                    bdfStatistics, events, evaluateBdf, [](double, const Values&) {});
            }
        } else if (switching) {
            withSwitching([&](auto& events) {
                integrators::bdfGlobalStepWithEvents(currentTime, elapsed, reached, *stiffSystem, tolerance, breakpoints, {}, restart, bdfHistory, bdfStatistics,
                    events, evaluateBdf, [](double, const Values&) {});
            });
        } else {
            integrators::bdfGlobalStep(currentTime, elapsed, reached, *stiffSystem, tolerance, breakpoints, {}, restart, bdfHistory, bdfStatistics,
                evaluateBdf, [](double, const Values&) {});
        }
        bdfParameterValues = runControl.parameterValues;
        bdfSchedules = runControl.activeSchedules.size();
        if (switching) bdfLatches = switching->latches;
        takenSteps = bdfStatistics.acceptedSteps - acceptedBefore;
    } else {
        const auto evaluateRungeKutta = [&](std::size_t step, std::size_t stage, double time, const Values& stageStates, Values& derivatives) {
            callContext.stage = stage + 1;
            evaluateAt(step == 0 && stage == 0, time, stageStates, derivatives);
            trackSensitivities([&](SensitivityTracker& tracker) { tracker.rungeKutta4Stage(stage, time, stageStates); });
        };
        if (!programsAdvanceAtSteps) {
            if (switching && sensitivityTracker) {
                // Each event's jump; the tries themselves are seen through the evaluations (sensitivities.hpp).
                const auto fired = [&](double time, const std::vector<std::size_t>& flipping, const std::vector<double>& before) {
                    trackSensitivities([&](SensitivityTracker& tracker) { tracker.eventFired(time, flipping, before); });
                };
                const auto nothing = [](double, double, const Values&) {};
                const auto noStages = [](double, double, double, const Values&, const std::vector<const Values*>&) {};
                SensitivityStepEvents<std::remove_reference_t<decltype(*switching)>, decltype(fired), decltype(nothing), decltype(noStages)>
                    events{*switching, fired, nothing, noStages};
                integrators::rungeKutta4GlobalStepWithEvents(currentTime, synchronizationStep, steps, reached, wholeModel.integrated, events,
                    evaluateRungeKutta);
            } else if (switching) {
                withSwitching([&](auto& events) {
                    integrators::rungeKutta4GlobalStepWithEvents(currentTime, synchronizationStep, steps, reached, wholeModel.integrated, events,
                        evaluateRungeKutta);
                });
            } else {
                integrators::rungeKutta4GlobalStep(currentTime, synchronizationStep, steps, reached, wholeModel.integrated, evaluateRungeKutta);
            }
        } else {
            // Version 2 programs with memory advance after every accepted step (docs/proposals/programSdkV2.md): the global step is taken
            // as its internal steps one at a time, the same arithmetic in the same order (each step starts at currentTime + i h with h
            // the global step over `steps`), with advance() between them, reading the states each step reached.
            const auto internal = synchronizationStep / static_cast<double>(std::max<std::size_t>(1, steps));
            for (std::size_t step = 0; step < std::max<std::size_t>(1, steps); ++step) {
                const double start = currentTime + static_cast<double>(step) * internal;
                const auto evaluateStep = [&](std::size_t, std::size_t stage, double time, const Values& stageStates, Values& derivatives) {
                    evaluateRungeKutta(step, stage, time, stageStates, derivatives);
                };
                if (switching && sensitivityTracker) {
                    // Each event's jump, as without programs (nodes with events are the only programs a followed run advances here).
                    const auto fired = [&](double time, const std::vector<std::size_t>& flipping, const std::vector<double>& before) {
                        trackSensitivities([&](SensitivityTracker& tracker) { tracker.eventFired(time, flipping, before); });
                    };
                    const auto nothing = [](double, double, const Values&) {};
                    const auto noStages = [](double, double, double, const Values&, const std::vector<const Values*>&) {};
                    if (exchangeEvents) {
                        // The try that ended on the event differentiated before the instant changes the FMUs (their event updates).
                        const auto firedBeforeInstant = [&](double time, const std::vector<std::size_t>& flipping, const std::vector<double>& before) {
                            trackSensitivities([&](SensitivityTracker& tracker) {
                                tracker.eventFired(time, flipping, before);
                                tracker.rungeKutta4EventAt(time);
                            });
                        };
                        withSwitching([&](auto& inner) {
                            SensitivityStepEvents<std::remove_reference_t<decltype(inner)>, decltype(firedBeforeInstant), decltype(nothing), decltype(noStages)>
                                events{inner, firedBeforeInstant, nothing, noStages};
                            integrators::rungeKutta4GlobalStepWithEvents(start, internal, 1, reached, wholeModel.integrated, events, evaluateStep);
                        });
                    } else {
                        SensitivityStepEvents<std::remove_reference_t<decltype(*switching)>, decltype(fired), decltype(nothing), decltype(noStages)>
                            events{*switching, fired, nothing, noStages};
                        integrators::rungeKutta4GlobalStepWithEvents(start, internal, 1, reached, wholeModel.integrated, events, evaluateStep);
                    }
                } else if (switching) {
                    withSwitching([&](auto& events) {
                        integrators::rungeKutta4GlobalStepWithEvents(start, internal, 1, reached, wholeModel.integrated, events, evaluateStep);
                    });
                }
                else integrators::rungeKutta4GlobalStep(start, internal, 1, reached, wholeModel.integrated, evaluateStep);
                const double end = step + 1 == std::max<std::size_t>(1, steps) ? elapsed : currentTime + static_cast<double>(step + 1) * internal;
                if (executionPlan.indexReduction) {
                    trackSensitivities([&](SensitivityTracker& tracker) { tracker.endWholeModelStep(end, reached); });
                    projectDerived(end, reached);
                }
                advancePlanPrograms(executionPlan, acceptedStageValues(reached, end), runControl.parameterValues, runControl.activeSchedules, end, internal, false,
                    providerRuntime.get(), stageNodeMask);
            }
        }
    }
    callContext = {};
    exchangeJumped = false;
    trackSensitivities([&](SensitivityTracker& tracker) { tracker.endWholeModelStep(elapsed, reached); });
    // The events located this global step: each instant counted once, however many conditions changed at it; the first thousand kept
    // for the result, each with its condition. A global step that reached the limit is said once, as a finding.
    if (switching) {
        double last = std::numeric_limits<double>::quiet_NaN();
        for (const auto& [time, condition] : switching->fired) {
            if (!(time == last)) ++eventInstants;
            last = time;
            if (!eventPlan.shared && eventList.size() < 1000) eventList.emplace_back(time, condition);
        }
        // Functions shared by array members: each batch's changes as the expanded model's functions, in its order (ascending in a batch).
        if (eventPlan.shared && eventList.size() < 1000) {
            const auto& fired = switching->fired;
            std::vector<std::size_t> bounds(firedSegments.begin(), firedSegments.end());
            bounds.push_back(0);
            bounds.push_back(fired.size());
            std::sort(bounds.begin(), bounds.end());
            bounds.erase(std::unique(bounds.begin(), bounds.end()), bounds.end());
            std::vector<std::size_t> flat;
            for (std::size_t bound = 0; bound + 1 < bounds.size() && eventList.size() < 1000; ++bound) {
                for (auto at = bounds[bound]; at < bounds[bound + 1] && eventList.size() < 1000;) {
                    auto stop = at;
                    flat.clear();
                    while (stop < bounds[bound + 1] && fired[stop].first == fired[at].first) {
                        const auto function = fired[stop++].second;
                        if (function >= planFunctions) flat.push_back(eventPlan.flatFunctionCount() + function - planFunctions);
                        else eventPlan.appendFlatFunctions(function, flat);
                    }
                    std::sort(flat.begin(), flat.end());
                    for (std::size_t index = 0; index < flat.size() && eventList.size() < 1000; ++index) eventList.emplace_back(fired[at].first, flat[index]);
                    at = stop;
                }
            }
        }
        firedSegments.clear();
        switching->fired.clear();
        if (hasAnyWholeResets() && switching->chattering && resetsThisGlobalStep) {
            throwZeno(mostFiredResetThisStep(), elapsed);
        }
        if (switching->chattering && !chatteringReported) {
            chatteringReported = true;
            DuringRunStabilityFinding finding;
            finding.code = "eventsChattering";
            finding.globalTime = currentTime;
            std::ostringstream message;
            finding.arguments.number("changes", static_cast<double>(switching->limit)).number("time", currentTime);
            message << "Switching conditions changed " << switching->limit << " times within one step starting at " << currentTime
                    << " s, so the rest of that step read them as they stood at each internal step's start instead of locating each change. "
                    << "A condition that switches back and forth this fast (a diode or friction at zero, a threshold without hysteresis) "
                    << "makes the result depend on the step; a band between switching on and off, or a smooth transition, avoids it.";
            finding.message = message.str();
            stabilityFindings.push_back(std::move(finding));
        }
        if (fmuChatterTaken && !fmuChatterReported) {
            fmuChatterReported = true;
            DuringRunStabilityFinding finding;
            finding.code = "modelExchangeEventsChattering";
            finding.globalTime = currentTime;
            finding.arguments.number("time", currentTime);
            std::ostringstream message;
            message << "In the step starting at " << currentTime << " s, while the switching conditions chattered, FMUs integrated by Konjugate "
                    << "whose event indicators had changed sign took their events at the start of the internal step that found the change, "
                    << "not where it happened, so those events are late by up to an internal step.";
            finding.message = message.str();
            stabilityFindings.push_back(std::move(finding));
        }
    }
    for (std::size_t position = 0; position < wholeModel.steppedNodes.size(); ++position) {
        const auto index = wholeModel.steppedNodes[position];
        const auto& node = executionPlan.nodes[index];
        for (std::size_t stateIndex = 0; stateIndex < node.stateIndexes.size(); ++stateIndex) {
            reached[node.stateIndexes[stateIndex]] = stepped[position].states.at(stateIndex);
        }
        auto& metrics = nodeMetrics[index];
        metrics.executedSubsteps += node.substeps;
        metrics.evaluatedContributions += node.substeps * (node.contributions.size() + node.algebraicTasks.size());
        metrics.computeNanoseconds += stepped[position].computeNanoseconds;
    }
    ++wholeModelSteps;
    wholeModelTakenSteps += takenSteps;
    // What the stepped nodes measured themselves, left out of the stretch's time shared among the others (closeTimedStretch).
    if (!timesNodes) for (const auto& result : stepped) timedStretchSteppedNanoseconds += result.computeNanoseconds;
    states = std::move(reached);
    currentTime = elapsed;
    afterGlobalStep(currentTime, synchronizationStep);
    checkFittedRanges(currentTime);
    if (!stabilityMonitoredNodeIds.empty()) {
        auto newFindings = stabilityMonitor->observeGlobalStep(states, currentTime);
        stabilityFindings.insert(stabilityFindings.end(),
            std::make_move_iterator(newFindings.begin()), std::make_move_iterator(newFindings.end()));
    }
}

// Real-time and limited-ratio pacing, against a deadline: the step ending at simulated time t is due at the anchor's
// wall-clock moment plus (t - the anchor's simulated time) / ratio, and the step waits until then, reading commands
// meanwhile. A wait that wakes late (a busy or throttled machine, whose timers can fire tens of milliseconds late) is
// made up by the steps after it not waiting, so the run keeps to the clock. Pacing each step by its own share of wall
// time, as before, lost every late wake-up for good: on a throttled macOS virtual machine a 3 s real-time run of 10 ms
// steps took 27 s. A run that falls more than a quarter of a second behind (its steps cost more than the pace allows,
// or the process was stopped) is not raced to catch up: the anchor moves to now, so it carries on at the pace from there.
void Simulation::paceStep(std::chrono::steady_clock::time_point wallStepStarted, double stepStartTime, double stepEndTime) {
    constexpr auto mostBehind = std::chrono::milliseconds(250);
    while (pacing.mode != PacingMode::fastest) {
        if (!pacingAnchor || pacingAnchor->mode != pacing.mode || pacingAnchor->ratio != pacing.ratio) {
            pacingAnchor = PacingAnchor{pacingAnchor || wallStepStarted == std::chrono::steady_clock::time_point{} ? std::chrono::steady_clock::now() : wallStepStarted,
                stepStartTime, pacing.mode, pacing.ratio};
        }
        const auto due = pacingAnchor->wall + std::chrono::duration_cast<std::chrono::steady_clock::duration>(
            std::chrono::duration<double>((stepEndTime - pacingAnchor->simulationTime) / pacing.ratio));
        const auto now = std::chrono::steady_clock::now();
        if (now >= due) {
            if (now - due > mostBehind) pacingAnchor = PacingAnchor{now, stepEndTime, pacing.mode, pacing.ratio};
            break;
        }
        pacingWait(std::min(std::chrono::duration_cast<std::chrono::milliseconds>(due - now), std::chrono::milliseconds(20)));
        refreshRunControl(true);
        pacing = runControl.pacing;
        if (runControl.executionState != RunState::running) break;
    }
    if (pacing.mode == PacingMode::fastest) pacingAnchor.reset();
}

// At an output boundary (and at the last step): the sample, a checkpoint, and now and then the result file.
void Simulation::recordStepOutput(std::size_t step, double elapsed) {
    if (!((step + 1) % static_cast<std::size_t>(outputSteps) == 0 || step + 1 == steps)) return;
    closeTimedStretch();
    recordSample(elapsed);
    const auto publicationTime = std::chrono::steady_clock::now();
    const auto interval = std::max<std::chrono::steady_clock::duration>(std::chrono::milliseconds(250), 10 * lastPublicationCost);
    if (step + 1 == steps || publicationTime - lastPublishedAt >= interval) {
        writeResult(step + 1 == steps ? "completed" : "running", elapsed, step + 1 == steps);
        lastPublishedAt = publicationTime;
        lastPublicationCost = std::chrono::steady_clock::now() - publicationTime;
    }
}

// Which checkpoint of a session a time is: the number of checkpoint intervals since the session began, if it is a whole number.
long long Simulation::checkpointKey(double time) const {
    const auto intervals = (time - sessionOrigin) / checkpointInterval;
    const auto rounded = std::round(intervals);
    if (!std::isfinite(intervals) || std::abs(intervals - rounded) > 1e-9 * std::max(1.0, std::abs(rounded))) return -1;
    return static_cast<long long>(rounded);
}

KONJUGATE_HOT_PATH void Simulation::updateStates(double time, bool afterStep, double stepSize) {
    // What the settling reads that the step's end changes: kept after a step, or the first time; put back to settle again at the instant.
    const bool again = !afterStep && !settledFromIndexes.empty() && settledFrom.size() == settledFromIndexes.size();
    Values kept;
    if (!settledFromIndexes.empty()) {
        if (!again) settledFrom.resize(settledFromIndexes.size());
        kept.resize(settledFromIndexes.size());
        for (std::size_t index = 0; index < settledFromIndexes.size(); ++index) {
            auto& state = states.at(settledFromIndexes[index]);
            kept[index] = state;
            if (again) state = settledFrom[index];
            else settledFrom[index] = state;
        }
    }
    const auto before = sensitivityTracker ? states : Values{};
    const auto outcome = applyUpdates(executionPlan, states, runControl.parameterValues, runControl.activeSchedules, time, afterStep, stepSize, providerRuntime.get(),
        &updateRingStatistics);
    // The Updates' sensitivities, set as the phase set them (sensitivities.hpp).
    trackSensitivities([&](SensitivityTracker& tracker) {
        tracker.afterUpdates(before, states, time, afterStep, runControl.parameterValues, runControl.activeSchedules);
    });
    // A program's values a step after what it reads are not the settling's to set: they stay as they were.
    if (again) {
        for (std::size_t index = 0; index < settledFromIndexes.size(); ++index) {
            if (!std::binary_search(executionPlan.settleStateIndexes.begin(), executionPlan.settleStateIndexes.end(), settledFromIndexes[index])) {
                states.at(settledFromIndexes[index]) = kept[index];
            }
        }
    }
    if (outcome.ringsUnsettled && !ringsUnsettled) {
        std::cerr << "warning: a ring of Updates that settle within the step did not settle within its limit at " << time
                  << " s; its values are those of the last sweep.\n";
    }
    ringsUnsettled += outcome.ringsUnsettled;
    for (const auto& ring : outcome.unsettledRings) {
        const auto& group = executionPlan.settleGroups.at(ring.group);
        const auto label = [&](EntityId stateId) {
            const auto found = stateLabels.find(stateId);
            return found != stateLabels.end() && !found->second.empty() ? found->second : "state " + std::to_string(stateId);
        };
        const auto changedState = executionPlan.stateIds.at(ring.stateIndex);
        auto [record, first] = unsettledRingRecords.try_emplace(ring.group);
        if (first) {
            DuringRunStabilityFinding finding;
            finding.stateId = changedState;
            finding.nodeId = executionPlan.stateNodes.count(changedState) ? executionPlan.stateNodes.at(changedState) : 0;
            finding.code = "ringDidNotSettle";
            finding.globalTime = time;
            record->second.finding = stabilityFindings.size();
            stabilityFindings.push_back(finding);
        }
        auto& kept = record->second;
        ++kept.times;
        if (!(ring.change <= kept.largestChange)) { kept.largestChange = ring.change; kept.largestState = changedState; }
        // The states the ring sets, in the order they are first set, named as the canvas names them.
        std::vector<EntityId> ringStates;
        for (const auto stepIndex : group.steps) {
            const auto stateId = executionPlan.stateIds.at(executionPlan.updateSteps.at(stepIndex).writes);
            if (std::find(ringStates.begin(), ringStates.end(), stateId) == ringStates.end()) ringStates.push_back(stateId);
        }
        std::string names;
        const std::size_t shown = std::min<std::size_t>(ringStates.size(), 6);
        // Its arguments as its sentence: the states it names (at most six) and how many, the sweeps, the largest change and where, the steps.
        MessageArguments arguments;
        for (std::size_t index = 0; index < shown; ++index) arguments.entity("states", "state", std::to_string(ringStates[index]), label(ringStates[index]));
        // A ring solved at once by Newton says so (variant "solved", or "singular" when its matrix could not be factorised): its tries are
        // Newton's, at most 50 or its limit.
        const auto tries = ring.solved ? std::min<std::size_t>(group.limit, 50) : group.limit;
        arguments.number("statesCount", static_cast<double>(ringStates.size())).number("sweeps", static_cast<double>(tries))
            .number("change", kept.largestChange).entity("changedState", "state", std::to_string(kept.largestState), label(kept.largestState))
            .number("steps", static_cast<double>(kept.times));
        if (ring.solved) arguments.variant(ring.singular ? "singular" : "solved");
        for (std::size_t index = 0; index < shown; ++index) {
            if (index) names += index + 1 == shown && shown == ringStates.size() ? " and " : ", ";
            names += label(ringStates[index]);
        }
        if (shown < ringStates.size()) names += " and " + std::to_string(ringStates.size() - shown) + " more";
        std::ostringstream message;
        if (ring.solved && ring.singular) {
            message << "A ring of values solved at once within the step (" << names << ") could not be solved: its equations do not decide "
                    << "its values there, in " << kept.times << (kept.times == 1 ? " step" : " steps") << " of the run. The run carried on "
                    << "with the values it had. Check that each value in the ring depends on the others, or let its nodes sweep the ring instead.";
        } else if (ring.solved) {
            message << "A ring of values solved at once within the step (" << names << ") was still changing after " << tries
                    << (tries == 1 ? " try" : " tries") << ", by up to " << kept.largestChange << " in " << label(kept.largestState)
                    << ", in " << kept.times << (kept.times == 1 ? " step" : " steps") << " of the run. The run carried on with the last "
                    << "try's values. The ring may have no settled value here.";
        } else {
            message << "A ring of values settled within the step (" << names << ") was still changing after " << group.limit
                    << (group.limit == 1 ? " sweep" : " sweeps") << ", by up to " << kept.largestChange << " in " << label(kept.largestState)
                    << ", in " << kept.times << (kept.times == 1 ? " step" : " steps") << " of the run. The run carried on with the last "
                    << "sweep's values. The ring may have no settled value; if it settles slowly, give its nodes more sweeps, or let them "
                    << "update once per step, so the ring goes round once a step.";
        }
        stabilityFindings.at(kept.finding).message = message.str();
        stabilityFindings.at(kept.finding).arguments = std::move(arguments);
    }
}

// The algebraic states set again for the instant, as a run does when it starts or resumes from a checkpoint.
void Simulation::settleAt(double time) {
    updateStates(time, false, globalTimeStep);
}

void Simulation::restoreProviderStates(const std::vector<std::pair<EntityId, std::vector<std::byte>>>& providerStates) {
    for (const auto& [nodeId, payload] : providerStates) {
        const auto node = std::find_if(executionPlan.nodes.begin(), executionPlan.nodes.end(),
            [&](const auto& candidate) { return candidate.nodeId == nodeId; });
        if (node == executionPlan.nodes.end() || !node->nodeProvider || node->nodeProvider->programVersion == 2) {
            throw std::runtime_error("A saved provider state names a node with no provider.");
        }
        providerRuntime->requestNodeRestore(*node->nodeProvider, payload);
    }
    // The FMUs' nominals as of the state restored are read again before the next step (stage 4).
    if (!providerStates.empty()) fmuNominalsRead = false;
}

// Steps to `time` and holds there: a whole number of steps after the time the session was last restored to, counted from that
// time (so a step ends at that time plus n steps, exactly as a run started there would have it). On the way, the reported
// states' samples are sent at every output time, and a checkpoint is kept at every checkpoint time.
void Simulation::startRecord(const protocol::StartRecord& command) {
    if (record) flushRecord(true);
    recordFailure.clear();
    protocol::ResultRunHeader header;
    header.set_result_version(3);
    header.set_run_uuid(createUuid());
    *header.mutable_streams() = command.streams();
    const std::string path(command.path());
    record.emplace(std::filesystem::path(std::u8string(path.begin(), path.end())), header);
}

void Simulation::recordSamples(const protocol::RecordSamples& command) {
    if (!record) throw std::runtime_error(recordFailure.empty() ? "The session keeps no record." : recordFailure);
    const auto columns = record->columnsOf(command.stream());
    if (!columns || static_cast<std::size_t>(command.values_size()) != columns * static_cast<std::size_t>(command.times_size())) {
        throw std::runtime_error("The record has no such stream, or it has another number of columns.");
    }
    for (int sample = 0; sample < command.times_size(); ++sample) {
        record->addTo(command.stream(), command.times(sample), command.values().data() + static_cast<std::size_t>(sample) * columns, columns);
    }
}

void Simulation::flushRecord(bool finish) {
    if (!record) {
        if (!recordFailure.empty()) throw std::runtime_error(recordFailure);
        return;
    }
    if (!finish) {
        record->flush();
        return;
    }
    protocol::ResultFile note;
    note.set_result_version(3);
    note.set_metadata_json("{\"resultVersion\":3}");
    record->finish(note);
    record.reset();
}

std::uint32_t Simulation::advanceTo(double time, bool takeCheckpoints, std::uint32_t recordStream) {
    if (!record && !recordFailure.empty()) recordStream = 0;
    if (recordStream && (!record || record->columnsOf(recordStream) != reportedIndexes.size())) {
        throw std::runtime_error("The record has no stream for the reported states.");
    }
    std::vector<double> recorded(recordStream ? reportedIndexes.size() : 0);
    const auto stepsTarget = (time - baseTime) / globalTimeStep;
    const auto rounded = std::round(stepsTarget);
    if (!std::isfinite(time) || std::abs(stepsTarget - rounded) > 1e-9 * std::max(1.0, std::abs(rounded))) {
        throw std::runtime_error("A session advances by whole time steps from the time it was last restored to.");
    }
    const auto targetSteps = static_cast<long long>(rounded);
    if (targetSteps < stepsSinceBase) throw std::runtime_error("A session cannot advance to a time before the one it is at.");
    protocol::EngineEvent event;
    event.set_protocol_version(1);
    auto* batch = event.mutable_sample_batch();
    batch->set_state_count(static_cast<std::uint32_t>(reportedIndexes.size()));
    const auto flush = [&] {
        if (!batch->times_size()) return;
        writeFramedEvent(*eventStream, event);
        batch->clear_times();
        batch->clear_values();
    };
    std::uint32_t taken = 0;
    // The stretch's time is closed however the advance ends, so that no wait for the next command is counted.
    struct CloseStretch {
        Simulation& simulation;
        ~CloseStretch() { simulation.closeTimedStretch(); }
    } closeStretch{*this};
    while (stepsSinceBase < targetSteps) {
        startFollowing(stepTimeAfter(baseTime, stepsSinceBase), stepTimeAfter(baseTime, stepsSinceBase + 1));
        settleIfParametersChanged();
        const double elapsed = stepTimeAfter(baseTime, stepsSinceBase + 1);
        integrateStep(stepCounter++, globalTimeStep, elapsed);
        ++stepsSinceBase;
        followStates(elapsed);
        if (stepsSinceBase % outputSteps == 0) {
            closeTimedStretch();
            batch->add_times(elapsed);
            for (const auto index : reportedIndexes) batch->add_values(states[index]);
            if (recordStream && record) {
                for (std::size_t place = 0; place < reportedIndexes.size(); ++place) recorded[place] = states[reportedIndexes[place]];
                try {
                    record->addTo(recordStream, elapsed, recorded.data(), recorded.size());
                } catch (const std::exception& error) {
                    recordFailure = error.what();
                    record.reset();
                }
            }
            if (batch->times_size() >= 4096) flush();
        }
        if (const auto key = takeCheckpoints ? checkpointKey(elapsed) : -1; key >= 0) {
            closeTimedStretch();
            sessionCheckpoints[key] = makeCheckpoint(elapsed);
            ++taken;
        }
    }
    flush();
    return taken;
}

// Back to the checkpoint kept at `time`, with the listed states replaced, and the algebraic states set again. Everything is
// checked before anything is changed, so a refused restore leaves the session where it was.
const ProviderCheckpointStates& Simulation::restoreCheckpoint(const protocol::RestoreCheckpoint& command) {
    const auto key = checkpointKey(command.time());
    const auto found = key >= 0 ? sessionCheckpoints.find(key) : sessionCheckpoints.end();
    if (found == sessionCheckpoints.end()) {
        std::ostringstream message;
        message << std::setprecision(17) << "No checkpoint is kept at " << command.time() << " s.";
        throw std::runtime_error(message.str());
    }
    std::vector<std::pair<std::size_t, double>> overrides;
    for (const auto& item : command.overrides()) {
        const auto stateIndex = executionPlan.stateIndexes.find(item.state_id());
        if (stateIndex == executionPlan.stateIndexes.end()) throw std::runtime_error("A state to set is not in the model.");
        if (algebraicIndexes.contains(stateIndex->second)) {
            throw std::runtime_error("State " + std::to_string(item.state_id()) + " is computed by the model from other states, so it cannot be set.");
        }
        // An algebraic state is found, not set (docs/proposals/algebraicConstraints.md, Checkpoints): its override is refused by name.
        if (std::binary_search(executionPlan.constraintStates.begin(), executionPlan.constraintStates.end(), stateIndex->second)) {
            const auto name = constraintStateLabel(executionPlan, stateIndex->second);
            throw CodedError("algebraicStateOverride", name + " is found at every instant, so a restore cannot set it; set the states it depends on instead.",
                MessageArguments().text("state", name));
        }
        if (!std::isfinite(item.value())) throw std::runtime_error("A state can only be set to a finite number.");
        overrides.emplace_back(stateIndex->second, item.value());
    }
    const auto& checkpoint = found->second;
    refuseRestoreWithoutProgramState();
    const auto before = makeCheckpoint(currentTime);
    const auto beforeBase = baseTime;
    const auto beforeSteps = stepsSinceBase;
    try {
        states = checkpoint.states;
        settledFrom = checkpoint.settledFrom;
        restoreProviderStates(checkpoint.providerStates);
        if (providerRuntime) providerRuntime->restoreProgramMemory(checkpoint.programMemory, nullptr);
        // Back at a checkpoint as it was, the controller carries on as it did, the conditions latched as they were; with states replaced it
        // starts afresh (Hairer's initial step), the conditions read again at the next step.
        resetSolverState(overrides.empty() ? checkpoint.solverState : std::string());
        // With states replaced, the conditions are read again from the restored point, starting from the latches the checkpoint holds, never
        // from those of wherever the session was before (resetSolverState leaves them): the result is the same whatever the session did since.
        if (!overrides.empty() && switching) {
            auto latches = recordedLatches(checkpoint.solverState);
            if (latches.size() == switching->latches.size()) switching->latches = std::move(latches);
        }
        // A ring of outputs worked out at the stages keeps the values the checkpoint holds, solving nothing: back at it as it was, its next
        // solves start where the uninterrupted run's did (kept with the checkpoint's latches, as that run kept them), and with states replaced
        // the restore's solve starts from them, never from the session's latest point.
        if (executionPlan.instantSystem) {
            acceptInstantSystem(executionPlan, states, runControl.parameterValues, runControl.activeSchedules, checkpoint.time, providerRuntime.get(),
                InstantSolve::jump, false, overrides.empty() ? instantLatches() : nullptr);
        }
        for (const auto& [index, value] : overrides) {
            states[index] = value;
            const auto at = std::lower_bound(settledFromIndexes.begin(), settledFromIndexes.end(), index);
            if (at != settledFromIndexes.end() && *at == index && !settledFrom.empty()) settledFrom[static_cast<std::size_t>(at - settledFromIndexes.begin())] = value;
        }
        // States replaced are an external event for every FMU integrated by Konjugate: it takes them in event mode (docs/proposals/modelExchange.md).
        if (!overrides.empty()) applyRestoreEvent(checkpoint.time);
        else takeFmuChangesSinceCheckpoint(checkpoint.time);
        // Without FMUs to take that event, algebraic states found again from the states replaced, as after any jump, with the conditions as
        // they hold there (the next step reads them afresh).
        if (!overrides.empty() && eventNodes.empty() && executionPlan.instantSystem) {
            // The states replaced are measured: the projection onto derived conditions moves the others, never them.
            std::vector<unsigned char> measured(states.size(), 0);
            for (const auto& [index, value] : overrides) measured[index] = 1;
            if (executionPlan.instantSystem->implicit) resolveConstraintsAfterJump(checkpoint.time, states, false, &measured);
            else acceptStageValues(states, checkpoint.time, InstantSolve::jump);
        }
    } catch (...) {
        putBack(before, beforeBase, beforeSteps);
        throw;
    }
    currentTime = checkpoint.time;
    baseTime = checkpoint.time;
    stepsSinceBase = 0;
    settleAt(currentTime);
    stepExecutor->restore(states);
    return checkpoint.providerStates;
}

void Simulation::putBack(const Checkpoint& before, double base, long long steps) {
    try {
        states = before.states;
        settledFrom = before.settledFrom;
        restoreProviderStates(before.providerStates);
        if (providerRuntime) providerRuntime->restoreProgramMemory(before.programMemory, nullptr);
        resetSolverState(before.solverState);
        if (executionPlan.instantSystem) {
            acceptInstantSystem(executionPlan, states, runControl.parameterValues, runControl.activeSchedules, before.time, providerRuntime.get(),
                InstantSolve::jump, false, instantLatches());
        }
        currentTime = before.time;
        baseTime = base;
        stepsSinceBase = steps;
        settleAt(currentTime);
        stepExecutor->restore(states);
    } catch (...) {
        // Putting back what was kept a moment ago does not fail; if it did, the restore's own failure is still what is said.
    }
}

// The whole state from the message: how a session is carried on in a new engine.
ProviderCheckpointStates Simulation::restoreState(const protocol::RestoreState& command) {
    if (static_cast<std::size_t>(command.values_size()) != states.size()) throw std::runtime_error("The state to restore does not match the model's states.");
    for (const auto value : command.values()) {
        if (!std::isfinite(value)) throw std::runtime_error("A state can only be set to a finite number.");
    }
    if (!std::isfinite(command.time())) throw std::runtime_error("The time to restore to must be finite.");
    refuseRestoreWithoutProgramState();
    const auto providerNodes = std::count_if(executionPlan.nodes.begin(), executionPlan.nodes.end(),
        [](const auto& node) { return node.nodeProvider.has_value() && node.nodeProvider->programVersion != 2; });
    if (command.provider_states_size() != providerNodes) throw std::runtime_error("The state to restore needs the saved state of every node provider.");
    std::vector<std::pair<EntityId, std::vector<std::byte>>> providerStates;
    for (const auto& item : command.provider_states()) {
        const auto* bytes = reinterpret_cast<const std::byte*>(item.payload().data());
        providerStates.emplace_back(item.node_id(), std::vector<std::byte>(bytes, bytes + item.payload().size()));
    }
    const auto before = makeCheckpoint(currentTime);
    const auto beforeBase = baseTime;
    const auto beforeSteps = stepsSinceBase;
    try {
        const auto& stateIds = executionPlan.stateIds;
        for (std::size_t index = 0; index < stateIds.size(); ++index) states[executionPlan.stateIndexes.at(stateIds[index])] = command.values(static_cast<int>(index));
        restoreProviderStates(providerStates);
        // Version 2 programs' memory, field by field by name; a state saved before a program had memory leaves it as it is.
        if (providerRuntime && command.program_memory_size()) {
            std::vector<ProgramMemoryState> memory;
            for (const auto& item : command.program_memory()) memory.push_back(decodeProgramMemory(item));
            providerRuntime->restoreProgramMemory(memory, nullptr);
        }
        resetSolverState();
        // A ring of outputs worked out at the stages keeps the values the message gives, as a checkpoint's. So do algebraic states the message
        // gives consistent (a state read from this session and given back, which then runs on to the bit); ones it gives inconsistent (an
        // algebraic state set by hand, or the states it depends on changed) are found again from the others, by the start's damped Newton from
        // the values given (docs/proposals/algebraicConstraints.md, Checkpoints, continue, the live session and the twin). Consistent means
        // that solving moves no algebraic state by more than the square root of the machine epsilon, relative.
        if (executionPlan.instantSystem) {
            const auto keep = [&](bool solve) {
                acceptInstantSystem(executionPlan, states, runControl.parameterValues, runControl.activeSchedules, command.time(), providerRuntime.get(),
                    InstantSolve::jump, solve);
            };
            if (executionPlan.instantSystem->implicit) {
                // Onto the derived conditions first (index reduction): a state given back off them (a position set by hand) is moved the
                // least distance, as after a jump; one read from a session is on them already and stays to the bit.
                projectDerived(command.time(), states);
                const auto given = states;
                // The trial solve starts from the values given, not from the session's kept point: a consistent state on another root (a
                // linkage in its other assembly, a loop between FMU outputs with two solutions) stays on it. Every block it solves: the algebraic
                // states' and the FMU loops' alike.
                auto& system = *executionPlan.instantSystem;
                for (std::size_t block = 0; block < system.blocks.size(); ++block) {
                    if (system.blocks[block].newton) system.kept[block].ready = false;
                }
                keep(true);
                const bool moved = std::any_of(executionPlan.constraintStates.begin(), executionPlan.constraintStates.end(), [&](std::size_t state) {
                    return std::abs(states[state] - given[state]) > 1.4901161193847656e-08 * std::max(1.0, std::abs(given[state]));
                });
                if (!moved) {
                    states = given;
                    keep(false);
                }
            } else {
                keep(false);
            }
        }
    } catch (...) {
        putBack(before, beforeBase, beforeSteps);
        throw;
    }
    // The message says only the values, so the Updates settle from those.
    settledFrom.clear();
    currentTime = command.time();
    baseTime = command.time();
    stepsSinceBase = 0;
    settleAt(currentTime);
    stepExecutor->restore(states);
    return providerStates;
}

// Forgets the checkpoints from before `time`, and every input reading from before it but the last, which still holds at it.
void Simulation::retainFrom(double time) {
    std::erase_if(sessionCheckpoints, [&](const auto& entry) { return entry.second.time < time - 1e-9 * std::max(1.0, std::abs(time)); });
    for (auto& schedule : runControl.activeSchedules) {
        if (!schedule.input || schedule.samples.size() < 2) continue;
        const auto firstKept = std::upper_bound(schedule.samples.begin(), schedule.samples.end(), time,
            [](double at, const auto& sample) { return at < sample.first; });
        if (firstKept - schedule.samples.begin() > 1) schedule.samples.erase(schedule.samples.begin(), firstKept - 1);
    }
}

void Simulation::appendInputSamples(const protocol::AppendInputSamples& command) {
    if (!command.parameter_id()) throw std::runtime_error("An input names no parameter.");
    std::vector<std::pair<double, double>> incoming;
    for (const auto& sample : command.samples()) {
        if (!std::isfinite(sample.time()) || !std::isfinite(sample.value())) throw std::runtime_error("An input reading must be a finite time and value.");
        if (!incoming.empty() && !(sample.time() > incoming.back().first)) throw std::runtime_error("Input readings must come in time order.");
        incoming.emplace_back(sample.time(), sample.value());
    }
    auto existing = std::find_if(runControl.activeSchedules.begin(), runControl.activeSchedules.end(),
        [&](const auto& schedule) { return schedule.input && schedule.parameterId == command.parameter_id(); });
    auto kept = existing == runControl.activeSchedules.end() ? std::vector<std::pair<double, double>>{} : existing->samples;
    if (command.replace()) std::erase_if(kept, [&](const auto& sample) { return sample.first >= command.replace_from(); });
    if (!kept.empty() && !incoming.empty() && !(incoming.front().first > kept.back().first)) {
        throw std::runtime_error("Input readings must come in time order; a corrected reading is sent with replace.");
    }
    kept.insert(kept.end(), incoming.begin(), incoming.end());
    if (command.follow_state_id() && executionPlan.stateIndexes.find(command.follow_state_id()) == executionPlan.stateIndexes.end()) {
        throw std::runtime_error("An input follows a state that is not in the model.");
    }
    if (command.follow_state_id() && !std::isfinite(command.follow_from())) throw std::runtime_error("An input follows a state from a finite time.");
    if (command.follow_state_id() && command.follow_bounded() && !(command.follow_minimum() <= command.follow_maximum())) {
        throw std::runtime_error("An input follows a state within limits whose minimum is at most its maximum.");
    }
    const double followMinimum = command.follow_bounded() ? command.follow_minimum() : -std::numeric_limits<double>::infinity();
    const double followMaximum = command.follow_bounded() ? command.follow_maximum() : std::numeric_limits<double>::infinity();
    if (existing == runControl.activeSchedules.end()) {
        if (kept.empty()) return;
        ParameterSchedule schedule;
        schedule.parameterId = command.parameter_id();
        schedule.mode = ParameterSchedule::Mode::piecewise;
        schedule.hold = true;
        schedule.input = true;
        schedule.startTime = kept.front().first;
        schedule.samples = std::move(kept);
        schedule.followStateId = command.follow_state_id();
        schedule.followFrom = command.follow_from();
        schedule.followMinimum = followMinimum;
        schedule.followMaximum = followMaximum;
        runControl.activeSchedules.push_back(std::move(schedule));
        return;
    }
    if (kept.empty()) {
        runControl.activeSchedules.erase(existing);
        return;
    }
    existing->samples = std::move(kept);
    existing->startTime = std::min(existing->startTime, existing->samples.front().first);
    existing->followStateId = command.follow_state_id();
    existing->followFrom = command.follow_from();
    existing->followMinimum = followMinimum;
    existing->followMaximum = followMaximum;
}

// A state an input follows starts from what the input was doing: before the step over followFrom (from `start` to `end`), the state
// is set to the input's value there, within its limits, so a controller's memory (a thermostat on or off) is the input's, in every
// pass over that time (a forecast from now, an estimator's member run on from its anchor). A state the model computes from others
// has no memory to set, and is left to the model.
void Simulation::startFollowing(double start, double end) {
    bool set = false;
    for (const auto& schedule : runControl.activeSchedules) {
        if (!schedule.input || !schedule.followStateId || schedule.samples.empty()) continue;
        const double tolerance = 1e-9 * std::max(1.0, std::abs(schedule.followFrom));
        if (!(start <= schedule.followFrom + tolerance && end > schedule.followFrom + tolerance)) continue;
        const auto index = executionPlan.stateIndexes.at(schedule.followStateId);
        if (algebraicIndexes.contains(index)) continue;
        states[index] = std::clamp(evaluateParameterSchedule(schedule, schedule.followFrom), schedule.followMinimum, schedule.followMaximum);
        set = true;
    }
    if (set) settleAt(start);
}

// Each input that follows a state past its followFrom takes the state's value at the end of this step as its next reading; what a
// step over these times added before (an earlier pass, before a restore) is dropped first, so the input is what this pass made it.
void Simulation::followStates(double time) {
    const auto tolerance = 1e-9 * std::max(1.0, std::abs(time));
    for (auto& schedule : runControl.activeSchedules) {
        if (!schedule.input || !schedule.followStateId || !(time > schedule.followFrom + tolerance)) continue;
        while (!schedule.samples.empty() && schedule.samples.back().first > schedule.followFrom + tolerance && schedule.samples.back().first >= time - tolerance) {
            schedule.samples.pop_back();
        }
        schedule.samples.emplace_back(time, std::clamp(states[executionPlan.stateIndexes.at(schedule.followStateId)], schedule.followMinimum, schedule.followMaximum));
    }
}

#ifndef __EMSCRIPTEN__
std::optional<protocol::EngineCommand> Simulation::waitForCommand() {
    std::unique_lock lock(controlInbox->mutex);
    controlInbox->ready.wait(lock, [&] { return !controlInbox->commands.empty() || controlInbox->ended || !controlInbox->error.empty(); });
    if (!controlInbox->error.empty()) throw std::runtime_error(controlInbox->error);
    if (controlInbox->commands.empty()) return std::nullopt;
    auto command = std::move(controlInbox->commands.front());
    controlInbox->commands.erase(controlInbox->commands.begin());
    return command;
}
#else
std::optional<protocol::EngineCommand> Simulation::waitForCommand() {
    throw std::runtime_error("The web edition has no engine session yet.");
}
#endif

void Simulation::reply(const protocol::EngineCommand& command, bool ok, const std::string& message, const ProviderCheckpointStates* restored,
                       std::uint64_t computeNanoseconds, std::uint32_t checkpointsTaken) {
    protocol::EngineEvent event;
    event.set_protocol_version(1);
    auto* answer = event.mutable_session_reply();
    answer->set_sequence(command.sequence());
    answer->set_ok(ok);
    answer->set_message(message);
    answer->set_time(currentTime);
    answer->set_compute_nanoseconds(computeNanoseconds);
    answer->set_checkpoints_taken(checkpointsTaken);
    if (restored) {
        for (const auto stateId : executionPlan.stateIds) answer->add_values(states[executionPlan.stateIndexes.at(stateId)]);
        for (const auto& [nodeId, payload] : *restored) {
            auto* saved = answer->add_provider_states();
            saved->set_node_id(nodeId);
            saved->set_payload(std::string(reinterpret_cast<const char*>(payload.data()), payload.size()));
        }
        // And every version 2 program's memory as restored, for the session log.
        if (providerRuntime) for (const auto& memory : providerRuntime->programMemory()) encodeProgramMemory(memory, *answer->add_program_memory());
    }
    writeFramedEvent(*eventStream, event);
}

// Answers commands, one at a time and in order, until the control stream closes. A command that cannot be carried out is
// answered with the reason and changes nothing, and the commands after it in the same batch are not carried out.
void Simulation::serveSession() {
    {
        protocol::EngineEvent event;
        event.set_protocol_version(1);
        auto* info = event.mutable_session_info();
        for (const auto stateId : executionPlan.stateIds) {
            if (algebraicIndexes.contains(executionPlan.stateIndexes.at(stateId))) info->add_algebraic_state_ids(stateId);
        }
        info->add_features("followState");
        info->add_features("record");
        writeFramedEvent(*eventStream, event);
    }
    std::uint64_t failedBatch = 0;
    while (const auto command = waitForCommand()) {
        if (command->batch() && command->batch() == failedBatch) {
            reply(*command, false, "Not carried out: an earlier command in the same batch failed.", nullptr, 0);
            continue;
        }
        const auto startedAt = std::chrono::steady_clock::now();
        const auto elapsedNanoseconds = [&] {
            return static_cast<std::uint64_t>(std::chrono::duration_cast<std::chrono::nanoseconds>(std::chrono::steady_clock::now() - startedAt).count());
        };
        try {
            if (command->has_advance_to()) {
                const auto taken = advanceTo(command->advance_to().time(), command->advance_to().take_checkpoints(), command->advance_to().record_stream());
                reply(*command, true, "", nullptr, elapsedNanoseconds(), taken);
            } else if (command->has_restore_checkpoint()) {
                const auto restored = restoreCheckpoint(command->restore_checkpoint());
                reply(*command, true, "", &restored, elapsedNanoseconds());
            } else if (command->has_restore_state()) {
                const auto restored = restoreState(command->restore_state());
                reply(*command, true, "", &restored, elapsedNanoseconds());
            } else {
                if (command->has_retain_checkpoints_from()) retainFrom(command->retain_checkpoints_from().time());
                else if (command->has_append_input_samples()) appendInputSamples(command->append_input_samples());
                else if (command->has_start_record()) startRecord(command->start_record());
                else if (command->has_record_samples()) recordSamples(command->record_samples());
                else if (command->has_flush_record()) flushRecord(command->flush_record().finish());
                else applyControlCommand(runControl, *command, currentTime);
                reply(*command, true, "", nullptr, elapsedNanoseconds());
            }
        } catch (const std::exception& error) {
            if (command->batch()) failedBatch = command->batch();
            reply(*command, false, error.what(), nullptr, elapsedNanoseconds());
        }
    }
    // The session is over: its record ends whole.
    try {
        flushRecord(true);
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
    }
}

}

namespace {

void runToEnd(Simulation& simulation) {
    simulation.writeResult("running", simulation.startTime);
    simulation.lastPublishedAt = std::chrono::steady_clock::now();
    const auto steps = simulation.steps;
    for (std::size_t step = 0; step < steps; ++step) {
        simulation.refreshRunControl();
        simulation.pacing = simulation.runControl.pacing;
        if (simulation.runControl.executionState == RunState::paused) {
            simulation.captureBoundary();
            simulation.writeResult("paused", simulation.currentTime);
            while (simulation.runControl.executionState == RunState::paused) {
                pacingWait(std::chrono::milliseconds(40));
                const auto changesBefore = simulation.runControl.interventions.size();
                simulation.refreshRunControl(true);
                // A value set while the run is held shows in the result at once, not only when it is resumed.
                if (simulation.runControl.interventions.size() != changesBefore) simulation.writeResult("paused", simulation.currentTime);
            }
            simulation.pacing = simulation.runControl.pacing;
            // The pause took wall time no step should be paced against: the pace starts again from here.
            simulation.pacingAnchor.reset();
            if (simulation.runControl.executionState == RunState::stopped) {
                simulation.writeResult("stopped", simulation.currentTime, true);
                return;
            }
            simulation.writeResult("running", simulation.currentTime);
        } else if (simulation.runControl.executionState == RunState::stopped) {
            simulation.captureBoundary();
            simulation.writeResult("stopped", simulation.currentTime, true);
            return;
        }
        simulation.settleIfParametersChanged();
        // The step's start on the wall clock, which only pacing reads: a run as fast as it goes does not look at the clock for it.
        const auto wallStepStarted = simulation.pacing.mode != PacingMode::fastest ? std::chrono::steady_clock::now() : std::chrono::steady_clock::time_point{};
        const auto synchronizationStep = simulation.wholeSteps || step + 1 < steps
            ? simulation.globalTimeStep
            : std::min(simulation.globalTimeStep, simulation.targetTime - simulation.stepTimeAfter(simulation.startTime, static_cast<long long>(step)));
        const auto elapsed = std::min(simulation.targetTime, simulation.stepTimeAfter(simulation.startTime, static_cast<long long>(step + 1)));
        simulation.integrateStep(step, synchronizationStep, elapsed);
        simulation.paceStep(wallStepStarted, elapsed - synchronizationStep, elapsed);
        simulation.recordStepOutput(step, elapsed);
    }
}

}

void runSimulation(const boost::property_tree::ptree& document,
                   const boost::property_tree::ptree& configuration,
                   const std::filesystem::path& outputPath,
                   std::istream* controlStream,
                   std::ostream* eventStream,
                   std::shared_ptr<const ExecutionPlan> plan,
                   SensitivityRequest* sensitivities) {
    Simulation simulation(document, configuration, outputPath, controlStream, eventStream, std::move(plan));
    if (sensitivities) simulation.startSensitivities(*sensitivities);
    try {
        runToEnd(simulation);
    } catch (...) {
        simulation.endFailed();
        throw;
    }
}

void runSession(const boost::property_tree::ptree& document,
                const boost::property_tree::ptree& configuration,
                std::istream* controlStream,
                std::ostream* eventStream,
                std::shared_ptr<const ExecutionPlan> plan) {
    if (!controlStream || !eventStream) throw std::runtime_error("A session needs its control and event streams.");
    Simulation simulation(document, configuration, {}, controlStream, eventStream, std::move(plan), true);
    simulation.serveSession();
}

}
