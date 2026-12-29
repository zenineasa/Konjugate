/* Copyright © 2026 Zenin Easa Panthakkalakath */

#include "eventLocation.hpp"
#include "instantSystem.hpp"
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <set>
#include <stdexcept>
#include <unordered_map>
#include <unordered_set>

namespace konjugate {

namespace {

bool isOrdering(ExpressionOperation operation) {
    return operation == ExpressionOperation::less || operation == ExpressionOperation::lessEqual ||
           operation == ExpressionOperation::greater || operation == ExpressionOperation::greaterEqual;
}

// Whether the expression has a Which whose conditions compare by order: a switching condition.
bool hasSwitchingCondition(const CompiledExpression& expression);

bool conditionCompares(const CompiledExpression& condition) {
    if (isOrdering(condition.operation) && condition.arguments.size() >= 2) return true;
    if (condition.operation == ExpressionOperation::logicalAnd || condition.operation == ExpressionOperation::logicalOr ||
        condition.operation == ExpressionOperation::logicalNot) {
        return std::any_of(condition.arguments.begin(), condition.arguments.end(), conditionCompares);
    }
    return hasSwitchingCondition(condition);
}

bool hasSwitchingCondition(const CompiledExpression& expression) {
    if (expression.operation == ExpressionOperation::conditional) {
        for (std::size_t index = 0; index < expression.arguments.size(); ++index) {
            const bool condition = index % 2 == 0 && index + 1 < expression.arguments.size();
            if (condition ? conditionCompares(expression.arguments[index]) : hasSwitchingCondition(expression.arguments[index])) return true;
        }
        return false;
    }
    return std::any_of(expression.arguments.begin(), expression.arguments.end(), hasSwitchingCondition);
}

// Rewrites a stage term so each comparison of a condition reads a latch, adding a switching function for each.
struct Latcher {
    ContributionTask& task;
    std::size_t node;
    std::vector<SwitchingFunction>& functions;
    const ExecutionPlan* planForDedupe = nullptr;
    std::unordered_map<std::string, std::size_t>* dedupeMap = nullptr;
    // With a relationship array's terms among the plan's: each function the expanded model would have, with the one it is read from.
    std::vector<EventPlan::PlainFlat>* flat = nullptr;

    void note(std::size_t slot) const {
        if (flat) flat->push_back({static_cast<std::uint32_t>(slot), task.sourceId, task.outputStateId});
    }

    ContributionTask side(const CompiledExpression& expression) const {
        ContributionTask copy = task;
        copy.expression = expression;
        copy.program = compileExpressionProgram(copy.expression);
        copy.latchSlots.clear();
        copy.negateOutput = false;
        // A side is a function of its own, evaluated beside other functions' sides: never another term's value (recommendation 20).
        copy.nodeSharedGroup = std::numeric_limits<std::uint32_t>::max();
        copy.sharedTermSlot = std::numeric_limits<std::uint32_t>::max();
        copy.implementation = ContributionImplementation::equation;
        return copy;
    }

    // A crossing's event function as a switching function of its own, g >= 0 (its flips are the crossings), read by no latch slot.
    std::size_t crossingFunction(const ContributionTask& crossing) {
        SwitchingFunction function;
        function.node = node;
        function.sourceId = task.sourceId;
        function.stateId = task.outputStateId;
        function.comparison = 3;
        function.left = side(crossing.expression);
        CompiledExpression zero;
        zero.operation = ExpressionOperation::literal;
        zero.literal = 0.0;
        function.right = side(zero);
        function.reset = true;
        functions.push_back(std::move(function));
        note(functions.size() - 1);
        return functions.size() - 1;
    }

    CompiledExpression latch(unsigned char comparison, const CompiledExpression& left, const CompiledExpression& right) {
        SwitchingFunction function;
        function.node = node;
        function.sourceId = task.sourceId;
        function.stateId = task.outputStateId;
        function.comparison = comparison;
        function.left = side(left);
        function.right = side(right);
        std::size_t slot = functions.size();
        if (dedupeMap && planForDedupe && !planForDedupe->stateNodeIndexes.empty()) {
            const auto& stateIndexes = planForDedupe->nodes.at(node).stateIndexes;
            std::vector<std::uint32_t> slots(task.bindings.size(), 0);
            for (std::size_t b = 0; b < task.bindings.size(); ++b) {
                const auto& binding = task.bindings[b];
                if (binding.source == BindingSource::localState) slots[b] = static_cast<std::uint32_t>(stateIndexes.at(binding.valueIndex));
                else if (binding.source == BindingSource::synchronizationSnapshot) slots[b] = static_cast<std::uint32_t>(binding.valueIndex);
            }
            if (auto key = oneEndedTaskKey({&function.left, &function.right}, {slots, slots},
                                           {function.left.parameters.data(), function.right.parameters.data()},
                                           planForDedupe->stateNodeIndexes, static_cast<std::uint64_t>(comparison) << 1)) {
                auto [it, inserted] = dedupeMap->emplace(std::move(*key), slot);
                if (!inserted) {
                    slot = it->second;
                } else {
                    for (auto* sideTask : {&function.left, &function.right}) {
                        for (auto& binding : sideTask->bindings) {
                            if (binding.source == BindingSource::localState) {
                                binding.source = BindingSource::synchronizationSnapshot;
                                binding.valueIndex = stateIndexes.at(binding.valueIndex);
                            }
                        }
                    }
                    functions.push_back(std::move(function));
                }
            } else {
                functions.push_back(std::move(function));
            }
        } else {
            functions.push_back(std::move(function));
        }
        CompiledExpression read;
        read.operation = ExpressionOperation::symbol;
        read.symbol = "latch";
        read.symbolIndex = task.bindings.size() + task.latchSlots.size();
        task.latchSlots.push_back(slot);
        note(slot);
        return read;
    }

