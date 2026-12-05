/* Copyright © 2026 Zenin Easa Panthakkalakath */

#include "nloptBackend.hpp"
#include "finiteDifferenceGradient.hpp"
#include <nlopt.hpp>
#include <limits>
#include <stdexcept>

namespace konjugate {
namespace {

struct AlgorithmInfo {
    nlopt::algorithm algorithm;
    // Asks for a gradient, which costs difference probes counted against the limit by this backend rather than by NLopt's maxeval.
    bool gradientBased = false;
};

// A vector, not a map -- order here is the declared, user-facing order (derivative-free first,
// then gradient-based; see nloptAlgorithmIds()'s doc comment), which a std::map's alphabetical
// key order would silently scramble.
//
// LD_LBFGS is deliberately excluded: in this vcpkg NLopt build it routes through the optional
// "luksan" feature (LGPL-licensed, off by default -- see vcpkg.json's nlopt entry), and fails at
// runtime ("attempting to use NLOPT_LD_LBFGS, but Luksan code disabled") without it. Enabling an
// LGPL component is a licensing decision, not a build-config one -- left out here rather than
// silently opted into. Every algorithm below is NLopt's own native implementation (not
// Luksan-derived), so none of them carry that tradeoff.
//
// ISRES (a global, population-based evolution strategy) stands in for CMA-ES: this vcpkg build
// of NLopt has no LN_CMAES entry in its algorithm enum at all (confirmed against the installed
// nlopt.hpp), so it isn't a build-config choice like LBFGS above -- it simply isn't offered by
// this library build. ISRES fills the same "global, derivative-free, good for messy/multi-modal
// loss surfaces" role and is present in every NLopt build.
const std::vector<std::pair<std::string, AlgorithmInfo>>& algorithmTable() {
    static const std::vector<std::pair<std::string, AlgorithmInfo>> table = {
        {"nlopt-bobyqa", {nlopt::LN_BOBYQA}},
        {"nlopt-cobyla", {nlopt::LN_COBYLA}},
        {"nlopt-neldermead", {nlopt::LN_NELDERMEAD}},
        {"nlopt-praxis", {nlopt::LN_PRAXIS}},
        {"nlopt-sbplx", {nlopt::LN_SBPLX}},
        {"nlopt-isres", {nlopt::GN_ISRES}},
        {"nlopt-slsqp", {nlopt::LD_SLSQP, true}},
        {"nlopt-mma", {nlopt::LD_MMA, true}},
        {"nlopt-ccsaq", {nlopt::LD_CCSAQ, true}},
    };
    return table;
}

const AlgorithmInfo* findAlgorithm(const std::string& algorithmId) {
    for (const auto& [id, info] : algorithmTable()) if (id == algorithmId) return &info;
    return nullptr;
}

// A small, explicit mapping rather than relying on a specific NLopt version's string-conversion
// helper -- keeps this file buildable against whatever NLopt release vcpkg happens to resolve.
std::string describeNloptResult(nlopt::result outcome) {
    switch (outcome) {
    case nlopt::SUCCESS: return "success";
    case nlopt::STOPVAL_REACHED: return "stopValueReached";
    case nlopt::FTOL_REACHED: return "functionToleranceReached";
    case nlopt::XTOL_REACHED: return "parameterToleranceReached";
    case nlopt::MAXEVAL_REACHED: return "maxIterationsReached";
    case nlopt::MAXTIME_REACHED: return "maxTimeReached";
    default: return "failed (" + std::to_string(static_cast<int>(outcome)) + ")";
    }
}

// The context nlopt's C-style callback carries through its opaque void* data pointer -- captures
// everything the objective wrapper needs without relying on any global/static state, so this
// backend is safe to use from multiple fit runs (even concurrently, though the fitting CLI never
// does that today).
struct NloptContext {
    const LossFunction* loss = nullptr;
    const ProbeFunction* probe = nullptr;
    const FittingProgressCallback* onProgress = nullptr;
    const std::vector<ParameterBounds>* bounds = nullptr;
    std::size_t iteration = 0;
    // Every simulation counts against the limit, a gradient's probes included: NLopt's own maxeval counts only its calls, each of
    // which costs 1 + 2n simulations when it asks for a gradient.
    std::size_t budget = 0;
    std::size_t simulations = 0;
    bool budgetSpent = false;
    // The best point the search itself evaluated (never a probe), for when the search is stopped before NLopt can say.
    double bestLoss = std::numeric_limits<double>::infinity();
    std::vector<double> bestPoint;
};

double nloptObjective(const std::vector<double>& point, std::vector<double>& gradient, void* data) {
    auto* context = static_cast<NloptContext*>(data);
    // A gradient search stops when the point and its probes would pass the limit, after the point alone when there is room for it. A
    // derivative-free search is left to NLopt's maxeval, one simulation per call, exactly as before (PRAXIS may take one call past it).
    const std::size_t probes = gradient.empty() ? 0 : finiteDifferenceProbeCount(point, *context->bounds);
    if (context->simulations + 1 > context->budget) {
        context->budgetSpent = true;
        throw nlopt::forced_stop();
    }
    const bool affordGradient = context->simulations + 1 + probes <= context->budget;
    context->simulations += 1;
    const double loss = (*context->loss)(point);
    if (loss < context->bestLoss || context->bestPoint.empty()) {
        context->bestLoss = loss;
        context->bestPoint = point;
    }
    context->iteration += 1;
    if (*context->onProgress) (*context->onProgress)({context->iteration, loss, point});
    if (!gradient.empty()) {
        if (!affordGradient) {
            context->budgetSpent = true;
            throw nlopt::forced_stop();
        }
        const ProbeFunction counted = [context](const std::vector<std::vector<double>>& probePoints) {
            context->simulations += probePoints.size();
            return (*context->probe)(probePoints);
        };
        gradient = finiteDifferenceGradient(counted, point, loss, *context->bounds);
    }
    return loss;
}

class NloptOptimizerBackend final : public OptimizerBackend {
public:
    explicit NloptOptimizerBackend(std::string algorithmId) : algorithmId_(std::move(algorithmId)) {}

