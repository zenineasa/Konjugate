/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

// Exact Jacobians for the stiff methods (docs/proposals/integrators.md, Jacobians for Rodas4 and BDF): every equation differentiated
// symbolically, once, with respect to each symbol it binds, and the derivatives assembled into the Jacobian's columns at each step. A
// column is worked out exactly when every term reading its state can give its derivatives (an equation, or a program that supplies its
// own); the others stay coloured finite differences (stiffSystem.hpp).

#include "executionPlan.hpp"
#include "wholeModelIntegration.hpp"
#include "konjugate/integrators/stiffSystem.hpp"

#include <functional>
#include <limits>
#include <optional>
#include <vector>

namespace konjugate {

// The derivative of `expression` with respect to its symbol `symbolIndex`, as an expression of the same symbols; none when it is zero
// everywhere. The rules (and the few simplifications: a term whose derivative is zero dropped, a factor of 1 not written) are mirrored
// exactly by code export's differentiation of MathJSON (src/expressionDerivative.mjs), so the engine and an exported program evaluate
// the same derivative, operation for operation. A Which is differentiated through its branches, its conditions kept: the derivative of
// the branch that holds. Abs, Min and Max likewise through the side that holds; a comparison has none.
std::optional<CompiledExpression> differentiateExpression(const CompiledExpression& expression, std::size_t symbolIndex);

// One equation's derivative with respect to one of its bindings, added into one entry of the Jacobian (or, for the time, into df/dt);
// or a program's, when the program supplies its own Jacobian (`supplied`: its jacobian() at the stage point, taken through its ports,
// for binding `binding`; docs/proposals/programSdkV2.md, Jacobians for Rodas4).
struct JacobianTerm {
    std::size_t node = 0;
    std::size_t task = 0;
    CompiledExpression expression;
    ExpressionProgram program;
    // The entry it is added into, or for a time term the row (position) of df/dt.
    std::size_t target = 0;
    bool negate = false;
    // A derivative that reads no symbol (an equation's term linear in the binding with a number for its factor): its value, worked out
    // once from its program when the plan is built, as every evaluation would give it.
    bool constant = false;
    double constantValue = 0;
    bool supplied = false;
    std::size_t binding = 0;
    // A node with events' derivative (stage 4: an FMU's directional derivatives, ProviderEvaluator::nodeJacobian): of its program's output
    // `output` (a rate) by binding `binding`.
    bool nodeSupplied = false;
    std::size_t output = 0;
    // A binding reading a node with events' output worked out at the stages (JacobianPlan::chains): the derivative is carried through
    // that output's derivatives by the integrated states, into `targets`, one entry per column of the chain (none for a column not exact).
    std::size_t chain = static_cast<std::size_t>(-1);
    std::vector<std::size_t> targets;
    // Its row (the position of the state it adds to), for df/dt through an algebraic state's chain (f_z dz/dt).
    std::size_t row = 0;
};

// A node with events' output worked out at the stages, as the Jacobian follows it (stage 4, docs/proposals/modelExchange.md): the columns
// (integrated positions) it depends on through its declared dependencies, at once or through other such outputs it reads, and whether its
// derivatives by them are known exactly (its node gives its derivatives, and so does every such output it reads).
struct StageValueChain {
    std::size_t state = 0;
    std::size_t node = 0;
    std::size_t output = 0;
    std::vector<std::size_t> columns;
    bool exact = false;
};

// One step of a chain's derivatives: its node's derivative of the output by binding `binding`, times what the binding reads (an
// integrated state, one column; or another chain, each of its columns), added into the chain's columns at `into`.
struct StageValueLink {
    std::size_t chain = 0;
    std::size_t binding = 0;
    std::size_t sourceChain = static_cast<std::size_t>(-1);
    std::vector<std::size_t> into;
};

// A ring of such outputs (an instant system's Newton block, docs/proposals/algebraicConstraints.md): its chains (`size` from `firstChain`,
// sharing their columns) take their links from outside it first, then are solved together, dy/dx = (I - h_y)^-1 h_x, before link
// `afterLink`; `within` lists its derivatives by its own members, each the chain's node's derivative by binding `binding` reading member
// `column`, added into (row, column) of h_y.
struct StageValueBlockSolve {
    struct Within {
        std::size_t row = 0;
        std::size_t column = 0;
        std::size_t binding = 0;
    };
    std::size_t firstChain = 0;
    std::size_t size = 0;
    std::size_t afterLink = 0;
    std::vector<Within> within;
    // A block with algebraic states (stage 2): its chains found by the implicit function theorem, dw/dx = -g_w^-1 g_x and dw/dt =
    // -g_w^-1 g_t, from its rows' derivatives (constraintRowDerivatives) at the Jacobian's point; `block` its place in the instant system.
    bool implicit = false;
    std::size_t block = 0;
};

// What is worked out exactly, compiled once from the stage terms (after event location has made their conditions read latches).
struct JacobianPlan {
    // Per position: whether its column is exact.
    std::vector<unsigned char> exactColumn;
    // Every entry of every exact column, set to zero before the terms are added.
    std::vector<std::size_t> exactEntries;
    // In node order, each node's terms in plan order, each term's bindings in order.
    std::vector<JacobianTerm> terms;
    // df/dt: the derivatives with respect to a time binding, in the same order; usable only when `exactTime`.
    std::vector<JacobianTerm> timeTerms;
    bool exactTime = false;
    // The equations differentiated, and the derivatives they gave; the programs that supplied their own.
    std::size_t differentiatedTerms = 0;
    std::size_t suppliedTerms = 0;
    // Stage 4: nodes with events' outputs worked out at the stages, in the order they are evaluated, with how each one's derivatives are
    // built (links, in chain order); per state, its chain or none; and the derivatives nodes with events gave (rate entries).
    std::vector<StageValueChain> chains;
    std::vector<StageValueLink> links;
    std::vector<std::size_t> chainOfState;
    std::vector<StageValueBlockSolve> blockSolves;
    // Per plan state, its position among the integrated states, or none.
    std::vector<std::size_t> positionOf;
    std::size_t nodeSuppliedTerms = 0;
    // The mass-matrix form (docs/proposals/algebraicConstraints.md, stage 8; the stiff system's `algebraic` set): each block of algebraic
    // states whose rows are exact (every part an equation, reading no FMU's output), its rows' derivatives (constraintRowDerivatives, in
    // the order it gives them: the block's derivatives, or its latched ones under event location) each added into one entry of the
    // Jacobian, or for the time into df/dt at its row's position; `none` for one into a column worked out by differences. A block whose
    // rows are not exact leaves every column its rows read to differences.
    struct AlgebraicRows {
        std::size_t block = 0;
        std::vector<std::size_t> targets, latchedTargets;
        std::vector<std::size_t> timeRows, latchedTimeRows;
    };
    std::vector<AlgebraicRows> algebraicRows;
};

// `providers`, as for stageReads: a version 2 program's declared dependencies narrow the columns it makes finite differences, and a
// program that supplies its own Jacobian (ProviderEvaluator::suppliesJacobian) leaves its columns exact, its derivatives terms beside the
// equations'. A node with events (an FMU in Model Exchange) narrows them by its declared dependencies too; one that gives its derivatives
// (ProviderEvaluator::nodeSuppliesJacobian) leaves its columns exact, and its outputs worked out at the stages carry exact derivatives to
// the terms reading them; one that does not makes finite differences of the columns its rates, and the outputs read by others, depend on.
JacobianPlan compileJacobianPlan(const ExecutionPlan& plan, const WholeModelPlan& whole, const integrators::StiffSystem& system,
                                 const ProviderEvaluator* providers = nullptr);

// Writes every exact column's entries of `jacobian` at (time, states), and with `dT`, df/dt at every position, from the stage terms'
// derivatives, with the parameters as the stage terms resolve them and the conditions' latches. With nodes with events' outputs worked out
// at the stages, `states` holds them as of (time, states) (applyStageValues). In the mass-matrix form the algebraic states' rows are
// differentiated at `residualTime` (the time their residuals are read at: a schedule's corner within a rounding of a global step's end
// read on the step's side of it), the stage terms at `time`; NaN for `time` throughout.
void evaluateExactJacobian(const ExecutionPlan& plan, const WholeModelPlan& whole, const JacobianPlan& jacobianPlan, double time,
                           const std::vector<double>& states, const EntityValues& liveParameterValues,
                           const std::vector<ParameterSchedule>& activeSchedules, const std::vector<double>* latches,
                           std::vector<double>& jacobian, std::vector<double>* dT, ProviderEvaluator* providers = nullptr,
                           double residualTime = std::numeric_limits<double>::quiet_NaN());

// A node with events' derivatives at `inputs` (its program's inputs in binding order) at `time`: `entries` gets one row per output of its
// task (task.outputs' order), one column per binding, row-major. Its own (ProviderEvaluator::nodeJacobian) when it gives them; otherwise
// central differences of its evaluation by each binding that reads a state (step cbrt(eps) max(|v|, 1), good to about ten digits), the
// columns of parameters and the time left zero. For the sensitivities and the stability analysis (stage 4).
void nodeDerivativesAt(const NodeExecutionPlan& node, const std::vector<double>& inputs, double time, ProviderEvaluator& providers,
                       std::vector<double>& entries);

// A node with events' own derivatives (an FMU's directional derivatives) against central differences of its evaluation, at `inputs` and
// `time` (docs/proposals/modelExchange.md, stage 4, the automatic fallback). Each entry's mismatch |exact - D(h)| is measured against what
// the differences and an honest FMU may err by, worked out from the evaluations themselves:
//   - D(h)'s truncation, from Richardson's estimate |D(2h) - D(h)| / 3 (D(h) = f' + c h^2 + ..., so D(2h) - D(h) = 3 c h^2);
//   - D(h)'s rounding, 4 eps F / h, each evaluation good to about two roundings of F, the size of what the row adds up: the larger of its
//     values and the sum of its parts sum_j |df/dx_j| s_j (x' = -x + u at x = u is 0, from terms of size 1), and the evaluations' own
//     noise beyond that (Float32 ports round what goes in and out), their fourth difference f(x+2h) - 4 f(x+h) + 6 f(x) - 4 f(x-h) +
//     f(x-2h), h^4 f'''' for a smooth function, over h;
//   - an FMU that works its own derivatives out by forward differences (FMI 2.0 section 2.1.9 allows it): truncation |f''| h_f / 2 with
//     f'' from (f(x+h) - 2 f(x) + f(x-h)) / h^2 and rounding 2 eps F / h_f, at its usual step h_f = sqrt(eps) s;
// with h = cbrt(eps) s and s = max(|x|, the state's nominal, 1) for each column (a state's nominal from the FMU, 1 for an input). An entry
// differs when its mismatch is more than `safety` times that bound.
struct NodeDerivativeComparison {
    // Clearly disagreeing (or not comparable: an evaluation failed or gave what is not a number, `failed`).
    bool differs = false;
    bool failed = false;
    // The entry with the largest mismatch over its bound: its row (task output) and column (binding), both values and the bound; `ratio` the
    // mismatch over the bound, `mismatch` the mismatch relative to the larger of the two values (for words).
    std::size_t row = 0;
    std::size_t column = 0;
    double exact = 0;
    double differences = 0;
    double bound = 0;
    double ratio = 0;
    double mismatch = 0;
};
NodeDerivativeComparison compareNodeDerivatives(const NodeExecutionPlan& node, const std::vector<double>& inputs, double time, ProviderEvaluator& providers,
                                                double safety);

// For the stability analysis: every equation term of `tasks` differentiated exactly at its symbols, `valueOf` giving each binding's
// value (parameters from `parameters`, the time `time`), and each derivative with respect to a binding `stateOf` maps to a state
// (none: std::numeric_limits<std::size_t>::max()) handed to add(the term's output state index, that state, the derivative, sign
// applied). Only for equations: a program has no expression to differentiate.
void addExactDerivatives(const std::vector<ContributionTask>& tasks, const NodeParameterValues& parameters, double time,
                         const std::function<double(const CompiledBinding&)>& valueOf,
                         const std::function<std::size_t(const CompiledBinding&)>& stateOf,
                         const std::function<void(std::size_t, std::size_t, double)>& add);

}
