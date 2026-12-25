/* Copyright © 2026 Zenin Easa Panthakkalakath */

#include "engineProtocol.pb.h"
#include "finiteDifferenceGradient.hpp"
#include "modelValidator.hpp"
#include "nloptBackend.hpp"
#include "parameterFitting.hpp"
#include "parameterFittingReport.hpp"
#include "projectContainer.hpp"
#include "runMeasure.hpp"
#include "sensitivities.hpp"
#include "simulationRunner.hpp"
#include "sameBits.hpp"
#include <algorithm>
#include <boost/property_tree/json_parser.hpp>
#include <cmath>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <limits>
#include <numbers>
#include <sstream>
#include <stdexcept>

namespace {

void require(bool condition, const std::string& message) {
    if (!condition) throw std::runtime_error(message);
}

bool approxEqual(double actual, double expected, double tolerance) {
    return std::abs(actual - expected) <= tolerance;
}

// A two-node symmetric relaxation: dSource/dt = rate*(target - source), dTarget/dt =
// rate*(source - target) -- Konjugate contributes an edge's equation to its declared output role
// and automatically negates it for the other endpoint, so one equationModel produces both halves.
// "rate" is the one tunable edge parameter. Analytic solution exists (both states relax toward
// their mean at combined rate 2*rate) but the test never uses it directly -- see
// generateMeasuredSeries() below, which runs the real simulator instead, so recovery is judged
// against the same Euler discretization the fitting loop itself uses, not an idealized curve.
boost::property_tree::ptree buildDocument(double rateValue, double rateMinimum, double rateMaximum) {
    std::ostringstream json;
    json << R"json({
        "format": "konjugate",
        "version": 1,
        "nodes": [
            {"id": 1, "name": "Source", "states": [{"id": 11, "name": "Source temperature", "symbol": "sourceTemperature", "initialValue": 310}], "sourceTerms": []},
            {"id": 2, "name": "Target", "states": [{"id": 12, "name": "Target temperature", "symbol": "targetTemperature", "initialValue": 290}], "sourceTerms": []}
        ],
        "edges": [{
            "id": 3,
            "name": "Relaxation",
            "source": {"nodeId": 1, "stateId": 11},
            "target": {"nodeId": 2, "stateId": 12},
            "parameters": [{"id": 13, "name": "Rate", "symbol": "rate", "value": )json" << rateValue
         << R"json(, "mode": "constant", "tuning": {"minimum": )json" << rateMinimum << R"json(, "maximum": )json" << rateMaximum << R"json(}}],
            "equation": "rate\\cdot(sourceTemperature-targetTemperature)",
            "equationModel": {
                "bindings": [
                    {"symbol": "sourceTemperature", "stateId": 11, "nodeId": 1},
                    {"symbol": "targetTemperature", "stateId": 12, "nodeId": 2},
                    {"symbol": "rate", "kind": "parameter", "parameterId": 13}
                ],
                "mathJson": ["Multiply", "rate", ["Add", "sourceTemperature", ["Negate", "targetTemperature"]]],
                "output": {"role": "target", "stateId": 12}
            }
        }]
    })json";
    boost::property_tree::ptree document;
    std::istringstream input(json.str());
    boost::property_tree::read_json(input, document);
    return document;
}

konjugate::InferenceSeries generateMeasuredSeries(double trueRate, double timeStep, std::size_t rowCount) {
    const auto document = buildDocument(trueRate, 0.01, 2.0);
    const auto validation = konjugate::validateModel(document);
    if (!validation.valid) {
        for (const auto& issue : validation.issues) std::cerr << "[" << issue.severity << "] " << issue.code << ": " << issue.message << '\n';
    }
    require(validation.valid, "The fixture document used to generate measured data should validate cleanly.");

    boost::property_tree::ptree configuration;
    configuration.put("targetTime", timeStep * static_cast<double>(rowCount - 1));
    configuration.put("globalTimeStep", timeStep);
    configuration.put("outputInterval", timeStep);
    const auto scratchPath = std::filesystem::temp_directory_path() / "konjugateFittingTestReference.bin";
    konjugate::runSimulation(document, configuration, scratchPath);
    const auto samples = konjugate::readSimulationSamples(scratchPath);
    std::error_code removeError;
    std::filesystem::remove(scratchPath, removeError);

    const auto sourceIndex = static_cast<std::size_t>(std::distance(samples.stateIds.begin(),
        std::find(samples.stateIds.begin(), samples.stateIds.end(), std::uint64_t{11})));
    const auto targetIndex = static_cast<std::size_t>(std::distance(samples.stateIds.begin(),
        std::find(samples.stateIds.begin(), samples.stateIds.end(), std::uint64_t{12})));

    konjugate::InferenceSeries series;
    series.columnNames = {"sourceTemperature", "targetTemperature"};
    series.timeStep = timeStep;
    series.rows.reserve(samples.valuesByTime.size());
    for (const auto& row : samples.valuesByTime) {
        series.rows.push_back({row[sourceIndex], row[targetIndex]});
    }
    return series;
}

void runParameterFitRecoversAKnownRateViaBobyqa() {
    constexpr double trueRate = 0.5;
    const auto measured = generateMeasuredSeries(trueRate, 0.05, 40);

    konjugate::FittingProblem problem;
    problem.baseDocument = buildDocument(0.1, 0.01, 2.0); // perturbed starting value, well away from 0.5
    problem.measured = measured;
    problem.mapping = {
        {"sourceTemperature", 11, 1.0},
        {"targetTemperature", 12, 1.0},
    };
    problem.tunableParameters = konjugate::findTunableParameters(problem.baseDocument);
    require(problem.tunableParameters.size() == 1, "Expected exactly one tunable parameter (rate).");
    problem.optimizerBackendId = "nlopt-bobyqa";
    problem.options.maxIterations = 200;

    const auto report = konjugate::runParameterFit(problem);
    require(report.finalParameters.size() == 1, "Expected exactly one fitted parameter value back.");
    const auto fittedRate = report.finalParameters.front().second;
    require(approxEqual(fittedRate, trueRate, 0.02),
        "BOBYQA should recover the true rate (0.5) starting from a perturbed value (0.1), got " + std::to_string(fittedRate));
    require(report.finalLoss < 1e-4, "The fitted loss should be near zero once the true rate is recovered, got " + std::to_string(report.finalLoss));
}

void runParameterFitRecoversAKnownRateViaGradientBasedSolver() {
    // Same recovery, through a gradient-based NLopt algorithm (finite-difference gradients, see
    // finiteDifferenceGradient.cpp) rather than a derivative-free one -- proves the gradient path
    // works too, not just BOBYQA.
    constexpr double trueRate = 0.5;
    const auto measured = generateMeasuredSeries(trueRate, 0.05, 40);

    konjugate::FittingProblem problem;
    problem.baseDocument = buildDocument(0.2, 0.01, 2.0);
    problem.measured = measured;
    problem.mapping = {
        {"sourceTemperature", 11, 1.0},
        {"targetTemperature", 12, 1.0},
    };
    problem.tunableParameters = konjugate::findTunableParameters(problem.baseDocument);
    problem.optimizerBackendId = "nlopt-slsqp";
    problem.options.maxIterations = 200;

    const auto report = konjugate::runParameterFit(problem);
    const auto fittedRate = report.finalParameters.front().second;
    require(approxEqual(fittedRate, trueRate, 0.02),
        "SLSQP should recover the true rate (0.5) starting from a perturbed value (0.2), got " + std::to_string(fittedRate));
}

void everyRemainingNloptAlgorithmRecoversAKnownRate() {
    // BOBYQA and SLSQP each get their own dedicated test above; this covers the rest of
    // nloptAlgorithmIds() in one pass so a newly added algorithm id is exercised automatically
    // rather than needing a hand-written test of its own. ISRES (global, population-based) gets
    // a looser tolerance and a larger evaluation budget than the local algorithms -- it explores
    // rather than converging tightly, and this is a 1-dimensional problem so its default
    // population size is already generous relative to what it needs.
    constexpr double trueRate = 0.5;
    const auto measured = generateMeasuredSeries(trueRate, 0.05, 40);

    for (const auto& backendId : konjugate::nloptAlgorithmIds()) {
        if (backendId == "nlopt-bobyqa" || backendId == "nlopt-slsqp") continue;

        konjugate::FittingProblem problem;
        problem.baseDocument = buildDocument(0.2, 0.01, 2.0);
        problem.measured = measured;
        problem.mapping = {
            {"sourceTemperature", 11, 1.0},
            {"targetTemperature", 12, 1.0},
        };
        problem.tunableParameters = konjugate::findTunableParameters(problem.baseDocument);
        problem.optimizerBackendId = backendId;
        const bool isGlobal = backendId == "nlopt-isres";
        problem.options.maxIterations = isGlobal ? 5000 : 200;

        const auto report = konjugate::runParameterFit(problem);
        require(report.finalParameters.size() == 1,
            "Expected exactly one fitted parameter value back for backend " + backendId);
        const auto fittedRate = report.finalParameters.front().second;
        const double tolerance = isGlobal ? 0.05 : 0.02;
        require(approxEqual(fittedRate, trueRate, tolerance),
            backendId + " should recover the true rate (0.5) starting from a perturbed value (0.2), got " +
                std::to_string(fittedRate));
    }
}

