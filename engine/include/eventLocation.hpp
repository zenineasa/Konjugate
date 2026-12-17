/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

// Event location's model side (docs/proposals/integrators.md, Event location): the switching conditions found in a model's equations,
// the whole-model stage terms rewritten to read them latched, the switching functions evaluated, and the method's state with the
// latches for checkpoints. The location itself is konjugate/integrators/events.hpp.

#include "executionPlan.hpp"
#include "wholeModelIntegration.hpp"
#include <cstddef>
#include <cstdint>
#include <optional>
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
// them for its template, read for every member from its slots. One-ended conditions and crossings (recommendation 20) keep one
// switching function instance per distinct node evaluation rather than one per member, with fan-out tables to the members sharing it.
struct ArrayEvents {
    std::size_t array = 0;
    std::size_t members = 0;
    std::size_t firstFunction = 0;
    std::size_t firstReset = 0;
    std::size_t firstRelationshipReset = 0;
    std::vector<SwitchingFunction> functions;
    std::vector<std::size_t> functionReset;
    // latchSlots and crossingFunction among the member's own template functions.
    std::vector<ResetCondition> resets;
    struct Instance {
        std::size_t templateFunction = 0;
        std::size_t sampleMember = 0;
    };
    std::vector<Instance> instances;
    // For each (member * functions.size() + tf): local index into `instances` (global function index is `firstFunction + local`).
    std::vector<std::uint32_t> memberFunction;
    // Fan-out CSR from local instance index to `(member * resets.size() + reset)` in plan order.
    std::vector<std::uint32_t> crossingTargetStart;
    std::vector<std::uint32_t> crossingTargets;
    std::vector<std::uint32_t> guardTargetStart;
    std::vector<std::uint32_t> guardTargets;
    bool hasNonCrossings = false;
    // The members' functions each instance stands for, as `member * functions.size() + function`, ascending: the expanded model's
    // functions, for the result's header, which lists every one that changed and counts them all.
    std::vector<std::uint32_t> instanceFlatStart;
    std::vector<std::uint32_t> instanceFlat;
};

struct EventPlan {
    std::vector<SwitchingFunction> functions;
    // The functions node by node, as evaluateSwitchingFunctions evaluates them: each run of one node's functions [first, last), their
    // two sides as one node's tasks (left then right, function by function) and, when they allow one, that node's stage kernel. Made
    // once, by compileEventPlan, so a call evaluates them without building them again (it had copied every side's task at every call).
    struct NodeSides {
        std::size_t node = 0;
        std::size_t first = 0;
        std::size_t last = 0;
        NodeExecutionPlan sides;
        std::optional<NodeStageKernel> kernel;
    };
    std::vector<NodeSides> nodeSides;
    // Every reset of every node that takes part in stages, in plan order, node by node; then every relationship's, in plan order.
    std::vector<ResetCondition> resets;
    std::vector<ArrayEvents> arrays;
    // The plan's state ids by their place in its state vector, for an array member's function's state.
    std::vector<EntityId> stateIdAt;
    // Whether a function stands for several of the expanded model's (a relationship array's one-ended condition, recommendation 20). The
    // flat view numbers the functions as the expanded model would, the plain ones first, then each array's member by member: for the
    // result's header, which counts them and names each one that changed, so a run reports what the expanded model's does.
    bool shared = false;
    struct PlainFlat {
        std::uint32_t function = 0;
        EntityId sourceId = 0;
        EntityId stateId = 0;
    };
    // The plain functions as the expanded model numbers them, each with the function it is read from (empty when they are one to one);
    // and for each plain function, the flat ones it stands for.
    std::vector<PlainFlat> plainFlat;
    std::vector<std::uint32_t> plainFlatStart;
    std::vector<std::uint32_t> plainFlatOf;
    std::size_t flatFunctionCount() const noexcept;
    // The flat functions `function` stands for, ascending, appended to `out`.
    void appendFlatFunctions(std::size_t function, std::vector<std::size_t>& out) const;
    EntityId flatFunctionSourceId(std::size_t flat, const ExecutionPlan& plan) const;
    EntityId flatFunctionStateId(std::size_t flat, const ExecutionPlan& plan) const;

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
bool arrayResetHolds(const ArrayEvents& array, std::size_t member, std::size_t reset, const std::vector<double>& latches);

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
