/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

#include "executionPlan.hpp"
#include "messageArguments.hpp"
#include <cstddef>
#include <optional>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace konjugate {

struct DuringRunStabilityFinding {
    EntityId nodeId = 0;
    // The specific state a Tier-1 finding is about; 0 ("no state") for a Tier-2 finding, which is
    // about the node's dynamics as a whole (its Jacobian couples every differential state
    // together), not any one state in isolation. Left as a raw id, not a name -- this struct has
    // no access to the document's own display names, so resolving nodeId/stateId to something
    // human-readable is a caller (UI) concern, the same way ValidationIssueReport's entityId is.
    EntityId stateId = 0;
    // "duringRunGrowthTrend" (Tier 1, cheap: a state's own successive differences are growing
    // for several steps running) or "duringRunPotentiallyUnstable" (Tier 2, expensive: the
    // trend-triggered Jacobian/eigenvalue re-check, reusing assessNodeStability() at the node's
    // CURRENT state, actually confirmed the amplification factor exceeds 1).
    std::string code;
    std::string message;
    double globalTime = 0;
    // The values `message` puts into its sentence, for the app to say it in the person's language.
    MessageArguments arguments;
};

// During-run phase of docs/proposals/numericalStabilityDiagnostics.md: growth tracking (Tier 1,
// cheap, runs every step for every monitored node) plus a trend-gated re-check (Tier 2, expensive,
// only for a node Tier 1 just flagged, reusing the exact same assessNodeStability() the pre-run
// phase already uses -- see that function's own header comment for what it does and does not
// cover). Entirely opt-in: monitoredNodeIds is caller-supplied (from the run configuration's own
// `stabilityMonitoring.nodeIds`, parsed in simulationRunner.cpp) and empty by default, so a run
// that doesn't ask for this pays nothing at all -- not even the cost of an empty check, since
// observeGlobalStep() returns immediately when there is nothing to monitor.
//
// Cost bounding (see the parent proposal's "Bounding the during-run re-check's cost"): a node only
// becomes a Tier-2 candidate once its own Tier-1 growth trend crosses the threshold -- there is no
// fixed re-check schedule to begin with. Nodes that cross in the same step queue rather than all
// being checked at once: at most tier2PerStepBudget Tier-2 re-checks happen in any single
// observeGlobalStep() call, with the rest carried over to later calls in FIFO order.
class DuringRunStabilityMonitor {
public:
    // rechecked: the nodes whose Tier-2 re-check applies, those stepped on their own with their Integration (all of them under Euler,
    // node by node, the default); under a whole-model method only the nodes it steps on their own (a node that is a program of its own),
    // since the re-check judges a node as its own integration steps it, which is not how Runge–Kutta 4, Adaptive or Stiff step the rest.
    DuringRunStabilityMonitor(const ExecutionPlan& plan, std::unordered_set<EntityId> monitoredNodeIds,
                              double globalTimeStep, std::size_t tier2PerStepBudget = 4,
                              std::optional<std::unordered_set<EntityId>> rechecked = std::nullopt);

    // Call once per completed global step, with that step's own settled state vector. Returns
    // whatever new findings (Tier 1 and/or Tier 2) this particular call produced -- never
    // re-reports a finding already returned by an earlier call for the same growth episode.
    std::vector<DuringRunStabilityFinding> observeGlobalStep(const StateValues& synchronizedStates, double globalTime);

    // A reset set the state at `stateIndex` (its place in the plan's state vector) since the last observeGlobalStep()
    // (docs/proposals/resetAtEvent.md). Growth that a reset ends is the model's own (a neuron's upstroke ended by its firing, a ball's fall
    // by its bounce), not a developing instability: a node some reset sets holds its findings, drops them when one of its resets fires, and
    // says them only if its growth runs away first, its change per step a thousand times its size (or change) when held, or not finite.
    void noteReset(std::size_t stateIndex) { resetsThisStep_.insert(stateIndex); }

private:
    struct StateTrend {
        double previousValue = 0;
        double previousDifferenceMagnitude = -1; // negative = "no previous difference yet"
        std::size_t consecutiveGrowthSteps = 0;
        // True from the step a growth episode first crosses the Tier-1 threshold until the trend
        // resets (consecutiveGrowthSteps drops back to 0) -- prevents re-flagging the same
        // ongoing episode, and Tier 2, every subsequent step while it continues.
        bool episodeAlreadyFlagged = false;
    };

    // Verlet nodes coupled both ways (docs/proposals/extrapolatedCoupling.md, Verlet nodes), under Euler, node by node: each set the
    // analysis at the run's first step says grows (assessVerletCoupling) is watched, its states' swing (largest less smallest) taken
    // over windows of about two swings. Once the swing has grown so that the energy has at least doubled since the first window (the
    // geometric mean over the states, so energy passed from one node to another does not count), the analysis is made again at the
    // states then, and if it still says the coupling grows the finding is raised, once.
    struct VerletCouplingWatch {
        std::vector<std::size_t> component;
        EntityId verletNodeId = 0;
        std::vector<std::size_t> stateIndexes;
        std::size_t windowSteps = 8;
        std::size_t stepsInWindow = 0;
        std::vector<double> lowest;
        std::vector<double> highest;
        std::vector<double> firstSwing;
        bool reported = false;
    };
    void startVerletCouplingWatches(const StateValues& synchronizedStates, double globalTime);
    void observeVerletCoupling(const StateValues& synchronizedStates, double globalTime, std::vector<DuringRunStabilityFinding>& findings);

    const ExecutionPlan& plan_;
    std::unordered_set<EntityId> monitoredNodeIds_;
    double globalTimeStep_;
    std::size_t tier2PerStepBudget_;
    std::optional<std::unordered_set<EntityId>> rechecked_;
    // Keyed by (nodeId, local state index within that node).
    std::unordered_map<EntityId, std::unordered_map<std::size_t, StateTrend>> trendsByNode_;
    std::vector<EntityId> pendingTier2Queue_;
    // The states some reset sets (their places in the plan's state vector), and those a reset set since the last step was observed.
    std::unordered_set<std::size_t> resetStates_;
    // The states a node program sets by value (its Update states, a value drawn or computed each step): not integrated, so their change
    // growing for a few steps (a random draw, say) is no instability, and they are not watched for it. Only a program that reads no
    // state: one that reads a state can feed it back into itself, and its Update states are watched.
    std::unordered_set<std::size_t> programValueStates_;
    std::unordered_set<std::size_t> resetsThisStep_;
    // A node some reset sets: the findings of its growth held, whether they asked for the re-check, and each growing state's size or change
    // per step when it was held, the larger (by its place among the node's states), to say them once its change is a thousand times that.
    struct HeldFindings {
        std::vector<DuringRunStabilityFinding> findings;
        bool recheck = false;
        std::vector<std::pair<std::size_t, double>> growing;
    };
    std::unordered_map<EntityId, HeldFindings> heldByNode_;
    bool verletWatchesStarted_ = false;
    std::vector<VerletCouplingWatch> verletWatches_;
};

}
