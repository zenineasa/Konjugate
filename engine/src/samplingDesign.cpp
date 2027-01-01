/* Copyright © 2027 Zenin Easa Panthakkalakath */

#include "samplingDesign.hpp"
#include <cmath>
#include <numeric>

// Each value is the JavaScript one to the bit: no multiply-add may be fused here, whatever the platform's build allows elsewhere
// (engine/CMakeLists.txt, -ffp-contract). The arithmetic is also written a statement at a time, which no contraction crosses.
#if defined(__clang__)
#pragma clang fp contract(off)
#elif defined(__GNUC__)
#pragma GCC optimize("fp-contract=off")
#elif defined(_MSC_VER)
#pragma fp_contract(off)
#endif

namespace konjugate::sampling {
namespace {

// shuffle(count, random): a Fisher–Yates shuffle of 0..count-1, from the last place down.
std::vector<std::uint32_t> shuffled(std::size_t count, SeededRandom& random) {
    std::vector<std::uint32_t> order(count);
    std::iota(order.begin(), order.end(), 0u);
    for (std::size_t index = count; index-- > 1;) {
        const double scaled = random.next() * static_cast<double>(index + 1);
        const auto pick = static_cast<std::size_t>(std::floor(scaled));
        std::swap(order[index], order[pick]);
    }
    return order;
}

// latinHypercube(count, dimensions, random): each input's column shuffled in turn, then each point's place in its stratum drawn, point by
// point and input by input.
std::vector<std::vector<double>> latinHypercube(std::size_t count, std::size_t dimensions, SeededRandom& random) {
    std::vector<std::vector<std::uint32_t>> columns;
    columns.reserve(dimensions);
    for (std::size_t dimension = 0; dimension < dimensions; ++dimension) columns.push_back(shuffled(count, random));
    std::vector<std::vector<double>> points(count, std::vector<double>(dimensions));
    for (std::size_t point = 0; point < count; ++point) {
        for (std::size_t dimension = 0; dimension < dimensions; ++dimension) {
            const double within = static_cast<double>(columns[dimension][point]) + random.next();
            points[point][dimension] = within / static_cast<double>(count);
        }
    }
    return points;
}

// corners(count, dimensions, random).
std::vector<std::vector<double>> corners(std::size_t count, std::size_t dimensions, SeededRandom& random) {
    const std::size_t room = count / 4;
    if (!room || dimensions > 20) return {};
    const std::size_t total = std::size_t{1} << dimensions;
    std::vector<std::uint32_t> chosen;
    if (total <= room) {
        chosen.resize(total);
        std::iota(chosen.begin(), chosen.end(), 0u);
    } else {
        chosen = shuffled(total, random);
        chosen.resize(room);
    }
    std::vector<std::vector<double>> points;
    points.reserve(chosen.size());
    for (const auto index : chosen) {
        std::vector<double> point(dimensions);
        for (std::size_t dimension = 0; dimension < dimensions; ++dimension) point[dimension] = static_cast<double>((index >> dimension) & 1u);
        points.push_back(std::move(point));
    }
    return points;
}

}

std::uint32_t toUint32(double value) {
    if (!std::isfinite(value)) return 0;
    const double truncated = std::trunc(value);
    double wrapped = std::fmod(truncated, 4294967296.0);
    if (wrapped < 0) wrapped += 4294967296.0;
    return static_cast<std::uint32_t>(wrapped);
}

SeededRandom::SeededRandom(double seed) : state_(toUint32(seed)) {
    if (state_ == 0) state_ = 1;
}

double SeededRandom::next() {
    // Math.imul and the int32 and uint32 conversions of the JavaScript, as unsigned 32-bit arithmetic modulo 2^32.
    state_ += 0x6d2b79f5u;
    std::uint32_t value = state_;
    value = (value ^ (value >> 15)) * (value | 1u);
    value ^= value + (value ^ (value >> 7)) * (value | 61u);
    const std::uint32_t mixed = value ^ (value >> 14);
    return static_cast<double>(mixed) / 4294967296.0;
}

std::vector<std::vector<double>> samplingPoints(const std::vector<Range>& ranges, std::size_t count, double seed, bool withCorners) {
    SeededRandom random(seed);
    const auto dimensions = ranges.size();
    auto unit = withCorners ? corners(count, dimensions, random) : std::vector<std::vector<double>>{};
    auto rest = latinHypercube(count - unit.size(), dimensions, random);
    unit.insert(unit.end(), std::make_move_iterator(rest.begin()), std::make_move_iterator(rest.end()));
    for (auto& point : unit) {
        for (std::size_t dimension = 0; dimension < dimensions; ++dimension) {
            const double span = ranges[dimension].maximum - ranges[dimension].minimum;
            const double scaled = span * point[dimension];
            point[dimension] = ranges[dimension].minimum + scaled;
        }
    }
    return unit;
}

}
