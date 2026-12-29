/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

// An FMU imported for Model Exchange as a Konjugate node with events (konjugate::sdk::v1::NodeWithEvents, docs/proposals/modelExchange.md):
// the driver src/fmiResolver.mjs's generated source hands one FMU's variable table to (makeImportedModelExchange2/3 below). Konjugate
// integrates the FMU's equations; the FMU only answers:
//
//  - Its continuous states are Rate states of the node. Each is an input of the program (bound to the node's own state, so it is read at
//    the stage's values) and its derivative an output (the whole rate of that state). Its start comes from the FMU once initialized.
//  - evaluate() sets the time, the inputs and the continuous states and reads the derivatives and the outputs that are not states, as
//    often as the method asks (every stage, retaken and rejected steps) without moving the FMU on: the standard lets an importer do so in
//    continuous-time mode, the FMU only caching in between.
//  - acceptedStep() sets the step's end and calls completedIntegratorStep, once a step is accepted (each substep under Euler), unless the
//    FMU says it needs no such call.
//  - Checkpoints are the FMU's own state, as Co-Simulation import keeps it; Konjugate's states, which are authoritative, are set again at
//    the next evaluation.
//
// Events are stage 2 of the plan: until then an FMU with event indicators is refused before the run (src/fmiResolver.mjs), and an FMU
// that asks for an event (a time event, a step event, a discrete input or parameter changed during the run) or to end the simulation
// stops the run, saying so.
//
// It is written over the standard's full FMI headers (engine/include/fmiStandard), which declare Model Exchange; the Co-Simulation driver
// is written over a subset of them whose typedefs are shaped otherwise, so the two drivers are never in one translation unit. What they
// share (loading the binary, the variable table, locating the binary and resources, the logger's messages) is fmiImportCommon.hpp.

#include "../fmiStandard/fmi2/fmi2Functions.h"
#include "../fmiStandard/fmi3/fmi3Functions.h"
#include "fmiImportCommon.hpp"
#include "relationshipProvider.hpp"

#include <algorithm>
#include <cmath>
#include <cstdarg>
#include <cstdint>
#include <cstring>
#include <memory>
#include <span>

namespace konjugate::fmi {

// One continuous state: its input key (bound to the node's own Rate state), its derivative's output key, and both value references.
struct ImportedContinuousState {
    std::string key;
    std::string derivativeKey;
    std::string name;
    std::uint32_t valueReference = 0;
    std::uint32_t derivativeValueReference = 0;
};

struct ImportedModelExchangeSpec {
    std::string providerId;
    std::string modelName;
    std::string instantiationToken;
    std::string binaryPath;
    std::string resourceLocation;
    // The inputs and parameters the node binds or gives a value, in the Co-Simulation driver's order, then the outputs that are not
    // continuous states (each worked out at every stage).
    std::vector<ImportedVariable> variables;
    std::vector<ImportedContinuousState> states;
    // Per variable: 1 for a discrete one (an integer, Boolean or enumeration, or a real of discrete variability), which may change only in
    // event mode.
    std::vector<unsigned char> discrete;
    bool savesState = true;
    bool needsCompletedIntegratorStep = true;
};

class ImportedModelExchangeBase : public konjugate::sdk::v1::NodeProvider, public konjugate::sdk::v1::NodeWithEvents {
public:
    explicit ImportedModelExchangeBase(ImportedModelExchangeSpec spec) : spec_(std::move(spec)) {
        for (std::size_t index = 0; index < spec_.variables.size(); ++index) {
            (spec_.variables[index].role == Role::output ? outputIndexes_ : inputIndexes_).push_back(index);
        }
        spec_.discrete.resize(spec_.variables.size(), 0);
        lastSet_.assign(inputIndexes_.size(), 0.0);
        known_.assign(inputIndexes_.size(), false);
        states_.assign(spec_.states.size(), 0.0);
        derivatives_.assign(spec_.states.size(), 0.0);
    }

    konjugate::sdk::v1::NodeProviderDescription describe() const override {
        konjugate::sdk::v1::NodeProviderDescription description{spec_.providerId, spec_.modelName, {}, {}};
        for (const auto index : inputIndexes_) description.inputs.push_back({spec_.variables[index].key, spec_.variables[index].key, ""});
        for (const auto& state : spec_.states) description.inputs.push_back({state.key, state.key, ""});
        for (const auto& state : spec_.states) description.outputs.push_back({state.derivativeKey, state.derivativeKey, ""});
        for (const auto index : outputIndexes_) description.outputs.push_back({spec_.variables[index].key, spec_.variables[index].key, ""});
        description.checkpoints = spec_.savesState;
        return description;
    }

    void initialize(const konjugate::sdk::v1::InitializationContext&) override { instantiate(); }

    // The derivatives at the time, inputs and states given, and the outputs that are not states. Changes nothing the next call sees.
    void evaluate(const konjugate::sdk::v1::EvaluationContext& context, konjugate::sdk::v1::NodeOutputCollector& outputs) override {
        if (!instantiated()) throw std::runtime_error(fmuName() + " was evaluated before it was instantiated.");
        if (!started_) start(context);
        setPoint(context);
        getDerivatives(derivatives_.data(), derivatives_.size(), context.simulationTime);
        for (std::size_t index = 0; index < spec_.states.size(); ++index) outputs.addGradient(spec_.states[index].derivativeKey, derivatives_[index]);
        for (const auto index : outputIndexes_) outputs.addGradient(spec_.variables[index].key, get(spec_.variables[index], context.simulationTime));
    }

    // A fresh run's start: the FMU initialized at the start time with its inputs there; each state's start under its derivative's key, as
    // a node with events gives it, and the outputs it then has.
    bool initialOutputs(const konjugate::sdk::v1::EvaluationContext& context, konjugate::sdk::v1::NodeOutputCollector& outputs) override {
        if (!instantiated()) throw std::runtime_error(fmuName() + " was started before it was instantiated.");
        if (started_) return false;
        start(context);
        getContinuousStates(states_.data(), states_.size(), context.simulationTime);
        for (std::size_t index = 0; index < spec_.states.size(); ++index) outputs.addGradient(spec_.states[index].derivativeKey, states_[index]);
        for (const auto index : outputIndexes_) outputs.addGradient(spec_.variables[index].key, get(spec_.variables[index], context.simulationTime));
        return true;
    }

