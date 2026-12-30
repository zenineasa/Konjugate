/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

// The instant system (docs/proposals/algebraicConstraints.md, One instant system): every value worked out at an instant from the Rate
// states -- the outputs of nodes with events (FMUs in Model Exchange) that are not states of their own, and the algebraic states (kind
// "algebraic", stage 2), each found so that the sum of the parts reaching it is zero -- as one structure: their
// incidence (which reads which at the same instant), a matching of equations to unknowns, and blocks in dependency order (Tarjan's
// strongly connected components). A block of one explicit output is evaluated exactly as applyStageValues evaluates it, so a model
// without a ring keeps today's plan and bits: it has no instant system at all (ExecutionPlan::instantSystem stays null). A ring is a
// Newton block: torn at the fewest outputs, those iterated on by Newton's method, the others evaluated in order inside each residual. A
// block holding an algebraic state is a Newton block too, every unknown in it iterated on (implicit blocks are not torn).
//
// Each solve starts from the block's values at the last accepted point and uses the block's Jacobian factorised there, both kept only
// at accepted points (acceptInstantSystem), so every solve is a pure function of its time, its states and the last accepted point:
// evaluations made beside the run's (sensitivities, the Jacobian, event location's bisection, the stability pass) change no other.

#include "executionPlan.hpp"
#include "konjugate/integrators/linearSolve.hpp"

#include <cstdint>
#include <memory>
#include <string>
#include <vector>

