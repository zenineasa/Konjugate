/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

#pragma once

#include "konjugate/integrators/dormandPrince54.hpp"
#include "messageArguments.hpp"
#include <boost/property_tree/ptree.hpp>
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <optional>
#include <string>
#include <limits>
#include <memory>
#include <span>
#include <stdexcept>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

namespace konjugate {

class ModelSource;

using EntityId = std::uint64_t;
using EntityValues = std::unordered_map<EntityId, double>;
using StateValues = std::vector<double>;
using NodeParameterValues = std::vector<std::vector<double>>;

enum class ExpressionOperation {
    literal,
    symbol,
    add,
    multiply,
    negate,
    divide,
    power,
    squareRoot,
    absolute,
    exponential,
    logarithm,
    sine,
    cosine,
    tangent,
    arcsine,
    arccosine,
    arctangent,
    // Arctan2(y, x): the angle of the point (x, y), from -pi to pi.
    arctangent2,
    hyperbolicTangent,
    hyperbolicSine,
    hyperbolicCosine,
    // The inverse hyperbolic functions, MathJSON Arsinh, Arcosh and Artanh.
    inverseHyperbolicSine,
    inverseHyperbolicCosine,
    inverseHyperbolicTangent,
    // MathJSON Sign (-1, 0 or 1; zero and NaN as they are), Floor, Ceil and Erf (the error function). Sec, Csc, Cot, Log with
    // a base and Max and Min of more than two are compiled into the operations above.
    sign,
    floor,
    ceiling,
    errorFunction,
    minimum,
    maximum,
    // Piecewise support: MathJSON "Which" (LaTeX \begin{cases}) plus the comparisons and logic
    // its conditions are built from. Comparisons and logic evaluate to 1 or 0; the validator only
    // allows them in condition positions, so they never leak into a numeric result.
    conditional,
    less,
    lessEqual,
    greater,
    greaterEqual,
    equal,
    notEqual,
    logicalAnd,
    logicalOr,
    logicalNot
};

// = and ≠ in a condition hold within a tolerance (docs/proposals/equalityTolerance.md), kept in the comparison's `literal` (and its
// compare instruction's `value`): 10^-12 unless the equation gives its own (MathJSON EqualWithin, NotEqualWithin). Two values are
// equal when they differ by at most the tolerance times the larger of 1 and their size, so that it is 10^-12 for small values and
// grows with large ones, whose 64-bit spacing is already wider than 10^-12; a tolerance of 0 is exact; NaN is never equal.
inline constexpr double defaultEqualityTolerance = 1e-12;
inline bool equalWithin(double left, double right, double tolerance) {
    return left == right || std::abs(left - right) <= tolerance * std::max({1.0, std::abs(left), std::abs(right)});
}

// What one instruction of an expression program does. Each works on a stack of values: literal and symbol push one;
// the arithmetic ones replace the top value, or the top two, with their result; compare replaces the top two, a left
// and a right, with the right and whether the pair holds (index names the comparison, as ExpressionOperation orders
// them from less), so a chain can go on from the right; the jumps go to the instruction at index, the conditional ones
// popping the value they test; fail throws (index names why). In an algebraic relationship's programs a symbol is read
// as what it is: a state (index its place in the plan's states), a value resolved for the instant (a parameter or the
// time, index its symbol) or a definition (index its number), worked out when first read.
enum class InstructionCode : std::uint8_t {
    literal, symbol, state, resolved, definition, add, multiply, negate, divide, power, squareRoot, absolute, exponential, logarithm, sine, cosine, tangent,
    arcsine, arccosine, arctangent, arctangent2, hyperbolicTangent, hyperbolicSine, hyperbolicCosine, inverseHyperbolicSine,
    inverseHyperbolicCosine, inverseHyperbolicTangent, sign, floor, ceiling, errorFunction, minimum, maximum, compare, logicalNot,
    jump, jumpIfZero, jumpIfNonzero, pop, fail
};

struct ExpressionInstruction {
    InstructionCode code = InstructionCode::literal;
    std::uint32_t index = 0;
    double value = 0;
};

// An expression as a flat list of instructions, run from first to last with a stack at most `depth` deep: the same
// operations in the same order as walking its tree, so the same value to the last bit, and the same choices left
// unworked (a Which's branches not taken, the rest of a chained comparison or of And and Or once settled). Empty when
// the expression has none, and the tree is walked instead.
struct ExpressionProgram {
    std::vector<ExpressionInstruction> instructions;
    std::size_t depth = 0;
};

struct CompiledExpression {
    ExpressionOperation operation = ExpressionOperation::literal;
    double literal = 0;
    std::string symbol;
    std::size_t symbolIndex = std::numeric_limits<std::size_t>::max();
    std::vector<CompiledExpression> arguments;

