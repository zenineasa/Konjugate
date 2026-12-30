/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

// Forward sensitivities for tuning (docs/proposals/tuningGradients.md, recommendations 3 and 4): S = dx/dp, every state's derivative with
// respect to each tuned parameter, integrated beside the states by differentiating the method's own discrete steps (discretise, then
// differentiate), so the gradient is the gradient of the loss the engine computes. S is extra arrays: it never enters the error norm, the
// step control, event location or the result file, so a run that works it out gives the same result, to the bit, as one that does not.
//
// Built so far: Euler node by node, the default, the explicit whole-model methods (Runge–Kutta 4, Dormand–Prince 5(4) and Tsit5,
// with their error control on or off: the accepted steps differentiated with their sizes held), Rodas4, Rodas5P and BDF, with the
// derivatives of each equation from differentiateExpression (jacobianAssembly.hpp). Values found at every instant (the instant system,
// instantSystem.hpp: algebraic and found states, conditions, loops of FMU outputs) by the implicit function theorem, S_z = -g_z^-1 (g_x S_x +
// g_p) for each block, wherever the run solves them (docs/proposals/algebraicConstraints.md, stage 4), except under Rosenbrock. A model with programs or FMUs has them for every
// parameter whose influence never reaches one (parametersReachingPrograms); the others are marked differenced. A run whose model or
// method is not covered yet works out none, and says why in words (SensitivityRequest::unavailable); the fit then differences those
// parameters, as before.

#include "executionPlan.hpp"
#include "eventLocation.hpp"
#include "instantSystem.hpp"
#include "indexReduction.hpp"
#include "wholeModelIntegration.hpp"

#include <cstddef>
#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <vector>

