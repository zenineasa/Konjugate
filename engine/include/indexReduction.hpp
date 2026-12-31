/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

// Index reduction (docs/proposals/algebraicConstraints.md, Higher index: refuse first, then reduce; stage 7). An equation of the instant
// system that reaches no unknown at an instant -- a balance whose parts read Rate states only (a cut set of inductors, continuity between
// inertial pipes) or a condition on positions alone (a pendulum's rod) -- cannot be solved at index 1. Pantelides' algorithm, specialised
// to the semi-explicit form, differentiates it in time until it does: the total derivative dE/dt = sum over what it reads of dE/dx · x'
// + dE/dt, built from differentiateExpression's partial derivatives and the Rate states' own equations (expression composition, no new
// differentiation). The most-differentiated equation becomes the residual the instant system keeps at zero; every lower one is a derived
// condition, onto which the Rate states are projected after each accepted step, after a jump, and at the start (differentiate and
// project; coordinate projection, weighted by the states' tolerances). An equation reaching an unknown, or any model whose equations
// all do, never reaches this file, so every model that ran before runs exactly as it did.
//
// Expressions here are written in global symbols: symbol k < S reads plan state k, S the time, and S + 1 + j the reduction's
// parameter j.

#include "executionPlan.hpp"
#include "instantSystem.hpp"

#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace konjugate {

// One derived condition: an equation differentiated `level` times (0 for the equation as written) that must stay zero, with its derivative
// by every state and parameter it reads.
struct DerivedCondition {
    CompiledExpression value;
    std::vector<std::pair<std::size_t, CompiledExpression>> byState;      // plan state, derivative
    std::vector<std::pair<std::size_t, CompiledExpression>> byParameter;  // IndexReduction::parameters slot, derivative
    // Per byState entry, its own derivatives by every state and parameter it reads (global symbols, the time left out): the constraint's
    // curvature, which the start projection's exact sensitivity needs (SensitivityTracker::projected with the levels' entry values).
    std::vector<std::vector<std::pair<std::size_t, CompiledExpression>>> secondByState;
    std::size_t level = 0;
    std::size_t equation = 0;  // IndexReduction::equationLabels
};

// Where a reduced equation comes from: a condition (its owner, "node" or "edge", and ids) or a balance ("state", its node's id).
struct DerivedSource {
    std::string ownerKind;
    EntityId ownerId = 0;
    EntityId conditionId = 0;
};

// The symbol a derived chain's `shown` levels write a Rate state's rate as: past every global symbol (a quarter of the index range,
// on a 32-bit build too), plus the state.
inline constexpr std::size_t derivedRateSymbol = std::size_t(1) << (sizeof(std::size_t) * 8 - 2);

// A reduced equation as the person reads it (the card's "How it's solved", docs/proposals/algebraicConstraints.md, stage 7): nothing is
// solved that the person cannot read. `levels` are exactly what the run keeps at zero, the equation as written first and the residual the
// instant system solves last; `shown` the same levels with each Rate state's rate that is more than a single value or symbol written as
// derivedRateSymbol + state (a pendulum's speed's rate, written as such, rather than the Bob's whole rate equation), `rates` those rates as composed
// into `levels`. Substituting `rates` into `shown` gives `levels` operation for operation (keep checks it, and shows `levels` themselves
// where it would not).
struct DerivedChain {
    DerivedSource source;
    std::size_t state = 0;  // the plan state it is kept on: the found state it finds, or the balance's own
    std::vector<CompiledExpression> levels;
    std::vector<CompiledExpression> shown;
    std::vector<std::pair<std::size_t, CompiledExpression>> rates;
};

struct IndexReduction {
    std::size_t stateCount = 0;
    std::vector<CompiledParameter> parameters;
    std::vector<DerivedCondition> derived;
    // Per level, the derived conditions at it and the Rate states it moves: those it reads that no lower level reads (a pendulum's
    // positions at level 0, its speeds at level 1), so a projection sets positions onto the rod and speeds along it, as an impact does.
    // A level reading only states lower levels read also holds, after its own, the lower constraints reaching what it moves (and what
    // those read, until none join), and moves every state they read: projected, it keeps them met.
    std::vector<std::vector<std::size_t>> levelConstraints;
    std::vector<std::vector<std::size_t>> levelMoves;
    // Per reduced equation: what it is in words ("Rod's length condition", "Junction's pressure"), the plan state it is kept on, and how
    // often it was differentiated.
    std::vector<std::string> equationLabels;
    std::vector<std::size_t> equationStates;
    std::vector<std::size_t> equationDifferentiations;
    // The largest index reduced from (differentiations + 1).
    std::size_t index = 0;
    // Per reduced equation, its levels as the person reads them.
    std::vector<DerivedChain> chains;
};

