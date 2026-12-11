/* Copyright © 2026 Zenin Easa Panthakkalakath */

#include "duringRunStabilityMonitor.hpp"
#include "stabilityAnalysis.hpp"
#include <algorithm>
#include <cmath>
#include <iomanip>
#include <limits>
#include <sstream>

namespace konjugate {
namespace {

// Defaults chosen to match src/postRunStabilityDiagnostics.mjs's detectInstabilityFingerprint()
// exactly -- the same "sustained growth" definition, just evaluated incrementally (one step at a
// time) here instead of over an already-complete trajectory there.
constexpr double growthRatioThreshold = 1.05;
constexpr double negligibleDifference = 1e-9;
constexpr std::size_t minimumConsecutiveGrowthSteps = 4;
// A node some reset sets says its held findings once a growing state's change per step is this many times the larger of its size and its
// change when held, with no reset of the node in between: growth that has run away, not growth a reset ends.
constexpr double runawayGrowth = 1e3;

const NodeExecutionPlan* findNode(const ExecutionPlan& plan, EntityId nodeId) {
    const auto found = std::find_if(plan.nodes.begin(), plan.nodes.end(),
        [&](const auto& node) { return node.nodeId == nodeId; });
    return found == plan.nodes.end() ? nullptr : &*found;
}

}

DuringRunStabilityMonitor::DuringRunStabilityMonitor(
    const ExecutionPlan& plan, std::unordered_set<EntityId> monitoredNodeIds, double globalTimeStep, std::size_t tier2PerStepBudget,
    std::optional<std::unordered_set<EntityId>> rechecked)
    : plan_(plan), monitoredNodeIds_(std::move(monitoredNodeIds)), globalTimeStep_(globalTimeStep), tier2PerStepBudget_(tier2PerStepBudget),
      rechecked_(std::move(rechecked)) {
    // The states resets set: a node's own, and a relationship's (whose state index is already its place in the whole vector).
    for (const auto& node : plan_.nodes) {
        if (!node.resets) continue;
        for (const auto& reset : node.resets->resets) resetStates_.insert(node.stateIndexes.at(reset.localState));
    }
    if (plan_.relationshipResets) for (std::size_t reset = 0; reset < plan_.relationshipResets->size(); ++reset) resetStates_.insert(plan_.relationshipResets->localStateAt(reset));
    for (const auto& node : plan_.nodes) {
        if (!node.nodeProvider) continue;
        // A program that reads a state can feed its own Update state back into itself (u = 1.5 * prev, prev bound to u): a real
        // runaway, watched as any state is. Only one that reads parameters and the time alone (a noise source) is left out.
        const auto& bindings = node.nodeProvider->bindings;
        if (std::any_of(bindings.begin(), bindings.end(), [](const CompiledBinding& binding) {
                return binding.source == BindingSource::localState || binding.source == BindingSource::synchronizationSnapshot;
            })) continue;
        for (const auto& output : node.nodeProvider->outputs) if (output.setsValue) programValueStates_.insert(node.stateIndexes.at(output.stateIndex));
    }
}

std::vector<DuringRunStabilityFinding> DuringRunStabilityMonitor::observeGlobalStep(
    const StateValues& synchronizedStates, double globalTime) {
    std::vector<DuringRunStabilityFinding> findings;
    if (monitoredNodeIds_.empty()) {
        resetsThisStep_.clear();
        return findings;
    }

    for (const auto nodeId : monitoredNodeIds_) {
        const auto* node = findNode(plan_, nodeId);
        if (!node) continue;
        auto& nodeTrends = trendsByNode_[nodeId];
        bool crossedThisStep = false;
        // A node some reset sets (docs/proposals/resetAtEvent.md): a reset of it in this step ends whatever growth it had, the jump read as
        // no difference and every finding held for that growth dropped.
        const bool resetNode = std::any_of(node->stateIndexes.begin(), node->stateIndexes.end(),
            [&](std::size_t index) { return resetStates_.contains(index); });
        if (resetNode && std::any_of(node->stateIndexes.begin(), node->stateIndexes.end(), [&](std::size_t index) { return resetsThisStep_.contains(index); })) {
            heldByNode_.erase(nodeId);
            for (std::size_t localIndex = 0; localIndex < node->stateIndexes.size(); ++localIndex) {
                nodeTrends[localIndex] = StateTrend{};
                nodeTrends[localIndex].previousValue = synchronizedStates.at(node->stateIndexes[localIndex]);
            }
            continue;
        }
        auto& output = resetNode ? heldByNode_[nodeId].findings : findings;

        for (std::size_t localIndex = 0; localIndex < node->stateIndexes.size(); ++localIndex) {
            if (programValueStates_.contains(node->stateIndexes[localIndex])) continue;
            const auto currentValue = synchronizedStates.at(node->stateIndexes[localIndex]);
            auto& trend = nodeTrends[localIndex];
            const auto difference = currentValue - trend.previousValue;
            const auto differenceMagnitude = std::abs(difference);

            if (trend.previousDifferenceMagnitude >= 0 && trend.previousDifferenceMagnitude > negligibleDifference) {
                if (differenceMagnitude > growthRatioThreshold * trend.previousDifferenceMagnitude) {
                    trend.consecutiveGrowthSteps += 1;
                } else {
                    trend.consecutiveGrowthSteps = 0;
                    trend.episodeAlreadyFlagged = false;
                }
            }
            trend.previousValue = currentValue;
            trend.previousDifferenceMagnitude = differenceMagnitude;

            if (trend.consecutiveGrowthSteps >= minimumConsecutiveGrowthSteps && !trend.episodeAlreadyFlagged) {
                trend.episodeAlreadyFlagged = true;
                crossedThisStep = true;
                std::ostringstream message;
                message << "This state has grown for " << trend.consecutiveGrowthSteps
                        << " consecutive global steps -- possible developing instability.";
                output.push_back({nodeId, node->stateIds.at(localIndex), "duringRunGrowthTrend", message.str(), globalTime, {}});
                output.back().arguments.number("steps", static_cast<double>(trend.consecutiveGrowthSteps));
                if (resetNode) heldByNode_[nodeId].growing.emplace_back(localIndex, std::max(differenceMagnitude, std::abs(currentValue)));
            }
        }

        // Held findings: the re-check is asked for when they are said; said once a growing state's change has run away with no reset.
        if (resetNode) {
            if (const auto held = heldByNode_.find(nodeId); held != heldByNode_.end() && held->second.findings.empty()) {
                heldByNode_.erase(held);
            } else if (held != heldByNode_.end()) {
                held->second.recheck = held->second.recheck || crossedThisStep;
                crossedThisStep = false;
                const bool runaway = std::any_of(held->second.growing.begin(), held->second.growing.end(), [&](const auto& entry) {
                    const auto now = nodeTrends[entry.first].previousDifferenceMagnitude;
                    return !std::isfinite(now) || now > runawayGrowth * entry.second;
                });
                if (runaway) {
                    findings.insert(findings.end(), held->second.findings.begin(), held->second.findings.end());
                    crossedThisStep = held->second.recheck;
                    heldByNode_.erase(held);
                }
            }
        }

        if (crossedThisStep && (!rechecked_ || rechecked_->contains(nodeId))
            && std::find(pendingTier2Queue_.begin(), pendingTier2Queue_.end(), nodeId) == pendingTier2Queue_.end()) {
            pendingTier2Queue_.push_back(nodeId);
        }
    }

    resetsThisStep_.clear();
    observeVerletCoupling(synchronizedStates, globalTime, findings);

    // Tier 2: spend at most tier2PerStepBudget_ re-checks this call, FIFO, leaving the rest queued
    // for a later observeGlobalStep() call -- see this class's own header comment on cost bounding.
    std::size_t spent = 0;
    while (spent < tier2PerStepBudget_ && !pendingTier2Queue_.empty()) {
        const auto nodeId = pendingTier2Queue_.front();
        pendingTier2Queue_.erase(pendingTier2Queue_.begin());
        spent += 1;
        const auto* node = findNode(plan_, nodeId);
        if (!node) continue;
        const auto assessment = assessNodeStability(*node, synchronizedStates, globalTimeStep_, plan_.algebraicStateIndexes);
        if (assessment && !assessment->stable) {
            std::ostringstream message;
            if (assessment->undampedOscillation) {
                // Its own code, so the findings list can offer semi-implicit Euler for the node (docs/proposals/integrators.md, decision 1).
                message << "This node oscillates without damping, and Explicit Euler is making the oscillation grow (amplification factor "
                        << assessment->maxAmplificationFactor << " per global step). Semi-implicit Euler keeps its energy bounded.";
                findings.push_back({nodeId, 0, "duringRunUndampedOscillation", message.str(), globalTime, {}});
                findings.back().arguments.number("amplification", assessment->maxAmplificationFactor);
                continue;
            }
            message << "This node's growth trend was confirmed by a re-check of its current dynamics: amplification factor "
                    << assessment->maxAmplificationFactor << " > 1 per global step at its current state.";
            findings.push_back({nodeId, 0, "duringRunPotentiallyUnstable", message.str(), globalTime, {}});
            findings.back().arguments.number("amplification", assessment->maxAmplificationFactor);
        }
    }

    return findings;
}


void DuringRunStabilityMonitor::startVerletCouplingWatches(const StateValues& synchronizedStates, double globalTime) {
    verletWatchesStarted_ = true;
    // Only under Euler, node by node: a whole-model method steps these nodes together (rechecked_ is set only under one).
    if (rechecked_) return;
    for (const auto& component : verletCoupledComponents(plan_)) {
        const auto assessment = assessVerletCoupling(plan_, component, synchronizedStates, globalTimeStep_, globalTime);
        if (!assessment || !assessment->grows) continue;
        const auto verletId = assessment->verletNodeIds.front();
        if (!monitoredNodeIds_.contains(verletId)) continue;
        VerletCouplingWatch watch;
        watch.component = component;
        watch.verletNodeId = verletId;
        for (const auto node : component) for (const auto index : plan_.nodes[node].stateIndexes) watch.stateIndexes.push_back(index);
        const auto swingSteps = assessment->swingSeconds / globalTimeStep_;
        watch.windowSteps = static_cast<std::size_t>(std::clamp(std::ceil(2 * swingSteps), 8.0, 1e6));
        verletWatches_.push_back(std::move(watch));
    }
}

void DuringRunStabilityMonitor::observeVerletCoupling(
    const StateValues& synchronizedStates, double globalTime, std::vector<DuringRunStabilityFinding>& findings) {
    if (!verletWatchesStarted_) startVerletCouplingWatches(synchronizedStates, globalTime);
    for (auto& watch : verletWatches_) {
        if (watch.reported) continue;
        const auto count = watch.stateIndexes.size();
        if (!watch.stepsInWindow) {
            watch.lowest.assign(count, std::numeric_limits<double>::infinity());
            watch.highest.assign(count, -std::numeric_limits<double>::infinity());
        }
        for (std::size_t state = 0; state < count; ++state) {
            const auto value = synchronizedStates.at(watch.stateIndexes[state]);
            watch.lowest[state] = std::min(watch.lowest[state], value);
            watch.highest[state] = std::max(watch.highest[state], value);
        }
        if (++watch.stepsInWindow < watch.windowSteps) continue;
        watch.stepsInWindow = 0;
        std::vector<double> swing(count);
        for (std::size_t state = 0; state < count; ++state) swing[state] = watch.highest[state] - watch.lowest[state];
        if (watch.firstSwing.empty()) { watch.firstSwing = swing; continue; }
        const auto largestFirst = *std::max_element(watch.firstSwing.begin(), watch.firstSwing.end());
        double logSum = 0;
        std::size_t compared = 0;
        for (std::size_t state = 0; state < count; ++state) {
            // A state that hardly swung at first (a constant, or one at rest) says nothing about growth.
            if (!(watch.firstSwing[state] > 1e-9 * largestFirst) || !std::isfinite(swing[state])) continue;
            logSum += std::log(std::max(swing[state], 1e-300) / watch.firstSwing[state]);
            ++compared;
        }
        if (!compared) continue;
        const auto energyGrowth = std::exp(2 * logSum / static_cast<double>(compared));
        if (energyGrowth < 2) continue;
        const auto recheck = assessVerletCoupling(plan_, watch.component, synchronizedStates, globalTimeStep_, globalTime);
        if (!recheck || !recheck->grows) continue;
        watch.reported = true;
        std::ostringstream message;
        std::ostringstream growth;
        if (energyGrowth >= 10) {
            const auto scale = std::pow(10.0, std::floor(std::log10(energyGrowth)) - 1);
            growth << std::fixed << std::setprecision(0) << std::round(energyGrowth / scale) * scale;
        } else {
            growth << std::setprecision(2) << energyGrowth;
        }
        message << "Verlet keeps the energy of a node on its own, but this node and the nodes it is coupled to read each other one step "
                << "late, and their energy has grown about " << growth.str() << " times since the run began. "
                << "Runge–Kutta 4 takes the nodes together and keeps the energy: use Runge–Kutta 4 for the run.";
        findings.push_back({watch.verletNodeId, 0, "duringRunVerletCouplingGrowth", message.str(), globalTime, {}});
        findings.back().arguments.number("growth", energyGrowth);
    }
}

}
