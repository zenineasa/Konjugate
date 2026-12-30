/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

// The Newton block of the instant system (docs/proposals/algebraicConstraints.md, Newton blocks; Code export, FMU export and SSP export):
// the solve of a block of algebraic states, each found so that the sum of the parts reaching it is zero, from what the block's residual and
// its matrix give at a point. Plain C++ with no dependency beyond the standard library and Konjugate's own linear algebra (linearSolve.hpp):
// the engine includes it, and C++ code export pastes it into the program it writes, beside linearSolve.hpp, so the exported program finds
// the algebraic states with exactly this arithmetic.
//
// A block (the template argument `Block` below) gives:
//   std::size_t size() const                                  its unknowns;
//   std::size_t state(std::size_t unknown) const              the state each unknown is (an index into InstantSettings' tolerances);
//   double value(std::size_t unknown) const                   its value as the states hold it now;
//   bool implicitRow(std::size_t row) const                   whether a row is an algebraic state's residual (else an explicit y - h);
//   void residual(const std::vector<double>& y, std::vector<double>& r)
//                                                             y written into the states, every row's residual at that point into r;
//   bool residualTrial(const std::vector<double>& y, std::vector<double>& r)
//                                                             the same for a line search's trial: false when a part gives no number
//                                                             (the states then hold the trial, r unchanged);
//   void entries(std::vector<RowDerivative>& out)             its matrix dr/dy at the values the states hold (row, column, value; duplicates
//                                                             summed, in this order);
//   void refreshed()                                          told each time the matrix is made afresh at an iterate;
//   [[noreturn]] void singular()                              the matrix cannot be factorised;
//   [[noreturn]] void notConverged(const std::vector<double>& r, std::size_t tries, InstantSolve kind)
//                                                             the solve did not converge within its limit.
//
// Each solve starts from the block's values and factorised matrix kept at the last accepted point (InstantKept, keepInstantBlock), so every
// solve is a pure function of its time, its states and the last accepted point.

#include "linearSolve.hpp"

#include <algorithm>
#include <bit>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <memory>
#include <vector>

