/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

// The instant system (docs/proposals/algebraicConstraints.md, One instant system): every value worked out at an instant from the Rate
// states, today the outputs of nodes with events (FMUs in Model Exchange) that are not states of their own, as one structure: their
// incidence (which reads which at the same instant), a matching of equations to unknowns, and blocks in dependency order (Tarjan's
// strongly connected components). A block of one explicit output is evaluated exactly as applyStageValues evaluates it, so a model
// without a ring keeps today's plan and bits: it has no instant system at all (ExecutionPlan::instantSystem stays null). A ring is a
// Newton block: torn at the fewest outputs, those iterated on by Newton's method, the others evaluated in order inside each residual.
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

// One unknown and its equation: a node with events' output worked out at the stages, y - h(inputs).
struct InstantEntry {
    std::size_t node = 0;    // plan.nodes
    std::size_t output = 0;  // its task's outputs
    std::size_t state = 0;   // the plan's state it is written into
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
    InstantSettings settings;
    InstantStatistics statistics;
};

// The instant system of a plan's stage values when they form a ring (`ring` set by the caller from stageValueOrder); null otherwise.
std::shared_ptr<InstantSystem> compileInstantSystem(const ExecutionPlan& plan);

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
    jump    // at a start or after a jump: 200 iterations, with a backtracking line search
};

// Works out every stage value at `time` from `states` (applyStageValues for a plan without an instant system), solving each Newton
// block from its kept point, writing each value into `states`. A solve that does not converge throws ProgramOutOfDomain
// "modelExchangeLoopDidNotConverge" (an adaptive or stiff method rejects the step; others stop the run); a block whose matrix cannot
// be factorised throws CodedError "modelExchangeLoopSingular".
void applyInstantSystem(const ExecutionPlan& plan, StateValues& states, const EntityValues& liveParameterValues,
                        const std::vector<ParameterSchedule>& activeSchedules, double time, ProviderEvaluator* providerEvaluator,
                        InstantSolve kind = InstantSolve::stage);

// An accepted point: the stage values worked out as applyInstantSystem does (unless `solve` is false: a point restored from a
// checkpoint, whose values are the uninterrupted run's), then each Newton block's values and Jacobian kept there.
void acceptInstantSystem(const ExecutionPlan& plan, StateValues& states, const EntityValues& liveParameterValues,
                         const std::vector<ParameterSchedule>& activeSchedules, double time, ProviderEvaluator* providerEvaluator,
                         InstantSolve kind, bool solve = true);

// Whether M = I - H (square, row-major) is singular to working precision, whatever the scaling of the unknowns: a row cancelled to
// rounding against I and H, or a pivot at or below 1e-9 once rows and columns are equilibrated (Ruiz).
bool instantMatrixSingular(const std::vector<double>& matrix, std::size_t n);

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
