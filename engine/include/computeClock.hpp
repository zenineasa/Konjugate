/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

// The clock the engine times its own computing with: each global step, each stage and the share of it each node took. A small model's
// step lasts well under a microsecond, so the clock is read millions of times a run, and std::chrono::steady_clock costs too much for
// that on macOS: it goes through clock_gettime, mach_continuous_time and mach_timebase_info on every read, which was more than a quarter
// of a two-node Lotka–Volterra run. mach_absolute_time is the counter beneath them, read directly, with its timebase looked up once; it
// does not advance while the computer sleeps, which a measure of computing should not count anyway. Elsewhere steady_clock is that cheap.
// Only durations are taken from it: deadlines and pacing, which wait on real time, keep steady_clock.

#include <chrono>
#include <cstdint>

#if defined(__APPLE__)
#include <mach/mach_time.h>
#endif

namespace konjugate {

// Nanoseconds since an arbitrary instant, for subtracting one reading from another.
inline std::uint64_t computeClockNanoseconds() {
#if defined(__APPLE__)
    static const mach_timebase_info_data_t timebase = [] {
        mach_timebase_info_data_t info{};
        mach_timebase_info(&info);
        return info;
    }();
    const std::uint64_t ticks = mach_absolute_time();
    // On Apple silicon a tick is 125/3 ns, so ticks are scaled in two parts to keep the product inside 64 bits.
    return ticks / timebase.denom * timebase.numer + ticks % timebase.denom * timebase.numer / timebase.denom;
#else
    return static_cast<std::uint64_t>(std::chrono::duration_cast<std::chrono::nanoseconds>(std::chrono::steady_clock::now().time_since_epoch()).count());
#endif
}

// The nanoseconds from an earlier reading to now (never negative).
inline std::uint64_t computeClockSince(std::uint64_t startedAt) {
    const std::uint64_t now = computeClockNanoseconds();
    return now > startedAt ? now - startedAt : 0;
}

}
