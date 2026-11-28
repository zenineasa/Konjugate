/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Each kind of C++ program the engine compiles into a library and loads into itself (docs/providerExecution.md) is built and loaded with
// every C++ compiler this computer has, and runs: a relationship program (providerInProcessShim.cpp, in the in-process mode), a node's own
// program (providerInProcessNodeShim.cpp, the shape every imported FMU takes) and a version 2 program (providerInProcessProgramShim.cpp).
// On Windows that is MSVC's cl.exe, which Konjugate finds first, and c++ (MinGW-w64's g++ on GitHub's runners). Until the shims marked
// their entry points for export, cl.exe built a provider.dll with none, and every FMU node and C++ node or version 2 program failed with
// "is missing its entry point" while the release checks, compiling with g++ (which exports everything), passed; a relationship program
// quietly fell back to a worker process, which is why that fallback counts as a failure here.
//
//   node tests/engine/inProcessProviderLoading.mjs [path/to/konjugateEngine]

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import { decodeResultFile } from '../../src/engineProtocol.mjs';

const root = join(import.meta.dirname, '..', '..');
const executable = process.argv[2] ?? join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');

function execute(command, args) {
    return new Promise((resolve) => {
        let output = '';
        let child;
        try {
            child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
        } catch (error) {
            resolve({ code: null, output: String(error.message) });
            return;
        }
        child.stdout.on('data', (chunk) => { output += chunk; });
        child.stderr.on('data', (chunk) => { output += chunk; });
        child.once('error', (error) => resolve({ code: null, output: output + String(error.message) }));
        child.once('close', (code) => resolve({ code, output }));
    });
}

// The compilers to build with: on Windows each one there is, by the name Konjugate gives the engine; elsewhere the engine's own choice
// (xcrun's clang++ on macOS, c++ on Linux), and CXX too when it names another.
async function compilers() {
    if (process.platform !== 'win32') return [{ label: "the engine's own choice", compiler: '' }, ...(process.env.CXX ? [{ label: process.env.CXX, compiler: process.env.CXX }] : [])];
    const found = [];
    for (const compiler of ['cl.exe', process.env.CXX || 'c++']) {
        if ((await execute('where', [compiler])).code === 0) found.push({ label: compiler, compiler });
    }
    return found;
}

const relationshipSource = `
#include <konjugate/relationshipProvider.hpp>
#include <memory>

namespace {

class Cooling final : public konjugate::sdk::v1::RelationshipProvider {
public:
    konjugate::sdk::v1::RelationshipDescription describe() const override {
        return {"check.cooling", "Cooling", {{"temperature", "Temperature", "K"}}, {"gradient", "Rate", "K/s"}};
    }
    void evaluate(const konjugate::sdk::v1::EvaluationContext& context, konjugate::sdk::v1::OutputCollector& output) override {
        output.addGradient(-0.5 * (context.inputs.at("temperature") - 300.0));
    }
};

}

std::unique_ptr<konjugate::sdk::v1::RelationshipProvider> createRelationshipProvider() { return std::make_unique<Cooling>(); }
`;

const nodeSource = `
#include <konjugate/relationshipProvider.hpp>
#include <cstring>
#include <memory>
#include <span>
#include <vector>

namespace {

// Counts its steps and says the count, so its memory and its output both cross the library's boundary.
class Counter final : public konjugate::sdk::v1::NodeProvider {
public:
    konjugate::sdk::v1::NodeProviderDescription describe() const override {
        using konjugate::sdk::v1::ScalarPort;
        return {"check.counter", "Counter", {}, {ScalarPort{"count", "count", ""}}};
    }
    void evaluate(const konjugate::sdk::v1::EvaluationContext&, konjugate::sdk::v1::NodeOutputCollector& outputs) override {
        steps_ += 1.0;
        outputs.addGradient("count", steps_);
    }
    std::vector<std::byte> checkpoint() const override {
        std::vector<std::byte> payload(sizeof steps_);
        std::memcpy(payload.data(), &steps_, sizeof steps_);
        return payload;
    }
    void restore(std::span<const std::byte> payload) override {
        if (payload.size() == sizeof steps_) std::memcpy(&steps_, payload.data(), sizeof steps_);
    }
private:
    double steps_ = 0.0;
};

}

std::unique_ptr<konjugate::sdk::v1::NodeProvider> createNodeProvider() { return std::make_unique<Counter>(); }
`;