    std::string id() const override { return algorithmId_; }

    OptimizationResult optimize(const LossFunction& loss, const std::vector<double>& initialValues,
        const std::vector<ParameterBounds>& bounds, const FittingOptions& options,
        const FittingProgressCallback& onProgress, const ProbeFunction& probe) const override {
        const auto* info = findAlgorithm(algorithmId_);
        if (!info) throw std::invalid_argument("Unrecognized NLopt algorithm id: " + algorithmId_);
        const auto dimension = initialValues.size();
        nlopt::opt solver(info->algorithm, static_cast<unsigned>(dimension));
        std::vector<double> lower(dimension), upper(dimension);
        for (std::size_t index = 0; index < dimension; ++index) {
            lower[index] = bounds[index].minimum;
            upper[index] = bounds[index].maximum;
        }
        solver.set_lower_bounds(lower);
        solver.set_upper_bounds(upper);
        solver.set_maxeval(static_cast<int>(options.maxIterations));
        solver.set_xtol_rel(options.tolerance);

        static const FittingProgressCallback noProgress = [](const FittingProgressUpdate&) {};
        NloptContext context;
        context.loss = &loss;
        // Without a probe function of the caller's, the probes are calls of the loss, one after another.
        const ProbeFunction probeByLoss = [&loss](const std::vector<std::vector<double>>& points) {
            std::vector<double> scores;
            scores.reserve(points.size());
            for (const auto& point : points) scores.push_back(loss(point));
            return scores;
        };
        context.probe = probe ? &probe : &probeByLoss;
        context.onProgress = onProgress ? &onProgress : &noProgress;
        context.bounds = &bounds;
        context.budget = info->gradientBased ? options.maxIterations : std::numeric_limits<std::size_t>::max();
        solver.set_min_objective(nloptObjective, &context);

        OptimizationResult result;
        result.parameterValues = initialValues;
        try {
            const auto outcome = solver.optimize(result.parameterValues, result.loss);
            result.converged = outcome > 0;
            result.terminationReason = describeNloptResult(outcome);
        } catch (const std::exception& error) {
            if (context.budgetSpent) {
                // The limit, reached by counting probes: the same outcome as NLopt's own maxeval, with the best point the search made.
                result.converged = nlopt::MAXEVAL_REACHED > 0;
                result.terminationReason = describeNloptResult(nlopt::MAXEVAL_REACHED);
                if (!context.bestPoint.empty()) {
                    result.parameterValues = context.bestPoint;
                    result.loss = context.bestLoss;
                }
            } else {
                result.converged = false;
                result.terminationReason = error.what();
            }
        }
        result.iterations = context.iteration;
        return result;
    }

private:
    std::string algorithmId_;
};

}

std::vector<std::string> nloptAlgorithmIds() {
    std::vector<std::string> ids;
    ids.reserve(algorithmTable().size());
    for (const auto& [id, info] : algorithmTable()) ids.push_back(id);
    return ids;
}

std::unique_ptr<OptimizerBackend> createNloptBackend(const std::string& algorithmId) {
    if (!findAlgorithm(algorithmId)) throw std::invalid_argument("Unrecognized NLopt algorithm id: " + algorithmId);
    return std::make_unique<NloptOptimizerBackend>(algorithmId);
}

}