namespace konjugate {

// One tuned quantity: a parameter (an edge's, a term's, or a shared one, by its id) or a state's initial value (by the state's id).
struct SensitivityParameter {
    EntityId id = 0;
    bool initialValue = false;
    // A shared parameter: every parameter linked to it reads its value.
    bool shared = false;
    // Left to whole-run differences (its influence reaches what a program or an FMU reads, parametersReachingPrograms): the run works out
    // no sensitivity for it, its column stays zero, and no measure gives a gradient for it.
    bool differenced = false;
};

// What a fit asks of a run, and what the run gives back.
struct SensitivityRequest {
    std::vector<SensitivityParameter> parameters;
    // Out: whether the run worked the sensitivities out, and if not, why, in words.
    bool computed = false;
    std::string unavailable;
    // Per recorded sample, in the result's order: dx/dp as [state * parameters.size() + parameter], the states in the result's state
    // table's order (the plan's stateIds).
    std::vector<std::vector<double>> samples;
    // Out: per parameter, left to differences by the run although not marked so (it reaches a program the run found it cannot follow,
    // such as a version 2 program with memory), with why as a code and in words (GradientLimitation); its column stays zero.
    std::vector<unsigned char> differencedInRun;
    std::string differencedInRunCode;
    std::string differencedInRunReason;
};

// Why a tuning's gradient is differenced rather than exact: a code the app says in the person's language (tuning.gradientReason.<code>),
// the sentence in English, and for methodNotDifferentiated the method's name.
struct GradientLimitation {
    std::string code;
    std::string message;
    std::string method;
};

// Why a model under a method cannot have its sensitivities worked out yet; none when it can. `whole` is the run's whole-model
// plan under a whole-model method (which terms take part in stages, which nodes are stepped); `switching` whether it locates events.
std::optional<GradientLimitation> sensitivitiesUnsupported(const ExecutionPlan& plan, const IntegrationSettings& integration,
                                                          const WholeModelPlan* whole = nullptr, bool switching = false);

// How the sensitivities treat a program term (a relationship's or a node's own part written as a program): followed through it, by its
// derivatives (none), or why not. A version 2 program with no memory is pure and can be evaluated again at the same inputs, so its part
// of the tangent is its own Jacobian (jacobian(), when it supplies one) or a directional difference of it along the sensitivities (one
// more evaluation per parameter) under Euler node by node and the explicit methods; under Rosenbrock its Jacobian's own
// derivative would be needed. With `providers` (in a run): one with memory, a clock or advanced after every step is not followed (its
// outputs move with the parameters through its memory too), nor one a whole-model method holds; without (before a run), every version 2
// program is taken to be followable, and the run says otherwise (SensitivityRequest::differencedInRun).
using ProgramTermRule = std::function<std::optional<GradientLimitation>(const ContributionTask&)>;
ProgramTermRule programTermRule(const IntegrationSettings& integration, const ProviderEvaluator* providers = nullptr);

// How the sensitivities treat a node run by a program (docs/proposals/modelExchange.md, stage 4): a node with events (an FMU in Model
// Exchange) is followed through its derivatives by what it reads (its directional derivatives, or central differences of its evaluation),
// its rates' and its outputs' worked out at the stages, under every method that differentiates programs' parts (sensitivitiesUnsupported
// refuses Rosenbrock with one), its outputs in a loop through the implicit function theorem (docs/proposals/algebraicConstraints.md, stage
// 4); with `providers` (in a run), one with event indicators is not (an event's instant moving with a parameter is not differentiated). Any
// other node program is not followed (nodeProgram).
using NodeProgramRule = std::function<std::optional<GradientLimitation>(const NodeExecutionPlan&)>;
NodeProgramRule nodeProgramRule(const ProviderEvaluator* providers = nullptr);

// Per tuned parameter, in order: why its sensitivity cannot be followed through the run, or none when it can. A parameter's influence
// is followed from the equations that read it (or the state whose initial value it is) through every equation reading a state it moves;
// once it reaches anything a program or an FMU reads (a term's or a node's program, a node an FMU owns, a node stepped on its own, a
// node whose substeps take a program, or, with `events`, a switching condition reading a state a program moves), the program gives no
// derivative of what it does with it, so the parameter is left to whole-run differences. A parameter whose influence never reaches one
// is exact however many programs the model has: nothing a program computes moves with it. A program term `programs` follows (none for
// it) is followed through like an equation. A block of the instant system moves every unknown in it by everything its rows read (the
// implicit function theorem); a tuned parameter a program's part of a residual reads itself is not followed.
std::vector<std::optional<GradientLimitation>> parametersReachingPrograms(const ExecutionPlan& plan, const std::vector<SensitivityParameter>& parameters,
                                                                          const WholeModelPlan* whole = nullptr, const EventPlan* events = nullptr,
                                                                          const ProgramTermRule& programs = {}, const NodeProgramRule& nodes = {});

// The sensitivities of one run, stepped beside it. Reads the run's states; changes nothing the run reads.
class SensitivityTracker {
public:
    // `whole`, under a whole-model method: its plan, which the stage tangents read. `providers`, the run's programs, and `integration`
    // its method, for the program terms the sensitivities follow (programTermRule); without them every program term is not followed.
    SensitivityTracker(const ExecutionPlan& plan, std::vector<SensitivityParameter> parameters, const WholeModelPlan* whole = nullptr,
                       ProviderEvaluator* providers = nullptr, const IntegrationSettings* integration = nullptr);
    ~SensitivityTracker();
    SensitivityTracker(const SensitivityTracker&) = delete;
    SensitivityTracker& operator=(const SensitivityTracker&) = delete;

    std::size_t parameterCount() const noexcept { return parameters_.size(); }
    // The parameters as followed: those the run found it cannot follow marked differenced, with why (SensitivityRequest).
    const std::vector<SensitivityParameter>& parameters() const noexcept { return parameters_; }
    const std::vector<unsigned char>& differencedInRun() const noexcept { return differencedInRun_; }
    const std::optional<GradientLimitation>& differencedInRunReason() const noexcept { return differencedInRunReason_; }
    // dx/dp now, as [state * parameterCount() + parameter], the states in the plan's index order.
    const std::vector<double>& current() const noexcept { return sensitivities_; }
    // The same, the states in the result's order (SensitivityRequest::samples).
    std::vector<double> sample() const;

