/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

#include "optimizerBackend.hpp"
#include <vector>

namespace konjugate {

// The gradient of the loss at `point` by differences, every probe inside `bounds` (docs/proposals/tuningGradients.md, recommendation 1):
// central differences where a step either way stays inside, and a second-order one-sided difference toward the inside where it would
// not, so a parameter at its bound costs the same two probes and keeps the same order of accuracy. A parameter whose bounds are equal
// gets no probes and a zero gradient. `valueAtPoint` is the loss already computed at `point`, which the one-sided formula uses.
// Every probe point is made first and handed to `probe` at once, in a fixed order (per parameter: the forward probe then the backward
// one, or the near then the far one), and the results are combined by index, so the gradient does not depend on how they were run.
// Each probe is one full simulation trial (see parameterFitting.cpp), which the caller scores as a probe: counted, never the best values.
// Shared by every gradient-requiring backend so the step size and the bounds are the same whichever solver is driving it.
// With `only`, just the dimensions it marks are differenced; the others' entries are left zero and cost no probes.
std::vector<double> finiteDifferenceGradient(const ProbeFunction& probe, const std::vector<double>& point, double valueAtPoint,
    const std::vector<ParameterBounds>& bounds, double relativeStep = 1e-4, const std::vector<unsigned char>* only = nullptr);

// How many probes finiteDifferenceGradient() runs at `point` (for the dimensions `only` marks, with it): what a gradient costs, in
// simulations, before it is asked for.
std::size_t finiteDifferenceProbeCount(const std::vector<double>& point, const std::vector<ParameterBounds>& bounds,
    const std::vector<unsigned char>* only = nullptr);

}
