/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

// The working vectors of one global step (an integrator's stages, its copies of the states, its Jacobian), kept per thread from one step
// to the next. A model of short global steps took a few evaluations a step and allocated and freed a dozen vectors for each, a fifth of
// a small model's run. Each vector is handed out as an integrator declared it, `count` zeros or a copy of given values, so its arithmetic
// is the same to the bit. A step's vectors are its own until it returns: a StepScratch hands out the pool's next ones and gives them back
// when it goes, so a step taken inside another's evaluation (none is today) would get vectors of its own.

#include <algorithm>
#include <cstddef>
#include <memory>
#include <vector>

namespace konjugate::integrators {

// Whether `integrated` marks every state, as in most models; then forEachIntegrated runs its loops without a test per state.
inline bool everyStateIntegrated(const std::vector<unsigned char>& integrated) {
    return std::all_of(integrated.begin(), integrated.end(), [](unsigned char marked) { return marked != 0; });
}

// body(index) for every state `integrated` marks, in order, `every` saying whether it marks them all (everyStateIntegrated): then with
// no test per state, so the loop can be vectorised. Each state's arithmetic is its own expression either way, so the numbers are the
// same to the bit.
template <typename Body>
inline void forEachIntegrated(const std::vector<unsigned char>& integrated, bool every, std::size_t count, Body&& body) {
    if (every) {
        for (std::size_t index = 0; index < count; ++index) body(index);
    } else {
        for (std::size_t index = 0; index < count; ++index) if (integrated[index]) body(index);
    }
}

class StepScratch {
public:
    StepScratch() : pool_(threadPool()), start_(pool_.used) {}
    ~StepScratch() { pool_.used = start_; }
    StepScratch(const StepScratch&) = delete;
    StepScratch& operator=(const StepScratch&) = delete;

    // `count` zeros, as std::vector<double>(count, 0.0) or (count) gives them.
    std::vector<double>& zeros(std::size_t count) {
        auto& values = next();
        values.assign(count, 0.0);
        return values;
    }

    // A copy of `source`, as std::vector<double>(source) gives it.
    std::vector<double>& copy(const std::vector<double>& source) {
        auto& values = next();
        values.assign(source.begin(), source.end());
        return values;
    }

private:
    struct Pool {
        // Each vector on the heap of its own, so a reference handed out stays valid as the pool grows.
        std::vector<std::unique_ptr<std::vector<double>>> vectors;
        std::size_t used = 0;
    };

    static Pool& threadPool() {
        thread_local Pool pool;
        return pool;
    }

    std::vector<double>& next() {
        if (pool_.used == pool_.vectors.size()) pool_.vectors.push_back(std::make_unique<std::vector<double>>());
        return *pool_.vectors[pool_.used++];
    }

    Pool& pool_;
    std::size_t start_;
};

}
