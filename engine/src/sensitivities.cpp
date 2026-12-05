/* Copyright © 2026 Zenin Easa Panthakkalakath */

#include "sensitivities.hpp"
#include "jacobianAssembly.hpp"

#include <cmath>
#include <limits>
#include <stdexcept>

namespace konjugate {

namespace {

constexpr std::size_t none = std::numeric_limits<std::size_t>::max();

// Which tuned quantity a compiled parameter carries the value of, or none: a shared one reaches every parameter linked to it (its
// controlId), an own one only itself. A parameter that follows a stored schedule reads the schedule, not its value, so it carries none.
std::size_t tunedIndexOf(const CompiledParameter& parameter, const std::vector<SensitivityParameter>& parameters) {
    if (parameter.schedule) return none;
    for (std::size_t index = 0; index < parameters.size(); ++index) {
        const auto& tuned = parameters[index];
        if (tuned.initialValue) continue;
        if (tuned.shared ? parameter.controlId == tuned.id : parameter.id == tuned.id && parameter.controlId == tuned.id) return index;
    }
    return none;
}

}

std::optional<std::string> sensitivitiesUnsupported(const ExecutionPlan& plan, const IntegrationSettings& integration) {
    if (integration.method != IntegrationMethod::nodeByNode) {
        return "the model runs " + std::string(integrationMethodName(integration.method)) + ", whose steps are not differentiated yet";
    }
    if (!plan.updateSteps.empty()) return "the model has Updates, which are not differentiated yet";
    for (const auto& node : plan.nodes) {
        if (node.nodeProvider) return "a node is a program or an FMU, which gives no derivatives";
        if (node.semiImplicit) return "a node integrates semi-implicitly, which is not differentiated yet";
        if (node.verlet) return "a node integrates by Verlet, which is not differentiated yet";
        for (const auto& task : node.contributions) {
            if (task.implementation != ContributionImplementation::equation) return "a term is a program, which gives no derivatives";
            if (!task.latchSlots.empty()) return "a condition is latched, which is not differentiated yet";
            for (std::size_t binding = 0; binding < task.bindings.size(); ++binding) {
                try {
                    static_cast<void>(differentiateExpression(task.expression, binding));
                } catch (const std::exception&) {
                    return "an equation uses an operation that cannot be differentiated";
                }
            }
        }
    }
    return std::nullopt;
}

// One equation's derivative with respect to one of its bindings, and what the binding reads.
struct SensitivityTracker::DerivativeTerm {
    std::size_t binding = 0;
    CompiledExpression expression;
    ExpressionProgram program;
    BindingSource source = BindingSource::localState;
    // The node's own index of a local state, the plan's index of a snapshot state, or the tuned quantity a parameter carries.
    std::size_t index = none;
};

struct SensitivityTracker::TaskTerms {
    std::vector<DerivativeTerm> terms;
    double sign = 1.0;
};

SensitivityTracker::SensitivityTracker(const ExecutionPlan& plan, std::vector<SensitivityParameter> parameters)
    : plan_(plan), parameters_(std::move(parameters)) {
    const auto count = parameters_.size();
    sensitivities_.assign(plan.initialStates.size() * count, 0.0);
    // A tuned initial value moves its own state one for one at the start.
    for (std::size_t index = 0; index < count; ++index) {
        if (!parameters_[index].initialValue) continue;
        const auto found = plan.stateIndexes.find(parameters_[index].id);
        if (found != plan.stateIndexes.end()) sensitivities_[found->second * count + index] = 1.0;
    }
    resultOrder_.reserve(plan.stateIds.size());
    for (const auto stateId : plan.stateIds) resultOrder_.push_back(plan.stateIndexes.at(stateId));
    nodeTerms_.resize(plan.nodes.size());
    for (std::size_t nodeIndex = 0; nodeIndex < plan.nodes.size(); ++nodeIndex) {
        const auto& node = plan.nodes[nodeIndex];
        auto& tasks = nodeTerms_[nodeIndex];
        tasks.resize(node.contributions.size());
        for (std::size_t taskIndex = 0; taskIndex < node.contributions.size(); ++taskIndex) {
            const auto& task = node.contributions[taskIndex];
            auto& compiled = tasks[taskIndex];
            compiled.sign = task.negateOutput ? -1.0 : 1.0;
            for (std::size_t binding = 0; binding < task.bindings.size(); ++binding) {
                const auto& bound = task.bindings[binding];
                if (bound.source == BindingSource::simulationTime) continue;
                DerivativeTerm term;
                term.binding = binding;
                term.source = bound.source;
                if (bound.source == BindingSource::parameter) {
                    term.index = bound.parameterIndex < task.parameters.size() ? tunedIndexOf(task.parameters[bound.parameterIndex], parameters_) : none;
                    if (term.index == none) continue;
                } else {
                    term.index = bound.valueIndex;
                }
                auto derivative = differentiateExpression(task.expression, binding);
                if (!derivative) continue;
                term.program = compileExpressionProgram(*derivative);
                term.expression = std::move(*derivative);
                compiled.terms.push_back(std::move(term));
            }
        }
    }
}

SensitivityTracker::~SensitivityTracker() = default;

std::vector<double> SensitivityTracker::sample() const {
    const auto count = parameters_.size();
    std::vector<double> ordered(resultOrder_.size() * count);
    for (std::size_t column = 0; column < resultOrder_.size(); ++column) {
        for (std::size_t parameter = 0; parameter < count; ++parameter) ordered[column * count + parameter] = sensitivities_[resultOrder_[column] * count + parameter];
    }
    return ordered;
}

void SensitivityTracker::afterNodeByNodeStep(const StateValues& snapshot, double time, double step, const EntityValues& liveParameterValues,
                                             const std::vector<ParameterSchedule>& activeSchedules) {
    const auto count = parameters_.size();
    if (!count) return;
    // Other nodes are read as of the step's start, so their sensitivities are too.
    const auto atStart = sensitivities_;
    NodeParameterValues parameterValues;
    std::vector<EvaluatedContribution> evaluated;
    std::vector<std::vector<double>> symbolsByTask;
    std::vector<std::pair<std::size_t, double>> derivatives;
    std::vector<double> symbols;
    for (std::size_t nodeIndex = 0; nodeIndex < plan_.nodes.size(); ++nodeIndex) {
        const auto& node = plan_.nodes[nodeIndex];
        const auto& tasks = nodeTerms_[nodeIndex];
        const auto stateCount = node.stateIndexes.size();
        if (node.contributions.empty()) continue;
        // The node's own states and their sensitivities, as its substeps move them.
        StateValues local(stateCount);
        std::vector<double> localSensitivities(stateCount * count);
        for (std::size_t state = 0; state < stateCount; ++state) {
            local[state] = snapshot.at(node.stateIndexes[state]);
            for (std::size_t parameter = 0; parameter < count; ++parameter) {
                localSensitivities[state * count + parameter] = atStart[node.stateIndexes[state] * count + parameter];
            }
        }
        const double substep = step / static_cast<double>(node.substeps);
        std::vector<double> rates(stateCount * count);
        for (std::size_t index = 0; index < node.substeps; ++index) {
            const double substepTime = time + static_cast<double>(index) * substep;
            resolveParameterValuesInto(node.contributions, liveParameterValues, activeSchedules, substepTime, parameterValues);
            std::fill(rates.begin(), rates.end(), 0.0);
            for (std::size_t taskIndex = 0; taskIndex < node.contributions.size(); ++taskIndex) {
                const auto& task = node.contributions[taskIndex];
                const auto& compiled = tasks[taskIndex];
                if (compiled.terms.empty()) continue;
                // The symbols as evaluateContributionTasks binds them.
                symbols.resize(task.bindings.size());
                for (std::size_t binding = 0; binding < task.bindings.size(); ++binding) {
                    const auto& bound = task.bindings[binding];
                    if (bound.source == BindingSource::parameter) symbols[binding] = parameterValues.at(taskIndex).at(bound.parameterIndex);
                    else if (bound.source == BindingSource::localState) symbols[binding] = local.at(bound.valueIndex);
                    else if (bound.source == BindingSource::simulationTime) symbols[binding] = substepTime;
                    else symbols[binding] = snapshot.at(bound.valueIndex);
                }
                auto* rate = &rates[task.outputStateIndex * count];
                for (const auto& term : compiled.terms) {
                    const double derivative = compiled.sign * evaluateExpressionProgram(term.expression, term.program, symbols);
                    if (!std::isfinite(derivative)) throw std::runtime_error("A sensitivity's derivative is not a finite number.");
                    if (term.source == BindingSource::parameter) {
                        rate[term.index] += derivative;
                    } else {
                        const double* moved = term.source == BindingSource::localState ? &localSensitivities[term.index * count] : &atStart[term.index * count];
                        for (std::size_t parameter = 0; parameter < count; ++parameter) rate[parameter] += derivative * moved[parameter];
                    }
                }
            }
            // The next substep's states, exactly as integrateNode reaches them; the last substep's are the step's, already known.
            if (index + 1 < node.substeps) {
                evaluateContributionTasksInto(node, local, snapshot, parameterValues, substepTime, substep, nullptr, nullptr, nullptr, nullptr,
                    evaluated, symbolsByTask);
                reduceContributionsInto(evaluated, derivatives);
                for (const auto& derivative : derivatives) local.at(derivative.first) += substep * derivative.second;
            }
            for (std::size_t entry = 0; entry < rates.size(); ++entry) localSensitivities[entry] += substep * rates[entry];
        }
        for (std::size_t state = 0; state < stateCount; ++state) {
            for (std::size_t parameter = 0; parameter < count; ++parameter) {
                sensitivities_[node.stateIndexes[state] * count + parameter] = localSensitivities[state * count + parameter];
            }
        }
    }
}

}
