/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

#include <cstddef>
#include <cstdint>
#include <memory>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <unordered_map>
#include <utility>
#include <vector>

namespace konjugate::sdk::v1 {

struct ScalarPort {
    std::string key;
    std::string name;
    std::string unit;
};

struct RelationshipDescription {
    std::string providerId;
    std::string name;
    std::vector<ScalarPort> inputs;
    ScalarPort output;
};

struct NodeProviderDescription {
    std::string providerId;
    std::string name;
    std::vector<ScalarPort> inputs;
    std::vector<ScalarPort> outputs;
    // False for a program that cannot keep its state in a checkpoint (a solver whose state is gigabytes of fields on disk): the run goes
    // on, its checkpoints keep no state for it, and continuing, forking or extending from one is refused, naming its node
    // (docs/proposals/solverPlugins.md, recommendation 4).
    bool checkpoints = true;
    // False for a program whose outputs at a step are a function of that step's inputs alone, keeping nothing between steps but what its
    // last calculation gave: Make a fitted version... then runs it for one step a sample instead of until its outputs settle.
    bool remembers = true;
};

// A node program's settings (docs/proposals/solverPlugins.md, recommendation 2): what its node's `implementation.settings` holds, as a
// JSON object ("{}" when it has none), a file or folder setting already an absolute path. The same text programSettings() returns.
struct InitializationContext {
    std::uint64_t instanceId = 0;
    std::string settings = "{}";
};

// The settings of the program being made, readable in its constructor and describe() as well as initialize(), so its ports may follow
// them: set by Konjugate around each createNodeProvider() call, "{}" outside one or for a program with none.
inline std::string& programSettingsStorage() {
    thread_local std::string settings = "{}";
    return settings;
}
inline const std::string& programSettings() { return programSettingsStorage(); }

class InputView {
public:
    InputView(std::span<const double> values, std::span<const std::string_view> keys) noexcept
        : values_(values), keys_(keys) {}

    [[nodiscard]] std::size_t size() const noexcept { return values_.size(); }
    [[nodiscard]] double at(std::size_t index) const {
        if (index >= values_.size()) throw std::out_of_range("Relationship-provider input index is out of range.");
        return values_[index];
    }
    [[nodiscard]] double at(std::string_view key) const {
        for (std::size_t index = 0; index < keys_.size(); ++index) {
            if (keys_[index] == key) return values_[index];
        }
        throw std::out_of_range("Unknown relationship-provider input key.");
    }

private:
    std::span<const double> values_;
    std::span<const std::string_view> keys_;
};

struct EvaluationContext {
    double simulationTime = 0;
    double stepSize = 0;
    InputView inputs;
};

class OutputCollector {
public:
    void addGradient(double value) noexcept { gradient_ += value; }
    [[nodiscard]] double gradient() const noexcept { return gradient_; }

private:
    double gradient_ = 0;
};

class RelationshipProvider {
public:
    virtual ~RelationshipProvider() = default;
    [[nodiscard]] virtual RelationshipDescription describe() const = 0;
    virtual void initialize(const InitializationContext&) {}
    virtual void evaluate(const EvaluationContext&, OutputCollector&) = 0;
    virtual void shutdown() noexcept {}
};

class NodeOutputCollector {
public:
    // A key given again adds to its first gradient. A few keys are searched; past searchLimit_ they are found through an index, so a
    // provider with many outputs does not search them all for each one.
    void addGradient(std::string_view key, double value) {
        if (indexes_.empty()) {
            for (auto& output : gradients_) {
                if (output.first == key) {
                    output.second += value;
                    return;
                }
            }
            gradients_.emplace_back(std::string(key), value);
            if (gradients_.size() > searchLimit_) {
                for (std::size_t index = 0; index < gradients_.size(); ++index) indexes_.emplace(gradients_[index].first, index);
            }
            return;
        }
        const auto [found, added] = indexes_.try_emplace(std::string(key), gradients_.size());
        if (added) gradients_.emplace_back(found->first, value);
        else gradients_[found->second].second += value;
    }