    double evaluate(const std::vector<double>& symbols) const;
    std::size_t operationCount() const noexcept;
};

// simulationTime: an equation's time binding ({ kind: "time" }) -- the substep's start time for a
// differential contribution, its end time for an algebraic (setsValue) one.
enum class BindingSource { localState, synchronizationSnapshot, parameter, simulationTime };
enum class ContributionImplementation { equation, cppProvider, pythonProvider };

struct CompiledBinding {
    std::string symbol;
    BindingSource source = BindingSource::localState;
    EntityId valueId = 0;
    std::size_t valueIndex = std::numeric_limits<std::size_t>::max();
    std::size_t parameterIndex = std::numeric_limits<std::size_t>::max();
    // What the bound value is measured in (the state's or parameter's unit, "s" for the time): filled only for a version 2 program's
    // bindings, whose ports are checked and converted against it (docs/proposals/programSdkV2.md, Units and dimensions); and what it
    // is in words, for messages ("Room.temperature", "the parameter conductance", "the time").
    std::string unit;
    std::string label;
};

struct ParameterSchedule;

struct CompiledParameter {
    EntityId id = 0;
    double value = 0;
    bool live = false;
    // The id live overrides and schedules are keyed by. Equal to `id` for an ordinary parameter;
    // for one linked to a project-level shared parameter it is that shared parameter's id, so a
    // single control value reaches every relationship that links to it.
    EntityId controlId = 0;
    // A shared parameter's stored schedule (sharedParameters[].schedule, docs/projectSchema.md):
    // the parameter's own value then follows this series over simulation time instead of being a
    // constant. Live overrides and recorded interventions still take precedence over it, exactly as
    // they do over a constant value. Shared, since every parameter linked to the same shared one
    // compiles to the same schedule.
    std::shared_ptr<const ParameterSchedule> schedule = nullptr;
};

// A recorded, timestamped intervention (docs/resultExploration.md's "Parameter interventions"),
// distinct from RunControl::parameterValues' instantaneous overrides: the parameter's effective
// value becomes a function of simulationTime rather than a single most-recently-set scalar. When
// more than one schedule exists for the same parameter (a later intervention layered onto an
// earlier one), the one with the latest startTime that has already begun governs -- see
// resolveParameterValues' selection logic in executionPlan.cpp.
struct ParameterSchedule {
    enum class Mode { step, ramp, pulse, piecewise, waveform };
    enum class Shape { sine, square, triangle, sawtooth, noise };
    EntityId parameterId = 0;
    Mode mode = Mode::step;
    double startTime = 0;
    // Ramp: time to reach targetValue. Pulse: width of the pulse. Unused for step/piecewise.
    double duration = 0;
    // Step/ramp/pulse target; ignored for piecewise.
    double targetValue = 0;
    // Ramp's starting value and pulse's outside-the-window value.
    double baseValue = 0;
    // Piecewise only: explicit, chronologically sorted {time, value} points, linearly
    // interpolated and edge-held outside their range (the same convention as
    // src/providerTemplate.mjs's replayProviderSource()).
    std::vector<std::pair<double, double>> samples;
    // Piecewise only: hold each sample's value until the next sample's time (a staircase) rather
    // than interpolating -- for a series of per-period rates, such as a daily volume, whose total
    // over each period must be kept.
    bool hold = false;
    // Waveform only (docs/jobProtocol.md): a signal around baseValue, from startTime for duration (0 for the rest of
    // the run), reading baseValue outside that.
    Shape shape = Shape::sine;
    double amplitude = 0;
    double frequency = 0;
    double phaseDegrees = 0;
    double dutyCycle = 0;
    std::uint64_t seed = 0;
    // An input stream (a session's AppendInputSamples): readings of what was really done, held between them, which drive the
    // parameter from the first of them on whether or not it is live, ahead of every other value it could have.
    bool input = false;
    // An input stream that, past followFrom, follows a state of the model: the session adds the state's value at the end of every
    // step after it as the stream's next reading, within followMinimum and followMaximum, and sets the state to the stream's value
    // before the step over followFrom. 0 for none.
    EntityId followStateId = 0;
    double followFrom = 0;
    double followMinimum = -std::numeric_limits<double>::infinity();
    double followMaximum = std::numeric_limits<double>::infinity();
};

double evaluateParameterSchedule(const ParameterSchedule& schedule, double simulationTime);

struct ContributionTask {
    std::size_t sequence = 0;
    EntityId sourceId = 0;
    EntityId outputStateId = 0;
    std::size_t outputStateIndex = std::numeric_limits<std::size_t>::max();
    std::vector<CompiledBinding> bindings;
    std::vector<CompiledParameter> parameters;
    CompiledExpression expression;
    // The expression's program, built once its symbols are bound (see compileExecutionPlan).
    ExpressionProgram program;
    ContributionImplementation implementation = ContributionImplementation::equation;
    std::string providerSource;
    std::string providerOutputKey;
    // Precomputed once by bindTask() at plan-compile time: providerProcessKey() used to
    // concatenate "cpp:"/"py:" with the entire inline source text on every single evaluation
    // call, which is invisible next to an IPC round trip but was measurable overhead in its
    // own right once nothing else dominates (e.g. the in-process transport). Empty for
    // equation tasks, which never call providerProcessKey().
    std::string providerProcessKeyCache;
    // Under event location (docs/proposals/integrators.md, Event location): the latch each comparison of a condition reads instead of
    // comparing, as extra symbols after the bindings (symbol bindings.size() + k reads latch latchSlots[k]). Empty for every task that
    // is not a whole-model stage's copy of a term with switching conditions.
    std::vector<std::size_t> latchSlots;
    // True for the complementary contribution a bidirectional edge applies to its other
    // endpoint: the same computed value, sign-flipped, since what leaves one node enters the
    // other. False for every other contribution (source terms, directed edges, and a
    // bidirectional edge's own primary output).
    bool negateOutput = false;
    // The relationship array this contribution came from, or 0 for a node's own term or an ordinary relationship.
    EntityId relationshipArrayId = 0;
    // When a one-ended relationship-array term is evaluated once per distinct node per stage, its slot in the stage's shared-term
    // values (UINT32_MAX when evaluated per task).
    std::uint32_t sharedTermSlot = std::numeric_limits<std::uint32_t>::max();
    // A one-ended relationship-array term that another of its node's terms equals (the same expression of the same states, parameters
    // and time, recommendation 20): its group among the node's, so a node's evaluation works it out once and reads it for the rest.
    std::uint32_t nodeSharedGroup = std::numeric_limits<std::uint32_t>::max();
    // A program's SDK version (implementation.providerApiVersion): 1, or 2 for a program written against konjugate/sdk/v2 or
    // konjugate.v2, which is pure by its shape, keeps its memory with the engine and names its own errors. For a version 2 program:
    // what it belongs to, in words ("relationship Wall → Room", "node Heater's own part"), its optional seed, and the unit of the state
    // its output reaches.
    std::uint32_t programVersion = 1;
    std::string programOwner;
    std::uint8_t programOwnerKind = 1; // 1 a node's own part, 2 a relationship's term (ProgramMemoryState::ownerKind)
    std::uint64_t programSeed = 0;
    std::string outputUnit;
    std::string outputLabel;
};

// Contributions sharing the same (implementation, providerSource) run in the same worker
// process/library, so callers group tasks by this key before batching them into one
// evaluateBatch call rather than one round trip per contribution.
const std::string& providerProcessKey(const ContributionTask& task);

// A node program's settings (`implementation.settings`, docs/proposals/solverPlugins.md, recommendation 2) as the JSON object its program
// is given: a value written as a JSON number, or true or false, is passed as one, and every other value as text. Empty when there are
// none. Throws when they are not a flat object of such values.
std::string nodeProgramSettingsJson(const boost::property_tree::ptree& implementation);

struct NodeProviderOutputBinding {
    std::string key;
    EntityId stateId = 0;
    std::size_t stateIndex = std::numeric_limits<std::size_t>::max();
    // Mirrors a source term's own setsValue (see NodeExecutionPlan::algebraicTasks and
    // docs/projectSchema.md's setsValue paragraph): by default an output's returned number is a
    // derivative, folded additively into its target state like any other contribution. When true,
    // the engine instead writes that same number directly into the target state every substep -- a
    // plain replacement, never integrated -- after the substep's contributions have been evaluated,
    // so they read the value from before it. The provider is evaluated once per substep, at its start
    // time t with step h, and a setsValue output is its value at t + h: a co-simulation step (advance
    // over [t, t + h] on inputs read at t, then report), as an imported FMU's fmi2DoStep is. The node
    // then records it beside its other states at t + h. Unlike a setsValue source term, it is not
    // recomputed after the step's last update or settled before the first step (either would call the
    // provider again for an interval it has already advanced over): a node's initial value for such a
    // state is its value at the start. This makes it a genuine algebraic state rather than the
    // Euler-specific pseudo-derivative trick FMI import used before this field existed (see
    // fmuResolution.cpp). No SDK change: NodeOutputCollector::addGradient's value is reinterpreted
    // exactly like a source term's addGradient value is.
    // A version 2 node program's output into an Update state (setsValue, or a state whose kind is "update") is read at the update
    // instant instead: evaluate() at the step's end, with the memory advance() just wrote (applyProgramUpdates), never in a substep.
    bool setsValue = false;
    // A node with events' output that is not a state of its own (an FMU in Model Exchange: docs/proposals/modelExchange.md, Q1): worked
    // out at every stage, from the stage's states, before the nodes reading it are evaluated, and written into its state at the end of
    // every accepted step; never integrated. `dependsOn`, when `declaresDependencies`, lists the inputs (by key) it depends on at the same
    // instant, which order such outputs and refuse a ring of them (stageValueOrder).
    bool stageValue = false;
    // A node with events' discrete output (an FMU's, variability discrete): worked out at the stages, it changes only at the FMU's events,
    // whose jumps the sensitivities do not follow (sensitivities.cpp, modelExchangeDiscrete).
    bool discrete = false;
    // A version 2 program's output onto an algebraic state (docs/proposals/algebraicConstraints.md, Programs and FMUs): a part of the state's
    // residual, summed into it wherever the instant system is solved (engine/src/instantSystem.cpp), never a rate and never integrated.
    bool residual = false;
    bool declaresDependencies = false;
    std::vector<std::string> dependsOn;
    // The state's unit, and the state in words, for a version 2 program's output.
    std::string unit;
    std::string label;
};

// Owns ALL the dynamics of one node, unlike ContributionTask which owns one scalar derivative
// into one state: evaluated once per substep, returns N named outputs (one per declared output),
// each either folded additively into its own target state as a derivative, or -- when that
// output's binding has setsValue set -- written directly into its target state as a genuine
// algebraic value. A node has at most one of these. Python-only for now (see providerRuntime.cpp);
// implementation is retained (rather than assumed) so a future C++ node-provider slice only has
// to add a branch here, not a new field.
struct NodeProviderTask {
    EntityId nodeId = 0;
    ContributionImplementation implementation = ContributionImplementation::pythonProvider;
    std::string providerSource;
    std::string providerProcessKeyCache; // "py:" + providerSource, same scheme as ContributionTask, then the settings when it has some
    // Its settings as JSON (nodeProgramSettingsJson), empty for none: each different settings is a worker or artifact of its own, as its
    // ports may differ (docs/proposals/solverPlugins.md, recommendations 2 and 3).
    std::string providerSettings;
    // This node's own states (read as the node advances, like a source term's), other nodes'
    // states (read from the step's synchronization snapshot, like an edge's), or project-level
    // shared parameters (a node has no parameters of its own), each one entry of `parameters`.
    std::vector<CompiledBinding> bindings;
    // The shared parameters the bindings read, one each however many bindings read it: live
    // values, stored schedules and recorded interventions reach them as they reach any parameter.
    std::vector<CompiledParameter> parameters;
    std::vector<NodeProviderOutputBinding> outputs; // N named outputs -> this node's own states
    // As ContributionTask's: the SDK version, what it belongs to in words, its optional seed.
    std::uint32_t programVersion = 1;
    // implementation.updates "settle" (docs/proposals/updateTiming.md, change 1): a version 2 program whose outputs into Update
    // states settle with the Updates around them, as steps of the update phase (UpdateStepKind::programOutput), evaluated once a
    // pass or sweep for all of them; otherwise they are worked out from the start of the step and set after it (applyProgramUpdates).
    // False for a program that gives only rates, whatever it says: it has nothing to settle. The memory of one that settles advances
    // once a global step (or at its clock's ticks), from the settled values, after which they settle again (Simulation::afterGlobalStep).
    bool settles = false;
    // implementation.withEvents: the program is a node with events (konjugate::sdk::v1::NodeWithEvents, docs/proposals/modelExchange.md),
    // an FMU integrated by Konjugate: pure, so it takes part in every stage of a whole-model method; its rate outputs are its own states'
    // derivatives, its stageValue outputs values worked out at the stages, and it is told of every accepted step as a version 2 program
    // with memory advances (advanceNodePrograms, advancePlanPrograms).
    bool withEvents = false;
    // A node with events whose outputs worked out at the stages are in a ring with others' (ExecutionPlan::instantSystem): its gradients
    // are left to differences (sensitivities.cpp, modelExchangeLoop) until the implicit function theorem follows them.
    bool inLoop = false;
    std::string programOwner;
    std::uint64_t programSeed = 0;
    // Each output key and the first of `outputs` bound to it, built once with the plan (indexNodeProviderOutputs), so the outputs a
    // program gives are matched to these without a search over all of them on every call (nodeProviderOutputSlot). `indexedOutputs` is
    // how many outputs the index was built for (none: a task built by hand is searched as before); `outputKeysDistinct`, that no two
    // outputs share a key, so an output given in its bound place is that place.
    std::unordered_map<std::string, std::size_t> outputSlots;
    std::size_t indexedOutputs = std::numeric_limits<std::size_t>::max();
    bool outputKeysDistinct = false;
};

// Builds the task's output index (NodeProviderTask::outputSlots); again whenever its outputs change.
void indexNodeProviderOutputs(NodeProviderTask& task);
// The first of task.outputs bound to `key`, or task.outputs.size() when none is. `position` is where the key came in what the program
// gave: a program usually gives its outputs in the order they are bound, so that place is tried first.
std::size_t nodeProviderOutputSlot(const NodeProviderTask& task, const std::string& key, std::size_t position);

// Version 2 programs (docs/proposals/programSdkV2.md). A program refusing its inputs (OutOfDomain) or giving a value that is not a
// finite number: an adaptive or stiff method rejects the step and tries a smaller one; every other method stops the run with the
// message, which names the program, what it belongs to, the port, the time and the stage.
struct ProgramOutOfDomain : integrators::StageRejected, MessageCode {
    ProgramOutOfDomain(const std::string& message, std::string code, MessageArguments arguments)
        : integrators::StageRejected(message), MessageCode(std::move(code), std::move(arguments)) {}
};

// Where a program is being called from, for its messages: the method and the stage, set by the whole-model integration before each stage
// it evaluates (stages are evaluated one after another, and a stage's tasks are handed to the backend's threads after it is set, so every
// thread reads it as set). Euler node by node leaves it empty.
struct ProgramCallContext {
    const char* method = nullptr;   // "Runge–Kutta 4"
    std::size_t stage = 0;          // 1-based; 0 for none
    std::size_t stages = 0;
};
ProgramCallContext& programCallContext() noexcept;

// One version 2 program's inputs, as the binding order gives them, for advance().
struct ProgramAdvanceCall {
    EntityId owner = 0;
    std::vector<double> inputs;
};

// What a node with events' event update did (konjugate::sdk::v1::EventUpdateOutcome, docs/proposals/modelExchange.md, stage 2): whether it
// took an event, whether its states jumped and whether it asked to end the simulation; and its outputs by key (each rate output's key with
// its state's value after the update, each stage value's with its value).
struct NodeEventResult {
    bool took = false;
    bool statesChanged = false;
    bool terminate = false;
    std::vector<std::pair<std::string, double>> outputs;
    // Stage 4: the nominals of its states changed at this event (read them again, nodeStateNominals).
    bool nominalsChanged = false;
};

// One field of a version 2 program's memory, as a checkpoint keeps it: its name, its type (0 a real, 1 an integer, 2 a flag, 3 an array
// of reals, 4 a random stream) and its 8-byte slots as they are (a real's or an integer's bits, a flag's 0 or 1, an array's reals, a
// stream's seed and counter).
struct ProgramMemoryField {
    std::string name;
    std::uint8_t type = 0;
    std::vector<std::uint64_t> words;
};

// One version 2 program's memory: what it belongs to (the id of its node, relationship or term, and which: 0 a node's program, 1 a
// node's own part, 2 a relationship's term), a hash of its fields' names, types and sizes, and its fields.
struct ProgramMemoryState {
    EntityId owner = 0;
    std::uint8_t ownerKind = 0;
    std::uint64_t layout = 0;
    std::vector<ProgramMemoryField> fields;
};

class ProviderEvaluator {
public:
    virtual ~ProviderEvaluator() = default;
    // Every task in a single call must share the same providerProcessKey(); the caller
    // (evaluateContributionTasks) is responsible for grouping them that way. Results are
    // returned in the same order as tasks/inputs.
    virtual std::vector<double> evaluateBatch(const std::vector<const ContributionTask*>& tasks,
                                              const std::vector<std::span<const double>>& inputs,
                                              double simulationTime,
                                              double stepSize) = 0;