    void condition(CompiledExpression& expression) {
        if (isOrdering(expression.operation) && expression.arguments.size() >= 2) {
            const auto comparison = static_cast<unsigned char>(static_cast<int>(expression.operation) - static_cast<int>(ExpressionOperation::less));
            std::vector<CompiledExpression> reads;
            for (std::size_t pair = 0; pair + 1 < expression.arguments.size(); ++pair) {
                reads.push_back(latch(comparison, expression.arguments[pair], expression.arguments[pair + 1]));
            }
            if (reads.size() == 1) {
                expression = std::move(reads.front());
            } else {
                // A chain holds when every pair does.
                CompiledExpression all;
                all.operation = ExpressionOperation::logicalAnd;
                all.arguments = std::move(reads);
                expression = std::move(all);
            }
            return;
        }
        if (expression.operation == ExpressionOperation::logicalAnd || expression.operation == ExpressionOperation::logicalOr ||
            expression.operation == ExpressionOperation::logicalNot) {
            for (auto& argument : expression.arguments) condition(argument);
            return;
        }
        walk(expression);
    }

    void walk(CompiledExpression& expression) {
        if (expression.operation == ExpressionOperation::conditional) {
            for (std::size_t index = 0; index < expression.arguments.size(); ++index) {
                const bool isCondition = index % 2 == 0 && index + 1 < expression.arguments.size();
                if (isCondition) condition(expression.arguments[index]);
                else walk(expression.arguments[index]);
            }
            return;
        }
        for (auto& argument : expression.arguments) walk(argument);
    }
};

void appendDouble(std::string& record, double value) {
    std::uint64_t bits = 0;
    std::memcpy(&bits, &value, sizeof bits);
    for (int byte = 0; byte < 8; ++byte) record.push_back(static_cast<char>((bits >> (8 * byte)) & 0xffU));
}

double readDouble(const std::string& record, std::size_t offset) {
    std::uint64_t bits = 0;
    for (int byte = 7; byte >= 0; --byte) bits = (bits << 8) | static_cast<unsigned char>(record[offset + static_cast<std::size_t>(byte)]);
    double value = 0;
    std::memcpy(&value, &bits, sizeof value);
    return value;
}

}

EventPlan compileEventPlan(const ExecutionPlan& plan, WholeModelPlan& whole) {
    EventPlan events;
    std::unordered_map<std::string, std::size_t> equationArraySwitchMap;
    // A relationship array's terms with conditions may share functions: then every plain function is noted as the expanded model numbers it.
    bool arrayTerms = false;
    for (std::size_t node = 0; node < whole.nodes.size() && node < plan.nodes.size() && !arrayTerms; ++node) {
        if (whole.nodes[node].stepped) continue;
        for (const auto& task : whole.nodes[node].stageNode.contributions) {
            if (task.relationshipArrayId && task.implementation == ContributionImplementation::equation && hasSwitchingCondition(task.expression)) arrayTerms = true;
        }
    }
    auto* flat = arrayTerms ? &events.plainFlat : nullptr;
    for (std::size_t node = 0; node < whole.nodes.size() && node < plan.nodes.size(); ++node) {
        auto& wholeNode = whole.nodes[node];
        if (wholeNode.stepped) continue;
        for (auto& task : wholeNode.stageNode.contributions) {
            if (task.implementation != ContributionImplementation::equation || !hasSwitchingCondition(task.expression)) continue;
            Latcher latcher{task, node, events.functions, task.relationshipArrayId ? &plan : nullptr, task.relationshipArrayId ? &equationArraySwitchMap : nullptr, flat};
            latcher.walk(task.expression);
            if (!task.latchSlots.empty()) task.program = compileExpressionProgram(task.expression);
        }
    }
    // Algebraic states' parts with conditions (docs/proposals/algebraicConstraints.md, Events and resets): latched as the stage terms are, in
    // a copy of the instant system's residual nodes that its solves read when given the latches; a model without one numbers as before.
    if (plan.instantSystem && plan.instantSystem->residualNodes) {
        auto& system = *plan.instantSystem;
        const auto conditional = [](const ContributionTask& task) { return task.implementation == ContributionImplementation::equation && hasSwitchingCondition(task.expression); };
        if (std::any_of(system.residualNodes->begin(), system.residualNodes->end(), [&](const auto& node) {
                return std::any_of(node.contributions.begin(), node.contributions.end(), conditional); })) {
            auto latched = std::make_shared<std::vector<NodeExecutionPlan>>(*system.residualNodes);
            for (std::size_t residual = 0; residual < latched->size(); ++residual) {
                for (auto& task : (*latched)[residual].contributions) {
                    if (!conditional(task)) continue;
                    Latcher latcher{task, system.residualPlanNode.at(residual), events.functions, nullptr, nullptr, flat};
                    latcher.walk(task.expression);
                    if (!task.latchSlots.empty()) task.program = compileExpressionProgram(task.expression);
                }
            }
            // Each implicit block's parts differentiated again from their latched forms, read with the latches (constraintRowDerivatives).
            for (auto& block : system.blocks) {
                if (!block.implicit) continue;
                block.latchedDerivatives.clear();
                differentiateBlockParts(system, block, *latched, block.latchedDerivatives, false);
                block.latchedOwnParts = blockOwnParts(system, block, *latched);
            }
            system.latchedResidualNodes = std::move(latched);
        }
    }
    // The resets' conditions after every term's (docs/proposals/resetAtEvent.md): a model without resets numbers its functions as before.
    for (std::size_t node = 0; node < whole.nodes.size() && node < plan.nodes.size(); ++node) {
        const auto& compiled = plan.nodes[node];
        if (whole.nodes[node].stepped || !compiled.resets) continue;
        for (std::size_t reset = 0; reset < compiled.resets->resets.size(); ++reset) {
            auto task = compiled.resets->conditions[reset];
            task.latchSlots.clear();
            const auto first = events.functions.size();
            Latcher latcher{task, node, events.functions, nullptr, nullptr, flat};
            latcher.condition(task.expression);
            for (auto index = first; index < events.functions.size(); ++index) events.functions[index].reset = true;
            ResetCondition condition;
            condition.crossing = compiled.resets->resets[reset].crossing;
            if (condition.crossing) condition.crossingFunction = latcher.crossingFunction(compiled.resets->crossings[reset]);
            condition.node = node;
            condition.reset = reset;
            condition.stateIndex = compiled.stateIndexes.at(compiled.resets->resets[reset].localState);
            condition.latched = std::move(task.expression);
            condition.bindingCount = task.bindings.size();
            condition.latchSlots = std::move(task.latchSlots);
            events.resets.push_back(std::move(condition));
        }
    }
    // The relationships' resets after the nodes' (stage 3): their comparisons read the plan's whole state vector, so each is a function of
    // the node whose state the reset sets, evaluated from the whole vector as a relationship's term reads another node.
    if (plan.relationshipResets) {
        const auto& relationship = *plan.relationshipResets;
        for (std::size_t reset = 0; reset < relationship.resets.size(); ++reset) {
            auto task = relationship.conditions[reset];
            task.latchSlots.clear();
            const auto first = events.functions.size();
            Latcher latcher{task, relationship.resets[reset].node, events.functions, nullptr, nullptr, flat};
            latcher.condition(task.expression);
            for (auto index = first; index < events.functions.size(); ++index) events.functions[index].reset = true;
            ResetCondition condition;
            condition.crossing = relationship.resets[reset].crossing;
            if (condition.crossing) condition.crossingFunction = latcher.crossingFunction(relationship.crossings[reset]);
            condition.relationship = true;
            condition.node = relationship.resets[reset].node;
            condition.reset = reset;
            condition.stateIndex = relationship.resets[reset].localState;
            condition.latched = std::move(task.expression);
            condition.bindingCount = task.bindings.size();
            condition.latchSlots = std::move(task.latchSlots);
            events.resets.push_back(std::move(condition));
        }
        // The relationship arrays' (docs/relationshipArrays.md, stage 1b): each template's condition latched once, into one member's
        // functions, which every member reads from its own slots.
        std::size_t functionsSoFar = events.functions.size();
        std::size_t resetsSoFar = events.resets.size();
        std::size_t relationshipSoFar = relationship.resets.size();
        for (std::size_t at = 0; at < relationship.arrays.size(); ++at) {
            const auto& array = relationship.arrays[at];
            ArrayEvents made;
            made.array = at;
            made.members = array.members();
            made.firstFunction = functionsSoFar;
            made.firstReset = resetsSoFar;
            made.firstRelationshipReset = relationshipSoFar;
            for (std::size_t reset = 0; reset < array.resets.size(); ++reset) {
                auto task = array.conditions[reset];
                task.latchSlots.clear();
                const auto first = made.functions.size();
                Latcher latcher{task, array.resets[reset].node, made.functions};
                latcher.condition(task.expression);
                for (auto index = first; index < made.functions.size(); ++index) made.functions[index].reset = true;
                ResetCondition condition;
                condition.crossing = array.resets[reset].crossing;
                if (condition.crossing) condition.crossingFunction = latcher.crossingFunction(array.crossings[reset]);
                condition.relationship = true;
                condition.reset = reset;
                condition.latched = std::move(task.expression);
                condition.bindingCount = task.bindings.size();
                condition.latchSlots = std::move(task.latchSlots);
                made.resets.push_back(std::move(condition));
                made.functionReset.resize(made.functions.size(), reset);
            }
            // Deduplicate one-ended switching functions per node (recommendation 20) and build fan-out CSR tables in plan order.
            const auto templateFnCount = made.functions.size();
            const auto templateResetCount = made.resets.size();
            made.memberFunction.assign(made.members * templateFnCount, 0);
            std::unordered_map<std::string, std::uint32_t> instanceMap;
            std::vector<std::vector<std::uint32_t>> bindingSlotByReset(templateResetCount);
            for (std::size_t r = 0; r < templateResetCount; ++r) {
                const auto& condTask = array.conditions[r];
                bindingSlotByReset[r].assign(condTask.bindings.size(), 0);
                std::uint32_t pos = 0;
                for (std::size_t b = 0; b < condTask.bindings.size(); ++b) {
                    const auto s = condTask.bindings[b].source;
                    if (s != BindingSource::parameter && s != BindingSource::simulationTime) bindingSlotByReset[r][b] = pos++;
                }
            }
            std::vector<std::uint32_t> stateSlots;
            for (std::size_t member = 0; member < made.members; ++member) {
                const auto* params = array.parametersOf(member);
                for (std::size_t tf = 0; tf < templateFnCount; ++tf) {
                    const auto reset = made.functionReset[tf];
                    const auto& fn = made.functions[tf];
                    const auto* read = array.slotsOf(member, reset) + 2;
                    const auto& mapPos = bindingSlotByReset[reset];
                    stateSlots.assign(fn.left.bindings.size(), 0);
                    for (std::size_t b = 0; b < fn.left.bindings.size(); ++b) {
                        const auto s = fn.left.bindings[b].source;
                        if (s != BindingSource::parameter && s != BindingSource::simulationTime) stateSlots[b] = read[mapPos[b]];
                    }
                    const auto tag = (static_cast<std::uint64_t>(fn.comparison) << 1) | (fn.reset ? 1ULL : 0ULL);
                    std::uint32_t local = 0;
                    if (auto key = oneEndedTaskKey({&fn.left, &fn.right}, {stateSlots, stateSlots}, {params, params}, plan.stateNodeIndexes, tag)) {
                        auto [it, inserted] = instanceMap.emplace(std::move(*key), static_cast<std::uint32_t>(made.instances.size()));
                        if (inserted) made.instances.push_back({tf, member});
                        local = it->second;
                    } else {
                        local = static_cast<std::uint32_t>(made.instances.size());
                        made.instances.push_back({tf, member});
                    }
                    made.memberFunction[member * templateFnCount + tf] = local;
                }
            }
            // Each instance's member functions, ascending, for the flat view.
            made.instanceFlatStart.assign(made.instances.size() + 1, 0);
            for (const auto local : made.memberFunction) ++made.instanceFlatStart[local + 1];
            for (std::size_t index = 0; index < made.instances.size(); ++index) made.instanceFlatStart[index + 1] += made.instanceFlatStart[index];
            made.instanceFlat.resize(made.memberFunction.size());
            {
                std::vector<std::uint32_t> next(made.instanceFlatStart.begin(), made.instanceFlatStart.end() - 1);
                for (std::size_t entry = 0; entry < made.memberFunction.size(); ++entry) made.instanceFlat[next[made.memberFunction[entry]]++] = static_cast<std::uint32_t>(entry);
            }
            if (made.instances.size() != made.memberFunction.size()) events.shared = true;
            std::vector<std::vector<std::uint32_t>> crossTargets(made.instances.size());
            std::vector<std::vector<std::uint32_t>> guardTargets(made.instances.size());
            std::vector<std::uint32_t> seenSlots;
            for (std::size_t member = 0; member < made.members; ++member) {
                const auto memberFnBase = member * templateFnCount;
                for (std::size_t reset = 0; reset < templateResetCount; ++reset) {
                    const auto resetSlot = static_cast<std::uint32_t>(member * templateResetCount + reset);
                    const auto& cond = made.resets[reset];
                    if (cond.crossing) {
                        const auto inst = made.memberFunction[memberFnBase + cond.crossingFunction];
                        crossTargets[inst].push_back(resetSlot);
                    } else {
                        made.hasNonCrossings = true;
                        seenSlots.clear();
                        for (const auto slot : cond.latchSlots) {
                            const auto inst = made.memberFunction[memberFnBase + slot];
                            if (std::find(seenSlots.begin(), seenSlots.end(), inst) == seenSlots.end()) {
                                seenSlots.push_back(inst);
                                guardTargets[inst].push_back(resetSlot);
                            }
                        }
                    }
                }
            }
            made.crossingTargetStart.reserve(crossTargets.size() + 1);
            made.crossingTargetStart.push_back(0);
            for (const auto& list : crossTargets) {
                made.crossingTargets.insert(made.crossingTargets.end(), list.begin(), list.end());
                made.crossingTargetStart.push_back(static_cast<std::uint32_t>(made.crossingTargets.size()));
            }
            made.guardTargetStart.reserve(guardTargets.size() + 1);
            made.guardTargetStart.push_back(0);
            for (const auto& list : guardTargets) {
                made.guardTargets.insert(made.guardTargets.end(), list.begin(), list.end());
                made.guardTargetStart.push_back(static_cast<std::uint32_t>(made.guardTargets.size()));
            }
            functionsSoFar += made.instances.size();
            resetsSoFar += made.members * made.resets.size();
            relationshipSoFar += made.members * made.resets.size();
            events.arrays.push_back(std::move(made));
        }
        if (!events.arrays.empty()) {
            events.stateIdAt.assign(plan.initialStates.size(), 0);
            for (const auto& [id, index] : plan.stateIndexes) if (index < events.stateIdAt.size()) events.stateIdAt[index] = id;
        }
    }
    if (events.plainFlat.size() == events.functions.size()) {
        // None recorded (no array term has a condition), or one to one: the plain functions are the expanded model's.
        events.plainFlat.clear();
        events.plainFlat.shrink_to_fit();
    } else if (flat) {
        events.shared = true;
        events.plainFlatStart.assign(events.functions.size() + 1, 0);
        for (const auto& entry : events.plainFlat) ++events.plainFlatStart[entry.function + 1];
        for (std::size_t index = 0; index < events.functions.size(); ++index) events.plainFlatStart[index + 1] += events.plainFlatStart[index];
        events.plainFlatOf.resize(events.plainFlat.size());
        std::vector<std::uint32_t> next(events.plainFlatStart.begin(), events.plainFlatStart.end() - 1);
        for (std::size_t entry = 0; entry < events.plainFlat.size(); ++entry) events.plainFlatOf[next[events.plainFlat[entry].function]++] = static_cast<std::uint32_t>(entry);
    }
    // Each node's functions' sides as one node's tasks, with their kernel when they allow one (evaluateSwitchingFunctions).
    for (std::size_t first = 0; first < events.functions.size();) {
        const auto node = events.functions[first].node;
        std::size_t last = first;
        while (last < events.functions.size() && events.functions[last].node == node) ++last;
        const auto& compiled = plan.nodes.at(node);
        auto& group = events.nodeSides.emplace_back();
        group.node = node;
        group.first = first;
        group.last = last;
        group.sides.nodeId = compiled.nodeId;
        group.sides.stateIds = compiled.stateIds;
        group.sides.stateIndexes = compiled.stateIndexes;
        for (std::size_t index = first; index < last; ++index) {
            group.sides.contributions.push_back(events.functions[index].left);
            group.sides.contributions.push_back(events.functions[index].right);
        }
        // A side reading a latch is evaluated as before, with no latches given, so it fails as it did.
        group.kernel = compileNodeStageKernel(group.sides, plan.initialStates.size());
        if (group.kernel && group.kernel->readsLatches) group.kernel.reset();
        first = last;
    }
    return events;
}

bool resetConditionHolds(const ResetCondition& condition, const std::vector<double>& latches) {
    thread_local std::vector<double> threadSymbols;
    auto& symbols = threadSymbols;  // found once: on macOS each reach for a thread_local is a call of its own
    symbols.assign(condition.bindingCount, 0.0);
    for (const auto slot : condition.latchSlots) symbols.push_back(latches.at(slot));
    return condition.latched.evaluate(symbols) != 0.0;
}

bool arrayResetHolds(const ArrayEvents& array, std::size_t member, std::size_t reset, const std::vector<double>& latches) {
    const auto& condition = array.resets[reset];
    const auto memberBase = member * array.functions.size();
    thread_local std::vector<double> threadSymbols;
    auto& symbols = threadSymbols;  // found once: on macOS each reach for a thread_local is a call of its own
    symbols.assign(condition.bindingCount, 0.0);
    for (const auto slot : condition.latchSlots) {
        const auto local = array.memberFunction[memberBase + slot];
        symbols.push_back(latches.at(array.firstFunction + local));
    }
    return condition.latched.evaluate(symbols) != 0.0;
}

namespace {

// Where a function or reset of the plan is: among the plain ones (array null), or an array member's.
struct EventPlace {
    const ArrayEvents* array = nullptr;
    std::size_t member = 0;
    std::size_t index = 0;
};

EventPlace functionPlace(const EventPlan& events, std::size_t index) {
    if (index < events.functions.size()) return {nullptr, 0, index};
    for (const auto& array : events.arrays) {
        const auto count = array.instances.size();
        if (index >= array.firstFunction && index < array.firstFunction + count) {
            const auto within = index - array.firstFunction;
            return {&array, array.instances[within].sampleMember, within};
        }
    }
    throw std::out_of_range("No switching function has this place.");
}

EventPlace resetPlaceOf(const EventPlan& events, std::size_t index) {
    if (index < events.resets.size()) return {nullptr, 0, index};
    for (const auto& array : events.arrays) {
        const auto count = array.members * array.resets.size();
        if (index >= array.firstReset && index < array.firstReset + count) {
            const auto within = index - array.firstReset;
            return {&array, within / array.resets.size(), within % array.resets.size()};
        }
    }
    throw std::out_of_range("No reset has this place.");
}

const ResetArray& resetArrayOf(const ExecutionPlan& plan, const ArrayEvents& array) {
    return plan.relationshipResets->arrays.at(array.array);
}

}

std::vector<SwitchingFunction> everySwitchingFunction(const ExecutionPlan& plan, const EventPlan& events) {
    std::vector<SwitchingFunction> all(events.functions);
    all.reserve(events.functionCount());
    for (const auto& made : events.arrays) {
        const auto& array = resetArrayOf(plan, made);
        for (const auto& instance : made.instances) {
            const auto member = instance.sampleMember;
            const auto function = instance.templateFunction;
            const auto reset = made.functionReset[function];
            const auto* parameters = array.parametersOf(member);
            const auto* slots = array.slotsOf(member, reset);
            auto written = made.functions[function];
            for (auto* side : {&written.left, &written.right}) {
                for (std::size_t state = 0; state < array.statePositions[reset].size(); ++state) side->bindings[array.statePositions[reset][state]].valueIndex = slots[2 + state];
                side->parameters.assign(parameters, parameters + array.parametersPerMember);
                side->sourceId = side->sourceId - array.firstMemberId + array.memberIds[member];
                side->outputStateId = events.stateIdAt.at(slots[0]);
                side->outputStateIndex = slots[0];
            }
            written.node = slots[1];
            written.sourceId = written.sourceId - array.firstMemberId + array.memberIds[member];
            written.stateId = events.stateIdAt.at(slots[0]);
            all.push_back(std::move(written));
        }
    }
    return all;
}

std::size_t EventPlan::flatFunctionCount() const noexcept {
    std::size_t count = plainFlat.empty() ? functions.size() : plainFlat.size();
    for (const auto& array : arrays) count += array.members * array.functions.size();
    return count;
}

void EventPlan::appendFlatFunctions(std::size_t function, std::vector<std::size_t>& out) const {
    if (function < functions.size()) {
        if (plainFlat.empty()) {
            out.push_back(function);
            return;
        }
        for (auto at = plainFlatStart[function]; at < plainFlatStart[function + 1]; ++at) out.push_back(plainFlatOf[at]);
        return;
    }
    std::size_t base = plainFlat.empty() ? functions.size() : plainFlat.size();
    for (const auto& array : arrays) {
        if (function >= array.firstFunction && function < array.firstFunction + array.instances.size()) {
            const auto local = function - array.firstFunction;
            for (auto at = array.instanceFlatStart[local]; at < array.instanceFlatStart[local + 1]; ++at) out.push_back(base + array.instanceFlat[at]);
            return;
        }
        base += array.members * array.functions.size();
    }
    throw std::out_of_range("No switching function has this place.");
}

namespace {
// Where a flat function is: a plain one (array null, `index` its flat place), or an array member's (`member`, and `index` its template's).
EventPlace flatPlace(const EventPlan& events, std::size_t flat) {
    const auto plain = events.plainFlat.empty() ? events.functions.size() : events.plainFlat.size();
    if (flat < plain) return {nullptr, 0, flat};
    auto within = flat - plain;
    for (const auto& array : events.arrays) {
        const auto count = array.members * array.functions.size();
        if (within < count) return {&array, within / array.functions.size(), within % array.functions.size()};
        within -= count;
    }
    throw std::out_of_range("No switching function has this place.");
}
}

EntityId EventPlan::flatFunctionSourceId(std::size_t flat, const ExecutionPlan& plan) const {
    const auto at = flatPlace(*this, flat);
    if (!at.array) return plainFlat.empty() ? functions[at.index].sourceId : plainFlat[at.index].sourceId;
    const auto& array = resetArrayOf(plan, *at.array);
    return at.array->functions[at.index].sourceId - array.firstMemberId + array.memberIds[at.member];
}

EntityId EventPlan::flatFunctionStateId(std::size_t flat, const ExecutionPlan& plan) const {
    const auto at = flatPlace(*this, flat);
    if (!at.array) return plainFlat.empty() ? functions[at.index].stateId : plainFlat[at.index].stateId;
    return stateIdAt.at(resetArrayOf(plan, *at.array).slotsOf(at.member, at.array->functionReset[at.index])[0]);
}

std::size_t EventPlan::functionCount() const noexcept {
    std::size_t count = functions.size();
    for (const auto& array : arrays) count += array.instances.size();
    return count;
}

std::size_t EventPlan::resetCount() const noexcept {
    std::size_t count = resets.size();
    for (const auto& array : arrays) count += array.members * array.resets.size();
    return count;
}

unsigned char EventPlan::functionComparison(std::size_t index) const {
    const auto at = functionPlace(*this, index);
    return at.array ? at.array->functions[at.array->instances[at.index].templateFunction].comparison : functions[at.index].comparison;
}

bool EventPlan::functionIsReset(std::size_t index) const {
    const auto at = functionPlace(*this, index);
    return at.array ? at.array->functions[at.array->instances[at.index].templateFunction].reset : functions[at.index].reset;
}

EntityId EventPlan::functionSourceId(std::size_t index, const ExecutionPlan& plan) const {
    const auto at = functionPlace(*this, index);
    if (!at.array) return functions[at.index].sourceId;
    const auto& array = resetArrayOf(plan, *at.array);
    const auto tf = at.array->instances[at.index].templateFunction;
    return at.array->functions[tf].sourceId - array.firstMemberId + array.memberIds[at.member];
}

EntityId EventPlan::functionStateId(std::size_t index, const ExecutionPlan& plan) const {
    const auto at = functionPlace(*this, index);
    if (!at.array) return functions[at.index].stateId;
    const auto tf = at.array->instances[at.index].templateFunction;
    return stateIdAt.at(resetArrayOf(plan, *at.array).slotsOf(at.member, at.array->functionReset[tf])[0]);
}

bool EventPlan::resetIsRelationship(std::size_t index) const {
    const auto at = resetPlaceOf(*this, index);
    return at.array ? true : resets[at.index].relationship;
}

std::size_t EventPlan::resetNode(std::size_t index, const ExecutionPlan& plan) const {
    const auto at = resetPlaceOf(*this, index);
    return at.array ? resetArrayOf(plan, *at.array).slotsOf(at.member, at.index)[1] : resets[at.index].node;
}

std::size_t EventPlan::resetPlace(std::size_t index) const {
    const auto at = resetPlaceOf(*this, index);
    return at.array ? at.array->firstRelationshipReset + at.member * at.array->resets.size() + at.index : resets[at.index].reset;
}

std::size_t EventPlan::resetStateIndex(std::size_t index, const ExecutionPlan& plan) const {
    const auto at = resetPlaceOf(*this, index);
    return at.array ? resetArrayOf(plan, *at.array).slotsOf(at.member, at.index)[0] : resets[at.index].stateIndex;
}

int EventPlan::resetCrossing(std::size_t index) const {
    const auto at = resetPlaceOf(*this, index);
    return at.array ? at.array->resets[at.index].crossing : resets[at.index].crossing;
}

std::size_t EventPlan::resetCrossingFunction(std::size_t index) const {
    const auto at = resetPlaceOf(*this, index);
    if (!at.array) return resets[at.index].crossingFunction;
    const auto tf = at.array->resets[at.index].crossingFunction;
    return at.array->firstFunction + at.array->memberFunction[at.member * at.array->functions.size() + tf];
}

bool EventPlan::resetHolds(std::size_t index, const std::vector<double>& latches) const {
    const auto at = resetPlaceOf(*this, index);
    if (!at.array) return resetConditionHolds(resets[at.index], latches);
    return arrayResetHolds(*at.array, at.member, at.index, latches);
}

std::vector<std::pair<EntityId, EntityId>> unlocatedConditions(const ExecutionPlan& plan) {
    std::vector<std::pair<EntityId, EntityId>> found;
    std::set<std::pair<EntityId, EntityId>> seen;
    for (const auto& node : plan.nodes) {
        for (const auto& task : node.contributions) {
            if (task.implementation != ContributionImplementation::equation || !hasSwitchingCondition(task.expression)) continue;
            const std::pair<EntityId, EntityId> key{task.sourceId, task.outputStateId};
            if (seen.insert(key).second) found.push_back(key);
        }
        // An algebraic state's parts too (docs/proposals/algebraicConstraints.md).
        const auto parts = plan.residualTasks.find(node.nodeId);
        if (parts == plan.residualTasks.end()) continue;
        for (const auto& task : parts->second) {
            if (task.implementation != ContributionImplementation::equation || !hasSwitchingCondition(task.expression)) continue;
            const std::pair<EntityId, EntityId> key{task.sourceId, task.outputStateId};
            if (seen.insert(key).second) found.push_back(key);
        }
    }
    return found;
}

void evaluateSwitchingFunctions(const ExecutionPlan& plan, const EventPlan& events, const StateValues& states,
                                const EntityValues& liveParameterValues, const std::vector<ParameterSchedule>& activeSchedules, double time,
                                std::vector<double>& values) {
    values.assign(events.functionCount(), 0.0);
    // Node by node, in plan order, each node's functions evaluated together from its states as a stage reads them: the same values on
    // every backend, worked out here on one thread. A node's sides run as its kernel when they have one: its term values are each side's
    // value in task order, as the tasks' own evaluation gives them, to the bit and with the same refusal of one that is not finite.
    thread_local NodeParameterValues threadParameters;
    thread_local std::vector<double> threadTermValues;
    thread_local std::vector<std::pair<std::size_t, double>> threadSums;
    auto& resolved = threadParameters;  // found once each: on macOS each reach for a thread_local is a call of its own
    auto& termValues = threadTermValues;
    auto& sums = threadSums;
    for (const auto& group : events.nodeSides) {
        if (group.kernel) {
            if (group.kernel->hasParameters) resolveParameterValuesInto(group.sides.contributions, liveParameterValues, activeSchedules, time, resolved);
            evaluateNodeStageKernel(*group.kernel, group.sides, states, resolved, time, nullptr, sums, nullptr, &termValues);
            for (std::size_t index = group.first; index < group.last; ++index) {
                const auto position = 2 * (index - group.first);
                values[index] = termValues[position] - termValues[position + 1];
            }
            continue;
        }
        const auto& compiled = plan.nodes.at(group.node);
        StateValues local(compiled.stateIndexes.size());
        for (std::size_t index = 0; index < local.size(); ++index) local[index] = states[compiled.stateIndexes[index]];
        const auto parameters = resolveParameterValues(group.sides.contributions, liveParameterValues, activeSchedules, time);
        const auto evaluated = evaluateContributionTasks(group.sides, local, states, parameters, time);
        for (std::size_t index = group.first; index < group.last; ++index) {
            const auto position = 2 * (index - group.first);
            values[index] = evaluated.at(position).value - evaluated.at(position + 1).value;
        }
    }
    // The relationship arrays' (recommendation 20): each deduplicated switching function instance evaluated once from its sample member's slots.
    std::vector<double> parameters;
    for (const auto& events_ : events.arrays) {
        const auto& array = plan.relationshipResets->arrays.at(events_.array);
        if (array.parametersShared && !events_.instances.empty()) {
            resolveArrayMemberParameters(array, 0, liveParameterValues, activeSchedules, time, parameters);
        }
        for (std::size_t inst = 0; inst < events_.instances.size(); ++inst) {
            const auto& instance = events_.instances[inst];
            const auto member = instance.sampleMember;
            const auto function = instance.templateFunction;
            const auto reset = events_.functionReset[function];
            if (!array.parametersShared) resolveArrayMemberParameters(array, member, liveParameterValues, activeSchedules, time, parameters);
            const auto side = [&](const ContributionTask& task) {
                const auto value = evaluateArrayResetTask(array, member, reset, task, states, parameters, time);
                if (!std::isfinite(value)) {
                    throw CodedError("contributionNonFinite", "A contribution task produced a non-finite derivative.",
                        MessageArguments().entity("source", "part", std::to_string(events.functionSourceId(events_.firstFunction + inst, plan)), "")
                            .entity("state", "state", std::to_string(events.functionStateId(events_.firstFunction + inst, plan)), ""));
                }
                return value;
            };
            const auto& made = events_.functions[function];
            const auto left = side(made.left);
            values[events_.firstFunction + inst] = left - side(made.right);
        }
    }
}

// Version 2: a byte 2; the proposed step and the previous error as little-endian doubles; the number of conditions as four little-endian
// bytes; then each condition's latch (0 or 1) and armed flag (0 or 1), a byte each.
std::string encodeEventSolverState(double proposedStep, double previousError, double previousStep, const std::vector<double>& latches,
                                   const std::vector<unsigned char>& armed) {
    std::string record;
    record.push_back(2);
    appendDouble(record, proposedStep > 0 ? proposedStep : 0.0);
    appendDouble(record, previousError);
    appendDouble(record, previousStep);
    const auto count = static_cast<std::uint32_t>(latches.size());
    for (int byte = 0; byte < 4; ++byte) record.push_back(static_cast<char>((count >> (8 * byte)) & 0xffU));
    for (const auto latch : latches) record.push_back(latch != 0.0 ? 1 : 0);
    for (const auto flag : armed) record.push_back(flag ? 1 : 0);
    return record;
}

bool decodeEventSolverState(const std::string& record, double& proposedStep, double& previousError, double& previousStep, std::vector<double>& latches,
                            std::vector<unsigned char>& armed) {
    if (record.size() < 29 || record[0] != 2) return false;
    std::uint32_t count = 0;
    for (int byte = 3; byte >= 0; --byte) count = (count << 8) | static_cast<unsigned char>(record[25 + static_cast<std::size_t>(byte)]);
    if (count != latches.size() || record.size() != 29 + 2 * static_cast<std::size_t>(count)) return false;
    proposedStep = readDouble(record, 1);
    previousError = readDouble(record, 9);
    previousStep = readDouble(record, 17);
    for (std::size_t index = 0; index < count; ++index) {
        latches[index] = record[29 + index] ? 1.0 : 0.0;
        armed[index] = record[29 + count + index] ? 1 : 0;
    }
    return true;
}

}
