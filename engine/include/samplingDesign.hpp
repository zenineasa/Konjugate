/* Copyright © 2027 Zenin Easa Panthakkalakath */

#pragma once

// Where a batch's runs go when it is given a design rather than a table (docs/proposals/engineCommandLine.md, Batch runs; stage 7): a port
// of src/fittedSampling.mjs's seededRandom and samplingPoints, number for number, so the same seed gives the same inputs in the app's
// fitted-version sampling and in `konjugate batch --design latin-hypercube`. tests/engine/batchRuns.mjs holds the two to each other.

#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

namespace konjugate::sampling {

// ToUint32 of a JavaScript number (ECMA-262 7.1.7): what `seed >>> 0` gives.
std::uint32_t toUint32(double value);

// mulberry32, as seededRandom(seed) makes it: numbers in [0, 1), the same for a seed on every platform. A seed whose ToUint32 is 0 is 1.
class SeededRandom {
public:
    explicit SeededRandom(double seed);
    double next();

private:
    std::uint32_t state_;
};

struct Range {
    std::string key;
    double minimum = 0;
    double maximum = 0;
};

// samplingPoints({ ranges, count, seed, withCorners }): `count` points, each a value per range in the ranges' order; corners first (every
// one when they are at most a quarter of the runs, else a seeded choice of that many; none past 20 inputs), then a Latin hypercube.
std::vector<std::vector<double>> samplingPoints(const std::vector<Range>& ranges, std::size_t count, double seed, bool withCorners = true);

}
