/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A node program with many outputs (1000 by default), through the real engine: each output it gives reaches its own state whatever the
// order it gives them in, and the engine finds each by key without a search over all of them (executionPlan.cpp's output index, the
// in-process shim's and NodeOutputCollector's), so a program's cost grows with its outputs, not with their square.
//   - version 2, in C++ and in Python: rates (evaluated every substep), values into Update states (set after the step) and values that
//     settle (in the update phase), each output bound in the reverse of the order the program declares them;
//   - version 1 (older format), in C++ (the in-process node shim every imported FMU uses) and in Python, giving its outputs in the
//     reverse of the order it declares them;
//   - the errors still stop the run as before: an undeclared output key (named), in C++ and in Python, and a value that is not a finite
//     number (engine/tests/executionPlanTests.cpp checks the output it names, and the errors no run can reach).
//
// Run manually (after `npm run build:engine`):
//   node tests/engine/programOutputIndex.mjs [path/to/konjugateEngine]
// Optional env vars: KONJUGATE_OUTPUT_INDEX_OUTPUTS (1000), KONJUGATE_OUTPUT_INDEX_STEPS (100), and KONJUGATE_OUTPUT_INDEX_TIMING=1
// to print each run's wall time (a micro-benchmark: compare two engines with the same settings).

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { encodeProjectFile } from '../../src/projectFile.mjs';

const root = join(import.meta.dirname, '..', '..');
const executable = process.argv[2] ?? join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
const providers = {
    executionMode: 'inProcess',
    cpp: { sdkPath: join(root, 'engine') },
    python: { sdkPath: join(root, 'engine', 'sdk', 'python') }
};
const count = Number(process.env.KONJUGATE_OUTPUT_INDEX_OUTPUTS ?? 1000);
const steps = Number(process.env.KONJUGATE_OUTPUT_INDEX_STEPS ?? 100);
const timing = process.env.KONJUGATE_OUTPUT_INDEX_TIMING === '1';
const step = 0.01;
const indexes = Array.from({ length: count }, (_, index) => index);

function execute(args) {
    return new Promise((resolve, reject) => {
        const child = spawn(executable, args, { stdio: ['ignore', 'ignore', 'pipe'] });
        let diagnostics = '';
        child.stderr.on('data', (chunk) => { diagnostics += chunk; });
        child.once('error', reject);
        child.once('exit', (code) => resolve({ code, diagnostics }));
    });
}

const directory = await mkdtemp(join(tmpdir(), 'konjugateProgramOutputIndex-'));
let runs = 0;

async function attempt(name, document) {
    const index = runs++;
    const modelPath = join(directory, `model${index}.kjt`);
    const configurationPath = join(directory, `run${index}.json`);
    const outputPath = join(directory, `run${index}.kjr`);
    await writeFile(modelPath, await encodeProjectFile(JSON.stringify(document)));
    const targetTime = steps * step;
    await writeFile(configurationPath, JSON.stringify({
        name: `run${index}`, providers, execution: { backend: 'serial' }, targetTime, globalTimeStep: step, outputInterval: targetTime
    }));
    const started = performance.now();
    const outcome = await execute(['run', modelPath, '--configuration', configurationPath, '--output', outputPath]);
    const seconds = (performance.now() - started) / 1000;
    if (timing) console.log(`${name}: ${seconds.toFixed(3)} s`);
    return { ...outcome, result: outcome.code === 0 ? decodeResultFile(await readFile(outputPath)) : null };
}

async function run(name, document) {
    const { code, diagnostics, result } = await attempt(name, document);
    assert.equal(code, 0, `${name}: the run must succeed: ${diagnostics}`);
    return result;
}

async function refused(name, document, pattern) {
    const { code, diagnostics } = await attempt(name, document);
    assert.notEqual(code, 0, `${name}: the run must stop.`);
    assert.match(diagnostics, pattern, `${name}: ${diagnostics}`);
}