    konjugate::sdk::v1::AcceptedStepOutcome acceptedStep(const konjugate::sdk::v1::EvaluationContext& context) override {
        if (!instantiated()) throw std::runtime_error(fmuName() + " finished a step before it was instantiated.");
        if (!started_) start(context);
        setPoint(context);
        konjugate::sdk::v1::AcceptedStepOutcome outcome;
        if (spec_.needsCompletedIntegratorStep) outcome = completedIntegratorStep(context.simulationTime);
        if (outcome.eventNeeded) {
            throw std::runtime_error(fmuName() + " asked for an event at t = " + numberText(context.simulationTime) +
                " (a step event, after completedIntegratorStep). Konjugate does not handle the events of an FMU imported for Model Exchange yet: "
                "run it in Co-Simulation (Integrated by the FMU) instead.");
        }
        if (outcome.terminate) {
            throw std::runtime_error(fmuName() + " asked to end the simulation at t = " + numberText(context.simulationTime) +
                ". Konjugate does not handle the end of an FMU imported for Model Exchange yet: run it in Co-Simulation (Integrated by the FMU) instead.");
        }
        if (nextEventTimeDefined_ && context.simulationTime >= nextEventTime_) refuseTimeEvent();
        return outcome;
    }

    // A checkpoint: what each input and parameter was set to (so a run continued from it knows what changed), then the FMU's state.
    std::vector<std::byte> checkpoint() const override {
        if (!instantiated()) throw std::runtime_error(fmuName() + " was checkpointed before it was instantiated.");
        const auto state = captureState();
        const std::uint64_t count = lastSet_.size();
        std::vector<std::byte> bytes(sizeof checkpointMagic + sizeof count + count * (sizeof(double) + 1));
        std::byte* at = bytes.data();
        std::memcpy(at, checkpointMagic, sizeof checkpointMagic);
        at += sizeof checkpointMagic;
        std::memcpy(at, &count, sizeof count);
        at += sizeof count;
        if (count) std::memcpy(at, lastSet_.data(), count * sizeof(double));
        at += count * sizeof(double);
        for (std::size_t port = 0; port < count; ++port) *at++ = std::byte{static_cast<unsigned char>(known_[port] ? 1 : 0)};
        bytes.insert(bytes.end(), state.begin(), state.end());
        return bytes;
    }

    void restore(std::span<const std::byte> payload) override {
        if (!instantiated()) throw std::runtime_error(fmuName() + " was restored before it was instantiated.");
        if (!started_) {
            // Initialized with its own start values and brought to continuous-time mode, then set to the snapshot, which was taken there.
            // Parameters are taken as the snapshot has them: the first evaluation records what they are bound to rather than setting them.
            enterInitializationMode(0.0);
            exitInitializationMode(0.0);
            simulating_ = true;
            eventIteration(0.0);
            enterContinuousTimeMode(0.0);
            started_ = true;
        }
        std::fill(known_.begin(), known_.end(), false);
        auto state = payload;
        const std::uint64_t count = lastSet_.size();
        const std::size_t header = sizeof checkpointMagic + sizeof count + count * (sizeof(double) + 1);
        std::uint64_t written = 0;
        if (payload.size() >= sizeof checkpointMagic + sizeof count && std::memcmp(payload.data(), checkpointMagic, sizeof checkpointMagic) == 0) {
            std::memcpy(&written, payload.data() + sizeof checkpointMagic, sizeof written);
        }
        if (written == count && payload.size() >= header && std::memcmp(payload.data(), checkpointMagic, sizeof checkpointMagic) == 0) {
            const std::byte* at = payload.data() + sizeof checkpointMagic + sizeof count;
            if (count) std::memcpy(lastSet_.data(), at, count * sizeof(double));
            at += count * sizeof(double);
            for (std::size_t port = 0; port < count; ++port) known_[port] = *at++ != std::byte{0};
            state = payload.subspan(header);
            restored_ = true;
        }
        restoreState(state);
    }

    void shutdown() noexcept override { release(); }

protected:
    std::string fmuName() const { return "The FMU '" + spec_.modelName + "'"; }

    [[noreturn]] void refused(const std::string& call, const std::string& what, double time, int status) {
        // After Error the standard allows only fmi*FreeInstance (and reset and reading); after Fatal, no call at all.
        if (status >= 3) failed_ = true;
        if (status >= 4) fatal_ = true;
        std::string reason = messages_.take();
        std::string text = fmuName() + (status >= 4 ? " failed fatally in " : " refused ") + call + (what.empty() ? "" : " (" + what + ")");
        if (time == time) text += " at t = " + numberText(time);
        text += reason.empty() ? ": it gave no reason." : ": " + reason;
        if (text.back() != '.') text += '.';
        throw std::runtime_error(text);
    }

    // A status from the FMU: OK and Warning go on; Discard, Error and Fatal are refusals.
    void check(int status, const std::string& call, const std::string& what, double time) {
        if (status <= 1) {
            if (status == 1) messages_.take();
            return;
        }
        refused(call, what, time, status);
    }

    std::string describeVariable(const ImportedVariable& variable, const char* verb) const {
        return std::string(verb) + " '" + variable.name + "'";
    }

    double wholeNumber(const ImportedVariable& variable, double value, double minimum, double maximumExclusive) const {
        const double rounded = std::round(value);
        if (!std::isfinite(value) || rounded < minimum || rounded >= maximumExclusive) {
            throw std::runtime_error(std::string("The ") + (variable.role == Role::input ? "input" : "parameter") + " '" + variable.name + "' of the FMU '" + spec_.modelName + "' is an " +
                typeName(variable.type) + ", a whole number from " + numberText(minimum) + " to " + numberText(maximumExclusive - 1) +
                ", but it was given " + numberText(value) + ".");
        }
        return rounded;
    }

    // What one round of the event update said (fmi2NewDiscreteStates / fmi3UpdateDiscreteStates).
    struct DiscreteUpdate {
        bool needed = false;
        bool terminate = false;
        bool nextEventTimeDefined = false;
        double nextEventTime = 0;
    };

    ImportedModelExchangeSpec spec_;
    FmuMessages messages_;

    virtual bool instantiated() const = 0;
    virtual void instantiate() = 0;
    virtual void enterInitializationMode(double startTime) = 0;
    virtual void exitInitializationMode(double time) = 0;
    virtual DiscreteUpdate updateDiscreteStates(double time) = 0;
    virtual void enterContinuousTimeMode(double time) = 0;
    virtual void enterEventMode(double time) = 0;
    virtual void setTime(double time) = 0;
    virtual void setContinuousStates(const double* values, std::size_t count, double time) = 0;
    virtual void getContinuousStates(double* values, std::size_t count, double time) = 0;
    virtual void getDerivatives(double* values, std::size_t count, double time) = 0;
    virtual konjugate::sdk::v1::AcceptedStepOutcome completedIntegratorStep(double time) = 0;
    virtual void set(const ImportedVariable& variable, double value, double time) = 0;
    virtual double get(const ImportedVariable& variable, double time) = 0;
    virtual void terminate() noexcept = 0;
    virtual std::vector<std::byte> captureState() const = 0;
    virtual void restoreState(std::span<const std::byte> payload) = 0;
    virtual void release() noexcept = 0;

