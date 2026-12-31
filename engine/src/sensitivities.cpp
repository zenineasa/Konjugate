/* Copyright © 2026 Zenin Easa Panthakkalakath */

#include "sensitivities.hpp"
#include "instantSystem.hpp"
#include "jacobianAssembly.hpp"
#include "konjugate/integrators/bdf.hpp"
#include "konjugate/integrators/rodas4.hpp"
#include "konjugate/integrators/rodas5p.hpp"

#include <Eigen/Dense>
#include <Eigen/SparseCore>
#include <Eigen/SparseLU>

#include <algorithm>
#include <cmath>
#include <limits>
#include <span>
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
        if (tuned.initialValue || tuned.differenced) continue;
        if (tuned.shared ? parameter.controlId == tuned.id : parameter.id == tuned.id && parameter.controlId == tuned.id) return index;
    }
    return none;
}

}

namespace {

// Whether anything evaluated at stages that a sensitivity follows may depend on the time within a step: an equation using the time or a
// parameter that follows a stored schedule. A program's derivative in the time is not followed, nor needed: no parameter whose
// sensitivity is worked out reaches a program (parametersReachingPrograms), so what a program does with the time moves with none of them.
bool equationStagesReadTime(const ExecutionPlan& plan, const WholeModelPlan& whole) {
    for (std::size_t index = 0; index < plan.nodes.size(); ++index) {
        const auto& wholeNode = whole.nodes[index];
        if (wholeNode.stepped) continue;
        for (const auto& task : wholeNode.stageNode.contributions) {
            if (task.implementation != ContributionImplementation::equation) continue;
            for (const auto& compiled : task.bindings) {
                if (compiled.source == BindingSource::simulationTime) return true;
                if (compiled.source == BindingSource::parameter && compiled.parameterIndex < task.parameters.size() &&
                    task.parameters[compiled.parameterIndex].schedule) return true;
            }
        }
    }
    return false;
}

// The plan's index of a state a binding of `node`'s task reads, or none for a parameter or the time.
std::size_t boundState(const NodeExecutionPlan& node, const CompiledBinding& bound) {
    if (bound.source == BindingSource::localState) return node.stateIndexes.at(bound.valueIndex);
    if (bound.source == BindingSource::synchronizationSnapshot) return bound.valueIndex;
    return none;
}

}

ProgramTermRule programTermRule(const IntegrationSettings& integration, const ProviderEvaluator* providers) {
    // BDF too: its staggered solve needs the program's Jacobian as a matrix, at the converged point.
    const bool rosenbrock = isRosenbrock(integration.method) || integration.method == IntegrationMethod::bdf;
    const bool wholeModel = integration.method != IntegrationMethod::nodeByNode;
    // The owners of version 2 programs with memory, as (owner, kind): asked once.
    std::vector<std::pair<EntityId, std::uint8_t>> remembering;
    if (providers) for (const auto& memory : providers->programMemory()) if (!memory.fields.empty()) remembering.emplace_back(memory.owner, memory.ownerKind);
    return [rosenbrock, wholeModel, providers, remembering](const ContributionTask& task) -> std::optional<GradientLimitation> {
        if (task.implementation == ContributionImplementation::equation) return std::nullopt;
        if (task.programVersion < 2) return GradientLimitation{"termProgram", "a term is a program, which gives no derivatives", {}};
        if (rosenbrock) return GradientLimitation{"programUnderStiff", "a program's part in the stiff method's steps is not differentiated yet", {}};
        if (!providers) return std::nullopt;
        const bool memory = providers->programAdvancesEachStep(task.sourceId) || providers->programClockPeriod(task.sourceId) > 0 ||
            std::find(remembering.begin(), remembering.end(), std::make_pair(task.sourceId, task.programOwnerKind)) != remembering.end();
        if (memory) return GradientLimitation{"programMemory", "a program keeps memory, which its derivatives do not follow", {}};
        if (wholeModel && !providers->declaredPure(providerProcessKey(task))) {
            return GradientLimitation{"stepped", "a node or a term is stepped on its own (a program), which gives no derivatives", {}};
        }
        return std::nullopt;
    };
}

NodeProgramRule nodeProgramRule(const ProviderEvaluator* providers) {
    return [providers](const NodeExecutionPlan& node) -> std::optional<GradientLimitation> {
        if (!node.nodeProvider || !node.nodeProvider->withEvents) return GradientLimitation{"nodeProgram", "a node is a program or an FMU, which gives no derivatives", {}};
        // A ring of FMU outputs solved at every stage (docs/proposals/algebraicConstraints.md) is followed through the implicit function
        // theorem (stage 4), as each output alone is through its derivatives.
        if (providers && providers->nodeEventIndicatorCount(node.nodeId) > 0) {
            return GradientLimitation{"modelExchangeEvents", "an FMU has event indicators, whose events' instants are not differentiated yet", {}};
        }
        return std::nullopt;
    };
}

std::vector<std::optional<GradientLimitation>> parametersReachingPrograms(const ExecutionPlan& plan, const std::vector<SensitivityParameter>& parameters,
                                                                          const WholeModelPlan* whole, const EventPlan* events,
                                                                          const ProgramTermRule& programs, const NodeProgramRule& nodes) {
    const auto stateCount = plan.initialStates.size();
    const GradientLimitation byTerm{"termProgram", "a term is a program, which gives no derivatives", {}};
    const GradientLimitation byNode{"nodeProgram", "a node is a program or an FMU, which gives no derivatives", {}};
    const GradientLimitation byStepped{"stepped", "a node or a term is stepped on its own (a program), which gives no derivatives", {}};
    const GradientLimitation byStart{"modelExchangeStart", "an FMU works out its states at the start, from its own values and its inputs, which is not differentiated", {}};
    const GradientLimitation byDiscrete{"modelExchangeDiscrete", "an FMU's discrete output changes at its events, whose jumps are not differentiated yet", {}};
    // What a node with events followed reads at the start, where the FMU's initialization works its states out (its own states, which it
    // sets there whatever the file's starts, and what it binds); and the Updates' graph, along which a start moves what is read there.
    std::vector<unsigned char> readAtStart(stateCount, 0);
    std::vector<std::vector<std::size_t>> fromStateAtStart(stateCount);
    // Reasons a node program rule gave, kept where the marks below point at them.
    std::vector<std::unique_ptr<GradientLimitation>> ownReasons;
    // Why each program term is not followed (kept here, so the reasons below can point at them), or none for one followed.
    std::vector<std::vector<std::optional<GradientLimitation>>> termReasons(plan.nodes.size());
    for (std::size_t nodeIndex = 0; nodeIndex < plan.nodes.size(); ++nodeIndex) {
        for (const auto& task : plan.nodes[nodeIndex].contributions) {
            if (task.implementation == ContributionImplementation::equation) termReasons[nodeIndex].emplace_back();
            else termReasons[nodeIndex].push_back(programs ? programs(task) : std::optional<GradientLimitation>(byTerm));
        }
    }
    // What a program reads (a state it binds, or one whose value it sets, so an equation adding to it is overwritten), with why; and what a
    // program moves (a state it adds to or sets), for the switching conditions.
    std::vector<const GradientLimitation*> read(stateCount, nullptr);
    std::vector<unsigned char> moved(stateCount, 0);
    // Per tuned parameter: read directly by a program, and why.
    std::vector<const GradientLimitation*> readDirectly(parameters.size(), nullptr);
    // The equations' graph: each state an equation reads (or each tuned parameter it carries) moves the state it adds to.
    std::vector<std::vector<std::size_t>> fromState(stateCount);
    std::vector<std::vector<std::size_t>> fromParameter(parameters.size());
    const auto markRead = [&](std::size_t state, const GradientLimitation& why) {
        if (state < stateCount && !read[state]) read[state] = &why;
    };
    const auto tunedOf = [&](const ContributionTask& task, const CompiledBinding& bound) {
        return bound.parameterIndex < task.parameters.size() ? tunedIndexOf(task.parameters[bound.parameterIndex], parameters) : none;
    };
    const auto nodeOwnedByProgram = [&](const NodeExecutionPlan& node, const GradientLimitation& why) {
        for (const auto state : node.stateIndexes) {
            markRead(state, why);
            moved[state] = 1;
        }
    };
    for (std::size_t nodeIndex = 0; nodeIndex < plan.nodes.size(); ++nodeIndex) {
        const auto& node = plan.nodes[nodeIndex];
        bool hasProgram = false;
        for (std::size_t taskIndex = 0; taskIndex < node.contributions.size(); ++taskIndex) {
            const auto& task = node.contributions[taskIndex];
            const auto output = node.stateIndexes.at(task.outputStateIndex);
            if (task.implementation != ContributionImplementation::equation) moved[output] = 1;
            // A program term not followed: what it reads is the program's; one followed is an equation here.
            const auto* program = termReasons[nodeIndex][taskIndex] ? &*termReasons[nodeIndex][taskIndex] : nullptr;
            hasProgram = hasProgram || program;
            for (const auto& bound : task.bindings) {
                if (bound.source == BindingSource::parameter) {
                    const auto tuned = tunedOf(task, bound);
                    if (tuned == none) continue;
                    if (program) { if (!readDirectly[tuned]) readDirectly[tuned] = program; }
                    else fromParameter[tuned].push_back(output);
                    continue;
                }
                const auto state = boundState(node, bound);
                if (state == none) continue;
                if (program) markRead(state, *program);
                else fromState[state].push_back(output);
            }
        }
        // A node with events followed (stage 4): each output moved by the states it reads (all of them, or those it declares it depends
        // on); a parameter it reads itself is not (an FMU gives no derivatives by its parameters); its states moved by a program for the
        // switching conditions, whose instants it does not answer for.
        const auto nodeReason = node.nodeProvider ? (nodes ? nodes(node) : std::optional<GradientLimitation>(byNode)) : std::nullopt;
        // A node with events is never stepped in a run that can follow it (its program is pure, and the rule says when it is not); before
        // a run, with no program known to be pure, the whole-model plan steps every node program.
        const bool withEvents = node.nodeProvider && node.nodeProvider->withEvents;
        const bool steppedNode = whole && nodeIndex < whole->nodes.size() && whole->nodes[nodeIndex].stepped && !withEvents;
        // Under Euler node by node a node with events is followed through its FMU alone: with terms of its own beside it, not at all.
        const bool ownTermsUnderEuler = withEvents && !whole && !node.contributions.empty();
        if (node.nodeProvider && !nodeReason && !steppedNode && !ownTermsUnderEuler) {
            const auto& provider = *node.nodeProvider;
            for (const auto& bound : provider.bindings) {
                if (bound.source != BindingSource::parameter) continue;
                const auto tuned = bound.parameterIndex < provider.parameters.size() ? tunedIndexOf(provider.parameters[bound.parameterIndex], parameters) : none;
                if (tuned != none && !readDirectly[tuned]) readDirectly[tuned] = &byNode;
            }
            for (const auto& output : provider.outputs) {
                const auto written = node.stateIndexes.at(output.stateIndex);
                for (const auto& bound : provider.bindings) {
                    if (bound.source == BindingSource::parameter || bound.source == BindingSource::simulationTime) continue;
                    // A discrete output holds what the FMU took at its last event, from whatever it reads then: moved by everything.
                    if (!output.discrete && output.declaresDependencies && std::find(output.dependsOn.begin(), output.dependsOn.end(), bound.symbol) == output.dependsOn.end()) continue;
                    const auto state = boundState(node, bound);
                    if (state != none) fromState[state].push_back(written);
                }
                if (output.discrete) markRead(written, byDiscrete);
            }
            for (const auto state : node.stateIndexes) {
                moved[state] = 1;
                readAtStart[state] = 1;
            }
            for (const auto& bound : provider.bindings) {
                if (bound.source == BindingSource::parameter || bound.source == BindingSource::simulationTime) continue;
                const auto state = boundState(node, bound);
                if (state < stateCount) readAtStart[state] = 1;
            }
        } else if (node.nodeProvider) {
            const GradientLimitation* reason = &byNode;
            if (nodeReason && nodeReason->code != "nodeProgram") {
                ownReasons.push_back(std::make_unique<GradientLimitation>(*nodeReason));
                reason = ownReasons.back().get();
            }
            // A node's own program, or an FMU: whatever it binds, and every state of its node, which it moves.
            for (const auto& bound : node.nodeProvider->bindings) {
                if (bound.source == BindingSource::parameter) {
                    const auto tuned = bound.parameterIndex < node.nodeProvider->parameters.size()
                        ? tunedIndexOf(node.nodeProvider->parameters[bound.parameterIndex], parameters) : none;
                    if (tuned != none && !readDirectly[tuned]) readDirectly[tuned] = reason;
                    continue;
                }
                markRead(boundState(node, bound), *reason);
            }
            nodeOwnedByProgram(node, *reason);
        }
        // Under Euler node by node a program inside a node of several substeps moves the substeps' states, which the sensitivities would
        // have to work out again without it.
        if (!whole && hasProgram && node.substeps > 1) nodeOwnedByProgram(node, byTerm);
        // A node stepped on its own under a whole-model method: its states are not the stages'.
        if (whole && nodeIndex < whole->nodes.size() && whole->nodes[nodeIndex].stepped && !withEvents) nodeOwnedByProgram(node, byStepped);
    }
    // The instant system's residuals (docs/proposals/algebraicConstraints.md, stage 4): by the implicit function theorem every unknown of a
    // block moves with everything any of its rows reads, so each state a residual's part reads, and each tuned parameter it carries, moves
    // every unknown of the part's block (every algebraic and found state, without the system's blocks). A program's part is differenced
    // by the states it reads, but a tuned parameter it reads itself is not followed (its g_p is not worked out); and a block with a program's
    // part or an FMU's output moves its unknowns as a program does, for the switching conditions.
    if (!plan.residualTasks.empty()) {
        const auto* system = plan.instantSystem.get();
        // Per plan state that is a row of an implicit block: the block's unknowns.
        std::vector<std::size_t> blockOfRow(stateCount, none);
        std::vector<std::vector<std::size_t>> unknownsOf;
        std::vector<unsigned char> programmedBlock;
        if (system) {
            for (const auto& block : system->blocks) {
                if (!block.implicit) continue;
                std::vector<std::size_t> unknowns;
                bool programmed = !block.programParts.empty() || !block.programNodes.empty();
                for (const auto entry : block.entries) {
                    unknowns.push_back(system->entries[entry].state);
                    if (!system->entries[entry].implicit) programmed = true;
                }
                for (const auto row : block.rows) if (system->entries[row].implicit) blockOfRow[system->entries[row].state] = unknownsOf.size();
                unknownsOf.push_back(std::move(unknowns));
                programmedBlock.push_back(programmed ? 1 : 0);
            }
        }
        // One vertex per block after the states (and one for every unknown, where no instant system says the blocks), so a residual's
        // reads reach its block's unknowns through it: edges in the bindings plus the blocks' sizes, not their product.
        unknownsOf.push_back(plan.constraintStates);
        programmedBlock.push_back(0);
        const auto everyBlock = unknownsOf.size() - 1;
        const auto vertexOf = [&](std::size_t block) { return stateCount + block; };
        fromState.resize(stateCount + unknownsOf.size());
        for (std::size_t block = 0; block < unknownsOf.size(); ++block) fromState[vertexOf(block)] = unknownsOf[block];
        for (const auto& node : plan.nodes) {
            const auto parts = plan.residualTasks.find(node.nodeId);
            if (parts == plan.residualTasks.end()) continue;
            for (const auto& task : parts->second) {
                const auto row = node.stateIndexes.at(task.outputStateIndex);
                const auto found = row < blockOfRow.size() ? blockOfRow[row] : none;
                const auto block = found == none ? everyBlock : found;
                const auto vertex = vertexOf(block);
                const bool program = task.implementation != ContributionImplementation::equation;
                const GradientLimitation* why = nullptr;
                if (program) {
                    const auto reason = programs ? programs(task) : std::optional<GradientLimitation>(byTerm);
                    ownReasons.push_back(std::make_unique<GradientLimitation>(reason ? *reason : byTerm));
                    why = ownReasons.back().get();
                    programmedBlock[block] = 1;
                }
                for (const auto& bound : task.bindings) {
                    if (bound.source == BindingSource::parameter) {
                        const auto tuned = tunedOf(task, bound);
                        if (tuned == none) continue;
                        if (program) { if (!readDirectly[tuned]) readDirectly[tuned] = why; }
                        else fromParameter[tuned].push_back(vertex);
                        continue;
                    }
                    const auto state = boundState(node, bound);
                    if (state == none) continue;
                    // A program's part followed (a pure version 2 program) is differenced by the states it reads, as an equation is read.
                    if (program && programs && !programs(task)) fromState[state].push_back(vertex);
                    else if (program) markRead(state, *why);
                    else fromState[state].push_back(vertex);
                }
            }
        }
        for (std::size_t block = 0; block < unknownsOf.size(); ++block) {
            if (programmedBlock[block]) for (const auto unknown : unknownsOf[block]) moved[unknown] = 1;
        }
    }
    // The update phase: a term worked out as an equation moves the Update it sets from what it reads, as an equation does; one worked out
    // by a program reads as a program, and the Update it sets is the program's.
    for (const auto& step : plan.updateSteps) {
        if (step.kind == UpdateStepKind::relationshipOutput) {
            const auto& output = plan.algebraicOutputs[step.index];
            const auto& relationship = plan.algebraicRelationships[output.relationship];
            for (std::size_t binding = 0; binding < relationship.bindings.size(); ++binding) {
                const auto& bound = relationship.bindings[binding];
                if (bound.source == BindingSource::parameter) {
                    const auto tuned = bound.parameterIndex < relationship.parameters.size() ? tunedIndexOf(relationship.parameters[bound.parameterIndex], parameters) : none;
                    if (tuned != none) fromParameter[tuned].push_back(step.writes);
                } else if (bound.source != BindingSource::simulationTime && relationship.stateReads[binding] != none) {
                    fromState[relationship.stateReads[binding]].push_back(step.writes);
                    fromStateAtStart[relationship.stateReads[binding]].push_back(step.writes);
                }
            }
            continue;
        }
        const auto& node = plan.nodes[step.node];
        if (step.kind == UpdateStepKind::programOutput) {
            markRead(step.writes, byNode);
            moved[step.writes] = 1;
            continue;
        }
        const auto& task = step.kind == UpdateStepKind::ownTerm ? node.algebraicTasks[step.index] : node.valueTerms[step.index];
        const bool program = task.implementation != ContributionImplementation::equation;
        if (program) {
            markRead(step.writes, byTerm);
            moved[step.writes] = 1;
        }
        for (const auto& bound : task.bindings) {
            if (bound.source == BindingSource::parameter) {
                const auto tuned = tunedOf(task, bound);
                if (tuned == none) continue;
                if (program) { if (!readDirectly[tuned]) readDirectly[tuned] = &byTerm; }
                else fromParameter[tuned].push_back(step.writes);
                continue;
            }
            const auto state = boundState(node, bound);
            if (state == none) continue;
            if (program) markRead(state, byTerm);
            else {
                fromState[state].push_back(step.writes);
                fromStateAtStart[state].push_back(step.writes);
            }
        }
    }
    // A located switch's instant moves with what its condition reads, at the rate the states move, a program's part of it included: a
    // condition reading a state a program moves is a program's to answer for.
    if (events) {
        for (const auto& function : everySwitchingFunction(plan, *events)) {
            const auto& node = plan.nodes.at(function.node);
            bool readsMoved = false;
            for (const auto* side : {&function.left, &function.right}) {
                for (const auto& bound : side->bindings) {
                    const auto state = boundState(node, bound);
                    if (state != none && moved[state]) readsMoved = true;
                }
            }
            if (!readsMoved) continue;
            for (const auto* side : {&function.left, &function.right}) {
                for (const auto& bound : side->bindings) {
                    if (bound.source == BindingSource::parameter) {
                        const auto tuned = tunedOf(*side, bound);
                        if (tuned != none && !readDirectly[tuned]) readDirectly[tuned] = &byTerm;
                        continue;
                    }
                    markRead(boundState(node, bound), byTerm);
                }
            }
        }
    }
    std::vector<std::optional<GradientLimitation>> reasons(parameters.size());
    // The vertices: the states, then the residuals' blocks (above).
    const auto vertexCount = fromState.size();
    std::vector<unsigned char> reached(vertexCount);
    std::vector<std::size_t> pending;
    for (std::size_t index = 0; index < parameters.size(); ++index) {
        if (readDirectly[index]) {
            reasons[index] = *readDirectly[index];
            continue;
        }
        std::fill(reached.begin(), reached.end(), 0);
        pending.clear();
        const auto reach = [&](std::size_t state) {
            if (state < vertexCount && !reached[state]) {
                reached[state] = 1;
                pending.push_back(state);
            }
        };
        if (parameters[index].initialValue) {
            const auto found = plan.stateIndexes.find(parameters[index].id);
            if (found != plan.stateIndexes.end()) {
                // A start an FMU reads at its initialization, or sets itself there (directly, or through the Updates settled at the start).
                reach(found->second);
                bool atStart = false;
                while (!pending.empty() && !atStart) {
                    const auto state = pending.back();
                    pending.pop_back();
                    if (state < stateCount && readAtStart[state]) atStart = true;
                    for (const auto next : fromStateAtStart[state]) reach(next);
                }
                if (atStart) {
                    reasons[index] = byStart;
                    continue;
                }
                std::fill(reached.begin(), reached.end(), 0);
                pending.clear();
                reach(found->second);
            }
        }
        for (const auto state : fromParameter[index]) reach(state);
        while (!pending.empty()) {
            const auto state = pending.back();
            pending.pop_back();
            if (state < stateCount && read[state]) {
                reasons[index] = *read[state];
                break;
            }
            for (const auto next : fromState[state]) reach(next);
        }
    }
    return reasons;
}

