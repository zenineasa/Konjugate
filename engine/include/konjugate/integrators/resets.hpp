/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

// Resets at events (docs/proposals/resetAtEvent.md): a rule, kept under the Rate state it sets, giving that state a new value at the
// instant a condition becomes true ("when h < 0: v⁺ = −e·v"). This is the part every method shares: whether each condition held when it
// was last read, the resets that fire on its edge, every one reading the values just before the instant, applied together, and the
// conditions read again for the next round at the same instant, up to a limit. Where the instant comes from is the caller's: located by
// event location under the whole-model methods (the conditions then read their switching functions' latches), or a substep's end under
// Euler, node by node. Plain C++ with no dependency beyond the standard library: the engine includes it, and code export pastes it into the
// program it writes, so the exported program applies the same resets.

#include <cmath>
#include <cstddef>
#include <vector>

namespace konjugate::integrators {

// A crossing's side of zero, of its function g = a - b (docs/proposals/resetAtEvent.md, Addendum: crossing operators): 0 below, 1 above, 2
// exactly on it, 3 not a number.
inline unsigned char crossingSide(double g) {
    if (!(g == g)) return 3;
    return g < 0.0 ? 0 : g > 0.0 ? 1 : 2;
}

// Whether a change of side from `before` to `after` is a crossing in `direction` (1 rises, -1 falls, 2 either): from below to above, or onto
// zero, rises; from above to below, or onto zero, falls. Leaving zero, where a jump or the start put it, is no crossing.
inline bool crossingFires(int direction, unsigned char before, unsigned char after) {
    const bool rises = before == 0 && (after == 1 || after == 2);
    const bool falls = before == 1 && (after == 0 || after == 2);
    return direction == 1 ? rises : direction == -1 ? falls : direction == 2 && (rises || falls);
}

// One reset applied: when, which (its place in the resets), in which round at that instant (0 the first), and its state's value before and
// after.
struct ResetFiring {
    double time = 0.0;
    std::size_t reset = 0;
    std::size_t round = 0;
    double before = 0.0;
    double after = 0.0;
};

// `held(time, states, out)` writes into `out` whether each reset's condition holds now, 1 or 0; `values(time, states, firing, out)` writes
// into `out[r]` the new value of each reset r that `firing` marks, from `states` as they are (the values just before). `states[r]` is the
// place of reset r's state in the states, `crosses[r]` 1 when it fires on any change of its condition rather than on its becoming true.
// Resets of one state are listed in the order they are written under it: when two that set it fire in one round, the first is taken.
// `adds[r]` 1 for a reset that adds (x⁺ = x + Δ, a kick): its value is Δ, and every kick of a state firing in one round is added, in the
// order listed, to what the state is after that round's setting reset (the first listed), or to its value just before when none sets it,
// so kicks at the same instant add up and the order they are written in changes nothing but rounding.
// `crossing[r]` 1 for a reset whose condition holds a crossing (x ↗ 1): `held` then reads its guard, and it fires only in an instant's first
// round, when the caller has marked `crossed[r]` (its crossing happened along the flow) and its guard holds; never in a later round, since a
// reset's jump is no crossing.
template <typename Held, typename Values>
struct Resets {
    Held heldOf;
    Values valuesOf;
    std::vector<std::size_t> states;
    std::vector<unsigned char> crosses;
    std::vector<unsigned char> adds;
    std::vector<unsigned char> crossing;
    // Set by the caller before apply(): each crossing that happened along the flow at this instant; cleared by apply().
    std::vector<unsigned char> crossed;
    std::size_t roundLimit = 100;
    // Whether each condition held when it was last read.
    std::vector<unsigned char> held;
    // The resets applied, appended as they happen; the caller takes them.
    std::vector<ResetFiring> fired;
    // A conflict, the first one met: two resets of one state firing in one round; the second was not taken. `conflictTaken` is the one taken.
    bool conflict = false;
    double conflictTime = 0.0;
    std::size_t conflictTaken = 0;
    std::size_t conflictDropped = 0;
    // Kicks added together: how many times a round added two or more kicks to one state, and the first time it did (when, a kick of it, and
    // how many), for the run to say.
    std::size_t kickInstants = 0;
    double kicksTime = 0.0;
    std::size_t kicksReset = 0;
    std::size_t kicksCount = 0;
    // Why apply() stopped short, when it did: a reset that kept firing for roundLimit rounds at one instant (`endless`, the reset), or a
    // new value that is not a finite number (`notFinite`, the reset). Both stop the run; the caller says so.
    bool endless = false;
    bool notFinite = false;
    std::size_t culprit = 0;
    double stoppedAt = 0.0;
    // Scratch.
    std::vector<unsigned char> now;
    std::vector<unsigned char> firing;
    std::vector<double> newValues;
    std::vector<unsigned char> taken;
    std::vector<std::size_t> rounds;
    std::vector<double> results;