// A three-node chain, Source -> Middle -> Target, with an independently tunable rate on each
// edge -- exercises the multi-dimensional path through the real fitting pipeline (finite-
// difference gradients over more than one variable, and the optimizer actually searching a
// 2-D space) rather than the 1-D case every other test above uses, where a "gradient" is just a
// scalar and can't reveal a dimension-indexing bug.
boost::property_tree::ptree buildTwoParameterDocument(double rate1Value, double rate2Value) {
    std::ostringstream json;
    json << R"json({
        "format": "konjugate",
        "version": 1,
        "nodes": [
            {"id": 1, "name": "Source", "states": [{"id": 11, "name": "Source temperature", "symbol": "sourceTemperature", "initialValue": 310}], "sourceTerms": []},
            {"id": 2, "name": "Middle", "states": [{"id": 14, "name": "Middle temperature", "symbol": "middleTemperature", "initialValue": 300}], "sourceTerms": []},
            {"id": 3, "name": "Target", "states": [{"id": 12, "name": "Target temperature", "symbol": "targetTemperature", "initialValue": 290}], "sourceTerms": []}
        ],
        "edges": [
            {
                "id": 4, "name": "Relaxation1",
                "source": {"nodeId": 1, "stateId": 11}, "target": {"nodeId": 2, "stateId": 14},
                "parameters": [{"id": 13, "name": "Rate1", "symbol": "rate1", "value": )json" << rate1Value
         << R"json(, "mode": "constant", "tuning": {"minimum": 0.01, "maximum": 2.0}}],
                "equation": "rate1\\cdot(sourceTemperature-middleTemperature)",
                "equationModel": {
                    "bindings": [
                        {"symbol": "sourceTemperature", "stateId": 11, "nodeId": 1},
                        {"symbol": "middleTemperature", "stateId": 14, "nodeId": 2},
                        {"symbol": "rate1", "kind": "parameter", "parameterId": 13}
                    ],
                    "mathJson": ["Multiply", "rate1", ["Add", "sourceTemperature", ["Negate", "middleTemperature"]]],
                    "output": {"role": "target", "stateId": 14}
                }
            },
            {
                "id": 6, "name": "Relaxation2",
                "source": {"nodeId": 2, "stateId": 14}, "target": {"nodeId": 3, "stateId": 12},
                "parameters": [{"id": 15, "name": "Rate2", "symbol": "rate2", "value": )json" << rate2Value
         << R"json(, "mode": "constant", "tuning": {"minimum": 0.01, "maximum": 2.0}}],
                "equation": "rate2\\cdot(middleTemperature-targetTemperature)",
                "equationModel": {
                    "bindings": [
                        {"symbol": "middleTemperature", "stateId": 14, "nodeId": 2},
                        {"symbol": "targetTemperature", "stateId": 12, "nodeId": 3},
                        {"symbol": "rate2", "kind": "parameter", "parameterId": 15}
                    ],
                    "mathJson": ["Multiply", "rate2", ["Add", "middleTemperature", ["Negate", "targetTemperature"]]],
                    "output": {"role": "target", "stateId": 12}
                }
            }
        ]
    })json";
    boost::property_tree::ptree document;
    std::istringstream input(json.str());
    boost::property_tree::read_json(input, document);
    return document;
}

konjugate::InferenceSeries generateTwoParameterMeasuredSeries(double trueRate1, double trueRate2, double timeStep,
    std::size_t rowCount) {
    const auto document = buildTwoParameterDocument(trueRate1, trueRate2);
    const auto validation = konjugate::validateModel(document);
    if (!validation.valid) {
        for (const auto& issue : validation.issues) std::cerr << "[" << issue.severity << "] " << issue.code << ": " << issue.message << '\n';
    }
    require(validation.valid, "The two-parameter fixture document should validate cleanly.");

    boost::property_tree::ptree configuration;
    configuration.put("targetTime", timeStep * static_cast<double>(rowCount - 1));
    configuration.put("globalTimeStep", timeStep);
    configuration.put("outputInterval", timeStep);
    const auto scratchPath = std::filesystem::temp_directory_path() / "konjugateFittingTestTwoParameterReference.bin";
    konjugate::runSimulation(document, configuration, scratchPath);
    const auto samples = konjugate::readSimulationSamples(scratchPath);
    std::error_code removeError;
    std::filesystem::remove(scratchPath, removeError);

    const auto indexOf = [&](std::uint64_t stateId) {
        return static_cast<std::size_t>(std::distance(samples.stateIds.begin(),
            std::find(samples.stateIds.begin(), samples.stateIds.end(), stateId)));
    };
    const auto sourceIndex = indexOf(11);
    const auto middleIndex = indexOf(14);
    const auto targetIndex = indexOf(12);

    konjugate::InferenceSeries series;
    series.columnNames = {"sourceTemperature", "middleTemperature", "targetTemperature"};
    series.timeStep = timeStep;
    series.rows.reserve(samples.valuesByTime.size());
    for (const auto& row : samples.valuesByTime) {
        series.rows.push_back({row[sourceIndex], row[middleIndex], row[targetIndex]});
    }
    return series;
}

void runParameterFitRecoversTwoKnownRatesSimultaneously() {
    constexpr double trueRate1 = 0.5;
    constexpr double trueRate2 = 0.3; // deliberately different from trueRate1 -- a bug that swapped
                                       // which gradient component belongs to which parameter would
                                       // still "work" if both true values were equal.
    const auto measured = generateTwoParameterMeasuredSeries(trueRate1, trueRate2, 0.05, 40);

    for (const std::string& backendId : {std::string("nlopt-bobyqa"), std::string("nlopt-slsqp")}) {
        konjugate::FittingProblem problem;
        problem.baseDocument = buildTwoParameterDocument(0.9, 0.9); // both perturbed, away from and
                                                                     // on the same side of both truths
        problem.measured = measured;
        problem.mapping = {
            {"sourceTemperature", 11, 1.0},
            {"middleTemperature", 14, 1.0},
            {"targetTemperature", 12, 1.0},
        };
        problem.tunableParameters = konjugate::findTunableParameters(problem.baseDocument);
        require(problem.tunableParameters.size() == 2, "Expected both edge rates to be found as tunable.");
        problem.optimizerBackendId = backendId;
        problem.options.maxIterations = 300;

        const auto report = konjugate::runParameterFit(problem);
        require(report.finalParameters.size() == 2, backendId + ": expected two fitted parameter values back.");
        // finalParameters is parameterId -> value; order follows tunableParameters (parameterId 13
        // is rate1, 15 is rate2 -- see buildTwoParameterDocument()).
        const auto fittedRate1 = report.finalParameters[0].second;
        const auto fittedRate2 = report.finalParameters[1].second;
        require(report.finalParameters[0].first == 13 && report.finalParameters[1].first == 15,
            backendId + ": expected fitted parameters in (rate1, rate2) parameterId order.");
        require(approxEqual(fittedRate1, trueRate1, 0.03),
            backendId + ": expected rate1 to recover 0.5, got " + std::to_string(fittedRate1));
        require(approxEqual(fittedRate2, trueRate2, 0.03),
            backendId + ": expected rate2 to recover 0.3, got " + std::to_string(fittedRate2));
    }
}

// Uses the OptimizerBackend interface directly, with a hand-constructed analytic loss, rather
// than routing through a simulated document -- constructing genuine multimodality out of this
// engine's actual ODE-based fitting model would require a contrived oscillatory/aliasing fixture
// that's fragile to tune and slow to iterate on. This tests the same interface runParameterFit()
// drives (see parameterFitting.cpp's createOptimizerBackend()), just with a controlled, known
// landscape instead of a simulated one.
//
// A *rotated* 2-D Rastrigin: rastrigin1d applied not to x and y directly but to a 45-degree
// rotation of them (u,v). Two earlier, unrotated attempts were tried and dropped: plain 1-D
// Rastrigin (only ~10 basins on one axis) and plain *separable* 2-D Rastrigin both turned out
// solvable by every NLopt algorithm tried at generous iteration budgets, because several of them
// (notably the moving-asymptote gradient methods) can exploit axis-aligned separable structure to
// solve each coordinate almost independently (verified by actually running both, not assumed).
// Rotating the ripple pattern 45 degrees relative to the x/y axes breaks that decomposition. The
// global minimum is still at x=y=0 (u=v=0, f=0); local minima sit at integer (u,v) lattice points.
// Starting at x=y=3.2 puts (u,v) at roughly (4.53, 0) -- several basins from the origin along u.
double multimodalLoss(const std::vector<double>& point) {
    constexpr double twoPi = 2.0 * std::numbers::pi;
    constexpr double invSqrt2 = 0.70710678118654752440;
    const auto rastrigin1d = [twoPi](double value) { return value * value - 10.0 * std::cos(twoPi * value) + 10.0; };
    const double u = (point[0] + point[1]) * invSqrt2;
    const double v = (point[0] - point[1]) * invSqrt2;
    return rastrigin1d(u) + rastrigin1d(v);
}

void everyLocalNloptAlgorithmStaysTrappedWhileIsresEscapes() {
    // Even on the rotated landscape, this is a three-way split, established empirically by
    // surveying every backend's actual result rather than assumed in advance:
    //   - BOBYQA, COBYLA, Nelder-Mead, PRAXIS, SBPLX, SLSQP: with a small, realistic budget (20
    //     evaluations -- a fitting trial costs a full simulation in the real product, so a "quick
    //     local pass" budget is the honest comparison, not an unbounded one), all six settle at a
    //     nearby local minimum (observed losses 0.41-34.7) and never approach the true global one.
    //   - ISRES: reliably reaches near the true global minimum (observed losses 0-0.38 across
    //     repeated runs -- it's population-based/stochastic, so this only asserts "close", not
    //     "exact" or "identical every run").
    //   - CCSAQ: also reliably reaches the true global minimum, essentially exactly, even in only
    //     20 steps -- a genuine, reproducible property of this particular gradient-based
    //     method on this landscape (not a bug in the test), so it's grouped with ISRES rather than
    //     forced into the "trapped" bucket it doesn't belong in.
    //   - MMA: lands at an intermediate value (observed ~0.99) that isn't a clean fit for either
    //     bucket, so it only gets the baseline progress-reporting checks below, not a bucketed
    //     loss assertion.
    const std::vector<double> startingPoint = {3.2, 3.2};
    const konjugate::LossFunction loss = multimodalLoss;
    const std::vector<konjugate::ParameterBounds> bounds = {{-8.0, 8.0}, {-8.0, 8.0}};
    const std::vector<std::string> trappedLocally = {"nlopt-bobyqa", "nlopt-cobyla", "nlopt-neldermead",
        "nlopt-praxis", "nlopt-sbplx", "nlopt-slsqp"};
    const std::vector<std::string> reachesGlobal = {"nlopt-isres", "nlopt-ccsaq"};

    for (const auto& backendId : konjugate::nloptAlgorithmIds()) {
        const auto backend = konjugate::createNloptBackend(backendId);
        konjugate::FittingOptions options;
        // The limit counts simulations, a gradient's probes included (two per parameter at each step), so the gradient searches' 20
        // steps are 100 simulations.
        const bool gradientBased = backendId == "nlopt-slsqp" || backendId == "nlopt-mma" || backendId == "nlopt-ccsaq";
        options.maxIterations = backendId == "nlopt-isres" ? 20000 : gradientBased ? 100 : 20;

        std::vector<konjugate::FittingProgressUpdate> progress;
        const auto result = backend->optimize(loss, startingPoint, bounds, options,
            [&](const konjugate::FittingProgressUpdate& update) { progress.push_back(update); });

        require(!progress.empty(), backendId + ": expected at least one progress update.");
        for (std::size_t index = 1; index < progress.size(); ++index) {
            require(progress[index].iteration >= progress[index - 1].iteration,
                backendId + ": expected non-decreasing iteration numbers in progress updates.");
        }
        require(progress.back().parameterValues.size() == 2,
            backendId + ": expected each progress update to report two parameter values.");

        const bool isTrappedGroup = std::find(trappedLocally.begin(), trappedLocally.end(), backendId) != trappedLocally.end();
        const bool isGlobalGroup = std::find(reachesGlobal.begin(), reachesGlobal.end(), backendId) != reachesGlobal.end();
        if (isGlobalGroup) {
            require(result.loss < 1.0,
                backendId + ": expected this backend to reach near the true global minimum at (0,0), got loss " +
                    std::to_string(result.loss));
        } else if (isTrappedGroup) {
            require(result.loss > 0.35,
                backendId + ": expected this local search, budgeted for a quick pass, to settle at *a* local "
                "minimum rather than the true global one, got loss " + std::to_string(result.loss));
        }
    }
}