    bool started_ = false;
    // Out of initialization mode (in event or continuous-time mode), where fmi*Terminate may be called.
    bool simulating_ = false;
    bool failed_ = false;
    bool fatal_ = false;
    bool mayTerminate() const { return simulating_ && !failed_; }
    bool mayFree() const { return !fatal_; }

private:
    static constexpr char checkpointMagic[8] = {'K', 'J', 'M', 'E', 'S', 'E', 'T', '1'};

    // Initialization as the standard orders it: every input and parameter set inside initialization mode, then the event update until
    // the FMU needs no more, then continuous-time mode.
    void start(const konjugate::sdk::v1::EvaluationContext& context) {
        enterInitializationMode(context.simulationTime);
        for (std::size_t port = 0; port < inputIndexes_.size(); ++port) setInput(port, context.inputs.at(port), context.simulationTime);
        exitInitializationMode(context.simulationTime);
        simulating_ = true;
        eventIteration(context.simulationTime);
        enterContinuousTimeMode(context.simulationTime);
        started_ = true;
    }

    void eventIteration(double time) {
        for (int round = 0;; ++round) {
            if (round == 100) {
                throw std::runtime_error(fmuName() + " still asked for another event update after 100 at t = " + numberText(time) + ", so the run stops.");
            }
            const auto update = updateDiscreteStates(time);
            if (update.terminate) {
                throw std::runtime_error(fmuName() + " asked to end the simulation as it was initialized at t = " + numberText(time) + ".");
            }
            nextEventTimeDefined_ = update.nextEventTimeDefined;
            nextEventTime_ = update.nextEventTime;
            if (!update.needed) break;
        }
    }

    [[noreturn]] void refuseTimeEvent() const {
        throw std::runtime_error(fmuName() + " has a time event at t = " + numberText(nextEventTime_) +
            ". Konjugate does not handle the events of an FMU imported for Model Exchange yet: run it in Co-Simulation (Integrated by the FMU) instead.");
    }

    // The time, the inputs and the continuous states of one evaluation, from the inputs the engine gives (the FMU's own inputs and
    // parameters first, then its states).
    void setPoint(const konjugate::sdk::v1::EvaluationContext& context) {
        const double time = context.simulationTime;
        if (nextEventTimeDefined_ && time > nextEventTime_) refuseTimeEvent();
        setTime(time);
        if (restored_) takeChangesSinceCheckpoint(context);
        for (std::size_t port = 0; port < inputIndexes_.size(); ++port) {
            const auto& variable = spec_.variables[inputIndexes_[port]];
            if (variable.given) continue;
            const double value = context.inputs.at(port);
            const bool continuous = variable.role == Role::input && !spec_.discrete[inputIndexes_[port]];
            if (continuous) {
                setInput(port, value, time);
            } else if (!known_[port]) {
                // After a restore: what the snapshot holds is kept, and what the input is bound to is recorded.
                lastSet_[port] = value;
                known_[port] = true;
            } else if (value != lastSet_[port]) {
                const std::string what = variable.role == Role::input ? "discrete input" : variable.role == Role::fixedParameter ? "fixed parameter" : "tunable parameter";
                throw std::runtime_error("The " + what + " '" + variable.name + "' of the FMU '" + spec_.modelName + "' was set to " + numberText(lastSet_[port]) +
                    " and what it is bound to is now " + numberText(value) + " (at t = " + numberText(time) + "). An FMU imported for Model Exchange takes such a change "
                    "only at an event, which Konjugate does not handle yet: bind it to something that stays constant, or run the FMU in Co-Simulation (Integrated by the FMU).");
            }
        }
        for (std::size_t index = 0; index < spec_.states.size(); ++index) states_[index] = context.inputs.at(inputIndexes_.size() + index);
        setContinuousStates(states_.data(), states_.size(), time);
    }

    void setInput(std::size_t port, double value, double time) {
        set(spec_.variables[inputIndexes_[port]], value, time);
        lastSet_[port] = value;
        known_[port] = true;
    }

    // The first evaluation after a restore: what the inputs and parameters are bound to now, against what they were set to when the
    // checkpoint was taken (its values given ones included). A continuous input is set as always; a tunable parameter or discrete input
    // changed is set in event mode, as the standard allows; a fixed parameter changed cannot be, so the run stops, saying so.
    void takeChangesSinceCheckpoint(const konjugate::sdk::v1::EvaluationContext& context) {
        restored_ = false;
        const double time = context.simulationTime;
        std::vector<std::size_t> changed;
        for (std::size_t port = 0; port < inputIndexes_.size(); ++port) {
            const auto& variable = spec_.variables[inputIndexes_[port]];
            const double value = context.inputs.at(port);
            if (!known_[port] || value == lastSet_[port]) continue;
            const bool continuous = variable.role == Role::input && !spec_.discrete[inputIndexes_[port]];
            if (continuous) continue;
            if (variable.role == Role::fixedParameter) {
                throw std::runtime_error("The fixed parameter '" + variable.name + "' of the FMU '" + spec_.modelName + "' was " + numberText(lastSet_[port]) +
                    " in the checkpoint the run continues from, and what it is bound to is now " + numberText(value) +
                    ". A fixed parameter is set only as a run starts: run from the start, or bind it to " + numberText(lastSet_[port]) + " again.");
            }
            changed.push_back(port);
        }
        for (std::size_t port = 0; port < inputIndexes_.size(); ++port) {
            const auto& variable = spec_.variables[inputIndexes_[port]];
            const bool continuous = variable.role == Role::input && !spec_.discrete[inputIndexes_[port]];
            if (continuous && variable.given && known_[port] && context.inputs.at(port) != lastSet_[port]) setInput(port, context.inputs.at(port), time);
        }
        if (!changed.empty()) {
            enterEventMode(time);
            for (const auto port : changed) setInput(port, context.inputs.at(port), time);
            eventIteration(time);
            enterContinuousTimeMode(time);
        }
    }