    Resets(Held heldFunction, Values valuesFunction, std::vector<std::size_t> resetStates, std::vector<unsigned char> resetCrosses,
           std::vector<unsigned char> resetAdds = {}, std::vector<unsigned char> resetCrossing = {})
        : heldOf(static_cast<Held&&>(heldFunction)), valuesOf(static_cast<Values&&>(valuesFunction)), states(static_cast<std::vector<std::size_t>&&>(resetStates)),
          crosses(static_cast<std::vector<unsigned char>&&>(resetCrosses)), adds(static_cast<std::vector<unsigned char>&&>(resetAdds)),
          crossing(static_cast<std::vector<unsigned char>&&>(resetCrossing)), crossed(states.size(), 0), held(states.size(), 0),
          now(states.size(), 0), firing(states.size(), 0), newValues(states.size(), 0.0), taken(states.size(), 0), rounds(states.size(), 0),
          results(states.size(), 0.0) {
        adds.resize(states.size(), 0);
        crossing.resize(states.size(), 0);
    }

    bool active() const { return !states.empty(); }

    // Every condition read as it is, with nothing fired: a run's start, or states replaced.
    void establish(double time, const std::vector<double>& values) { heldOf(time, values, held); }

    // The instant `time`: every reset whose condition has become true since it was last read (or changed, for one that crosses) fires, each
    // reading `values` as they are, and all are applied together; `reread(time, values)` then reads again what depends on the states (the
    // switching conditions' latches), and the conditions are read once more for the next round. Rounds go on until none fires. Whether any
    // state was set. Stops at `roundLimit` rounds, or at a value that is not finite, with `endless` or `notFinite` set and nothing more set.
    template <typename Reread>
    bool apply(double time, std::vector<double>& values, Reread&& reread) {
        const bool changed = applyRounds(time, values, static_cast<Reread&&>(reread));
        for (auto& mark : crossed) mark = 0;
        return changed;
    }

    template <typename Reread>
    bool applyRounds(double time, std::vector<double>& values, Reread&& reread) {
        bool changed = false;
        heldOf(time, values, now);
        for (std::size_t round = 0;; ++round) {
            bool any = false;
            for (std::size_t index = 0; index < states.size(); ++index) {
                const bool edge = crossing[index] ? round == 0 && crossed[index] && now[index]
                    : crosses[index] ? now[index] != held[index] : (now[index] && !held[index]);
                firing[index] = edge ? 1 : 0;
                any = any || edge;
                held[index] = now[index];
            }
            if (!any) return changed;
            if (round >= roundLimit) {
                endless = true;
                stoppedAt = time;
                for (std::size_t index = 0; index < states.size(); ++index) if (firing[index]) { culprit = index; break; }
                return changed;
            }
            valuesOf(time, static_cast<const std::vector<double>&>(values), static_cast<const std::vector<unsigned char>&>(firing), newValues);
            // The first listed of a state's resets that set it and fire is taken; the rest are a conflict, said once. Every kick is taken.
            for (std::size_t index = 0; index < states.size(); ++index) {
                taken[index] = 0;
                if (!firing[index]) continue;
                if (!std::isfinite(newValues[index])) {
                    notFinite = true;
                    culprit = index;
                    stoppedAt = time;
                    return changed;
                }
                if (adds[index]) {
                    taken[index] = 1;
                    continue;
                }
                bool first = true;
                for (std::size_t other = 0; other < index; ++other) {
                    if (!taken[other] || adds[other] || states[other] != states[index]) continue;
                    first = false;
                    if (!conflict) {
                        conflict = true;
                        conflictTime = time;
                        conflictTaken = other;
                        conflictDropped = index;
                    }
                    break;
                }
                taken[index] = first ? 1 : 0;
            }
            // Each state's value after the round, worked out at the first of its resets taken: what its setting reset gives, or its value just
            // before, then each of its kicks added, in the order listed.
            for (std::size_t index = 0; index < states.size(); ++index) {
                if (!taken[index]) continue;
                bool lead = true;
                for (std::size_t other = 0; other < index && lead; ++other) lead = !(taken[other] && states[other] == states[index]);
                if (!lead) continue;
                double result = values[states[index]];
                for (std::size_t other = index; other < states.size(); ++other) {
                    if (taken[other] && !adds[other] && states[other] == states[index]) result = newValues[other];
                }
                std::size_t kicks = 0;
                for (std::size_t other = index; other < states.size(); ++other) {
                    if (!taken[other] || !adds[other] || states[other] != states[index]) continue;
                    result += newValues[other];
                    ++kicks;
                }
                if (kicks > 1) {
                    if (!kickInstants++) {
                        kicksTime = time;
                        kicksReset = index;
                        kicksCount = kicks;
                    }
                }
                for (std::size_t other = index; other < states.size(); ++other) if (taken[other] && states[other] == states[index]) results[other] = result;
            }
            for (std::size_t index = 0; index < states.size(); ++index) {
                if (!taken[index]) continue;
                fired.push_back({time, index, round, values[states[index]], results[index]});
            }
            for (std::size_t index = 0; index < states.size(); ++index) if (taken[index]) values[states[index]] = results[index];
            changed = true;
            reread(time, values);
            heldOf(time, static_cast<const std::vector<double>&>(values), now);
        }
    }
};

}
