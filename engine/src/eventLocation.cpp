/* Copyright © 2026 Zenin Easa Panthakkalakath */

#include "eventLocation.hpp"
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <set>
#include <stdexcept>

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

    ContributionTask side(const CompiledExpression& expression) const {
        ContributionTask copy = task;
        copy.expression = expression;
        copy.program = compileExpressionProgram(copy.expression);
        copy.latchSlots.clear();
        copy.negateOutput = false;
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
        CompiledExpression read;
        read.operation = ExpressionOperation::symbol;
        read.symbol = "latch";
        read.symbolIndex = task.bindings.size() + task.latchSlots.size();
        task.latchSlots.push_back(functions.size());
        functions.push_back(std::move(function));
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
    for (std::size_t node = 0; node < whole.nodes.size() && node < plan.nodes.size(); ++node) {
        auto& wholeNode = whole.nodes[node];
        if (wholeNode.stepped) continue;
        for (auto& task : wholeNode.stageNode.contributions) {
            if (task.implementation != ContributionImplementation::equation || !hasSwitchingCondition(task.expression)) continue;
            Latcher latcher{task, node, events.functions};
            latcher.walk(task.expression);
            if (!task.latchSlots.empty()) task.program = compileExpressionProgram(task.expression);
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
            Latcher latcher{task, node, events.functions};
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
            Latcher latcher{task, relationship.resets[reset].node, events.functions};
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
            functionsSoFar += made.members * made.functions.size();
            resetsSoFar += made.members * made.resets.size();
            relationshipSoFar += made.members * made.resets.size();
            events.arrays.push_back(std::move(made));
        }
        if (!events.arrays.empty()) {
            events.stateIdAt.assign(plan.initialStates.size(), 0);
            for (const auto& [id, index] : plan.stateIndexes) if (index < events.stateIdAt.size()) events.stateIdAt[index] = id;
        }
    }
    return events;
}