std::optional<GradientLimitation> sensitivitiesUnsupported(const ExecutionPlan& plan, const IntegrationSettings& integration,
                                                          const WholeModelPlan* whole, bool switching) {
    const bool nodeByNode = integration.method == IntegrationMethod::nodeByNode;
    const bool explicitMethod = integration.method == IntegrationMethod::rungeKutta4 || isExplicitPair(integration.method);
    const bool rosenbrock = isRosenbrock(integration.method);
    const bool bdf = integration.method == IntegrationMethod::bdf;
    if (!nodeByNode && !explicitMethod && !rosenbrock && !bdf) {
        return GradientLimitation{"methodNotDifferentiated", "the model runs " + std::string(integrationMethodName(integration.method)) +
            ", whose steps are not differentiated yet", std::string(integrationMethodName(integration.method))};
    }
    // Algebraic and found states (docs/proposals/algebraicConstraints.md, stage 4): their tangents come from the implicit function theorem
    // under Euler node by node, the explicit methods and BDF; a Rosenbrock step's tangent would need every residual's second derivatives
    // through z(x), so under Rosenbrock the gradient is left to whole-run differences, said in words, until a model needs it.
    if (!plan.constraintStates.empty() && rosenbrock) {
        return GradientLimitation{"constraintsUnderStiff", "some values are found at every instant, which the stiff method's steps do not differentiate", {}};
    }
    // Every equation part of a residual differentiated by each binding, as the terms are below (the residuals' map is visited in the plan's
    // node order, so the answer is the same every time).
    for (const auto& node : plan.nodes) {
        const auto parts = plan.residualTasks.find(node.nodeId);
        if (parts == plan.residualTasks.end()) continue;
        for (const auto& task : parts->second) {
            if (task.implementation != ContributionImplementation::equation) continue;
            for (std::size_t binding = 0; binding < task.bindings.size(); ++binding) {
                try {
                    static_cast<void>(differentiateExpression(task.expression, binding));
                } catch (const std::exception&) {
                    return GradientLimitation{"notDifferentiable", "an equation uses an operation that cannot be differentiated", {}};
                }
            }
        }
    }
    // Updates are differentiated as the update phase works them out, but for a ring swept to its fixed point; a ring solved at once by Newton
    // (numerics.settleRings "solve") by the implicit function theorem (afterUpdates).
    for (const auto& group : plan.settleGroups) {
        if (group.ring && !group.solve) return GradientLimitation{"updateRing", "Updates settle in a ring, which is not differentiated yet", {}};
    }
    // A version 2 node program's Updates beside settling ones are set from the values the settling started from again at the instant
    // (Simulation::updateStates), which the sensitivities do not follow.
    if (!plan.settleGroups.empty()) {
        for (const auto& node : plan.nodes) {
            if (!node.nodeProvider || node.nodeProvider->programVersion != 2 || node.nodeProvider->settles) continue;
            for (const auto& output : node.nodeProvider->outputs) {
                if (output.setsValue) return GradientLimitation{"nodeProgram", "a node is a program or an FMU, which gives no derivatives", {}};
            }
        }
    }
    // Programs and FMUs are answered for parameter by parameter (parametersReachingPrograms): the equations are what is checked here.
    for (const auto& node : plan.nodes) {
        if (nodeByNode && node.semiImplicit) return GradientLimitation{"semiImplicit", "a node integrates semi-implicitly, which is not differentiated yet", {}};
        if (nodeByNode && node.verlet) return GradientLimitation{"verlet", "a node integrates by Verlet, which is not differentiated yet", {}};
        // A reset sets a state at an instant (docs/proposals/resetAtEvent.md): the jump is not differentiated yet.
        if (node.resets) return GradientLimitation{"resets", "a node has resets, whose jumps are not differentiated yet", {}};
        for (const auto& task : node.contributions) {
            if (task.implementation != ContributionImplementation::equation) continue;
            if (!task.latchSlots.empty()) return GradientLimitation{"latched", "a condition is latched, which is not differentiated yet", {}};
            for (std::size_t binding = 0; binding < task.bindings.size(); ++binding) {
                try {
                    static_cast<void>(differentiateExpression(task.expression, binding));
                } catch (const std::exception&) {
                    return GradientLimitation{"notDifferentiable", "an equation uses an operation that cannot be differentiated", {}};
                }
            }
        }
    }
    if (rosenbrock) {
        if (integration.jacobian == JacobianMethod::finiteDifference) return GradientLimitation{"jacobianByDifferences", "the stiff method's Jacobian is by finite differences, whose steps are not differentiated", {}};
        if (whole && equationStagesReadTime(plan, *whole)) return GradientLimitation{"readsTime", "the model reads the time, whose derivative in the stiff method's steps is not differentiated yet", {}};
        // A node with events (an FMU in Model Exchange): its part of a Rosenbrock step needs its Jacobian's own derivative, which it does
        // not give; and the equations reading its outputs worked out at the stages would need theirs through them.
        for (const auto& node : plan.nodes) {
            if (node.nodeProvider && node.nodeProvider->withEvents) {
                return GradientLimitation{"programUnderStiff", "a program's part in the stiff method's steps is not differentiated yet", {}};
            }
        }
    }
    if ((explicitMethod || rosenbrock || bdf) && !whole) return GradientLimitation{"other", "the run's whole-model plan is not known", {}};
    static_cast<void>(switching);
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
    // A program term the sensitivities follow through the program itself (programTangent).
    bool program = false;
};

// One term's second derivative: with respect to a state binding (`first`, whose first derivative it differentiates) and then a state or a
// tuned parameter binding (`second`).
struct SensitivityTracker::SecondTerm {
    BindingSource firstSource = BindingSource::localState;
    std::size_t first = none;
    BindingSource secondSource = BindingSource::localState;
    std::size_t second = none;
    CompiledExpression expression;
    ExpressionProgram program;
};


// One symbol's derivative in an update step's term: the symbol (a binding, or bindings.size() + k for a relationship's definition k).
struct UpdateSymbolTerm {
    std::size_t symbol = 0;
    CompiledExpression expression;
    ExpressionProgram program;
};

// An implicit block's row's derivative by a tuned parameter one of its equation parts carries (stage 4): the residual node and part, the
// block's row, the parameter, and whether the part is negated.
struct SensitivityTracker::ParameterRowTerm {
    std::size_t residualNode = 0;
    std::size_t task = 0;
    std::size_t row = 0;
    std::size_t tuned = 0;
    bool negate = false;
    CompiledExpression expression;
    ExpressionProgram program;
};

struct SensitivityTracker::UpdateTerms {
    // Set by a program, or with no derivatives: nothing to add.
    bool skipped = false;
    double sign = 1.0;
    std::vector<UpdateSymbolTerm> output;
    // A relationship's definitions, each by the symbols before it.
    std::vector<std::vector<UpdateSymbolTerm>> definitions;
};

SensitivityTracker::SensitivityTracker(const ExecutionPlan& plan, std::vector<SensitivityParameter> parameters, const WholeModelPlan* whole,
                                       ProviderEvaluator* providers, const IntegrationSettings* integration)
    : plan_(plan), parameters_(std::move(parameters)), whole_(whole), providers_(providers), instant_(plan.instantSystem.get()) {
    if (providers_ && integration) {
        programRule_ = programTermRule(*integration, providers_);
        // A node stepped on its own under a whole-model method is not followed, whatever it is.
        nodeRule_ = [this, rule = nodeProgramRule(providers_)](const NodeExecutionPlan& node) -> std::optional<GradientLimitation> {
            const auto index = static_cast<std::size_t>(&node - plan_.nodes.data());
            if (whole_ && index < whole_->nodes.size() && whole_->nodes[index].stepped) {
                return GradientLimitation{"stepped", "a node or a term is stepped on its own (a program), which gives no derivatives", {}};
            }
            return rule(node);
        };
    }
    differencedInRun_.assign(parameters_.size(), 0);
    resultOrder_.reserve(plan.stateIds.size());
    for (const auto stateId : plan.stateIds) resultOrder_.push_back(plan.stateIndexes.at(stateId));
    // A parameter that reaches a program the run cannot follow is left to differences (checked before the terms are made, so its
    // column has none).
    checkReach(nullptr);
    compileTerms();
    // A node a program owns, or whose substeps take one not followed, moves with none of the parameters followed (so checked): its
    // sensitivities stay as they are, and its substeps are not worked out again, which would run its program again.
    skippedNodes_.assign(plan.nodes.size(), 0);
    exchangeNodes_.assign(plan.nodes.size(), 0);
    for (std::size_t nodeIndex = 0; nodeIndex < plan.nodes.size(); ++nodeIndex) {
        const auto& node = plan.nodes[nodeIndex];
        const bool program = std::any_of(node.contributions.begin(), node.contributions.end(),
            [&](const ContributionTask& task) { return task.implementation != ContributionImplementation::equation && (!programRule_ || programRule_(task)); });
        // A node with events followed through its derivatives (stage 4): never under a whole-model method when stepped on its own.
        const bool stepped = whole_ && nodeIndex < whole_->nodes.size() && whole_->nodes[nodeIndex].stepped;
        // Under Euler node by node, not with terms of its own beside the FMU (parametersReachingPrograms says so).
        const bool ownTermsUnderEuler = !whole_ && !node.contributions.empty();
        exchangeNodes_[nodeIndex] = node.nodeProvider && nodeRule_ && !nodeRule_(node) && !stepped && !ownTermsUnderEuler && providers_ ? 1 : 0;
        skippedNodes_[nodeIndex] = (node.nodeProvider && !exchangeNodes_[nodeIndex]) || (program && node.substeps > 1) ? 1 : 0;
    }
}

