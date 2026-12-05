/* Copyright © 2026 Zenin Easa Panthakkalakath */

#include "finiteDifferenceGradient.hpp"
#include <algorithm>
#include <cmath>

namespace konjugate {
namespace {

enum class Difference { none, central, forward, backward };

struct Probe {
    Difference difference = Difference::none;
    double step = 0.0;
};

// Where the two probes of one dimension go. A pure relative step vanishes at exactly zero, so it is floored: an absolute step is still
// meaningful there, just not scaled to the parameter's own magnitude.
Probe probeFor(double value, const ParameterBounds& bound, double relativeStep) {
    const double step = std::max(1e-8, std::abs(value) * relativeStep);
    const double lower = std::min(bound.minimum, bound.maximum);
    const double upper = std::max(bound.minimum, bound.maximum);
    if (!(upper > lower)) return {};
    if (value + step <= upper && value - step >= lower) return {Difference::central, step};
    // One-sided toward the side with more room, the step shrunk if needed so that both probes (one and two steps away) stay inside.
    const double above = upper - value;
    const double below = value - lower;
    if (above >= below) return {Difference::forward, std::min(step, above / 2.0)};
    return {Difference::backward, std::min(step, below / 2.0)};
}

}

std::size_t finiteDifferenceProbeCount(const std::vector<double>& point, const std::vector<ParameterBounds>& bounds) {
    std::size_t count = 0;
    for (std::size_t index = 0; index < point.size(); ++index) {
        if (index >= bounds.size() || probeFor(point[index], bounds[index], 1e-4).difference != Difference::none) count += 2;
    }
    return count;
}

std::vector<double> finiteDifferenceGradient(const LossFunction& probe, const std::vector<double>& point, double valueAtPoint,
    const std::vector<ParameterBounds>& bounds, double relativeStep) {
    std::vector<double> gradient(point.size(), 0.0);
    for (std::size_t index = 0; index < point.size(); ++index) {
        // A dimension without bounds (only direct callers of this function) is differenced centrally, as it always was.
        const auto where = index < bounds.size() ? probeFor(point[index], bounds[index], relativeStep)
            : Probe{Difference::central, std::max(1e-8, std::abs(point[index]) * relativeStep)};
        const double step = where.step;
        switch (where.difference) {
        case Difference::none:
            break;
        case Difference::central: {
            auto forward = point;
            forward[index] += step;
            auto backward = point;
            backward[index] -= step;
            gradient[index] = (probe(forward) - probe(backward)) / (2.0 * step);
            break;
        }
        case Difference::forward:
        case Difference::backward: {
            // f'(p) = (-3 f(p) + 4 f(p + h) - f(p + 2h)) / 2h, with h negative for the backward difference.
            const double signedStep = where.difference == Difference::forward ? step : -step;
            // Clamped as well, so that rounding in p + 2h cannot put a probe an ulp past the bound.
            const double lower = std::min(bounds[index].minimum, bounds[index].maximum);
            const double upper = std::max(bounds[index].minimum, bounds[index].maximum);
            auto one = point;
            one[index] = std::clamp(point[index] + signedStep, lower, upper);
            auto two = point;
            two[index] = std::clamp(point[index] + 2.0 * signedStep, lower, upper);
            const double atOne = probe(one);
            const double atTwo = probe(two);
            gradient[index] = (-3.0 * valueAtPoint + 4.0 * atOne - atTwo) / (2.0 * signedStep);
            break;
        }
        }
    }
    return gradient;
}

}