bool resetConditionHolds(const ResetCondition& condition, const std::vector<double>& latches) {
    std::vector<double> symbols(condition.bindingCount, 0.0);
    for (const auto slot : condition.latchSlots) symbols.push_back(latches.at(slot));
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
        const auto count = array.members * array.functions.size();
        if (index >= array.firstFunction && index < array.firstFunction + count) {
            const auto within = index - array.firstFunction;
            return {&array, within / array.functions.size(), within % array.functions.size()};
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
        for (std::size_t member = 0; member < made.members; ++member) {
            const auto* parameters = array.parametersOf(member);
            for (std::size_t function = 0; function < made.functions.size(); ++function) {
                const auto reset = made.functionReset[function];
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
    }
    return all;
}

std::size_t EventPlan::functionCount() const noexcept {
    std::size_t count = functions.size();
    for (const auto& array : arrays) count += array.members * array.functions.size();
    return count;
}

std::size_t EventPlan::resetCount() const noexcept {
    std::size_t count = resets.size();
    for (const auto& array : arrays) count += array.members * array.resets.size();
    return count;
}

unsigned char EventPlan::functionComparison(std::size_t index) const {
    const auto at = functionPlace(*this, index);
    return at.array ? at.array->functions[at.index].comparison : functions[at.index].comparison;
}

bool EventPlan::functionIsReset(std::size_t index) const {
    const auto at = functionPlace(*this, index);
    return at.array ? at.array->functions[at.index].reset : functions[at.index].reset;
}

EntityId EventPlan::functionSourceId(std::size_t index, const ExecutionPlan& plan) const {
    const auto at = functionPlace(*this, index);
    if (!at.array) return functions[at.index].sourceId;
    const auto& array = resetArrayOf(plan, *at.array);
    return at.array->functions[at.index].sourceId - array.firstMemberId + array.memberIds[at.member];
}

EntityId EventPlan::functionStateId(std::size_t index, const ExecutionPlan& plan) const {
    const auto at = functionPlace(*this, index);
    if (!at.array) return functions[at.index].stateId;
    return stateIdAt.at(resetArrayOf(plan, *at.array).slotsOf(at.member, at.array->functionReset[at.index])[0]);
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
    return at.array->firstFunction + at.member * at.array->functions.size() + at.array->resets[at.index].crossingFunction;
}

bool EventPlan::resetHolds(std::size_t index, const std::vector<double>& latches) const {
    const auto at = resetPlaceOf(*this, index);
    if (!at.array) return resetConditionHolds(resets[at.index], latches);
    const auto& condition = at.array->resets[at.index];
    const auto base = at.array->firstFunction + at.member * at.array->functions.size();
    thread_local std::vector<double> symbols;
    symbols.assign(condition.bindingCount, 0.0);
    for (const auto slot : condition.latchSlots) symbols.push_back(latches.at(base + slot));
    return condition.latched.evaluate(symbols) != 0.0;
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
    }
    return found;
}

void evaluateSwitchingFunctions(const ExecutionPlan& plan, const EventPlan& events, const StateValues& states,
                                const EntityValues& liveParameterValues, const std::vector<ParameterSchedule>& activeSchedules, double time,
                                std::vector<double>& values) {
    values.assign(events.functionCount(), 0.0);
    // Node by node, in plan order, each node's functions evaluated together from its states as a stage reads them: the same values on
    // every backend, worked out here on one thread.
    std::size_t first = 0;
    while (first < events.functions.size()) {
        const auto node = events.functions[first].node;
        std::size_t last = first;
        while (last < events.functions.size() && events.functions[last].node == node) ++last;
        const auto& compiled = plan.nodes.at(node);
        NodeExecutionPlan sides;
        sides.nodeId = compiled.nodeId;
        sides.stateIds = compiled.stateIds;
        sides.stateIndexes = compiled.stateIndexes;
        for (std::size_t index = first; index < last; ++index) {
            sides.contributions.push_back(events.functions[index].left);
            sides.contributions.push_back(events.functions[index].right);
        }
        StateValues local(compiled.stateIndexes.size());
        for (std::size_t index = 0; index < local.size(); ++index) local[index] = states[compiled.stateIndexes[index]];
        const auto parameters = resolveParameterValues(sides.contributions, liveParameterValues, activeSchedules, time);
        const auto evaluated = evaluateContributionTasks(sides, local, states, parameters, time);
        for (std::size_t index = first; index < last; ++index) {
            const auto position = 2 * (index - first);
            values[index] = evaluated.at(position).value - evaluated.at(position + 1).value;
        }
        first = last;
    }
    // The relationship arrays' (stage 1b): each member's from its slots, both sides read as a stage reads a term, and refused when not
    // finite as finalizeContribution refuses a term.
    std::vector<double> parameters;
    for (const auto& events_ : events.arrays) {
        const auto& array = plan.relationshipResets->arrays.at(events_.array);
        const auto perMember = events_.functions.size();
        for (std::size_t member = 0; member < events_.members; ++member) {
            resolveArrayMemberParameters(array, member, liveParameterValues, activeSchedules, time, parameters);
            for (std::size_t function = 0; function < perMember; ++function) {
                const auto reset = events_.functionReset[function];
                const auto side = [&](const ContributionTask& task) {
                    const auto value = evaluateArrayResetTask(array, member, reset, task, states, parameters, time);
                    if (!std::isfinite(value)) {
                        throw CodedError("contributionNonFinite", "A contribution task produced a non-finite derivative.",
                            MessageArguments().entity("source", "part", std::to_string(events.functionSourceId(events_.firstFunction + member * perMember + function, plan)), "")
                                .entity("state", "state", std::to_string(events.functionStateId(events_.firstFunction + member * perMember + function, plan)), ""));
                    }
                    return value;
                };
                const auto& made = events_.functions[function];
                const auto left = side(made.left);
                values[events_.firstFunction + member * perMember + function] = left - side(made.right);
            }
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