void SensitivityTracker::compileTerms() {
    const auto count = parameters_.size();
    sensitivities_.assign(plan_.initialStates.size() * count, 0.0);
    // A tuned initial value moves its own state one for one at the start.
    for (std::size_t index = 0; index < count; ++index) {
        if (!parameters_[index].initialValue || parameters_[index].differenced) continue;
        const auto found = plan_.stateIndexes.find(parameters_[index].id);
        if (found != plan_.stateIndexes.end()) sensitivities_[found->second * count + index] = 1.0;
    }
    // Each task's derivatives by binding: with respect to each state it reads, and each tuned parameter it carries. A program term
    // followed is marked, its part worked out from the program itself (programTangent); one not followed moves with no parameter
    // followed (checkReach), and has nothing here.
    const auto compile = [&](const std::vector<ContributionTask>& contributions) {
        std::vector<TaskTerms> tasks(contributions.size());
        for (std::size_t taskIndex = 0; taskIndex < contributions.size(); ++taskIndex) {
            const auto& task = contributions[taskIndex];
            auto& compiled = tasks[taskIndex];
            compiled.sign = task.negateOutput ? -1.0 : 1.0;
            if (task.implementation != ContributionImplementation::equation) {
                compiled.program = programRule_ && !programRule_(task);
                continue;
            }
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
    nodeTerms_.clear();
    nodeTerms_.reserve(plan_.nodes.size());
    for (const auto& node : plan_.nodes) nodeTerms_.push_back(compile(node.contributions));
    stageTerms_.clear();
    secondTerms_.clear();
    if (whole_) {
        stageTerms_.reserve(whole_->nodes.size());
        for (const auto& node : whole_->nodes) stageTerms_.push_back(compile(node.stageNode.contributions));
    }
    // The instant system's implicit rows' derivatives by the tuned parameters their equation parts carry (g_p), from the residual nodes and
    // from their latched copies alike, each part's row found as differentiateBlockParts finds it.
    blockParameterTerms_.clear();
    latchedBlockParameterTerms_.clear();
    if (instant_ && instant_->residualNodes) {
        const auto& system = *instant_;
        const auto compileBlock = [&](const InstantBlock& block, const std::vector<NodeExecutionPlan>& nodes) {
            std::vector<ParameterRowTerm> terms;
            std::vector<std::size_t> rowOfState(system.entryOfState.size(), none);
            for (std::size_t row = 0; row < block.rows.size(); ++row) {
                const auto& equation = system.entries[block.rows[row]];
                if (equation.implicit) rowOfState[equation.state] = row;
            }
            for (const auto planNode : block.residualNodes) {
                const auto residualNode = system.residualNodeOf[planNode];
                if (residualNode == none || residualNode >= nodes.size()) continue;
                const auto& node = nodes[residualNode];
                for (std::size_t task = 0; task < node.contributions.size(); ++task) {
                    const auto& part = node.contributions[task];
                    const auto row = rowOfState[node.stateIndexes.at(part.outputStateIndex)];
                    if (row == none || part.implementation != ContributionImplementation::equation) continue;
                    for (std::size_t binding = 0; binding < part.bindings.size(); ++binding) {
                        const auto& bound = part.bindings[binding];
                        if (bound.source != BindingSource::parameter || bound.parameterIndex >= part.parameters.size()) continue;
                        const auto tuned = tunedIndexOf(part.parameters[bound.parameterIndex], parameters_);
                        if (tuned == none) continue;
                        auto derivative = differentiateExpression(part.expression, binding);
                        if (!derivative) continue;
                        ParameterRowTerm term;
                        term.residualNode = residualNode;
                        term.task = task;
                        term.row = row;
                        term.tuned = tuned;
                        term.negate = part.negateOutput;
                        term.program = compileExpressionProgram(*derivative);
                        term.expression = std::move(*derivative);
                        terms.push_back(std::move(term));
                    }
                }
            }
            return terms;
        };
        for (const auto& block : system.blocks) {
            const bool implicit = block.newton && block.implicit;
            blockParameterTerms_.push_back(implicit ? compileBlock(block, *system.residualNodes) : std::vector<ParameterRowTerm>{});
            latchedBlockParameterTerms_.push_back(implicit && system.latchedResidualNodes ? compileBlock(block, *system.latchedResidualNodes) : std::vector<ParameterRowTerm>{});
        }
    }
}

SensitivityTracker::~SensitivityTracker() = default;

void SensitivityTracker::checkReach(const EventPlan* events) {
    const auto reasons = parametersReachingPrograms(plan_, parameters_, whole_, events, programRule_, nodeRule_);
    for (std::size_t index = 0; index < parameters_.size(); ++index) {
        if (!reasons[index] || parameters_[index].differenced) continue;
        parameters_[index].differenced = true;
        differencedInRun_[index] = 1;
        if (!differencedInRunReason_) differencedInRunReason_ = reasons[index];
    }
}

std::vector<double> SensitivityTracker::sample() const {
    const auto count = parameters_.size();
    std::vector<double> ordered(resultOrder_.size() * count);
    for (std::size_t column = 0; column < resultOrder_.size(); ++column) {
        for (std::size_t parameter = 0; parameter < count; ++parameter) ordered[column * count + parameter] = sensitivities_[resultOrder_[column] * count + parameter];
    }
    return ordered;
}

void SensitivityTracker::beginWholeModelStep(double time, const StateValues& states, const EntityValues& liveParameterValues,
                                             const std::vector<ParameterSchedule>& activeSchedules, double stageStepSize) {
    stageStepSize_ = stageStepSize;
    liveParameterValues_ = &liveParameterValues;
    activeSchedules_ = &activeSchedules;
    stepStartTime_ = time;
    stepStartStates_ = states;
    stageTimes_.clear();
    stageStates_.clear();
    stageLatches_.clear();
}

void SensitivityTracker::programTangent(const ContributionTask& task, const std::vector<double>& symbols, double time, double step, double sign,
                                        const std::function<const double*(std::size_t)>& moved, double* rate) {
    const auto count = parameters_.size();
    const auto bindings = task.bindings.size();
    // Each input's dx/dp row: a state's sensitivities, a tuned parameter's unit column, nothing for the time or another parameter.
    std::vector<const double*> rows(bindings, nullptr);
    std::vector<std::size_t> unit(bindings, none);
    bool any = false;
    for (std::size_t binding = 0; binding < bindings; ++binding) {
        const auto& bound = task.bindings[binding];
        if (bound.source == BindingSource::simulationTime) continue;
        if (bound.source == BindingSource::parameter) {
            unit[binding] = bound.parameterIndex < task.parameters.size() ? tunedIndexOf(task.parameters[bound.parameterIndex], parameters_) : none;
            any = any || unit[binding] != none;
            continue;
        }
        rows[binding] = moved(binding);
        any = any || rows[binding];
    }
    if (!any) return;
    const auto direction = [&](std::size_t binding, std::size_t parameter) {
        if (unit[binding] != none) return unit[binding] == parameter ? 1.0 : 0.0;
        return rows[binding] ? rows[binding][parameter] : 0.0;
    };
    // The program's own Jacobian, when it supplies one: exact in the states it reads. It gives a state's entries (programs.md, Jacobians
    // for Stiff), so a tuned parameter the program reads itself is still moved locally below.
    const bool supplied = providers_->suppliesJacobian(task);
    if (supplied) {
        std::vector<std::vector<double>> derivatives;
        if (!providers_->evaluateJacobianBatch({&task}, {std::span<const double>(symbols)}, time, step, derivatives) || derivatives.size() != 1 ||
            derivatives.front().size() != bindings) {
            throw std::runtime_error("A program that gives its Jacobian gave none for its sensitivities.");
        }
        for (std::size_t parameter = 0; parameter < count; ++parameter) {
            double value = 0.0;
            for (std::size_t binding = 0; binding < bindings; ++binding) if (rows[binding]) value += derivatives.front()[binding] * rows[binding][parameter];
            if (!std::isfinite(value)) throw std::runtime_error("A program's derivative for its sensitivities is not a finite number.");
            rate[parameter] += sign * value;
        }
    }
    // Otherwise (and for the parameters the program reads itself) a directional difference along each parameter's dx/dp, against the
    // program at the inputs as they are: the step a square root of the rounding, relative to the inputs moved, so the difference is good
    // to about eight digits.
    const auto along = [&](std::size_t binding, std::size_t parameter) {
        if (supplied && unit[binding] == none) return 0.0;
        return direction(binding, parameter);
    };
    std::vector<std::vector<double>> inputs{symbols};
    std::vector<std::size_t> which;
    std::vector<double> steps;
    for (std::size_t parameter = 0; parameter < count; ++parameter) {
        if (parameters_[parameter].differenced) continue;
        double size = 0.0, scale = 0.0;
        for (std::size_t binding = 0; binding < bindings; ++binding) {
            const double moving = along(binding, parameter);
            if (moving == 0.0) continue;
            size = std::max(size, std::abs(moving));
            scale = std::max(scale, std::abs(symbols[binding]));
        }
        if (size == 0.0) continue;
        const double h = 1.4901161193847656e-8 * std::max(scale, 1.0) / size;
        auto shifted = symbols;
        for (std::size_t binding = 0; binding < bindings; ++binding) shifted[binding] += h * along(binding, parameter);
        inputs.push_back(std::move(shifted));
        which.push_back(parameter);
        steps.push_back(h);
    }
    if (which.empty()) return;
    // One call each: a batch holds one evaluation of an instance, whose inputs it keeps while evaluating.
    std::vector<double> values;
    values.reserve(inputs.size());
    for (const auto& input : inputs) {
        const auto value = providers_->evaluateBatch({&task}, {std::span<const double>(input)}, time, step);
        if (value.size() != 1) throw std::runtime_error("A program gave the wrong number of values for its sensitivities.");
        values.push_back(value.front());
    }
    for (std::size_t index = 0; index < which.size(); ++index) {
        const double value = (values[index + 1] - values[0]) / steps[index];
        if (!std::isfinite(value)) throw std::runtime_error("A program's derivative for its sensitivities is not a finite number.");
        rate[which[index]] += sign * value;
    }
}

void SensitivityTracker::stageTangent(double time, const StateValues& givenStates, const std::vector<double>& givenSensitivities,
                                      std::vector<double>& rates, const std::vector<double>* latches) {
    const auto count = parameters_.size();
    rates.assign(givenSensitivities.size(), 0.0);
    // With nodes with events' outputs worked out at the stages: those outputs as of this stage, and their sensitivities from what they read.
    StateValues stagedStates;
    std::vector<double> stagedSensitivities;
    // The latches the stage read, which a residual's part with a condition reads too (the current ones when none are given).
    const auto* stageLatches = latches ? latches : latches_;
    const bool withStageValues = staged(time, givenStates, stagedStates, stageLatches);
    if (withStageValues) {
        stagedSensitivities = givenSensitivities;
        // With the instant system: every value found at the stage moved by the implicit function theorem (stage 4); in the mass-matrix form
        // the algebraic states are the method's, moved as given.
        if (instant_) instantTangent(time, stagedStates, stagedSensitivities, count, true, false, stageLatches, !massMatrix_);
        else stageValueSensitivities(time, stagedStates, stagedSensitivities);
    }
    const auto& stageStates = withStageValues ? stagedStates : givenStates;
    const auto& stageSensitivities = withStageValues ? stagedSensitivities : givenSensitivities;
    std::vector<double> symbols;
    std::vector<double> entries;
    for (std::size_t nodeIndex = 0; nodeIndex < plan_.nodes.size(); ++nodeIndex) {
        const auto& wholeNode = whole_->nodes[nodeIndex];
        if (wholeNode.stepped) continue;
        const auto& node = plan_.nodes[nodeIndex];
        // A node with events followed: each rate it gives moved by what it reads, J dx/dp.
        if (exchangeNodes_[nodeIndex]) {
            exchangeDerivatives(nodeIndex, time, stageStates, entries);
            const auto& provider = *node.nodeProvider;
            const auto columns = provider.bindings.size();
            for (std::size_t output = 0; output < provider.outputs.size(); ++output) {
                if (provider.outputs[output].stageValue || provider.outputs[output].setsValue || provider.outputs[output].residual) continue;
                auto* rate = &rates[node.stateIndexes.at(provider.outputs[output].stateIndex) * count];
                for (std::size_t binding = 0; binding < columns; ++binding) {
                    const double derivative = entries[output * columns + binding];
                    const auto state = derivative == 0.0 ? none : boundState(node, provider.bindings[binding]);
                    if (state == none) continue;
                    const double* moved = &stageSensitivities[state * count];
                    for (std::size_t parameter = 0; parameter < count; ++parameter) rate[parameter] += derivative * moved[parameter];
                }
            }
        }
        const auto& contributions = wholeNode.stageNode.contributions;
        const auto& tasks = stageTerms_[nodeIndex];
        const auto parameterValues = resolveParameterValues(contributions, *liveParameterValues_, *activeSchedules_, time);
        for (std::size_t taskIndex = 0; taskIndex < contributions.size(); ++taskIndex) {
            const auto& task = contributions[taskIndex];
            const auto& compiled = tasks[taskIndex];
            if (compiled.program) {
                stageSymbols(nodeIndex, taskIndex, time, stageStates, parameterValues, symbols);
                programTangent(task, symbols, time, stageStepSize_, compiled.sign, [&](std::size_t binding) -> const double* {
                    const auto& bound = task.bindings[binding];
                    const auto state = bound.source == BindingSource::localState ? node.stateIndexes.at(bound.valueIndex) : bound.valueIndex;
                    return &stageSensitivities[state * count];
                }, &rates[node.stateIndexes.at(task.outputStateIndex) * count]);
                continue;
            }
            if (compiled.terms.empty()) continue;
            stageSymbols(nodeIndex, taskIndex, time, stageStates, parameterValues, symbols, latches);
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

namespace {

// The step a scheduled parameter's rate is taken over, backwards from the time: exact for a linear piece (the schedules' interpolation)
// to the rounding of its values, which this keeps near 1e-10 of them.
double scheduleStep(double time) { return 1e-6 * std::max(1.0, std::abs(time)); }

// The instant system's statistics as they were, put back when a solve beside the run (the sensitivities') is done: the run's summary counts
// the run's own solves alone.
struct KeptStatistics {
    InstantSystem& system;
    InstantStatistics statistics = system.statistics;
    std::vector<InstantStatistics> nodeStatistics = system.nodeStatistics;
    ~KeptStatistics() {
        system.statistics = statistics;
        system.nodeStatistics = nodeStatistics;
    }
};

// Each Newton block's kept start replaced by its tear values in `states` (null: nothing replaced) while a solve beside the run starts from
// them, and put back after: the kept residual is cleared meanwhile, so the solve does not take the start for the point kept.
struct KeptGuesses {
    InstantSystem& system;
    std::vector<std::vector<double>> guesses;
    std::vector<std::vector<double>> residuals;
    KeptGuesses(InstantSystem& instant, const StateValues* states) : system(instant) {
        if (!states) return;
        guesses.resize(system.kept.size());
        residuals.resize(system.kept.size());
        for (std::size_t index = 0; index < system.kept.size(); ++index) {
            auto& kept = system.kept[index];
            if (!kept.ready) continue;
            guesses[index] = kept.guess;
            residuals[index] = std::move(kept.residual);
            kept.residual.clear();
            const auto& tears = system.blocks[index].tears;
            for (std::size_t tear = 0; tear < tears.size() && tear < kept.guess.size(); ++tear) {
                kept.guess[tear] = states->at(system.entries[tears[tear]].state);
            }
        }
    }
    ~KeptGuesses() {
        for (std::size_t index = 0; index < guesses.size(); ++index) {
            if (!system.kept[index].ready) continue;
            system.kept[index].guess = std::move(guesses[index]);
            system.kept[index].residual = std::move(residuals[index]);
        }
    }
};

}

bool SensitivityTracker::staged(double time, const StateValues& states, StateValues& staged, const std::vector<double>* latches, bool jump,
                                bool fromStates) const {
    if (instant_) {
        if (!liveParameterValues_ || !activeSchedules_) return false;
        staged = states;
        const KeptStatistics kept{*plan_.instantSystem};
        const KeptGuesses guesses{*plan_.instantSystem, fromStates ? &states : nullptr};
        if (fromStates && !(massMatrix_ && !jump)) {
            applyInstantSystem(plan_, staged, *liveParameterValues_, *activeSchedules_, time, providers_, InstantSolve::jump, latches);
        } else if (massMatrix_ && !jump) {
            std::vector<double> residuals(states.size(), 0.0);
            evaluateInstantResiduals(plan_, staged, *liveParameterValues_, *activeSchedules_, residualAt(time), providers_, latches, residuals);
        } else {
            applyInstantSystem(plan_, staged, *liveParameterValues_, *activeSchedules_, time, providers_, jump ? InstantSolve::jump : InstantSolve::stage, latches);
        }
        return true;
    }
    if (plan_.stageValueNodes.empty() || !providers_ || !liveParameterValues_ || !activeSchedules_) return false;
    staged = states;
    applyInstantSystem(plan_, staged, *liveParameterValues_, *activeSchedules_, time, providers_);
    return true;
}

bool SensitivityTracker::isAlgebraic(std::size_t state) const {
    if (!instant_ || state >= instant_->entryOfState.size()) return false;
    const auto entry = instant_->entryOfState[state];
    return entry != none && instant_->entries[entry].implicit;
}

void SensitivityTracker::blockRowDerivatives(std::size_t blockIndex, double time, const StateValues& states, const std::vector<double>* latches,
                                             std::vector<RowDerivative>& out, std::vector<std::size_t>& unknowns) const {
    const auto& system = *instant_;
    const auto& block = system.blocks[blockIndex];
    out.clear();
    unknowns.clear();
    if (block.implicit) {
        // Its rows matched to its tears, which are every unknown in it (implicit blocks are not torn).
        constraintRowDerivatives(plan_, system, block, states, time, *liveParameterValues_, *activeSchedules_, providers_, out, latches);
        for (const auto tear : block.tears) unknowns.push_back(system.entries[tear].state);
        return;
    }
    // A loop of FMU outputs, untorn: each output's row y - h(inputs), 1 by itself less h's derivatives by what it reads.
    std::vector<double> entries;
    for (std::size_t row = 0; row < block.entries.size(); ++row) {
        const auto& at = system.entries[block.entries[row]];
        unknowns.push_back(at.state);
        out.push_back({row, at.state, 1.0});
        const auto& node = plan_.nodes[at.node];
        const auto& provider = *node.nodeProvider;
        exchangeDerivatives(at.node, time, states, entries);
        const auto columns = provider.bindings.size();
        const auto& output = provider.outputs[at.output];
        for (std::size_t binding = 0; binding < columns; ++binding) {
            const auto& bound = provider.bindings[binding];
            if (output.declaresDependencies && std::find(output.dependsOn.begin(), output.dependsOn.end(), bound.symbol) == output.dependsOn.end()) continue;
            const auto state = boundState(node, bound);
            if (state == none) continue;
            out.push_back({row, state, -entries.at(at.output * columns + binding)});
        }
    }
}

void SensitivityTracker::addParameterRows(std::size_t blockIndex, double time, const StateValues& states, const std::vector<double>* latches,
                                          std::size_t width, std::vector<double>& out, double sign) const {
    const auto& system = *instant_;
    const bool latched = latches && system.latchedResidualNodes;
    const auto& terms = (latched ? latchedBlockParameterTerms_ : blockParameterTerms_).at(blockIndex);
    if (terms.empty()) return;
    const auto& nodes = *(latched ? system.latchedResidualNodes : system.residualNodes);
    // Each residual node's parameters at this point, once; each part's symbols as constraintRowDerivatives binds them.
    std::vector<NodeParameterValues> parameters(nodes.size());
    std::vector<unsigned char> ready(nodes.size(), 0);
    std::vector<double> symbols;
    for (const auto& term : terms) {
        const auto& node = nodes[term.residualNode];
        if (!ready[term.residualNode]) {
            parameters[term.residualNode] = resolveParameterValues(node, *liveParameterValues_, *activeSchedules_, time);
            ready[term.residualNode] = 1;
        }
        const auto& part = node.contributions[term.task];
        symbols.assign(part.bindings.size(), 0.0);
        for (const auto slot : part.latchSlots) symbols.push_back(latches->at(slot));
        for (std::size_t binding = 0; binding < part.bindings.size(); ++binding) {
            const auto& compiled = part.bindings[binding];
            if (compiled.source == BindingSource::parameter) symbols[binding] = parameters[term.residualNode].at(term.task).at(compiled.parameterIndex);
            else if (compiled.source == BindingSource::localState) symbols[binding] = states.at(node.stateIndexes.at(compiled.valueIndex));
            else if (compiled.source == BindingSource::simulationTime) symbols[binding] = time;
            else symbols[binding] = states.at(compiled.valueIndex);
        }
        const double value = evaluateExpressionProgram(term.expression, term.program, symbols);
        if (!std::isfinite(value)) throw std::runtime_error("A sensitivity's derivative is not a finite number.");
        out[term.row * width + term.tuned] += sign * (term.negate ? -value : value);
    }
}

void SensitivityTracker::instantTangent(double time, const StateValues& states, std::vector<double>& moved, std::size_t width, bool withParameters,
                                        bool withTime, const std::vector<double>* latches, bool implicitBlocks, const std::vector<std::size_t>* onlyBlocks) const {
    const auto& system = *instant_;
    std::vector<double> entries;
    std::vector<double> value(width);
    std::vector<RowDerivative> derivatives;
    std::vector<RowDerivative> matrix;
    std::vector<std::size_t> unknowns;
    std::vector<double> right;
    std::vector<std::size_t> columnOf(states.size(), none);
    // g_t's part from the scheduled parameters an implicit block's equation parts carry: each one's derivative times its rate just before
    // the time (the side a jump's flow is taken on), into the time column.
    const auto scheduledTimeRows = [&](const InstantBlock& block) {
        const bool latched = latches && system.latchedResidualNodes;
        const auto& nodes = *(latched ? system.latchedResidualNodes : system.residualNodes);
        std::vector<std::size_t> rowOf;
        std::vector<double> symbols;
        for (const auto planNode : block.residualNodes) {
            const auto residualNode = system.residualNodeOf[planNode];
            if (residualNode == none || residualNode >= nodes.size()) continue;
            const auto& node = nodes[residualNode];
            const auto now = resolveParameterValues(node, *liveParameterValues_, *activeSchedules_, time);
            const auto earlier = resolveParameterValues(node, *liveParameterValues_, *activeSchedules_, time - scheduleStep(time));
            for (std::size_t task = 0; task < node.contributions.size(); ++task) {
                const auto& part = node.contributions[task];
                if (part.implementation != ContributionImplementation::equation) continue;
                std::size_t row = none;
                const auto output = node.stateIndexes.at(part.outputStateIndex);
                for (std::size_t index = 0; index < block.rows.size(); ++index) {
                    const auto& equation = system.entries[block.rows[index]];
                    if (equation.implicit && equation.state == output) row = index;
                }
                if (row == none) continue;
                bool bound = false;
                for (std::size_t binding = 0; binding < part.bindings.size(); ++binding) {
                    const auto& compiled = part.bindings[binding];
                    if (compiled.source != BindingSource::parameter) continue;
                    const double rate = (now.at(task).at(compiled.parameterIndex) - earlier.at(task).at(compiled.parameterIndex)) / scheduleStep(time);
                    if (rate == 0.0 || !std::isfinite(rate)) continue;
                    const auto derivative = differentiateExpression(part.expression, binding);
                    if (!derivative) continue;
                    if (!bound) {
                        symbols.assign(part.bindings.size(), 0.0);
                        for (const auto slot : part.latchSlots) symbols.push_back(latches->at(slot));
                        for (std::size_t index = 0; index < part.bindings.size(); ++index) {
                            const auto& source = part.bindings[index];
                            if (source.source == BindingSource::parameter) symbols[index] = now.at(task).at(source.parameterIndex);
                            else if (source.source == BindingSource::localState) symbols[index] = states.at(node.stateIndexes.at(source.valueIndex));
                            else if (source.source == BindingSource::simulationTime) symbols[index] = time;
                            else symbols[index] = states.at(source.valueIndex);
                        }
                        bound = true;
                    }
                    const double value = derivative->evaluate(symbols) * rate;
                    right[row * width] -= part.negateOutput ? -value : value;
                }
            }
        }
    };
    const auto one = [&](std::size_t blockIndex) {
        const auto& block = system.blocks[blockIndex];
        if (!block.newton) {
            // An output worked out alone from what it reads: its node's derivatives, for a node followed (stageValueSensitivities' rule).
            for (const auto entry : block.entries) {
                const auto& at = system.entries[entry];
                if (at.implicit || !exchangeNodes_[at.node]) continue;
                const auto& node = plan_.nodes[at.node];
                const auto& provider = *node.nodeProvider;
                const auto columns = provider.bindings.size();
                exchangeDerivatives(at.node, time, states, entries);
                std::fill(value.begin(), value.end(), 0.0);
                for (std::size_t binding = 0; binding < columns; ++binding) {
                    const double derivative = entries[at.output * columns + binding];
                    const auto state = derivative == 0.0 ? none : boundState(node, provider.bindings[binding]);
                    if (state == none) continue;
                    for (std::size_t column = 0; column < width; ++column) value[column] += derivative * moved[state * width + column];
                }
                std::copy(value.begin(), value.end(), moved.begin() + static_cast<std::ptrdiff_t>(at.state * width));
            }
            return;
        }
        if (block.implicit && !implicitBlocks) return;
        // A block holding an output of a node not followed moves with no parameter followed (parametersReachingPrograms): left as it is.
        for (const auto entry : block.entries) {
            const auto& at = system.entries[entry];
            if (!at.implicit && !exchangeNodes_[at.node]) return;
        }
        blockRowDerivatives(blockIndex, time, states, latches, derivatives, unknowns);
        const auto m = unknowns.size();
        for (std::size_t column = 0; column < m; ++column) columnOf[unknowns[column]] = column;
        matrix.clear();
        right.assign(m * width, 0.0);
        for (const auto& derivative : derivatives) {
            if (derivative.state == none) {
                if (withTime) right[derivative.row * width] -= derivative.value;
                continue;
            }
            if (columnOf[derivative.state] != none) {
                matrix.push_back({derivative.row, columnOf[derivative.state], derivative.value});
                continue;
            }
            if (derivative.value == 0.0) continue;
            const double* from = &moved[derivative.state * width];
            for (std::size_t column = 0; column < width; ++column) right[derivative.row * width + column] -= derivative.value * from[column];
        }
        if (withParameters && block.implicit) addParameterRows(blockIndex, time, states, latches, width, right, -1.0);
        if (withTime && block.implicit) scheduledTimeRows(block);
        for (const auto unknown : unknowns) columnOf[unknown] = none;
        if (!solveConstraintSystem(m, matrix, right, width)) {
            throw std::runtime_error("the values found at every instant cannot be solved for their sensitivities here");
        }
        for (std::size_t column = 0; column < m; ++column) {
            for (std::size_t index = 0; index < width; ++index) {
                const double solved = right[column * width + index];
                if (!std::isfinite(solved)) throw std::runtime_error("A sensitivity's derivative is not a finite number.");
                moved[unknowns[column] * width + index] = solved;
            }
        }
    };
    if (onlyBlocks) for (const auto block : *onlyBlocks) one(block);
    else for (std::size_t block = 0; block < system.blocks.size(); ++block) one(block);
}

void SensitivityTracker::residualTangent(double givenTime, const StateValues& states, const std::vector<double>& sensitivities, std::vector<double>& rates) const {
    // The residuals read the schedules where the run reads them (residualAt).
    const double time = residualAt(givenTime);
    const auto count = parameters_.size();
    const auto& system = *instant_;
    // The explicit values at this point and their tangents first, which the residuals may read.
    StateValues stagedStates;
    auto moved = sensitivities;
    if (!staged(time, states, stagedStates, latches_)) return;
    instantTangent(time, stagedStates, moved, count, true, false, latches_, false);
    std::vector<RowDerivative> derivatives;
    std::vector<std::size_t> unknowns;
    std::vector<double> rows;
    for (std::size_t blockIndex = 0; blockIndex < system.blocks.size(); ++blockIndex) {
        const auto& block = system.blocks[blockIndex];
        if (!block.newton || !block.implicit) continue;
        blockRowDerivatives(blockIndex, time, stagedStates, latches_, derivatives, unknowns);
        rows.assign(unknowns.size() * count, 0.0);
        for (const auto& derivative : derivatives) {
            if (derivative.state == none || derivative.value == 0.0) continue;
            const double* from = &moved[derivative.state * count];
            for (std::size_t parameter = 0; parameter < count; ++parameter) rows[derivative.row * count + parameter] += derivative.value * from[parameter];
        }
        addParameterRows(blockIndex, time, stagedStates, latches_, count, rows, 1.0);
        // Row i is written at the state it is matched to (evaluateInstantResiduals' slots): block.tears[i].
        for (std::size_t row = 0; row < unknowns.size(); ++row) {
            for (std::size_t parameter = 0; parameter < count; ++parameter) rates[unknowns[row] * count + parameter] += rows[row * count + parameter];
        }
    }
}

void SensitivityTracker::exchangeDerivatives(std::size_t nodeIndex, double time, const StateValues& states, std::vector<double>& entries) const {
    const auto& node = plan_.nodes[nodeIndex];
    const auto& provider = *node.nodeProvider;
    StateValues local(node.stateIndexes.size());
    for (std::size_t state = 0; state < local.size(); ++state) local[state] = states.at(node.stateIndexes[state]);
    const auto inputs = programInputs(provider.bindings, local, states,
        resolveTaskParameterValues(provider.parameters, *liveParameterValues_, *activeSchedules_, time), time);
    nodeDerivativesAt(node, inputs, time, *providers_, entries);
}

void SensitivityTracker::stageValueSensitivities(double time, const StateValues& states, std::vector<double>& moved) const {
    const auto count = parameters_.size();
    std::vector<double> entries;
    std::vector<double> value(count);
    for (const auto index : plan_.stageValueNodes) {
        if (!exchangeNodes_[index]) continue;
        const auto& node = plan_.nodes[index];
        const auto& provider = *node.nodeProvider;
        const auto columns = provider.bindings.size();
        exchangeDerivatives(index, time, states, entries);
        for (std::size_t output = 0; output < provider.outputs.size(); ++output) {
            if (!provider.outputs[output].stageValue) continue;
            std::fill(value.begin(), value.end(), 0.0);
            for (std::size_t binding = 0; binding < columns; ++binding) {
                const double derivative = entries[output * columns + binding];
                const auto state = derivative == 0.0 ? none : boundState(node, provider.bindings[binding]);
                if (state == none) continue;
                for (std::size_t parameter = 0; parameter < count; ++parameter) value[parameter] += derivative * moved[state * count + parameter];
            }
            const auto written = node.stateIndexes.at(provider.outputs[output].stateIndex);
            std::copy(value.begin(), value.end(), moved.begin() + static_cast<std::ptrdiff_t>(written * count));
        }
    }
}

void SensitivityTracker::stageValuesMoved(double time, const StateValues& states, const EntityValues& liveParameterValues,
                                          const std::vector<ParameterSchedule>& activeSchedules) {
    if (parameters_.empty()) return;
    // The instant system (stage 4): every value the run found at this accepted point moved by the implicit function theorem from the states
    // it reads, the algebraic states of the mass-matrix form among them (found again here by the run).
    if (instant_) {
        if (!instant_->implicit && std::none_of(exchangeNodes_.begin(), exchangeNodes_.end(), [](unsigned char followed) { return followed != 0; })) return;
        const auto* parameters = liveParameterValues_;
        const auto* schedules = activeSchedules_;
        liveParameterValues_ = &liveParameterValues;
        activeSchedules_ = &activeSchedules;
        instantTangent(time, states, sensitivities_, parameters_.size(), true, false, latches_);
        liveParameterValues_ = parameters ? parameters : liveParameterValues_;
        activeSchedules_ = schedules ? schedules : activeSchedules_;
        return;
    }
    if (plan_.stageValueNodes.empty()) return;
    if (std::none_of(exchangeNodes_.begin(), exchangeNodes_.end(), [](unsigned char followed) { return followed != 0; })) return;
    const auto* parameters = liveParameterValues_;
    const auto* schedules = activeSchedules_;
    liveParameterValues_ = &liveParameterValues;
    activeSchedules_ = &activeSchedules;
    stageValueSensitivities(time, states, sensitivities_);
    for (const auto value : sensitivities_) if (!std::isfinite(value)) throw std::runtime_error("A sensitivity's derivative is not a finite number.");
    liveParameterValues_ = parameters ? parameters : liveParameterValues_;
    activeSchedules_ = schedules ? schedules : activeSchedules_;
}

void SensitivityTracker::projected(double time, const StateValues& states, const std::vector<ProjectionLevel>& levels,
                                   const EntityValues& liveParameterValues, const std::vector<ParameterSchedule>& activeSchedules) {
    if (parameters_.empty() || !plan_.indexReduction) return;
    const auto& reduction = *plan_.indexReduction;
    const auto count = parameters_.size();
    const auto values = reductionParameterValues(reduction, liveParameterValues, activeSchedules, time);
    std::vector<std::size_t> tunedOf(reduction.parameters.size());
    for (std::size_t slot = 0; slot < reduction.parameters.size(); ++slot) tunedOf[slot] = tunedIndexOf(reduction.parameters[slot], parameters_);
    for (const auto& level : levels) {
        if (!level.entry.empty()) {
            projectedNearest(time, states, level, values, tunedOf);
            continue;
        }
        const auto rows = level.constraints.size();
        const auto moved = level.moves.size();
        std::vector<std::size_t> columnOf(states.size(), none);
        for (std::size_t column = 0; column < moved; ++column) columnOf[level.moves[column]] = column;
        // J S + G_p (rows x count), and J over the moved states (rows x moved).
        std::vector<double> rhs(rows * count, 0.0);
        std::vector<double> jacobian(rows * moved, 0.0);
        for (std::size_t row = 0; row < rows; ++row) {
            const auto& derived = reduction.derived[level.constraints[row]];
            for (const auto& [state, derivative] : derived.byState) {
                const double value = evaluateGlobal(reduction, derivative, states, values, time);
                if (columnOf[state] != none) jacobian[row * moved + columnOf[state]] = value;
                for (std::size_t parameter = 0; parameter < count; ++parameter) rhs[row * count + parameter] += value * sensitivities_[state * count + parameter];
            }
            for (const auto& [slot, derivative] : derived.byParameter) {
                const auto tuned = tunedOf[slot];
                if (tuned == none) continue;
                rhs[row * count + tuned] += evaluateGlobal(reduction, derivative, states, values, time);
            }
        }
        std::vector<RowDerivative> matrix;
        for (std::size_t a = 0; a < rows; ++a) {
            for (std::size_t b = 0; b < rows; ++b) {
                double sum = 0;
                for (std::size_t column = 0; column < moved; ++column) sum += jacobian[a * moved + column] * level.weights[column] * jacobian[b * moved + column];
                if (sum != 0) matrix.push_back({a, b, sum});
            }
        }
        // A constraint no moved state reaches (at the start, one only fixed states read) moves nothing, as the projection left it out.
        for (std::size_t row = 0; row < rows; ++row) {
            bool reached = false;
            for (std::size_t column = 0; column < moved && !reached; ++column) reached = jacobian[row * moved + column] != 0.0;
            if (!reached) matrix.push_back({row, row, 1.0});
        }
        if (!solveConstraintSystem(rows, matrix, rhs, count)) throw std::runtime_error("A projection's sensitivity could not be worked out.");
        for (std::size_t column = 0; column < moved; ++column) {
            const auto state = level.moves[column];
            for (std::size_t parameter = 0; parameter < count; ++parameter) {
                double sum = 0;
                for (std::size_t row = 0; row < rows; ++row) sum += jacobian[row * moved + column] * rhs[row * count + parameter];
                sensitivities_[state * count + parameter] -= level.weights[column] * sum;
            }
        }
    }
    for (const auto value : sensitivities_) if (!std::isfinite(value)) throw std::runtime_error("A sensitivity's derivative is not a finite number.");
}

void SensitivityTracker::projectedNearest(double time, const StateValues& states, const ProjectionLevel& level, const std::vector<double>& values,
                                          const std::vector<std::size_t>& tunedOf) {
    const auto& reduction = *plan_.indexReduction;
    const auto count = parameters_.size();
    const auto rows = level.constraints.size();
    const auto moved = level.moves.size();
    const auto stateCount = reduction.stateCount;
    std::vector<std::size_t> columnOf(states.size(), none);
    for (std::size_t column = 0; column < moved; ++column) columnOf[level.moves[column]] = column;
    // The weights relative to the largest (W~ = W / omega): the multipliers lambda~ = omega lambda are then of the constraints' own size.
    double largest = 0;
    for (const auto weight : level.weights) largest = std::max(largest, weight);
    std::vector<double> weights(moved);
    for (std::size_t column = 0; column < moved; ++column) weights[column] = level.weights[column] / largest;
    // J over the moved states, and J S + G_p over everything else (the moved states' own sensitivities are the unknowns).
    std::vector<double> jacobian(rows * moved, 0.0);
    std::vector<double> outside(rows * count, 0.0);
    for (std::size_t row = 0; row < rows; ++row) {
        const auto& derived = reduction.derived[level.constraints[row]];
        for (const auto& [state, derivative] : derived.byState) {
            const double value = evaluateGlobal(reduction, derivative, states, values, time);
            if (columnOf[state] != none) {
                jacobian[row * moved + columnOf[state]] = value;
                continue;
            }
            for (std::size_t parameter = 0; parameter < count; ++parameter) outside[row * count + parameter] += value * sensitivities_[state * count + parameter];
        }
        for (const auto& [slot, derivative] : derived.byParameter) {
            if (tunedOf[slot] != none) outside[row * count + tunedOf[slot]] += evaluateGlobal(reduction, derivative, states, values, time);
        }
    }
    std::vector<unsigned char> reached(rows, 0);
    for (std::size_t row = 0; row < rows; ++row) {
        for (std::size_t column = 0; column < moved && !reached[row]; ++column) reached[row] = jacobian[row * moved + column] != 0.0;
    }
    // The multipliers at the minimum: (J W~ J^T) lambda~ = -J (x - x0).
    std::vector<RowDerivative> normal;
    std::vector<double> multipliers(rows, 0.0);
    for (std::size_t a = 0; a < rows; ++a) {
        for (std::size_t column = 0; column < moved; ++column) {
            multipliers[a] -= jacobian[a * moved + column] * (states[level.moves[column]] - level.entry[column]);
        }
        for (std::size_t b = 0; b < rows; ++b) {
            double sum = 0;
            for (std::size_t column = 0; column < moved; ++column) sum += jacobian[a * moved + column] * weights[column] * jacobian[b * moved + column];
            if (sum != 0) normal.push_back({a, b, sum});
        }
        if (!reached[a]) {
            normal.push_back({a, a, 1.0});
            multipliers[a] = 0.0;
        }
    }
    if (!solveConstraintSystem(rows, normal, multipliers, 1)) throw std::runtime_error("A projection's sensitivity could not be worked out.");
    // The minimum's conditions differentiated: rows of the moved states, W~^-1 (dx - dx0) + K dx + L + J^T dlambda~ = 0, with K and L the
    // multipliers times the constraints' second derivatives (by the moved states, and by everything else that moves with a parameter);
    // rows of the constraints, J dx + (J S + G_p) outside = 0.
    const auto size = moved + rows;
    std::vector<RowDerivative> matrix;
    std::vector<double> rhs(size * count, 0.0);
    for (std::size_t column = 0; column < moved; ++column) {
        matrix.push_back({column, column, 1.0 / weights[column]});
        const auto state = level.moves[column];
        for (std::size_t parameter = 0; parameter < count; ++parameter) rhs[column * count + parameter] = sensitivities_[state * count + parameter] / weights[column];
    }
    for (std::size_t row = 0; row < rows; ++row) {
        const auto& derived = reduction.derived[level.constraints[row]];
        const double multiplier = multipliers[row];
        if (!reached[row]) {
            matrix.push_back({moved + row, moved + row, 1.0});
            continue;
        }
        for (std::size_t column = 0; column < moved; ++column) {
            const double slope = jacobian[row * moved + column];
            if (slope == 0.0) continue;
            matrix.push_back({column, moved + row, slope});
            matrix.push_back({moved + row, column, slope});
        }
        for (std::size_t parameter = 0; parameter < count; ++parameter) rhs[(moved + row) * count + parameter] = -outside[row * count + parameter];
        if (multiplier == 0.0) continue;
        for (std::size_t entry = 0; entry < derived.byState.size(); ++entry) {
            const auto column = columnOf[derived.byState[entry].first];
            if (column == none) continue;
            for (const auto& [symbol, curvature] : derived.secondByState[entry]) {
                const double value = multiplier * evaluateGlobal(reduction, curvature, states, values, time);
                if (value == 0.0) continue;
                if (symbol < stateCount) {
                    if (columnOf[symbol] != none) {
                        matrix.push_back({column, columnOf[symbol], value});
                    } else {
                        for (std::size_t parameter = 0; parameter < count; ++parameter) rhs[column * count + parameter] -= value * sensitivities_[symbol * count + parameter];
                    }
                } else {
                    const auto tuned = tunedOf[symbol - stateCount - 1];
                    if (tuned != none) rhs[column * count + tuned] -= value;
                }
            }
        }
    }
    if (!solveConstraintSystem(size, matrix, rhs, count)) throw std::runtime_error("A projection's sensitivity could not be worked out.");
    for (std::size_t column = 0; column < moved; ++column) {
        const auto state = level.moves[column];
        for (std::size_t parameter = 0; parameter < count; ++parameter) sensitivities_[state * count + parameter] = rhs[column * count + parameter];
    }
}

bool SensitivityTracker::moves(std::size_t state) const {
    const auto count = parameters_.size();
    for (std::size_t parameter = 0; parameter < count; ++parameter) if (sensitivities_.at(state * count + parameter) != 0.0) return true;
    return false;
}

void SensitivityTracker::explicitStep(const std::vector<double>& times, const std::vector<StateValues>& stageStates, double step,
                                      const double* a, const double* b, std::size_t stages, std::size_t stride,
                                      const std::vector<std::vector<double>>* stageLatches) {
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
        stageTangent(times[index], stageStates[index], stage, rates[index],
            stageLatches && index < stageLatches->size() && !(*stageLatches)[index].empty() ? &(*stageLatches)[index] : nullptr);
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

void SensitivityTracker::secondDerivativesAt(double time, const StateValues& states, std::vector<SecondValue>& out) {
    if (secondTerms_.empty()) {
        secondTerms_.resize(plan_.nodes.size());
        for (std::size_t nodeIndex = 0; nodeIndex < plan_.nodes.size(); ++nodeIndex) {
            const auto& contributions = whole_->nodes[nodeIndex].stageNode.contributions;
            auto& nodeSeconds = secondTerms_[nodeIndex];
            nodeSeconds.resize(contributions.size());
            for (std::size_t taskIndex = 0; taskIndex < contributions.size(); ++taskIndex) {
                const auto& task = contributions[taskIndex];
                if (task.implementation != ContributionImplementation::equation) continue;
                for (std::size_t first = 0; first < task.bindings.size(); ++first) {
                    const auto& firstBound = task.bindings[first];
                    if (firstBound.source != BindingSource::localState && firstBound.source != BindingSource::synchronizationSnapshot) continue;
                    const auto derivative = differentiateExpression(task.expression, first);
                    if (!derivative) continue;
                    for (std::size_t second = 0; second < task.bindings.size(); ++second) {
                        const auto& secondBound = task.bindings[second];
                        std::size_t index = secondBound.valueIndex;
                        if (secondBound.source == BindingSource::simulationTime) continue;
                        if (secondBound.source == BindingSource::parameter) {
                            index = secondBound.parameterIndex < task.parameters.size() ? tunedIndexOf(task.parameters[secondBound.parameterIndex], parameters_) : none;
                            if (index == none) continue;
                        }
                        auto twice = differentiateExpression(*derivative, second);
                        if (!twice) continue;
                        SecondTerm term;
                        term.firstSource = firstBound.source;
                        term.first = firstBound.valueIndex;
                        term.secondSource = secondBound.source;
                        term.second = index;
                        term.program = compileExpressionProgram(*twice);
                        term.expression = std::move(*twice);
                        nodeSeconds[taskIndex].push_back(std::move(term));
                    }
                }
            }
        }
    }
    out.clear();
    std::vector<double> symbols;
    for (std::size_t nodeIndex = 0; nodeIndex < plan_.nodes.size(); ++nodeIndex) {
        const auto& wholeNode = whole_->nodes[nodeIndex];
        if (wholeNode.stepped) continue;
        const auto& node = plan_.nodes[nodeIndex];
        const auto& contributions = wholeNode.stageNode.contributions;
        const auto parameterValues = resolveParameterValues(contributions, *liveParameterValues_, *activeSchedules_, time);
        for (std::size_t taskIndex = 0; taskIndex < contributions.size(); ++taskIndex) {
            const auto& terms = secondTerms_[nodeIndex][taskIndex];
            if (terms.empty()) continue;
            const auto& task = contributions[taskIndex];
            stageSymbols(nodeIndex, taskIndex, time, states, parameterValues, symbols);
            const double sign = task.negateOutput ? -1.0 : 1.0;
            const auto row = node.stateIndexes.at(task.outputStateIndex);
            for (const auto& term : terms) {
                const double second = sign * evaluateExpressionProgram(term.expression, term.program, symbols);
                if (!std::isfinite(second)) throw std::runtime_error("A sensitivity's second derivative is not a finite number.");
                SecondValue value;
                value.row = row;
                value.first = term.firstSource == BindingSource::localState ? node.stateIndexes.at(term.first) : term.first;
                value.secondIsParameter = term.secondSource == BindingSource::parameter;
                value.second = value.secondIsParameter ? term.second
                    : term.secondSource == BindingSource::localState ? node.stateIndexes.at(term.second) : term.second;
                value.value = second;
                out.push_back(value);
            }
        }
    }
}

namespace {

// shift I - J (J given as its negated entries) factorised: dense for a small system, where a sparse factorisation's analysis costs more
// than the arithmetic; sparse otherwise.
struct ShiftedSystem {
    bool dense = true;
    Eigen::PartialPivLU<Eigen::MatrixXd> denseFactorisation;
    Eigen::SparseLU<Eigen::SparseMatrix<double>> sparseFactorisation;
    // `unshifted`: rows the shift leaves out (the mass-matrix form's algebraic rows, M zero there).
    template <typename Entries>
    void factor(std::size_t n, double shift, const Entries& entries, const std::vector<unsigned char>* unshifted = nullptr) {
        dense = n <= 64;
        const auto size = static_cast<Eigen::Index>(n);
        const auto shiftOf = [&](std::size_t row) { return unshifted && (*unshifted)[row] ? 0.0 : shift; };
        if (dense) {
            Eigen::MatrixXd matrix = Eigen::MatrixXd::Zero(size, size);
            for (std::size_t row = 0; row < n; ++row) matrix(static_cast<Eigen::Index>(row), static_cast<Eigen::Index>(row)) += shiftOf(row);
            for (const auto& entry : entries) matrix(static_cast<Eigen::Index>(entry.row), static_cast<Eigen::Index>(entry.column)) += entry.value;
            denseFactorisation.compute(matrix);
            return;
        }
        std::vector<Eigen::Triplet<double>> triplets;
        triplets.reserve(entries.size() + n);
        for (std::size_t row = 0; row < n; ++row) triplets.emplace_back(static_cast<Eigen::Index>(row), static_cast<Eigen::Index>(row), shiftOf(row));
        for (const auto& entry : entries) triplets.emplace_back(static_cast<Eigen::Index>(entry.row), static_cast<Eigen::Index>(entry.column), entry.value);
        Eigen::SparseMatrix<double> matrix(size, size);
        matrix.setFromTriplets(triplets.begin(), triplets.end());
        sparseFactorisation.compute(matrix);
        if (sparseFactorisation.info() != Eigen::Success) throw std::runtime_error("A stiff step's matrix could not be factorised for its sensitivities.");
    }
    Eigen::VectorXd solve(const Eigen::VectorXd& right) {
        return dense ? Eigen::VectorXd(denseFactorisation.solve(right)) : Eigen::VectorXd(sparseFactorisation.solve(right));
    }
};

}

void SensitivityTracker::negatedJacobian(double time, const StateValues& givenStates, const std::vector<std::size_t>& position, std::vector<MatrixEntry>& entries) {
    entries.clear();
    std::vector<double> symbols;
    StateValues stagedStates;
    const bool withStageValues = staged(time, givenStates, stagedStates, latches_);
    const auto& states = withStageValues ? stagedStates : givenStates;
    // Nodes with events' outputs worked out at the stages: each one's derivatives by the integrated states (by position), through what
    // it reads, in the order they are worked out; a term reading one reads them through it.
    const auto n = static_cast<std::size_t>(std::count_if(position.begin(), position.end(), [](std::size_t at) { return at != none; }));
    std::vector<std::vector<double>> through(withStageValues ? states.size() : 0);
    std::vector<double> nodeEntries;
    // A binding's state's derivatives by the integrated states: one entry for an integrated one, its row for an output at the stages.
    const auto readThrough = [&](std::size_t state, double derivative, std::size_t row) {
        if (state == none || derivative == 0.0) return;
        if (position[state] != none) {
            entries.push_back({row, position[state], -derivative});
            return;
        }
        if (state >= through.size() || through[state].empty()) return;
        for (std::size_t column = 0; column < n; ++column) if (through[state][column] != 0.0) entries.push_back({row, column, -derivative * through[state][column]});
    };
    // Whether any value found at an instant is not integrated by the method and is solved here: in the mass-matrix form the algebraic
    // states are integrated, so only explicit values (FMU outputs) are, and with none the rows below are not made at all.
    const bool throughInstant = withStageValues && instant_ && std::any_of(instant_->entries.begin(), instant_->entries.end(),
        [&](const InstantEntry& entry) { return position[entry.state] == none && (!massMatrix_ || !entry.implicit); });
    if (throughInstant) {
        // The instant system (stage 4): each value found at an instant by the integrated states, dz/dx = -g_z^-1 g_x through the blocks in
        // order (each integrated state's row a unit row), for those the method does not integrate itself.
        std::vector<double> unitRows(states.size() * n, 0.0);
        for (std::size_t state = 0; state < states.size(); ++state) if (position[state] != none) unitRows[state * n + position[state]] = 1.0;
        instantTangent(time, states, unitRows, n, false, false, latches_, !massMatrix_);
        for (const auto& entry : instant_->entries) {
            if (position[entry.state] != none) continue;
            through[entry.state].assign(unitRows.begin() + static_cast<std::ptrdiff_t>(entry.state * n), unitRows.begin() + static_cast<std::ptrdiff_t>((entry.state + 1) * n));
        }
    } else if (withStageValues && !instant_) {
        for (const auto index : plan_.stageValueNodes) {
            if (!exchangeNodes_[index]) continue;
            const auto& node = plan_.nodes[index];
            const auto& provider = *node.nodeProvider;
            const auto columns = provider.bindings.size();
            exchangeDerivatives(index, time, states, nodeEntries);
            for (std::size_t output = 0; output < provider.outputs.size(); ++output) {
                if (!provider.outputs[output].stageValue) continue;
                std::vector<double> row(n, 0.0);
                for (std::size_t binding = 0; binding < columns; ++binding) {
                    const double derivative = nodeEntries[output * columns + binding];
                    const auto state = derivative == 0.0 ? none : boundState(node, provider.bindings[binding]);
                    if (state == none) continue;
                    if (position[state] != none) row[position[state]] += derivative;
                    else if (state < through.size() && !through[state].empty()) for (std::size_t column = 0; column < n; ++column) row[column] += derivative * through[state][column];
                }
                through[node.stateIndexes.at(provider.outputs[output].stateIndex)] = std::move(row);
            }
        }
    }
    for (std::size_t nodeIndex = 0; nodeIndex < plan_.nodes.size(); ++nodeIndex) {
        const auto& wholeNode = whole_->nodes[nodeIndex];
        if (wholeNode.stepped) continue;
        const auto& node = plan_.nodes[nodeIndex];
        if (exchangeNodes_[nodeIndex]) {
            const auto& provider = *node.nodeProvider;
            const auto columns = provider.bindings.size();
            exchangeDerivatives(nodeIndex, time, states, nodeEntries);
            for (std::size_t output = 0; output < provider.outputs.size(); ++output) {
                if (provider.outputs[output].stageValue || provider.outputs[output].setsValue || provider.outputs[output].residual) continue;
                const auto row = position[node.stateIndexes.at(provider.outputs[output].stateIndex)];
                if (row == none) continue;
                for (std::size_t binding = 0; binding < columns; ++binding) {
                    readThrough(boundState(node, provider.bindings[binding]), nodeEntries[output * columns + binding], row);
                }
            }
        }
        const auto& contributions = wholeNode.stageNode.contributions;
        const auto parameterValues = resolveParameterValues(contributions, *liveParameterValues_, *activeSchedules_, time);
        for (std::size_t taskIndex = 0; taskIndex < contributions.size(); ++taskIndex) {
            const auto& task = contributions[taskIndex];
            const auto& compiled = stageTerms_[nodeIndex][taskIndex];
            const auto output = position[node.stateIndexes.at(task.outputStateIndex)];
            if (output == none) continue;
            stageSymbols(nodeIndex, taskIndex, time, states, parameterValues, symbols);
            for (const auto& term : compiled.terms) {
                if (term.source == BindingSource::parameter) continue;
                const auto state = term.source == BindingSource::localState ? node.stateIndexes.at(term.index) : term.index;
                if (position[state] == none) {
                    // An output worked out at the stages: through what it reads.
                    if (withStageValues && state < through.size() && !through[state].empty()) {
                        readThrough(state, compiled.sign * evaluateExpressionProgram(term.expression, term.program, symbols), output);
                    }
                    continue;
                }
                entries.push_back({output, position[state], -compiled.sign * evaluateExpressionProgram(term.expression, term.program, symbols)});
            }
        }
    }
    // The mass-matrix form: each algebraic state's row is its residual's, -g_y by the integrated states (through the explicit values it reads).
    if (instant_ && massMatrix_ && withStageValues) {
        std::vector<RowDerivative> derivatives;
        std::vector<std::size_t> unknowns;
        for (std::size_t blockIndex = 0; blockIndex < instant_->blocks.size(); ++blockIndex) {
            const auto& block = instant_->blocks[blockIndex];
            if (!block.newton || !block.implicit) continue;
            blockRowDerivatives(blockIndex, residualAt(time), states, latches_, derivatives, unknowns);
            for (const auto& derivative : derivatives) {
                if (derivative.state == none) continue;
                const auto row = position[unknowns.at(derivative.row)];
                if (row != none) readThrough(derivative.state, derivative.value, row);
            }
        }
    }
}

void SensitivityTracker::compileUpdateTerms() {
    const auto compileTerms = [](const CompiledExpression& expression, std::size_t symbols) {
        std::vector<UpdateSymbolTerm> terms;
        for (std::size_t symbol = 0; symbol < symbols; ++symbol) {
            auto derivative = differentiateExpression(expression, symbol);
            if (!derivative) continue;
            UpdateSymbolTerm term;
            term.symbol = symbol;
            term.program = compileExpressionProgram(*derivative);
            term.expression = std::move(*derivative);
            terms.push_back(std::move(term));
        }
        return terms;
    };
    updateTerms_.clear();
    updateTerms_.resize(plan_.updateSteps.size());
    for (std::size_t index = 0; index < plan_.updateSteps.size(); ++index) {
        const auto& step = plan_.updateSteps[index];
        auto& terms = updateTerms_[index];
        if (step.kind == UpdateStepKind::programOutput) {
            terms.skipped = true;
            continue;
        }
        if (step.kind == UpdateStepKind::relationshipOutput) {
            const auto& output = plan_.algebraicOutputs[step.index];
            const auto& relationship = plan_.algebraicRelationships[output.relationship];
            const auto bindings = relationship.bindings.size();
            for (std::size_t definition = 0; definition < relationship.definitions.size(); ++definition) {
                terms.definitions.push_back(compileTerms(relationship.definitions[definition], bindings + definition));
            }
            terms.output = compileTerms(output.expression, bindings + relationship.definitions.size());
            continue;
        }
        const auto& node = plan_.nodes[step.node];
        const auto& task = step.kind == UpdateStepKind::ownTerm ? node.algebraicTasks[step.index] : node.valueTerms[step.index];
        if (task.implementation != ContributionImplementation::equation) {
            terms.skipped = true;
            continue;
        }
        terms.sign = step.kind == UpdateStepKind::valueTerm && task.negateOutput ? -1.0 : 1.0;
        terms.output = compileTerms(task.expression, task.bindings.size());
    }
}

void SensitivityTracker::updateStepTangent(std::size_t stepIndex, const StateValues& read, const std::vector<double>& moved, double time,
                                           const EntityValues& liveParameterValues, const std::vector<ParameterSchedule>& activeSchedules, double* out,
                                           std::size_t columns) {
    const bool byParameters = columns == static_cast<std::size_t>(-1);
    const auto count = byParameters ? parameters_.size() : columns;
    const auto& step = plan_.updateSteps[stepIndex];
    const auto& terms = updateTerms_[stepIndex];
    if (terms.skipped) return;
    // Each symbol's value and how the parameters move it (a state's dx/dp, a tuned parameter's unit column, or nothing).
    std::vector<double> symbols;
    std::vector<std::vector<double>> movedSymbols;
    const auto movedOfState = [&](std::size_t state) { return std::vector<double>(moved.begin() + static_cast<std::ptrdiff_t>(state * count), moved.begin() + static_cast<std::ptrdiff_t>((state + 1) * count)); };
    const auto unitOf = [&](std::size_t tuned) {
        std::vector<double> unit(count, 0.0);
        if (byParameters && tuned != none) unit[tuned] = 1.0;
        return unit;
    };
    const auto along = [&](const std::vector<UpdateSymbolTerm>& derivatives, std::vector<double>& into) {
        into.assign(count, 0.0);
        for (const auto& term : derivatives) {
            const double partial = evaluateExpressionProgram(term.expression, term.program, symbols);
            // A partial that is zero (a branch not taken) moves nothing, whatever the symbol's own derivative.
            if (partial == 0.0) continue;
            if (!std::isfinite(partial)) throw std::runtime_error("An Update's derivative is not a finite number.");
            for (std::size_t parameter = 0; parameter < count; ++parameter) into[parameter] += partial * movedSymbols[term.symbol][parameter];
        }
    };
    if (step.kind == UpdateStepKind::relationshipOutput) {
        const auto& output = plan_.algebraicOutputs[step.index];
        const auto& relationship = plan_.algebraicRelationships[output.relationship];
        const auto bindings = relationship.bindings.size();
        symbols.assign(bindings + relationship.definitions.size(), 0.0);
        movedSymbols.assign(bindings + relationship.definitions.size(), std::vector<double>(count, 0.0));
        for (std::size_t binding = 0; binding < bindings; ++binding) {
            const auto& bound = relationship.bindings[binding];
            if (bound.source == BindingSource::parameter) {
                const auto& parameter = relationship.parameters.at(bound.parameterIndex);
                symbols[binding] = resolveTaskParameterValues({parameter}, liveParameterValues, activeSchedules, time).front();
                movedSymbols[binding] = unitOf(tunedIndexOf(parameter, parameters_));
            } else if (bound.source == BindingSource::simulationTime) {
                symbols[binding] = time;
            } else {
                const auto state = relationship.stateReads[binding];
                symbols[binding] = read.at(state);
                movedSymbols[binding] = movedOfState(state);
            }
        }
        // The definitions in order, each from the symbols before it: its value, and how the parameters move it.
        for (std::size_t definition = 0; definition < relationship.definitions.size(); ++definition) {
            symbols[bindings + definition] = relationship.definitions[definition].evaluate(symbols);
            along(terms.definitions[definition], movedSymbols[bindings + definition]);
        }
    } else {
        const auto& node = plan_.nodes[step.node];
        const auto& task = step.kind == UpdateStepKind::ownTerm ? node.algebraicTasks[step.index] : node.valueTerms[step.index];
        symbols.assign(task.bindings.size(), 0.0);
        movedSymbols.assign(task.bindings.size(), std::vector<double>(count, 0.0));
        for (std::size_t binding = 0; binding < task.bindings.size(); ++binding) {
            const auto& bound = task.bindings[binding];
            if (bound.source == BindingSource::parameter) {
                const auto& parameter = task.parameters.at(bound.parameterIndex);
                symbols[binding] = resolveTaskParameterValues({parameter}, liveParameterValues, activeSchedules, time).front();
                movedSymbols[binding] = unitOf(tunedIndexOf(parameter, parameters_));
            } else if (bound.source == BindingSource::simulationTime) {
                symbols[binding] = time;
            } else {
                const auto state = bound.source == BindingSource::localState ? node.stateIndexes.at(bound.valueIndex) : bound.valueIndex;
                symbols[binding] = read.at(state);
                movedSymbols[binding] = movedOfState(state);
            }
        }
    }
    std::vector<double> result;
    along(terms.output, result);
    for (std::size_t parameter = 0; parameter < count; ++parameter) out[parameter] += terms.sign * result[parameter];
}

void SensitivityTracker::afterUpdates(const StateValues& before, const StateValues& after, double time, bool afterStep,
                                      const EntityValues& liveParameterValues, const std::vector<ParameterSchedule>& activeSchedules) {
    if (plan_.updateSteps.empty() || parameters_.empty()) return;
    if (updateTerms_.empty()) compileUpdateTerms();
    const auto count = parameters_.size();
    std::vector<double> added(count);
    // Once a step: every Update reads the values as they stood (Rate states at the step's end, Update states at its start), all set at once.
    if (afterStep && !plan_.oncePerStepSteps.empty()) {
        const auto read = sensitivities_;
        for (const auto index : plan_.oncePerStepSteps) {
            std::fill_n(sensitivities_.begin() + static_cast<std::ptrdiff_t>(plan_.updateSteps[index].writes * count), count, 0.0);
        }
        for (const auto index : plan_.oncePerStepSteps) {
            std::fill(added.begin(), added.end(), 0.0);
            updateStepTangent(index, before, read, time, liveParameterValues, activeSchedules, added.data());
            auto* row = &sensitivities_[plan_.updateSteps[index].writes * count];
            for (std::size_t parameter = 0; parameter < count; ++parameter) row[parameter] += added[parameter];
        }
    }
    if (plan_.settleGroups.empty()) return;
    // Settling, group by group in dependency order, each from the latest: no group is a swept ring (sensitivitiesUnsupported), so every value
    // a step reads is already settled, as it stands after the phase. A ring solved by Newton, u = base + G(u), by the implicit function
    // theorem: (I - G_u) S_u = S_base + G_rest, G_rest the ring's steps' tangent with the ring's own states held, G_u their derivatives by the
    // ring's states, both at the values the ring was solved to.
    for (const auto index : plan_.settleStateIndexes) std::fill_n(sensitivities_.begin() + static_cast<std::ptrdiff_t>(index * count), count, 0.0);
    for (const auto& group : plan_.settleGroups) {
        if (group.ring && group.solve) {
            std::vector<std::size_t> ringStates;
            for (const auto stepIndex : group.steps) ringStates.push_back(plan_.updateSteps[stepIndex].writes);
            std::sort(ringStates.begin(), ringStates.end());
            ringStates.erase(std::unique(ringStates.begin(), ringStates.end()), ringStates.end());
            const auto n = ringStates.size();
            std::unordered_map<std::size_t, std::size_t> column;
            for (std::size_t at = 0; at < n; ++at) column[ringStates[at]] = at;
            // The right-hand side, n x count: what steps before the ring gave its states, plus the ring's steps with its states held.
            std::vector<double> held = sensitivities_;
            std::vector<double> rhs(n * count, 0.0);
            for (std::size_t at = 0; at < n; ++at) {
                for (std::size_t parameter = 0; parameter < count; ++parameter) rhs[at * count + parameter] = sensitivities_[ringStates[at] * count + parameter];
                std::fill_n(held.begin() + static_cast<std::ptrdiff_t>(ringStates[at] * count), count, 0.0);
            }
            // The ring's own derivatives: each state's unit column.
            std::vector<double> units(plan_.initialStates.size() * n, 0.0);
            for (std::size_t at = 0; at < n; ++at) units[ringStates[at] * n + at] = 1.0;
            std::vector<RowDerivative> entries;
            for (std::size_t row = 0; row < n; ++row) entries.push_back({row, row, 1.0});
            std::vector<double> partials(n);
            for (const auto stepIndex : group.steps) {
                const auto row = column.at(plan_.updateSteps[stepIndex].writes);
                std::fill(added.begin(), added.end(), 0.0);
                updateStepTangent(stepIndex, after, held, time, liveParameterValues, activeSchedules, added.data());
                for (std::size_t parameter = 0; parameter < count; ++parameter) rhs[row * count + parameter] += added[parameter];
                std::fill(partials.begin(), partials.end(), 0.0);
                updateStepTangent(stepIndex, after, units, time, liveParameterValues, activeSchedules, partials.data(), n);
                for (std::size_t at = 0; at < n; ++at) if (partials[at] != 0.0) entries.push_back({row, at, -partials[at]});
            }
            if (!solveConstraintSystem(n, entries, rhs, count)) throw std::runtime_error("A ring of Updates solved at once has a singular matrix where it was solved.");
            for (std::size_t at = 0; at < n; ++at) {
                for (std::size_t parameter = 0; parameter < count; ++parameter) sensitivities_[ringStates[at] * count + parameter] = rhs[at * count + parameter];
            }
            continue;
        }
        if (group.ring) throw std::runtime_error("A ring of Updates is not differentiated.");
        const auto index = group.steps.front();
        std::fill(added.begin(), added.end(), 0.0);
        updateStepTangent(index, after, sensitivities_, time, liveParameterValues, activeSchedules, added.data());
        auto* row = &sensitivities_[plan_.updateSteps[index].writes * count];
        for (std::size_t parameter = 0; parameter < count; ++parameter) row[parameter] += added[parameter];
    }
}

void SensitivityTracker::bdfTableStarted(double time, const StateValues& states, double step, const std::vector<std::size_t>& integratedStates) {
    const auto count = parameters_.size();
    const auto n = integratedStates.size();
    constexpr std::size_t rows = integrators::BdfCoefficients::maximumOrder + 3;
    bdfTable_.assign(rows, std::vector<double>(n * count, 0.0));
    // Row 0 the states, row 1 the step times their derivative: dx/dp, and h (J dx/dp + df/dp) where the table starts.
    std::vector<double> rates;
    stageTangent(time, states, sensitivities_, rates);
    for (std::size_t row = 0; row < n; ++row) {
        const auto state = integratedStates[row];
        // In the mass-matrix form an algebraic state's first difference is the method's step times z' (bdf.hpp), whose own derivative would
        // need the residuals' second derivatives: zero here. The corrector's algebraic rows read no prediction (g_y dy + g_p = 0), so it
        // reaches only a step taken by its prediction alone, a sliver of a few units in the last place of the time.
        const bool algebraic = massMatrix_ && isAlgebraic(state);
        for (std::size_t parameter = 0; parameter < count; ++parameter) {
            bdfTable_[0][row * count + parameter] = sensitivities_[state * count + parameter];
            bdfTable_[1][row * count + parameter] = algebraic ? 0.0 : step * rates[state * count + parameter];
        }
    }
}

void SensitivityTracker::bdfTableRescaled(std::size_t order, double factor) {
    if (bdfTable_.empty()) throw std::runtime_error("BDF's table was rescaled before the sensitivities saw it start.");
    integrators::bdfDetail::rescale(bdfTable_, order, factor);
}

void SensitivityTracker::bdfStepAccepted(double evaluation, double end, double step, std::size_t order, const StateValues& states, bool predicted,
                                         const std::vector<std::size_t>& integratedStates) {
    static const integrators::BdfCoefficients coefficients;
    if (bdfTable_.empty()) throw std::runtime_error("A BDF step was accepted before the sensitivities saw its table start.");
    const auto count = parameters_.size();
    const auto n = integratedStates.size();
    auto& D = bdfTable_;
    const auto columns = n * count;
    // The prediction's and the history's derivatives, as the method forms its own.
    std::vector<double> movedPrediction(columns, 0.0), movedPsi(columns, 0.0), moved(columns, 0.0);
    for (std::size_t column = 0; column < columns; ++column) {
        double sum = 0.0;
        for (std::size_t k = 0; k <= order; ++k) sum += D[k][column];
        movedPrediction[column] = sum;
        double past = 0.0;
        for (std::size_t k = 1; k <= order; ++k) past += D[k][column] * coefficients.gamma[k];
        movedPsi[column] = past / coefficients.alpha[order];
    }
    if (predicted) {
        moved = movedPrediction;
    } else {
        // (I / c - J(y)) dy = df/dp(y) + (dy_pred - dpsi) / c at the converged point, as the method's Newton iteration evaluates it.
        const double c = step / coefficients.alpha[order];
        std::vector<std::size_t> position(states.size(), none);
        for (std::size_t row = 0; row < n; ++row) position[integratedStates[row]] = row;
        std::vector<MatrixEntry> entries;
        negatedJacobian(evaluation, states, position, entries);
        // In the mass-matrix form (stage 8) an algebraic state's row is its residual's, M zero there: (M / c - J) dy, and g_y dy + g_x,held
        // S_held + g_p = 0, which reads no prediction.
        std::vector<unsigned char> algebraic;
        if (massMatrix_ && instant_) {
            algebraic.assign(n, 0);
            for (std::size_t row = 0; row < n; ++row) algebraic[row] = isAlgebraic(integratedStates[row]) ? 1 : 0;
        }
        ShiftedSystem system;
        system.factor(n, 1.0 / c, entries, algebraic.empty() ? nullptr : &algebraic);
        // df/dp at the converged point, and what the states the method holds through the step (Updates, other nodes' held values) move it
        // by: their sensitivities as they are, the integrated states' left out (they are the unknowns).
        std::vector<double> rates;
        auto held = sensitivities_;
        for (const auto state : integratedStates) std::fill_n(held.begin() + static_cast<std::ptrdiff_t>(state * count), count, 0.0);
        stageTangent(evaluation, states, held, rates);
        if (!algebraic.empty()) residualTangent(evaluation, states, held, rates);
        Eigen::VectorXd right(static_cast<Eigen::Index>(n));
        for (std::size_t parameter = 0; parameter < count; ++parameter) {
            for (std::size_t row = 0; row < n; ++row) {
                const auto column = row * count + parameter;
                const double value = rates[integratedStates[row] * count + parameter];
                right[static_cast<Eigen::Index>(row)] = !algebraic.empty() && algebraic[row] ? value : value + (movedPrediction[column] - movedPsi[column]) / c;
            }
            const Eigen::VectorXd solved = system.solve(right);
            for (std::size_t row = 0; row < n; ++row) {
                const double value = solved[static_cast<Eigen::Index>(row)];
                if (!std::isfinite(value)) throw std::runtime_error("A BDF step's sensitivity is not a finite number.");
                moved[row * count + parameter] = value;
            }
        }
    }
    // The table moves on as the method's: the correction, then the differences summed down.
    for (std::size_t column = 0; column < columns; ++column) {
        const double correction = moved[column] - movedPrediction[column];
        D[order + 2][column] = correction - D[order + 1][column];
        D[order + 1][column] = correction;
    }
    for (std::size_t k = order + 1; k-- > 0;) {
        for (std::size_t column = 0; column < columns; ++column) D[k][column] += D[k + 1][column];
    }
    for (std::size_t row = 0; row < n; ++row) {
        for (std::size_t parameter = 0; parameter < count; ++parameter) sensitivities_[integratedStates[row] * count + parameter] = moved[row * count + parameter];
    }
    // Where the sensitivities now are: the step's end.
    stepStartTime_ = end;
    stepStartStates_ = states;
}

void SensitivityTracker::rosenbrockAccepted(bool rodas5p, double time, double step, double endStage, const StateValues& states,
                                            const std::vector<const std::vector<double>*>& k, const std::vector<std::size_t>& integratedStates) {
    const auto count = parameters_.size();
    const std::size_t n = integratedStates.size();
    // The method in one form: stage i at y + sum_j a[i][j] k_j and t + c[i] h (the step's end, read just before it, when c[i] is 1), and
    // (I / (h gamma) - J) k_i = f(stage i) + sum_j (C[i][j] / h) k_j; the step ends at the last stage plus its k. Rodas4's fifth stage is
    // its sixth's values less k5, so its sixth row is the fifth's with k5 added. Made once for each method.
    struct Method {
        std::size_t stages = 0;
        double gamma = 0.0;
        std::vector<double> a, C, c;
    };
    static const Method rodas4Method = [] {
        using T = integrators::Rodas4Tableau;
        Method method{T::stages, T::gamma, {}, {}, {}};
        for (std::size_t row = 0; row < T::stages; ++row) {
            method.c.push_back(T::c[row]);
            for (std::size_t column = 0; column < T::stages; ++column) {
                const std::size_t from = std::min<std::size_t>(row, 4);
                double value = column < 4 && from > 0 ? T::a[from][column] : 0.0;
                if (row == 5 && column == 4) value = 1.0;
                method.a.push_back(value);
                method.C.push_back(column < 5 ? T::C[row][column] : 0.0);
            }
        }
        return method;
    }();
    static const Method rodas5pMethod = [] {
        using T = integrators::Rodas5PTableau;
        Method method{T::stages, T::gamma, {}, {}, {}};
        for (std::size_t row = 0; row < T::stages; ++row) {
            method.c.push_back(T::c[row]);
            for (std::size_t column = 0; column < T::stages; ++column) {
                method.a.push_back(column + 1 < T::stages ? T::a[row][column] : 0.0);
                method.C.push_back(column + 1 < T::stages ? T::C[row][column] : 0.0);
            }
        }
        return method;
    }();
    const auto& method = rodas5p ? rodas5pMethod : rodas4Method;
    const std::size_t stages = method.stages;
    const double gamma = method.gamma;
    const auto& a = method.a;
    const auto& C = method.C;
    const auto& c = method.c;
    if (k.size() != stages) throw std::runtime_error("A stiff step's stages were not all seen.");
    // The stages' values and times, as the method made them.
    std::vector<StateValues> stageStates(stages, states);
    std::vector<double> stageTimes(stages, time);
    for (std::size_t index = 1; index < stages; ++index) {
        for (std::size_t row = 0; row < n; ++row) {
            double value = states[integratedStates[row]];
            for (std::size_t column = 0; column < index; ++column) value += a[index * stages + column] * (*k[column])[row];
            stageStates[index][integratedStates[row]] = value;
        }
        stageTimes[index] = c[index] == 1.0 ? endStage : time + c[index] * step;
    }
    // J at the step's start, by position, and I / (h gamma) - J factorised.
    std::vector<double> unit(states.size(), 0.0);
    std::vector<std::size_t> position(states.size(), none);
    for (std::size_t row = 0; row < n; ++row) position[integratedStates[row]] = row;
    ShiftedSystem system;
    std::vector<MatrixEntry> entries;
    negatedJacobian(time, states, position, entries);
    system.factor(n, 1.0 / (step * gamma), entries);
    // The stages' dk/dp, by position and parameter.
    const auto start = sensitivities_;
    std::vector<std::vector<double>> movedK(stages, std::vector<double>(n * count, 0.0));
    std::vector<double> stageMoved, rates, bent(states.size() * count);
    // The second derivatives at the step's start, once for every stage's (dJ) k_i.
    std::vector<SecondValue> seconds;
    secondDerivativesAt(time, states, seconds);
    Eigen::VectorXd right(static_cast<Eigen::Index>(n));
    for (std::size_t index = 0; index < stages; ++index) {
        stageMoved = start;
        for (std::size_t row = 0; row < n; ++row) {
            const auto state = integratedStates[row];
            for (std::size_t column = 0; column < index; ++column) {
                const double weight = a[index * stages + column];
                if (weight == 0.0) continue;
                for (std::size_t parameter = 0; parameter < count; ++parameter) stageMoved[state * count + parameter] += weight * movedK[column][row * count + parameter];
            }
        }
        stageTangent(stageTimes[index], stageStates[index], stageMoved, rates);
        // (dJ) k_i at the step's start, along the start's sensitivities.
        for (std::size_t row = 0; row < n; ++row) unit[integratedStates[row]] = (*k[index])[row];
        std::fill(bent.begin(), bent.end(), 0.0);
        for (const auto& second : seconds) {
            const double weight = second.value * unit[second.first];
            if (weight == 0.0) continue;
            auto* row = &bent[second.row * count];
            if (second.secondIsParameter) row[second.second] += weight;
            else for (std::size_t parameter = 0; parameter < count; ++parameter) row[parameter] += weight * start[second.second * count + parameter];
        }
        for (std::size_t parameter = 0; parameter < count; ++parameter) {
            for (std::size_t row = 0; row < n; ++row) {
                const auto state = integratedStates[row];
                double value = rates[state * count + parameter] + bent[state * count + parameter];
                for (std::size_t column = 0; column < index; ++column) value += C[index * stages + column] / step * movedK[column][row * count + parameter];
                right[static_cast<Eigen::Index>(row)] = value;
            }
            const Eigen::VectorXd solved = system.solve(right);
            for (std::size_t row = 0; row < n; ++row) movedK[index][row * count + parameter] = solved[static_cast<Eigen::Index>(row)];
        }
        if (index + 1 == stages) {
            // The step ends at the last stage plus its k.
            for (std::size_t row = 0; row < n; ++row) {
                const auto state = integratedStates[row];
                for (std::size_t parameter = 0; parameter < count; ++parameter) {
                    sensitivities_[state * count + parameter] = stageMoved[state * count + parameter] + movedK[index][row * count + parameter];
                }
            }
        }
    }
    // Where the sensitivities now are: the step's end, its states as the method makes them.
    stepStartTime_ = time + step;
    stepStartStates_ = stageStates[stages - 1];
    for (std::size_t row = 0; row < n; ++row) stepStartStates_[integratedStates[row]] += (*k[stages - 1])[row];
}

namespace {

// Two times the same instant, within rounding: an event's time and a step's end are worked out by different sums.
bool sameTime(double left, double right) {
    return std::abs(left - right) <= 1e-12 * std::max({1.0, std::abs(left), std::abs(right)});
}

}

void SensitivityTracker::stageSymbols(std::size_t nodeIndex, std::size_t taskIndex, double time, const StateValues& states,
                                      const NodeParameterValues& parameters, std::vector<double>& symbols, const std::vector<double>* latches) const {
    const auto& node = plan_.nodes[nodeIndex];
    const auto& task = whole_->nodes[nodeIndex].stageNode.contributions[taskIndex];
    // As evaluateNodeStage binds them: the node's own states and other nodes' alike from the stage's values, then any latches.
    symbols.resize(task.bindings.size());
    for (std::size_t binding = 0; binding < task.bindings.size(); ++binding) {
        const auto& bound = task.bindings[binding];
        if (bound.source == BindingSource::parameter) symbols[binding] = parameters.at(taskIndex).at(bound.parameterIndex);
        else if (bound.source == BindingSource::localState) symbols[binding] = states.at(node.stateIndexes.at(bound.valueIndex));
        else if (bound.source == BindingSource::simulationTime) symbols[binding] = time;
        else symbols[binding] = states.at(bound.valueIndex);
    }
    if (!task.latchSlots.empty()) {
        const auto* read = latches ? latches : latches_;
        if (!read) throw std::runtime_error("A latched condition's sensitivities need its latches.");
        for (const auto slot : task.latchSlots) symbols.push_back(read->at(slot));
    }
}

void SensitivityTracker::rungeKutta4Stage(std::size_t stage, double time, const StateValues& stageStates) {
    if (stage >= 8) return;
    if (stage % 4 == 0) {
        // A new try: the last one stands when it ended here; one that started here was given up for a step to an event.
        if (tryComplete_ && tryTimes_.size() == 4 && !sameTime(tryTimes_[0], time) && sameTime(tryTimes_[3], time)) keepRungeKutta4Try();
        tryComplete_ = false;
        tryTimes_.clear();
        tryStates_.clear();
        tryLatches_.clear();
        reached(time, stageStates);
    }
    tryTimes_.push_back(time);
    tryStates_.push_back(stageStates);
    tryLatches_.push_back(latches_ ? *latches_ : std::vector<double>{});
    if (stage % 4 == 3) tryComplete_ = tryTimes_.size() == 4;
}

void SensitivityTracker::rungeKutta4EventAt(double time) {
    if (tryComplete_ && tryTimes_.size() == 4 && !sameTime(tryTimes_[0], time) && sameTime(tryTimes_[3], time)) keepRungeKutta4Try();
}

void SensitivityTracker::keepRungeKutta4Try() {
    static constexpr double a[16] = {0.0, 0.0, 0.0, 0.0, 0.5, 0.0, 0.0, 0.0, 0.0, 0.5, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0};
    static constexpr double b[4] = {1.0 / 6.0, 1.0 / 3.0, 1.0 / 3.0, 1.0 / 6.0};
    explicitStep(tryTimes_, tryStates_, tryTimes_[3] - tryTimes_[0], a, b, 4, 4, &tryLatches_);
    stepStartTime_ = tryTimes_[3];
    tryComplete_ = false;
    tryTimes_.clear();
    tryStates_.clear();
}

void SensitivityTracker::endWholeModelStep(double time, const StateValues& states) {
    if (tryComplete_ && tryTimes_.size() == 4 && sameTime(tryTimes_[3], time)) keepRungeKutta4Try();
    tryComplete_ = false;
    tryTimes_.clear();
    tryStates_.clear();
    reached(time, states);
    if (!pendingJumps_.empty()) throw std::runtime_error("An event's jump was not reached by the sensitivities.");
}

void SensitivityTracker::setEvents(const EventPlan* events, const std::vector<double>* latches) {
    events_ = events;
    // Every function, a relationship array member's written out (docs/relationshipArrays.md, stage 1b), as conditionIndex numbers them.
    switchingFunctions_ = events ? everySwitchingFunction(plan_, *events) : std::vector<SwitchingFunction>{};
    latches_ = latches;
    switchingTerms_.clear();
    switchingTimeTerms_.clear();
    if (!events_) return;
    // A condition reading a state a program moves may leave more parameters to differences: their columns then start again, empty.
    const auto before = differencedInRun_;
    checkReach(events_);
    if (differencedInRun_ != before) compileTerms();
    // g = left - right: each side's derivatives by binding, as a term's, and with respect to the time.
    const auto compileSide = [&](const ContributionTask& side) {
        TaskTerms terms;
        for (std::size_t binding = 0; binding < side.bindings.size(); ++binding) {
            const auto& bound = side.bindings[binding];
            if (bound.source == BindingSource::simulationTime) continue;
            DerivativeTerm term;
            term.binding = binding;
            term.source = bound.source;
            term.index = bound.source == BindingSource::parameter
                ? (bound.parameterIndex < side.parameters.size() ? tunedIndexOf(side.parameters[bound.parameterIndex], parameters_) : none)
                : bound.valueIndex;
            if (term.index == none) continue;
            auto derivative = differentiateExpression(side.expression, binding);
            if (!derivative) continue;
            term.program = compileExpressionProgram(*derivative);
            term.expression = std::move(*derivative);
            terms.terms.push_back(std::move(term));
        }
        return terms;
    };
    const auto timeDerivative = [](const ContributionTask& side) -> std::optional<CompiledExpression> {
        for (std::size_t binding = 0; binding < side.bindings.size(); ++binding) {
            if (side.bindings[binding].source == BindingSource::simulationTime) return differentiateExpression(side.expression, binding);
        }
        return std::nullopt;
    };
    for (const auto& function : switchingFunctions_) {
        switchingTerms_.emplace_back(compileSide(function.left), compileSide(function.right));
        switchingTimeTerms_.emplace_back(timeDerivative(function.left), timeDerivative(function.right));
    }
}

void SensitivityTracker::rates(double time, const StateValues& givenStates, const std::vector<double>& latches, std::vector<double>& out, bool alreadyStaged) const {
    out.assign(givenStates.size(), 0.0);
    StateValues stagedStates;
    const auto& states = !alreadyStaged && staged(time, givenStates, stagedStates) ? stagedStates : givenStates;
    std::vector<double> symbols;
    for (std::size_t nodeIndex = 0; nodeIndex < plan_.nodes.size(); ++nodeIndex) {
        const auto& wholeNode = whole_->nodes[nodeIndex];
        if (wholeNode.stepped) continue;
        const auto& node = plan_.nodes[nodeIndex];
        const auto& contributions = wholeNode.stageNode.contributions;
        const auto parameterValues = resolveParameterValues(contributions, *liveParameterValues_, *activeSchedules_, time);
        for (std::size_t taskIndex = 0; taskIndex < contributions.size(); ++taskIndex) {
            const auto& task = contributions[taskIndex];
            // A program's part of a rate does not read the latches, so it is the same either side of a switch and drops out of the jump;
            // the conditions it could otherwise matter to (one reading a state a program moves) move with no parameter followed here.
            if (task.implementation != ContributionImplementation::equation) continue;
            stageSymbols(nodeIndex, taskIndex, time, states, parameterValues, symbols);
            // The latches asked for, not the current ones.
            for (std::size_t index = 0; index < task.latchSlots.size(); ++index) symbols[task.bindings.size() + index] = latches.at(task.latchSlots[index]);
            const double value = evaluateExpressionProgram(task.expression, task.program, symbols);
            out[node.stateIndexes.at(task.outputStateIndex)] += task.negateOutput ? -value : value;
        }
    }
}

void SensitivityTracker::eventFired(double time, const std::vector<std::size_t>& flipping, const std::vector<double>& before) {
    if (flipping.empty()) return;
    pendingJumps_.push_back({time, flipping, before});
    // Already there (a stiff step is differentiated before its event fires, and an event at a step's very start has no step): at once.
    if (sameTime(stepStartTime_, time) && !stepStartStates_.empty()) {
        beforeJumpStart_.clear();
        applyJumps(stepStartStates_);
    }
}

void SensitivityTracker::reached(double time, const StateValues& states) {
    if (!sameTime(stepStartTime_, time)) return;
    // Before an event's jump, the values found at the instant on the old branch start from the step's start, on that branch (the run has
    // already found them on the new one): the Rate states here, the values found from where the step began.
    beforeJumpStart_.clear();
    if (!pendingJumps_.empty() && instant_ && !massMatrix_ && stepStartStates_.size() == states.size()) {
        beforeJumpStart_ = states;
        for (const auto& entry : instant_->entries) beforeJumpStart_[entry.state] = stepStartStates_[entry.state];
    }
    stepStartStates_ = states;
    if (!pendingJumps_.empty()) applyJumps(states);
    beforeJumpStart_.clear();
}

void SensitivityTracker::applyJumps(const StateValues& states) {
    const auto count = parameters_.size();
    std::vector<PendingJump> later;
    std::vector<double> symbols;
    for (auto& jump : pendingJumps_) {
        if (!sameTime(jump.time, stepStartTime_)) {
            later.push_back(std::move(jump));
            continue;
        }
        const double time = stepStartTime_;
        // The rates either side of the switch, at the instant. With the instant system (stage 4) each side's values found with its own
        // latches (a residual's part with a condition jumps with them; in the mass-matrix form the values before are the method's, those after
        // found afresh), the sensitivities before moved by the implicit function theorem there, and the values' own rates along the flow
        // before, dz/dt = -g_z^-1 (g_x f- + g_t), for a condition that reads one.
        std::vector<double> before, after;
        std::vector<double> movedBefore;
        std::vector<double> flow;
        const auto* read = &sensitivities_;
        StateValues stagedBefore, stagedAfter;
        const auto& startBefore = beforeJumpStart_.size() == states.size() ? beforeJumpStart_ : states;
        if (instant_ && staged(time, startBefore, stagedBefore, &jump.before, false, &startBefore == &beforeJumpStart_) && staged(time, states, stagedAfter, latches_, true)) {
            rates(time, stagedBefore, jump.before, before, true);
            rates(time, stagedAfter, *latches_, after, true);
            movedBefore = sensitivities_;
            instantTangent(time, stagedBefore, movedBefore, count, true, false, &jump.before, !massMatrix_);
            read = &movedBefore;
            flow = before;
            instantTangent(time, stagedBefore, flow, 1, false, true, &jump.before);
        } else {
            rates(time, states, jump.before, before);
            rates(time, states, *latches_, after);
            flow = before;
        }
        // The first condition that changed fixes the instant: dtau/dp from its function g = left - right.
        const auto conditionIndex = jump.flipping.front();
        const auto& function = switchingFunctions_.at(conditionIndex);
        const auto& node = plan_.nodes.at(function.node);
        const auto& sideStates = instant_ && !stagedBefore.empty() ? stagedBefore : states;
        std::vector<double> movedG(count, 0.0);
        double slope = 0.0;
        const auto side = [&](const ContributionTask& task, const TaskTerms& terms, const std::optional<CompiledExpression>& byTime, double sign) {
            const auto parameterValues = resolveParameterValues(std::vector<ContributionTask>{task}, *liveParameterValues_, *activeSchedules_, time);
            symbols.resize(task.bindings.size());
            for (std::size_t binding = 0; binding < task.bindings.size(); ++binding) {
                const auto& bound = task.bindings[binding];
                if (bound.source == BindingSource::parameter) symbols[binding] = parameterValues.at(0).at(bound.parameterIndex);
                else if (bound.source == BindingSource::localState) symbols[binding] = sideStates.at(node.stateIndexes.at(bound.valueIndex));
                else if (bound.source == BindingSource::simulationTime) symbols[binding] = time;
                else symbols[binding] = sideStates.at(bound.valueIndex);
            }
            for (const auto& term : terms.terms) {
                const double derivative = sign * evaluateExpressionProgram(term.expression, term.program, symbols);
                if (term.source == BindingSource::parameter) {
                    movedG[term.index] += derivative;
                    continue;
                }
                const auto state = term.source == BindingSource::localState ? node.stateIndexes.at(term.index) : term.index;
                for (std::size_t parameter = 0; parameter < count; ++parameter) movedG[parameter] += derivative * (*read)[state * count + parameter];
                slope += derivative * flow[state];
            }
            if (byTime) slope += sign * byTime->evaluate(symbols);
            // A scheduled parameter moves with the time too: its rate just before the instant (the side the flow is taken on), each one the
            // condition reads adding its derivative times that rate.
            const auto earlier = resolveParameterValues(std::vector<ContributionTask>{task}, *liveParameterValues_, *activeSchedules_, time - scheduleStep(time));
            for (std::size_t binding = 0; binding < task.bindings.size(); ++binding) {
                const auto& bound = task.bindings[binding];
                if (bound.source != BindingSource::parameter) continue;
                const double rate = (parameterValues.at(0).at(bound.parameterIndex) - earlier.at(0).at(bound.parameterIndex)) / scheduleStep(time);
                if (rate == 0.0 || !std::isfinite(rate)) continue;
                const auto derivative = differentiateExpression(task.expression, binding);
                if (derivative) slope += sign * derivative->evaluate(symbols) * rate;
            }
        };
        side(function.left, switchingTerms_.at(conditionIndex).first, switchingTimeTerms_.at(conditionIndex).first, 1.0);
        side(function.right, switchingTerms_.at(conditionIndex).second, switchingTimeTerms_.at(conditionIndex).second, -1.0);
        // No parameter followed moves the condition: the instant stays where it is for all of them, and nothing jumps.
        if (std::all_of(movedG.begin(), movedG.end(), [](double value) { return value == 0.0; })) continue;
        // A grazing contact: the switching function does not cross zero, and the instant has no derivative.
        double scale = 0.0;
        for (std::size_t state = 0; state < before.size(); ++state) scale = std::max(scale, std::abs(before[state]));
        if (!(std::abs(slope) > 1e-10 * std::max(1.0, scale)) || !std::isfinite(slope)) {
            throw std::runtime_error("an event grazes its switch, where its instant has no derivative");
        }
        for (std::size_t parameter = 0; parameter < count; ++parameter) {
            const double moved = -movedG[parameter] / slope;
            for (std::size_t state = 0; state < before.size(); ++state) {
                sensitivities_[state * count + parameter] += (before[state] - after[state]) * moved;
            }
        }
        // The values found at the instant on the new side, from the Rate states' sensitivities just set (the system re-solved at the jump).
        if (instant_ && !stagedAfter.empty()) instantTangent(time, stagedAfter, sensitivities_, count, true, false, latches_);
    }
    pendingJumps_ = std::move(later);
}

void SensitivityTracker::explicitPairStage(double time, const StateValues& stageStates) {
    // Only the last six are ever needed: an accepted step's stages after its first.
    if (stageStates_.size() == 6) {
        stageTimes_.erase(stageTimes_.begin());
        stageStates_.erase(stageStates_.begin());
        stageLatches_.erase(stageLatches_.begin());
    }
    stageTimes_.push_back(time);
    stageStates_.push_back(stageStates);
    stageLatches_.push_back(latches_ ? *latches_ : std::vector<double>{});
}

void SensitivityTracker::explicitPairAccepted(double time, double step, const StateValues& states, const double* a, const double* b,
                                              std::size_t stages) {
    // The accepted step's evaluations after its first are the last six made (a rejected or refused attempt is always followed by a whole
    // new one); its first stage is the step's start. Stage `stages - 1` (at the new states) carries no weight in the step.
    if (stageStates_.size() != 6 || stages != 7) throw std::runtime_error("An adaptive step's stages were not all seen.");
    // The step's first stage was evaluated in the mode its second was (an event flips the latches only between steps).
    std::vector<double> times{stepStartTime_};
    std::vector<StateValues> stageStates{stepStartStates_};
    std::vector<std::vector<double>> latches{stageLatches_.front()};
    for (std::size_t index = 0; index + 1 < stageStates_.size(); ++index) {
        times.push_back(stageTimes_[index]);
        stageStates.push_back(std::move(stageStates_[index]));
        latches.push_back(std::move(stageLatches_[index]));
    }
    explicitStep(times, stageStates, step, a, b, stages - 1, stages, &latches);
    stepStartTime_ = time;
    stageTimes_.clear();
    stageStates_.clear();
    stageLatches_.clear();
    reached(time, states);
}

void SensitivityTracker::exchangeNodeByNodeStep(std::size_t nodeIndex, const StateValues& snapshot, const std::vector<double>& atStart,
                                                double time, double step) {
    // A node with events under Euler, node by node: its substeps as integrateNode takes them (its own states as of its substep, the
    // others' as of the step's start), each rate's tangent J dx/dp from its derivatives at the substep.
    const auto count = parameters_.size();
    const auto& node = plan_.nodes[nodeIndex];
    const auto& provider = *node.nodeProvider;
    const auto stateCount = node.stateIndexes.size();
    const auto columns = provider.bindings.size();
    StateValues local(stateCount);
    std::vector<double> localSensitivities(stateCount * count);
    for (std::size_t state = 0; state < stateCount; ++state) {
        local[state] = snapshot.at(node.stateIndexes[state]);
        for (std::size_t parameter = 0; parameter < count; ++parameter) localSensitivities[state * count + parameter] = atStart[node.stateIndexes[state] * count + parameter];
    }
    const double substep = step / static_cast<double>(node.substeps);
    std::vector<double> rates(stateCount * count);
    std::vector<double> entries;
    for (std::size_t index = 0; index < node.substeps; ++index) {
        const double substepTime = time + static_cast<double>(index) * substep;
        const auto inputs = programInputs(provider.bindings, local, snapshot,
            resolveTaskParameterValues(provider.parameters, *liveParameterValues_, *activeSchedules_, substepTime), substepTime);
        nodeDerivativesAt(node, inputs, substepTime, *providers_, entries);
        std::fill(rates.begin(), rates.end(), 0.0);
        for (std::size_t output = 0; output < provider.outputs.size(); ++output) {
            if (provider.outputs[output].stageValue || provider.outputs[output].setsValue || provider.outputs[output].residual) continue;
            auto* rate = &rates[provider.outputs[output].stateIndex * count];
            for (std::size_t binding = 0; binding < columns; ++binding) {
                const double derivative = entries[output * columns + binding];
                const auto& bound = provider.bindings[binding];
                if (derivative == 0.0 || bound.source == BindingSource::parameter || bound.source == BindingSource::simulationTime) continue;
                const double* moved = bound.source == BindingSource::localState ? &localSensitivities[bound.valueIndex * count] : &atStart[bound.valueIndex * count];
                for (std::size_t parameter = 0; parameter < count; ++parameter) rate[parameter] += derivative * moved[parameter];
            }
        }
        // The next substep's own states, as integrateNode reaches them; the last substep's are the step's, already known.
        if (index + 1 < node.substeps) {
            const auto outputs = providers_->evaluateNode(provider, inputs, substepTime, substep);
            for (std::size_t position = 0; position < outputs.size(); ++position) {
                const auto slot = nodeProviderOutputSlot(provider, outputs[position].first, position);
                if (slot >= provider.outputs.size() || provider.outputs[slot].stageValue || provider.outputs[slot].setsValue || provider.outputs[slot].residual) continue;
                local.at(provider.outputs[slot].stateIndex) += substep * outputs[position].second;
            }
        }
        for (std::size_t entry = 0; entry < rates.size(); ++entry) {
            localSensitivities[entry] += substep * rates[entry];
            if (!std::isfinite(localSensitivities[entry])) throw std::runtime_error("A sensitivity's derivative is not a finite number.");
        }
    }
    for (std::size_t state = 0; state < stateCount; ++state) {
        if (std::any_of(provider.outputs.begin(), provider.outputs.end(), [&](const auto& output) { return output.stageValue && output.stateIndex == state; })) continue;
        for (std::size_t parameter = 0; parameter < count; ++parameter) sensitivities_[node.stateIndexes[state] * count + parameter] = localSensitivities[state * count + parameter];
    }
}

void SensitivityTracker::afterNodeByNodeStep(const StateValues& snapshot, double time, double step, const EntityValues& liveParameterValues,
                                             const std::vector<ParameterSchedule>& activeSchedules) {
    const auto count = parameters_.size();
    if (!count) return;
    liveParameterValues_ = &liveParameterValues;
    activeSchedules_ = &activeSchedules;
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
        if (exchangeNodes_[nodeIndex]) {
            exchangeNodeByNodeStep(nodeIndex, snapshot, atStart, time, step);
            continue;
        }
        if (node.contributions.empty() || skippedNodes_[nodeIndex]) continue;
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
        // Blocks of algebraic states within this node (stage 2) are found again at each of its substeps' starts after the first, as
        // integrateNode finds them; their sensitivities then by the implicit function theorem, from the node's own states' as of the substep
        // and the others' as of the step's start (stage 4).
        const bool localBlocks = instant_ && solvesAtSubsteps(plan_, nodeIndex);
        for (std::size_t index = 0; index < node.substeps; ++index) {
            const double substepTime = time + static_cast<double>(index) * substep;
            if (localBlocks && index > 0) {
                {
                    const KeptStatistics kept{*plan_.instantSystem};
                    solveNodeBlocks(plan_, nodeIndex, local, snapshot, liveParameterValues, activeSchedules, substepTime, providers_);
                }
                StateValues view = snapshot;
                auto moved = atStart;
                for (std::size_t state = 0; state < stateCount; ++state) {
                    view[node.stateIndexes[state]] = local[state];
                    std::copy_n(localSensitivities.begin() + static_cast<std::ptrdiff_t>(state * count), count, moved.begin() + static_cast<std::ptrdiff_t>(node.stateIndexes[state] * count));
                }
                instantTangent(substepTime, view, moved, count, true, false, nullptr, true, &instant_->nodeLocalBlocks[nodeIndex]);
                for (std::size_t state = 0; state < stateCount; ++state) {
                    std::copy_n(moved.begin() + static_cast<std::ptrdiff_t>(node.stateIndexes[state] * count), count, localSensitivities.begin() + static_cast<std::ptrdiff_t>(state * count));
                }
            }
            resolveParameterValuesInto(node.contributions, liveParameterValues, activeSchedules, substepTime, parameterValues);
            std::fill(rates.begin(), rates.end(), 0.0);
            for (std::size_t taskIndex = 0; taskIndex < node.contributions.size(); ++taskIndex) {
                const auto& task = node.contributions[taskIndex];
                const auto& compiled = tasks[taskIndex];
                if (compiled.terms.empty() && !compiled.program) continue;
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
                if (compiled.program) {
                    programTangent(task, symbols, substepTime, substep, compiled.sign, [&](std::size_t binding) -> const double* {
                        const auto& bound = task.bindings[binding];
                        return bound.source == BindingSource::localState ? &localSensitivities[bound.valueIndex * count] : &atStart[bound.valueIndex * count];
                    }, rate);
                    continue;
                }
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
                evaluateContributionTasksInto(node, local, snapshot, parameterValues, substepTime, substep, providers_, nullptr, nullptr, nullptr,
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
