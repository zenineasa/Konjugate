/* Copyright © 2026 Zenin Easa Panthakkalakath */

#include "levenbergMarquardt.hpp"
#include "finiteDifferenceGradient.hpp"

#include <Eigen/Dense>

#include <algorithm>
#include <cmath>
#include <limits>
#include <stdexcept>

namespace konjugate {
namespace {

class LevenbergMarquardtBackend final : public OptimizerBackend {
public:
    std::string id() const override { return levenbergMarquardtBackendId; }
    bool usesGradient() const override { return true; }

    using OptimizerBackend::optimize;
    OptimizationResult optimize(const OptimizationObjective& objective, const std::vector<double>& initialValues,
        const std::vector<ParameterBounds>& bounds, const FittingOptions& options,
        const FittingProgressCallback& onProgress) const override {
        if (!objective.residuals) throw std::invalid_argument("Levenberg–Marquardt fits measured data with exact gradients, which this fit does not have.");
        const auto count = initialValues.size();
        const auto clamp = [&](std::size_t index, double value) {
            const double lower = std::min(bounds[index].minimum, bounds[index].maximum);
            const double upper = std::max(bounds[index].minimum, bounds[index].maximum);
            return std::clamp(value, lower, upper);
        };
        OptimizationResult result;
        std::size_t simulations = 0;
        std::size_t iteration = 0;
        // One simulation: its loss, residuals and Jacobian, reported as a step of the search.
        const auto evaluate = [&](const std::vector<double>& point, std::vector<double>& residuals, std::vector<double>& jacobian) {
            ++simulations;
            const double loss = objective.residuals(point, residuals, jacobian);
            ++iteration;
            if (onProgress) onProgress({iteration, loss, point});
            return loss;
        };
        std::vector<double> point(count);
        for (std::size_t index = 0; index < count; ++index) point[index] = clamp(index, initialValues[index]);
        std::vector<double> residuals, jacobian;
        if (options.maxIterations < 1) {
            result.parameterValues = point;
            result.terminationReason = "maxIterationsReached";
            return result;
        }
        double loss = evaluate(point, residuals, jacobian);
        result.parameterValues = point;
        result.loss = loss;
        const auto usable = [&](double value, const std::vector<double>& rows, const std::vector<double>& slopes) {
            return std::isfinite(value) && !rows.empty() && slopes.size() == rows.size() * count;
        };
        // The columns of parameters left to differences (NaN from the run), filled where the Jacobian is used: at the start and at each
        // accepted point, never at a trial that may be refused. Each residual's row by finiteDifferenceGradient's probes (inside the
        // bounds, one-sided at a bound), all the residuals from the same probes. Says why not when the limit leaves no room for them or a
        // probe failed.
        enum class Filled { yes, noRoom, failed };
        const auto fillDifferenced = [&](const std::vector<double>& at, const std::vector<double>& rows, std::vector<double>& slopes) {
            std::vector<unsigned char> differenced(count, 0);
            bool any = false;
            for (std::size_t row = 0; row < rows.size(); ++row) for (std::size_t column = 0; column < count; ++column) {
                if (!std::isfinite(slopes[row * count + column])) differenced[column] = 1, any = true;
            }
            if (!any) return Filled::yes;
            if (!objective.residualProbes) return Filled::failed;
            if (simulations + finiteDifferenceProbeCount(at, bounds, &differenced) > options.maxIterations) return Filled::noRoom;
            // Where the probes go, in finiteDifferenceGradient's order; then each residual's row from the same probes.
            std::vector<std::vector<double>> probePoints;
            finiteDifferenceGradient([&](const std::vector<std::vector<double>>& points) {
                probePoints = points;
                return std::vector<double>(points.size(), 0.0);
            }, at, 0.0, bounds, 1e-4, &differenced);
            simulations += probePoints.size();
            const auto probed = objective.residualProbes(probePoints);
            for (const auto& values : probed) if (values.size() != rows.size()) return Filled::failed;
            std::vector<double> rowValues(probePoints.size());
            for (std::size_t row = 0; row < rows.size(); ++row) {
                for (std::size_t index = 0; index < probePoints.size(); ++index) rowValues[index] = probed[index][row];
                const auto slope = finiteDifferenceGradient([&](const std::vector<std::vector<double>>&) { return rowValues; }, at, rows[row], bounds, 1e-4, &differenced);
                for (std::size_t column = 0; column < count; ++column) if (differenced[column]) slopes[row * count + column] = slope[column];
            }
            return Filled::yes;
        };
        if (!usable(loss, residuals, jacobian) || fillDifferenced(point, residuals, jacobian) != Filled::yes) {
            result.terminationReason = "failed (no exact gradient)";
            return result;
        }
        double damping = -1.0;
        double growth = 2.0;
        std::vector<double> trialResiduals, trialJacobian;
        while (true) {
            const auto rows = static_cast<Eigen::Index>(residuals.size());
            const Eigen::Map<const Eigen::Matrix<double, Eigen::Dynamic, Eigen::Dynamic, Eigen::RowMajor>> J(jacobian.data(), rows, static_cast<Eigen::Index>(count));
            const Eigen::Map<const Eigen::VectorXd> r(residuals.data(), rows);
            const Eigen::MatrixXd normal = J.transpose() * J;
            const Eigen::VectorXd gradient = J.transpose() * r;
            // Marquardt's damping, without units: it multiplies each parameter's own diagonal below, so a parameter's scale is counted once.
            if (damping < 0.0) damping = 1e-3;
            // The parameters free to move: not at a bound the descent pushes past.
            std::vector<std::size_t> free;
            for (std::size_t index = 0; index < count; ++index) {
                const bool atLower = point[index] <= std::min(bounds[index].minimum, bounds[index].maximum) && gradient[static_cast<Eigen::Index>(index)] > 0.0;
                const bool atUpper = point[index] >= std::max(bounds[index].minimum, bounds[index].maximum) && gradient[static_cast<Eigen::Index>(index)] < 0.0;
                if (!atLower && !atUpper) free.push_back(index);
            }
            double largestSlope = 0.0;
            for (const auto index : free) largestSlope = std::max(largestSlope, std::abs(gradient[static_cast<Eigen::Index>(index)]));
            if (free.empty() || largestSlope <= 1e-15 * std::max(1.0, loss)) {
                result.converged = true;
                result.terminationReason = "gradientVanished";
                break;
            }
            // (J^T J + damping diag(J^T J)) step = -J^T r on the free parameters.
            const auto size = static_cast<Eigen::Index>(free.size());
            Eigen::MatrixXd system(size, size);
            Eigen::VectorXd right(size);
            for (Eigen::Index row = 0; row < size; ++row) {
                for (Eigen::Index column = 0; column < size; ++column) system(row, column) = normal(static_cast<Eigen::Index>(free[row]), static_cast<Eigen::Index>(free[column]));
                system(row, row) += damping * std::max(normal(static_cast<Eigen::Index>(free[row]), static_cast<Eigen::Index>(free[row])), 1e-300);
                right[row] = -gradient[static_cast<Eigen::Index>(free[row])];
            }
            const Eigen::VectorXd step = system.ldlt().solve(right);
            std::vector<double> trial = point;
            for (Eigen::Index row = 0; row < size; ++row) trial[free[row]] = clamp(free[row], point[free[row]] + step[row]);
            // The step taken, after projection, and the reduction the linear model predicts for it.
            Eigen::VectorXd taken(static_cast<Eigen::Index>(count));
            double moved = 0.0, scale = 0.0;
            for (std::size_t index = 0; index < count; ++index) {
                taken[static_cast<Eigen::Index>(index)] = trial[index] - point[index];
                moved += taken[static_cast<Eigen::Index>(index)] * taken[static_cast<Eigen::Index>(index)];
                scale += point[index] * point[index];
            }
            if (std::sqrt(moved) <= options.tolerance * (std::sqrt(scale) + options.tolerance)) {
                result.converged = true;
                result.terminationReason = "parameterToleranceReached";
                break;
            }
            const double predicted = loss - (r + J * taken).squaredNorm();
            if (simulations + 1 > options.maxIterations) {
                result.converged = true;
                result.terminationReason = "maxIterationsReached";
                break;
            }
            const double trialLoss = evaluate(trial, trialResiduals, trialJacobian);
            const double ratio = predicted > 0.0 ? (loss - trialLoss) / predicted : -1.0;
            if (std::isfinite(trialLoss) && trialLoss < loss && usable(trialLoss, trialResiduals, trialJacobian)) {
                const double reduction = (loss - trialLoss) / std::max(loss, 1e-300);
                // Accepted, and its point kept even if its differenced columns cannot be had: the search then ends there.
                const auto filled = fillDifferenced(trial, trialResiduals, trialJacobian);
                point = trial;
                loss = trialLoss;
                residuals.swap(trialResiduals);
                jacobian.swap(trialJacobian);
                result.parameterValues = point;
                result.loss = loss;
                damping *= std::max(1.0 / 3.0, 1.0 - std::pow(2.0 * std::min(ratio, 1.0) - 1.0, 3.0));
                growth = 2.0;
                if (filled != Filled::yes) {
                    result.converged = filled == Filled::noRoom;
                    result.terminationReason = filled == Filled::noRoom ? "maxIterationsReached" : "failed (a difference probe failed)";
                    break;
                }
                if (reduction <= 1e-15) {
                    result.converged = true;
                    result.terminationReason = "functionToleranceReached";
                    break;
                }
            } else {
                damping *= growth;
                growth *= 2.0;
                if (!(damping < 1e300)) {
                    result.converged = true;
                    result.terminationReason = "functionToleranceReached";
                    break;
                }
            }
        }
        result.iterations = iteration;
        return result;
    }
};

}

std::unique_ptr<OptimizerBackend> createLevenbergMarquardtBackend() {
    return std::make_unique<LevenbergMarquardtBackend>();
}

}