const steps = 20;
const document = (conduction) => ({
    format: 'konjugate', version: 1, metadata: { projectName: 'In-process programs' },
    nodes: [
        {
            id: 1, name: 'Wall', states: [{ id: 11, name: 'Temperature', symbol: 'temperature', initialValue: 310, unit: 'K' }],
            sourceTerms: [{
                id: 12, state: 'temperature', expression: '',
                implementation: {
                    kind: 'cpp', providerApiVersion: 1, source: relationshipSource,
                    bindings: [{ key: 'temperature', kind: 'state', nodeId: 1, stateId: 11 }],
                    output: { key: 'gradient', stateId: 11 }
                }
            }]
        },
        { id: 2, name: 'Room', states: [{ id: 21, name: 'Temperature', symbol: 'temperature', initialValue: 285, unit: 'K' }], sourceTerms: [] },
        {
            id: 3, name: 'Counter', states: [{ id: 31, name: 'Count', symbol: 'count', initialValue: 0, unit: '' }], sourceTerms: [],
            implementation: {
                kind: 'cpp', providerApiVersion: 1, source: nodeSource,
                bindings: [],
                outputs: [{ key: 'count', stateId: 31, setsValue: true }]
            }
        }
    ],
    edges: [{
        id: 41, name: 'Conduction', source: { nodeId: 1, stateId: 11 }, target: { nodeId: 2, stateId: 21 }, directionality: 'directed', equation: '',
        parameters: [{ id: 51, name: 'Conductance', symbol: 'conductance', value: 4, unit: 'W/K', mode: 'constant' }, { id: 52, name: 'Capacity', symbol: 'capacity', value: 2, unit: 'J/K', mode: 'constant' }],
        implementation: {
            kind: 'cpp', providerApiVersion: 2, source: conduction,
            bindings: [
                { key: 'hot', kind: 'state', nodeId: 1, stateId: 11 }, { key: 'cold', kind: 'state', nodeId: 2, stateId: 21 },
                { key: 'conductance', kind: 'parameter', parameterId: 51 }, { key: 'capacity', kind: 'parameter', parameterId: 52 }
            ],
            output: { role: 'target', key: 'warming', stateId: 21 }
        }
    }]
});

const found = await compilers();
if (!found.length) {
    console.log('  (skipping the in-process program check: no C++ compiler found -- neither cl.exe nor c++ is on PATH)');
} else {
    const directory = await mkdtemp(join(tmpdir(), 'konjugateInProcessLoading-'));
    try {
        const conduction = await readFile(join(root, 'examples', 'providers', 'conduction.cpp'), 'utf8');
        const inputPath = join(directory, 'model.kjt');
        await writeFile(inputPath, await encodeProjectFile(`${JSON.stringify(document(conduction))}\n`));
        for (const [index, { label, compiler }] of found.entries()) {
            // A build folder of its own: the build cache is keyed by the source, not the compiler, so a second compiler would otherwise
            // load the first one's library.
            const providers = { executionMode: 'inProcess', buildDirectory: join(directory, `build${index}`), cpp: { sdkPath: join(root, 'engine'), ...(compiler ? { compiler } : {}) } };
            const configurationPath = join(directory, `configuration${index}.json`);
            const outputPath = join(directory, `result${index}.bin`);
            await writeFile(configurationPath, JSON.stringify({ name: 'In-process programs', targetTime: steps * 0.1, globalTimeStep: 0.1, outputInterval: 0.1, execution: { backend: 'serial' }, providers }));
            const run = await execute(executable, ['run', inputPath, '--configuration', configurationPath, '--output', outputPath]);
            assert.equal(run.code, 0, `Built with ${label}, the model with a relationship, a node and a version 2 program in C++ did not run:\n${run.output}`);
            assert.doesNotMatch(run.output, /Falling back from the in-process provider transport/, `Built with ${label}, the relationship program's library did not load in-process:\n${run.output}`);
            const final = decodeResultFile(await readFile(outputPath)).samples.at(-1);
            const value = (stateId) => final.states.find((state) => state.stateId === stateId)?.value;
            assert.equal(value(31), steps, `Built with ${label}, the node's program counted ${value(31)} steps, not ${steps}.`);
            assert.ok(value(11) < 310 && value(11) > 300, `Built with ${label}, the relationship program left the wall at ${value(11)} K; it should cool towards 300 K.`);
            assert.ok(value(21) > 285, `Built with ${label}, the version 2 program left the room at ${value(21)} K; it should warm.`);
            console.log(`✓ Built with ${label}: a relationship program, a node's program and a version 2 program in C++ load in-process and run.`);
        }
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}