// Throws CodedError constraintNotDifferentiable when a parameter a reduced equation reads changes over time while the run goes on: a run
// intervention or live schedule that ramps it, waves it or follows a series between samples (variant schedule), or an input stream
// (variant input); its rate is not in the differentiated equations. A value set at once (a slider, a step) is a jump the next projection
// follows. Only `activeSchedules` that have begun by `time` are looked at.
void refuseVaryingReducedParameters(const IndexReduction& reduction, const std::vector<ParameterSchedule>& activeSchedules, double time);

// What projections did over a run, for its summary.
struct ProjectionStatistics {
    std::uint64_t projections = 0;
    std::uint64_t iterations = 0;
};

// Builds the reduction while a plan is compiled (executionPlan.cpp, conditionPlan.cpp).
class IndexReducer {
public:
    explicit IndexReducer(const ExecutionPlan& plan);

    // `task` (a residual part or a condition's residual, bound as a contribution of `node`) in global symbols, negated when it says.
    CompiledExpression globalOf(const NodeExecutionPlan& node, const ContributionTask& task);
    // Whether a global expression reads an unknown (an algebraic state) or a value worked out at the stages, or a state a held part sets:
    // such an equation is left to the instant system and its own findings.
    bool readsInstant(const CompiledExpression& expression) const;
    // The same for a part as `node` binds it, without making its global copy: whether a binding its expression uses reads such a state.
    bool partReadsInstant(const NodeExecutionPlan& node, const ContributionTask& task) const;
    // Whether any of a program's `bindings` (as `node` binds them) reads such a state.
    bool programReadsInstant(const NodeExecutionPlan& node, const std::vector<CompiledBinding>& bindings) const;
    // Differentiates `equation` (global symbols) until it reads an unknown, at most three times: its levels, the last the residual to
    // keep, or nothing when no differentiation reaches one (the existing findings then say why). Throws CodedError
    // constraintNotDifferentiable when a Rate state it needs is moved by a program or an FMU, or it reads a scheduled parameter.
    // With `state` (an algebraic balance's own state), an equation needing more differentiations than the limit is refused as
    // constraintIndexTooHigh naming it; otherwise such an equation, like one reaching an instant value directly, gives nothing.
    std::optional<std::vector<CompiledExpression>> differentiate(const CompiledExpression& equation, const std::string& label,
        std::optional<std::size_t> state = std::nullopt);
    // Records a reduced equation's derived levels (all but the last of `levels`), kept on plan state `state`, and its chain as the person
    // reads it, from `source`.
    void keep(const std::vector<CompiledExpression>& levels, const std::string& label, std::size_t state, const DerivedSource& source);
    // A global expression as a residual part of plan node `home`, written into `outputStateId`: its own states read locally, others from
    // the whole vector, as a relationship's term reads its other end.
    ContributionTask homeTask(const CompiledExpression& expression, const ExecutionPlan& plan, std::size_t home, EntityId outputStateId,
                              EntityId sourceId) const;
    // The global states an expression reads.
    std::vector<std::size_t> statesRead(const CompiledExpression& expression) const;
    // The reduction, or null when nothing was reduced.
    std::shared_ptr<const IndexReduction> finish();

private:
    struct Rate {
        bool computed = false;
        std::optional<CompiledExpression> expression;  // nullopt: zero
        std::string refusal;                          // non-empty: not differentiable ("program", "fmu")
        std::string owner;                            // the node that moves it, in words
    };
    const ExecutionPlan& plan_;
    std::size_t stateCount_ = 0;
    std::vector<std::size_t> nodeOfState_;
    std::vector<unsigned char> algebraic_, stageValue_, held_, update_;
    std::vector<Rate> rates_;
    std::vector<CompiledParameter> parameters_;
    std::unordered_map<EntityId, std::size_t> parameterSlot_;
    std::shared_ptr<IndexReduction> reduction_;

