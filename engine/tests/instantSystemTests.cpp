/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The instant system's singularity rule and factorisation (engine/src/instantSystem.cpp, docs/proposals/algebraicConstraints.md, stage 1):
// a ring's matrix I - H decided singular or not whatever the scaling of its unknowns, and above stiffDenseLimit unknowns (the sparse
// path) as below it, including a matrix the sparse factorisation refuses (a zero on its diagonal) that is not singular.

#include "instantSystem.hpp"
#include "konjugate/integrators/stiffSystem.hpp"
#include <cmath>
#include <iomanip>
#include <iostream>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

namespace {

void require(bool condition, const std::string& message) {
    if (!condition) throw std::runtime_error(message);
}

// I - H, row-major.
std::vector<double> identityMinus(const std::vector<double>& h, std::size_t n) {
    std::vector<double> matrix(n * n);
    for (std::size_t row = 0; row < n; ++row) {
        for (std::size_t column = 0; column < n; ++column) matrix[row * n + column] = (row == column ? 1.0 : 0.0) - h[row * n + column];
    }
    return matrix;
}

// (I - H) x = b solved by solveBlockDerivatives, each unknown checked against `expected` relative to itself.
void solvesTo(const std::string& label, const std::vector<double>& h, std::size_t n, const std::vector<double>& b, const std::vector<double>& expected,
              double tolerance = 1e-9) {
    std::vector<double> values = b;
    require(konjugate::solveBlockDerivatives(n, h, values, 1), label + ": refused as singular.");
    for (std::size_t row = 0; row < n; ++row) {
        const double scale = expected[row] != 0.0 ? std::abs(expected[row]) : 1.0;
        if (std::abs(values[row] - expected[row]) <= tolerance * scale) continue;
        std::ostringstream message;
        message << std::setprecision(17) << label << ": unknown " << row << " is " << values[row] << ", not " << expected[row] << ".";
        throw std::runtime_error(message.str());
    }
}

void scalingDecidesNothing() {
    // H = [[0, 1e10], [-1e-10, 0]]: det(I - H) = 2, the unknowns only in units a factor 1e10 apart.
    const std::vector<double> h{0, 1e10, -1e-10, 0};
    require(!konjugate::instantMatrixSingular(identityMinus(h, 2), 2), "[[0, 1e10], [-1e-10, 0]] (det(I - H) = 2) was called singular.");
    // (I - H) x = (1 - 1e10, 1e-10 + 1) for x = (1, 1).
    solvesTo("[[0, 1e10], [-1e-10, 0]]", h, 2, {1 - 1e10, 1e-10 + 1}, {1, 1});
    // The same ring in other units, each unknown scaled by its own factor: singular in none.
    for (const double scale : {1e-12, 1e-3, 1.0, 1e3, 1e12}) {
        const std::vector<double> scaled{0, 0.5 * scale, -2.0 / scale, 0};
        require(!konjugate::instantMatrixSingular(identityMinus(scaled, 2), 2), "A ring scaled by " + std::to_string(scale) + " was called singular.");
    }
}

void straightThroughIsSingular() {
    // y = x + u against u = y: one tear, H = 1.
    require(konjugate::instantMatrixSingular(identityMinus({1.0}, 1), 1), "A 1x1 ring passing its value straight through was not called singular.");
    std::vector<double> values{1.0};
    require(!konjugate::solveBlockDerivatives(1, {1.0}, values, 1), "A 1x1 straight-through ring was factorised.");
    // Two tears whose gains multiply to 1 around the ring: H = [[0, 1e6], [1e-6, 0]], det(I - H) = 0 in any units.
    require(konjugate::instantMatrixSingular(identityMinus({0, 1e6, 1e-6, 0}, 2), 2), "[[0, 1e6], [1e-6, 0]] (det(I - H) = 0) was not called singular.");
    // A row cancelled against the identity to rounding.
    require(konjugate::instantMatrixSingular(identityMinus({1.0 - 1e-17, 0, 0, 0.5}, 2), 2), "A row cancelled to rounding was not called singular.");
    // Not a number anywhere is singular.
    require(konjugate::instantMatrixSingular(identityMinus({std::nan(""), 0, 0, 0.5}, 2), 2), "A matrix holding NaN was not called singular.");
}

void sparsePathDecidesAlike() {
    const std::size_t n = konjugate::integrators::stiffDenseLimit + 50;
    // A chain of gains around one ring, each unknown in units far from the next's: H(i, i+1) = s_i / s_{i+1} * a, closing at the last.
    // det(I - H) = 1 - a^n for a ring; a = 0.5 is far from singular.
    std::vector<double> h(n * n, 0.0);
    std::vector<double> units(n);
    for (std::size_t i = 0; i < n; ++i) units[i] = std::pow(10.0, static_cast<double>(i % 13) - 6.0);
    for (std::size_t i = 0; i < n; ++i) {
        const auto next = (i + 1) % n;
        h[i * n + next] = 0.5 * units[i] / units[next];
    }
    require(!konjugate::instantMatrixSingular(identityMinus(h, n), n), "The scaled ring of " + std::to_string(n) + " was called singular.");
    // x_i = s_i: each row x_i - 0.5 (s_i / s_{i+1}) x_{i+1} = s_i / 2, each unknown to 1e-9 of itself.
    std::vector<double> b(n);
    for (std::size_t i = 0; i < n; ++i) b[i] = 0.5 * units[i];
    solvesTo("The scaled ring of " + std::to_string(n), h, n, b, units);

    // Gain 1 around the same ring: I - H singular (det = 1 - 1 = 0), refused on the sparse path too.
    for (std::size_t i = 0; i < n; ++i) h[i * n + (i + 1) % n] = units[i] / units[(i + 1) % n];
    require(konjugate::instantMatrixSingular(identityMinus(h, n), n), "The unit-gain ring of " + std::to_string(n) + " was not called singular.");
    std::vector<double> values(n, 1.0);
    require(!konjugate::solveBlockDerivatives(n, h, values, 1), "The unit-gain ring of " + std::to_string(n) + " was factorised.");

    // Zeros on the diagonal of I - H (H(i, i) = 1) in pairs that swap: [[0, 1], [1, 0]] blocks after the identity's ones cancel, which a
    // factorisation pivoting on the diagonal alone refuses, though each block's determinant is -1.
    std::vector<double> swapped(n * n, 0.0);
    for (std::size_t i = 0; i + 1 < n; i += 2) {
        swapped[i * n + i] = 1.0;
        swapped[(i + 1) * n + i + 1] = 1.0;
        swapped[i * n + i + 1] = -1.0;
        swapped[(i + 1) * n + i] = -1.0;
    }
    if (n % 2) swapped[(n - 1) * n + n - 1] = 0.5;
    require(!konjugate::instantMatrixSingular(identityMinus(swapped, n), n), "Swapped pairs of " + std::to_string(n) + " were called singular.");
    // (I - H) x = b with x_i = i + 1: each pair's rows read x_{i+1} and x_i.
    std::vector<double> expected(n), right(n);
    for (std::size_t i = 0; i < n; ++i) expected[i] = static_cast<double>(i + 1);
    const auto matrix = identityMinus(swapped, n);
    for (std::size_t row = 0; row < n; ++row) {
        double sum = 0;
        for (std::size_t column = 0; column < n; ++column) sum += matrix[row * n + column] * expected[column];
        right[row] = sum;
    }
    solvesTo("Swapped pairs of " + std::to_string(n), swapped, n, right, expected);
}

}

int main() {
    try {
        scalingDecidesNothing();
        straightThroughIsSingular();
        sparsePathDecidesAlike();
    } catch (const std::exception& error) {
        std::cerr << "instantSystemTests failed: " << error.what() << '\n';
        return 1;
    }
    std::cout << "instantSystemTests passed\n";
    return 0;
}
