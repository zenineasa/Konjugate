/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

// Event location for the whole-model methods (docs/proposals/integrators.md, Event location): a model's switching conditions, each a
// comparison inside a piecewise equation's condition, watched through their switching functions g = a - b; each condition latched
// through a step, so a step never integrates across a switch; a crossing found after a step on the step's own interpolant, the step
// retaken to end exactly on it, and the latch flipped there. Plain C++ with no dependency beyond the standard library: the engine
// includes it, and C++ code export pastes it into the program it writes, so the exported program locates the same events.

#include "stepScratch.hpp"
#include <algorithm>
#include <cmath>
#include <concepts>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <stdexcept>
#include <utility>
#include <vector>

#ifndef KONJUGATE_INTEGRATORS_STAGE_REJECTED
#define KONJUGATE_INTEGRATORS_STAGE_REJECTED
namespace konjugate::integrators {

// Thrown by an evaluation at a stage to say its states are outside what it can compute (a program's OutOfDomain, or a value that is not a
// finite number): an adaptive or stiff method rejects the step and tries a smaller one, as it does for too large an error
// (docs/proposals/programSdkV2.md, Exceptions and non-finite values). At the step's start, or with the error control off, it stops the run.
struct StageRejected : std::runtime_error {
    using std::runtime_error::runtime_error;
};

// After each step the method accepts, `events.accepted(time, step, states)` when the events object has one (the engine's: programs'
// memory advanced, docs/proposals/programSdkV2.md); whether the derivative at the step's end must be worked out again because what it
// reads changed. Never called for a step rejected or taken again to land on an event.
template <typename Events>
bool acceptedStep(Events& events, double time, double step, const std::vector<double>& states) {
    if constexpr (requires { { events.accepted(time, step, states) } -> std::convertible_to<bool>; }) return events.accepted(time, step, states);
    else return false;
}

// After an event the step landed on (or one found at a step's very start), once the step is accepted: `events.reset(time, states)` when the
// events object has one, applying the resets that fire there to `states` (docs/proposals/resetAtEvent.md); whether a state changed, so the
// derivative where the step ended is worked out again from the new values.
template <typename Events>
bool resetAtEvent(Events& events, double time, std::vector<double>& states) {
    if constexpr (requires { { events.reset(time, states) } -> std::convertible_to<bool>; }) return events.reset(time, states);
    else return false;
}

// Where the model's right-hand side jumps without an event located there (a schedule's corner the step landed on, a condition read afresh
// at a step's start), before the method starts again from `states`: `events.restarting(time, states)` when the events object has one,
// which may set states anew (the engine's, in the mass-matrix form: the algebraic states found again on the model as it now is); whether
// a state changed.
template <typename Events>
bool restartAt(Events& events, double time, std::vector<double>& states) {
    if constexpr (requires { { events.restarting(time, states) } -> std::convertible_to<bool>; }) return events.restarting(time, states);
    else return false;
}

}
#endif