// A batch of probes scored one after another by a single-point function.
konjugate::ProbeFunction oneByOne(const konjugate::LossFunction& loss) {
    return [loss](const std::vector<std::vector<double>>& points) {
        std::vector<double> scores;
        for (const auto& point : points) scores.push_back(loss(point));
        return scores;
    };
}

// docs/proposals/tuningGradients.md, recommendation 1: a difference probe never leaves a parameter's bounds (one-sided at a bound, with
// the same two probes and order of accuracy), and a parameter fixed by equal bounds gets none.
void finiteDifferenceProbesStayInsideTheBounds() {
    const auto quadratic = [](const std::vector<double>& point) {
        return (point[0] - 3.0) * (point[0] - 3.0) + 2.0 * (point[1] + 1.0) * (point[1] + 1.0) + point[2];
    };
    const std::vector<konjugate::ParameterBounds> bounds = {{0.0, 2.0}, {-1.0, 5.0}, {4.0, 4.0}};
    std::vector<std::vector<double>> probes;
    const konjugate::LossFunction recorded = [&](const std::vector<double>& point) {
        probes.push_back(point);
        return quadratic(point);
    };
    // At the upper bound of the first, the lower bound of the second, the third fixed.
    const std::vector<double> atBounds = {2.0, -1.0, 4.0};
    require(konjugate::finiteDifferenceProbeCount(atBounds, bounds) == 4, "Two probes for each free parameter, none for a fixed one.");
    const auto gradient = konjugate::finiteDifferenceGradient(oneByOne(recorded), atBounds, quadratic(atBounds), bounds);
    require(probes.size() == 4, "Expected four probes, got " + std::to_string(probes.size()) + ".");
    for (const auto& probe : probes) for (std::size_t index = 0; index < probe.size(); ++index) {
        require(probe[index] >= bounds[index].minimum && probe[index] <= bounds[index].maximum,
            "A probe left the bounds: parameter " + std::to_string(index) + " at " + std::to_string(probe[index]) + ".");
    }
    // A quadratic is differenced exactly by a second-order formula, to rounding.
    require(approxEqual(gradient[0], -2.0, 1e-6), "One-sided at the upper bound: expected -2, got " + std::to_string(gradient[0]) + ".");
    require(approxEqual(gradient[1], 0.0, 1e-6), "One-sided at the lower bound: expected 0, got " + std::to_string(gradient[1]) + ".");
    require(gradient[2] == 0.0, "A fixed parameter's gradient is zero.");

    // Inside the bounds, central differences exactly as before: the same probes, the same formula, the same bits.
    probes.clear();
    const std::vector<double> inside = {1.0, 2.0, 4.0};
    const auto central = konjugate::finiteDifferenceGradient(oneByOne(recorded), inside, quadratic(inside), bounds);
    for (std::size_t index = 0; index < 2; ++index) {
        const double step = std::max(1e-8, std::abs(inside[index]) * 1e-4);
        auto forward = inside;
        forward[index] += step;
        auto backward = inside;
        backward[index] -= step;
        requireSameBits(central[index], (quadratic(forward) - quadratic(backward)) / (2.0 * step), "Central differences inside the bounds changed.");
    }

    // Bounds narrower than two steps: the step shrinks so both probes still fit.
    probes.clear();
    const std::vector<konjugate::ParameterBounds> narrow = {{1.0, 1.0 + 1e-6}};
    const auto line = [](const std::vector<double>& point) { return 5.0 * point[0]; };
    const konjugate::LossFunction recordedLine = [&](const std::vector<double>& point) { probes.push_back(point); return line(point); };
    const auto slope = konjugate::finiteDifferenceGradient(oneByOne(recordedLine), {1.0}, line({1.0}), narrow);
    for (const auto& probe : probes) require(probe[0] >= 1.0 && probe[0] <= 1.0 + 1e-6, "A probe left narrow bounds.");
    require(approxEqual(slope[0], 5.0, 1e-6), "A narrow interval's slope: expected 5, got " + std::to_string(slope[0]) + ".");
}

// Every simulation counts against the limit, probes included, and a probe is never the best point: a gradient search is given a loss
// whose minimum lies past an upper bound, so the best point is on the bound and its probes are the only way past it.
void gradientSearchesCountProbesAndNeverReturnOne() {
    const auto pastTheBound = [](const std::vector<double>& point) {
        return (point[0] - 5.0) * (point[0] - 5.0) + (point[1] - 1.0) * (point[1] - 1.0);
    };
    const std::vector<konjugate::ParameterBounds> bounds = {{0.0, 2.0}, {-3.0, 3.0}};
    for (const auto* backendId : {"nlopt-slsqp", "nlopt-mma", "nlopt-ccsaq"}) {
        for (const std::size_t limit : {std::size_t{7}, std::size_t{23}, std::size_t{200}}) {
            std::size_t searched = 0;
            std::size_t probed = 0;
            bool outside = false;
            const konjugate::LossFunction loss = [&](const std::vector<double>& point) {
                searched += 1;
                return pastTheBound(point);
            };
            const konjugate::LossFunction probe = [&](const std::vector<double>& point) {
                probed += 1;
                for (std::size_t index = 0; index < point.size(); ++index) {
                    outside = outside || point[index] < bounds[index].minimum || point[index] > bounds[index].maximum;
                }
                // A probe past the bound would score better than anything inside; inside, it scores as the loss does.
                return pastTheBound(point);
            };
            konjugate::FittingOptions options;
            options.maxIterations = limit;
            const auto backend = konjugate::createNloptBackend(backendId);
            const auto result = backend->optimize(loss, {0.5, 0.0}, bounds, options, nullptr, oneByOne(probe));
            const std::string label = std::string(backendId) + " with a limit of " + std::to_string(limit);
            require(searched + probed <= limit, label + ": ran " + std::to_string(searched + probed) + " simulations.");
            require(probed > 0, label + ": expected difference probes.");
            require(!outside, label + ": a probe left the bounds.");
            require(result.parameterValues[0] <= 2.0, label + ": reported " + std::to_string(result.parameterValues[0]) + ", past the bound of 2.");
            if (limit == 200) {
                require(approxEqual(result.parameterValues[0], 2.0, 1e-6) && approxEqual(result.parameterValues[1], 1.0, 1e-4),
                    label + ": expected the bound (2, 1), got (" + std::to_string(result.parameterValues[0]) + ", " + std::to_string(result.parameterValues[1]) + ").");
            } else {
                require(result.terminationReason == "maxIterationsReached", label + ": stopped with " + result.terminationReason + ".");
            }
        }
    }
}

// The same with a whole fit: the true rate (0.5) lies past the upper bound (0.45), so the best value is the bound itself, and the probe
// a step past it, which scores better, used to be reported as the answer. With differences and with exact gradients (which need no probes,
// so a fit takes one simulation a step).
void aFitPinnedAtItsBoundNeverReportsAProbe() {
    const auto measured = generateMeasuredSeries(0.5, 0.05, 40);
    for (const bool exact : {false, true}) for (const auto* backendId : {"nlopt-slsqp", "nlopt-mma"}) {
        const std::string label = std::string(backendId) + (exact ? " with exact gradients" : " with differences");
        konjugate::FittingProblem problem;
        problem.baseDocument = buildDocument(0.2, 0.01, 0.45);
        problem.measured = measured;
        problem.mapping = {{"sourceTemperature", 11, 1.0}, {"targetTemperature", 12, 1.0}};
        problem.tunableParameters = konjugate::findTunableParameters(problem.baseDocument);
        problem.optimizerBackendId = backendId;
        problem.options.maxIterations = 60;
        problem.options.exactGradients = exact;
        std::size_t simulations = 0;
        konjugate::FittingMonitor monitor;
        monitor.onTrial = [&](const konjugate::FittingTrialEvent& event) {
            simulations += 1;
            require(event.parameterValues.front() <= 0.45 && event.parameterValues.front() >= 0.01,
                label + ": a simulation ran outside the bounds, at " + std::to_string(event.parameterValues.front()) + ".");
            require(event.bestParameterValues.front() <= 0.45, label + ": a probe became the best so far.");
        };
        const auto report = konjugate::runParameterFit(problem, nullptr, monitor);
        const auto fitted = report.finalParameters.front().second;
        require(fitted <= 0.45, label + ": reported " + std::to_string(fitted) + ", past the bound of 0.45.");
        require(approxEqual(fitted, 0.45, 1e-6), label + ": expected the bound, 0.45, got " + std::to_string(fitted) + ".");
        // The starting values, then at most the limit.
        require(simulations <= 61 && report.evaluations == simulations,
            label + ": ran " + std::to_string(simulations) + " simulations with a limit of 60.");
        require(report.gradient.kind == (exact ? "exact" : "differences"), label + ": the report says the gradient was " + report.gradient.kind + ".");
        if (exact) require(report.evaluations == report.iterations.size() + 1, label + ": an exact gradient costs no probes, but " +
            std::to_string(report.evaluations) + " simulations ran for " + std::to_string(report.iterations.size()) + " steps.");
    }
}

