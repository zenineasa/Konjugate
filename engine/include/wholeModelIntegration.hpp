/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

// Integration of the whole model at once, stage by stage (docs/proposals/integrators.md). Euler node by node, the default, does
// not come here: it runs through integrateNode as it always has. A whole-model method evaluates every node at every stage from
// every node's stage values, so the coupling between nodes is as accurate as the method. What cannot take part in stages is
// stepped as node by node and held: a node whose own program is not known to be pure (every version 1 program), or sets its states'
// values (an imported FMU, which can only be told to step); and a term written as a program not known to be pure, which is evaluated
// once per global step, at its start, and held through the stages. Purity is asked of ProviderEvaluator::declaredPure, which no version 1
// program can answer yes to (docs/proposals/programSdkV2.md).

#include "executionPlan.hpp"
#include "konjugate/integrators/bdf.hpp"
#include <boost/property_tree/ptree.hpp>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <vector>

namespace konjugate {

enum class IntegrationMethod { nodeByNode, rungeKutta4, dormandPrince54, rodas4, bdf, rodas5p, tsit5 };

// How the stiff methods work out the Jacobian (docs/proposals/integrators.md, Jacobians for Rodas4 and BDF): from the model's own
// derivatives where it can ("analytic", the default; the rest by finite differences), wholly by finite differences ("finiteDifference"),
// or from the model's derivatives and checked against finite differences at every Jacobian ("check").
enum class JacobianMethod { analytic, finiteDifference, check };

struct IntegrationSettings {
    IntegrationMethod method = IntegrationMethod::nodeByNode;
    // Runge–Kutta 4: how many steps of the method make one global step. Dormand–Prince 5(4) and Rodas4: absent (0 here), the steps
    // are chosen by the error control; set, that many equal steps with the error control off, for checking the method's order.
    std::size_t stepsPerGlobalStep = 1;
    // Dormand–Prince 5(4) and Rodas4: the run's tolerances (`tolerance.relative` and `tolerance.absolute`, absent meaning 1e-6 and
    // 1e-9); a state may set its own absolute tolerance (absoluteTolerances).
    double relativeTolerance = 1e-6;
    double absoluteTolerance = 1e-9;
    // Rodas4 and BDF: `jacobian`, absent meaning analytic.
    JacobianMethod jacobian = JacobianMethod::analytic;
};

// The run configuration's `method` (absent: node by node), `stepsPerGlobalStep` (absent: 1) and `tolerance`, refused by name when the
// method is one this engine does not know, so a method added later is never silently run as another.
IntegrationSettings integrationSettingsFromTree(const boost::property_tree::ptree& configuration);

// Whether the method chooses its own steps (Dormand–Prince 5(4) or Tsit5 with its error control on).
bool isAdaptive(const IntegrationSettings& settings) noexcept;
// Whether the method is one of the explicit 5(4) pairs, Dormand–Prince 5(4) or Tsit5: the same scheme with other coefficients.
bool isExplicitPair(IntegrationMethod method) noexcept;
// Whether the method is one of the Rosenbrock methods, Rodas4 or Rodas5P: one step from the Jacobian, with no history.
bool isRosenbrock(IntegrationMethod method) noexcept;
// Whether the stiff method chooses its own steps (Rodas4 or Rodas5P with its error control on).
bool isStiff(const IntegrationSettings& settings) noexcept;
// Whether the method has tolerances and a step-size controller (Dormand–Prince 5(4), Tsit5, Rodas4, Rodas5P or BDF).
bool hasTolerance(IntegrationMethod method) noexcept;

// A relative tolerance tighter than this asks for more digits than the engine's 64-bit numbers hold: the run takes more steps for no
// better answer, or stops because its step becomes too small to take (measured on the methods that choose their own steps).
inline constexpr double tightestRelativeTolerance = 1e-14;
// Whether the run's relative tolerance chooses its steps (Adaptive or Stiff with their error control on, or BDF) and is tighter than
// tightestRelativeTolerance: validation warns of it, and a run says so on its standard error, in toleranceBeyondPrecisionMessage's words.
bool toleranceBeyondPrecision(const IntegrationSettings& settings) noexcept;
inline constexpr const char* toleranceBeyondPrecisionMessage = "The relative tolerance is tighter than 1e-14, which asks for more digits than "
    "64-bit numbers hold: the run takes more steps for no better answer, or may stop because its step becomes too small. Use 1e-14 or looser.";

// The name a run configuration and a result give the method: nodeByNode, rungeKutta4, dormandPrince54, tsit5, rodas4, rodas5p or bdf.
std::string_view integrationMethodName(IntegrationMethod method) noexcept;
// The checkpoint's solver_kind: explicitEuler (node by node, semi-implicit and Verlet nodes included), rungeKutta4, dormandPrince54,
// tsit5, rodas4, rodas5p or bdf.
std::string_view solverKindName(IntegrationMethod method) noexcept;
// The method's number of new evaluations a step (Dormand–Prince's seventh stage is the next step's first).
std::size_t integrationMethodStages(IntegrationMethod method) noexcept;

// Every state's absolute tolerance, in the plan's state order: a state's own `numerics.absoluteTolerance` where it sets one, and the
// run's otherwise. Refused, naming the state, when one is not a finite positive number.
std::vector<double> absoluteTolerances(const boost::property_tree::ptree& document, const ExecutionPlan& plan, double runAbsoluteTolerance);
// Which states set an absolute tolerance of their own (numerics.absoluteTolerance), by plan index: an FMU's state so set keeps it, where its
// others take the run's relative tolerance times their nominals (docs/proposals/modelExchange.md, stage 4).
std::vector<unsigned char> statesWithOwnAbsoluteTolerance(const boost::property_tree::ptree& document, const ExecutionPlan& plan);

// The times strictly between `from` and `to` at which a schedule a stage can read jumps or turns a corner (docs/proposals/
// integrators.md, Interventions, live control and pacing): a step's, ramp's or pulse's start and end, a piecewise schedule's samples,
// and a square, triangle, sawtooth or noise waveform's corners; from the recorded interventions and input streams in `active` and
// every shared parameter's stored schedule the plan reads. Sorted, with times closer together than rounding merged, and none
// within rounding of `from` or `to`. An adaptive method lands a step on each.
std::vector<double> scheduleBreakpoints(const ExecutionPlan& plan, const std::vector<ParameterSchedule>& active, double from, double to);

// Dormand–Prince 5(4)'s (and Tsit5's, the same controller) hidden state in a checkpoint's solver_state: a versioned record of the step the controller proposes next and
// the previous step's error. Empty (the controller starts afresh) when `proposedStep` is not positive.
std::string encodeAdaptiveSolverState(double proposedStep, double previousError);
// The record read back; false (and nothing changed) when it is empty or not a record this engine wrote.
bool decodeAdaptiveSolverState(const std::string& record, double& proposedStep, double& previousError);

// Rodas4's (and Rodas5P's, the same controller) hidden state in a checkpoint's solver_state: a versioned record of the step the controller proposes next, the last
// accepted step's error and the last accepted step itself (Gustafsson's predictive controller reads both). Empty when `proposedStep`
// is not positive.
std::string encodeStiffSolverState(double proposedStep, double previousError, double previousStep);
// The record read back; false (and nothing changed) when it is empty or not a record this engine wrote.
bool decodeStiffSolverState(const std::string& record, double& proposedStep, double& previousError, double& previousStep);

// BDF's hidden state in a checkpoint's solver_state: a versioned record of its table of differences (the rows in use), its order, step
// and steps taken at it, and the states as it left them; with `latches` and `armed` (events located), every switching condition's latch
// and armed flag after them. Empty before its first step.
std::string encodeBdfSolverState(const integrators::BdfHistory& history, const std::vector<double>* latches = nullptr,
                                 const std::vector<unsigned char>* armed = nullptr);
// The record read back; false (and nothing changed) when it is empty, not a record this engine wrote, or for another number of states or
// of conditions. `latches` and `armed`, when given, are read from the record (and left as they are when it holds none).
bool decodeBdfSolverState(const std::string& record, std::size_t integratedCount, std::size_t stateCount, integrators::BdfHistory& history,
                          std::vector<double>* latches = nullptr, std::vector<unsigned char>* armed = nullptr);

// The project document's `requires`: features a model needs that change its numbers, each named. An engine refuses, by name, any
// it does not know, rather than running the model as if the feature were not there. Absent from every document that needs none.
void checkRequiredFeatures(const boost::property_tree::ptree& document);
// The features checkRequiredFeatures knows.
const std::set<std::string>& knownRequirements();

// How one node takes part in a whole-model step.
struct WholeModelNode {
    // Stepped on its own, as node by node, from the step's start, and read held by the rest through the stages.
    bool stepped = false;
    // What takes part in every stage: the node's equations, and any program of it known to be pure.
    NodeExecutionPlan stageNode;
    // Its programs not known to be pure: evaluated once per global step, at its start, and held through the stages.
    NodeExecutionPlan heldNode;
    // The plan's indexes of the node's states the method integrates (those a stage term adds a rate to).
    std::vector<std::size_t> integratedStates;
    // The stage terms compiled for the stage loop (NodeStageKernel), when they can be: set by compileStageKernels once the terms are
    // final, and used while the node holds no program's value.
    std::optional<NodeStageKernel> kernel;
};

struct HeldTerm {
    EntityId sourceId = 0;
    EntityId stateId = 0;
};

struct WholeModelPlan {
    std::vector<WholeModelNode> nodes;
    // The integrated states node by node, in node order and each node's in its order: the order an adaptive method sums its error
    // norm in, so every backend makes the same step-size decisions (docs/proposals/integrators.md, Determinism).
    std::vector<std::vector<std::size_t>> errorGroups;
    // Per state of the plan: whether the method integrates it. Every other state holds its value through the stages.
    std::vector<unsigned char> integrated;
    // The plan's indexes of the stepped nodes, in node order.
    std::vector<std::size_t> steppedNodes;
    // The programs held, in node order.
    std::vector<HeldTerm> heldTerms;
    // One-ended relationship-array equation terms evaluated once per distinct node per stage, before the nodes (recommendation 20).
    std::vector<ContributionTask> sharedArrayTerms;
    // Kernel terms of many nodes with the same program, evaluated together per stage, before the nodes (TermBatch): their values follow
    // sharedArrayTerms' in the stage's shared values, termBatchSlots of them.
    std::vector<TermBatch> termBatches;
    std::size_t termBatchSlots = 0;
    // The nodes whose every stage term has a slot in the stage's shared values (summedNodes[index] and summedNodeList, in node order):
    // their derivatives are summed straight from those values in one pass (sumSharedTerms) rather than node by node. Each summed state
    // (sharedSumStates) has its terms at sharedSumStarts[i] up to sharedSumStarts[i + 1] of sharedSumSlots and sharedSumSigns, in its
    // kernel's order, so that each state's sum is kept in a register and added in the order the kernel adds it; a sign is 1 or -1, by
    // which the term's value is multiplied (exactly its negation). summedTerms: each listed node's number of terms, its kernel's count.
    // everyNodeSummed: no node that takes part in stages is left to the step executor.
    std::vector<std::uint32_t> sharedSumStates;
    std::vector<std::uint32_t> sharedSumStarts;
    std::vector<std::uint32_t> sharedSumSlots;
    std::vector<double> sharedSumSigns;
    std::vector<unsigned char> summedNodes;
    std::vector<std::uint32_t> summedNodeList;
    std::vector<std::uint64_t> summedTerms;
    bool everyNodeSummed = false;
    // The nodes a stage evaluates, in node order: every node not stepped (stageNodeList), and of those the ones not summed
    // (unsummedNodeList), so the stage loops visit only them rather than test every node.
    std::vector<std::uint32_t> stageNodeList;
    std::vector<std::uint32_t> unsummedNodeList;
};

// `providers` says which programs are known to be pure (ProviderEvaluator::declaredPure); with none, no program is.
WholeModelPlan buildWholeModelPlan(const ExecutionPlan& plan, const ProviderEvaluator* providers);
// Each node's stage kernel (WholeModelNode::kernel), for a node with no held program whose stage terms allow one. Called once the
// stage terms are final: after compileEventPlan, which rewrites their conditions to read latches. Then the kernels' terms whose program at
// least termBatchMinimumMembers terms share are batched (WholeModelPlan::termBatches).
constexpr std::size_t termBatchMinimumMembers = 32;
void compileStageKernels(const ExecutionPlan& plan, WholeModelPlan& whole);

// Under Rodas4, per state of the plan, the states its derivative reads at a stage (docs/proposals/integrators.md, Jacobians for
// Rodas4): from the model's graph, every state an equation into it uses, and every state a pure program into it binds (a pure node
// program: every state it binds, into each of its outputs). A held program and a stepped node are constants within the step and read
// none. The Jacobian's pattern is built from these, so it is known exactly before the run. A version 2 program whose output declares the
// inputs it depends on (docs/proposals/programSdkV2.md, Jacobians for Rodas4) reads only the states bound to those, when `providers` is
// given.
std::vector<std::vector<std::size_t>> stageReads(const ExecutionPlan& plan, const WholeModelPlan& whole, const ProviderEvaluator* providers = nullptr);
// The same for the mass-matrix form under Rodas4, Rodas5P and BDF (docs/proposals/algebraicConstraints.md, stage 8): the algebraic states
// are states of the method's, each row of an algebraic state reading what its residual's parts read (the equation matched to it, not
// expanded through the block), a Rate state reading the algebraic states it reads as they are; only explicit instant values (FMUs' outputs
// worked out at the stages) are expanded through. The plan must have an instant system that massMatrixEligible accepts.
std::vector<std::vector<std::size_t>> massMatrixReads(const ExecutionPlan& plan, const WholeModelPlan& whole, const ProviderEvaluator* providers = nullptr);
// Whether anything evaluated at stages may depend on the time within a step: an equation using the time or a parameter that follows a
// stored schedule, or a pure program (which is given the time). Rodas4 then works out df/dt; a recorded intervention active in a step
// is added by the caller.
bool stagesReadTime(const ExecutionPlan& plan, const WholeModelPlan& whole);

struct NodeStageResult {
    // The node's derivatives at the stage: (the node's own state index, value), each state at most once.
    std::vector<std::pair<std::size_t, double>> derivatives;
    std::uint64_t computeNanoseconds = 0;
    std::size_t evaluatedContributions = 0;
};

// One node's derivatives at one stage: its stage terms evaluated from `stageStates` (every state of the plan at the stage) at
// `stageTime`, with `stepSize` passed to any program evaluated at stages, plus its held programs' values. When `evaluateHeld` (the first stage of
// a global step, whose states and time are the step's start), the held programs are evaluated, with `heldStepSize` (the global
// step), and kept in `held`; at every other stage `held` is read. The contributions to each state are summed in the node's
// compiled order, as node by node sums them.
NodeStageResult evaluateNodeStage(const NodeExecutionPlan& node, const WholeModelNode& stageNode, const StateValues& stageStates,
                                  const EntityValues& liveParameterValues, const std::vector<ParameterSchedule>& activeSchedules,
                                  double stageTime, double stepSize, bool evaluateHeld, double heldStepSize,
                                  std::vector<EvaluatedContribution>& held, ProviderEvaluator* providerEvaluator,
                                  const std::vector<double>* latches = nullptr,
                                  const std::vector<double>* sharedTermValues = nullptr);
// evaluateNodeStage into `result`, reusing its derivatives' storage: the same values, for the stage loop that calls it for every node
// at every stage. Without `timeNode` the node is not timed (computeNanoseconds 0): reading the clock twice for every node at every
// stage cost about a quarter of a large model's run, so a caller evaluating the nodes one after another times the whole global step once
// instead and shares it among them (shareMeasuredTime).
// What a node's stage works in, kept per thread (wholeModelIntegration.cpp). A caller evaluating many nodes on one thread reaches the
// thread's once and passes it in: on macOS each reach for a thread_local is a call of its own, and a stage evaluates every node.
struct StageScratch;
StageScratch& threadStageScratch();
void evaluateNodeStageInto(const NodeExecutionPlan& node, const WholeModelNode& stageNode, const StateValues& stageStates,
                           const EntityValues& liveParameterValues, const std::vector<ParameterSchedule>& activeSchedules,
                           double stageTime, double stepSize, bool evaluateHeld, double heldStepSize,
                           std::vector<EvaluatedContribution>& held, ProviderEvaluator* providerEvaluator,
                           const std::vector<double>* latches, NodeStageResult& result, bool timeNode = true,
                           const std::vector<double>* sharedTermValues = nullptr, StageScratch* scratch = nullptr);
// Evaluates `whole.sharedArrayTerms` once per distinct node at a stage, into `values`.
void evaluateSharedArrayTerms(const WholeModelPlan& whole, const StateValues& stageStates,
                              const EntityValues& liveParameterValues, const std::vector<ParameterSchedule>& activeSchedules,
                              double stageTime, const std::vector<double>* latches, std::vector<double>& values);
// The summed nodes' derivatives at a stage from `sharedTermValues` (filled by evaluateSharedArrayTerms and evaluateTermBatches), into the
// plan's `derivatives`: each the sum its kernel makes, in the same order. False, with nothing to rely on written, when a term's value is
// not finite: the stage is then to be evaluated node by node, which refuses that term as it always has.
bool sumSharedTerms(const WholeModelPlan& whole, const std::vector<double>& sharedTermValues, std::vector<double>& derivatives);
// Evaluates `whole.termBatches` at a stage, into `values` after the shared array terms' values (which it leaves as they are). Only for
// a stage whose nodes all read `stageStates` itself: a node given other states (a partition's own copy) evaluates its terms itself.
void evaluateTermBatches(const WholeModelPlan& whole, const StateValues& stageStates, const EntityValues& liveParameterValues,
                         const std::vector<ParameterSchedule>& activeSchedules, double stageTime, std::vector<double>& values);

}