    std::vector<std::size_t> inputIndexes_;
    std::vector<std::size_t> outputIndexes_;
    std::vector<double> lastSet_;
    std::vector<bool> known_;
    std::vector<double> states_;
    std::vector<double> derivatives_;
    bool nextEventTimeDefined_ = false;
    double nextEventTime_ = 0;
    bool restored_ = false;
};

// The FMI 2.0 Model Exchange functions the driver calls; the typed getters and setters only if exported, as the Co-Simulation driver's.
struct Fmi2ModelExchangeApi {
    fmi2InstantiateTYPE* instantiate;
    fmi2SetupExperimentTYPE* setupExperiment;
    fmi2EnterInitializationModeTYPE* enterInitializationMode;
    fmi2ExitInitializationModeTYPE* exitInitializationMode;
    fmi2NewDiscreteStatesTYPE* newDiscreteStates;
    fmi2EnterContinuousTimeModeTYPE* enterContinuousTimeMode;
    fmi2EnterEventModeTYPE* enterEventMode;
    fmi2SetTimeTYPE* setTime;
    fmi2SetContinuousStatesTYPE* setContinuousStates;
    fmi2GetContinuousStatesTYPE* getContinuousStates;
    fmi2GetDerivativesTYPE* getDerivatives;
    fmi2CompletedIntegratorStepTYPE* completedIntegratorStep;
    fmi2GetRealTYPE* getReal;
    fmi2SetRealTYPE* setReal;
    fmi2GetFMUstateTYPE* getFMUstate;
    fmi2SetFMUstateTYPE* setFMUstate;
    fmi2FreeFMUstateTYPE* freeFMUstate;
    fmi2SerializedFMUstateSizeTYPE* serializedFMUstateSize;
    fmi2SerializeFMUstateTYPE* serializeFMUstate;
    fmi2DeSerializeFMUstateTYPE* deSerializeFMUstate;
    fmi2TerminateTYPE* terminate;
    fmi2FreeInstanceTYPE* freeInstance;
    fmi2GetIntegerTYPE* getInteger;
    fmi2SetIntegerTYPE* setInteger;
    fmi2GetBooleanTYPE* getBoolean;
    fmi2SetBooleanTYPE* setBoolean;

    explicit Fmi2ModelExchangeApi(const LoadedLibrary& library)
        : instantiate(library.resolve<fmi2InstantiateTYPE*>("fmi2Instantiate")),
          setupExperiment(library.resolve<fmi2SetupExperimentTYPE*>("fmi2SetupExperiment")),
          enterInitializationMode(library.resolve<fmi2EnterInitializationModeTYPE*>("fmi2EnterInitializationMode")),
          exitInitializationMode(library.resolve<fmi2ExitInitializationModeTYPE*>("fmi2ExitInitializationMode")),
          newDiscreteStates(library.resolve<fmi2NewDiscreteStatesTYPE*>("fmi2NewDiscreteStates")),
          enterContinuousTimeMode(library.resolve<fmi2EnterContinuousTimeModeTYPE*>("fmi2EnterContinuousTimeMode")),
          enterEventMode(library.resolve<fmi2EnterEventModeTYPE*>("fmi2EnterEventMode")),
          setTime(library.resolve<fmi2SetTimeTYPE*>("fmi2SetTime")),
          setContinuousStates(library.resolve<fmi2SetContinuousStatesTYPE*>("fmi2SetContinuousStates")),
          getContinuousStates(library.resolve<fmi2GetContinuousStatesTYPE*>("fmi2GetContinuousStates")),
          getDerivatives(library.resolve<fmi2GetDerivativesTYPE*>("fmi2GetDerivatives")),
          completedIntegratorStep(library.resolve<fmi2CompletedIntegratorStepTYPE*>("fmi2CompletedIntegratorStep")),
          getReal(library.resolve<fmi2GetRealTYPE*>("fmi2GetReal")),
          setReal(library.resolve<fmi2SetRealTYPE*>("fmi2SetReal")),
          getFMUstate(library.resolve<fmi2GetFMUstateTYPE*>("fmi2GetFMUstate")),
          setFMUstate(library.resolve<fmi2SetFMUstateTYPE*>("fmi2SetFMUstate")),
          freeFMUstate(library.resolve<fmi2FreeFMUstateTYPE*>("fmi2FreeFMUstate")),
          serializedFMUstateSize(library.resolve<fmi2SerializedFMUstateSizeTYPE*>("fmi2SerializedFMUstateSize")),
          serializeFMUstate(library.resolve<fmi2SerializeFMUstateTYPE*>("fmi2SerializeFMUstate")),
          deSerializeFMUstate(library.resolve<fmi2DeSerializeFMUstateTYPE*>("fmi2DeSerializeFMUstate")),
          terminate(library.resolve<fmi2TerminateTYPE*>("fmi2Terminate")),
          freeInstance(library.resolve<fmi2FreeInstanceTYPE*>("fmi2FreeInstance")),
          getInteger(library.resolveOptional<fmi2GetIntegerTYPE*>("fmi2GetInteger")),
          setInteger(library.resolveOptional<fmi2SetIntegerTYPE*>("fmi2SetInteger")),
          getBoolean(library.resolveOptional<fmi2GetBooleanTYPE*>("fmi2GetBoolean")),
          setBoolean(library.resolveOptional<fmi2SetBooleanTYPE*>("fmi2SetBoolean")) {}
};

class ImportedModelExchange2 final : public ImportedModelExchangeBase {
public:
    explicit ImportedModelExchange2(ImportedModelExchangeSpec spec)
        : ImportedModelExchangeBase(locateModelExchange(std::move(spec), false)), library_(utf8Path(spec_.binaryPath)), api_(library_),
          callbacks_{&ImportedModelExchange2::logger, &std::calloc, &std::free, nullptr, this} {}

    ~ImportedModelExchange2() override { release(); }

private:
    static ImportedModelExchangeSpec locateModelExchange(ImportedModelExchangeSpec spec, bool fmi3) {
        ImportedFmuSpec paths{spec.providerId, spec.modelName, spec.instantiationToken, spec.binaryPath, spec.resourceLocation, {}, true};
        paths = locate(std::move(paths), fmi3);
        spec.binaryPath = paths.binaryPath;
        spec.resourceLocation = paths.resourceLocation;
        return spec;
    }

    static void logger(fmi2ComponentEnvironment environment, fmi2String, fmi2Status status, fmi2String category, fmi2String message, ...) {
        if (!environment || !message) return;
        char buffer[2048];
        va_list arguments;
        va_start(arguments, message);
        std::vsnprintf(buffer, sizeof buffer, message, arguments);
        va_end(arguments);
        static_cast<ImportedModelExchange2*>(environment)->messages_.add(static_cast<int>(status), category, buffer);
    }