// Recommendation 2: a point's probes run side by side and are recorded in the order they were asked for, so a fit is the same, to the
// bit, on one thread and on eight: the report, and every trial's values and score in the order the monitor saw them.
void probesSideBySideChangeNoNumber() {
    const auto measured = generateTwoParameterMeasuredSeries(0.5, 0.15, 0.05, 40);
    for (const auto* backendId : {"nlopt-slsqp", "nlopt-mma", "nlopt-ccsaq"}) {
        const auto fit = [&](std::size_t threads) {
            konjugate::FittingProblem problem;
            problem.baseDocument = buildTwoParameterDocument(0.2, 0.3);
            problem.measured = measured;
            problem.mapping = {{"sourceTemperature", 11, 1.0}, {"middleTemperature", 14, 1.0}, {"targetTemperature", 12, 1.0}};
            problem.tunableParameters = konjugate::findTunableParameters(problem.baseDocument);
            problem.optimizerBackendId = backendId;
            problem.options.maxIterations = 120;
            problem.options.probeThreads = threads;
            problem.options.exactGradients = false;
            std::vector<std::vector<double>> trials;
            konjugate::FittingMonitor monitor;
            monitor.onTrial = [&](const konjugate::FittingTrialEvent& event) {
                auto row = event.parameterValues;
                row.push_back(event.loss);
                row.push_back(event.bestLoss);
                row.insert(row.end(), event.bestParameterValues.begin(), event.bestParameterValues.end());
                trials.push_back(std::move(row));
            };
            const auto report = konjugate::runParameterFit(problem, nullptr, monitor);
            return std::make_pair(report, trials);
        };
        const auto [oneReport, oneTrials] = fit(1);
        const auto [eightReport, eightTrials] = fit(8);
        const std::string label = backendId;
        require(oneTrials.size() > 20, label + ": expected a fit with probes, got " + std::to_string(oneTrials.size()) + " simulations.");
        require(oneTrials == eightTrials, label + ": the trials differ between one thread and eight.");
        require(oneReport.finalLoss == eightReport.finalLoss && oneReport.evaluations == eightReport.evaluations
            && oneReport.terminationReason == eightReport.terminationReason, label + ": the reports differ between one thread and eight.");
        for (std::size_t index = 0; index < oneReport.finalParameters.size(); ++index) {
            require(oneReport.finalParameters[index] == eightReport.finalParameters[index], label + ": a fitted value differs.");
        }
        require(oneReport.iterations.size() == eightReport.iterations.size(), label + ": the steps differ.");
        for (std::size_t index = 0; index < oneReport.iterations.size(); ++index) {
            require(oneReport.iterations[index].loss == eightReport.iterations[index].loss
                && oneReport.iterations[index].parameterValues == eightReport.iterations[index].parameterValues, label + ": a step differs.");
        }
    }
}

// Recommendation 3: the gradient from the run's forward sensitivities agrees with central differences of the same runs, at three points,
// within a relative 1e-5 (the differences' own step halved to show they have converged that far), for the squared error against data.
void exactGradientsAgreeWithDifferences() {
    const auto measured = generateTwoParameterMeasuredSeries(0.5, 0.3, 0.05, 40);
    konjugate::FittingProblem problem;
    problem.baseDocument = buildTwoParameterDocument(0.2, 0.3);
    problem.measured = measured;
    problem.mapping = {{"sourceTemperature", 11, 1.0}, {"middleTemperature", 14, 1.0}, {"targetTemperature", 12, 1.0}};
    problem.tunableParameters = konjugate::findTunableParameters(problem.baseDocument);
    const auto measures = konjugate::makeFittingMeasures(problem);
    require(!konjugate::exactGradientUnavailable(problem, measures), "Exact gradients should be available for equations under Euler.");
    const auto scratch = std::filesystem::temp_directory_path() / "konjugateExactGradientTest.bin";
    const auto loss = [&](const std::vector<double>& values) { return konjugate::scoreFittingTrial(problem, measures, values, scratch).objective; };
    for (const auto& point : std::vector<std::vector<double>>{{0.2, 0.3}, {0.9, 0.1}, {0.45, 1.6}}) {
        konjugate::SensitivityRequest request;
        request.parameters = konjugate::sensitivityParameters(problem);
        const auto score = konjugate::scoreFittingTrial(problem, measures, point, scratch, &request);
        require(request.computed, "The run should work out its sensitivities: " + request.unavailable);
        require(score.hasGradient, "The squared error should give a gradient.");
        requireSameBits(score.objective, loss(point), "Asking for sensitivities changed the trial's score.");
        for (std::size_t index = 0; index < point.size(); ++index) {
            const auto central = [&](double step) {
                auto forward = point;
                auto backward = point;
                forward[index] += step;
                backward[index] -= step;
                return (loss(forward) - loss(backward)) / (2.0 * step);
            };
            const double step = 1e-4 * point[index];
            const double coarse = central(step);
            const double fine = central(step / 2.0);
            const double exact = score.objectiveGradient[index];
            const double scale = std::max(std::abs(fine), 1e-12);
            require(std::abs(coarse - fine) / scale < 1e-6, "The differences have not converged at parameter " + std::to_string(index) + ".");
            require(std::abs(exact - fine) / scale < 1e-5, "Parameter " + std::to_string(index) + " at (" + std::to_string(point[0]) + ", " +
                std::to_string(point[1]) + "): exact " + std::to_string(exact) + ", differences " + std::to_string(fine) + ".");
        }
    }
    std::error_code removeError;
    std::filesystem::remove(scratch, removeError);
}

// The examples the proposal measured (docs/proposals/tuningGradients.md): Tank Calibration fitted to its CSV, and the DC motor with its
// voltage held at 12 V and four of its parameters tuned so that its speed holds 20 rad/s with little current, an expression objective.
std::filesystem::path sourceRoot() { return std::filesystem::path(KONJUGATE_SOURCE_ROOT); }

boost::property_tree::ptree readExample(const std::filesystem::path& relative) {
    const auto payload = konjugate::readProject(sourceRoot() / relative);
    boost::property_tree::ptree document;
    std::istringstream input(payload.json);
    boost::property_tree::read_json(input, document);
    return document;
}

konjugate::FittingProblem tankProblem() {
    konjugate::FittingProblem problem;
    problem.baseDocument = readExample("examples/tankCalibration.kjt");
    std::ifstream csv(sourceRoot() / "examples" / "tankCalibrationMeasured.csv");
    std::stringstream text;
    text << csv.rdbuf();
    problem.measured = konjugate::parseInferenceCsv(text.str());
    problem.mapping = konjugate::autoMapColumnsToStates(problem.measured.columnNames, problem.baseDocument);
    problem.tunableParameters = konjugate::findTunableParameters(problem.baseDocument);
    return problem;
}

konjugate::FittingProblem motorProblem(std::size_t tuned) {
    konjugate::FittingProblem problem;
    problem.baseDocument = readExample("examples/dataSources/dcMotor.kjt");
    auto& voltage = problem.baseDocument.get_child("sharedParameters").begin()->second;
    voltage.put("mode", "constant");
    voltage.put("value", 12.0);
    const std::vector<std::pair<std::uint64_t, std::pair<double, double>>> bounds = {
        {201, {0.5, 8}}, {202, {0.001, 0.1}}, {203, {0.05, 2}}, {204, {0.05, 2}}, {205, {0.001, 0.5}}, {206, {0.005, 0.5}}};
    for (auto& term : problem.baseDocument.get_child("nodes").begin()->second.get_child("sourceTerms")) {
        for (auto& parameter : term.second.get_child("parameters")) {
            parameter.second.erase("tuning");
            const auto id = parameter.second.get<std::uint64_t>("id");
            for (std::size_t index = 0; index < tuned; ++index) {
                if (bounds[index].first != id) continue;
                parameter.second.put("tuning.minimum", bounds[index].second.first);
                parameter.second.put("tuning.maximum", bounds[index].second.second);
            }
        }
    }
    problem.tunableParameters = konjugate::findTunableParameters(problem.baseDocument);
    problem.objective = "integral((speed - 20)^2) + integral(current^2)*0.001";
    problem.objectiveVariables = {{"speed", konjugate::ObjectiveVariable::Kind::state, 3, "", 0.0},
                                  {"current", konjugate::ObjectiveVariable::Kind::state, 2, "", 0.0}};
    problem.targetTime = 2.0;
    problem.timeStep = 0.001;
    return problem;
}