const stateId = (index) => 1000 + index;
const finalValues = (result) => {
    const last = result.samples.at(-1);
    const byId = new Map(last.states.map((state) => [state.stateId, state.value]));
    return indexes.map((index) => byId.get(stateId(index)));
};

// One node, "Bank", with a state per output (Rate or Update), its program reading the first of them, every output bound to its own state
// in the reverse of the order the program declares them.
function bank(implementation, kind = 'rate') {
    return {
        format: 'konjugate', version: 1, copyright: 'Copyright © 2026 Zenin Easa Panthakkalakath',
        nodes: [{
            id: 1, name: 'Bank',
            states: indexes.map((index) => ({ id: stateId(index), name: `S${index}`, symbol: `s${index}`, initialValue: 0, unit: 'm', kind })),
            sourceTerms: [],
            implementation: {
                ...implementation,
                bindings: [{ key: 'level', kind: 'state', nodeId: 1, stateId: stateId(0) }],
                outputs: [...indexes].reverse().map((index) => ({ key: `o${index}`, stateId: stateId(index) }))
            }
        }],
        edges: []
    };
}

// Version 2: output o<i> gives (i + 1) / 1000 m/s as a rate, or (i + 1) + t m as a value.
function cppVersion2(values) {
    const unit = values ? 'm' : 'm/s';
    const outputs = indexes.map((index) => `    k::Output o${index}{this, "o${index}", "${unit}"};`).join('\n');
    const sets = indexes.map((index) => values ? `        y[o${index}] = ${index + 1}.0 + t + 0.0 * x[level];` : `        y[o${index}] = ${index + 1}.0 / 1000.0;`).join('\n');
    return `#include <konjugate/sdk/v2/program.hpp>

#include <memory>

namespace k = konjugate::sdk::v2;

namespace {

class Bank final : public k::Node {
public:
    k::Input level{this, "level", "m"};
${outputs}

    void evaluate(double t, const k::Inputs& x, k::Outputs& y) const override {
        static_cast<void>(t);
${sets}
    }
};

}

std::unique_ptr<k::Program> createProgram() { return std::make_unique<Bank>(); }
`;
}

function pythonVersion2(values, { nonFiniteAt = -1 } = {}) {
    const unit = values ? 'm' : 'm/s';
    const outputs = indexes.map((index) => `    o${index} = Output("${unit}")`).join('\n');
    const value = values ? '(index + 1) + t' : '(index + 1) / 1000.0';
    return `from konjugate.v2 import Input, Node, Output


class Bank(Node):
    level = Input("m")
${outputs}

    def evaluate(self, t, x):
        return tuple(float("nan") if index == ${nonFiniteAt} else ${value} for index in range(${count}))
`;
}

// Version 1: output o<i> gives (i + 1) / 1000 as a rate, added in the reverse of the order it is declared in; `extra` adds an undeclared
// key, `nonFiniteAt` gives that output a NaN.
function cppVersion1({ extra = false } = {}) {
    return `#include <konjugate/relationshipProvider.hpp>
#include <cstddef>
#include <memory>
#include <span>
#include <string>
#include <vector>
class Bank final : public konjugate::sdk::v1::NodeProvider {
public:
    konjugate::sdk::v1::NodeProviderDescription describe() const override {
        std::vector<konjugate::sdk::v1::ScalarPort> outputs;
        for (int index = 0; index < ${count}; ++index) outputs.push_back({"o" + std::to_string(index), "o" + std::to_string(index), ""});
        return {"bank", "Bank", {{"level", "level", ""}}, outputs};
    }
    void evaluate(const konjugate::sdk::v1::EvaluationContext&, konjugate::sdk::v1::NodeOutputCollector& outputs) override {
        for (int index = ${count} - 1; index >= 0; --index) outputs.addGradient("o" + std::to_string(index), (index + 1) / 1000.0);
        ${extra ? 'outputs.addGradient("bogus", 1.0);' : ''}
    }
    std::vector<std::byte> checkpoint() const override { return {}; }
    void restore(std::span<const std::byte>) override {}
};
std::unique_ptr<konjugate::sdk::v1::NodeProvider> createNodeProvider() { return std::make_unique<Bank>(); }
`;
}

