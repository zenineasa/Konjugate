/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

// Konjugate's own Levenberg–Marquardt (docs/proposals/tuningGradients.md, recommendation 7): for a fit to measured data whose residuals'
// Jacobian the runs' forward sensitivities give exactly, Gauss–Newton steps damped as far as each needs, one simulation a step. Box bounds
// are kept by projecting each step onto them, a parameter at a bound its gradient pushes past held there for the step; the damping follows
// Nielsen's rule from how well the step's predicted reduction came true. Every simulation counts against the limit.

#include "optimizerBackend.hpp"

#include <memory>
#include <string>

namespace konjugate {

inline constexpr const char* levenbergMarquardtBackendId = "konjugate-levenberg-marquardt";

std::unique_ptr<OptimizerBackend> createLevenbergMarquardtBackend();

}
