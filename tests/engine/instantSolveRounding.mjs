/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The Newton block's acceptance at its limit (engine/include/konjugate/integrators/instantSolve.hpp, instantAtRounding; its Python port in
// src/integratorSources.mjs): a solve that has used up its tries is accepted only when its last correction is at rounding unknown by
// unknown. A block with a pressure of 1e9 beside a flow of 1e-3 whose flow keeps moving by 2e-4 a try (its residual alternating) must not be
// accepted because 2e-4 is under 1e-12 of the pressure; a block whose every unknown has stopped at its own rounding is. Checked on the C++
// header itself, compiled here, and on the Python port the exported programs carry.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { instantSolvePython, stiffSystemPython } from '../../src/integratorSources.mjs';

const root = join(import.meta.dirname, '..', '..');
const directory = await mkdtemp(join(tmpdir(), 'konjugateInstantRounding-'));

const cpp = `#include "konjugate/integrators/instantSolve.hpp"
#include <cstdio>
#include <stdexcept>
using namespace konjugate::integrators;
struct Block {
    bool alternate;
    int calls = 0;
    std::vector<double> held{1e9, 1e-3};
    std::size_t size() const { return 2; }
    std::size_t state(std::size_t unknown) const { return unknown; }
    double value(std::size_t unknown) const { return held[unknown]; }
    bool implicitRow(std::size_t) const { return true; }
    void residual(const std::vector<double>& y, std::vector<double>& r) {
        held = y;
        ++calls;
        // The pressure sits at its value; the flow's target moves by 2e-4 every evaluation when alternating, else by 1e-25 (at rounding).
        const double wobble = alternate ? 1e-4 : 1e-25;
        r[0] = y[0] - 1e9;
        r[1] = y[1] - (1e-3 + (calls % 2 ? wobble : -wobble));
    }
    bool residualTrial(const std::vector<double>& y, std::vector<double>& r) { residual(y, r); return true; }
    void entries(std::vector<RowDerivative>& out) { out.push_back({0, 0, 1.0}); out.push_back({1, 1, 1.0}); }
    void refreshed() {}
    [[noreturn]] void singular() { throw std::runtime_error("singular"); }
    [[noreturn]] void notConverged(const std::vector<double>&, std::size_t, InstantSolve) { throw std::runtime_error("notConverged"); }
};
int main() {
    InstantSettings settings;
    settings.errorControlled = true;
    settings.relative = 1e-8;
    settings.absolute = {1e-10, 1e-10};
    settings.iterationLimit = 10;
    for (const bool alternate : {true, false}) {
        Block block{alternate};
        InstantKept kept;
        std::vector<double> finalResidual;
        try {
            solveInstantBlock(block, kept, InstantSolve::stage, settings, finalResidual);
            std::printf("%s accepted\\n", alternate ? "alternating" : "rounding");
        } catch (const std::exception& error) {
            std::printf("%s %s\\n", alternate ? "alternating" : "rounding", error.what());
        }
    }
}
`;

const python = `import math
${stiffSystemPython}
${instantSolvePython}
class NotConverged(Exception):
    pass
class Block:
    def __init__(self, alternate):
        self.alternate = alternate
        self.calls = 0
        self.held = [1e9, 1e-3]
    def size(self): return 2
    def state(self, unknown): return unknown
    def value(self, unknown): return self.held[unknown]
    def implicit_row(self, row): return True
    def residual(self, y, r):
        self.held = list(y)
        self.calls += 1
        wobble = 1e-4 if self.alternate else 1e-25
        r[0] = y[0] - 1e9
        r[1] = y[1] - (1e-3 + (wobble if self.calls % 2 else -wobble))
    def residual_trial(self, y, r):
        self.residual(y, r)
        return True
    def entries(self, out):
        out.append((0, 0, 1.0))
        out.append((1, 1, 1.0))
    def refreshed(self): pass
    def singular(self): raise NotConverged('singular')
    def not_converged(self, r, tries, kind): raise NotConverged('notConverged')
settings = InstantSettings(error_controlled=True, relative=1e-8, absolute=[1e-10, 1e-10], iteration_limit=10)
for alternate in (True, False):
    try:
        solve_instant_block(Block(alternate), InstantKept(), INSTANT_STAGE, settings)
        print(('alternating' if alternate else 'rounding') + ' accepted')
    except NotConverged as error:
        print(('alternating' if alternate else 'rounding') + ' ' + str(error))
`;

try {
    await writeFile(join(directory, 'rounding.cpp'), cpp);
    const built = spawnSync(process.env.CXX || 'c++', ['-std=c++20', '-O1', '-I', join(root, 'engine', 'include'), join(directory, 'rounding.cpp'), '-o', join(directory, 'rounding')], { encoding: 'utf8' });
    assert.equal(built.status, 0, built.stderr);
    const ranCpp = spawnSync(join(directory, 'rounding'), { encoding: 'utf8' });
    assert.equal(ranCpp.status, 0, ranCpp.stderr);
    await writeFile(join(directory, 'rounding.py'), python);
    const ranPython = spawnSync(process.env.KONJUGATE_PYTHON || 'python3', [join(directory, 'rounding.py')], { encoding: 'utf8' });
    assert.equal(ranPython.status, 0, ranPython.stderr);
    for (const [label, output] of [['C++', ranCpp.stdout], ['Python', ranPython.stdout]]) {
        assert.match(output, /alternating notConverged/, `${label}: a flow still moving by 2e-4 beside a pressure of 1e9 was accepted: ${output}`);
        assert.match(output, /rounding accepted/, `${label}: a block at rounding in every unknown was not accepted: ${output}`);
    }
    console.log('The Newton block at its limit: a small unknown still moving beside a large one refused, a block at rounding in every unknown accepted (C++ header and Python port).');
} finally {
    await rm(directory, { recursive: true, force: true });
}