namespace konjugate::integrators {

// Blocks up to this many unknowns are factorised densely; larger ones by SparseLu (the stiff methods' limit, stiffSystem.hpp).
inline constexpr std::size_t instantDenseLimit = 200;

// One derivative of a block's row by a state (`state`), or, in a matrix of the block's own unknowns, by its column.
struct RowDerivative {
    std::size_t row = 0;
    std::size_t state = 0;
    double value = 0;
};

enum class InstantSolve {
    stage,  // within a step: the iteration limit, no line search
    jump,   // after a jump: the jump's limit, with a backtracking line search
    start   // at a run's start: as after a jump
};

// How a solve stops: under Adaptive and Stiff the correction's weighted root-mean-square norm below 0.01, each unknown scaled by its
// absolute tolerance plus the relative tolerance times its size; under Euler and Runge–Kutta 4 below 1 with relative 1e-10 and each state's
// own absolute tolerance (else 1e-10 max(1, |y|)); a run configuration's `constraints.tolerance` (relative and absolute alike, below 1) for
// every method instead.
struct InstantSettings {
    bool errorControlled = false;
    double relative = 0;
    std::vector<double> absolute;            // by state; empty for none
    std::vector<unsigned char> ownAbsolute;  // by state; empty for none
    double tolerance = 0;                    // > 0: constraints.tolerance
    std::size_t iterationLimit = 50;
    std::size_t jumpIterationLimit = 200;
};

// What the solves did, for a run's summary.
struct InstantStatistics {
    std::uint64_t solves = 0;
    std::uint64_t iterations = 0;
    std::uint64_t refreshed = 0;
};

// A Newton block's kept point: its values and its matrix, factorised, at the last accepted point.
struct InstantKept {
    bool ready = false;
    std::vector<double> guess;
    // The residual at `guess` when it was kept: a solve whose first residual is this, to the bit, is at the point kept (nothing the residual
    // reads has changed), and returns `guess` as it is, so solving again at an accepted point changes nothing.
    std::vector<double> residual;
    DenseLu dense;
    std::shared_ptr<SparseLu> sparse;
    // The row weights where it was factorised, sum_j |M_ij| s_j with s_j the scale of unknown j: a residual row measured against them is in
    // the unknowns' units. The line search's measure of a residual only.
    std::vector<double> rowWeights;
    // A block above instantDenseLimit unknowns: its matrix's pattern analysed once (ordering and fill), each factorisation a copy of it.
    std::shared_ptr<const SparseLu> analysed;
    SparsityRows analysedRows;
};

// Whether a square matrix (row-major) is singular to working precision whatever the scaling of its unknowns: its rows and columns scaled
// until each one's largest entry is 1 (Ruiz's equilibration), eliminated with partial pivoting, a pivot at or below 1e-9. Or an entry not
// finite.
inline bool equilibratedSingular(std::vector<double> matrix, std::size_t n) {
    for (const auto value : matrix) if (!std::isfinite(value)) return true;
    // Ruiz's equilibration: rows and columns divided by the square roots of their largest entries until each largest entry is 1 to 1 %,
    // which finds the units in which a chain of unknowns whose scales differ by many orders is well conditioned.
    std::vector<double> rowScale(n), columnScale(n);
    for (int pass = 0; pass < 60; ++pass) {
        std::fill(rowScale.begin(), rowScale.end(), 0.0);
        std::fill(columnScale.begin(), columnScale.end(), 0.0);
        for (std::size_t row = 0; row < n; ++row) {
            for (std::size_t column = 0; column < n; ++column) {
                const double size = std::abs(matrix[row * n + column]);
                rowScale[row] = std::max(rowScale[row], size);
                columnScale[column] = std::max(columnScale[column], size);
            }
        }
        bool balanced = true;
        for (std::size_t index = 0; index < n; ++index) {
            if (!(rowScale[index] > 0) || !(columnScale[index] > 0)) return true;
            if (std::abs(rowScale[index] - 1.0) > 1e-2 || std::abs(columnScale[index] - 1.0) > 1e-2) balanced = false;
            rowScale[index] = std::sqrt(rowScale[index]);
            columnScale[index] = std::sqrt(columnScale[index]);
        }
        if (balanced) break;
        for (std::size_t row = 0; row < n; ++row) {
            for (std::size_t column = 0; column < n; ++column) matrix[row * n + column] /= rowScale[row] * columnScale[column];
        }
    }
    for (std::size_t column = 0; column < n; ++column) {
        std::size_t pivot = column;
        for (std::size_t row = column + 1; row < n; ++row) {
            if (std::abs(matrix[row * n + column]) > std::abs(matrix[pivot * n + column])) pivot = row;
        }
        if (!(std::abs(matrix[pivot * n + column]) > 1e-9)) return true;
        if (pivot != column) for (std::size_t index = 0; index < n; ++index) std::swap(matrix[column * n + index], matrix[pivot * n + index]);
        for (std::size_t row = column + 1; row < n; ++row) {
            const double multiplier = matrix[row * n + column] / matrix[column * n + column];
            if (multiplier == 0.0) continue;
            for (std::size_t index = column; index < n; ++index) matrix[row * n + index] -= multiplier * matrix[column * n + index];
        }
    }
    return false;
}

// A block's matrix (row, column, value; duplicates summed) factorised into `kept`: singular when a pivot is at or below 1e-9 once rows and
// columns are equilibrated (so the units of the unknowns and the residuals decide nothing), or an entry is not finite. DenseLu up to
// instantDenseLimit unknowns; above, SparseLu on the pattern the entries give (every diagonal entry included), analysed once and kept in
// `kept.analysed`, a matrix it refuses factorised densely when it is not singular.
inline bool factorInstantEntries(std::size_t n, const std::vector<RowDerivative>& entries, InstantKept& kept) {
    for (const auto& entry : entries) if (!std::isfinite(entry.value)) return false;
    if (n <= instantDenseLimit) {
        std::vector<double> matrix(n * n, 0.0);
        for (const auto& entry : entries) matrix[entry.row * n + entry.state] += entry.value;
        kept.sparse.reset();
        if (equilibratedSingular(matrix, n)) return false;
        return kept.dense.factor(matrix, n);
    }
    // Rows' columns, sorted, with the diagonal.
    SparsityRows rows(n);
    for (std::size_t row = 0; row < n; ++row) rows[row].push_back(row);
    for (const auto& entry : entries) rows[entry.row].push_back(entry.state);
    std::vector<std::size_t> start(n + 1, 0);
    for (std::size_t row = 0; row < n; ++row) {
        auto& columns = rows[row];
        std::sort(columns.begin(), columns.end());
        columns.erase(std::unique(columns.begin(), columns.end()), columns.end());
        start[row + 1] = start[row] + columns.size();
    }
    std::vector<double> values(start[n], 0.0);
    for (const auto& entry : entries) {
        const auto& columns = rows[entry.row];
        const auto at = static_cast<std::size_t>(std::lower_bound(columns.begin(), columns.end(), entry.state) - columns.begin());
        values[start[entry.row] + at] += entry.value;
    }
    if (!kept.analysed || kept.analysedRows != rows) {
        auto analysed = std::make_shared<SparseLu>();
        analysed->analyse(rows);
        kept.analysed = std::move(analysed);
        kept.analysedRows = std::move(rows);
    }
    auto sparse = std::make_shared<SparseLu>(*kept.analysed);
    if (sparse->factor(values)) {
        kept.sparse = std::move(sparse);
        return true;
    }
    kept.sparse.reset();
    std::vector<double> matrix(n * n, 0.0);
    for (const auto& entry : entries) matrix[entry.row * n + entry.state] += entry.value;
    if (equilibratedSingular(matrix, n)) return false;
    return kept.dense.factor(matrix, n);
}

// Solves with the factorisation `kept` holds, in place.
inline void solveInstantWith(const InstantKept& kept, std::vector<double>& values) {
    if (kept.sparse) kept.sparse->solve(values);
    else kept.dense.solve(values);
}

// Solves M X = R for a block's matrix M (`entries`, n x n) and `columns` right-hand sides (`rhs`, n x columns, row-major), in place. False
// when M is singular.
inline bool solveInstantSystem(std::size_t n, const std::vector<RowDerivative>& entries, std::vector<double>& rhs, std::size_t columns) {
    InstantKept factors;
    if (!factorInstantEntries(n, entries, factors)) return false;
    std::vector<double> values(n);
    for (std::size_t column = 0; column < columns; ++column) {
        for (std::size_t row = 0; row < n; ++row) values[row] = rhs[row * columns + column];
        solveInstantWith(factors, values);
        for (std::size_t row = 0; row < n; ++row) rhs[row * columns + column] = values[row];
    }
    return true;
}

// The scale of an unknown (state `state`) at `value`, as the stopping rule measures it.
inline double instantScale(const InstantSettings& settings, std::size_t state, double value) {
    const double size = std::abs(value);
    double scale = 0;
    if (settings.tolerance > 0) {
        scale = settings.tolerance * std::max(1.0, size);
    } else if (settings.errorControlled) {
        const double absolute = state < settings.absolute.size() ? settings.absolute[state] : settings.relative;
        scale = absolute + settings.relative * size;
    } else {
        const bool own = state < settings.ownAbsolute.size() && settings.ownAbsolute[state] && state < settings.absolute.size();
        scale = 1e-10 * size + (own ? settings.absolute[state] : 1e-10 * std::max(1.0, size));
    }
    return scale > 0 ? scale : 1e-10 * std::max(1.0, size);
}

// The threshold the weighted norm of a correction is measured against.
inline double instantThreshold(const InstantSettings& settings) {
    return settings.tolerance > 0 || !settings.errorControlled ? 1.0 : 0.01;
}

// The weighted root-mean-square norm of `values` (a correction or a residual, in the unknowns' units) at `y`.
template <typename Block>
double instantNorm(const Block& block, const InstantSettings& settings, const std::vector<double>& values, const std::vector<double>& y) {
    double sum = 0;
    for (std::size_t unknown = 0; unknown < values.size(); ++unknown) {
        const double scaled = values[unknown] / instantScale(settings, block.state(unknown), y[unknown]);
        sum += scaled * scaled;
    }
    return std::sqrt(sum / static_cast<double>(std::max<std::size_t>(1, values.size())));
}

// Whether a correction is of rounding size, unknown by unknown: each part of it within 1e-12 of its own unknown's value, or within the
// stopping rule's own threshold of that unknown's scale (its absolute floor), so a small unknown beside a large one is never accepted
// while it still moves by more than its own tolerance.
template <typename Block>
bool instantAtRounding(const Block& block, const InstantSettings& settings, const std::vector<double>& correction, const std::vector<double>& y,
                       double threshold) {
    for (std::size_t unknown = 0; unknown < correction.size(); ++unknown) {
        const double size = std::abs(correction[unknown]);
        if (!std::isfinite(size) || !std::isfinite(y[unknown])) return false;
        if (size <= 1e-12 * std::abs(y[unknown])) continue;
        if (size <= threshold * instantScale(settings, block.state(unknown), y[unknown])) continue;
        return false;
    }
    return true;
}

// The size of an implicit block's residual: each row against its weight in the factorisation used (InstantKept::rowWeights), an explicit
// row against its unknown's scale.
template <typename Block>
double instantResidualNorm(const Block& block, const InstantSettings& settings, const std::vector<double>& r, const std::vector<double>& y,
                           const InstantKept& factors) {
    double sum = 0;
    for (std::size_t row = 0; row < r.size(); ++row) {
        const bool implicitRow = block.implicitRow(row);
        double weight = row < factors.rowWeights.size() ? factors.rowWeights[row] : 0.0;
        if (!implicitRow || !(weight > 0)) weight = instantScale(settings, block.state(row), y[row]);
        const double scaled = r[row] / weight;
        sum += scaled * scaled;
    }
    return std::sqrt(sum / static_cast<double>(std::max<std::size_t>(1, r.size())));
}

// The block's matrix at the values the states hold, with its row weights, factorised into `kept`.
template <typename Block>
void factorInstantBlock(Block& block, const InstantSettings& settings, InstantKept& kept) {
    const auto n = block.size();
    std::vector<RowDerivative> entries;
    block.entries(entries);
    kept.rowWeights.assign(n, 0.0);
    for (const auto& entry : entries) {
        kept.rowWeights[entry.row] += std::abs(entry.value) * instantScale(settings, block.state(entry.state), block.value(entry.state));
    }
    if (!factorInstantEntries(n, entries, kept)) block.singular();
}

// An implicit block's Newton iterations, from `y` with its residual `r`, after `tries` evaluations. An iterate reached by a correction is
// accepted on the next correction, worked out from its residual with the factorisation in hand (a back substitution, no evaluation): when
// the factorisation was made at the iterate itself, that correction is Newton's estimate of its error, and is accepted within the
// threshold; with a factorisation made elsewhere (kept at the last accepted point, or made at an earlier iterate), its ratio to the
// correction just applied measures the contraction theta, and the iterate is accepted when the rest of the chord iteration's corrections,
// at most size / (1 - theta), are within the threshold. Contracting by less than ten times (or not at all, which a kink gives), the matrix
// is made afresh at the iterate, for this solve.
template <typename Block, typename Done>
void iterateInstantBlock(Block& block, const InstantSettings& settings, InstantSolve kind, std::size_t limit, std::vector<double>& y,
                         std::vector<double>& r, std::size_t& tries, const InstantKept*& factors, InstantKept& local, bool refreshed, Done&& done) {
    const auto n = block.size();
    const bool jump = kind != InstantSolve::stage;
    const double threshold = instantThreshold(settings);
    std::vector<double> correction(n);
    std::vector<double> next(n);
    std::vector<double> trial(n);
    // Whether the factorisation in hand was made at `y`; whether a correction has been applied in this solve, and its weighted size (with a
    // line search, the part of it taken) under the factorisation in hand.
    bool freshAt = refreshed;
    bool moved = false;
    double applied = 0;
    double previous = std::numeric_limits<double>::infinity();
    const auto correct = [&]() {
        correction = r;
        solveInstantWith(*factors, correction);
        for (auto& value : correction) value = -value;
        const double size = instantNorm(block, settings, correction, y);
        if (!std::isfinite(size)) block.singular();
        return size;
    };
    const auto accepted = [&](double size) {
        if (!moved) return false;
        if (freshAt) return size <= threshold;
        const double theta = applied > 0 ? size / applied : (size > 0 ? std::numeric_limits<double>::infinity() : 0.0);
        return theta < 1.0 && size <= (1.0 - theta) * threshold;
    };
    for (;;) {
        double size = correct();
        if (accepted(size)) return done();
        if (!freshAt && (size > threshold || moved) && size > 0.1 * previous) {
            factorInstantBlock(block, settings, local);
            factors = &local;
            freshAt = true;
            block.refreshed();
            size = correct();
            if (accepted(size)) return done();
        }
        if (tries >= limit) {
            // At the limit, a correction worked out at the iterate itself that is of the size rounding leaves in every unknown: the iterate
            // is as close as the arithmetic reaches (a block whose rows grow far past its smallest unknowns' scale).
            if (moved && freshAt && instantAtRounding(block, settings, correction, y, threshold)) return done();
            block.notConverged(r, tries, kind);
        }
        double step = 1.0;
        if (jump && size > threshold) {
            // A backtracking line search on the residual's norm, from a start or after a jump; a trial outside a part's domain (no number)
            // is a step too long, halved like any other.
            const double before = instantResidualNorm(block, settings, r, y, *factors);
            for (;; step *= 0.5) {
                for (std::size_t unknown = 0; unknown < n; ++unknown) next[unknown] = y[unknown] + step * correction[unknown];
                ++tries;
                const bool finite = block.residualTrial(next, trial);
                const bool last = step <= 1.0 / 1024.0 || tries >= limit;
                if (finite && (last || instantResidualNorm(block, settings, trial, next, *factors) <= (1.0 - 1e-4 * step) * before)) break;
                if (last) block.notConverged(r, tries, kind);
            }
            r = trial;
        } else {
            for (std::size_t unknown = 0; unknown < n; ++unknown) next[unknown] = y[unknown] + correction[unknown];
            block.residual(next, r);
            ++tries;
        }
        std::swap(y, next);
        moved = true;
        freshAt = false;
        applied = step * size;
        previous = size;
    }
}

// One solve of an implicit block, from its kept point (or, before the first accepted point, from the values the states hold, its matrix
// made there for this solve alone), the unknowns found written into the states, and the residual it ended with into `finalResidual`.
template <typename Block>
void solveInstantBlock(Block& block, InstantKept& kept, InstantSolve kind, const InstantSettings& settings, std::vector<double>& finalResidual) {
    const auto n = block.size();
    std::vector<double> y(n);
    if (kept.ready) {
        y = kept.guess;
    } else {
        for (std::size_t unknown = 0; unknown < n; ++unknown) y[unknown] = block.value(unknown);
    }
    const bool jump = kind != InstantSolve::stage;
    const auto limit = jump ? std::max(settings.jumpIterationLimit, settings.iterationLimit) : settings.iterationLimit;
    std::vector<double> r(n);
    block.residual(y, r);
    std::size_t tries = 1;
    const auto done = [&]() { finalResidual = r; };
    // At the point kept, to the bit: its values as they were.
    if (kept.ready && kept.residual.size() == n && std::equal(r.begin(), r.end(), kept.residual.begin(),
                                                               [](double a, double b) { return std::bit_cast<std::uint64_t>(a) == std::bit_cast<std::uint64_t>(b); })) {
        return done();
    }
    // Not kept yet (before a run's first accepted point): the matrix at the first guess, for this solve alone.
    InstantKept local;
    local.analysed = kept.analysed;
    local.analysedRows = kept.analysedRows;
    const InstantKept* factors = &kept;
    bool refreshed = false;
    if (!kept.ready) {
        factorInstantBlock(block, settings, local);
        factors = &local;
        refreshed = true;
    }
    iterateInstantBlock(block, settings, kind, limit, y, r, tries, factors, local, refreshed, done);
}

// The block's values and factorised matrix kept at the point the states hold: with the residual a solve here ended with (`finalResidual`,
// moved from), or, when none was made here (a point kept without solving), the residual evaluated there (`evaluated` is then true).
template <typename Block>
bool keepInstantBlock(Block& block, InstantKept& kept, const InstantSettings& settings, std::vector<double>& finalResidual) {
    const auto n = block.size();
    bool evaluated = false;
    kept.guess.resize(n);
    for (std::size_t unknown = 0; unknown < n; ++unknown) kept.guess[unknown] = block.value(unknown);
    if (finalResidual.size() == n) {
        kept.residual = std::move(finalResidual);
    } else {
        kept.residual.assign(n, 0.0);
        block.residual(kept.guess, kept.residual);
        evaluated = true;
    }
    finalResidual.clear();
    factorInstantBlock(block, settings, kept);
    kept.ready = true;
    return evaluated;
}

}