// Recommendation 3's proof on the proposal's cases: the exact gradient within a relative 1e-5 of central differences at three points each.
void exampleGradientsAgreeWithDifferences() {
    struct Case {
        std::string name;
        konjugate::FittingProblem problem;
        std::vector<std::vector<double>> points;
    };
    // The model's own method, as its active run configuration names it.
    const auto withMethod = [](konjugate::FittingProblem problem, const std::string& method) {
        const auto active = problem.baseDocument.get<std::string>("activeRunConfigurationId", "");
        for (auto& run : problem.baseDocument.get_child("runConfigurations")) {
            if (run.second.get<std::string>("id", "") == active) run.second.put("method", method);
        }
        return problem;
    };
    std::vector<Case> cases;
    cases.push_back({"Tank", tankProblem(), {}});
    cases.push_back({"Motor", motorProblem(4), {}});
    for (const auto* method : {"rungeKutta4", "dormandPrince54", "tsit5", "rodas4", "rodas5p", "bdf"}) {
        // BDF's steps and order move with the parameters, so its whole-run differences converge only at a tight tolerance.
        const auto tight = [&](konjugate::FittingProblem problem) {
            if (std::string(method) != "bdf") return problem;
            for (auto& run : problem.baseDocument.get_child("runConfigurations")) run.second.put("tolerance.relative", 1e-11), run.second.put("tolerance.absolute", 1e-12);
            return problem;
        };
        cases.push_back({std::string("Tank, ") + method, tight(withMethod(tankProblem(), method)), {}});
        cases.push_back({std::string("Motor, ") + method, tight(withMethod(motorProblem(4), method)), {}});
    }
    // Stiff models under BDF (its staggered solve at each converged step): Robertson's reactions, two of its rate constants tuned, and
    // Van der Pol at mu = 10, its damping and its starting displacement tuned, at a tolerance its corrector converges to.
    {
        konjugate::FittingProblem problem;
        problem.baseDocument = readExample("benchmarks/chemistry/robertson/oneNode.kjt");
        for (auto& term : problem.baseDocument.get_child("nodes").begin()->second.get_child("sourceTerms")) {
            for (auto& parameter : term.second.get_child("parameters")) {
                const auto id = parameter.second.get<std::uint64_t>("id");
                if (id == 5) { parameter.second.put("tuning.minimum", 0.02); parameter.second.put("tuning.maximum", 0.08); }
                if (id == 6) { parameter.second.put("tuning.minimum", 5000.0); parameter.second.put("tuning.maximum", 20000.0); }
            }
        }
        problem.tunableParameters = konjugate::findTunableParameters(problem.baseDocument);
        problem.objective = "integral(a) + 10000*final(b)";
        problem.objectiveVariables = {{"a", konjugate::ObjectiveVariable::Kind::state, 2, "", 0.0}, {"b", konjugate::ObjectiveVariable::Kind::state, 3, "", 0.0}};
        problem.targetTime = 40.0;
        problem.timeStep = 4.0;
        auto stiff = withMethod(problem, "bdf");
        for (auto& run : stiff.baseDocument.get_child("runConfigurations")) run.second.put("tolerance.relative", 1e-9), run.second.put("tolerance.absolute", 1e-14);
        cases.push_back({"Robertson, bdf", stiff, {}});
    }
    {
        konjugate::FittingProblem problem;
        problem.baseDocument = readExample("benchmarks/oscillators/vanDerPol/mu10.kjt");
        auto& node = problem.baseDocument.get_child("nodes").begin()->second;
        node.get_child("states").begin()->second.put("tuning.minimum", 1.0);
        node.get_child("states").begin()->second.put("tuning.maximum", 3.0);
        for (auto& term : node.get_child("sourceTerms")) {
            if (const auto parameters = term.second.get_child_optional("parameters")) for (auto& parameter : *parameters) {
                if (parameter.second.get<std::uint64_t>("id") == 5) { parameter.second.put("tuning.minimum", 5.0); parameter.second.put("tuning.maximum", 20.0); }
            }
        }
        problem.tunableParameters = konjugate::findTunableParameters(problem.baseDocument);
        problem.objective = "integral(x^2) + final(y)";
        problem.objectiveVariables = {{"x", konjugate::ObjectiveVariable::Kind::state, 2, "", 0.0}, {"y", konjugate::ObjectiveVariable::Kind::state, 3, "", 0.0}};
        problem.targetTime = 2.0;
        problem.timeStep = 0.0625;
        auto stiff = withMethod(problem, "bdf");
        for (auto& run : stiff.baseDocument.get_child("runConfigurations")) run.second.put("tolerance.relative", 1e-9), run.second.put("tolerance.absolute", 1e-12);
        cases.push_back({"Van der Pol, bdf", stiff, {}});
    }
    for (auto& example : cases) {
        std::vector<double> start;
        for (const auto& tunable : example.problem.tunableParameters) start.push_back(tunable.initialValue);
        example.points.push_back(start);
        for (const double fraction : {0.3, 0.7}) {
            std::vector<double> point;
            for (const auto& tunable : example.problem.tunableParameters) {
                point.push_back(tunable.bounds.minimum + fraction * (tunable.bounds.maximum - tunable.bounds.minimum));
            }
            example.points.push_back(point);
        }
    }
    const auto scratch = std::filesystem::temp_directory_path() / "konjugateExampleGradientTest.bin";
    for (auto& example : cases) {
        const auto measures = konjugate::makeFittingMeasures(example.problem);
        const auto unavailable = konjugate::exactGradientUnavailable(example.problem, measures);
        require(!unavailable, example.name + ": exact gradients should be available, but " + (unavailable ? unavailable->message : std::string()));
        const auto loss = [&](const std::vector<double>& values) { return konjugate::scoreFittingTrial(example.problem, measures, values, scratch).objective; };
        for (const auto& point : example.points) {
            konjugate::SensitivityRequest request;
            request.parameters = konjugate::sensitivityParameters(example.problem);
            const auto score = konjugate::scoreFittingTrial(example.problem, measures, point, scratch, &request);
            require(score.hasGradient, example.name + ": no gradient: " + request.unavailable);
            requireSameBits(score.objective, loss(point), example.name + ": asking for sensitivities changed the trial's score.");
            for (std::size_t index = 0; index < point.size(); ++index) {
                const auto central = [&](double step) {
                    auto forward = point;
                    auto backward = point;
                    forward[index] += step;
                    backward[index] -= step;
                    return (loss(forward) - loss(backward)) / (2.0 * step);
                };
                const double coarse = central(1e-4 * point[index]);
                const double fine = central(0.5e-4 * point[index]);
                const double exact = score.objectiveGradient[index];
                const double scale = std::max(std::abs(fine), 1e-9 * std::max(1.0, std::abs(score.objective)));
                const std::string where = example.name + ", parameter " + std::to_string(example.problem.tunableParameters[index].parameterId) +
                    " at point " + std::to_string(&point - example.points.data());
                require(std::abs(coarse - fine) / scale < 1e-5, where + ": the differences have not converged (" + std::to_string(coarse) + ", " + std::to_string(fine) + ").");
                require(std::abs(exact - fine) / scale < 1e-5, where + ": exact " + std::to_string(exact) + ", differences " + std::to_string(fine) + ".");
            }
        }
    }
    std::error_code removeError;
    std::filesystem::remove(scratch, removeError);
}

// Decision 2: a run that works out its sensitivities gives the same samples, to the bit, as one that does not. Every example and benchmark
// model without a program or an FMU, its first 200 steps, with sensitivities asked for its parameters and initial values (at most eight).
void examplesRunTheSameWithSensitivities() {
    std::size_t compared = 0;
    std::size_t computed = 0;
    std::vector<std::filesystem::path> models;
    for (const auto* folder : {"examples", "benchmarks"}) {
        for (const auto& entry : std::filesystem::recursive_directory_iterator(sourceRoot() / folder)) {
            if (entry.path().extension() == ".kjt") models.push_back(entry.path());
        }
    }
    std::sort(models.begin(), models.end());
    for (const auto& path : models) {
        const std::filesystem::directory_entry entry(path);
        boost::property_tree::ptree document;
        try {
            document = readExample(std::filesystem::relative(entry.path(), sourceRoot()));
        } catch (const std::exception&) {
            continue;
        }
        std::ostringstream text;
        boost::property_tree::write_json(text, document, false);
        // A model with a Python program runs with the repository's SDK on its path (a C++ program or an FMU needs the app's toolchains).
        const bool programs = text.str().find("\"implementation\"") != std::string::npos;
        if ((programs && (text.str().find("\"kind\":\"python\"") == std::string::npos || text.str().find("\"kind\":\"cpp\"") != std::string::npos ||
            text.str().find("\"kind\":\"fmi\"") != std::string::npos)) || !konjugate::validateModel(document).valid) continue;
        const auto plan = konjugate::compileExecutionPlan(document);
        boost::property_tree::ptree configuration;
        double step = 0.01;
        if (const auto configurations = document.get_child_optional("runConfigurations")) {
            for (const auto& run : *configurations) {
                if (run.second.get<std::string>("id", "") != document.get<std::string>("activeRunConfigurationId", "")) continue;
                step = run.second.get<double>("globalTimeStep", step);
                for (const auto* key : {"method", "stepsPerGlobalStep"}) {
                    if (const auto value = run.second.get_optional<std::string>(key)) configuration.put(key, *value);
                }
                if (const auto tolerance = run.second.get_child_optional("tolerance")) configuration.put_child("tolerance", *tolerance);
            }
        }
        configuration.put("targetTime", 200 * step);
        configuration.put("globalTimeStep", step);
        configuration.put("outputInterval", step);
        if (programs) configuration.put("providers.python.sdkPath", (sourceRoot() / "engine" / "sdk" / "python").string());
        // The model's own method, and the stiff ones (whose steps are differentiated their own way), shorter. A model of more than a
        // thousand states runs its own method only: the spiking network's thousand neurons reset about a thousand times a millisecond,
        // each instant located, which keeps a stiff method at it for minutes and differentiates nothing the smaller models do not.
        const bool large = plan.stateIds.size() > 1000;
        for (const auto* method : {"", "rodas4", "rodas5p", "bdf"}) {
        if (*method && large) continue;
        if (*method) {
            configuration.put("method", method);
            configuration.put("targetTime", 50 * step);
        }
        konjugate::SensitivityRequest request;
        for (const auto& node : plan.nodes) {
            for (const auto& task : node.contributions) for (const auto& parameter : task.parameters) {
                if (request.parameters.size() < 6) request.parameters.push_back({parameter.controlId, false, parameter.controlId != parameter.id});
            }
        }
        for (std::size_t index = 0; index < plan.stateIds.size() && request.parameters.size() < 8; ++index) request.parameters.push_back({plan.stateIds[index], true, false});
        // Those whose influence reaches a program are left to differences, as a fit leaves them.
        const auto reasons = konjugate::parametersReachingPrograms(plan, request.parameters);
        for (std::size_t index = 0; index < reasons.size(); ++index) request.parameters[index].differenced = reasons[index].has_value();
        const auto plain = std::filesystem::temp_directory_path() / "konjugateSensitivityIdentityPlain.bin";
        const auto withSensitivities = std::filesystem::temp_directory_path() / "konjugateSensitivityIdentityWith.bin";
        // A model whose run fails at this step fails the same way with sensitivities on.
        std::string plainFailure;
        std::string failure;
        try {
            konjugate::runSimulation(document, configuration, plain);
        } catch (const std::exception& error) {
            plainFailure = error.what();
        }
        try {
            konjugate::runSimulation(document, configuration, withSensitivities, nullptr, nullptr, nullptr, &request);
        } catch (const std::exception& error) {
            failure = error.what();
        }
        require(plainFailure == failure, entry.path().filename().string() + ": failed differently with sensitivities on (" + plainFailure + " / " + failure + ").");
        if (!failure.empty()) {
            ++compared;
            continue;
        }
        const auto expected = konjugate::readSimulationSamples(plain);
        const auto actual = konjugate::readSimulationSamples(withSensitivities);
        require(expected.times == actual.times && expected.valuesByTime == actual.valuesByTime,
            entry.path().filename().string() + ": the samples differ with sensitivities on.");
        if (request.computed) {
            ++computed;
            require(request.samples.size() == actual.times.size(), entry.path().filename().string() + ": a sensitivity for every sample.");
        }
        ++compared;
        }
    }
    require(compared >= 200 && computed >= 110, "Expected the models to be compared (" + std::to_string(compared) + ", " + std::to_string(computed) + " with sensitivities).");
    std::cout << "Bit identity with sensitivities on: " << compared << " runs of the example and benchmark models (their own method, and Rodas4, Rodas5P and BDF for those of up to 1,000 states), "
              << computed << " of them with sensitivities worked out.\n";
}