namespace konjugate::integrators {

// A switching condition's comparison: its condition holds when g = a - b is below, at most, above or at least zero.
enum : unsigned char { switchingLess = 0, switchingLessEqual = 1, switchingGreater = 2, switchingGreaterEqual = 3 };

inline bool switchingHolds(unsigned char comparison, double g) {
    switch (comparison) {
    case switchingLess: return g < 0.0;
    case switchingLessEqual: return g <= 0.0;
    case switchingGreater: return g > 0.0;
    default: return g >= 0.0;
    }
}

// A model's switching conditions and what the event location knows of them. `evaluate(time, states, values)` writes every switching
// function's value at (time, states) into `values`. The latches are what the equations read for the conditions through a step (1 holds,
// 0 does not); a condition is armed to be located again once its function has moved away from zero after its last event, so one that
// would flip straight back (a diode at zero current) does not make events without end; and a global step stops locating once one
// condition has flipped `limit` times in it, reading its conditions as they are at each step's start for the rest of it (chattering).
// The count is each condition's own: a thousand neurons firing once each in a step of a network's burst is no chattering.
template <typename Evaluate>
struct Switching {
    Evaluate evaluate;
    std::vector<unsigned char> comparisons;
    std::vector<double> latches;
    std::vector<unsigned char> armed;
    // Each function's largest magnitude seen, for how far from zero counts as away.
    std::vector<double> scales;
    // Per function, 1 for a comparison in a reset's condition (docs/proposals/resetAtEvent.md): once flipped, it is armed again as soon as it
    // is clear of zero by twice what it was past zero at its event, not by a part of its largest magnitude, so a ball's bounce lower than
    // that part of its first height is still seen. Empty when the model has no resets: every function is armed by its magnitude.
    std::vector<unsigned char> resetArming;
    std::vector<double> overshoots;
    std::size_t limit = 100;
    // How many times each condition has flipped in this global step, and those that have (to clear only them).
    std::vector<std::uint32_t> flipsThisGlobalStep;
    std::vector<std::size_t> flippedThisGlobalStep;
    bool chattering = false;
    // Whether the latches have been read once: a change at a global step's start after that is an event (a switch on the boundary, or
    // one an Update, a control or a schedule made), the first reading of a run is not.
    bool established = false;
    // The events located, (time, condition), appended as they happen; the caller takes them.
    std::vector<std::pair<double, std::size_t>> fired;
    // Scratch.
    std::vector<double> values;
    std::vector<double> point;
    std::vector<std::size_t> candidates;
    std::vector<std::size_t> flipping;
    std::vector<double> flippingOvershoots;
    std::vector<std::size_t> probing;
    // A change put at a step's start `floorStart` that was found at `floorTime`, just after it (models with resets only).
    double floorStart = std::numeric_limits<double>::quiet_NaN();
    double floorTime = std::numeric_limits<double>::quiet_NaN();
    // The reset conditions' functions that flipped at the last event, and its instant (models with resets only), for landed().
    std::vector<std::size_t> lastFlipped;
    double lastFired = std::numeric_limits<double>::quiet_NaN();

    Switching(Evaluate evaluateFunctions, std::vector<unsigned char> functionComparisons)
        : evaluate(std::move(evaluateFunctions)), comparisons(std::move(functionComparisons)), latches(comparisons.size(), 0.0),
          armed(comparisons.size(), 1), scales(comparisons.size(), 0.0), flipsThisGlobalStep(comparisons.size(), 0), values(comparisons.size(), 0.0) {}

    bool active() const { return !comparisons.empty(); }

    // Every condition read afresh and armed: a run's start, or states replaced.
    void reset() {
        std::fill(armed.begin(), armed.end(), static_cast<unsigned char>(1));
        std::fill(scales.begin(), scales.end(), 0.0);
        established = false;
    }

    // A global step's start: each armed condition latched as it holds there (Updates, controls and schedules may have changed it since
    // the last step), a condition that flipped at an event and has not yet moved away from zero kept as the event left it.
    void beginGlobalStep(double time, const std::vector<double>& states) {
        for (const auto index : flippedThisGlobalStep) flipsThisGlobalStep[index] = 0;
        flippedThisGlobalStep.clear();
        chattering = false;
        relatch(time, states, established);
        established = true;
    }

    void relatch(double time, const std::vector<double>& states, bool record = false) {
        evaluate(time, states, values);
        for (std::size_t index = 0; index < comparisons.size(); ++index) {
            scales[index] = std::max(scales[index], std::abs(values[index]));
            rearm(index, values[index]);
            if (!armed[index]) continue;
            const double holds = switchingHolds(comparisons[index], values[index]) ? 1.0 : 0.0;
            if (record && holds != latches[index]) fired.emplace_back(time, index);
            latches[index] = holds;
        }
    }

    // A step's start: only while chattering, each condition read as it is.
    void beginStep(double time, const std::vector<double>& states) {
        if (chattering) relatch(time, states);
    }

    bool disagrees(std::size_t index, double g) const { return switchingHolds(comparisons[index], g) != (latches[index] != 0.0); }