namespace konjugate {

// One unknown and its equation: a node with events' output worked out at the stages, y - h(inputs) (explicit); or an algebraic state and
// its residual, the sum of the parts reaching it (implicit: ExecutionPlan::residualTasks of `node`). An implicit equation is written
// on its state for bookkeeping, not causality: the matching decides which unknown it determines.
struct InstantEntry {
    std::size_t node = 0;    // plan.nodes
    std::size_t output = 0;  // its task's outputs (explicit only)
    std::size_t state = 0;   // the plan's state it is written into
    bool implicit = false;
};

// An algebraic state's part (an equation) differentiated by one of its bindings, compiled once (differentiateExpression): its row in its
// block, the residual node and part it belongs to, and the plan's state the binding reads (none for the time).
struct ImplicitDerivative {
    std::size_t residualNode = 0;  // InstantSystem::residualNodes
    std::size_t task = 0;          // that node's contributions
    std::size_t row = 0;
    std::size_t state = static_cast<std::size_t>(-1);
    bool negate = false;
    CompiledExpression expression;
    ExpressionProgram program;
};

// One derivative of a block's row (its residual, or an explicit output's y - h) by a plan state (`state`, none for the time), or, in a
// matrix of the block's own unknowns, by its column.
struct RowDerivative {
    std::size_t row = 0;
    std::size_t state = 0;
    double value = 0;
};

// A strongly connected component of the instant system, in dependency order.
struct InstantBlock {
    // Its entries (InstantSystem::entries), in state order.
    std::vector<std::size_t> entries;
    // A ring (two or more entries, or one reading itself): solved by Newton.
    bool newton = false;
    // A Newton block's tear entries (state order), iterated on, and the others in the order each residual evaluates them.
    std::vector<std::size_t> tears;
    std::vector<std::size_t> inner;
    // Its nodes (plan.nodes), each once, in the order the residual first evaluates them.
    std::vector<std::size_t> nodes;
    // With an algebraic state (`implicit`): the equations (entries) giving the residual's rows, rows[i] the one matched to tears[i], so the
    // matrix's diagonal is structurally non-zero; and the nodes (plan.nodes) whose residual parts the rows read, each once. Without one,
    // rows equals tears.
    bool implicit = false;
    std::vector<std::size_t> rows;
    std::vector<std::size_t> residualNodes;
    // Its rows' parts that are equations, each differentiated by every binding it uses; its parts that are programs (residual node, part),
    // differenced; whether the rows' time derivatives are exact (no program, no scheduled parameter, no node with events).
    std::vector<ImplicitDerivative> derivatives;
    std::vector<std::pair<std::size_t, std::size_t>> programParts;
    // The nodes (plan.nodes) whose version 2 program gives parts of its rows (NodeProviderOutputBinding::residual): each evaluated once per
    // residual, its derivatives by what it binds (nodeDerivativesAt) in the block's matrix.
    std::vector<std::size_t> programNodes;
    // Its equation parts' derivatives taken from InstantSystem::latchedResidualNodes (their conditions reading latches), read with them.
    std::vector<ImplicitDerivative> latchedDerivatives;
    // Per residual node (parallel to residualNodes): the node's parts onto this block's rows alone, as a node of their own, when the node
    // also holds parts of other blocks' rows (null when every part is this block's); from residualNodes and from latchedResidualNodes. A
    // block's residual evaluates its own parts only, so a later block's part is never read at an earlier block's iterate
    // (blockOwnParts).
    std::vector<std::shared_ptr<const NodeExecutionPlan>> ownParts;
    std::vector<std::shared_ptr<const NodeExecutionPlan>> latchedOwnParts;
    bool exactTime = true;
};

// How a solve stops (algebraicConstraints.md, Newton blocks): under Adaptive and Stiff the correction's weighted root-mean-square norm
// below 0.01, each unknown scaled by its absolute tolerance plus the relative tolerance times its size; under Euler and Runge–Kutta 4
// below 1 with relative 1e-10 and each state's own absolute tolerance (else 1e-10 max(1, |y|)); a run configuration's
// `constraints.tolerance` (relative and absolute alike, below 1) for every method instead.
struct InstantSettings {
    bool errorControlled = false;
    double relative = 0;
    std::vector<double> absolute;            // by plan state; empty for none
    std::vector<unsigned char> ownAbsolute;  // by plan state; empty for none
    double tolerance = 0;                    // > 0: constraints.tolerance
    std::size_t iterationLimit = 50;
    std::size_t jumpIterationLimit = 200;
};

// What the solves did, for the run's summary.
struct InstantStatistics {
    std::uint64_t solves = 0;
    std::uint64_t iterations = 0;
    std::uint64_t refreshed = 0;
};

// A Newton block's kept point: its tear values and its Jacobian, factorised, at the last accepted point.
struct InstantKept {
    bool ready = false;
    std::vector<double> guess;
    // r = y - h(y) at `guess` when it was kept: a solve whose first residual is this, to the bit, is at the point kept (nothing h reads has
    // changed), and returns `guess` as it is, so solving again at an accepted point changes nothing (an FMU sees its inputs unchanged).
    std::vector<double> residual;
    integrators::DenseLu dense;
    std::shared_ptr<integrators::SparseLu> sparse;
    // An implicit block's row weights where it was factorised, sum_j |M_ij| s_j with s_j the scale of unknown j: a residual row measured
    // against them is in the unknowns' units (a junction's balance in amperes against its voltage's tolerance). The line search's measure
    // of a residual only: an iterate is accepted on its next correction, worked out through the factorisation (iterateImplicit).
    std::vector<double> rowWeights;
    // A block above stiffDenseLimit unknowns: its matrix's pattern analysed once (ordering and fill), each factorisation a copy of it.
    std::shared_ptr<const integrators::SparseLu> analysed;
    integrators::SparsityRows analysedRows;
};

struct InstantSystem {
    std::vector<InstantEntry> entries;
    // Per entry, the entries it reads at the same instant (the incidence), sorted.
    std::vector<std::vector<std::size_t>> reads;
    // Per equation (entry), the unknown (entry) it is matched to: an explicit output to itself.
    std::vector<std::size_t> matching;
    std::vector<InstantBlock> blocks;
    std::size_t newtonBlocks = 0;
    // The nodes in the order the blocks evaluate them (ExecutionPlan::stageValueNodes).
    std::vector<std::size_t> nodeOrder;
    // Per plan state: its entry, or none.
    std::vector<std::size_t> entryOfState;
    // Per block: what its solves start from (Newton blocks only).
    std::vector<InstantKept> kept;
    // Per plan node: its residual parts as a node of their own (residualNodes, contributions = ExecutionPlan::residualTasks), or none.
    std::shared_ptr<const std::vector<NodeExecutionPlan>> residualNodes;
    std::vector<std::size_t> residualNodeOf;
    // Per residual node: the plan node it is, and its program's outputs that are parts of residuals (by output index).
    std::vector<std::size_t> residualPlanNode;
    std::vector<std::vector<std::size_t>> residualOutputs;
    // The residual nodes with their parts' conditions reading latches, as the stage terms' do under event location (compileEventPlan); null
    // when no part has a condition or events are not located. Read only by a solve given the latches (applyInstantSystem).
    std::shared_ptr<const std::vector<NodeExecutionPlan>> latchedResidualNodes;
    // Euler, node by node (algebraicConstraints.md, Per method): per plan node, the blocks whose unknowns and every reader lie in that node
    // alone, solved again at the end of each of its substeps (solveNodeBlocks); and what those solves did, per node, so that nodes run on
    // several workers count apart.
    std::vector<std::vector<std::size_t>> nodeLocalBlocks;
    std::vector<InstantStatistics> nodeStatistics;
    // Whether it holds an algebraic state (stage 2); the largest block's unknowns.
    bool implicit = false;
    std::size_t largestBlock = 0;
    InstantSettings settings;
    InstantStatistics statistics;
};

// The instant system of a plan's stage values when they form a ring, or of a plan with algebraic states (ExecutionPlan::constraintStates);
// null otherwise. A plan with algebraic states that cannot all be found is refused here, by name (ConstraintStructureError).
std::shared_ptr<InstantSystem> compileInstantSystem(const ExecutionPlan& plan);

// What the structure of a plan's algebraic states says (docs/proposals/algebraicConstraints.md, Structural analysis): found at compile from
// the bindings alone. `code` one of algebraicStateEmpty, constraintUndetermined, constraintRedundant, constraintIndexTooHigh,
// constraintThroughHeldPart; `states` the plan's states it names (state order); `index` the index found for constraintIndexTooHigh; and for
// constraintThroughHeldPart the node whose held program is the only route.
struct ConstraintFinding {
    std::string code;
    std::vector<std::size_t> states;
    std::size_t index = 0;
    std::size_t heldNode = static_cast<std::size_t>(-1);
};
std::vector<ConstraintFinding> analyseConstraintStructure(const ExecutionPlan& plan);

// The plan's state's name in words ("Junction's voltage"), and a list of them as messages say it ("'A', 'B' and 2 others").
std::string constraintStateLabel(const ExecutionPlan& plan, std::size_t state);
std::string stateListText(const ExecutionPlan& plan, const std::vector<std::size_t>& states);
// The same as a message's values: `states` (the first three, each a state) and `statesCount`.
MessageArguments stateListArguments(const ExecutionPlan& plan, const std::vector<std::size_t>& states);
// A finding as a refusal, in words, with its values.
struct ConstraintStructureError : CodedError {
    using CodedError::CodedError;
};
ConstraintStructureError constraintStructureError(const ExecutionPlan& plan, const ConstraintFinding& finding);

// The blocks of algebraic states with more than `above` unknowns (constraintBlockLarge, information): each its sentence ("Junction 1's v,
// Junction 2's v, Junction 3's v and 398 others are solved together as one system of 401 equations at every stage; this is the run's
// largest cost.") and its values (states, statesCount, count).
std::vector<std::pair<std::string, MessageArguments>> largeConstraintBlocks(const ExecutionPlan& plan, std::size_t above);

// The same structure with nothing kept and no statistics: each run solves with its own (a plan may be shared between runs).
std::shared_ptr<InstantSystem> freshInstantSystem(const InstantSystem& system);

// A maximum matching of equations to unknowns, `candidates[equation]` the unknowns it may be matched to in the order they are tried
// (augmenting paths, equations in order, so it is the same every time): per equation its unknown, or none.
std::vector<std::size_t> maximumMatching(const std::vector<std::vector<std::size_t>>& candidates, std::size_t unknowns);

// The strongly connected components of a graph (`edges[v]` the vertices v depends on), in dependency order: each after every component
// it depends on (Tarjan's algorithm, vertices and edges taken in order).
std::vector<std::vector<std::size_t>> stronglyConnectedComponents(const std::vector<std::vector<std::size_t>>& edges);

enum class InstantSolve {
    stage,  // within a step: 50 iterations, no line search
    jump,   // after a jump: 200 iterations, with a backtracking line search
    start   // at a run's start: as after a jump, a failure said as the start's (constraintStartFailed)
};

// Works out every stage value at `time` from `states` (applyStageValues for a plan without an instant system), solving each Newton
// block from its kept point, writing each value into `states`. A solve that does not converge throws ProgramOutOfDomain
// "modelExchangeLoopDidNotConverge" (an adaptive or stiff method rejects the step; others stop the run); a block whose matrix cannot
// be factorised throws CodedError "modelExchangeLoopSingular". A block with an algebraic state says constraintDidNotConverge (at a start
// constraintStartFailed, a CodedError) and constraintSingular instead. `providerEvaluator` may be null for a plan whose blocks hold no
// node with events.
// `latches`: the switching conditions' latches under event location, which a residual part with a condition then reads
// (InstantSystem::latchedResidualNodes); null to evaluate its conditions as they stand.
void applyInstantSystem(const ExecutionPlan& plan, StateValues& states, const EntityValues& liveParameterValues,
                        const std::vector<ParameterSchedule>& activeSchedules, double time, ProviderEvaluator* providerEvaluator,
                        InstantSolve kind = InstantSolve::stage, const std::vector<double>* latches = nullptr);

// An accepted point: the stage values worked out as applyInstantSystem does (unless `solve` is false: a point restored from a
// checkpoint, whose values are the uninterrupted run's), then each Newton block's values and Jacobian kept there.
void acceptInstantSystem(const ExecutionPlan& plan, StateValues& states, const EntityValues& liveParameterValues,
                         const std::vector<ParameterSchedule>& activeSchedules, double time, ProviderEvaluator* providerEvaluator,
                         InstantSolve kind, bool solve = true, const std::vector<double>* latches = nullptr);

// The mass-matrix form under Rodas4, Rodas5P and BDF (docs/proposals/algebraicConstraints.md, State-space form or mass matrix; stage 8):
// whether a plan's instant system can be taken so -- it holds algebraic states and every Newton block is one of algebraic states alone (a
// ring through an FMU's outputs keeps the state-space form) -- and, for an evaluation in that form, every explicit value (an FMU's output
// worked out at the stages) evaluated at `time` from `states` as applyInstantSystem evaluates it, every algebraic state read as `states`
// holds it, no solve, and each implicit block's residual rows written into `residuals` (indexed by plan state) at the state each row is
// matched to, so the stage matrix's diagonal is structurally non-zero. A part giving no number throws ProgramOutOfDomain (the step is
// rejected).
bool massMatrixEligible(const InstantSystem& system);
void evaluateInstantResiduals(const ExecutionPlan& plan, StateValues& states, const EntityValues& liveParameterValues,
                              const std::vector<ParameterSchedule>& activeSchedules, double time, ProviderEvaluator* providerEvaluator,
                              const std::vector<double>* latches, std::vector<double>& residuals);

// Euler, node by node: the blocks lying within node `planNode` (InstantSystem::nodeLocalBlocks) solved at the end of one of its substeps,
// from its states `localStates` and the others' at the global step's start (`snapshot`), the unknowns written into `localStates`. Nothing
// for a node without such a block. Safe to call for different nodes at once.
void solveNodeBlocks(const ExecutionPlan& plan, std::size_t planNode, StateValues& localStates, const StateValues& snapshot,
                     const EntityValues& liveParameterValues, const std::vector<ParameterSchedule>& activeSchedules, double time,
                     ProviderEvaluator* providerEvaluator);

// The plan's states with every instant value worked out at `time` as a run's start solves them, on a copy of the instant system of its own
// (the plan's kept points untouched): for a pass before the run, such as the validator's stability check.
StateValues instantValuesAtStart(const ExecutionPlan& plan, StateValues states, const EntityValues& liveParameterValues, double time,
                                ProviderEvaluator* providerEvaluator);

// Whether M = I - H (square, row-major) is singular to working precision, whatever the scaling of the unknowns: a row cancelled to
// rounding against I and H, or a pivot at or below 1e-9 once rows and columns are equilibrated (Ruiz).
bool instantMatrixSingular(const std::vector<double>& matrix, std::size_t n);

// Every derivative of an implicit block's rows at (time, states): an equation part's exactly, a program part's by central differences of
// its value alone, an explicit output's row (y - h) from its node's derivatives (nodeDerivativesAt); the time's (state none) for equation
// parts only. Appended to `out`, duplicates to be summed.
void constraintRowDerivatives(const ExecutionPlan& plan, const InstantSystem& system, const InstantBlock& block, const StateValues& states,
                              double time, const EntityValues& liveParameterValues, const std::vector<ParameterSchedule>& activeSchedules,
                              ProviderEvaluator* providers, std::vector<RowDerivative>& out, const std::vector<double>* latches = nullptr);

// A block's equation parts taken from `nodes` (InstantSystem::residualNodes, or their latched copy), each differentiated by every binding it
// uses, into `out`; with `note`, its program parts noted and whether its rows' time derivatives are exact (as compiled).
void differentiateBlockParts(const InstantSystem& system, InstantBlock& block, const std::vector<NodeExecutionPlan>& nodes,
                             std::vector<ImplicitDerivative>& out, bool note);

// For each of an implicit block's residual nodes taken from `nodes` (InstantSystem::residualNodes, or their latched copy): its parts onto the
// block's rows as a node of their own when it holds parts of other rows too, else null (InstantBlock::ownParts).
std::vector<std::shared_ptr<const NodeExecutionPlan>> blockOwnParts(const InstantSystem& system, const InstantBlock& block, const std::vector<NodeExecutionPlan>& nodes);
// Solves M X = R for an implicit block's matrix M (`entries`: row, column, value, duplicates summed; n x n) and `columns` right-hand sides
// (`rhs`, n x columns, row-major), in place: DenseLu up to stiffDenseLimit unknowns, SparseLu above. False when M is singular.
bool solveConstraintSystem(std::size_t n, const std::vector<RowDerivative>& entries, std::vector<double>& rhs, std::size_t columns);

// For the Jacobians (jacobianAssembly.cpp, stabilityAnalysis.cpp): a Newton block's outputs' derivatives by what lies outside it,
// dy/dx = (I - h_y)^-1 h_x. `direct` holds, per entry of the block (block.entries order, `size` of them), its derivatives by `columns`
// columns through what it reads outside the block (row-major, entries x columns); `within` (size x size, row-major) the derivative of
// the block's i-th entry by its k-th through its own node. On return `direct` holds (I - within)^-1 direct. False when I - within cannot
// be factorised.
bool solveBlockDerivatives(std::size_t size, const std::vector<double>& within, std::vector<double>& direct, std::size_t columns);

// The names of a block's nodes in quotation marks, each once, in state order; and joined in words ("'Plant' and 'Controller'"), past three
// the first three and how many others, as the app's catalog says a list.
std::vector<std::string> instantBlockNameList(const ExecutionPlan& plan, const InstantBlock& block);
std::string instantBlockNames(const ExecutionPlan& plan, const InstantBlock& block);

}