function pythonVersion1({ extra = false, nonFiniteAt = -1 } = {}) {
    return `from konjugate import NodeProvider, NodeProviderDescription, ScalarPort


class Bank(NodeProvider):
    def describe(self):
        return NodeProviderDescription("bank", "Bank", [ScalarPort("level", "level", "")],
                                       [ScalarPort(f"o{index}", f"o{index}", "") for index in range(${count})])

    def evaluate(self, context, inputs, outputs):
        for index in reversed(range(${count})):
            outputs.add_gradient(f"o{index}", float("nan") if index == ${nonFiniteAt} else (index + 1) / 1000.0)
        if ${extra ? 'True' : 'False'}:
            outputs.add_gradient("bogus", 1.0)

    def checkpoint(self):
        return b""

    def restore(self, payload):
        pass
`;
}

const close = (actual, expected) => Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected));

try {
    const targetTime = steps * step;
    for (const kind of ['cpp', 'python']) {
        const version2 = (values) => ({ kind, providerApiVersion: 2, source: kind === 'cpp' ? cppVersion2(values) : pythonVersion2(values) });

        // Rates: each state grows at its own output's rate.
        const rates = finalValues(await run(`${kind} v2 rates`, bank(version2(false))));
        assert.ok(indexes.every((index) => close(rates[index], (index + 1) / 1000 * targetTime)),
            `${kind}: every rate must reach its own state (${rates.slice(0, 3)} ...).`);

        // Values into Update states, set after each step, and the same settling in the update phase: each state holds its own output.
        for (const settle of [false, true]) {
            const implementation = { ...version2(true), ...(settle ? { updates: 'settle' } : {}) };
            const values = finalValues(await run(`${kind} v2 ${settle ? 'settled' : 'updated'} values`, bank(implementation, 'update')));
            assert.ok(indexes.every((index) => close(values[index] - values[0], index)),
                `${kind}: every ${settle ? 'settled' : 'updated'} value must reach its own state (${values.slice(0, 3)} ...).`);
        }

        // The older format, giving its outputs in the reverse of the order it declares them.
        const older = { kind, providerApiVersion: 1, source: kind === 'cpp' ? cppVersion1() : pythonVersion1() };
        const olderRates = finalValues(await run(`${kind} v1 rates`, bank(older)));
        assert.ok(indexes.every((index) => close(olderRates[index], (index + 1) / 1000 * targetTime)),
            `${kind} (older format): every rate must reach its own state (${olderRates.slice(0, 3)} ...).`);
    }

    // The errors name the output, as before.
    await refused('cpp v1 undeclared output', bank({ kind: 'cpp', providerApiVersion: 1, source: cppVersion1({ extra: true }) }),
        /undeclared output key: bogus/);
    await refused('python v1 undeclared output', bank({ kind: 'python', providerApiVersion: 1, source: pythonVersion1({ extra: true }) }),
        /undeclared output key 'bogus'/);
    const nonFiniteAt = Math.min(700, count - 1);
    await refused('python v1 non-finite output', bank({ kind: 'python', providerApiVersion: 1, source: pythonVersion1({ nonFiniteAt }) }),
        /ENGINE_FAILURE: A computational-node provider produced a non-finite value\./);
    await refused('python v2 non-finite output', bank({ kind: 'python', providerApiVersion: 2, source: pythonVersion2(false, { nonFiniteAt }) }),
        new RegExp(`o${nonFiniteAt}`));
    console.log(`Program output index checks passed (${count} outputs, ${steps} steps).`);
} finally {
    await rm(directory, { recursive: true, force: true });
}
