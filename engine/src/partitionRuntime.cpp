/* Copyright © 2026 Zenin Easa Panthakkalakath */

#include "instantSystem.hpp"
#include "partitionRuntime.hpp"
#include <algorithm>
#include <stdexcept>

namespace konjugate {
namespace {

// The states a node reads, from a boundary message into the partition's copy of the snapshot: its own, and the other nodes'
// states its terms and provider bind.
void fillNodeSnapshot(const ExecutionPlan& plan, const NodeExecutionPlan& node, const PartitionBoundaryMessage& boundary, StateValues& snapshot) {
    for (const auto stateId : node.stateIds) {
        snapshot.at(plan.stateIndexes.at(stateId)) = boundary.states.at(stateId);
    }
    for (const auto& task : node.contributions) {
        for (const auto& binding : task.bindings) {
            if (binding.source == BindingSource::synchronizationSnapshot) {
                snapshot.at(binding.valueIndex) = boundary.states.at(binding.valueId);
            }
        }
    }
    if (node.nodeProvider) {
        for (const auto& binding : node.nodeProvider->bindings) {
            if (binding.source == BindingSource::synchronizationSnapshot) {
                snapshot.at(binding.valueIndex) = boundary.states.at(binding.valueId);
            }
        }
    }
}

}

void InMemoryPartitionTransport::publish(PartitionBoundaryMessage message) {
    if (message.version != 1) throw std::runtime_error("Unsupported partition boundary message version.");
    const MessageKey key{message.targetPartition, message.synchronizationIndex};
    {
        std::lock_guard lock(mutex_);
        if (messages_.contains(key)) throw std::runtime_error("A partition boundary message was published more than once.");
        messages_.emplace(key, std::move(message));
    }
    ready_.notify_all();
}

PartitionBoundaryMessage InMemoryPartitionTransport::receive(std::size_t targetPartition,
                                                             std::size_t synchronizationIndex,
                                                             std::chrono::milliseconds timeout) {
    const MessageKey key{targetPartition, synchronizationIndex};
    std::unique_lock lock(mutex_);
    if (!ready_.wait_for(lock, timeout, [&] { return messages_.contains(key); })) {
        throw std::runtime_error("Timed out waiting for a partition boundary message.");
    }
    auto message = std::move(messages_.at(key));
    messages_.erase(key);
    return message;
}

PartitionRuntime::PartitionRuntime(std::size_t partition,
                                   const ExecutionPlan& executionPlan,
                                   std::vector<std::size_t> nodeIndexes)
    : partition_(partition), executionPlan_(executionPlan), nodeIndexes_(std::move(nodeIndexes)) {
    for (const auto nodeIndex : nodeIndexes_) {
        if (nodeIndex >= executionPlan_.nodes.size()) throw std::invalid_argument("A partition references an unknown node.");
    }
}

void PartitionRuntime::setBoundaryLayout(const std::vector<EntityId>& stateIds) {
    boundaryIndexes_.clear();
    boundaryIndexes_.reserve(stateIds.size());
    for (const auto stateId : stateIds) {
        const auto found = executionPlan_.stateIndexes.find(stateId);
        if (found == executionPlan_.stateIndexes.end() || found->second >= executionPlan_.initialStates.size()) {
            throw std::invalid_argument("A partition's boundary layout references an unknown state.");
        }
        boundaryIndexes_.push_back(found->second);
    }
    hasBoundaryLayout_ = true;
}

void PartitionRuntime::recycle(PartitionResultMessage&& message) {
    spareNodes_ = std::move(message.nodes);
}

void PartitionRuntime::fillSnapshot(const PartitionBoundaryMessage& boundary, StateValues& snapshot) const {
    // Every entry but the boundary's 0, as a fresh vector was: the storage is kept, not the previous step's values.
    snapshot.assign(executionPlan_.initialStates.size(), 0.0);
    if (boundary.values.empty()) return;
    if (!hasBoundaryLayout_ || boundary.values.size() != boundaryIndexes_.size()) {
        throw std::runtime_error("A partition received boundary values that do not match its layout.");
    }
    for (std::size_t at = 0; at < boundaryIndexes_.size(); ++at) snapshot[boundaryIndexes_[at]] = boundary.values[at];
}

std::size_t PartitionRuntime::partition() const noexcept {
    return partition_;
}

const std::vector<std::size_t>& PartitionRuntime::nodeIndexes() const noexcept {
    return nodeIndexes_;
}

std::future<PartitionResultMessage> PartitionRuntime::submit(PartitionTransport& transport,
                                                             std::size_t synchronizationIndex,
                                                             EntityValues parameterValues,
                                                             double synchronizationStep,
                                                             double simulationTime,
                                                             std::chrono::milliseconds receiveTimeout,
                                                             ProviderEvaluator* providerEvaluator,
                                                             std::vector<ParameterSchedule> activeSchedules,
                                                             double synchronizationEndTime) {
    return executor_.submit([this, &transport, synchronizationIndex, parameterValues = std::move(parameterValues),
                             activeSchedules = std::move(activeSchedules),
                             simulationTime, synchronizationStep, receiveTimeout, providerEvaluator, synchronizationEndTime]() mutable {
        const auto waitStartedAt = std::chrono::steady_clock::now();
        auto boundary = transport.receive(partition_, synchronizationIndex, receiveTimeout);
        const auto waitNanoseconds = std::chrono::duration_cast<std::chrono::nanoseconds>(
            std::chrono::steady_clock::now() - waitStartedAt).count();
        if (boundary.version != 1 || boundary.targetPartition != partition_ ||
            boundary.synchronizationIndex != synchronizationIndex) {
            throw std::runtime_error("A partition received an incompatible boundary message.");
        }
        PartitionResultMessage result;
        result.synchronizationIndex = synchronizationIndex;
        result.sourcePartition = partition_;
        result.boundaryWaitNanoseconds = static_cast<std::uint64_t>(std::max<std::int64_t>(0, waitNanoseconds));
        auto& synchronizationSnapshot = snapshot_;
        fillSnapshot(boundary, synchronizationSnapshot);
        // The results go into the storage of the last message handed back (recycle), each node integrated into the partition's own
        // result and swapped into place, so a step allocates nothing for them once each has grown.
        result.nodes = std::move(spareNodes_);
        spareNodes_.clear();
        result.nodes.resize(nodeIndexes_.size());
        for (std::size_t at = 0; at < nodeIndexes_.size(); ++at) {
            const auto nodeIndex = nodeIndexes_[at];
            const auto& node = executionPlan_.nodes[nodeIndex];
            if (!hasBoundaryLayout_ || !boundary.states.empty()) fillNodeSnapshot(executionPlan_, node, boundary, synchronizationSnapshot);
            if (solvesAtSubsteps(executionPlan_, nodeIndex)) {
                const std::function<void(double, StateValues&)> atSubstep = [&](double at, StateValues& local) {
                    solveNodeBlocks(executionPlan_, nodeIndex, local, synchronizationSnapshot, parameterValues, activeSchedules, at, providerEvaluator);
                };
                integrateNodeInto(node, synchronizationSnapshot, parameterValues, simulationTime, synchronizationStep, providerEvaluator,
                    activeSchedules, synchronizationEndTime, true, nullptr, nodeScratch_, &atSubstep);
            } else {
                integrateNodeInto(node, synchronizationSnapshot, parameterValues, simulationTime, synchronizationStep, providerEvaluator,
                    activeSchedules, synchronizationEndTime, true, nullptr, nodeScratch_);
            }
            auto& out = result.nodes[at];
            out.nodeIndex = nodeIndex;
            out.states.swap(nodeScratch_.states);
            out.computeNanoseconds = nodeScratch_.computeNanoseconds;
            out.resets.swap(nodeScratch_.resets);
            out.beforeResets.swap(nodeScratch_.beforeResets);
        }
        return result;
    });
}

std::future<PartitionStageMessage> PartitionRuntime::submitStage(PartitionTransport& transport,
                                                                std::size_t synchronizationIndex,
                                                                EntityValues parameterValues,
                                                                std::vector<ParameterSchedule> activeSchedules,
                                                                StageRequest request,
                                                                std::chrono::milliseconds receiveTimeout,
                                                                ProviderEvaluator* providerEvaluator) {
    return executor_.submit([this, &transport, synchronizationIndex, parameterValues = std::move(parameterValues),
                             activeSchedules = std::move(activeSchedules), request, receiveTimeout, providerEvaluator]() {
        const auto waitStartedAt = std::chrono::steady_clock::now();
        auto boundary = transport.receive(partition_, synchronizationIndex, receiveTimeout);
        const auto waitNanoseconds = std::chrono::duration_cast<std::chrono::nanoseconds>(
            std::chrono::steady_clock::now() - waitStartedAt).count();
        if (boundary.version != 1 || boundary.targetPartition != partition_ || boundary.synchronizationIndex != synchronizationIndex) {
            throw std::runtime_error("A partition received an incompatible boundary message.");
        }
        PartitionStageMessage result;
        result.synchronizationIndex = synchronizationIndex;
        result.sourcePartition = partition_;
        result.boundaryWaitNanoseconds = static_cast<std::uint64_t>(std::max<std::int64_t>(0, waitNanoseconds));
        auto& stageStates = snapshot_;
        fillSnapshot(boundary, stageStates);
        for (const auto nodeIndex : nodeIndexes_) {
            const auto& wholeNode = request.wholeModel->nodes.at(nodeIndex);
            if (wholeNode.stepped) continue;
            const auto& node = executionPlan_.nodes[nodeIndex];
            if (!hasBoundaryLayout_ || !boundary.states.empty()) fillNodeSnapshot(executionPlan_, node, boundary, stageStates);
            result.nodes.emplace_back(nodeIndex, evaluateNodeStage(node, wholeNode, stageStates, parameterValues, activeSchedules,
                request.stageTime, request.stepSize, request.evaluateHeld, request.heldStepSize, request.held->at(nodeIndex), providerEvaluator,
                request.latches, request.sharedTermValues));
        }
        return result;
    });
}

std::size_t partitionMessagePayloadBytes(const PartitionBoundaryMessage& message) noexcept {
    // A value in the agreed layout is counted as a state's id and value, as in `states`, so the reported payload is the same either way.
    std::size_t bytes = message.values.size() * (sizeof(EntityId) + sizeof(double));
    for (const auto& [stateId, stateValue] : message.states) {
        static_cast<void>(stateValue);
        bytes += sizeof(stateId) + sizeof(double);
    }
    return bytes;
}

}
