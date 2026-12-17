/* Copyright © 2026 Zenin Easa Panthakkalakath */

#include "executionBackend.hpp"
#include <cmath>
#include <stdexcept>

namespace konjugate {

ExecutionBackend executionBackendFromString(std::string_view value) {
    if (value == "automatic") return ExecutionBackend::automatic;
    if (value == "serial") return ExecutionBackend::serial;
    if (value == "threadPool") return ExecutionBackend::threadPool;
    if (value == "partitioned") return ExecutionBackend::partitioned;
    throw std::runtime_error("Execution backend must be automatic, serial, threadPool or partitioned.");
}

std::string_view executionBackendName(ExecutionBackend value) noexcept {
    switch (value) {
        case ExecutionBackend::automatic: return "automatic";
        case ExecutionBackend::serial: return "serial";
        case ExecutionBackend::threadPool: return "threadPool";
        case ExecutionBackend::partitioned: return "partitioned";
    }
    return "automatic";
}

std::string_view backendSelectionReasonName(BackendSelectionReason value) noexcept {
    switch (value) {
        case BackendSelectionReason::explicitSelection: return "explicitSelection";
        case BackendSelectionReason::singleNode: return "singleNode";
        case BackendSelectionReason::belowParallelWorkThreshold: return "belowParallelWorkThreshold";
        case BackendSelectionReason::stateHandoverOutweighsWork: return "stateHandoverOutweighsWork";
        case BackendSelectionReason::partitionCommunicationCutTooHigh: return "partitionCommunicationCutTooHigh";
        case BackendSelectionReason::partitionCutWithinLimit: return "partitionCutWithinLimit";
        case BackendSelectionReason::independentParallelWork: return "independentParallelWork";
        case BackendSelectionReason::stageTermsBatched: return "stageTermsBatched";
    }
    return "explicitSelection";
}

ExecutionBackendDecision selectExecutionBackend(ExecutionBackend requestedBackend,
                                                std::size_t nodeCount,
                                                std::size_t estimatedOperationsPerSynchronization,
                                                std::size_t automaticParallelThreshold,
                                                std::size_t communicationCutWeight,
                                                std::size_t totalCommunicationWeight,
                                                double maximumPartitionCutFraction,
                                                std::size_t statesPerSynchronization,
                                                bool stageTermsBatched) {
    if (!(maximumPartitionCutFraction >= 0 && maximumPartitionCutFraction <= 1) ||
        !std::isfinite(maximumPartitionCutFraction)) {
        throw std::runtime_error("execution.automaticMaximumPartitionCutFraction must be between 0 and 1.");
    }
    const auto cutFraction = totalCommunicationWeight
        ? static_cast<double>(communicationCutWeight) / static_cast<double>(totalCommunicationWeight) : 0;
    if (requestedBackend != ExecutionBackend::automatic) return {requestedBackend, BackendSelectionReason::explicitSelection, cutFraction};
    if (nodeCount < 2) return {ExecutionBackend::serial, BackendSelectionReason::singleNode, cutFraction};
    if (estimatedOperationsPerSynchronization < automaticParallelThreshold * nodeCount) {
        return {ExecutionBackend::serial, BackendSelectionReason::belowParallelWorkThreshold, cutFraction};
    }
    // Every synchronization hands each worker the states its nodes hold, each copied into a message by its id: work
    // smaller than the states handed over (a robot's many states set by relationships, say) is quicker done on one thread.
    if (estimatedOperationsPerSynchronization < statesPerSynchronization) {
        return {ExecutionBackend::serial, BackendSelectionReason::stateHandoverOutweighsWork, cutFraction};
    }
    // Most of a whole-model method's stage terms evaluated in batches: faster on one thread than shared out (measured on the scaling
    // benchmark's graphs under Runge–Kutta 4, December 2026: serial 4 to 33 times the partitioned backend's speed, about the thread pool's).
    if (stageTermsBatched) return {ExecutionBackend::serial, BackendSelectionReason::stageTermsBatched, cutFraction};
    if (cutFraction > maximumPartitionCutFraction) {
        return {ExecutionBackend::threadPool, BackendSelectionReason::partitionCommunicationCutTooHigh, cutFraction};
    }
    return {ExecutionBackend::partitioned, totalCommunicationWeight
        ? BackendSelectionReason::partitionCutWithinLimit : BackendSelectionReason::independentParallelWork, cutFraction};
}

}