    [[nodiscard]] const std::vector<std::pair<std::string, double>>& gradients() const noexcept {
        return gradients_;
    }

private:
    static constexpr std::size_t searchLimit_ = 16;
    std::vector<std::pair<std::string, double>> gradients_;
    std::unordered_map<std::string, std::size_t> indexes_;
};

class NodeProvider {
public:
    virtual ~NodeProvider() = default;
    [[nodiscard]] virtual NodeProviderDescription describe() const = 0;
    virtual void initialize(const InitializationContext&) {}
    virtual void evaluate(const EvaluationContext&, NodeOutputCollector&) = 0;
    // Optional: the outputs at the start of a fresh run, before its first step, given the inputs at the start time (stepSize 0).
    // Returns false (the default) when the node has none, and its states then keep their initial values at the start. An imported
    // FMU answers with the outputs it has once initialized at the start time, as an FMI importer reads them before its first step.
    virtual bool initialOutputs(const EvaluationContext&, NodeOutputCollector&) { return false; }
    // The engine treats this payload as fully opaque -- it never inspects or transforms it, and
    // restore() always runs after initialize() with no re-seed or reset in between (see
    // simulationRunner.cpp's startCheckpoint handling). A stochastic provider (e.g. a seeded PRNG
    // driving an SDE) therefore already gets bit-for-bit checkpoint/restore reproducibility for
    // free by serializing its PRNG's full internal state into these bytes and restoring it here --
    // no additional engine machinery is needed. See engine/tests/nodeProviderRuntimeTests.cpp's
    // AccumulatorNode for the same pattern applied to a plain double.
    [[nodiscard]] virtual std::vector<std::byte> checkpoint() const = 0;
    virtual void restore(std::span<const std::byte>) = 0;
    virtual void shutdown() noexcept {}
};

// A node with events (docs/proposals/modelExchange.md, Engine shape): a node program whose equations Konjugate integrates rather than one it
// tells to step -- an FMU imported for Model Exchange is one. Implemented beside NodeProvider by the same object, it changes what the
// engine asks of the program:
//  - evaluate() is pure: it may be called at any time and inputs, as often as a method needs (every stage, retaken and rejected steps),
//    and changes nothing the next call sees. So the node takes part in every stage of a whole-model method, never stepped on its own.
//  - The node owns its Rate states: each output that is a rate (one the file does not mark setsValue or stageValue) is the whole rate of
//    its state, which no other term or reset may change; the state is read back through an input bound to it.
//  - An output marked stageValue is a value worked out at every stage, from the inputs there, in the order the programs' declared
//    dependencies give; readers see it at the stage, with no delay.
//  - initialOutputs() gives, under each rate output's key, the value its state starts at (the program's own start), and each stageValue
//    output's value at the start.
//  - acceptedStep() is called once a step is accepted (each substep under Euler), with the inputs at its end: the one call besides an
//    event update that may move the program on. Its answer says whether the program asks for an event there (a step event) or to end the
//    simulation; the program keeps the step event pending until its next event update takes it.
// Events (stage 2): the program's event indicators are switching functions of the event plan, g = z with the comparison g > 0, located by
// the whole-model methods; its next time event is a breakpoint; at an instant (a located event, a time event, a step event, an input that
// changed at a global step, a restore with states replaced) eventUpdate() runs its update there and may set its own states anew, which the
// engine writes into the states with the resets that fire at that instant (docs/proposals/resetAtEvent.md, one round). Under Euler, node by
// node, substepEnd() reads the indicators at each substep's end and takes any event there.
struct AcceptedStepOutcome {
    bool eventNeeded = false;
    bool terminate = false;
};

// What an event update did: whether the program took an event (entered its event mode), whether its states jumped (their new values then
// under each rate output's key in the collector), and whether it asked to end the simulation (it is then frozen: its rates zero, its outputs
// held, from then on).
struct EventUpdateOutcome {
    bool took = false;
    bool statesChanged = false;
    bool terminate = false;
    // Whether the nominals of its states changed (stage 4: the engine reads them again, stateNominals()).
    bool nominalsChanged = false;
};

// When eventUpdate() takes an event: `due`, only for one of its own that is due (a time event reached, a step event pending) or an input or
// parameter that may change only at an event and has changed; `jumped`, also for an input that differs from what it was at the last
// accepted step or event (a jump at a global step or a reset's, under the whole-model methods); `event`, always (an indicator flipped, a
// restore with states replaced).
enum class EventUpdateKind : int { due = 0, jumped = 1, event = 2 };

class NodeWithEvents {
public:
    virtual ~NodeWithEvents() = default;
    virtual AcceptedStepOutcome acceptedStep(const EvaluationContext& context) = 0;
    // How many event indicators the program has, and their values at the time, inputs and states given (pure, as evaluate()).
    virtual std::size_t eventIndicatorCount() const { return 0; }
    virtual void eventIndicators(const EvaluationContext& context, double* values) { static_cast<void>(context); static_cast<void>(values); }
    // The event update at the instant, inputs and states given (see EventUpdateKind). Writes under each rate output's key its state's value
    // after the update, and under each stage-value output's key its value.
    virtual EventUpdateOutcome eventUpdate(const EvaluationContext& context, EventUpdateKind kind, NodeOutputCollector& outputs) {
        static_cast<void>(context);
        static_cast<void>(kind);
        static_cast<void>(outputs);
        return {};
    }
    // The next time event, when the program has one; whether a step event is pending.
    virtual bool nextEventTime(double& time) const { static_cast<void>(time); return false; }
    virtual bool stepEventPending() const { return false; }
    // Under Euler, node by node, at a substep's end (after acceptedStep): an indicator whose side changed since it was last read, a time
    // event reached or a step event pending is taken there, as eventUpdate() takes it.
    virtual EventUpdateOutcome substepEnd(const EvaluationContext& context, NodeOutputCollector& outputs) {
        static_cast<void>(context);
        static_cast<void>(outputs);
        return {};
    }
    // Derivatives and nominals (stage 4, docs/proposals/modelExchange.md, Jacobians for Stiff). providesJacobian(): whether jacobian() gives
    // the program's derivatives (an FMU's directional derivatives); jacobian() writes, at the time, inputs and states given (pure, as
    // evaluate()), the derivative of each output (rows, in describe()'s order) by each input (columns, in describe()'s order), row by row,
    // zero where an output does not depend on an input or an input is not continuous (a discrete input, a parameter). stateNominals() writes
    // one value per output: for each rate output its state's nominal (what the integrator scales that state's error and differences by), 1
    // for any other; false when the program has none to give yet.
    virtual bool providesJacobian() const { return false; }
    virtual void jacobian(const EvaluationContext& context, double* entries) {
        static_cast<void>(context);
        static_cast<void>(entries);
        throw std::runtime_error("This node gives no Jacobian.");
    }
    virtual bool stateNominals(double* values) {
        static_cast<void>(values);
        return false;
    }
};

} // namespace konjugate::sdk::v1

std::unique_ptr<konjugate::sdk::v1::RelationshipProvider> createRelationshipProvider();

// Defined by node-provider-shaped inline C++ sources (see providerInProcessNodeShim.cpp), exactly
// like createRelationshipProvider() above is defined by relationship-shaped ones -- which factory
// a given artifact needs to define is determined entirely by which glue file it's compiled with.
std::unique_ptr<konjugate::sdk::v1::NodeProvider> createNodeProvider();
