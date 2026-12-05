/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

// Forward sensitivities for tuning (docs/proposals/tuningGradients.md, recommendations 3 and 4): S = dx/dp, every state's derivative with
// respect to each tuned parameter, integrated beside the states by differentiating the method's own discrete steps (discretise, then
// differentiate), so the gradient is the gradient of the loss the engine computes. S is extra arrays: it never enters the error norm, the
// step control, event location or the result file, so a run that works it out gives the same result, to the bit, as one that does not.
//
// Built so far: Euler node by node, the default, and the explicit whole-model methods (Runge–Kutta 4, Dormand–Prince 5(4) and Tsit5,
// with their error control on or off: the accepted steps differentiated with their sizes held), with the derivatives of each equation
// from differentiateExpression (jacobianAssembly.hpp). A run whose model or method is not covered yet works out none, and says why in
// words (SensitivityRequest::unavailable); the fit then differences those parameters, as before.

#include "executionPlan.hpp"
#include "wholeModelIntegration.hpp"

#include <cstddef>
#include <memory>
#include <optional>
#include <string>
#include <vector>

namespace konjugate {

// One tuned quantity: a parameter (an edge's, a term's, or a shared one, by its id) or a state's initial value (by the state's id).
struct SensitivityParameter {
    EntityId id = 0;
    bool initialValue = false;
    // A shared parameter: every parameter linked to it reads its value.
    bool shared = false;
};

// What a fit asks of a run, and what the run gives back.
struct SensitivityRequest {
    std::vector<SensitivityParameter> parameters;
    // Out: whether the run worked the sensitivities out, and if not, why, in words.
    bool computed = false;
    std::string unavailable;
    // Per recorded sample, in the result's order: dx/dp as [state * parameters.size() + parameter], the states in the result's state
    // table's order (the plan's stateIds).
    std::vector<std::vector<double>> samples;
};

// Why a model under a method cannot have its sensitivities worked out yet, in words; none when it can. `whole` is the run's whole-model
// plan under a whole-model method (which terms take part in stages, which nodes are stepped); `switching` whether it locates events.
std::optional<std::string> sensitivitiesUnsupported(const ExecutionPlan& plan, const IntegrationSettings& integration,
                                                    const WholeModelPlan* whole = nullptr, bool switching = false);

// The sensitivities of one run, stepped beside it. Reads the run's states; changes nothing the run reads.
class SensitivityTracker {
public:
    // `whole`, under a whole-model method: its plan, which the stage tangents read.
    SensitivityTracker(const ExecutionPlan& plan, std::vector<SensitivityParameter> parameters, const WholeModelPlan* whole = nullptr);
    ~SensitivityTracker();
    SensitivityTracker(const SensitivityTracker&) = delete;
    SensitivityTracker& operator=(const SensitivityTracker&) = delete;

    std::size_t parameterCount() const noexcept { return parameters_.size(); }
    // dx/dp now, as [state * parameterCount() + parameter], the states in the plan's index order.
    const std::vector<double>& current() const noexcept { return sensitivities_; }
    // The same, the states in the result's order (SensitivityRequest::samples).
    std::vector<double> sample() const;

    // One global step of Euler node by node from `time` over `step`, from `snapshot` (every state at the step's start, as the nodes read
    // it): each node's substeps differentiated as integrateNode takes them, its own states as of its substep, other nodes' as of the
    // step's start. Throws when a derivative is not a finite number.
    void afterNodeByNodeStep(const StateValues& snapshot, double time, double step, const EntityValues& liveParameterValues,
                             const std::vector<ParameterSchedule>& activeSchedules);

    // A whole-model global step begins at `time` from `states`; the parameters as the stages resolve them, for the steps that follow.
    void beginWholeModelStep(double time, const StateValues& states, const EntityValues& liveParameterValues,
                             const std::vector<ParameterSchedule>& activeSchedules);
    // Runge–Kutta 4: stage `stage` (0 .. 3) of an internal step of size `step` evaluated at `time` from `stageStates`; after the fourth,
    // the step differentiated as rungeKutta4GlobalStep takes it.
    void rungeKutta4Stage(std::size_t stage, double time, const StateValues& stageStates, double step);
    // Dormand–Prince 5(4) or Tsit5: an evaluation at `time` from `stageStates`, kept until the step it belongs to is accepted or not.
    void explicitPairStage(double time, const StateValues& stageStates);
    // The step that ended at `time` after `step` was accepted with `states`: differentiated with its tableau (a, b, the stages it
    // used) from its stages, the last evaluations kept, its size held.
    void explicitPairAccepted(double time, double step, const StateValues& states, const double* a, const double* b, std::size_t stages);

private:
    struct DerivativeTerm;
    struct TaskTerms;
    // dK/dp at a stage: the derivatives of the integrated states at (time, stageStates), moved by `stageSensitivities` (the stage's dx/dp),
    // into `rates` (states x parameters, rows of integrated states only).
    void stageTangent(double time, const StateValues& stageStates, const std::vector<double>& stageSensitivities, std::vector<double>& rates);
    // One explicit Runge–Kutta step of size `step` from its first `stages` stages (`times`, `stageStates`), with `a` (row-major, `stride`
    // entries a row) and `b`.
    void explicitStep(const std::vector<double>& times, const std::vector<StateValues>& stageStates, double step, const double* a,
                      const double* b, std::size_t stages, std::size_t stride);
    const ExecutionPlan& plan_;
    std::vector<SensitivityParameter> parameters_;
    std::vector<double> sensitivities_;
    // The plan's index of each of the result's states, in the result's order.
    std::vector<std::size_t> resultOrder_;
    // Per node, per contribution task: its derivatives by binding.
    std::vector<std::vector<TaskTerms>> nodeTerms_;
    // Under a whole-model method: its plan, each node's stage terms' derivatives, and the stages kept for the step being taken.
    const WholeModelPlan* whole_ = nullptr;
    std::vector<std::vector<TaskTerms>> stageTerms_;
    const EntityValues* liveParameterValues_ = nullptr;
    const std::vector<ParameterSchedule>* activeSchedules_ = nullptr;
    double stepStartTime_ = 0.0;
    StateValues stepStartStates_;
    std::vector<double> stageTimes_;
    std::vector<StateValues> stageStates_;
};

}
