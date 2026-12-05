/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

// Forward sensitivities for tuning (docs/proposals/tuningGradients.md, recommendations 3 and 4): S = dx/dp, every state's derivative with
// respect to each tuned parameter, integrated beside the states by differentiating the method's own discrete steps (discretise, then
// differentiate), so the gradient is the gradient of the loss the engine computes. S is extra arrays: it never enters the error norm, the
// step control, event location or the result file, so a run that works it out gives the same result, to the bit, as one that does not.
//
// Built so far: Euler node by node, the default, with the derivatives of each equation from differentiateExpression (jacobianAssembly.hpp).
// A run whose model or method is not covered yet works out none, and says why in words (SensitivityRequest::unavailable); the fit then
// differences those parameters, as before.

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

// Why a model under a method cannot have its sensitivities worked out yet, in words; none when it can.
std::optional<std::string> sensitivitiesUnsupported(const ExecutionPlan& plan, const IntegrationSettings& integration);

// The sensitivities of one run, stepped beside it. Reads the run's states; changes nothing the run reads.
class SensitivityTracker {
public:
    SensitivityTracker(const ExecutionPlan& plan, std::vector<SensitivityParameter> parameters);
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

private:
    struct DerivativeTerm;
    struct TaskTerms;
    const ExecutionPlan& plan_;
    std::vector<SensitivityParameter> parameters_;
    std::vector<double> sensitivities_;
    // The plan's index of each of the result's states, in the result's order.
    std::vector<std::size_t> resultOrder_;
    // Per node, per contribution task: its derivatives by binding.
    std::vector<std::vector<TaskTerms>> nodeTerms_;
};

}
