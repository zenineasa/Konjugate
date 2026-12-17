/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

#include <cstddef>
#include <string>
#include <string_view>

namespace konjugate {

enum class ExecutionBackend { automatic, serial, threadPool, partitioned };
enum class BackendSelectionReason {
    explicitSelection,
    singleNode,
    belowParallelWorkThreshold,
    stateHandoverOutweighsWork,
    partitionCommunicationCutTooHigh,
    partitionCutWithinLimit,
    independentParallelWork,
    // A whole-model method evaluates most of the stage terms in batches (TermBatch), which run on one thread: serial does them all at
    // the batches' speed, where the partitioned backend evaluates each partition's terms one by one and the thread pool has little left
    // to share out.
    stageTermsBatched
};

ExecutionBackend executionBackendFromString(std::string_view value);
std::string_view executionBackendName(ExecutionBackend value) noexcept;
std::string_view backendSelectionReasonName(BackendSelectionReason value) noexcept;

struct ExecutionBackendDecision {
    ExecutionBackend backend = ExecutionBackend::serial;
    BackendSelectionReason reason = BackendSelectionReason::explicitSelection;
    double communicationCutFraction = 0;
};

ExecutionBackendDecision selectExecutionBackend(ExecutionBackend requestedBackend,
                                                std::size_t nodeCount,
                                                std::size_t estimatedOperationsPerSynchronization,
                                                std::size_t automaticParallelThreshold,
                                                std::size_t communicationCutWeight,
                                                std::size_t totalCommunicationWeight,
                                                double maximumPartitionCutFraction,
                                                std::size_t statesPerSynchronization = 0,
                                                bool stageTermsBatched = false);

}