// Recommendation 5: the jumps at located events. The bouncing-ball benchmark (benchmarks/mechanical/bouncingBall): the floor's damping makes
// the rate jump where the ball meets it, so the gradient through a contact is right only with the jump (without it Runge–Kutta 4 and
// Dormand–Prince were 2% out, and further after a second event). The drop height (an initial value), gravity and the floor's damping
// tuned, the objectives read across the first contact (about 0.4515 s) and, at the second point, a whole contact and the ball leaving
// the floor; under each method that locates events, within a relative 1e-4 of central differences at three points, wherever the
// differences have themselves converged that far (halving their step; an adaptive method's moving mesh can keep them from it). The jump
// is the continuous one, dtau/dp from the switching function: Runge–Kutta 4, whose fixed steps locate an event on a cubic through the
// step, agrees with it once its step resolves the contact (2^-12 s here; at the benchmark's 2^-9 s, h omega = 0.2 in contact, its own
// differences are up to 1% away in a small component).
void eventGradientsAgreeWithDifferences() {
    std::size_t compared = 0;
    std::size_t skipped = 0;
    for (const auto* method : {"rungeKutta4", "dormandPrince54", "rodas4", "rodas5p", "tsit5", "bdf"}) {
        for (const auto* expression : {"final(velocity)", "integral(height^2) + final(height)"}) {
            konjugate::FittingProblem problem;
            problem.baseDocument = readExample("benchmarks/mechanical/bouncingBall/bouncingBall.kjt");
            const auto active = problem.baseDocument.get<std::string>("activeRunConfigurationId", "");
            for (auto& run : problem.baseDocument.get_child("runConfigurations")) {
                if (run.second.get<std::string>("id", "") == active) run.second.put("method", method);
            }
            auto& states = problem.baseDocument.get_child("nodes").begin()->second.get_child("states");
            states.begin()->second.put("tuning.minimum", 0.5);
            states.begin()->second.put("tuning.maximum", 2.0);
            for (auto& term : problem.baseDocument.get_child("nodes").begin()->second.get_child("sourceTerms")) {
                if (const auto parameters = term.second.get_child_optional("parameters")) for (auto& parameter : *parameters) {
                    const auto id = parameter.second.get<std::uint64_t>("id");
                    if (id == 5) { parameter.second.put("tuning.minimum", 5.0); parameter.second.put("tuning.maximum", 15.0); }
                    if (id == 7) { parameter.second.put("tuning.minimum", 5.0); parameter.second.put("tuning.maximum", 40.0); }
                }
            }
            problem.tunableParameters = konjugate::findTunableParameters(problem.baseDocument);
            require(problem.tunableParameters.size() == 3, "Expected the height, gravity and damping tuned.");
            problem.objective = expression;
            problem.objectiveVariables = {{"height", konjugate::ObjectiveVariable::Kind::state, 2, "", 0.0},
                                          {"velocity", konjugate::ObjectiveVariable::Kind::state, 3, "", 0.0}};
            problem.targetTime = 0.46;
            problem.timeStep = std::string(method) == "rungeKutta4" ? 0.000244140625 : 0.001953125;
            const auto measures = konjugate::makeFittingMeasures(problem);
            const auto unavailable = konjugate::exactGradientUnavailable(problem, measures);
            const std::string label = std::string("Bouncing ball under ") + method + ", " + expression;
            require(!unavailable, label + ": exact gradients should be available, but " + (unavailable ? unavailable->message : std::string()));
            const auto scratch = std::filesystem::temp_directory_path() / "konjugateEventGradientTest.bin";
            const auto loss = [&](const std::vector<double>& values) { return konjugate::scoreFittingTrial(problem, measures, values, scratch).objective; };
            for (const auto& point : std::vector<std::vector<double>>{{1.0, 9.81, 20.0}, {0.8, 11.0, 30.0}, {1.2, 8.5, 12.0}}) {
                konjugate::SensitivityRequest request;
                request.parameters = konjugate::sensitivityParameters(problem);
                const auto score = konjugate::scoreFittingTrial(problem, measures, point, scratch, &request);
                require(score.hasGradient, label + ": no gradient: " + request.unavailable);
                std::vector<double> coarse(point.size()), fine(point.size());
                double largest = 0.0;
                for (std::size_t index = 0; index < point.size(); ++index) {
                    const auto central = [&](double step) {
                        auto forward = point;
                        auto backward = point;
                        forward[index] += step;
                        backward[index] -= step;
                        return (loss(forward) - loss(backward)) / (2.0 * step);
                    };
                    coarse[index] = central(1e-5 * point[index]);
                    fine[index] = central(0.5e-5 * point[index]);
                    largest = std::max(largest, std::abs(fine[index]));
                }
                // Each component against the gradient's largest, as a gradient is judged.
                const double scale = std::max(largest, 1e-9 * std::max(1.0, std::abs(score.objective)));
                for (std::size_t index = 0; index < point.size(); ++index) {
                    const std::string where = label + ", parameter " + std::to_string(index) + " at (" + std::to_string(point[0]) + ", " +
                        std::to_string(point[1]) + ", " + std::to_string(point[2]) + ")";
                    if (!(std::abs(coarse[index] - fine[index]) / scale < 1e-5)) {
                        ++skipped;
                        continue;
                    }
                    ++compared;
                    require(std::abs(score.objectiveGradient[index] - fine[index]) / scale < 1e-4,
                        where + ": exact " + std::to_string(score.objectiveGradient[index]) + ", differences " + std::to_string(fine[index]) + ".");
                }
            }
        }
    }
    // A fit through contacts: the drop height and the floor's damping tuned so the ball stays near 0.25 m over a second (two contacts), by
    // SLSQP with exact gradients and with differences, under each method: the same answer in fewer simulations.
    for (const auto* method : {"rungeKutta4", "dormandPrince54", "rodas4"}) {
        std::size_t simulations[2] = {0, 0};
        double losses[2] = {0.0, 0.0};
        double seconds[2] = {0.0, 0.0};
        for (const bool exact : {true, false}) {
            konjugate::FittingProblem problem;
            problem.baseDocument = readExample("benchmarks/mechanical/bouncingBall/bouncingBall.kjt");
            const auto active = problem.baseDocument.get<std::string>("activeRunConfigurationId", "");
            for (auto& run : problem.baseDocument.get_child("runConfigurations")) {
                if (run.second.get<std::string>("id", "") == active) run.second.put("method", method);
            }
            auto& state = problem.baseDocument.get_child("nodes").begin()->second.get_child("states").begin()->second;
            state.put("tuning.minimum", 0.5);
            state.put("tuning.maximum", 2.0);
            for (auto& term : problem.baseDocument.get_child("nodes").begin()->second.get_child("sourceTerms")) {
                if (const auto parameters = term.second.get_child_optional("parameters")) for (auto& parameter : *parameters) {
                    if (parameter.second.get<std::uint64_t>("id") == 7) { parameter.second.put("tuning.minimum", 5.0); parameter.second.put("tuning.maximum", 40.0); }
                }
            }
            problem.tunableParameters = konjugate::findTunableParameters(problem.baseDocument);
            problem.objective = "integral((height - 0.25)^2)";
            problem.objectiveVariables = {{"height", konjugate::ObjectiveVariable::Kind::state, 2, "", 0.0}};
            problem.targetTime = 1.0;
            problem.timeStep = 0.001953125;
            problem.optimizerBackendId = "nlopt-slsqp";
            problem.options.maxIterations = 300;
            problem.options.exactGradients = exact;
            const auto report = konjugate::runParameterFit(problem);
            simulations[exact ? 0 : 1] = report.evaluations;
            losses[exact ? 0 : 1] = report.finalLoss;
            seconds[exact ? 0 : 1] = report.elapsedSeconds;
            require(report.gradient.kind == (exact ? "exact" : "differences"), std::string(method) + ": the gradient was " + report.gradient.kind + ".");
        }
        require(simulations[0] < simulations[1], std::string(method) + ": exact gradients took " + std::to_string(simulations[0]) + " simulations, differences " +
            std::to_string(simulations[1]) + ".");
        require(losses[0] <= losses[1] * (1.0 + 1e-3), std::string(method) + ": exact gradients reached " + std::to_string(losses[0]) + ", differences " +
            std::to_string(losses[1]) + ".");
        std::cout << "Bouncing ball fit under " << method << ": " << simulations[0] << " simulations (" << seconds[0] << " s) with exact gradients, "
                  << simulations[1] << " (" << seconds[1] << " s) with differences; loss " << losses[0] << " and " << losses[1] << ".\n";
    }
    // Under Euler node by node the same model's gradient is exact for what Euler computes, which does not locate the contact: said so.
    {
        konjugate::FittingProblem problem;
        problem.baseDocument = readExample("benchmarks/mechanical/bouncingBall/bouncingBall.kjt");
        auto& state = problem.baseDocument.get_child("nodes").begin()->second.get_child("states").begin()->second;
        state.put("tuning.minimum", 0.5);
        state.put("tuning.maximum", 2.0);
        problem.tunableParameters = konjugate::findTunableParameters(problem.baseDocument);
        problem.objective = "final(height)";
        problem.objectiveVariables = {{"height", konjugate::ObjectiveVariable::Kind::state, 2, "", 0.0}};
        problem.targetTime = 0.46;
        problem.timeStep = 0.001953125;
        const auto measures = konjugate::makeFittingMeasures(problem);
        require(!konjugate::exactGradientUnavailable(problem, measures), "Euler node by node gives the bouncing ball an exact gradient.");
        require(konjugate::exactGradientNote(problem, measures).find("not located") != std::string::npos, "Under Euler the gradient says the switches are not located.");
    }
    require(compared >= 85, "Too few components compared: " + std::to_string(compared) + " (" + std::to_string(skipped) + " whose differences had not converged).");
    std::cout << "Event gradients: " << compared << " components within 1e-4 of differences (of the gradient's largest), " << skipped
              << " not compared (differences not converged).\n";
}