    bool instantiated() const override { return component_ != nullptr; }

    void instantiate() override {
        component_ = api_.instantiate("konjugateImportedFmu", fmi2ModelExchange, spec_.instantiationToken.c_str(),
            spec_.resourceLocation.c_str(), &callbacks_, fmi2False, fmi2False);
        if (!component_) refused("fmi2Instantiate", "", std::nan(""), 3);
    }

    void enterInitializationMode(double startTime) override {
        check(api_.setupExperiment(component_, fmi2False, 0.0, startTime, fmi2False, 0.0), "fmi2SetupExperiment", "", startTime);
        check(api_.enterInitializationMode(component_), "fmi2EnterInitializationMode", "", startTime);
    }

    void exitInitializationMode(double time) override {
        check(api_.exitInitializationMode(component_), "fmi2ExitInitializationMode", "", time);
    }

    DiscreteUpdate updateDiscreteStates(double time) override {
        fmi2EventInfo info{};
        check(api_.newDiscreteStates(component_, &info), "fmi2NewDiscreteStates", "", time);
        return {info.newDiscreteStatesNeeded != fmi2False, info.terminateSimulation != fmi2False, info.nextEventTimeDefined != fmi2False, info.nextEventTime};
    }

    void enterContinuousTimeMode(double time) override {
        check(api_.enterContinuousTimeMode(component_), "fmi2EnterContinuousTimeMode", "", time);
    }

    void enterEventMode(double time) override { check(api_.enterEventMode(component_), "fmi2EnterEventMode", "", time); }

    void setTime(double time) override { check(api_.setTime(component_, time), "fmi2SetTime", "", time); }

    void setContinuousStates(const double* values, std::size_t count, double time) override {
        if (count) check(api_.setContinuousStates(component_, values, count), "fmi2SetContinuousStates", "", time);
    }

    void getContinuousStates(double* values, std::size_t count, double time) override {
        if (count) check(api_.getContinuousStates(component_, values, count), "fmi2GetContinuousStates", "", time);
    }

    void getDerivatives(double* values, std::size_t count, double time) override {
        if (count) check(api_.getDerivatives(component_, values, count), "fmi2GetDerivatives", "", time);
    }

    konjugate::sdk::v1::AcceptedStepOutcome completedIntegratorStep(double time) override {
        fmi2Boolean eventNeeded = fmi2False;
        fmi2Boolean terminateSimulation = fmi2False;
        // A run that keeps checkpoints may set the FMU back to an earlier one (a live session's restore), which the flag then must allow.
        const fmi2Boolean noSetPrior = spec_.savesState ? fmi2False : fmi2True;
        check(api_.completedIntegratorStep(component_, noSetPrior, &eventNeeded, &terminateSimulation), "fmi2CompletedIntegratorStep", "", time);
        return {eventNeeded != fmi2False, terminateSimulation != fmi2False};
    }

    template <typename Function>
    Function need(Function function, const char* name, const ImportedVariable& variable) {
        if (!function) throw std::runtime_error(fmuName() + " does not provide " + name + ", which its variable '" + variable.name + "' needs.");
        return function;
    }

    void set(const ImportedVariable& variable, double value, double time) override {
        const fmi2ValueReference reference = variable.valueReference;
        const auto what = describeVariable(variable, "setting");
        if (variable.type == ValueType::float64) {
            const fmi2Real real = value;
            check(api_.setReal(component_, &reference, 1, &real), "fmi2SetReal", what, time);
        } else if (variable.type == ValueType::boolean) {
            const fmi2Boolean flag = value != 0.0 ? fmi2True : fmi2False;
            check(need(api_.setBoolean, "fmi2SetBoolean", variable)(component_, &reference, 1, &flag), "fmi2SetBoolean", what, time);
        } else {
            const fmi2Integer integer = static_cast<fmi2Integer>(wholeNumber(variable, value, -2147483648.0, 2147483648.0));
            check(need(api_.setInteger, "fmi2SetInteger", variable)(component_, &reference, 1, &integer), "fmi2SetInteger", what, time);
        }
    }

    double get(const ImportedVariable& variable, double time) override {
        const fmi2ValueReference reference = variable.valueReference;
        const auto what = describeVariable(variable, "reading");
        if (variable.type == ValueType::float64) {
            fmi2Real real = 0;
            check(api_.getReal(component_, &reference, 1, &real), "fmi2GetReal", what, time);
            return real;
        }
        if (variable.type == ValueType::boolean) {
            fmi2Boolean flag = fmi2False;
            check(need(api_.getBoolean, "fmi2GetBoolean", variable)(component_, &reference, 1, &flag), "fmi2GetBoolean", what, time);
            return flag ? 1.0 : 0.0;
        }
        fmi2Integer integer = 0;
        check(need(api_.getInteger, "fmi2GetInteger", variable)(component_, &reference, 1, &integer), "fmi2GetInteger", what, time);
        return static_cast<double>(integer);
    }

    void terminate() noexcept override {
        if (component_ && mayTerminate()) api_.terminate(component_);
        simulating_ = false;
    }

    std::vector<std::byte> captureState() const override {
        auto& self = const_cast<ImportedModelExchange2&>(*this);
        fmi2FMUstate state = nullptr;
        self.check(api_.getFMUstate(component_, &state), "fmi2GetFMUstate", "capturing its state for a checkpoint", std::nan(""));
        size_t size = 0;
        const auto sizeStatus = api_.serializedFMUstateSize(component_, state, &size);
        if (sizeStatus > fmi2Warning) {
            api_.freeFMUstate(component_, &state);
            self.check(sizeStatus, "fmi2SerializedFMUstateSize", "", std::nan(""));
        }
        std::vector<std::byte> bytes(size);
        const auto status = api_.serializeFMUstate(component_, state, reinterpret_cast<fmi2Byte*>(bytes.data()), size);
        api_.freeFMUstate(component_, &state);
        self.check(status, "fmi2SerializeFMUstate", "", std::nan(""));
        return bytes;
    }

    void restoreState(std::span<const std::byte> payload) override {
        fmi2FMUstate state = nullptr;
        check(api_.deSerializeFMUstate(component_, reinterpret_cast<const fmi2Byte*>(payload.data()), payload.size(), &state),
            "fmi2DeSerializeFMUstate", "restoring a checkpoint", std::nan(""));
        const auto status = api_.setFMUstate(component_, state);
        api_.freeFMUstate(component_, &state);
        check(status, "fmi2SetFMUstate", "restoring a checkpoint", std::nan(""));
    }