    // Throwing defaults, not pure virtual: existing ProviderEvaluator doubles (tests, the
    // benchmark harness) that never exercise computational-node providers need not implement
    // these. A real caller only reaches them when a plan actually contains a NodeProviderTask.
    virtual std::vector<std::pair<std::string, double>> evaluateNode(
        const NodeProviderTask&, std::span<const double> inputs, double simulationTime, double stepSize) {
        static_cast<void>(inputs);
        static_cast<void>(simulationTime);
        static_cast<void>(stepSize);
        throw std::runtime_error("This provider evaluator does not support computational-node providers.");
    }
    // A node's outputs at the start of a fresh run, before its first step (NodeProvider::initialOutputs): nothing by default, and for
    // a node that has none; its states then keep their initial values at the start.
    virtual std::optional<std::vector<std::pair<std::string, double>>> initialNodeOutputs(
        const NodeProviderTask&, std::span<const double> inputs, double simulationTime) {
        static_cast<void>(inputs);
        static_cast<void>(simulationTime);
        return std::nullopt;
    }
    virtual std::vector<std::byte> requestNodeCheckpoint(const NodeProviderTask&) {
        throw std::runtime_error("This provider evaluator does not support computational-node checkpointing.");
    }
    // Whether a node's program keeps its state in checkpoints; one that declines (NodeProviderDescription::checkpoints) is not asked for it.
    virtual bool nodeKeepsCheckpoints(const NodeProviderTask&) const { return true; }
    virtual void requestNodeRestore(const NodeProviderTask&, std::span<const std::byte>) {
        throw std::runtime_error("This provider evaluator does not support computational-node restore.");
    }
    // Whether the program behind a provider process key (providerProcessKey) can be evaluated at every stage of a whole-model method:
    // its outputs depend only on its inputs, parameters and time, and evaluating it again changes nothing. A version 1 program cannot say
    // so, and is held (docs/proposals/integrators.md, Programs); this is where a program written against a version 2 SDK, whose purity
    // follows from its shape, will answer yes (docs/proposals/programSdkV2.md). Only a whole-model method asks.
    virtual bool declaredPure(const std::string& processKey) const {
        static_cast<void>(processKey);
        return false;
    }
    // Version 2 programs' memory (docs/proposals/programSdkV2.md, How the engine calls a program). Whether the program of `owner` (the id
    // of its node, relationship or term) has memory and no clock, so advance() is called after every accepted step; the period of its
    // clock, 0 for none; advance() for a batch of programs, each with its inputs at the step's end (or the tick). The defaults answer for
    // an evaluator with no version 2 programs.
    virtual bool programAdvancesEachStep(EntityId owner) const {
        static_cast<void>(owner);
        return false;
    }
    virtual double programClockPeriod(EntityId owner) const {
        static_cast<void>(owner);
        return 0;
    }
    virtual void advancePrograms(const std::vector<ProgramAdvanceCall>& calls, double time, double size) {
        static_cast<void>(time);
        static_cast<void>(size);
        if (!calls.empty()) throw std::runtime_error("This provider evaluator does not support version 2 programs.");
    }
    // The inputs (by key) a version 2 program's output declares it depends on, or nothing when it declares none (every input then counts).
    // For a relationship's program, its one output whatever `outputKey` is.
    virtual std::optional<std::vector<std::string>> programOutputDependencies(EntityId owner, const std::string& outputKey) const {
        static_cast<void>(owner);
        static_cast<void>(outputKey);
        return std::nullopt;
    }
    // A program that supplies its own Jacobian (docs/proposals/programSdkV2.md, Jacobians for Rodas4), for the stiff methods' assembly
    // (jacobianAssembly.hpp): whether the program of `task` gives one; and, for each task, the derivative of its output (in its state's
    // unit, before negateOutput) by each of its bindings, at the inputs given in binding order, into derivatives[i] (one value per
    // binding). False when any task cannot supply them; the defaults supply none.
    virtual bool suppliesJacobian(const ContributionTask& task) const {
        static_cast<void>(task);
        return false;
    }
    virtual bool evaluateJacobianBatch(const std::vector<const ContributionTask*>& tasks, const std::vector<std::span<const double>>& inputs,
                                       double simulationTime, double stepSize, std::vector<std::vector<double>>& derivatives) {
        static_cast<void>(tasks);
        static_cast<void>(inputs);
        static_cast<void>(simulationTime);
        static_cast<void>(stepSize);
        static_cast<void>(derivatives);
        return false;
    }
    // Nodes with events' events (docs/proposals/modelExchange.md, stage 2), by node id, with the node program's inputs in binding order:
    // how many event indicators it has and their values; its event update (`kind` a konjugate::sdk::v1::EventUpdateKind) and, under Euler,
    // node by node, what it does at a substep's end; its next time event (false for none) and whether a step event is pending. The defaults
    // answer for an evaluator with no node with events.
    virtual std::size_t nodeEventIndicatorCount(EntityId owner) const {
        static_cast<void>(owner);
        return 0;
    }
    virtual void nodeEventIndicators(EntityId owner, std::span<const double> inputs, double time, double* values) {
        static_cast<void>(owner);
        static_cast<void>(inputs);
        static_cast<void>(time);
        static_cast<void>(values);
        throw std::runtime_error("This provider evaluator does not support nodes with events.");
    }
    virtual NodeEventResult nodeEventUpdate(EntityId owner, std::span<const double> inputs, double time, int kind) {
        static_cast<void>(owner);
        static_cast<void>(inputs);
        static_cast<void>(time);
        static_cast<void>(kind);
        return {};
    }
    // Stage 4 (docs/proposals/modelExchange.md, Jacobians for Stiff): whether a node with events gives its derivatives (an FMU's directional
    // derivatives); those derivatives at the inputs given (binding order), into `entries`, one row per output of the node's program
    // (NodeProviderTask::outputs' order) and one column per binding, row by row; and its states' nominals, one per output (1 for an output
    // that is not a rate), false when it has none to give. The defaults answer for an evaluator with no node with events.
    virtual bool nodeSuppliesJacobian(EntityId owner) const {
        static_cast<void>(owner);
        return false;
    }
    virtual void nodeJacobian(EntityId owner, std::span<const double> inputs, double time, std::vector<double>& entries) {
        static_cast<void>(owner);
        static_cast<void>(inputs);
        static_cast<void>(time);
        static_cast<void>(entries);
        throw std::runtime_error("This provider evaluator does not support nodes with events.");
    }
    virtual bool nodeStateNominals(EntityId owner, std::vector<double>& nominals) {
        static_cast<void>(owner);
        static_cast<void>(nominals);
        return false;
    }
    virtual NodeEventResult nodeSubstepEnd(EntityId owner, std::span<const double> inputs, double time) {
        static_cast<void>(owner);
        static_cast<void>(inputs);
        static_cast<void>(time);
        return {};
    }
    virtual bool nodeNextEventTime(EntityId owner, double& time, bool& stepEventPending) {
        static_cast<void>(owner);
        static_cast<void>(time);
        stepEventPending = false;
        return false;
    }
    // Every version 2 program's memory now, and a restore of it (fields matched by name; what was added or dropped since is said in
    // `notes`, one sentence each).
    virtual std::vector<ProgramMemoryState> programMemory() const { return {}; }
    virtual void restoreProgramMemory(const std::vector<ProgramMemoryState>& memory, std::vector<std::string>* notes) {
        static_cast<void>(notes);
        if (!memory.empty()) throw std::runtime_error("This provider evaluator does not support version 2 programs.");
    }
};

// A node whose integration is "verlet" but whose rates do not split into two parts, each read only by the other: what is
// wrong, in words, and the node it is on (the validator files it against the node's Numerics tab).
// A CodedError (nodeIntegrationInvalid), with the values of its sentence.
struct VerletStructureError : CodedError {
    VerletStructureError(EntityId node, const std::string& message, MessageArguments arguments)
        : CodedError("nodeIntegrationInvalid", message, std::move(arguments)), nodeId(node) {}
    EntityId nodeId;
};

struct NodeResets;
// The instant system of a plan whose stage values form a ring (instantSystem.hpp).
struct InstantSystem;
struct IndexReduction;

struct NodeExecutionPlan {
    EntityId nodeId = 0;
    std::size_t substeps = 1;
    // numerics.integration "semiImplicit": within each substep the node's states are updated one
    // after another in the order the node lists them, each from contributions evaluated with the
    // states already updated before it (so a position listed after its speed moves with the new
    // speed: semi-implicit, or symplectic, Euler). Otherwise every state is updated together from
    // the substep's starting values (explicit Euler).
    bool semiImplicit = false;
    // numerics.integration "verlet": Störmer–Verlet, second order and symplectic (docs/proposals/integrators.md, Verlet,
    // node by node). The node's states, in the order it lists them, fall in two parts: those before the first state whose
    // rate reads a state listed before it, and the rest. Each substep moves the first part by half a step, the second by a
    // whole step from the first's new values, and the first by the other half from the second's new values: a speed
    // listed before the position it moves gives velocity Verlet, a position listed before its speed position Verlet. A
    // state's rate may read only states of the other part (compileExecutionPlan refuses a node whose rates do not, naming
    // the states). A term written as a program is held: evaluated once at the substep's start, as under Euler, and added
    // through the substep.
    bool verlet = false;
    // Per state, in the node's order (verlet only): true for the first part (two half steps a substep, its rates read at
    // the substep's start and end), false for the second part or a state with no rate (one whole step, read at the middle).
    std::vector<bool> verletKicked;
    std::vector<EntityId> stateIds;
    std::vector<std::size_t> stateIndexes;
    std::vector<ContributionTask> contributions;
    // The node's own terms into its Update states (docs/proposals/ratesAndUpdates.md): a source term that sets its
    // value (setsValue), or any source term into a state whose kind is "update". They are worked out after the step, in
    // the update phase (applyUpdates), never within the node's substeps: through a step an Update state holds its value
    // from the step's start. Several may set one state; they sum. Kept in dependency order within the node, every term
    // setting a state before any term reading it where the terms have no cycle (stability analysis reads them so).
    std::vector<ContributionTask> algebraicTasks;
    // Terms of relationships into this node's Update states (a relationship's single equation into a state whose kind is
    // "update"), worked out in the update phase too; bindings as for a contribution of this node.
    std::vector<ContributionTask> valueTerms;
    // How the node's Update states are worked out (`updates`): once per step, from the values at the step's start, or
    // settled within the step -- worked out in dependency order, rings swept until nothing changes or `settleLimit`
    // sweeps. A document that gives no state a kind settles every node, as values settled at the same instant before.
    bool settles = false;
    // `numerics.settleRings: "solve"` (docs/proposals/algebraicConstraints.md, Settled Updates solved by Newton), said by the node or by the
    // nearest settling subsystem around it that says: a ring of its settling Updates is solved at once by Newton instead of swept.
    bool settleRingsSolve = false;
    std::size_t settleLimit = 1000;
    std::optional<NodeProviderTask> nodeProvider;
    std::size_t estimatedOperationsPerSubstep = 0;
    // True when any of the node's terms, or its own program, is a version 2 program: advance() may be due after its substeps.
    bool hasVersion2Programs = false;
    // The node's version 2 programs that are parts of an algebraic state's residual (ExecutionPlan::residualTasks), copied here once the plan is
    // complete so advance() and clock ticks reach them as they reach the node's other programs.
    std::vector<ContributionTask> residualPrograms;
    // True when any parameter of this node's tasks follows a stored schedule, so its values are
    // re-resolved every substep (as they are while an intervention is recorded).
    bool hasParameterSchedules = false;
    // The node's resets (docs/proposals/resetAtEvent.md), when it has any: shared, as the plan is, by every copy of the node's plan.
    std::shared_ptr<const NodeResets> resets;
};

// One reset (docs/proposals/resetAtEvent.md): it sets a Rate state of its own node at the instant its condition becomes true (or, with
// `crosses`, changes either way), to its value worked out from the values just before.
struct CompiledReset {
    EntityId resetId = 0;
    EntityId stateId = 0;
    // The state's place among its node's states.
    std::size_t localState = 0;
    bool crosses = false;
    // A kick (docs/proposals/resetAtEvent.md, Additive kicks): its value is the state plus or minus a term, x⁺ = x + Δ, and its task works
    // out Δ alone, so every kick of the state at one instant is added to the same value.
    bool adds = false;
    // A crossing (docs/proposals/resetAtEvent.md, Addendum: crossing operators): 0 for a condition of levels only; +1 when it fires as its
    // event function rises through zero along the flow (x ↗ 1), -1 as it falls through (h ↘ 0), 2 either way (θ ↕ 0). Its condition task
    // is then the guard, the levels joined to the crossing by and (1 when there are none).
    int crossing = 0;
    // For messages: the node's name and the state's.
    std::string nodeName;
    std::string stateName;
    // A relationship's reset (docs/proposals/resetAtEvent.md, stage 3): `localState` is then the state's place in the plan's whole state
    // vector, `node` the plan's index of the end whose state it sets, and `nodeName` the relationship's name, `ownerId` its id.
    bool relationship = false;
    std::size_t node = 0;
    EntityId ownerId = 0;
};

// A node's resets, in the order the node lists them (a state's in the order they are written under it), with one task each for its
// condition (1 while it holds, 0 otherwise; its comparisons, and And, Or and Not) and for its new value, both reading the node's own states,
// the reset's parameters and the time.
// The relationships' resets share the shape: their tasks read the plan's whole state vector (every state binding's index is its place
// there), so they are applied to that vector, never inside a node's substeps.
// A relationship array whose members only reset (docs/relationshipArrays.md, stage 1b): its definition's resets compiled once, as for its first
// member, and every member reduced to what differs: its id and name, for each of the definition's resets the state it sets and that state's
// node and the states its bindings read, and the relationship's parameters. A member's reset is its template's tasks evaluated with the
// member's states and parameters in its bindings' places: the same program reading the same values, so the same numbers as the reset
// compiled for the member alone.
struct ResetArray {
    std::vector<CompiledReset> resets;
    std::vector<ContributionTask> conditions;
    std::vector<ContributionTask> values;
    std::vector<ContributionTask> crossings;
    // For each of the definition's resets, the places among its tasks' bindings (the same for its condition, value and crossing) that read a
    // state, in order.
    std::vector<std::vector<std::size_t>> statePositions;
    EntityId firstMemberId = 0;
    std::vector<EntityId> memberIds;
    std::vector<std::string> memberNames;
    // For each member, for each of the definition's resets from slotOffsets: the state it sets (its place in the plan's state vector), that
    // state's node, then the states its statePositions read.
    std::vector<std::uint32_t> slots;
    std::vector<std::size_t> slotOffsets;
    std::size_t slotsPerMember = 0;
    // The relationship's parameters, every member's in turn; or, while every member's resolve as the first's (the same value, schedule,
    // live flag and control: one shared parameter, say), the first member's alone.
    std::vector<CompiledParameter> parameters;
    std::size_t parametersPerMember = 0;
    bool parametersShared = true;