// Recommendation 7: Levenberg–Marquardt for measured data, one simulation a step from the residuals' exact Jacobian, and the automatic
// choice. Tank Calibration's fit, and a fit of four of the DC motor's parameters to its current and speed simulated with known values,
// reach BOBYQA's loss (to 1e-6 relative, or the data's zero) in fewer simulations than BOBYQA's 49 (the proposal's target: under 15).
void levenbergMarquardtFitsMeasuredData() {
    const auto fit = [](konjugate::FittingProblem problem, const std::string& backend) {
        problem.optimizerBackendId = backend;
        problem.options.maxIterations = 300;
        return konjugate::runParameterFit(problem);
    };
    // Tank Calibration, as the guide fits it.
    {
        const auto bobyqa = fit(tankProblem(), "nlopt-bobyqa");
        const auto lm = fit(tankProblem(), "konjugate-levenberg-marquardt");
        const auto chosen = fit(tankProblem(), "automatic");
        require(chosen.backend == "konjugate-levenberg-marquardt" && chosen.backendChoice == "leastSquares",
            "Automatic should choose Levenberg–Marquardt for measured data, chose " + chosen.backend + " (" + chosen.backendChoice + ").");
        require(lm.gradient.kind == "exact", "Levenberg–Marquardt's gradient: " + lm.gradient.kind + ".");
        require(lm.finalLoss <= bobyqa.finalLoss * (1.0 + 1e-6), "Tank: Levenberg–Marquardt reached " + std::to_string(lm.finalLoss) + ", BOBYQA " + std::to_string(bobyqa.finalLoss) + ".");
        require(lm.evaluations < 15, "Tank: Levenberg–Marquardt took " + std::to_string(lm.evaluations) + " simulations.");
        require(chosen.evaluations == lm.evaluations && chosen.finalLoss == lm.finalLoss, "Automatic should be Levenberg–Marquardt's fit exactly.");
        std::cout << "Tank Calibration: Levenberg–Marquardt " << lm.evaluations << " simulations to " << lm.finalLoss << " (" << lm.elapsedSeconds
                  << " s), BOBYQA " << bobyqa.evaluations << " to " << bobyqa.finalLoss << " (" << bobyqa.elapsedSeconds << " s).\n";
    }
    // The motor's four parameters from data simulated with known values (resistance 3, inductance 0.02, the torque constant 0.7 as the motor
    // term and as the generator term read it).
    {
        auto truth = motorProblem(4);
        for (auto& term : truth.baseDocument.get_child("nodes").begin()->second.get_child("sourceTerms")) {
            for (auto& parameter : term.second.get_child("parameters")) {
                const auto id = parameter.second.get<std::uint64_t>("id");
                if (id == 201) parameter.second.put("value", 3.0);
                if (id == 202) parameter.second.put("value", 0.02);
                if (id == 203 || id == 204) parameter.second.put("value", 0.7);
            }
        }
        boost::property_tree::ptree configuration;
        configuration.put("targetTime", 2.0);
        configuration.put("globalTimeStep", 0.001);
        configuration.put("outputInterval", 0.001);
        const auto scratch = std::filesystem::temp_directory_path() / "konjugateMotorTruth.bin";
        konjugate::runSimulation(truth.baseDocument, configuration, scratch);
        const auto samples = konjugate::readSimulationSamples(scratch);
        konjugate::InferenceSeries measured;
        measured.columnNames = {"current", "speed"};
        measured.timeStep = 0.001;
        const auto column = [&](std::uint64_t id) { return static_cast<std::size_t>(std::find(samples.stateIds.begin(), samples.stateIds.end(), id) - samples.stateIds.begin()); };
        for (const auto& row : samples.valuesByTime) measured.rows.push_back({row[column(2)], row[column(3)]});
        auto problem = motorProblem(4);
        problem.objective.clear();
        problem.objectiveVariables.clear();
        problem.measured = measured;
        problem.mapping = {{"current", 2, 1.0}, {"speed", 3, 1.0}};
        const auto bobyqa = fit(problem, "nlopt-bobyqa");
        const auto lm = fit(problem, "automatic");
        require(lm.backend == "konjugate-levenberg-marquardt", "Automatic should choose Levenberg–Marquardt for the motor's data.");
        require(lm.finalLoss <= std::max(bobyqa.finalLoss * (1.0 + 1e-6), 1e-12), "Motor: Levenberg–Marquardt reached " + std::to_string(lm.finalLoss) +
            ", BOBYQA " + std::to_string(bobyqa.finalLoss) + ".");
        require(lm.evaluations < 30 && lm.evaluations < bobyqa.evaluations, "Motor: Levenberg–Marquardt took " + std::to_string(lm.evaluations) +
            " simulations, BOBYQA " + std::to_string(bobyqa.evaluations) + ".");
        std::cout << "Motor, four parameters from data: Levenberg–Marquardt " << lm.evaluations << " simulations to " << lm.finalLoss << " (" << lm.elapsedSeconds
                  << " s), BOBYQA " << bobyqa.evaluations << " to " << bobyqa.finalLoss << " (" << bobyqa.elapsedSeconds << " s).\n";
    }
    // The other choices: an objective with an exact gradient is searched by SLSQP; differences asked for, by BOBYQA, saying why.
    {
        const auto slsqp = fit(motorProblem(4), "automatic");
        require(slsqp.backend == "nlopt-slsqp" && slsqp.backendChoice == "exactGradient", "An objective with an exact gradient: chose " + slsqp.backend + ".");
        auto problem = motorProblem(4);
        problem.options.exactGradients = false;
        const auto bobyqa = fit(problem, "automatic");
        require(bobyqa.backend == "nlopt-bobyqa" && bobyqa.backendChoice == "noExactGradient", "No exact gradient: chose " + bobyqa.backend + ".");
    }
}

void createNloptBackendRejectsAnUnrecognizedAlgorithmId() {
    bool threw = false;
    try {
        konjugate::createNloptBackend("nlopt-does-not-exist");
    } catch (const std::invalid_argument&) {
        threw = true;
    }
    require(threw, "Expected createNloptBackend() to reject an unrecognized algorithm id.");
}

void runParameterFitRejectsAnUnrecognizedBackendId() {
    const auto measured = generateMeasuredSeries(0.5, 0.05, 40);
    konjugate::FittingProblem problem;
    problem.baseDocument = buildDocument(0.2, 0.01, 2.0);
    problem.measured = measured;
    problem.mapping = {{"sourceTemperature", 11, 1.0}, {"targetTemperature", 12, 1.0}};
    problem.tunableParameters = konjugate::findTunableParameters(problem.baseDocument);
    problem.optimizerBackendId = "totally-invalid-backend";

    bool threw = false;
    try {
        konjugate::runParameterFit(problem);
    } catch (const std::invalid_argument&) {
        threw = true;
    }
    require(threw, "Expected runParameterFit() to reject an unrecognized optimizer backend id.");
}

void modelValidatorRejectsATuningInitialValueOutsideItsOwnBounds() {
    // The initial value (12.0) sits above the declared tuning maximum (2.0) -- a document like
    // this should never reach the fitting pipeline at all; validateModel() is the gate.
    const auto document = buildDocument(12.0, 0.01, 2.0);
    const auto validation = konjugate::validateModel(document);
    require(!validation.valid, "Expected a tunable parameter's initial value outside its own bounds to fail validation.");
    const bool hasExpectedIssue = std::any_of(validation.issues.begin(), validation.issues.end(),
        [](const auto& issue) { return issue.code == "parameterTuningInvalid"; });
    require(hasExpectedIssue, "Expected the parameterTuningInvalid validation issue code specifically.");
}

