/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

// For a test whose point is that two numbers are identical (a restored state, a run repeated, a value that must not move, the engine's
// function against the C library's), not merely close: their bits are compared, which also tells +0 from -0, where == would not. Use it
// only where identical bits are what the test claims; a numeric result is checked within a tolerance instead.

#include <bit>
#include <cstdint>
#include <cstdio>
#include <stdexcept>
#include <string>

inline bool sameBits(double left, double right) {
    return std::bit_cast<std::uint64_t>(left) == std::bit_cast<std::uint64_t>(right);
}

inline void requireSameBits(double left, double right, const std::string& message) {
    if (sameBits(left, right)) return;
    char values[96];
    std::snprintf(values, sizeof values, " (%.17g against %.17g)", left, right);
    throw std::runtime_error(message + values);
}