    // One-ended conditions and crossings evaluated once per distinct node (recommendation 20), with fan-out tables to the members
    // sharing each node in plan order; two-ended conditions/crossings stay per member (`UINT32_MAX` in memberCondition/memberCrossing).
    struct UniqueTask {
        std::size_t reset = 0;
        std::size_t sampleMember = 0;
    };
    std::vector<UniqueTask> uniqueConditions;
    std::vector<std::uint32_t> memberCondition;
    std::vector<UniqueTask> uniqueCrossings;
    std::vector<std::uint32_t> memberCrossing;
    std::vector<std::uint32_t> crossingTargetStart;
    std::vector<std::uint32_t> crossingTargets;
    std::vector<std::uint32_t> conditionTargetStart;
    std::vector<std::uint32_t> conditionTargets;
    std::vector<std::uint32_t> perMemberNonCrossings;
    std::vector<std::uint32_t> perMemberCrossings;
    bool hasNonCrossings = false;

    std::size_t members() const noexcept { return memberIds.size(); }
    const CompiledParameter* parametersOf(std::size_t member) const noexcept { return parameters.data() + (parametersShared ? 0 : member * parametersPerMember); }
    const std::uint32_t* slotsOf(std::size_t member, std::size_t reset) const noexcept { return slots.data() + member * slotsPerMember + slotOffsets[reset]; }
};

struct NodeResets {
    std::vector<CompiledReset> resets;
    std::vector<ContributionTask> conditions;
    std::vector<ContributionTask> values;
    // Each reset's crossing's event function g = a - b (0 for a reset without one), and whether any reset has a crossing.
    std::vector<ContributionTask> crossings;
    bool hasCrossings = false;
    // The relationship arrays' resets (the plan's relationship resets only), after `resets`: array by array, member by member, each member's
    // in its definition's order, as the relationships the arrays stand for would list them.
    std::vector<ResetArray> arrays;
    // With arrays: the plan's state ids, names and owning node index by their place in its state vector, for a member's reset's state.
    std::vector<EntityId> stateIdAt;
    std::vector<std::string> stateNameAt;
    std::vector<std::uint32_t> stateNodeAt;

