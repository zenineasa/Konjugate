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

std::optional<std::string> sensitivitiesUnsupported(const ExecutionPlan& plan, const IntegrationSettings& integration,
                                                    const WholeModelPlan* whole, bool switching) {
    const bool nodeByNode = integration.method == IntegrationMethod::nodeByNode;
    const bool explicitMethod = integration.method == IntegrationMethod::rungeKutta4 || isExplicitPair(integration.method);
    if (!nodeByNode && !explicitMethod) {
        return "the model runs " + std::string(integrationMethodName(integration.method)) + ", whose steps are not differentiated yet";
    }
    if (!plan.updateSteps.empty()) return "the model has Updates, which are not differentiated yet";
    for (const auto& node : plan.nodes) {
        if (node.nodeProvider) return "a node is a program or an FMU, which gives no derivatives";
        if (nodeByNode && node.semiImplicit) return "a node integrates semi-implicitly, which is not differentiated yet";
        if (nodeByNode && node.verlet) return "a node integrates by Verlet, which is not differentiated yet";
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
    if (explicitMethod) {
        if (!whole) return "the run's whole-model plan is not known";
        if (switching) return "the model's switching conditions are located, and the jumps at them are not differentiated yet";
        if (!whole->steppedNodes.empty() || !whole->heldTerms.empty()) return "a node or a term is stepped on its own (a program), which gives no derivatives";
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

SensitivityTracker::SensitivityTracker(const ExecutionPlan& plan, std::vector<SensitivityParameter> parameters, const WholeModelPlan* whole)
    : plan_(plan), parameters_(std::move(parameters)), whole_(whole) {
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
    // Each task's derivatives by binding: with respect to each state it reads, and each tuned parameter it carries.
    const auto compile = [&](const std::vector<ContributionTask>& contributions) {
        std::vector<TaskTerms> tasks(contributions.size());
        for (std::size_t taskIndex = 0; taskIndex < contributions.size(); ++taskIndex) {
            const auto& task = contributions[taskIndex];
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
        return tasks;
    };
    nodeTerms_.reserve(plan.nodes.size());
    for (const auto& node : plan.nodes) nodeTerms_.push_back(compile(node.contributions));
    if (whole_) {
        stageTerms_.reserve(whole_->nodes.size());
        for (const auto& node : whole_->nodes) stageTerms_.push_back(compile(node.stageNode.contributions));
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

void SensitivityTracker::beginWholeModelStep(double time, const StateValues& states, const EntityValues& liveParameterValues,
                                             const std::vector<ParameterSchedule>& activeSchedules) {
    liveParameterValues_ = &liveParameterValues;
    activeSchedules_ = &activeSchedules;
    stepStartTime_ = time;
    stepStartStates_ = states;
    stageTimes_.clear();
    stageStates_.clear();
}

void SensitivityTracker::stageTangent(double time, const StateValues& stageStates, const std::vector<double>& stageSensitivities,
                                      std::vector<double>& rates) {
    const auto count = parameters_.size();
    rates.assign(stageSensitivities.size(), 0.0);
    std::vector<double> symbols;
    for (std::size_t nodeIndex = 0; nodeIndex < plan_.nodes.size(); ++nodeIndex) {
        const auto& wholeNode = whole_->nodes[nodeIndex];
        if (wholeNode.stepped) continue;
        const auto& node = plan_.nodes[nodeIndex];
        const auto& contributions = wholeNode.stageNode.contributions;
        const auto& tasks = stageTerms_[nodeIndex];
        const auto parameterValues = resolveParameterValues(contributions, *liveParameterValues_, *activeSchedules_, time);
        for (std::size_t taskIndex = 0; taskIndex < contributions.size(); ++taskIndex) {
            const auto& task = contributions[taskIndex];
            const auto& compiled = tasks[taskIndex];
            if (compiled.terms.empty()) continue;
            // The symbols as evaluateNodeStage binds them: the node's own states and other nodes' alike from the stage's values.
            symbols.resize(task.bindings.size());
            for (std::size_t binding = 0; binding < task.bindings.size(); ++binding) {
                const auto& bound = task.bindings[binding];
                if (bound.source == BindingSource::parameter) symbols[binding] = parameterValues.at(taskIndex).at(bound.parameterIndex);
                else if (bound.source == BindingSource::localState) symbols[binding] = stageStates.at(node.stateIndexes.at(bound.valueIndex));
                else if (bound.source == BindingSource::simulationTime) symbols[binding] = time;
                else symbols[binding] = stageStates.at(bound.valueIndex);
            }
            auto* rate = &rates[node.stateIndexes.at(task.outputStateIndex) * count];
            for (const auto& term : compiled.terms) {
                const double derivative = compiled.sign * evaluateExpressionProgram(term.expression, term.program, symbols);
                if (!std::isfinite(derivative)) throw std::runtime_error("A sensitivity's derivative is not a finite number.");
                if (term.source == BindingSource::parameter) {
                    rate[term.index] += derivative;
                    continue;
                }
                const auto state = term.source == BindingSource::localState ? node.stateIndexes.at(term.index) : term.index;
                const double* moved = &stageSensitivities[state * count];
                for (std::size_t parameter = 0; parameter < count; ++parameter) rate[parameter] += derivative * moved[parameter];
            }
        }
    }
}

void SensitivityTracker::explicitStep(const std::vector<double>& times, const std::vector<StateValues>& stageStates, double step,
                                      const double* a, const double* b, std::size_t stages, std::size_t stride) {
    const auto count = parameters_.size();
    const auto& integrated = whole_->integrated;
    // Stage i's dx/dp is the step's start's plus h sum_j a[i][j] dK_j/dp, every state the method does not integrate held; the step's
    // end is the start's plus h sum_i b[i] dK_i/dp. The arithmetic of the states is not repeated: the stages are the ones the run used.
    std::vector<std::vector<double>> rates(stages);
    std::vector<double> stage(sensitivities_.size());
    for (std::size_t index = 0; index < stages; ++index) {
        stage = sensitivities_;
        for (std::size_t earlier = 0; earlier < index; ++earlier) {
            const double weight = step * a[index * stride + earlier];
            if (weight == 0.0) continue;
            for (std::size_t state = 0; state < integrated.size(); ++state) {
                if (!integrated[state]) continue;
                for (std::size_t parameter = 0; parameter < count; ++parameter) stage[state * count + parameter] += weight * rates[earlier][state * count + parameter];
            }
        }
        stageTangent(times[index], stageStates[index], stage, rates[index]);
    }
    for (std::size_t index = 0; index < stages; ++index) {
        const double weight = step * b[index];
        if (weight == 0.0) continue;
        for (std::size_t state = 0; state < integrated.size(); ++state) {
            if (!integrated[state]) continue;
            for (std::size_t parameter = 0; parameter < count; ++parameter) sensitivities_[state * count + parameter] += weight * rates[index][state * count + parameter];
        }
    }
}

void SensitivityTracker::rungeKutta4Stage(std::size_t stage, double time, const StateValues& stageStates, double step) {
    if (stage == 0) {
        stageTimes_.clear();
        stageStates_.clear();
    }
    stageTimes_.push_back(time);
    stageStates_.push_back(stageStates);
    if (stage != 3) return;
    if (stageStates_.size() != 4) throw std::runtime_error("A Runge–Kutta 4 step's stages were not all seen.");
    static constexpr double a[16] = {0.0, 0.0, 0.0, 0.0, 0.5, 0.0, 0.0, 0.0, 0.0, 0.5, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0};
    static constexpr double b[4] = {1.0 / 6.0, 1.0 / 3.0, 1.0 / 3.0, 1.0 / 6.0};
    explicitStep(stageTimes_, stageStates_, step, a, b, 4, 4);
}

void SensitivityTracker::explicitPairStage(double time, const StateValues& stageStates) {
    // Only the last six are ever needed: an accepted step's stages after its first.
    if (stageStates_.size() == 6) {
        stageTimes_.erase(stageTimes_.begin());
        stageStates_.erase(stageStates_.begin());
    }
    stageTimes_.push_back(time);
    stageStates_.push_back(stageStates);
}

void SensitivityTracker::explicitPairAccepted(double time, double step, const StateValues& states, const double* a, const double* b,
                                              std::size_t stages) {
    // The accepted step's evaluations after its first are the last six made (a rejected or refused attempt is always followed by a whole
    // new one); its first stage is the step's start. Stage `stages - 1` (at the new states) carries no weight in the step.
    if (stageStates_.size() != 6 || stages != 7) throw std::runtime_error("An adaptive step's stages were not all seen.");
    std::vector<double> times{stepStartTime_};
    std::vector<StateValues> stageStates{stepStartStates_};
    for (std::size_t index = 0; index + 1 < stageStates_.size(); ++index) {
        times.push_back(stageTimes_[index]);
        stageStates.push_back(std::move(stageStates_[index]));
    }
    explicitStep(times, stageStates, step, a, b, stages - 1, stages);
    stepStartTime_ = time;
    stepStartStates_ = states;
    stageTimes_.clear();
    stageStates_.clear();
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