    // One global step of Euler node by node from `time` over `step`, from `snapshot` (every state at the step's start, as the nodes read
    // it): each node's substeps differentiated as integrateNode takes them, its own states as of its substep, other nodes' as of the
    // step's start. Throws when a derivative is not a finite number.
    void afterNodeByNodeStep(const StateValues& snapshot, double time, double step, const EntityValues& liveParameterValues,
                             const std::vector<ParameterSchedule>& activeSchedules);

    // A whole-model global step begins at `time` from `states`; the parameters as the stages resolve them, and the step programs at
    // stages are given (`stageStepSize`, as the stages give it), for the steps that follow.
    void beginWholeModelStep(double time, const StateValues& states, const EntityValues& liveParameterValues,
                             const std::vector<ParameterSchedule>& activeSchedules, double stageStepSize = 0.0);
    // Runge–Kutta 4: an evaluation numbered `stage` as rungeKutta4GlobalStep(WithEvents) numbers them (0 .. 3 a grid step's first try, 4 ..
    // 7 a try after an event, 8 the end's derivative for locating) at `time` from `stageStates`. A try is differentiated once it is known to
    // be kept: the next try starts at its end, an event fires at its end, or the global step ends (endWholeModelStep).
    void rungeKutta4Stage(std::size_t stage, double time, const StateValues& stageStates);
    // An event fired at `time`, before the instant runs (an FMU's event update, which may change what its derivatives are): the try that
    // ended there is differentiated now, with the derivatives its stages had (docs/proposals/modelExchange.md, stage 4).
    void rungeKutta4EventAt(double time);
    // The integrator has finished the global step at `states`: a try still waiting is differentiated, and a jump still waiting applied.
    void endWholeModelStep(double time, const StateValues& states);
    // Located events (docs/proposals/tuningGradients.md, Events): the run's switching functions and their latches, when it locates them.
    void setEvents(const EventPlan* events, const std::vector<double>* latches);
    // The conditions `flipping` changed at `time` (the latches were `before`): their jump is applied once the sensitivities reach `time`,
    // dtau/dp = -(g_x S + g_p) / (g_x f- + g_t) and S+ = S- + (f- - f+) dtau/dp. Throws for a grazing event, where it does not exist.
    void eventFired(double time, const std::vector<std::size_t>& flipping, const std::vector<double>& before);
    // The states at `time`, where the sensitivities now are after an accepted step: a jump waiting there is applied.
    void reached(double time, const StateValues& states);
    // Dormand–Prince 5(4) or Tsit5: an evaluation at `time` from `stageStates`, kept until the step it belongs to is accepted or not.
    void explicitPairStage(double time, const StateValues& stageStates);
    // The step that ended at `time` after `step` was accepted with `states`: differentiated with its tableau (a, b, the stages it
    // used) from its stages, the last evaluations kept, its size held.
    void explicitPairAccepted(double time, double step, const StateValues& states, const double* a, const double* b, std::size_t stages);
    // Rodas4 or Rodas5P: the step accepted from `time` with `states`, of size `step`, its last stages evaluated at `endStage`, with its
    // k_i by position of `integratedStates`: differentiated as the method takes it, (I / (h gamma) - J) dk_i = J(Y_i) dY_i + df/dp(Y_i) +
    // sum_j (C_ij / h) dk_j + (dJ) k_i, J at the step's start and dJ its derivative along dx/dp (second derivatives of the equations).
    void rosenbrockAccepted(bool rodas5p, double time, double step, double endStage, const StateValues& states,
                            const std::vector<const std::vector<double>*>& k, const std::vector<std::size_t>& integratedStates);
    // The update phase (applyUpdates) at `time` has set the Update states, from `before` to `after`: their sensitivities set as it set
    // them, each term's derivative along what it read. A term worked out once a step (`afterStep`) reads the Rate states at the step's end
    // and the Update states at its start, so the sensitivities as they stood; a settling one, in dependency order, the latest. A
    // relationship's term through its definitions, each moved by what it reads (forward, in their order). A ring of Updates is not
    // differentiated (sensitivitiesUnsupported), nor an Update set by a program (no parameter followed reaches one: checkReach).
    void afterUpdates(const StateValues& before, const StateValues& after, double time, bool afterStep, const EntityValues& liveParameterValues,
                      const std::vector<ParameterSchedule>& activeSchedules);
    // BDF (bdf.hpp's table hooks): the sensitivities keep a table of backward differences of their own, one column per integrated state
    // and parameter, moved as the method moves its own, its step sizes and orders held. Started at `time` from `states` with `step` (rows
    // 0 and 1: dx/dp, and the step times its derivative, J dx/dp + df/dp); rescaled as the method's is (the same linear map); and at each
    // accepted step the staggered direct method: the corrector's equation f(y) - (psi + y - y_pred) / c = 0 differentiated at the
    // converged point, (I / c - J(y)) dy = df/dp(y) + J_held dx_held/dp + (dy_pred - dpsi) / c (a state the method holds through the
    // step, such as an Update, moving it too), solved for every parameter with one factorisation, its
    // correction then entered as the method enters its own (by the prediction alone, dy = dy_pred, for a step taken so). Exact for the
    // discrete BDF step whose corrector has converged, which the method's Newton tolerance holds it to.
    void bdfTableStarted(double time, const StateValues& states, double step, const std::vector<std::size_t>& integratedStates);
    void bdfTableRescaled(std::size_t order, double factor);
    void bdfStepAccepted(double evaluation, double end, double step, std::size_t order, const StateValues& states, bool predicted,
                         const std::vector<std::size_t>& integratedStates);
    // The nodes with events' outputs worked out at the stages, as the run worked them out at `time` from `states` (which hold them):
    // their sensitivities from what they read (stage 4), so a sample, an Update and the next step read them as they are.
    void stageValuesMoved(double time, const StateValues& states, const EntityValues& liveParameterValues,
                          const std::vector<ParameterSchedule>& activeSchedules);
    // The states the run projected onto hidden constraints at `time` (index reduction, stage 7; `levels` as projectOntoHiddenConstraints
    // applied them, `states` where they ended): each level's moved rows S <- S - W J^T (J W J^T)^-1 (J S + G_p), the projection's own
    // tangent at a point on the constraints (exact to first order in what it moved). A level whose `entry` holds where its states were before
    // it moved them (the start's projection, the nearest point on the constraints to its start) follows that point exactly instead: the
    // implicit function theorem on the minimum's conditions, W^-1 (x - x0) + J^T lambda = 0 and G = 0, the constraints' curvature included.
    void projected(double time, const StateValues& states, const std::vector<ProjectionLevel>& levels, const EntityValues& liveParameterValues,
                   const std::vector<ParameterSchedule>& activeSchedules);
    // Whether any parameter followed moves the state (plan index): an FMU's event that jumps it ends the sensitivities.
    bool moves(std::size_t state) const;
    // The run takes BDF in the mass-matrix form (docs/proposals/algebraicConstraints.md, stage 8): the algebraic states are the method's own,
    // their sensitivities from the corrector's residual rows differentiated, g_y dy + g_p = 0, solved with the Rate states' (M / c - J) dy;
    // between the method's steps (each accepted point, where the run finds them again) by the implicit function theorem.
    void setMassMatrixForm(bool massMatrix) { massMatrix_ = massMatrix; }
    // In the mass-matrix form, the time the run's residuals read the schedules at for a time (a corner within a rounding of a global
    // step's end read on its own side, Simulation::residualTime): the tracker's residuals read them there too. The time itself without it.
    void setResidualTime(std::function<double(double)> residualTime) { residualTime_ = std::move(residualTime); }

private:
    // projected() for a level that moved from `level.entry` to the nearest point on its constraints (the start's projection).
    void projectedNearest(double time, const StateValues& states, const ProjectionLevel& level, const std::vector<double>& values,
                          const std::vector<std::size_t>& tunedOf);
    struct DerivativeTerm;
    struct TaskTerms;
    // dK/dp at a stage: the derivatives of the integrated states at (time, stageStates), moved by `stageSensitivities` (the stage's dx/dp),
    // into `rates` (states x parameters, rows of integrated states only).
    void stageTangent(double time, const StateValues& stageStates, const std::vector<double>& stageSensitivities, std::vector<double>& rates,
                      const std::vector<double>* latches = nullptr);
    struct SecondTerm;
    // One second derivative's value at a point: d2 f_row / dx_first d(second), `second` a state (plan index) or a tuned parameter.
    struct SecondValue {
        std::size_t row = 0;
        std::size_t first = 0;
        bool secondIsParameter = false;
        std::size_t second = 0;
        double value = 0.0;
    };
    // The stage terms' -J at (time, states) by the positions `position` gives the integrated states (none for one not integrated), as
    // (row, column, value), every entry a term gives, in a fixed order.
    struct MatrixEntry {
        std::size_t row = 0;
        std::size_t column = 0;
        double value = 0.0;
    };
    void negatedJacobian(double time, const StateValues& states, const std::vector<std::size_t>& position, std::vector<MatrixEntry>& entries);
    // Every second derivative of the stage terms at (time, states), compiled the first time it is asked for.
    void secondDerivativesAt(double time, const StateValues& states, std::vector<SecondValue>& out);
    // One explicit Runge–Kutta step of size `step` from its first `stages` stages (`times`, `stageStates`), with `a` (row-major, `stride`
    // entries a row) and `b`.
    // `stageLatches`, when given, the latches each stage was evaluated with (a step differentiated after its event has flipped them).
    void explicitStep(const std::vector<double>& times, const std::vector<StateValues>& stageStates, double step, const double* a,
                      const double* b, std::size_t stages, std::size_t stride, const std::vector<std::vector<double>>* stageLatches = nullptr);
    // The stage terms' symbols at (time, states) for task `taskIndex` of node `nodeIndex`, the latches appended for a latched term.
    void stageSymbols(std::size_t nodeIndex, std::size_t taskIndex, double time, const StateValues& states, const NodeParameterValues& parameters,
                      std::vector<double>& symbols, const std::vector<double>* latches = nullptr) const;
    // The integrated states' derivatives at (time, states) with `latches`, by plan index.
    void rates(double time, const StateValues& states, const std::vector<double>& latches, std::vector<double>& out, bool alreadyStaged = false) const;
    // A parameter not marked differenced that reaches a program the run cannot follow (parametersReachingPrograms, with `events` when
    // they are located) is marked differenced in this run, its column left zero.
    void checkReach(const EventPlan* events);
    // Every task's derivative terms, and the sensitivities at the start (a tuned initial value's own), for the parameters followed.
    void compileTerms();
    // A followed program term's part of the tangent at `symbols` (its inputs in binding order) at `time` with `step`: added, with
    // `sign`, to `rate` (one entry per parameter), each input moved by `moved(binding)` (its dx/dp row, or none for one no parameter moves).
    void programTangent(const ContributionTask& task, const std::vector<double>& symbols, double time, double step, double sign,
                        const std::function<const double*(std::size_t)>& moved, double* rate);
    // Nodes with events followed (nodeProgramRule): `states` with their outputs worked out at the stages at `time` (applyStageValues) into
    // `staged`, true when the model has such outputs (`staged` untouched otherwise); and those outputs' sensitivities into `moved`, from what
    // they read, in the order they are worked out.
    // With the instant system (plan.instantSystem): every value found at an instant worked out as the run's stage does, with `latches` (the
    // stage's, or the current ones when null) -- in the mass-matrix form the explicit ones only, the algebraic states read as given, unless
    // `jump` (found afresh, as after an event) -- the system's statistics left as the run's.
    // `fromStates`: each Newton block solved from `states` (with a line search), not from its kept point -- the values before a jump, which
    // the kept point (the run's, already on the new branch) would not start from.
    bool staged(double time, const StateValues& states, StateValues& staged, const std::vector<double>* latches = nullptr, bool jump = false,
                bool fromStates = false) const;
    // The instant system's tangents (stage 4) at (time, states), `states` holding the values found there: into `moved` (states x `width`,
    // [state * width + column]) from its other rows as given, block by block in dependency order -- an explicit output's by its node's
    // derivatives, a Newton block's by solving g_z S_z = -(g_x S_x + g_p) with its rows' derivatives (constraintRowDerivatives, or y - h for a
    // loop of FMU outputs). `withParameters`: g_p added (the columns are the tuned parameters); `withTime`: g_t added (one column, the time
    // derivative along the flow); `implicitBlocks`: false to leave the algebraic states as given (the mass-matrix form's own states);
    // `onlyBlocks`: those blocks alone. Throws when a block's matrix cannot be factorised.
    void instantTangent(double time, const StateValues& states, std::vector<double>& moved, std::size_t width, bool withParameters, bool withTime,
                        const std::vector<double>* latches, bool implicitBlocks = true, const std::vector<std::size_t>* onlyBlocks = nullptr) const;
    // A Newton block's rows' derivatives by plan state at (time, states), and its unknowns (the plan states of its columns), as
    // instantTangent reads them.
    void blockRowDerivatives(std::size_t blockIndex, double time, const StateValues& states, const std::vector<double>* latches,
                             std::vector<RowDerivative>& out, std::vector<std::size_t>& unknowns) const;
    // An implicit block's rows' derivatives by the tuned parameters at (time, states), `sign` times each added to out[row * width + parameter].
    void addParameterRows(std::size_t blockIndex, double time, const StateValues& states, const std::vector<double>* latches, std::size_t width,
                          std::vector<double>& out, double sign) const;
    // The mass-matrix form: each algebraic state's row of the residuals' tangent, g_x S + g_p, at (time, states) from `sensitivities`,
    // added into `rates` at the state each row is matched to.
    void residualTangent(double time, const StateValues& states, const std::vector<double>& sensitivities, std::vector<double>& rates) const;
    // Whether the state (plan index) is an algebraic or found state of the instant system.
    bool isAlgebraic(std::size_t state) const;
    void stageValueSensitivities(double time, const StateValues& states, std::vector<double>& moved) const;
    // A followed node with events' derivatives (outputs x bindings, nodeDerivativesAt) at (time, states).
    void exchangeDerivatives(std::size_t nodeIndex, double time, const StateValues& states, std::vector<double>& entries) const;
    // A followed node with events' global step under Euler, node by node, from `snapshot` with the sensitivities `atStart`.
    void exchangeNodeByNodeStep(std::size_t nodeIndex, const StateValues& snapshot, const std::vector<double>& atStart, double time, double step);
    // The Runge–Kutta 4 try waiting, differentiated.
    void keepRungeKutta4Try();
    void applyJumps(const StateValues& states);
    struct PendingJump {
        double time = 0.0;
        std::vector<std::size_t> flipping;
        std::vector<double> before;
    };
    const ExecutionPlan& plan_;
    std::vector<SensitivityParameter> parameters_;
    std::vector<double> sensitivities_;
    // The plan's index of each of the result's states, in the result's order.
    std::vector<std::size_t> resultOrder_;
    // Per node, per contribution task: its derivatives by binding.
    std::vector<std::vector<TaskTerms>> nodeTerms_;
    // Per node: owned by a program, or with a program in substeps of its own, so Euler node by node leaves its sensitivities as they are.
    std::vector<unsigned char> skippedNodes_;
    // The run's programs and which program terms are followed; the step programs at stages are given; parameters marked differenced by
    // the run, and why.
    ProviderEvaluator* providers_ = nullptr;
    ProgramTermRule programRule_;
    NodeProgramRule nodeRule_;
    // Per node: a node with events followed through its derivatives (stage 4).
    std::vector<unsigned char> exchangeNodes_;
    double stageStepSize_ = 0.0;
    std::vector<unsigned char> differencedInRun_;
    std::optional<GradientLimitation> differencedInRunReason_;
    // Under a whole-model method: its plan, each node's stage terms' derivatives, and the stages kept for the step being taken.
    const WholeModelPlan* whole_ = nullptr;
    std::vector<std::vector<TaskTerms>> stageTerms_;
    // Per node, per stage task: its second derivatives, compiled the first time a Rosenbrock step asks for them.
    std::vector<std::vector<std::vector<SecondTerm>>> secondTerms_;
    const EntityValues* liveParameterValues_ = nullptr;
    const std::vector<ParameterSchedule>* activeSchedules_ = nullptr;
    // Where the sensitivities are: the time and the states they belong to.
    double stepStartTime_ = 0.0;
    StateValues stepStartStates_;
    // Where the values found at an instant start from on the old branch, for an event's jump at the step just reached (state-space form).
    StateValues beforeJumpStart_;
    // Located events: the functions, the latches the stages read, each function's derivatives (g = left - right), the jumps waiting.
    const EventPlan* events_ = nullptr;
    std::vector<SwitchingFunction> switchingFunctions_;
    const std::vector<double>* latches_ = nullptr;
    std::vector<std::pair<TaskTerms, TaskTerms>> switchingTerms_;
    std::vector<std::pair<std::optional<CompiledExpression>, std::optional<CompiledExpression>>> switchingTimeTerms_;
    std::vector<PendingJump> pendingJumps_;
    // Runge–Kutta 4: the try being taken, kept until it is known to stand.
    std::vector<double> tryTimes_;
    std::vector<StateValues> tryStates_;
    std::vector<std::vector<double>> tryLatches_;
    bool tryComplete_ = false;
    std::vector<double> stageTimes_;
    std::vector<StateValues> stageStates_;
    std::vector<std::vector<double>> stageLatches_;
    // The update phase's terms, compiled the first time it runs: per update step, each symbol's derivative (a binding's, or a
    // relationship's definition's), and per definition of each relationship, the same.
    struct UpdateTerms;
    std::vector<UpdateTerms> updateTerms_;
    void compileUpdateTerms();
    // One update step's derivative along `moved` (dx/dp by plan index), its symbols read from `read` at `time`, added into `out` (one
    // entry per parameter).
    // With `columns` other than the parameters' count, `moved` has that many columns per state and the tuned parameters move nothing: a ring's
    // derivatives by its own states (a ring of settling Updates solved by Newton, by the implicit function theorem).
    void updateStepTangent(std::size_t stepIndex, const StateValues& read, const std::vector<double>& moved, double time, const EntityValues& liveParameterValues,
                           const std::vector<ParameterSchedule>& activeSchedules, double* out, std::size_t columns = static_cast<std::size_t>(-1));
    // BDF: the sensitivities' table of backward differences (rows as the method's, each [position * parameters + parameter]).
    std::vector<std::vector<double>> bdfTable_;
    // The instant system (stage 4): the plan's, or null; per block, its implicit rows' derivatives by the tuned parameters (equation parts
    // only), from the residual nodes and from their latched copies; whether the run takes BDF in the mass-matrix form.
    const InstantSystem* instant_ = nullptr;
    struct ParameterRowTerm;
    std::vector<std::vector<ParameterRowTerm>> blockParameterTerms_;
    std::vector<std::vector<ParameterRowTerm>> latchedBlockParameterTerms_;
    bool massMatrix_ = false;
    std::function<double(double)> residualTime_;
    double residualAt(double time) const { return massMatrix_ && residualTime_ ? residualTime_(time) : time; }
};

}