    void release() noexcept override {
        if (!component_) return;
        terminate();
        if (mayFree()) api_.freeInstance(component_);
        component_ = nullptr;
    }

    LoadedLibrary library_;
    Fmi2ModelExchangeApi api_;
    const fmi2CallbackFunctions callbacks_;
    fmi2Component component_ = nullptr;
};

// The FMI 3.0 Model Exchange functions the driver calls; the typed getters and setters only if exported.
struct Fmi3ModelExchangeApi {
    fmi3InstantiateModelExchangeTYPE* instantiateModelExchange;
    fmi3FreeInstanceTYPE* freeInstance;
    fmi3EnterInitializationModeTYPE* enterInitializationMode;
    fmi3ExitInitializationModeTYPE* exitInitializationMode;
    fmi3UpdateDiscreteStatesTYPE* updateDiscreteStates;
    fmi3EnterContinuousTimeModeTYPE* enterContinuousTimeMode;
    fmi3EnterEventModeTYPE* enterEventMode;
    fmi3SetTimeTYPE* setTime;
    fmi3SetContinuousStatesTYPE* setContinuousStates;
    fmi3GetContinuousStatesTYPE* getContinuousStates;
    fmi3GetContinuousStateDerivativesTYPE* getContinuousStateDerivatives;
    fmi3CompletedIntegratorStepTYPE* completedIntegratorStep;
    fmi3TerminateTYPE* terminate;
    fmi3GetFMUStateTYPE* getFMUState;
    fmi3SetFMUStateTYPE* setFMUState;
    fmi3FreeFMUStateTYPE* freeFMUState;
    fmi3SerializedFMUStateSizeTYPE* serializedFMUStateSize;
    fmi3SerializeFMUStateTYPE* serializeFMUState;
    fmi3DeserializeFMUStateTYPE* deserializeFMUState;
    fmi3GetFloat64TYPE* getFloat64;
    fmi3SetFloat64TYPE* setFloat64;
    fmi3GetFloat32TYPE* getFloat32;
    fmi3SetFloat32TYPE* setFloat32;
    fmi3GetInt8TYPE* getInt8;
    fmi3SetInt8TYPE* setInt8;
    fmi3GetUInt8TYPE* getUInt8;
    fmi3SetUInt8TYPE* setUInt8;
    fmi3GetInt16TYPE* getInt16;
    fmi3SetInt16TYPE* setInt16;
    fmi3GetUInt16TYPE* getUInt16;
    fmi3SetUInt16TYPE* setUInt16;
    fmi3GetInt32TYPE* getInt32;
    fmi3SetInt32TYPE* setInt32;
    fmi3GetUInt32TYPE* getUInt32;
    fmi3SetUInt32TYPE* setUInt32;
    fmi3GetInt64TYPE* getInt64;
    fmi3SetInt64TYPE* setInt64;
    fmi3GetUInt64TYPE* getUInt64;
    fmi3SetUInt64TYPE* setUInt64;
    fmi3GetBooleanTYPE* getBoolean;
    fmi3SetBooleanTYPE* setBoolean;

    explicit Fmi3ModelExchangeApi(const LoadedLibrary& library)
        : instantiateModelExchange(library.resolve<fmi3InstantiateModelExchangeTYPE*>("fmi3InstantiateModelExchange")),
          freeInstance(library.resolve<fmi3FreeInstanceTYPE*>("fmi3FreeInstance")),
          enterInitializationMode(library.resolve<fmi3EnterInitializationModeTYPE*>("fmi3EnterInitializationMode")),
          exitInitializationMode(library.resolve<fmi3ExitInitializationModeTYPE*>("fmi3ExitInitializationMode")),
          updateDiscreteStates(library.resolve<fmi3UpdateDiscreteStatesTYPE*>("fmi3UpdateDiscreteStates")),
          enterContinuousTimeMode(library.resolve<fmi3EnterContinuousTimeModeTYPE*>("fmi3EnterContinuousTimeMode")),
          enterEventMode(library.resolve<fmi3EnterEventModeTYPE*>("fmi3EnterEventMode")),
          setTime(library.resolve<fmi3SetTimeTYPE*>("fmi3SetTime")),
          setContinuousStates(library.resolve<fmi3SetContinuousStatesTYPE*>("fmi3SetContinuousStates")),
          getContinuousStates(library.resolve<fmi3GetContinuousStatesTYPE*>("fmi3GetContinuousStates")),
          getContinuousStateDerivatives(library.resolve<fmi3GetContinuousStateDerivativesTYPE*>("fmi3GetContinuousStateDerivatives")),
          completedIntegratorStep(library.resolve<fmi3CompletedIntegratorStepTYPE*>("fmi3CompletedIntegratorStep")),
          terminate(library.resolve<fmi3TerminateTYPE*>("fmi3Terminate")),
          getFMUState(library.resolve<fmi3GetFMUStateTYPE*>("fmi3GetFMUState")),
          setFMUState(library.resolve<fmi3SetFMUStateTYPE*>("fmi3SetFMUState")),
          freeFMUState(library.resolve<fmi3FreeFMUStateTYPE*>("fmi3FreeFMUState")),
          serializedFMUStateSize(library.resolve<fmi3SerializedFMUStateSizeTYPE*>("fmi3SerializedFMUStateSize")),
          serializeFMUState(library.resolve<fmi3SerializeFMUStateTYPE*>("fmi3SerializeFMUState")),
          deserializeFMUState(library.resolve<fmi3DeserializeFMUStateTYPE*>("fmi3DeserializeFMUState")),
          getFloat64(library.resolve<fmi3GetFloat64TYPE*>("fmi3GetFloat64")),
          setFloat64(library.resolve<fmi3SetFloat64TYPE*>("fmi3SetFloat64")),
          getFloat32(library.resolveOptional<fmi3GetFloat32TYPE*>("fmi3GetFloat32")),
          setFloat32(library.resolveOptional<fmi3SetFloat32TYPE*>("fmi3SetFloat32")),
          getInt8(library.resolveOptional<fmi3GetInt8TYPE*>("fmi3GetInt8")),
          setInt8(library.resolveOptional<fmi3SetInt8TYPE*>("fmi3SetInt8")),
          getUInt8(library.resolveOptional<fmi3GetUInt8TYPE*>("fmi3GetUInt8")),
          setUInt8(library.resolveOptional<fmi3SetUInt8TYPE*>("fmi3SetUInt8")),
          getInt16(library.resolveOptional<fmi3GetInt16TYPE*>("fmi3GetInt16")),
          setInt16(library.resolveOptional<fmi3SetInt16TYPE*>("fmi3SetInt16")),
          getUInt16(library.resolveOptional<fmi3GetUInt16TYPE*>("fmi3GetUInt16")),
          setUInt16(library.resolveOptional<fmi3SetUInt16TYPE*>("fmi3SetUInt16")),
          getInt32(library.resolveOptional<fmi3GetInt32TYPE*>("fmi3GetInt32")),
          setInt32(library.resolveOptional<fmi3SetInt32TYPE*>("fmi3SetInt32")),
          getUInt32(library.resolveOptional<fmi3GetUInt32TYPE*>("fmi3GetUInt32")),
          setUInt32(library.resolveOptional<fmi3SetUInt32TYPE*>("fmi3SetUInt32")),
          getInt64(library.resolveOptional<fmi3GetInt64TYPE*>("fmi3GetInt64")),
          setInt64(library.resolveOptional<fmi3SetInt64TYPE*>("fmi3SetInt64")),
          getUInt64(library.resolveOptional<fmi3GetUInt64TYPE*>("fmi3GetUInt64")),
          setUInt64(library.resolveOptional<fmi3SetUInt64TYPE*>("fmi3SetUInt64")),
          getBoolean(library.resolveOptional<fmi3GetBooleanTYPE*>("fmi3GetBoolean")),
          setBoolean(library.resolveOptional<fmi3SetBooleanTYPE*>("fmi3SetBoolean")) {}
};

class ImportedModelExchange3 final : public ImportedModelExchangeBase {
public:
    explicit ImportedModelExchange3(ImportedModelExchangeSpec spec)
        : ImportedModelExchangeBase(locateModelExchange(std::move(spec))), library_(utf8Path(spec_.binaryPath)), api_(library_) {}