    std::size_t slotOf(const CompiledParameter& parameter);
    const Rate& rateOf(std::size_t state);
    DerivedChain chainOf(const std::vector<CompiledExpression>& levels, std::size_t state, const DerivedSource& source);
};

// Reduces the plan's balances that reach no unknown (their parts replaced by the reduced residual, kept on the same state); called before
// the conditions are planned, which reduce theirs through the same reducer.
void reduceBalances(ExecutionPlan& plan, IndexReducer& reducer, const std::unordered_set<EntityId>& found);

// Evaluates a global expression at `states`, `time` and the reduction's parameters resolved as tasks resolve theirs.
double evaluateGlobal(const IndexReduction& reduction, const CompiledExpression& expression, const StateValues& states,
                      const std::vector<double>& parameters, double time);
// The reduction's parameters' values at `time`.
std::vector<double> reductionParameterValues(const IndexReduction& reduction, const EntityValues& liveParameterValues,
                                             const std::vector<ParameterSchedule>& activeSchedules, double time);

// One level's projection as it was applied last: what the sensitivities need to follow it (SensitivityTracker::afterProjection).
struct ProjectionLevel {
    std::size_t level = 0;
    std::vector<std::size_t> moves;          // plan states moved
    std::vector<double> weights;             // their weights squared
    std::vector<std::size_t> constraints;    // IndexReduction::derived
    std::vector<double> entry;               // at the start, the moved states' values before the level moved them (empty otherwise)
};

// Projects `states` onto every derived condition, level by level, moving each level's states the least distance weighted by the instant
// system's scale rule (InstantSettings): a level is left as it is when its correction is within the solve's threshold. `allowed` (by plan
// state), when given, limits what may move (the start's states marked starts near): the start's projection is then the nearest point on the
// constraints to where the level started (each correction taken from that point, not from the last iterate), so its sensitivity is that of
// the minimum it converges to. `fixed` (by plan state), when given, keeps those states where they are (a twin's measured states). Returns
// whether anything moved; `applied`, when given, receives each level that moved. Throws CodedError constraintProjectionFailed when a level
// cannot be met.
bool projectOntoDerivedConditions(const ExecutionPlan& plan, StateValues& states, const EntityValues& liveParameterValues,
                                  const std::vector<ParameterSchedule>& activeSchedules, double time, const InstantSettings& settings,
                                  ProjectionStatistics* statistics, const std::vector<unsigned char>* allowed = nullptr,
                                  std::vector<ProjectionLevel>* applied = nullptr, const std::vector<unsigned char>* fixed = nullptr);

// Each level's projection at `states` as projectOntoDerivedConditions would set it up (moving only what `allowed` allows, weighed as at the
// start when `allowed` is given), whether or not it would move anything: the start's projection for the sensitivities, which follow how
// the start would move with a parameter even where it meets the constraints already.
std::vector<ProjectionLevel> projectionLevels(const ExecutionPlan& plan, const StateValues& states, const InstantSettings& settings,
                                              const std::vector<unsigned char>* allowed);

// The largest weighted violation of the derived conditions at `states` (each level's minimum-norm correction over every state it moves,
// over the scale), and the states that correction would move: how far a start is from meeting them.
double derivedConditionViolation(const ExecutionPlan& plan, const StateValues& states, const EntityValues& liveParameterValues,
                                 const std::vector<ParameterSchedule>& activeSchedules, double time, const InstantSettings& settings);

// A derived chain's expression as MathJSON text, for the app to typeset: a state as "s<state id>", the time "t", a parameter "p<parameter id>",
// a Rate state's rate (derivedRateSymbol) "r<state id>", a number as the shortest text that reads back as it.
std::string derivedMathJson(const ExecutionPlan& plan, const IndexReduction& reduction, const CompiledExpression& expression);

// A state's scale and the threshold under which a correction is not applied are the instant system's own (integrators::instantScale and
// instantThreshold, konjugate/integrators/instantSolve.hpp).

}
