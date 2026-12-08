/* Copyright © 2026 Zenin Easa Panthakkalakath */

#include "partitionRuntime.hpp"
#include <algorithm>
#include <stdexcept>

namespace konjugate {
namespace {

// Thin wrapper adding this backend's own nodeIndex around the shared integrateNode()
// (executionPlan.hpp/.cpp) -- the actual substep loop (including algebraic-task recomputation)
// lives in exactly one place now, shared verbatim with the serial/thread-pool backend
// (simulationRunner.cpp), so the two can never silently diverge on that logic.
PartitionNodeResult integrateNode(const NodeExecutionPlan& node,
                                  std::size_t nodeIndex,
                                  const StateValues& synchronizationSnapshot,
                                  const EntityValues& liveParameterValues,
                                  double simulationTime,
                                  double synchronizationStep,
                                  ProviderEvaluator* providerEvaluator,
                                  const std::vector<ParameterSchedule>& activeSchedules,
                                  double synchronizationEndTime) {
    auto result = konjugate::integrateNode(node, synchronizationSnapshot, liveParameterValues,
                                            simulationTime, synchronizationStep, providerEvaluator, activeSchedules, synchronizationEndTime);
    return {nodeIndex, std::move(result.states), result.computeNanoseconds, std::move(result.resets), std::move(result.beforeResets)};
}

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
        StateValues synchronizationSnapshot(executionPlan_.initialStates.size());
        result.nodes.reserve(nodeIndexes_.size());
        for (const auto nodeIndex : nodeIndexes_) {
            const auto& node = executionPlan_.nodes[nodeIndex];
            fillNodeSnapshot(executionPlan_, node, boundary, synchronizationSnapshot);
            result.nodes.push_back(integrateNode(
                node, nodeIndex, synchronizationSnapshot, parameterValues, simulationTime, synchronizationStep, providerEvaluator,
                activeSchedules, synchronizationEndTime));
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
        StateValues stageStates(executionPlan_.initialStates.size());
        for (const auto nodeIndex : nodeIndexes_) {
            const auto& wholeNode = request.wholeModel->nodes.at(nodeIndex);
            if (wholeNode.stepped) continue;
            const auto& node = executionPlan_.nodes[nodeIndex];
            fillNodeSnapshot(executionPlan_, node, boundary, stageStates);
            result.nodes.emplace_back(nodeIndex, evaluateNodeStage(node, wholeNode, stageStates, parameterValues, activeSchedules,
                request.stageTime, request.stepSize, request.evaluateHeld, request.heldStepSize, request.held->at(nodeIndex), providerEvaluator,
                request.latches, request.sharedTermValues));
        }
        return result;
    });
}

std::size_t partitionMessagePayloadBytes(const PartitionBoundaryMessage& message) noexcept {
    std::size_t bytes = 0;
    for (const auto& [stateId, stateValue] : message.states) {
        static_cast<void>(stateValue);
        bytes += sizeof(stateId) + sizeof(double);
    }
    return bytes;
}

}