    ~ImportedModelExchange3() override { release(); }

private:
    static ImportedModelExchangeSpec locateModelExchange(ImportedModelExchangeSpec spec) {
        ImportedFmuSpec paths{spec.providerId, spec.modelName, spec.instantiationToken, spec.binaryPath, spec.resourceLocation, {}, true};
        paths = locate(std::move(paths), true);
        spec.binaryPath = paths.binaryPath;
        spec.resourceLocation = paths.resourceLocation;
        return spec;
    }

    static void logMessage(fmi3InstanceEnvironment environment, fmi3Status status, fmi3String category, fmi3String message) {
        if (environment) static_cast<ImportedModelExchange3*>(environment)->messages_.add(static_cast<int>(status), category, message);
    }

    bool instantiated() const override { return instance_ != nullptr; }

    void instantiate() override {
        instance_ = api_.instantiateModelExchange("konjugateImportedFmu", spec_.instantiationToken.c_str(),
            spec_.resourceLocation.empty() ? nullptr : spec_.resourceLocation.c_str(), fmi3False, fmi3False, this, &ImportedModelExchange3::logMessage);
        if (!instance_) refused("fmi3InstantiateModelExchange", "", std::nan(""), 3);
    }

    void enterInitializationMode(double startTime) override {
        check(api_.enterInitializationMode(instance_, fmi3False, 0.0, startTime, fmi3False, 0.0), "fmi3EnterInitializationMode", "", startTime);
    }

    void exitInitializationMode(double time) override {
        check(api_.exitInitializationMode(instance_), "fmi3ExitInitializationMode", "", time);
    }

    DiscreteUpdate updateDiscreteStates(double time) override {
        fmi3Boolean needed = fmi3False, terminateSimulation = fmi3False, nominalsChanged = fmi3False, valuesChanged = fmi3False, defined = fmi3False;
        fmi3Float64 next = 0;
        check(api_.updateDiscreteStates(instance_, &needed, &terminateSimulation, &nominalsChanged, &valuesChanged, &defined, &next),
            "fmi3UpdateDiscreteStates", "", time);
        return {needed != fmi3False, terminateSimulation != fmi3False, defined != fmi3False, next};
    }

    void enterContinuousTimeMode(double time) override {
        check(api_.enterContinuousTimeMode(instance_), "fmi3EnterContinuousTimeMode", "", time);
    }

    void enterEventMode(double time) override { check(api_.enterEventMode(instance_), "fmi3EnterEventMode", "", time); }

    void setTime(double time) override { check(api_.setTime(instance_, time), "fmi3SetTime", "", time); }

    void setContinuousStates(const double* values, std::size_t count, double time) override {
        if (count) check(api_.setContinuousStates(instance_, values, count), "fmi3SetContinuousStates", "", time);
    }

    void getContinuousStates(double* values, std::size_t count, double time) override {
        if (count) check(api_.getContinuousStates(instance_, values, count), "fmi3GetContinuousStates", "", time);
    }

    void getDerivatives(double* values, std::size_t count, double time) override {
        if (count) check(api_.getContinuousStateDerivatives(instance_, values, count), "fmi3GetContinuousStateDerivatives", "", time);
    }

    konjugate::sdk::v1::AcceptedStepOutcome completedIntegratorStep(double time) override {
        fmi3Boolean eventNeeded = fmi3False;
        fmi3Boolean terminateSimulation = fmi3False;
        const fmi3Boolean noSetPrior = spec_.savesState ? fmi3False : fmi3True;
        check(api_.completedIntegratorStep(instance_, noSetPrior, &eventNeeded, &terminateSimulation), "fmi3CompletedIntegratorStep", "", time);
        return {eventNeeded != fmi3False, terminateSimulation != fmi3False};
    }

    template <typename Value, typename Setter>
    void setOne(Setter setter, const char* name, const ImportedVariable& variable, Value value, double time) {
        if (!setter) throw std::runtime_error(fmuName() + " does not provide " + name + ", which its variable '" + variable.name + "' needs.");
        const fmi3ValueReference reference = variable.valueReference;
        check(setter(instance_, &reference, 1, &value, 1), name, describeVariable(variable, "setting"), time);
    }

    template <typename Value, typename Getter>
    double getOne(Getter getter, const char* name, const ImportedVariable& variable, double time) {
        if (!getter) throw std::runtime_error(fmuName() + " does not provide " + name + ", which its variable '" + variable.name + "' needs.");
        const fmi3ValueReference reference = variable.valueReference;
        Value value{};
        check(getter(instance_, &reference, 1, &value, 1), name, describeVariable(variable, "reading"), time);
        return static_cast<double>(value);
    }

