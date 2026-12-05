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
    virtual OptimizationResult optimize(const LossFunction& loss, const std::vector<double>& initialValues,
        const std::vector<ParameterBounds>& bounds, const FittingOptions& options,
        const FittingProgressCallback& onProgress, const ProbeFunction& probe = {}) const = 0;
};

}