    // Where a reset is: array npos for resets[reset].
    struct Place {
        std::size_t array = static_cast<std::size_t>(-1);
        std::size_t member = 0;
        std::size_t reset = 0;
    };
    std::size_t size() const noexcept;
    Place place(std::size_t index) const;
    // A reset's entry, an array member's made for it.
    CompiledReset entry(std::size_t index) const;
    // A reset's entry, or an array member's template's (the same flags, crossing and kind for every member), without making one.
    const CompiledReset& kindAt(std::size_t index) const;
    int crossingAt(std::size_t index) const;
    std::size_t localStateAt(std::size_t index) const;
    std::size_t nodeAt(std::size_t index) const;
};

enum class ResetTaskKind { condition, value, crossing };
// Every reset's task of a kind (resets.size() of them, arrays' members included), each one `only` marks, from `localStates` (the plan's whole
// state vector for the relationships'); `out` resets.size() long, 0 for the others.
void evaluateAllResetTasks(const NodeResets& resets, ResetTaskKind kind, const StateValues& localStates, const EntityValues& liveParameterValues,
                           const std::vector<ParameterSchedule>& activeSchedules, double time, const std::vector<unsigned char>* only,
                           std::vector<double>& out);
// An array member's reset task evaluated: the template's program with the member's states and resolved parameters in its bindings' places.
double evaluateArrayResetTask(const ResetArray& array, std::size_t member, std::size_t reset, const ContributionTask& task, const StateValues& states,
                              const std::vector<double>& parameterValues, double time);
// An array member's parameters resolved, as resolveParameterValues resolves a task's.
void resolveArrayMemberParameters(const ResetArray& array, std::size_t member, const EntityValues& liveParameterValues,
                                  const std::vector<ParameterSchedule>& activeSchedules, double time, std::vector<double>& out);

// A reset's condition split into its crossing and its guard (docs/proposals/resetAtEvent.md, Addendum: crossing operators): `crossing` the
// RisesThrough, FallsThrough or Crosses comparison (null when there is none), `direction` +1, -1 or 2, `guard` the levels joined to it by
// And (True when none), or the whole condition when it has no crossing. `problem` names what is refused: "crossingPlacement" (a crossing under
// Or or Not, or deeper than the top level's And), "twoCrossings", "crossingChain" (a crossing of more than two sides); empty when none.
struct ResetCrossingSplit {
    const boost::property_tree::ptree* crossing = nullptr;
    int direction = 0;
    boost::property_tree::ptree guard;
    std::string problem;
};
ResetCrossingSplit splitResetCrossing(const boost::property_tree::ptree& condition);

// A crossing's side of zero, as Euler, node by node, reads it at each substep's end: 0 below, 1 above, 2 exactly on it, 3 not a number.
unsigned char crossingSide(double g);
// Whether a move from side `before` to side `after` is the crossing `direction` asks for: from below to at or above (+1), from above to at or
// below (-1), either (2); from exactly zero is never one (a value put on it by a jump, or at the start, has not crossed).
bool crossingFires(int direction, unsigned char before, unsigned char after);
// Each crossing's side for `localStates` (the node's own states, or the whole vector for a relationship's) at `time`, into `sides`.
void readResetCrossingSides(const NodeResets& resets, const StateValues& localStates, const EntityValues& liveParameterValues,
                            const std::vector<ParameterSchedule>& activeSchedules, double time, std::vector<unsigned char>& sides);

// Whether a relationship only resets (docs/proposals/resetAtEvent.md, stage 3): it has resets and no equation, program or several
// equations, as a collision between two bodies has; it adds no term.
bool relationshipResetsOnly(const boost::property_tree::ptree& edge);

// Each of `tasks` (a node's reset conditions or values) at `time`, reading the node's own states `localStates` and its parameters as they
// stand then, into `out`; only those `only` marks when it is given (the rest are left as they are). A value is not checked here: a reset
// whose new value is not finite is said by the caller, naming it.
void evaluateResetTasks(const std::vector<ContributionTask>& tasks, const StateValues& localStates, const EntityValues& liveParameterValues,
                        const std::vector<ParameterSchedule>& activeSchedules, double time, const std::vector<unsigned char>* only,
                        std::vector<double>& out);

// A node's resets at the end of one of its substeps under Euler, node by node (docs/proposals/resetAtEvent.md, Methods): `held` says
// whether each condition held when last read and is brought up to date; those that have become true fire, read `localStates` as they
// are, and set them, in rounds at the same instant. The firings are appended to `firings` (the reset's place in the node's list).
// Throws, naming the reset, after 100 rounds (resetsCascade) or at a value that is not finite (resetValueNotFinite).
struct ResetFiringRecord {
    double time = 0;
    std::size_t reset = 0;
    std::size_t round = 0;
    double before = 0;
    double after = 0;
    // Not a firing but the note that two resets of one state fired at `time`: `reset` was taken (the first listed), `dropped` was not.
    bool conflict = false;
    std::size_t dropped = 0;
    // Not a firing but the note that kicks were added together (docs/proposals/resetAtEvent.md, Additive kicks): `kicks` added at once to
    // `reset`'s state at `time`, the first time it happened, and on how many state-instants it did (`kickInstants`).
    std::size_t kicks = 0;
    std::size_t kickInstants = 0;
};
// `sides`, when given, are each crossing's side of zero at the last substep's end after its resets: a crossing in the stated direction since
// then fires (along the flow), and `sides` is brought up to date after this instant's resets. Without it no crossing fires (a jump, the
// global step's instant).
bool applyNodeResets(const NodeResets& resets, StateValues& localStates, const EntityValues& liveParameterValues,
                     const std::vector<ParameterSchedule>& activeSchedules, double time, std::vector<unsigned char>& held,
                     std::vector<ResetFiringRecord>& firings, std::vector<unsigned char>* sides = nullptr);
// Whether each of a node's reset conditions holds at `time` for `localStates`, into `held` (1 or 0).
void readNodeResetConditions(const NodeResets& resets, const StateValues& localStates, const EntityValues& liveParameterValues,
                             const std::vector<ParameterSchedule>& activeSchedules, double time, std::vector<unsigned char>& held);
// The run stopped because resets set each other without end at one instant, or a reset's new value was not a finite number: the message,
// in words, naming the reset.
[[noreturn]] void throwResetsCascade(const CompiledReset& reset, double time, std::size_t rounds);
[[noreturn]] void throwResetValueNotFinite(const CompiledReset& reset, double time);

// An algebraic relationship: an edge whose equations set states of its two endpoints (rather than
// adding a rate to one), with named intermediate quantities (definitions) its equations may share.
// See docs/projectSchema.md. Every state is read from the plan's whole state vector: all algebraic
// relationships are evaluated together at each synchronization instant, in dependency order, so a
// chain of them across many nodes settles within the instant.
struct AlgebraicRelationship {
    EntityId edgeId = 0;
    // States (source synchronizationSnapshot, valueIndex the plan's index), parameters and time.
    std::vector<CompiledBinding> bindings;
    // Per binding: the state's index in the plan's states, read as it stands when an equation reads it; or none (the
    // largest size_t) for a parameter or the time, resolved once for the instant.
    std::vector<std::size_t> stateReads;
    std::vector<CompiledParameter> parameters;
    // Each reads the bindings (symbols 0 .. bindings.size() - 1) and earlier definitions (symbol
    // bindings.size() + k for definition k).
    std::vector<CompiledExpression> definitions;
    // Each definition's program, built once the plan is compiled.
    std::vector<ExpressionProgram> definitionPrograms;
    // The definitions each definition reads whatever its choices (Which) take: all but those read only in a choice's
    // values or later conditions. The others are worked out only if the branch reading them is taken.
    std::vector<std::vector<std::size_t>> unconditionalDefinitions;
};

// One equation of an algebraic relationship: its value is added to its state, which every
// algebraic relationship writing it sums (and nothing else writes).
struct AlgebraicOutput {
    std::size_t relationship = 0;
    EntityId outputStateId = 0;
    std::size_t outputStateIndex = std::numeric_limits<std::size_t>::max();
    CompiledExpression expression;
    // The expression's program, built once the plan is compiled.
    ExpressionProgram program;
    // The definitions it needs whatever its choices take, directly or through other definitions, in ascending order:
    // worked out before it. The rest are worked out when a branch taken reads them, and not at all otherwise.
    std::vector<std::size_t> eagerDefinitions;
};

// One term of the update phase: something that sets an Update state.
enum class UpdateStepKind {
    relationshipOutput, // plan.algebraicOutputs[index]
    ownTerm,            // plan.nodes[node].algebraicTasks[index]
    valueTerm,          // plan.nodes[node].valueTerms[index]
    programOutput       // plan.nodes[node].nodeProvider->outputs[index], of a node program that settles
};

struct UpdateStep {
    UpdateStepKind kind = UpdateStepKind::relationshipOutput;
    std::size_t node = 0;
    std::size_t index = 0;
    // The state it adds its value to, and the states it reads (those its equation uses; every one a program binds) among those the
    // update phase or a node program sets.
    std::size_t writes = 0;
    std::vector<std::size_t> reads;
};

// Steps that settle together: one step in no cycle, worked out once; or the steps of a ring (a strongly connected set),
// swept together -- every sweep reading only the previous sweep's values -- until nothing changes or `limit` sweeps.
// A ring one of whose nodes asks to solve its rings at once (`solve`, docs/proposals/algebraicConstraints.md, Settled Updates solved by
// Newton) is a Newton block on u - F(u) = 0 over its states instead, once a step at the update instant as a swept ring is.
struct SettleGroup {
    std::vector<std::size_t> steps;
    bool ring = false;
    std::size_t limit = 1000;
    bool solve = false;
};

struct RelationshipArrayInfo {
    EntityId id = 0;
    std::string name;
};

// A fitted part's range check (docs/proposals/fittedParts.md, recommendation 3): each varied input as it is read (a state's place in
// the plan's states, a parameter, the time or a fixed value) and converted into the port's unit, with the range it was fitted over.
struct CompiledFittedRangeInput {
    std::string key;
    enum class Source { state, time, parameter, value } source = Source::state;
    std::size_t stateIndex = 0;
    CompiledParameter parameter;
    double value = 0;
    double scale = 1;
    double offset = 0;
    double minimum = 0;
    double maximum = 0;
};
struct CompiledFittedRange {
    EntityId ownerId = 0;
    // "node", "part" or "relationship".
    std::string ownerKind;
    std::string ownerName;
    enum class Policy { warn, stop, refuse } policy = Policy::warn;
    std::vector<CompiledFittedRangeInput> inputs;
};
// An input of a fitted part found outside its range: which range and input, and its value in the port's unit.
struct FittedRangeExcursion {
    std::size_t range = 0;
    std::size_t input = 0;
    double value = 0;
};

struct ExecutionPlan {
    std::vector<AlgebraicRelationship> algebraicRelationships;
    // A relationship's several equations, each setting an Update state; where they form no ring, in an order in which
    // every output setting a state comes before any output reading it.
    std::vector<AlgebraicOutput> algebraicOutputs;
    // Every state the update phase sets, each the sum of the steps setting it.
    std::vector<std::size_t> algebraicStateIndexes;
    // The update phase (docs/proposals/ratesAndUpdates.md, applyUpdates): every term setting an Update state; those of
    // nodes worked out once per step, from the values at the step's start; and those of settling nodes, in groups in
    // dependency order.
    std::vector<UpdateStep> updateSteps;
    std::vector<std::size_t> oncePerStepSteps;
    std::vector<SettleGroup> settleGroups;
    // The states the settling steps set.
    std::vector<std::size_t> settleStateIndexes;
    StateValues initialStates;
    std::unordered_map<EntityId, EntityId> stateNodes;
    std::unordered_map<EntityId, std::size_t> stateIndexes;
    std::vector<EntityId> stateIds;
    std::vector<std::uint32_t> stateNodeIndexes;
    // Euler, node by node (recommendation 20): the one-ended relationship-array terms that read only other nodes' states, as their global
    // step's start left them, and no time or scheduled parameter, so they hold through the step: each evaluated once a step, reading the
    // whole vector, for every term of every node it stands for (their sharedTermSlot, in the plan's nodes).
    std::vector<ContributionTask> stepSharedTerms;
    std::vector<NodeExecutionPlan> nodes;
    std::vector<std::size_t> taskSubmissionOrder;
    // The relationships' resets (docs/proposals/resetAtEvent.md, stage 3), in the order of the relationships and, in each, as it lists
    // them: a collision setting both ends at one condition, or a condition watching another node. Null for a model with none.
    std::shared_ptr<const NodeResets> relationshipResets;
    // The fitted parts in use with a range to check, each read as its equations (docs/proposals/fittedParts.md).
    std::vector<CompiledFittedRange> fittedRanges;
    // The nodes with events that work values out at the stages (NodeProviderOutputBinding::stageValue), in the order they are evaluated
    // (stageValueOrder); empty for a model with none, which then runs exactly as it did.
    std::vector<std::size_t> stageValueNodes;
    // When those outputs form a ring (docs/proposals/algebraicConstraints.md, Loops between Model Exchange FMUs): the instant system that
    // solves it, by Newton (applyInstantSystem). Null for every model without one, which then takes applyStageValues as it always has.
    std::shared_ptr<InstantSystem> instantSystem;
    // The values fitted node programs in the current format set at the start of a fresh run, each an equation reading the plan's states.
    std::vector<ContributionTask> fittedStartTasks;
    std::vector<RelationshipArrayInfo> relationshipArrays;
    // Per-state absolute tolerances (numerics.absoluteTolerance) and ring state labels, captured at plan compile time so
    // simulations of chunked models never need the full document tree.
    bool hasCompiledAbsoluteTolerances = false;
    std::vector<std::pair<EntityId, std::string>> stateAbsoluteToleranceTexts;
    std::unordered_map<EntityId, std::string> stateRingLabels;
    // The algebraic states (kind "algebraic"), as plan indexes in state order; empty for every model without one.
    std::vector<std::size_t> constraintStates;
    // Per node (by id), the parts reaching its algebraic states: its own part and each relationship's term into one, bindings as for a
    // contribution of that node. Never integrated: each state's parts sum to its residual, which the instant system keeps at zero wherever
    // stage values are worked out (applyInstantSystem). Held here, not in NodeExecutionPlan, so that the nodes every step reads keep their
    // size and layout (models without algebraic states run exactly as fast as before).
    std::unordered_map<EntityId, std::vector<ContributionTask>> residualTasks;
    // Conditions (docs/proposals/algebraicConstraints.md, Conditions and found states; engine/include/conditionPlan.hpp): per plan state a
    // condition's residual is kept on (a found state the matching gives it), the condition's name in words ("Coupler rod's length condition"),
    // so a message about that residual names the condition. Empty for every model without conditions.
    std::unordered_map<std::size_t, std::string> conditionLabels;
    // Index reduction (engine/include/indexReduction.hpp, stage 7): the derived conditions the Rate states are projected onto, when an
    // equation reaching no unknown was differentiated until it did. Null for every model without one, which then runs as it did.
    std::shared_ptr<const IndexReduction> indexReduction;
    // The Rate states marked starts near (initialValueFixed: false), as plan indexes: the start may move them onto the derived conditions.
    std::vector<std::size_t> startsNear;
};

struct EvaluatedContribution {
    std::size_t sequence = 0;
    std::size_t outputStateIndex = 0;
    double value = 0;
};

// Whether anything is worked out at the instant from the Rate states: nodes with events' outputs at the stages, or an instant system
// (a ring of them, or algebraic states). False for nearly every model, which then takes none of these paths.
inline bool hasInstantValues(const ExecutionPlan& plan) noexcept { return !plan.stageValueNodes.empty() || plan.instantSystem != nullptr; }

ExecutionPlan compileExecutionPlan(const boost::property_tree::ptree& document);
ExecutionPlan compileExecutionPlan(const ModelSource& source);

std::vector<std::size_t> planTaskSubmissionOrder(const std::vector<NodeExecutionPlan>& nodes);

// The parts recorded with each result sample (docs/proposals/unifiedEntityEditors.md, decision 11): what each term written as an
// equation -- a node's own source term, or a relationship's term at one end -- adds to a Rate state or gives an Update state.
// A relationship's term at the far end of a bidirectional relationship is its own part, negated. A term written as a program
// is not recorded: working it out again would run the program again, which may keep state of its own.
struct RecordedPart {
    EntityId sourceId = 0;
    EntityId stateId = 0;
    bool negated = false;
};

// Above this many parts from relationship-array members in total, array members' parts are left out of results unless requested.
inline constexpr std::size_t arrayPartsThreshold = 10000;

// Every recorded part, in the order evaluateRecordedParts gives their values: node by node, its Rate terms, then the
// relationship terms into its Update states, then its own Update terms. Arrays in `omittedArrayIds` are left out while
// remaining arrays', ordinary relationships' and nodes' own parts stay as today.
std::vector<RecordedPart> recordedParts(const ExecutionPlan& plan, const std::unordered_set<EntityId>& omittedArrayIds = {});

// The relationship arrays whose parts are left out when `recordArrayParts` is false: when total array parts exceed
// `arrayPartsThreshold`, arrays are omitted largest-first (ties broken deterministically by id) until the remaining arrays' parts
// total at most `arrayPartsThreshold`.
std::vector<RelationshipArrayInfo> omittedArrayParts(const ExecutionPlan& plan, bool recordArrayParts = false);

// Each recorded part's value from the states of one sample (plan order) and the parameters as they stand at its time. Pure:
// it changes nothing the run reads, so recording never changes a run's numbers. A part that cannot be worked out is NaN.
std::vector<double> evaluateRecordedParts(const ExecutionPlan& plan, const StateValues& states, const EntityValues& liveParameterValues,
                                          const std::vector<ParameterSchedule>& activeSchedules, double simulationTime,
                                          const std::unordered_set<EntityId>& omittedArrayIds = {});

// localStates is only ever read here -- but a nodeProvider output with setsValue needs to write its
// target state directly (see NodeProviderOutputBinding::setsValue), exactly like
// applyAlgebraicTasks does. Rather than taking localStates by mutable reference (which would force
// every caller, including every existing test, to supply a named lvalue instead of a plain
// brace-init StateValues), such a write is appended to algebraicNodeProviderWrites instead -- a
// caller-supplied out-parameter, nullptr by default -- as a (stateIndex, value) pair for the caller
// to apply once this call returns, exactly how integrateNode already applies the derivatives it
// gets back from reduceContributions. A setsValue nodeProvider output encountered with a null
// algebraicNodeProviderWrites throws rather than silently discarding the write.
std::vector<EvaluatedContribution> evaluateContributionTasks(
    const NodeExecutionPlan& node,
    const StateValues& localStates,
    const StateValues& synchronizationSnapshot,
    const NodeParameterValues& parameterValues,
    double simulationTime = 0,
    double stepSize = 0,
    ProviderEvaluator* providerEvaluator = nullptr,
    std::vector<std::pair<std::size_t, double>>* algebraicNodeProviderWrites = nullptr,
    const std::vector<double>* nodeProviderParameterValues = nullptr,
    const std::vector<double>* latches = nullptr);
// evaluateContributionTasks into `evaluated` (cleared first), with `symbolsByTask` as reusable scratch: for a hot loop that calls it
// again and again, so neither is allocated afresh each time. The same values in the same order.
void evaluateContributionTasksInto(
    const NodeExecutionPlan& node,
    const StateValues& localStates,
    const StateValues& synchronizationSnapshot,
    const NodeParameterValues& parameterValues,
    double simulationTime,
    double stepSize,
    ProviderEvaluator* providerEvaluator,
    std::vector<std::pair<std::size_t, double>>* algebraicNodeProviderWrites,
    const std::vector<double>* nodeProviderParameterValues,
    const std::vector<double>* latches,
    std::vector<EvaluatedContribution>& evaluated,
    std::vector<std::vector<double>>& symbolsByTask,
    const std::vector<double>* sharedTermValues = nullptr);

// A node's stage terms compiled for the whole-model stage loop, where the same small terms are evaluated for every node at every stage
// and the bookkeeping around each (gathering its symbols into a vector, recording its value, sorting and reducing the records) cost
// more than its arithmetic. Each term's program reads its symbols straight from where they live -- a state from the stage's vector of
// every state, a parameter from its resolved values, the time, a latch -- and the values are summed per state in the order
// reduceContributions sums them, the first setting the sum and the rest adding to it, so the derivatives are the same to the bit.
// Compiled only for a node whose stage terms are all equations with programs (no program terms, no node provider).

// What a kernel runs of a term's program: its instructions with each symbol read as what it is (a state of the plan, one of the term's
// parameters, the time or a latch), and the commonest pairs of a read and an operation made one instruction, so a value is found and
// used with one dispatch rather than three. Each does the operations its instructions did, with the same operands in the same order:
// `addState i` is stack top + states[i], as `state i; add` was, and `subtractState i` is stack top + (-states[i]), as `state i; negate;
// add` was, so the value is the same to the bit.
enum class KernelCode : std::uint8_t {
    literal, state, parameter, time, latch,
    addLiteral, addState, addParameter, subtractLiteral, subtractState, subtractParameter,
    multiplyLiteral, multiplyState, multiplyParameter, divideLiteral, divideState, divideParameter,
    add, multiply, negate, divide, power, squareRoot, absolute, exponential, logarithm, sine, cosine, tangent, arcsine, arccosine,
    arctangent, arctangent2, hyperbolicTangent, hyperbolicSine, hyperbolicCosine, inverseHyperbolicSine, inverseHyperbolicCosine,
    inverseHyperbolicTangent, sign, floor, ceiling, errorFunction, minimum, maximum, compare, logicalNot, jump, jumpIfZero, jumpIfNonzero,
    pop, fail
};

struct KernelInstruction {
    KernelCode code = KernelCode::literal;
    std::uint32_t index = 0;
    double value = 0;
};

struct NodeStageKernel {
    enum class Source : std::uint8_t { state, parameter, time, latch };
    // Where one symbol of a term is read: the plan's index of a state, the term's parameter index, or the latch slot.
    struct Input {
        Source source = Source::state;
        std::uint32_t index = 0;
    };
    // Each term, in the node's task order: where its symbols start in `inputs` (one per binding, then one per latch slot).
    std::vector<std::uint32_t> firstInput;
    std::vector<Input> inputs;
    // The sums, in reduceContributions' order (by sequence, stable): the term, the derivative it adds to, and whether it is that
    // derivative's first term.
    struct Sum {
        std::uint32_t term = 0;
        std::uint32_t slot = 0;
        bool first = false;
    };
    std::vector<Sum> sums;
    // Each derivative's state (the node's own index), in the order reduceContributions lists them.
    std::vector<std::size_t> outputStates;
    std::vector<std::uint32_t> sharedTermSlots;
    // Each term's program and sign, copied here so that a stage reads only the kernel: the terms' own tasks are several hundred bytes
    // each, with the program, the sign and the parameters lines apart, and in a large model every stage read them all from memory.
    struct Term {
        std::uint32_t firstInstruction = 0;
        std::uint32_t instructionCount = 0;
        std::uint32_t depth = 0;
        bool negate = false;
        // The term's program as the kernel runs it (KernelInstruction): from firstStep, stepCount of them in `steps`.
        std::uint32_t firstStep = 0;
        std::uint32_t stepCount = 0;
    };
    std::vector<Term> terms;
    // The terms' programs as compiled (batching groups terms by them), and as the kernel runs them.
    std::vector<ExpressionInstruction> instructions;
    std::vector<KernelInstruction> steps;
    bool hasParameters = false;
    bool readsLatches = false;
    bool readsSharedTerms = false;
    // When no term's parameter has a schedule: each term's parameters' values, as resolveParameterValuesInto gives them while no value
    // is live and no schedule active, worked out once (plainParameters set); a stage then reads them rather than resolving them again.
    bool plainParameters = false;
    NodeParameterValues plainParameterValues;
};
// The kernel of a node's stage terms, or none when one of them is not an equation with a program, a binding or symbol is out of range
// (the general path then reports it), or the node has a provider. `stateCount` is the number of states in the plan.
std::optional<NodeStageKernel> compileNodeStageKernel(const NodeExecutionPlan& stage, std::size_t stateCount);
// The node's derivatives at a stage by its kernel, into `derivatives` (reusing its storage); `parameters` as resolveParameterValues
// resolves them for the stage's terms (read only when the kernel has parameters), `latches` the switching conditions' latches (only
// when it reads them). Returns the number of terms evaluated. The same derivatives as evaluateContributionTasks then
// reduceContributions, and the same error for a term whose value is not finite.
std::size_t evaluateNodeStageKernel(const NodeStageKernel& kernel, const NodeExecutionPlan& stage, const StateValues& stageStates,
                                    const NodeParameterValues& parameters, double stageTime, const std::vector<double>* latches,
                                    std::vector<std::pair<std::size_t, double>>& derivatives,
                                    const std::vector<double>* sharedTermValues = nullptr,
                                    std::vector<double>* termValues = nullptr);

// Stage terms of many nodes whose programs are the same, evaluated together: each instruction is dispatched once for all the members
// rather than once a term, and each member's value comes from the same operations in the same order as runInstructions gives it, so
// it is the same value to the last bit. A member's value is its term's contribution before its sign and its check, which the node's
// kernel applies as it does to any term it is given (its sharedTermSlots). Only a straight-line program qualifies (no jumps, no
// failures) reading states, parameters or the time, never latches.
struct TermBatch {
    // The program, its symbols numbered by input: input k is `sources[k]`, read for member m from `states[column[k] * members + m]`
    // (a plan state index), `parameters[column[k] * members + m]`, or the stage's time. A number the members' programs differ in is
    // read from `constants[index * members + m]`, its literal's index; one they all have is its literal's value (index most).
    std::vector<ExpressionInstruction> instructions;
    std::size_t depth = 0;
    std::vector<NodeStageKernel::Source> sources;
    std::vector<std::uint32_t> column;
    std::vector<std::uint32_t> states;
    std::vector<CompiledParameter> parameters;
    // When no member's parameter has a schedule: each parameter's value, laid out as `parameters`, read while no value is live and no
    // schedule active (resolveParameterValuesInto's shortcut); else empty.
    std::vector<double> parameterValues;
    std::vector<double> constants;
    std::size_t members = 0;
    // Where member m's value goes in the stage's shared values: firstSlot + m.
    std::uint32_t firstSlot = 0;
};
// Whether a term's program can be evaluated in a batch: straight-line, with every symbol one of its inputs.
bool batchableProgram(const ExpressionInstruction* instructions, std::size_t count, std::size_t inputs);
// Every member's value at a stage into `values[0, batch.members)`: states from `stageStates`, parameters resolved as
// resolveParameterValuesInto resolves them.
void evaluateTermBatch(const TermBatch& batch, const StateValues& stageStates, const EntityValues& liveParameterValues,
                       const std::vector<ParameterSchedule>& activeSchedules, double stageTime, double* values);

// Canonical key for one-ended array tasks (one task, or a switching function's left and right sides) reading states of at most one
// distinct node; empty optional when states from two or more distinct nodes are read. `stateSlotForBinding` returns the plan state
// index for a state binding at `(taskIndex, bindingIndex)`.
std::optional<std::string> oneEndedTaskKey(
    const std::vector<const ContributionTask*>& tasks,
    const std::vector<std::vector<std::uint32_t>>& stateSlotsPerTask,
    const std::vector<const CompiledParameter*>& parametersPerTask,
    const std::vector<std::uint32_t>& stateNodeIndexes,
    std::uint64_t extraTag = 0);

// An expression as a program (ExpressionProgram), its symbols already bound: as the plan compiles every equation's.
// A MathJSON expression compiled with each symbol read from its place in `symbols` (an unknown one throws), for evaluating an equation
// outside a model: a fitted table's candidates (tableFit.cpp).
CompiledExpression compileNamedExpression(const boost::property_tree::ptree& mathJson, const std::vector<std::string>& symbols);
ExpressionProgram compileExpressionProgram(const CompiledExpression& expression);
// Its value at `symbols` (one per symbol index), as a task's expression is evaluated: the program when it has one, else the tree.
double evaluateExpressionProgram(const CompiledExpression& expression, const ExpressionProgram& program, const std::vector<double>& symbols);

// The values of a computational-node provider's parameters (NodeProviderTask::parameters) at
// simulationTime, resolved as every other parameter is: live overrides, recorded interventions and
// stored schedules first, else the shared parameter's value.
std::vector<double> resolveNodeProviderParameterValues(const NodeProviderTask& task, const EntityValues& liveParameterValues,
                                                       const std::vector<ParameterSchedule>& activeSchedules = {}, double simulationTime = 0);

// activeSchedules/simulationTime default to {}/0 so every existing call site (mostly tests
// exercising a single substep in isolation) keeps its previous flat-override-only behavior
// unchanged -- an empty schedule list can never match, so resolution falls through exactly as
// before. Only simulationRunner.cpp's main loop (via integrateNode) passes real schedules.
// Every varied input of the plan's fitted parts outside its range at this instant, the states being the plan's whole state vector.
std::vector<FittedRangeExcursion> fittedRangeExcursions(const ExecutionPlan& plan, const std::vector<double>& states, const EntityValues& liveParameterValues,
                                                         const std::vector<ParameterSchedule>& activeSchedules, double simulationTime);
// Sets the states the plan's fitted node programs set at the start of a fresh run; whether it set any.
bool applyFittedStartValues(const ExecutionPlan& plan, std::vector<double>& states, const EntityValues& liveParameterValues,
                            const std::vector<ParameterSchedule>& activeSchedules, double simulationTime);
// The sentence for an excursion: the input, the part, its value and its range, in the port's unit.
std::string fittedRangeExcursionText(const ExecutionPlan& plan, const FittedRangeExcursion& excursion, double simulationTime);

NodeParameterValues resolveParameterValues(const NodeExecutionPlan& node, const EntityValues& liveParameterValues,
                                            const std::vector<ParameterSchedule>& activeSchedules = {}, double simulationTime = 0);
// Shared by evaluateContributionTasks (indexed by position in node.contributions) and
// applyAlgebraicTasks (indexed by position in node.algebraicTasks) -- two structurally separate
// lists, so each needs its own resolved-values vector rather than sharing one keyed by a single
// shared index space.
NodeParameterValues resolveParameterValues(const std::vector<ContributionTask>& tasks, const EntityValues& liveParameterValues,
                                            const std::vector<ParameterSchedule>& activeSchedules = {}, double simulationTime = 0);

std::vector<std::pair<std::size_t, double>> reduceContributions(
    std::vector<EvaluatedContribution> contributions);
// reduceContributions into `derivatives`, reusing its storage; `contributions` is sorted in place.
void reduceContributionsInto(std::vector<EvaluatedContribution>& contributions, std::vector<std::pair<std::size_t, double>>& derivatives);
// resolveParameterValues into `resolved`, reusing the storage it already has. It may keep more entries than `tasks` has; only the
// first tasks.size() are meaningful.
void resolveParameterValuesInto(const std::vector<ContributionTask>& tasks, const EntityValues& liveParameterValues,
                                const std::vector<ParameterSchedule>& activeSchedules, double simulationTime, NodeParameterValues& resolved);

// A node's own value terms (NodeExecutionPlan::algebraicTasks) worked out from localStates alone, as stability analysis
// and settleAlgebraicStates use them: sets each state the tasks set to zero, then recomputes each task in the given
// order and adds its value -- several terms setting one state sum -- never divided by stepSize. The run itself works
// these out in the update phase (applyUpdates). Because each write lands in the same localStates array
// every later algebraic task and every ordinary (differential) contribution in this same substep
// reads from, this composes with any solver: there is no derivative or stepSize-dependent
// arithmetic here at all, unlike the Euler-specific pseudo-derivative trick this replaces. Always
// intra-node (see compileExecutionPlan's dependency-ordering comment) -- takes no
// synchronizationSnapshot because a source term's bindings are never cross-node. `evaluationTime` is
// the instant localStates represent: the value is g(x, t) at one instant, so it always agrees with
// the states it is stored beside. stepSize is only passed on to a programmable term's provider.
void applyAlgebraicTasks(const std::vector<ContributionTask>& algebraicTasks, StateValues& localStates,
                         const NodeParameterValues& parameterValues, double evaluationTime, double stepSize,
                         ProviderEvaluator* providerEvaluator);

// A node with events' event update's new states (NodeEventResult, when its states changed), each passed to `write` as (the node's local
// state index, value); whether there were any.
bool writeNodeEventStates(const NodeProviderTask& task, const NodeEventResult& result, const std::function<void(std::size_t, double)>& write);
// Under Euler, node by node, a node with events at the end of a substep (konjugate::sdk::v1::NodeWithEvents::substepEnd), its inputs read
// from `localStates` and the snapshot; its states set anew in `localStates` when the event changed them. Whether it did.
bool nodeEventsAtSubstepEnd(const NodeExecutionPlan& node, StateValues& localStates, const StateValues& snapshot, const EntityValues& liveParameterValues,
                            const std::vector<ParameterSchedule>& activeSchedules, double time, ProviderEvaluator* providerEvaluator);

struct NodeIntegrationResult {
    StateValues states;
    std::uint64_t computeNanoseconds = 0;
    // The node's resets applied at its substeps' ends (docs/proposals/resetAtEvent.md), in order; empty for a node with none.
    std::vector<ResetFiringRecord> resets;
    // The node's states just before its last substep's resets, when they fired there (empty otherwise): a relationship's crossing reads
    // its sign at the global step's end before that instant's resets (docs/proposals/resetAtEvent.md, Addendum: crossing operators).
    StateValues beforeResets;
};

// Owns one node's full substep loop for one global step: seeds localStates from the frozen
// synchronizationSnapshot, then per substep applies algebraic tasks (recomputed fresh, see above)
// before evaluating and Euler-integrating the node's ordinary differential contributions. Shared
// verbatim by the serial/thread-pool backend (simulationRunner.cpp) and the partitioned backend
// (partitionRuntime.cpp, which wraps this with its own node index) so the two can never silently
// diverge on this logic.
// activeSchedules defaults to {} (no effect on callers that pass none). Every backend passes the
// run's active schedules: the partitioned one hands them to each partition worker
// (partitionRuntime.cpp), so an intervention applies whichever backend a run is given.
NodeIntegrationResult integrateNode(const NodeExecutionPlan& node,
                                    const StateValues& synchronizationSnapshot,
                                    const EntityValues& liveParameterValues,
                                    double simulationTime,
                                    double synchronizationStep,
                                    ProviderEvaluator* providerEvaluator = nullptr,
                                    const std::vector<ParameterSchedule>& activeSchedules = {},
                                    double synchronizationEndTime = std::numeric_limits<double>::quiet_NaN(),
                                    bool timeNode = true,
                                    const std::vector<double>* stepSharedValues = nullptr);
// integrateNode into a result the caller keeps: its vectors are reused, so a node integrated every step allocates nothing for them once
// they have grown. The same values, to the bit.
void integrateNodeInto(const NodeExecutionPlan& node, const StateValues& synchronizationSnapshot, const EntityValues& liveParameterValues,
                       double simulationTime, double synchronizationStep, ProviderEvaluator* providerEvaluator,
                       const std::vector<ParameterSchedule>& activeSchedules, double synchronizationEndTime, bool timeNode,
                       const std::vector<double>* stepSharedValues, NodeIntegrationResult& result,
                       const std::function<void(double, StateValues&)>* afterSubstep = nullptr);
// Whether node `index` has blocks of algebraic states of its own, solved again at its substeps (docs/proposals/algebraicConstraints.md, Per
// method), and the call integrateNodeInto then makes at the start of each substep after the first (solveNodeBlocks): false for nearly every
// model, which passes none.
bool solvesAtSubsteps(const ExecutionPlan& plan, std::size_t index);
// The plan's stepSharedTerms (or any such terms) evaluated from the whole vector `states`, into `values`: what each stands for reads.
void evaluateSharedTerms(const std::vector<ContributionTask>& terms, const StateValues& states, const EntityValues& liveParameterValues,
                         const std::vector<ParameterSchedule>& activeSchedules, double time, const std::vector<double>* latches,
                         std::vector<double>& values);
// Without `timeNode`, integrateNode leaves computeNanoseconds 0: a caller integrating the nodes one after another times them together
// and shares the time (shareMeasuredTime), since reading the clock around every node cost a large part of a run of small nodes.

// A measured time, `total`, shared among the entries `included` marks, in proportion to `weights` (equally when every included weight
// is 0), into `shares`; an entry not included keeps its share. The shares of the included entries add up to `total` exactly, the
// rounding spread over them. The total stays a measurement; each share is an estimate.
void shareMeasuredTime(const std::vector<std::uint64_t>& weights, const std::vector<bool>& included, std::uint64_t total,
                       std::vector<std::uint64_t>& shares);

// What one run of the update phase did: how many relationship definitions it worked out (each at most once per
// sweep, and only if an equation needed it), and how many rings stopped at their limit without settling.
// A ring of settling Updates that reached its limit still changing: which of `settleGroups` it is, the state that changed
// most in its last sweep, and by how much.
// For a ring solved by Newton (SettleGroup::solve) that did not converge within its limit: the state whose last correction was largest,
// and that correction (`solved` true; `singular` when its matrix could not be factorised).
struct UnsettledRing {
    std::size_t group = 0;
    std::size_t stateIndex = 0;
    double change = 0;
    bool solved = false;
    bool singular = false;
};

struct UpdateOutcome {
    std::size_t definitionsWorked = 0;
    std::size_t ringsUnsettled = 0;
    std::vector<UnsettledRing> unsettledRings;
};

// What the rings solved by Newton did over a run: solves and Newton iterations (each one evaluation of the ring and of its Jacobian's
// columns), summed by applyUpdates when it is given them.
struct UpdateRingStatistics {
    std::uint64_t solves = 0;
    std::uint64_t iterations = 0;
};

// The update phase (docs/proposals/ratesAndUpdates.md). `states` holds every Rate state as the step left it and every
// Update state as it was at the step's start; on return every Update state holds its new value.
// - After a step (`afterStep`): every Update of a node worked out once per step reads `states` as given -- Rate states
//   at the step's end, Update states at its start, the time `simulationTime` (the step's end) -- and all are set at
//   once, so their order never matters. Then the settling nodes' Updates, in groups in dependency order, each reading
//   the latest values: a group of one step once, a ring swept until nothing changes or its limit.
// - Settling at an instant (`afterStep` false: a run's start, a resume, a parameter set): only the settling nodes'
//   Updates are worked out, from `states` as they stand; an Update worked out once per step keeps its value.
// stepSize and providerEvaluator are only passed on to programs.
UpdateOutcome applyUpdates(const ExecutionPlan& plan, StateValues& states, const EntityValues& liveParameterValues,
                           const std::vector<ParameterSchedule>& activeSchedules, double simulationTime, bool afterStep,
                           double stepSize = 0, ProviderEvaluator* providerEvaluator = nullptr, UpdateRingStatistics* ringStatistics = nullptr);

// Settles the settling nodes' Updates at simulationTime, from `states` as they stand (applyUpdates, not after a step).
// Returns how many relationship definitions were worked out.
std::size_t evaluateAlgebraicRelationships(const ExecutionPlan& plan, StateValues& states, const EntityValues& liveParameterValues,
                                    const std::vector<ParameterSchedule>& activeSchedules, double simulationTime,
                                    double stepSize = 0, ProviderEvaluator* providerEvaluator = nullptr);

// The values of a task's parameters at `time`, resolved as every parameter is: live overrides, recorded interventions and stored
// schedules first, else the parameter's own value.
std::vector<double> resolveTaskParameterValues(const std::vector<CompiledParameter>& parameters, const EntityValues& liveParameterValues,
                                               const std::vector<ParameterSchedule>& activeSchedules, double time);

// The inputs of a program's bindings, in binding order: local states, the snapshot, resolved parameter values (one list per task, as
// resolveParameterValues gives them) and the time.
std::vector<double> programInputs(const std::vector<CompiledBinding>& bindings, const StateValues& localStates, const StateValues& snapshot,
                                  const std::vector<double>& parameterValues, double time);

// advance() for every version 2 program of `node` with memory and no clock, after one of its substeps under Euler node by node: its
// inputs read from `localStates` (the node's states at the substep's end) and `snapshot`, its parameters at `time` (the substep's end).
void advanceNodePrograms(const NodeExecutionPlan& node, const StateValues& localStates, const StateValues& snapshot,
                         const EntityValues& liveParameterValues, const std::vector<ParameterSchedule>& activeSchedules, double time,
                         double size, ProviderEvaluator* providerEvaluator);

// Which programs advancePlanPrograms advances: every one but the node programs that settle, or only those.
enum class AdvancedPrograms { others, settling };

// advance() for version 2 programs of the whole plan at `time`, reading `states`: `clocked` false, every program with memory and no
// clock whose node `include` says (after an accepted whole-model step of `size`; every node when `include` is empty); `clocked` true,
// every program whose clock ticks at `time` (with its period as the step). Ticks fall at whole multiples of a clock's period.
void advancePlanPrograms(const ExecutionPlan& plan, const StateValues& states, const EntityValues& liveParameterValues,
                         const std::vector<ParameterSchedule>& activeSchedules, double time, double size, bool clocked,
                         ProviderEvaluator* providerEvaluator, const std::vector<unsigned char>& include = {},
                         AdvancedPrograms which = AdvancedPrograms::others);

// Whether `time` is a tick of a clock of `period`: a whole multiple of it.
bool clockTicksAt(double period, double time) noexcept;

// The update instant for version 2 node programs' outputs into Update states: each such program evaluated at `time` from `readStates`
// (every state as the update phase reads it), its outputs written into `states`.
void applyProgramUpdates(const ExecutionPlan& plan, const StateValues& readStates, StateValues& states, const EntityValues& liveParameterValues,
                         const std::vector<ParameterSchedule>& activeSchedules, double time, ProviderEvaluator* providerEvaluator);
// Whether any node has a version 2 program with outputs into Update states that do not settle.
bool planHasProgramUpdates(const ExecutionPlan& plan);
// The start of a fresh run: each C++ node program (version 1) that gives outputs before its first step (an imported FMU, once
// initialized at `time`; NodeProvider::initialOutputs) has its value-setting outputs written into `states`, its inputs read from
// them. True when any was written.
bool applyInitialNodeOutputs(const ExecutionPlan& plan, StateValues& states, const EntityValues& liveParameterValues,
                             const std::vector<ParameterSchedule>& activeSchedules, double time, ProviderEvaluator* providerEvaluator);

// Nodes with events' outputs worked out at the stages (docs/proposals/modelExchange.md, Q1): the nodes giving them in an order in which
// every such output is worked out after the ones it reads at the same instant (through the inputs it depends on), a node again for
// each of its outputs that must wait. When the outputs form a ring, `ring` (if given) is set and the order is the instant system's
// (compileInstantSystem: docs/proposals/algebraicConstraints.md), which solves the ring at every stage.
std::vector<std::size_t> stageValueOrder(const ExecutionPlan& plan, bool* ring = nullptr);
// Works out every such output at `time` from `states`, in the plan's order (ExecutionPlan::stageValueNodes), writing each into `states`.
void applyStageValues(const ExecutionPlan& plan, StateValues& states, const EntityValues& liveParameterValues,
                      const std::vector<ParameterSchedule>& activeSchedules, double time, ProviderEvaluator* providerEvaluator);

void settleAlgebraicStates(const ExecutionPlan& plan, StateValues& states, const EntityValues& liveParameterValues,
                           double time, double stepSize, ProviderEvaluator* providerEvaluator = nullptr,
                           const std::vector<ParameterSchedule>& activeSchedules = {});

}
