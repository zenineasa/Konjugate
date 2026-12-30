/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

#include <optional>

#include "causalInference.hpp"
#include "fittingObjective.hpp"
#include "optimizerBackend.hpp"
#include <boost/property_tree/ptree.hpp>
#include <cstdint>
#include <functional>
#include <filesystem>
#include <memory>
#include <string>
#include <limits>
#include <vector>

namespace konjugate {

class ModelSource;

// One CSV column mapped to a model state -- which measured signal corresponds to which
// simulated state, for scoring simulated-vs-measured error. Entity ids are plain uint64_t here
// (rather than pulling in executionPlan.hpp's EntityId alias) to keep this header's dependencies
// minimal; the two are the same underlying type.
struct FittingSignalMapping {
    std::string csvColumnName;
    std::uint64_t stateId = 0;
    double weight = 1.0;
};

// A tunable parameter found in the document (parameters[].tuning present). Located positionally
// (edge index, parameter index within that edge's parameters[] array) rather than by id, since a
// boost::property_tree::ptree has no id-indexed lookup -- every trial clones the base document
// and re-addresses the same position, which is stable because the clone has the same structure.
struct TunableParameter {
    // A project-level shared parameter (top-level "sharedParameters" entry) rather than one owned by
    // a relationship or source term: located by sharedIndex, and fitting it moves every parameter
    // linked to it at once.
    bool shared = false;
    std::size_t sharedIndex = 0;
    bool sourceTerm = false;
    // A parameter of one of a node's conditions (docs/proposals/algebraicConstraints.md, Conditions and found states): located as a source
    // term's is, sourceTermIndex its condition's place in the node's "conditions".
    bool condition = false;
    // A state's initial value rather than a parameter (docs/proposals/predictionActualWindow.md, step 5): located by nodeIndex and
    // stateIndex, and parameterId holds the state's id (ids are unique across the whole document).
    bool state = false;
    std::size_t stateIndex = 0;
    std::size_t edgeIndex = 0;
    std::size_t nodeIndex = 0;
    std::size_t sourceTermIndex = 0;
    std::size_t parameterIndex = 0;
    // A parameter of a relationship array's member (docs/relationshipArrays.md), found as the member is made, in the order expanding the
    // arrays lists the members after the model's relationships: located by its array's place among the arrays, the member's place
    // among the array's members (its place in a perMember column) and the parameter's symbol, and written into the column.
    bool arrayMember = false;
    std::size_t arrayIndex = 0;
    std::size_t memberIndex = 0;
    std::string symbol;
    std::uint64_t parameterId = 0;
    std::string name;
    double initialValue = 0.0;
    ParameterBounds bounds;
};

// Scans relationship, source-term and shared parameters, and states (their initial values), for every entry with a "tuning" child.
std::vector<TunableParameter> findTunableParameters(const boost::property_tree::ptree& document);
// The same read chunk by chunk (docs/proposals/largerProjects.md, recommendation 10), an array's members made one at a time.
std::vector<TunableParameter> findTunableParameters(const ModelSource& source);

// Case-insensitive exact match of each CSV column name against every state's own symbol or
// name, across document.nodes[].states[] -- the same matching convention as the renderer's own
// csvImport.mjs mapColumnsToNodes() (deliberately no fuzzy matching either, for the same reason:
// a wrong silent match is worse than an unmapped column). A column with no match is simply
// omitted from the result, not an error -- not every CSV column need correspond to a fitting
// signal. Every returned mapping has weight 1.0; a caller wanting different weights adjusts them
// afterward.
std::vector<FittingSignalMapping> autoMapColumnsToStates(const std::vector<std::string>& csvColumnNames,
    const boost::property_tree::ptree& document);
std::vector<FittingSignalMapping> autoMapColumnsToStates(const std::vector<std::string>& csvColumnNames, const ModelSource& source);

// A limit on a number the run produces, written like an objective: `expression` stays at most (or at least) `limit`. The search is not
// forbidden from breaking it; breaking it adds a penalty to the score that grows with the square of how far past the limit it went,
// relative to the limit, and is large against the starting objective, so the search settles inside the limit when it can.
struct FittingConstraint {
    std::string expression;
    // In place of an expression: the name of a number the objective program reports beside its own (run.report("peak", ...)), read
    // from the same trial's run. Only for an objective that is a program.
    std::string report;
    bool atMost = true;
    double limit = 0.0;
};

// An objective written as a C++ or Python program (runMeasure.hpp's ProgramMeasure, docs/proposals/tuningEditorsAndPrograms.md): its
// source, the keys it reads and what each is bound to, and how to build and run it.
struct ProgramBinding {
    std::string key;
    std::string kind;          // "state", "parameter" or "measured"
    std::uint64_t id = 0;      // the state or the tuned parameter
    std::string column;        // the measured column
};

struct ObjectiveProgram {
    std::string language;      // "cpp" or "python"
    std::string source;
    std::vector<ProgramBinding> bindings;
    std::string pythonInterpreter;
    std::string pythonSdkPath;
    std::string cppCompiler;
    std::string cppSdkPath;    // the engine/ root: include/ and src/objectiveProgramMain.cpp
    std::string buildDirectory;
    double timeoutSeconds = 60.0;
};

struct FittingProblem {
    boost::property_tree::ptree baseDocument;
    // A model read chunk by chunk (form 3, docs/proposals/largerProjects.md, recommendation 10), in place of baseDocument when set: each
    // trial compiles its plan from the chunks with the trial's values written into the chunk that holds each one (a relationship array's
    // members into the array's perMember column), so no trial holds the whole model's tree or expands an array.
    std::shared_ptr<const ModelSource> baseSource;
    // Where every trial's programs find their toolchains, as a run configuration gives them (`providers`: the C++ compiler and SDK, the
    // Python interpreter and SDK, how programs run): put into each trial's run configuration. Empty, a program runs with the defaults
    // (python3 with no SDK on its path, the system's compiler), which a model with no program or FMU never needs.
    boost::property_tree::ptree providers;
    InferenceSeries measured; // parseInferenceCsv()'s output -- reused as-is for the measured data
    std::vector<FittingSignalMapping> mapping;
    std::vector<TunableParameter> tunableParameters;
    std::string optimizerBackendId = "nlopt-bobyqa";
    FittingOptions options;
    // An objective written as an expression (see fittingObjective.hpp) in place of the squared error against `measured`. When it is set the
    // run's length and step come from targetTime and timeStep, since no measured series defines them, `mapping` is not used, and
    // `measured` (if any) is only there for columns the expression names. `maximize` makes the search maximise it; every value
    // the fit reports (events, the report) is the objective as written, rising when maximising.
    std::string objective;
    bool maximize = false;
    std::vector<ObjectiveVariable> objectiveVariables;
    double targetTime = 0.0;
    double timeStep = 0.0;
    std::vector<FittingConstraint> constraints; // used with an objective only
    // An objective written as a program, in place of `objective`; the run's length and step come from targetTime and timeStep as
    // for an expression, and limits are still expressions.
    std::optional<ObjectiveProgram> program;
};

// Reads the objective file `fit --objective-file` takes -- { expression, direction, targetTime, timeStep, variables, constraints } -- into
// `problem` (see FittingProblem). Throws on a file that is not that shape.
void loadFittingObjective(const std::filesystem::path& path, FittingProblem& problem);

// Throws std::invalid_argument, with a sentence a person can act on, when the objective or a limit in `problem` cannot be used.
void checkFittingObjective(const FittingProblem& problem);


// The backend that chooses for itself (docs/proposals/tuningGradients.md): Levenberg–Marquardt, SLSQP or BOBYQA, by the gradient the fit has.
inline constexpr const char* automaticBackendId = "automatic";

struct FittingReport {
    // The backend that searched (the one chosen, for "automatic"), and for "automatic" why: "leastSquares" (measured data, exact gradient),
    // "exactGradient" (another objective, exact gradient) or "noExactGradient".
    std::string backend;
    std::string backendChoice;
    std::vector<FittingProgressUpdate> iterations;
    std::vector<std::pair<std::uint64_t, double>> finalParameters; // parameterId -> fitted value
    bool converged = false;
    std::string terminationReason;
    double finalLoss = 0.0;
    std::size_t evaluations = 0;
    std::size_t failedTrials = 0;
    double elapsedSeconds = 0.0;
    bool stopped = false; // ended by a stop request or the time limit, with the best found so far
    double finalViolation = 0.0; // the largest relative constraint violation of the best values, 0 when they all hold
    // Each limit, in the order the problem gives them, with what the reported values reached against it.
    struct LimitOutcome {
        double limit = 0.0;
        bool atMost = true;
        double reached = 0.0;
    };
    std::vector<LimitOutcome> finalLimits;
    // The objective as written at the starting values, without any penalty for breaking a limit (NaN when that simulation failed), and
    // how far those values broke one (relative, as finalViolation).
    double startObjective = std::numeric_limits<double>::quiet_NaN();
    double startViolation = 0.0;
    // Which gradient the search was given (docs/proposals/tuningGradients.md, "Where a person meets it"): "none" for a search that uses
    // none, "exact" when every tuned parameter's came from the run's sensitivities, "differences" when none did, "mixed" otherwise; the
    // parameters each way, and why the differenced ones were, in words (for "mixed", the first differenced parameter's reason).
    struct GradientUse {
        std::string kind = "none";
        std::vector<std::uint64_t> exactParameters;
        std::vector<std::uint64_t> differencedParameters;
        std::string reason;
        // The reason as a code (GradientLimitation::code, sensitivities.hpp), and the method it names, for the app to say.
        std::string reasonCode;
        std::string reasonMethod;
        // The note as a code: "switchesNotLocated" for the note above.
        std::string noteCode;
        // Said beside an exact gradient: a model with switching conditions under Euler node by node, whose switches are not located, so
        // the gradient (that of what Euler computes) does not see them.
        std::string note;
    };
    GradientUse gradient;
};

// One simulation of a fit, as it finishes: what the app shows while a fit runs (see FittingProgressEvent in the protocol).
struct FittingTrialEvent {
    std::size_t iteration = 0;
    double loss = 0.0;
    double bestLoss = 0.0;
    bool failed = false;
    std::size_t failedTrials = 0;
    double elapsedSeconds = 0.0;
    std::vector<double> parameterValues;
    std::vector<double> bestParameterValues;
    bool baseline = false;
    std::vector<std::uint64_t> parameterIds; // set on the baseline event only
    // Set on the baseline event only: the backend that searches (the one chosen, for "automatic"), why it was chosen, the gradient it takes
    // ("none", "exact" or "differences") and, for differences, why (GradientLimitation::code).
    std::string backend;
    std::string backendChoice;
    std::string gradient;
    std::string gradientReason;
    // For a search that takes a gradient: how many of the tuned parameters' components are exact, of how many ("mixed" between).
    std::size_t gradientExactParameters = 0;
    std::size_t gradientParameters = 0;
    double violation = 0.0;
    double bestViolation = 0.0;
};

// What a caller may watch and ask of a running fit. Both are optional.
struct FittingMonitor {
    std::function<void(const FittingTrialEvent&)> onTrial;
    // Polled before each simulation; true ends the search at once, and the report carries the best found so far.
    std::function<bool()> stopRequested;
};

// The packed samples read back from a completed simulation's binary result file (see
// docs/resultFileFormat.md) -- exposed mainly so tests can generate reference "measured" data by
// running the real simulator once with a known-true parameter value, through the exact same
// discretization the fitting loop itself will later try to match (rather than comparing against
// an idealized closed-form solution, which would conflate fitting accuracy with Euler
// discretization error). See engine/src/parameterFitting.cpp for the read implementation.
struct SimulationSamples {
    std::vector<std::uint64_t> stateIds; // stateIds[i] matches valuesByTime[*][i]
    std::vector<double> times;
    std::vector<std::vector<double>> valuesByTime;
};
SimulationSamples readSimulationSamples(const std::filesystem::path& resultPath);

// Runs one simulation trial with the given tunable-parameter values baked in, and scores it
// against the measured series via weighted least-squares, paired row-by-row against the
// simulation's own output samples (no interpolation -- the trial's targetTime/outputInterval are
// derived from measured.timeStep and row count in runParameterFit(), so both grids match by
// construction). `scratchOutputPath` is a file the trial's simulation result is written to and
// then read back from -- reused across every trial in one fit run rather than one temp file per
// trial.
// One simulation, scored: the objective (negated when maximising, since the search always minimises) and how far the constraints were
// broken: the sum of squares of the relative violations, which is what the penalty is made from, and the largest single one.
struct FittingTrialScore {
    double objective = 0.0;
    double violationSquares = 0.0;
    double worstViolation = 0.0;
    std::vector<double> reached; // what each limit's expression came to in this trial, in the limits' order
    // From the run's forward sensitivities, when the trial asked for them and every measure could give one (docs/proposals/
    // tuningGradients.md): the objective's gradient as the search sees it (negated when maximising, as `objective` is), and each limit's.
    bool hasGradient = false;
    std::vector<double> objectiveGradient;
    std::vector<std::vector<double>> reachedGradients;
    // For a fit to measured data, with sensitivities: each weighted residual sqrt(w) (simulated - measured), row by row and mapping by
    // mapping, whose squares sum to the objective, and their Jacobian, one row per residual and a column per tuned parameter
    // (Levenberg–Marquardt's, docs/proposals/tuningGradients.md, recommendation 7). Empty otherwise.
    std::vector<double> residuals;
    std::vector<double> residualJacobian;
};
FittingTrialScore evaluateFittingTrial(const FittingProblem& problem, const std::vector<double>& parameterValues,
    const std::filesystem::path& scratchOutputPath);

double evaluateFittingLoss(const FittingProblem& problem, const std::vector<double>& parameterValues,
    const std::filesystem::path& scratchOutputPath);

// Drives the chosen optimizer backend (see optimizerBackend.hpp, nloptBackend.hpp) to minimize
// evaluateFittingLoss() over problem.tunableParameters, starting from their current values.
//
// A simulation that fails (it throws, or scores a value that is not a number) does not end the search: it scores as ten times the
// worst finite loss seen so far (1e12 before there is one), so the optimizer steers away from it, and it is counted in the report.
// The report always carries the best values actually simulated, which is what an optimizer's own answer is expected to be anyway.
// The gradient a fit of `problem` would take at each of `points`, beside central differences of whole runs, for checking it
// (docs/proposals/tuningGradients.md, Accuracy): per point, the objective as the fit minimises it (negated when maximised; no penalty for
// a limit), its gradient as the fit takes it from the run's sensitivities (NaN for a parameter left to differences, and for all of them
// when the run gave none), and central differences with the fit's own step and with half of it, so a reader sees they have converged.
struct GradientCheck {
    // "exact", "mixed" or "differences", as the fit would say, and why the differenced ones are (GradientLimitation::code).
    std::string kind;
    std::string reasonCode;
    std::vector<std::uint64_t> parameterIds;
    std::vector<unsigned char> exact;
    struct Point {
        std::vector<double> values;
        double objective = 0.0;
        // The same from a run without sensitivities: equal to the bit, as working them out changes nothing the run does.
        double plainObjective = 0.0;
        std::vector<double> gradient;
        std::vector<double> differences;
        std::vector<double> finerDifferences;
        // Why the run gave no sensitivities, when it gave none.
        std::string unavailable;
    };
    std::vector<Point> points;
};
GradientCheck checkFittingGradient(const FittingProblem& problem, const std::vector<std::vector<double>>& points);

FittingReport runParameterFit(const FittingProblem& problem, const FittingProgressCallback& onProgress = nullptr,
    const FittingMonitor& monitor = {});

}