    // A condition that flipped is located again once its function is clear of zero, on either side: on the latched side it has moved on,
    // on the other it has turned back (a motion sliding along the switch), which is a change of its own.
    void rearm(std::size_t index, double g) {
        if (armed[index]) return;
        if (!resetArming.empty() && resetArming[index]) {
            if (std::abs(g) > 2.0 * overshoots[index]) armed[index] = 1;
        } else if (std::abs(g) > 1e-10 * scales[index]) {
            armed[index] = 1;
        }
    }

    // After a step from t0 to t1 (`at(time, states)` writing the states at any time within it, the step's own interpolant): whether an
    // armed condition no longer holds as latched at t1, and if so the earliest time it changes, found by bisection to a tolerance of
    // 1e-12 of the step or rounding, as `eventTime` (the end of the final bracket, where the change has happened), with the conditions
    // that have changed there in `flipping`. Conditions that agree at t1 and have moved away from zero are armed again.
    template <typename At>
    bool locate(double t0, double t1, At&& at, double& eventTime) {
        if (!active() || chattering) return false;
        point.resize(0);
        at(t1, point);
        evaluate(t1, point, values);
        candidates.clear();
        // The reset conditions still waiting, from their last event, to move away from zero.
        probing.clear();
        for (std::size_t index = 0; index < resetArming.size(); ++index) if (resetArming[index] && !armed[index]) probing.push_back(index);
        for (std::size_t index = 0; index < comparisons.size(); ++index) {
            scales[index] = std::max(scales[index], std::abs(values[index]));
            rearm(index, values[index]);
            if (armed[index] && disagrees(index, values[index])) candidates.push_back(index);
        }
        // A reset's condition that flipped at the event this step starts from, and agrees at its end, may have left and come back within
        // the step (a ball hopping off the floor and back): looked for close to the start and further out, the earliest found taken as a
        // change, so the step is cut where the condition stopped holding and the return is located after it.
        double upper = t1;
        if (!resetArming.empty()) {
            probing.erase(std::remove_if(probing.begin(), probing.end(), [&](std::size_t index) { return disagrees(index, values[index]); }), probing.end());
            if (!probing.empty()) {
                for (double fraction = 0x1p-44; fraction < 0.8 && upper == t1; fraction = fraction < 0.25 ? fraction * 4.0 : fraction + 0.25) {
                    const double time = t0 + fraction * (t1 - t0);
                    if (!(time > t0 && time < t1)) continue;
                    at(time, point);
                    evaluate(time, point, values);
                    for (const auto index : probing) {
                        if (!disagrees(index, values[index]) || !(std::abs(values[index]) > 2.0 * overshoots[index])) continue;
                        armed[index] = 1;
                        candidates.push_back(index);
                        upper = time;
                    }
                }
            }
            if (candidates.empty()) return false;
        }
        if (candidates.empty()) return false;
        const auto anyChanged = [&](double time) {
            at(time, point);
            evaluate(time, point, values);
            for (const auto index : candidates) if (disagrees(index, values[index])) return true;
            return false;
        };
        // After a change put at this step's start, the step is looked through from where that change was found: just past it, a reset's
        // condition is still a rounding on the side it left (the floor a ball has just left), which is no change of its own.
        double low = t0;
        if (!resetArming.empty() && t0 == floorStart && floorTime > t0 && floorTime < upper) low = floorTime;
        double high = upper;
        const double tolerance = 1e-12 * (t1 - t0) + 4.0 * std::numeric_limits<double>::epsilon() * std::max(std::abs(t0), std::abs(t1));
        if (anyChanged(low)) {
            high = low;
        } else {
            while (high - low > tolerance) {
                const double middle = low + 0.5 * (high - low);
                if (!(middle > low && middle < high)) break;
                (anyChanged(middle) ? high : low) = middle;
            }
        }
        // The conditions that have changed, read where they have; then a change within the tolerance of either end is put at that end,
        // so no step is left a sliver long (a switch on a global step's boundary is found at the next step's very start).
        at(high, point);
        evaluate(high, point, values);
        flipping.clear();
        flippingOvershoots.clear();
        for (const auto index : candidates) {
            if (!disagrees(index, values[index])) continue;
            flipping.push_back(index);
            flippingOvershoots.push_back(std::abs(values[index]));
        }
        // With resets, a crossing can follow an event within a few roundings (a ball leaving the floor it reached): put at an end too is a
        // change closer to it than the shortest step a method can take, so none is left a step it would refuse.
        const double snap = resetArming.empty() ? tolerance
            : std::max(tolerance, 16.0 * std::numeric_limits<double>::epsilon() * std::max(std::abs(t0), std::abs(t1)));
        const double located = high;
        if (high - t0 <= snap) high = t0;
        else if (t1 - high <= snap) high = t1;
        if (!resetArming.empty() && high == t0 && located > t0) {
            floorStart = t0;
            floorTime = located;
        }
        // A change put at an end is as far past zero there as it is: a reset's condition waits until it is clear of that too.
        if (!resetArming.empty() && high != located) {
            at(high, point);
            evaluate(high, point, values);
            for (std::size_t position = 0; position < flipping.size(); ++position) {
                flippingOvershoots[position] = std::max(flippingOvershoots[position], std::abs(values[flipping[position]]));
            }
        }
        eventTime = high;
        return !flipping.empty();
    }

