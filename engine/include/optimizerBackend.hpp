/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

#include <functional>
#include <memory>
#include <string>
#include <vector>

namespace konjugate {

struct ParameterBounds {
    double minimum = 0.0;
    double maximum = 0.0;
};

// One call per solver iteration/evaluation the backend chooses to report -- not necessarily
// every loss evaluation (a gradient-based backend's finite-difference probes don't each get
// their own progress update, only the point the solver actually steps to).
struct FittingProgressUpdate {
    std::size_t iteration = 0;
    double loss = 0.0;
    std::vector<double> parameterValues;
};

// Runs a full simulation trial and scores it against measured data -- see
// engine/src/parameterFitting.cpp. A black box to every backend: no analytic gradient exists,
// so gradient-based backends must finite-difference this themselves (see
// finiteDifferenceGradient.hpp).
using LossFunction = std::function<double(const std::vector<double>&)>;
// A gradient's difference probes, all of one point's at once, scored in the order given (docs/proposals/tuningGradients.md,
// recommendations 1 and 2): each is scored and counted like any trial, but is never a candidate for the best values, and they may be
// simulated side by side, their scores combined by index, so the gradient is the same on any number of cores.
using ProbeFunction = std::function<std::vector<double>(const std::vector<std::vector<double>>&)>;
// The loss and its gradient from one simulation, the gradient from the run's forward sensitivities (docs/proposals/tuningGradients.md,
// recommendation 3): returns the loss and writes one entry per coordinate into `gradient`; an entry this trial could not give is NaN,
// and is differenced.
using GradientFunction = std::function<double(const std::vector<double>&, std::vector<double>& gradient)>;

// A sum of squares from one simulation: returns the loss (the residuals' squares summed) and writes the residuals and their Jacobian (one
// row per residual, a column per coordinate); an empty Jacobian when this trial could not give one.
using ResidualFunction = std::function<double(const std::vector<double>&, std::vector<double>& residuals, std::vector<double>& jacobian)>;
// The residuals at each of a Jacobian's difference probes, all at once, in the order given (an empty list for one whose run failed): each
// is scored and counted like any trial, and is never a candidate for the best values (ProbeFunction's rules).
using ResidualProbeFunction = std::function<std::vector<std::vector<double>>(const std::vector<std::vector<double>>&)>;

// What a search minimises, and the ways it may learn its slope.
struct OptimizationObjective {
    LossFunction loss;
    // A gradient's difference probes; without one, the probes are calls of `loss`, one after another.
    ProbeFunction probe;
    // The loss with an exact gradient in one simulation, for the coordinates `exact` marks; the others are differenced.
    GradientFunction valueAndGradient;
    std::vector<unsigned char> exact;
    // For a fit to measured data with exact gradients: its residuals and their Jacobian (Levenberg–Marquardt's). A column of NaN is a
    // parameter left to differences, whose column `residualProbes` gives by differences of the residuals.
    ResidualFunction residuals;
    ResidualProbeFunction residualProbes;
    // Limits as real constraints, for a search that takes them (SLSQP) when their gradients are exact (docs/proposals/tuningGradients.md,
    // recommendation 7): from one simulation, the objective (with no penalty) and its gradient, and each limit's value, at most 0 when it
    // holds, with its gradient (row-major, a row per limit). Empty when the limits are penalties instead.
    std::size_t constraintCount = 0;
    std::function<double(const std::vector<double>&, std::vector<double>& gradient, std::vector<double>& constraints,
                         std::vector<double>& constraintGradients)> constrained;
};
using FittingProgressCallback = std::function<void(const FittingProgressUpdate&)>;

struct FittingOptions {
    // The most simulations one search may run: every call of the loss, a gradient's difference probes included.
    std::size_t maxIterations = 200;
    double tolerance = 1e-8;
    // Stop the search after this many seconds (0 for no limit), keeping the best found. Checked between simulations, so a
    // single long simulation can overrun it.
    double maxSeconds = 0.0;
    // How many of a gradient's probes may be simulated at once (0 for one per core); 1 runs them one after another. The numbers are the
    // same either way.
    std::size_t probeThreads = 0;
    // Whether a gradient search may take its gradient from the runs' forward sensitivities where they are exact; false differences every
    // gradient, as before them (for comparing the two).
    bool exactGradients = true;
};

struct OptimizationResult {
    std::vector<double> parameterValues;
    double loss = 0.0;
    std::size_t iterations = 0;
    bool converged = false;
    std::string terminationReason;
};

// One pluggable solver. Concrete backends (NLopt algorithms, ...) wrap a real optimization
// library behind this interface, so the fitting loop and the UI only ever depend on this, not on
// any specific library -- see engine/src/nloptBackend.cpp for the first concrete implementation.
class OptimizerBackend {
public:
    virtual ~OptimizerBackend() = default;
    virtual std::string id() const = 0;
    // Whether the search asks for a gradient at all.
    virtual bool usesGradient() const { return false; }
    virtual OptimizationResult optimize(const OptimizationObjective& objective, const std::vector<double>& initialValues,
        const std::vector<ParameterBounds>& bounds, const FittingOptions& options,
        const FittingProgressCallback& onProgress) const = 0;
    // The loss alone, and optionally the probes: gradients, where asked for, by differences.
    OptimizationResult optimize(const LossFunction& loss, const std::vector<double>& initialValues,
        const std::vector<ParameterBounds>& bounds, const FittingOptions& options,
        const FittingProgressCallback& onProgress, const ProbeFunction& probe = {}) const {
        return optimize(OptimizationObjective{loss, probe, {}, {}, {}, {}, 0, {}}, initialValues, bounds, options, onProgress);
    }
};

}