    void set(const ImportedVariable& variable, double value, double time) override {
        switch (variable.type) {
        case ValueType::float64: return setOne<fmi3Float64>(api_.setFloat64, "fmi3SetFloat64", variable, value, time);
        case ValueType::float32: return setOne<fmi3Float32>(api_.setFloat32, "fmi3SetFloat32", variable, static_cast<fmi3Float32>(value), time);
        case ValueType::int8: return setOne<fmi3Int8>(api_.setInt8, "fmi3SetInt8", variable, static_cast<fmi3Int8>(wholeNumber(variable, value, -128.0, 128.0)), time);
        case ValueType::uint8: return setOne<fmi3UInt8>(api_.setUInt8, "fmi3SetUInt8", variable, static_cast<fmi3UInt8>(wholeNumber(variable, value, 0.0, 256.0)), time);
        case ValueType::int16: return setOne<fmi3Int16>(api_.setInt16, "fmi3SetInt16", variable, static_cast<fmi3Int16>(wholeNumber(variable, value, -32768.0, 32768.0)), time);
        case ValueType::uint16: return setOne<fmi3UInt16>(api_.setUInt16, "fmi3SetUInt16", variable, static_cast<fmi3UInt16>(wholeNumber(variable, value, 0.0, 65536.0)), time);
        case ValueType::int32: return setOne<fmi3Int32>(api_.setInt32, "fmi3SetInt32", variable, static_cast<fmi3Int32>(wholeNumber(variable, value, -2147483648.0, 2147483648.0)), time);
        case ValueType::uint32: return setOne<fmi3UInt32>(api_.setUInt32, "fmi3SetUInt32", variable, static_cast<fmi3UInt32>(wholeNumber(variable, value, 0.0, 4294967296.0)), time);
        case ValueType::int64: return setOne<fmi3Int64>(api_.setInt64, "fmi3SetInt64", variable, static_cast<fmi3Int64>(wholeNumber(variable, value, -9223372036854775808.0, 9223372036854775808.0)), time);
        case ValueType::uint64: return setOne<fmi3UInt64>(api_.setUInt64, "fmi3SetUInt64", variable, static_cast<fmi3UInt64>(wholeNumber(variable, value, 0.0, 18446744073709551616.0)), time);
        case ValueType::enumeration: return setOne<fmi3Int64>(api_.setInt64, "fmi3SetInt64", variable, static_cast<fmi3Int64>(wholeNumber(variable, value, -9223372036854775808.0, 9223372036854775808.0)), time);
        case ValueType::boolean: return setOne<fmi3Boolean>(api_.setBoolean, "fmi3SetBoolean", variable, value != 0.0 ? fmi3True : fmi3False, time);
        }
    }

    double get(const ImportedVariable& variable, double time) override {
        switch (variable.type) {
        case ValueType::float64: return getOne<fmi3Float64>(api_.getFloat64, "fmi3GetFloat64", variable, time);
        case ValueType::float32: return getOne<fmi3Float32>(api_.getFloat32, "fmi3GetFloat32", variable, time);
        case ValueType::int8: return getOne<fmi3Int8>(api_.getInt8, "fmi3GetInt8", variable, time);
        case ValueType::uint8: return getOne<fmi3UInt8>(api_.getUInt8, "fmi3GetUInt8", variable, time);
        case ValueType::int16: return getOne<fmi3Int16>(api_.getInt16, "fmi3GetInt16", variable, time);
        case ValueType::uint16: return getOne<fmi3UInt16>(api_.getUInt16, "fmi3GetUInt16", variable, time);
        case ValueType::int32: return getOne<fmi3Int32>(api_.getInt32, "fmi3GetInt32", variable, time);
        case ValueType::uint32: return getOne<fmi3UInt32>(api_.getUInt32, "fmi3GetUInt32", variable, time);
        case ValueType::int64: return getOne<fmi3Int64>(api_.getInt64, "fmi3GetInt64", variable, time);
        case ValueType::uint64: return getOne<fmi3UInt64>(api_.getUInt64, "fmi3GetUInt64", variable, time);
        case ValueType::enumeration: return getOne<fmi3Int64>(api_.getInt64, "fmi3GetInt64", variable, time);
        case ValueType::boolean: return getOne<fmi3Boolean>(api_.getBoolean, "fmi3GetBoolean", variable, time) != 0.0 ? 1.0 : 0.0;
        }
        return 0.0;
    }

    void terminate() noexcept override {
        if (instance_ && mayTerminate()) api_.terminate(instance_);
        simulating_ = false;
    }

    std::vector<std::byte> captureState() const override {
        auto& self = const_cast<ImportedModelExchange3&>(*this);
        fmi3FMUState state = nullptr;
        self.check(api_.getFMUState(instance_, &state), "fmi3GetFMUState", "capturing its state for a checkpoint", std::nan(""));
        size_t size = 0;
        const auto sizeStatus = api_.serializedFMUStateSize(instance_, state, &size);
        if (sizeStatus > fmi3Warning) {
            api_.freeFMUState(instance_, &state);
            self.check(sizeStatus, "fmi3SerializedFMUStateSize", "", std::nan(""));
        }
        std::vector<std::byte> bytes(size);
        const auto status = api_.serializeFMUState(instance_, state, reinterpret_cast<fmi3Byte*>(bytes.data()), size);
        api_.freeFMUState(instance_, &state);
        self.check(status, "fmi3SerializeFMUState", "", std::nan(""));
        return bytes;
    }

    void restoreState(std::span<const std::byte> payload) override {
        fmi3FMUState state = nullptr;
        check(api_.deserializeFMUState(instance_, reinterpret_cast<const fmi3Byte*>(payload.data()), payload.size(), &state),
            "fmi3DeserializeFMUState", "restoring a checkpoint", std::nan(""));
        const auto status = api_.setFMUState(instance_, state);
        api_.freeFMUState(instance_, &state);
        check(status, "fmi3SetFMUState", "restoring a checkpoint", std::nan(""));
    }

    void release() noexcept override {
        if (!instance_) return;
        terminate();
        if (mayFree()) api_.freeInstance(instance_);
        instance_ = nullptr;
    }

    LoadedLibrary library_;
    Fmi3ModelExchangeApi api_;
    fmi3Instance instance_ = nullptr;
};

inline std::unique_ptr<konjugate::sdk::v1::NodeProvider> makeImportedModelExchange2(ImportedModelExchangeSpec spec) {
    return std::make_unique<ImportedModelExchange2>(std::move(spec));
}

inline std::unique_ptr<konjugate::sdk::v1::NodeProvider> makeImportedModelExchange3(ImportedModelExchangeSpec spec) {
    return std::make_unique<ImportedModelExchange3>(std::move(spec));
}

} // namespace konjugate::fmi