    // The step has landed on the event: the conditions found changing there flip and wait to move away from zero before they are
    // located again. Once a condition has flipped `limit` times in a global step, the rest of it reads its conditions as they are at each
    // step's start.
    void fire(double time) {
        for (std::size_t position = 0; position < flipping.size(); ++position) {
            const auto index = flipping[position];
            latches[index] = latches[index] != 0.0 ? 0.0 : 1.0;
            armed[index] = 0;
            if (!flipsThisGlobalStep[index]++) flippedThisGlobalStep.push_back(index);
            if (flipsThisGlobalStep[index] >= limit) chattering = true;
            if (!resetArming.empty() && resetArming[index]) overshoots[index] = flippingOvershoots[position];
            fired.emplace_back(time, index);
        }
        if (!resetArming.empty()) {
            lastFlipped = flipping;
            lastFired = time;
        }
        flipping.clear();
    }

    // At an event the step landed on, before its resets (docs/proposals/resetAtEvent.md): the state the step retaken to land there reached
    // can end a rounding on the other side of a slow crossing. A reset's condition that flipped at the event counts that reading in what it
    // was past zero there, so the reading is not taken, right after the event, as a change of its own.
    void landed(double time, const std::vector<double>& states) {
        if (resetArming.empty() || !(time == lastFired)) return;
        evaluate(time, states, values);
        for (const auto index : lastFlipped) {
            if (resetArming[index] && !armed[index]) overshoots[index] = std::max(overshoots[index], std::abs(values[index]));
        }
    }
};

// The cubic Hermite interpolant of a step from (t0, y0, f0) to (t1, y1, f1), at `time`, for the states `integrated` marks; every other
// state holds y0. Third order in time, which keeps a fourth-order method's order in the states it lands on.
inline void hermiteAt(double t0, double t1, const std::vector<double>& y0, const std::vector<double>& f0, const std::vector<double>& y1,
                      const std::vector<double>& f1, const std::vector<unsigned char>& integrated, double time, std::vector<double>& out) {
    const double width = t1 - t0;
    const double s = width > 0.0 ? (time - t0) / width : 0.0;
    const double s2 = s * s;
    const double s3 = s2 * s;
    out.resize(y0.size());
    for (std::size_t index = 0; index < y0.size(); ++index) {
        if (!integrated[index]) { out[index] = y0[index]; continue; }
        out[index] = (2.0 * s3 - 3.0 * s2 + 1.0) * y0[index] + (s3 - 2.0 * s2 + s) * width * f0[index] + (-2.0 * s3 + 3.0 * s2) * y1[index] +
            (s3 - s2) * width * f1[index];
    }
}

// Runge–Kutta 4 for one global step, as rungeKutta4GlobalStep (the same arithmetic, so with no event it gives that function's numbers),
// with events located: after each step a changed condition is found on the step's cubic Hermite interpolant (its end's derivative one
// more evaluation, taken only then), the step is retaken from its start to end on the event, the condition flips, and the rest of the
// step is taken to return to the method's grid, so the global step still ends where it would. `evaluate(step, stage, time, states,
// derivatives)` as for rungeKutta4GlobalStep; a stage numbered 4 or more is an extra evaluation (a retaken step's, or an end's
// derivative), never the global step's first.
template <typename Evaluate, typename SwitchingType>
void rungeKutta4GlobalStepWithEvents(double startTime, double globalStep, std::size_t steps, std::vector<double>& states,
                                     const std::vector<unsigned char>& integrated, SwitchingType& switching, Evaluate&& evaluate) {
    const std::size_t count = states.size();
    StepScratch scratch;
    auto& k1 = scratch.zeros(count);
    auto& k2 = scratch.zeros(count);
    auto& k3 = scratch.zeros(count);
    auto& k4 = scratch.zeros(count);
    auto& stage = scratch.copy(states);
    auto& next = scratch.copy(states);
    auto& endRates = scratch.zeros(count);
    const double h = globalStep / static_cast<double>(steps);
    // One step of the method from (time, states) of length `length` into `next`; `first` numbers its stages 0 to 3, otherwise 4 to 7.
    const auto take = [&](std::size_t step, bool first, double time, double length) {
        const double half = 0.5 * length;
        const std::size_t offset = first ? 0 : 4;
        evaluate(step, offset + 0, time, static_cast<const std::vector<double>&>(states), k1);
        for (std::size_t index = 0; index < count; ++index) if (integrated[index]) stage[index] = states[index] + half * k1[index];
        evaluate(step, offset + 1, time + half, static_cast<const std::vector<double>&>(stage), k2);
        for (std::size_t index = 0; index < count; ++index) if (integrated[index]) stage[index] = states[index] + half * k2[index];
        evaluate(step, offset + 2, time + half, static_cast<const std::vector<double>&>(stage), k3);
        for (std::size_t index = 0; index < count; ++index) if (integrated[index]) stage[index] = states[index] + length * k3[index];
        evaluate(step, offset + 3, time + length, static_cast<const std::vector<double>&>(stage), k4);
        for (std::size_t index = 0; index < count; ++index) {
            next[index] = integrated[index] ? states[index] + length * (k1[index] + 2.0 * k2[index] + 2.0 * k3[index] + k4[index]) / 6.0 : states[index];
        }
    };
    for (std::size_t step = 0; step < steps; ++step) {
        const double gridStart = startTime + static_cast<double>(step) * h;
        double time = gridStart;
        bool firstOfStep = true;
        // Within the grid step: steps to the next event, until the grid step's end is reached.
        while (true) {
            switching.beginStep(time, states);
            const double length = firstOfStep ? h : (gridStart + h) - time;
            take(step, firstOfStep, time, length);
            const double end = time + length;
            bool endRatesTaken = false;
            const auto at = [&](double when, std::vector<double>& out) {
                if (when == time) { out = states; return; }
                if (when == end) { out = next; return; }
                if (!endRatesTaken) {
                    evaluate(step, std::size_t{8}, end, static_cast<const std::vector<double>&>(next), endRates);
                    endRatesTaken = true;
                }
                hermiteAt(time, end, states, k1, next, endRates, integrated, when, out);
            };
            double eventTime = 0.0;
            if (!switching.locate(time, end, at, eventTime)) {
                for (std::size_t index = 0; index < count; ++index) if (integrated[index]) states[index] = next[index];
                break;
            }
            if (eventTime > time) {
                take(step, false, time, eventTime - time);
                for (std::size_t index = 0; index < count; ++index) if (integrated[index]) states[index] = next[index];
            }
            switching.fire(eventTime);
            // The resets that fire at the event; a reset may set a state no stage integrates (a counter), so every stage starts from the
            // values they left.
            if (resetAtEvent(switching, eventTime, states)) stage = states;
            time = eventTime;
            firstOfStep = false;
            if (!(time < gridStart + h)) break;
        }
    }
}

}