void runParameterFitRecoversAKnownRateAtItsOwnTuningBoundary() {
    // The true rate sits exactly at the declared minimum bound (0.4) -- a physically realistic
    // case (a parameter pinned at its floor) that a naive bounds implementation could clip away
    // from instead of settling on. Represents each remaining shape of backend (derivative-free
    // local, gradient-based local, global) with one algorithm rather than all nine, to keep this
    // fast; everyRemainingNloptAlgorithmRecoversAKnownRate() already exercises every algorithm id.
    constexpr double trueRate = 0.4;
    constexpr double minimumBound = 0.4;
    constexpr double maximumBound = 2.0;

    std::ostringstream json;
    json << R"json({
        "format": "konjugate",
        "version": 1,
        "nodes": [
            {"id": 1, "name": "Source", "states": [{"id": 11, "name": "Source temperature", "symbol": "sourceTemperature", "initialValue": 310}], "sourceTerms": []},
            {"id": 2, "name": "Target", "states": [{"id": 12, "name": "Target temperature", "symbol": "targetTemperature", "initialValue": 290}], "sourceTerms": []}
        ],
        "edges": [{
            "id": 3, "name": "Relaxation",
            "source": {"nodeId": 1, "stateId": 11}, "target": {"nodeId": 2, "stateId": 12},
            "parameters": [{"id": 13, "name": "Rate", "symbol": "rate", "value": )json" << trueRate
         << R"json(, "mode": "constant", "tuning": {"minimum": )json" << minimumBound << R"json(, "maximum": )json" << maximumBound << R"json(}}],
            "equation": "rate\\cdot(sourceTemperature-targetTemperature)",
            "equationModel": {
                "bindings": [
                    {"symbol": "sourceTemperature", "stateId": 11, "nodeId": 1},
                    {"symbol": "targetTemperature", "stateId": 12, "nodeId": 2},
                    {"symbol": "rate", "kind": "parameter", "parameterId": 13}
                ],
                "mathJson": ["Multiply", "rate", ["Add", "sourceTemperature", ["Negate", "targetTemperature"]]],
                "output": {"role": "target", "stateId": 12}
            }
        }]
    })json";
    boost::property_tree::ptree referenceDocument;
    std::istringstream input(json.str());
    boost::property_tree::read_json(input, referenceDocument);
    require(konjugate::validateModel(referenceDocument).valid, "The boundary-value fixture document should validate cleanly.");

    boost::property_tree::ptree configuration;
    configuration.put("targetTime", 0.05 * 39.0);
    configuration.put("globalTimeStep", 0.05);
    configuration.put("outputInterval", 0.05);
    const auto scratchPath = std::filesystem::temp_directory_path() / "konjugateFittingTestBoundaryReference.bin";
    konjugate::runSimulation(referenceDocument, configuration, scratchPath);
    const auto samples = konjugate::readSimulationSamples(scratchPath);
    std::error_code removeError;
    std::filesystem::remove(scratchPath, removeError);
    const auto indexOf = [&](std::uint64_t stateId) {
        return static_cast<std::size_t>(std::distance(samples.stateIds.begin(),
            std::find(samples.stateIds.begin(), samples.stateIds.end(), stateId)));
    };
    konjugate::InferenceSeries measured;
    measured.columnNames = {"sourceTemperature", "targetTemperature"};
    measured.timeStep = 0.05;
    const auto sourceIndex = indexOf(11);
    const auto targetIndex = indexOf(12);
    measured.rows.reserve(samples.valuesByTime.size());
    for (const auto& row : samples.valuesByTime) measured.rows.push_back({row[sourceIndex], row[targetIndex]});

    for (const std::string& backendId : {std::string("nlopt-bobyqa"), std::string("nlopt-slsqp"), std::string("nlopt-isres")}) {
        konjugate::FittingProblem problem;
        problem.baseDocument = buildDocument(1.2, minimumBound, maximumBound); // starts well away from the boundary
        problem.measured = measured;
        problem.mapping = {{"sourceTemperature", 11, 1.0}, {"targetTemperature", 12, 1.0}};
        problem.tunableParameters = konjugate::findTunableParameters(problem.baseDocument);
        problem.optimizerBackendId = backendId;
        problem.options.maxIterations = backendId == "nlopt-isres" ? 5000 : 300;

        const auto report = konjugate::runParameterFit(problem);
        const auto fittedRate = report.finalParameters.front().second;
        require(fittedRate >= minimumBound - 1e-6,
            backendId + ": fitted rate must never fall below its declared tuning minimum, got " + std::to_string(fittedRate));
        require(approxEqual(fittedRate, trueRate, 0.03),
            backendId + ": expected the rate to settle at its own bound (0.4), got " + std::to_string(fittedRate));
    }
}

void findTunableParametersIgnoresParametersWithoutTuning() {
    const auto document = buildDocument(0.5, 0.01, 2.0);
    const auto tunable = konjugate::findTunableParameters(document);
    require(tunable.size() == 1, "Expected the one parameter that declares tuning bounds.");
    require(tunable.front().parameterId == 13, "Expected the rate parameter's id.");
    require(approxEqual(tunable.front().bounds.minimum, 0.01, 1e-9), "Expected the declared minimum bound.");
    require(approxEqual(tunable.front().bounds.maximum, 2.0, 1e-9), "Expected the declared maximum bound.");
}

void autoMapColumnsToStatesMatchesBySymbolCaseInsensitively() {
    const auto document = buildDocument(0.5, 0.01, 2.0);
    const auto mapping = konjugate::autoMapColumnsToStates({"SourceTemperature", "unmatchedColumn", "targetTemperature"}, document);
    require(mapping.size() == 2, "Expected exactly the two columns that match a state symbol.");
    require(mapping[0].csvColumnName == "SourceTemperature" && mapping[0].stateId == 11, "Expected the source column mapped to state 11.");
    require(mapping[1].csvColumnName == "targetTemperature" && mapping[1].stateId == 12, "Expected the target column mapped to state 12.");
}

// Regression test for a real bug found in manual testing: a diverging fit can produce a
// non-finite loss (and, in principle, a non-finite parameter value). writeFittingReport() used to
// write hand-rolled JSON via raw std::ostringstream string concatenation, and C++'s default
// ostream formatting for a non-finite double prints the literal words "inf"/"-inf"/"nan" -- none
// of which are valid JSON tokens, so JSON.parse() on the JS side rejected the whole report
// outright rather than just this one field. writeFittingReport() now writes binary protobuf (see
// protocol/engineProtocol.proto's FittingReport message) instead, whose double fields natively
// represent Infinity/-Infinity/NaN -- this constructs a report with every kind of non-finite
// value in it and confirms each one round-trips exactly through a real decode, not just that the
// file parses as *something*.
void writeFittingReportPreservesNonFiniteValues() {
    konjugate::FittingReport report;
    report.backend = "nlopt-isres";
    report.converged = false;
    report.terminationReason = "diverging";
    report.finalLoss = std::numeric_limits<double>::infinity();
    report.iterations = {
        {1, std::numeric_limits<double>::quiet_NaN(), {0.5}},
        {2, -std::numeric_limits<double>::infinity(), {1.5}}
    };
    report.finalParameters = {{13, std::numeric_limits<double>::infinity()}};

    const auto scratchPath = std::filesystem::temp_directory_path() / "konjugateFittingReportNonFiniteTest.bin";
    konjugate::writeFittingReport(scratchPath, report);
    std::ifstream stream(scratchPath, std::ios::binary);
    const std::string bytes((std::istreambuf_iterator<char>(stream)), std::istreambuf_iterator<char>());
    std::error_code removeError;
    std::filesystem::remove(scratchPath, removeError);

    konjugate::protocol::FittingReport decoded;
    require(decoded.ParseFromString(bytes), "Expected the written report to parse as a valid FittingReport protobuf message.");
    require(std::isinf(decoded.final_loss()) && decoded.final_loss() > 0, "Expected finalLoss to round-trip as +Infinity exactly.");
    require(std::isnan(decoded.iterations(0).loss()), "Expected the first iteration's loss to round-trip as NaN exactly.");
    require(std::isinf(decoded.iterations(1).loss()) && decoded.iterations(1).loss() < 0, "Expected the second iteration's loss to round-trip as -Infinity exactly.");
    require(std::isinf(decoded.final_parameters(0).value()) && decoded.final_parameters(0).value() > 0,
        "Expected the fitted parameter's value to round-trip as +Infinity exactly.");
}

}

void fittingObjectiveSummarisesARunAndRejectsWhatIsNotANumber() {
    using Kind = konjugate::ObjectiveVariable::Kind;
    const std::vector<konjugate::ObjectiveVariable> variables = {
        {"block", Kind::state, 7, "", 0.0}, {"k", Kind::parameter, 3, "", 2.0}, {"reading", Kind::measured, 0, "reading", 0.0}};
    konjugate::ObjectiveData data;
    data.times = {0.0, 1.0, 2.0};
    data.states[7] = {1.0, 3.0, 5.0};
    data.measured["reading"] = {1.0, 2.0, 5.0};
    data.parameters[3] = 4.0;
    const auto value = [&](const std::string& text) { return konjugate::FittingObjective(text, variables).evaluate(data); };
    require(approxEqual(value("final(block)"), 5.0, 1e-12), "final reads the last sample.");
    require(approxEqual(value("max(block) - min(block)"), 4.0, 1e-12), "max and min read the extremes.");
    require(approxEqual(value("mean(block)"), 3.0, 1e-12), "mean averages the samples.");
    require(approxEqual(value("integral(block)"), 6.0, 1e-12), "integral is the trapezoid rule over the sample times.");
    require(approxEqual(value("integral((block - reading)^2)"), 0.5 * (0.0 + 1.0) + 0.5 * (1.0 + 0.0), 1e-12), "squared error integrates.");
    require(approxEqual(value("-2^2 + k"), 0.0, 1e-12), "unary minus binds looser than a power.");
    require(approxEqual(value("1e1 * 2 \xE2\x88\x92 3"), 17.0, 1e-12), "a typed minus sign and scientific notation are read.");
    for (const std::string bad : {"block", "final(unknown)", "final(final(block))", "final(block", "sqrt", "1 +", "", "wobble(block)"}) {
        bool rejected = false;
        try { value(bad); } catch (const std::invalid_argument&) { rejected = true; }
        require(rejected, "expected the objective '" + bad + "' to be rejected.");
    }
}

int main() {
    try {
        exactGradientsAgreeWithDifferences();
        exampleGradientsAgreeWithDifferences();
        eventGradientsAgreeWithDifferences();
        levenbergMarquardtFitsMeasuredData();
        examplesRunTheSameWithSensitivities();
        findTunableParametersIgnoresParametersWithoutTuning();
        autoMapColumnsToStatesMatchesBySymbolCaseInsensitively();
        writeFittingReportPreservesNonFiniteValues();
        runParameterFitRecoversAKnownRateViaBobyqa();
        runParameterFitRecoversAKnownRateViaGradientBasedSolver();
        everyRemainingNloptAlgorithmRecoversAKnownRate();
        runParameterFitRecoversTwoKnownRatesSimultaneously();
        everyLocalNloptAlgorithmStaysTrappedWhileIsresEscapes();
        createNloptBackendRejectsAnUnrecognizedAlgorithmId();
        runParameterFitRejectsAnUnrecognizedBackendId();
        modelValidatorRejectsATuningInitialValueOutsideItsOwnBounds();
        runParameterFitRecoversAKnownRateAtItsOwnTuningBoundary();
        fittingObjectiveSummarisesARunAndRejectsWhatIsNotANumber();
        finiteDifferenceProbesStayInsideTheBounds();
        gradientSearchesCountProbesAndNeverReturnOne();
        aFitPinnedAtItsBoundNeverReportsAProbe();
        probesSideBySideChangeNoNumber();
        std::cout << "Parameter fitting tests passed.\n";
        return 0;
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
