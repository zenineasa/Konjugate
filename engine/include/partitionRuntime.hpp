/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

#include "executionPlan.hpp"
#include "wholeModelIntegration.hpp"
#include "taskExecutor.hpp"
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <future>
#include <limits>
#include <map>
#include <memory>
#include <mutex>
#include <condition_variable>
#include <vector>

namespace konjugate {

struct PartitionBoundaryMessage {
    std::size_t version = 1;
    std::size_t synchronizationIndex = 0;
    std::size_t targetPartition = 0;
    EntityValues states;
    // The same states as values in the order of the receiving partition's boundary layout (PartitionRuntime::setBoundaryLayout), when
    // its sender and receiver agreed one: no state's id is sent or looked up, so a large partition's message costs a copy of its values.
    std::vector<double> values;
};

struct PartitionNodeResult {
    std::size_t nodeIndex = 0;
    StateValues states;
    std::uint64_t computeNanoseconds = 0;
    // The node's resets applied at its substeps' ends (NodeIntegrationResult::resets).
    std::vector<ResetFiringRecord> resets;
    // Its states before its last substep's resets (NodeIntegrationResult::beforeResets).
    StateValues beforeResets;
};

struct PartitionResultMessage {
    std::size_t version = 1;
    std::size_t synchronizationIndex = 0;
    std::size_t sourcePartition = 0;
    std::uint64_t boundaryWaitNanoseconds = 0;
    std::vector<PartitionNodeResult> nodes;
};

// A partition's answer for one stage of a whole-model step: each of its nodes' derivatives at the stage.
struct PartitionStageMessage {
    std::size_t version = 1;
    std::size_t synchronizationIndex = 0;
    std::size_t sourcePartition = 0;
    std::uint64_t boundaryWaitNanoseconds = 0;
    std::vector<std::pair<std::size_t, NodeStageResult>> nodes;
};

// What every partition is told for one stage of a whole-model step (docs/proposals/integrators.md): the stage's time and step,
// whether it is the step's first stage (where held programs are evaluated), and where the plan and the held values live. Each
// partition writes only its own nodes' entries of `held`.
struct StageRequest {
    const WholeModelPlan* wholeModel = nullptr;
    std::vector<std::vector<EvaluatedContribution>>* held = nullptr;
    double stageTime = 0;
    double stepSize = 0;
    bool evaluateHeld = false;
    double heldStepSize = 0;
    // The switching conditions' latches the stage terms read (event location); null when the model has none.
    const std::vector<double>* latches = nullptr;
    // One-ended relationship-array stage terms evaluated once per distinct node; null when none.
    const std::vector<double>* sharedTermValues = nullptr;
    // Per node, 1 when its derivatives were already summed from the shared values (WholeModelPlan::summedNodes), so the executor leaves
    // it out; null when every node is the executor's.
    const std::vector<unsigned char>* summedNodes = nullptr;
    // The nodes the executor evaluates, in node order: WholeModelPlan::unsummedNodeList when summedNodes is set, else stageNodeList
    // (every node neither stepped nor summed). An executor may walk the nodes and test them instead.
    const std::vector<std::uint32_t>* stageNodes = nullptr;
};

class PartitionTransport {
public:
    virtual ~PartitionTransport() = default;
    virtual void publish(PartitionBoundaryMessage message) = 0;
    virtual PartitionBoundaryMessage receive(std::size_t targetPartition,
                                             std::size_t synchronizationIndex,
                                             std::chrono::milliseconds timeout) = 0;
};

class InMemoryPartitionTransport final : public PartitionTransport {
public:
    void publish(PartitionBoundaryMessage message) override;
    PartitionBoundaryMessage receive(std::size_t targetPartition,
                                     std::size_t synchronizationIndex,
                                     std::chrono::milliseconds timeout) override;

private:
    using MessageKey = std::pair<std::size_t, std::size_t>;
    std::map<MessageKey, PartitionBoundaryMessage> messages_;
    std::mutex mutex_;
    std::condition_variable ready_;
};

class PartitionRuntime {
public:
    PartitionRuntime(std::size_t partition,
                     const ExecutionPlan& executionPlan,
                     std::vector<std::size_t> nodeIndexes);

    std::size_t partition() const noexcept;
    const std::vector<std::size_t>& nodeIndexes() const noexcept;
    std::future<PartitionResultMessage> submit(PartitionTransport& transport,
                                               std::size_t synchronizationIndex,
                                               EntityValues parameterValues,
                                               double synchronizationStep,
                                               double simulationTime = 0,
                                               std::chrono::milliseconds receiveTimeout = std::chrono::seconds(5),
                                               ProviderEvaluator* providerEvaluator = nullptr,
                                               std::vector<ParameterSchedule> activeSchedules = {},
                                               double synchronizationEndTime = std::numeric_limits<double>::quiet_NaN());

    // One stage of a whole-model step: waits for this stage's boundary message (its stage values), then evaluates each of the
    // partition's nodes that takes part in stages at those values.
    std::future<PartitionStageMessage> submitStage(PartitionTransport& transport,
                                                   std::size_t synchronizationIndex,
                                                   EntityValues parameterValues,
                                                   std::vector<ParameterSchedule> activeSchedules,
                                                   StageRequest request,
                                                   std::chrono::milliseconds receiveTimeout,
                                                   ProviderEvaluator* providerEvaluator);

    // The states a boundary message's `values` carry, in order: the partition's nodes' own states and the others' they read.
    void setBoundaryLayout(const std::vector<EntityId>& stateIds);
    // A result message handed back once its results have been taken (swapped out), so the next step's results reuse its storage.
    void recycle(PartitionResultMessage&& message);

private:
    // The partition's copy of the step's snapshot, from a boundary message: the states its nodes read, every other entry 0.
    void fillSnapshot(const PartitionBoundaryMessage& boundary, StateValues& snapshot) const;

    std::size_t partition_;
    const ExecutionPlan& executionPlan_;
    std::vector<std::size_t> nodeIndexes_;
    // Where each of a boundary message's `values` goes in the plan's states (setBoundaryLayout).
    std::vector<std::size_t> boundaryIndexes_;
    bool hasBoundaryLayout_ = false;
    // Kept from one step to the next, and touched only by the partition's one worker, one task after another.
    StateValues snapshot_;
    NodeIntegrationResult nodeScratch_;
    std::vector<PartitionNodeResult> spareNodes_;
    TaskExecutor executor_{1};
};

std::size_t partitionMessagePayloadBytes(const PartitionBoundaryMessage& message) noexcept;

}
