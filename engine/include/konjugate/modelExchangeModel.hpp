/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

#include <cstddef>
#include <memory>
#include <stdexcept>
#include <vector>

namespace konjugate::sdk::v1 {

// Thrown by an evaluation whose states are outside what the model can compute (a program's OutOfDomain, a value that is not a finite
// number): the glue answers fmi2Discard / fmi3Discard, so a host's solver may try a smaller step.
struct EvaluationRefused : std::runtime_error {
    using std::runtime_error::runtime_error;
};

// What one event update gave (fmi2NewDiscreteStates' fmi2EventInfo, fmi3UpdateDiscreteStates' out-arguments): every round of the instant
// is taken inside one update, so no further update is needed at it.
struct EventStep {
    bool continuousStatesChanged = false;
    bool nominalsChanged = false;
    bool terminate = false;
    bool nextEventTimeDefined = false;
    double nextEventTime = 0.0;
};

// The contract a generated Model Exchange FMU model source implements (src/fmiModelExchangeCodeGen.mjs; docs/proposals/modelExchange.md,
// Export), beside SimulationModel for Co-Simulation: the host's solver sets the time and the continuous states (the model's integrated
// Rate states, in its state order) and reads their derivatives, which are the engine's right-hand side with the Updates held, and the
// event indicators (the switching functions g = a - b of the model's conditions, resets and crossings). At an event the model applies its
// resets, its Updates (a time event at each global step) and reads its conditions again. fmi2ModelExchangeGlue.cpp drives this interface
// behind the FMI 2.0 Model Exchange C API, and fmi3ModelExchangeGlue.cpp behind FMI 3.0's -- see docs/codeExport.md.
class ModelExchangeModel {
public:
    virtual ~ModelExchangeModel() = default;

    // A parameter's, an input's or (with ports) an in port's value, by its value reference.
    virtual void setInput(int valueReference, double value) = 0;
    // Any variable's value by its value reference: a state, a parameter, a state's derivative or (FMI 3.0) an event indicator.
    virtual double getOutput(int valueReference) = 0;

    virtual std::size_t continuousStateCount() const = 0;
    virtual std::size_t eventIndicatorCount() const = 0;

    // The run's start (fmi2SetupExperiment, fmi3EnterInitializationMode); then, at fmi2/fmi3ExitInitializationMode, the model is set up
    // as the engine sets a run up (its programs started, its Updates settled, its conditions read without firing).
    virtual void startAt(double startTime) = 0;
    virtual void exitInitialization() = 0;

    virtual void setTime(double time) = 0;
    virtual double time() const = 0;
    virtual void setContinuousStates(const double* states) = 0;
    // One continuous state set by its value reference (FMI 3.0's fmi3SetFloat64 on a continuous-time state, FMI 3.0.2 §3.2.1 and §2.3.5),
    // taking effect as setContinuousStates does: false when the value reference is no continuous state.
    virtual bool setContinuousState(int valueReference, double value) { (void)valueReference; (void)value; return false; }
    virtual void getContinuousStates(double* states) const = 0;
    virtual void getNominals(double* nominals) const = 0;
    virtual void getDerivatives(double* derivatives) = 0;
    virtual void getEventIndicators(double* indicators) = 0;

    // The event update at the current time (the host entered Event Mode): every round of the instant.
    virtual EventStep eventUpdate() = 0;
    // The host's mode (fmi2/fmi3EnterEventMode, EnterContinuousTimeMode): an input set in Event Mode is a jump, which crosses nothing.
    // Whether the host is to tell each step it accepts (a model with algebraic states keeps them there), and that step told.
    virtual bool needsCompletedIntegratorStep() const { return false; }
    virtual void completedIntegratorStep() {}
    virtual void enteredEventMode() {}
    virtual void enteredContinuousTimeMode() {}
    // The next time event after the current time (a global step's Updates, a schedule's corner), when there is one.
    virtual bool nextEventTime(double& time) = 0;

    // Directional derivatives (fmi2GetDirectionalDerivative, fmi3GetDirectionalDerivative), when every column of the model's Jacobian is
    // exact: sensitivity[i] = sum_j d unknown_i / d known_j seed[j], the unknowns derivatives or outputs, the knowns continuous states or
    // inputs.
    virtual bool providesDirectionalDerivatives() const { return false; }
    virtual void directionalDerivative(const unsigned int*, std::size_t, const unsigned int*, std::size_t, const double*, double*) {
        throw std::logic_error("Directional derivatives are not provided by this model.");
    }

    // The FMU state: states, parameters, Updates, conditions' latches, resets' held flags and programs' memory (no solver memory, which
    // is the host's), and the time.
    virtual bool supportsStateCapture() const { return false; }
    virtual std::vector<double> captureState() const { throw std::logic_error("State capture is not supported by this model."); }
    virtual void restoreState(const std::vector<double>&) { throw std::logic_error("State restore is not supported by this model."); }
    // Whether a state (deserialized) is one this model wrote: its header names the model and the layout's version. restoreState
    // refuses any other, and one it cannot read whole, leaving the model as it was.
    virtual bool acceptsState(const std::vector<double>&) const { return true; }
};

std::unique_ptr<ModelExchangeModel> createModelExchangeModel();

} // namespace konjugate::sdk::v1
