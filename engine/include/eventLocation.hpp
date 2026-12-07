/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

// Event location's model side (docs/proposals/integrators.md, Event location): the switching conditions found in a model's equations,
// the whole-model stage terms rewritten to read them latched, the switching functions evaluated, and the method's state with the
// latches for checkpoints. The location itself is konjugate/integrators/events.hpp.

#include "executionPlan.hpp"
#include "wholeModelIntegration.hpp"
#include <cstddef>
#include <string>
#include <vector>

namespace konjugate {

// One switching condition: a comparison inside a Which condition of a Rate term written as an equation, g = left - right.
struct SwitchingFunction {
    std::size_t node = 0;
    EntityId sourceId = 0;
    EntityId stateId = 0;
    // events.hpp's switchingLess .. switchingGreaterEqual.
    unsigned char comparison = 0;
    // The comparison's two sides as tasks of their own, with the term's bindings and parameters.
    ContributionTask left;
    ContributionTask right;
    // A comparison of a reset's condition (docs/proposals/resetAtEvent.md): sourceId is then the reset's id and stateId the state it sets.
    bool reset = false;
};

// A reset's condition under event location: its comparisons read their functions' latches, so whether it holds follows the latches.
struct ResetCondition {
    // The plan's index of the node, the reset's place among the node's resets, and the plan's index of the state it sets. A relationship's
    // reset (docs/proposals/resetAtEvent.md, stage 3): `relationship`, `reset` its place among the plan's relationship resets, and `node` the
    // end whose state it sets.
    bool relationship = false;
    std::size_t node = 0;
    // A crossing (docs/proposals/resetAtEvent.md, Addendum: crossing operators): its direction (+1, -1, 2; 0 for none) and the switching
    // function of its event function, g ≥ 0, whose located flips along the flow are its crossings.
    int crossing = 0;
    std::size_t crossingFunction = 0;
    std::size_t reset = 0;
    std::size_t stateIndex = 0;
    CompiledExpression latched;
    std::size_t bindingCount = 0;
    std::vector<std::size_t> latchSlots;
};

// A relationship array's switching functions and reset conditions (docs/relationshipArrays.md, stage 1b): one member's, as Latcher makes
// them for its template, read for every member from its slots. Its members' functions follow every other function, member by member, and
// its members' resets every other reset, as they would for the relationships the array stands for.
struct ArrayEvents {
    std::size_t array = 0;
    std::size_t members = 0;
    std::size_t firstFunction = 0;
    std::size_t firstReset = 0;
    std::size_t firstRelationshipReset = 0;
    std::vector<SwitchingFunction> functions;
    std::vector<std::size_t> functionReset;
    // latchSlots and crossingFunction among the member's own functions.
    std::vector<ResetCondition> resets;
};

struct EventPlan {
    std::vector<SwitchingFunction> functions;
    // Every reset of every node that takes part in stages, in plan order, node by node; then every relationship's, in plan order.
    std::vector<ResetCondition> resets;
    std::vector<ArrayEvents> arrays;
    // The plan's state ids by their place in its state vector, for an array member's function's state.
    std::vector<EntityId> stateIdAt;

    std::size_t functionCount() const noexcept;
    std::size_t resetCount() const noexcept;
    // A function's comparison, whether it is a reset's, and its source and state ids.
    unsigned char functionComparison(std::size_t index) const;
    bool functionIsReset(std::size_t index) const;
    EntityId functionSourceId(std::size_t index, const ExecutionPlan& plan) const;
    EntityId functionStateId(std::size_t index, const ExecutionPlan& plan) const;
    // A reset's fields, an array member's made from its template and slots.
    bool resetIsRelationship(std::size_t index) const;
    std::size_t resetNode(std::size_t index, const ExecutionPlan& plan) const;
    std::size_t resetPlace(std::size_t index) const;
    std::size_t resetStateIndex(std::size_t index, const ExecutionPlan& plan) const;
    int resetCrossing(std::size_t index) const;
    std::size_t resetCrossingFunction(std::size_t index) const;
    // Whether a reset's condition holds, read from the switching conditions' latches.
    bool resetHolds(std::size_t index, const std::vector<double>& latches) const;
};

// Whether a reset's condition holds, read from the switching conditions' latches.
bool resetConditionHolds(const ResetCondition& condition, const std::vector<double>& latches);

// Every switching function of the plan, in order, an array member's written out as a function of its own (its template's with the member's
// states and parameters in its bindings and its node, source and state): for what reads functions one by one, as sensitivities do.
std::vector<SwitchingFunction> everySwitchingFunction(const ExecutionPlan& plan, const EventPlan& events);

// The switching conditions of every node that takes part in stages, its stage terms (whole.nodes[].stageNode.contributions) rewritten so
// each comparison of a condition reads its latch, and then the comparisons of every reset's condition, each a function of its own. A model
// without conditions comes back with no functions and its plan untouched.
EventPlan compileEventPlan(const ExecutionPlan& plan, WholeModelPlan& whole);

// The Rate terms written as equations whose conditions a node-by-node run does not locate, as (sourceId, stateId), each once, in plan
// order, for the run's summary.
std::vector<std::pair<EntityId, EntityId>> unlocatedConditions(const ExecutionPlan& plan);

// Every switching function's value at (time, states), from the same live parameters and schedules the stages read.
void evaluateSwitchingFunctions(const ExecutionPlan& plan, const EventPlan& events, const StateValues& states,
                                const EntityValues& liveParameterValues, const std::vector<ParameterSchedule>& activeSchedules, double time,
                                std::vector<double>& values);

// The method's hidden state with event location: version 2 of the solver_state record, the controller of Adaptive or Stiff (a proposed step of 0
// when there is none, and Stiff's last accepted step) and every condition's latch and armed flag.
std::string encodeEventSolverState(double proposedStep, double previousError, double previousStep, const std::vector<double>& latches,
                                   const std::vector<unsigned char>& armed);
// Read back; false, and nothing changed, unless it is a version 2 record for exactly this many conditions.
bool decodeEventSolverState(const std::string& record, double& proposedStep, double& previousError, double& previousStep, std::vector<double>& latches,
                            std::vector<unsigned char>& armed);

}
