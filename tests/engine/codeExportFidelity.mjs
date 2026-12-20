/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Confirms src/codeExport.mjs's standalone C++ and Python output is not just internally
// consistent (tests/codeExport.test.mjs, structural assertions only) but numerically matches the
// REAL Konjugate engine on the same model -- the actual claim the feature makes. Covers every C++
// parallelism mode (serial, openmp, stdThread), since they should all reproduce identical math and
// only differ in dispatch. Needs a C++ compiler (CXX env var, default "c++") and python3 (PYTHON
// env var, default "python3") in addition to the built engine binary, so this is a separate,
// explicitly-invoked script rather than part of the npm run test:engine chain. Also checks the mpi
// mode when mpic++/mpirun (MPICXX/MPIRUN env vars) are found on PATH, but skips it (not a failure)
// otherwise -- MPI is a materially less universal dependency than a plain C++ compiler.

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { generateStandaloneProgram } from '../../src/codeExport.mjs';
import { decodeValidationReport } from '../../src/reportProtocol.mjs';
import { addScheduledNode } from './fixtures/scheduledNodeFixture.mjs';
import { verletDocument } from './fixtures/verletFixture.mjs';
import { everyOperationDocument } from './fixtures/everyOperationFixture.mjs';

function execute(executable, args, options = {}) {
    return new Promise((resolve, reject) => {
        const child = spawn(executable, args, { stdio: ['ignore', 'pipe', 'inherit'], ...options });
        let stdout = '';
        child.stdout?.on('data', (chunk) => { stdout += chunk; });
        child.once('error', reject);
        child.once('exit', (code) => resolve({ code, stdout }));
    });
}

function closeEnough(actual, expected, absoluteTolerance, relativeTolerance) {
    return Math.abs(actual - expected) <= absoluteTolerance + relativeTolerance * Math.max(Math.abs(actual), Math.abs(expected));
}

function parseCsv(text) {
    const rows = text.trim().split('\n').map((line) => line.split(',').map(Number));
    return rows.slice(1); // drop the header row
}

function commandExists(executable) {
    return execute(process.platform === 'win32' ? 'where' : 'which', [executable]).then(({ code }) => code === 0);
}

// A 5-node model deliberately touching most of what the generator has to reproduce: a plain decay
// (Multiply/Negate), a cross-node edge combining Sqrt/Abs/Multiply, an Add-based forced term, a
// self-referential Power term, a bidirectional edge (tested against the same node pair's "other
// side" local/snapshot reclassification), a multi-substep node, and a live parameter resolved to
// its baked default (no runtime override is sent to any of the three engines being compared).
// The sixth node covers algebraic (setsValue) states: two of them, declared out of dependency
// order, on a node with two substeps: they hold their values through the step and are worked out
// after it, while an ordinary differential term reads them within it. Plus a cases term.
// A seventh node reads one of them across a bidirectional edge, so it sees the value the algebraic
// node hands back after its step, which exports must recompute the same way the engine does.
const nodeIds = { source: 1, squarer: 2, adder: 3, power: 4, coupled: 5, algebraic: 6, tank: 7 };
const stateIds = { source: 11, squarer: 12, adder: 13, power: 14, coupled: 15, driver: 16, doubled: 17, shifted: 18, follower: 19, tank: 20 };
const paramIds = { k: 21, growth: 22, coupling: 23 };

const document = {
    format: 'konjugate', version: 1, metadata: { projectName: 'Code export fidelity fixture' },
    nodes: [
        {
            id: nodeIds.source, name: 'Source',
            states: [{ id: stateIds.source, name: 'Level', symbol: 'level', initialValue: 9, unit: '' }],
            numerics: { substepsPerGlobalStep: 1 },
            sourceTerms: [{
                id: 101, state: 'level', expression: '-0.2 level',
                expressionModel: {
                    latex: '-0.2 x', bindings: [{ kind: 'state', nodeId: nodeIds.source, stateId: stateIds.source, symbol: 'x' }],
                    output: { stateId: stateIds.source }, mathJson: ['Multiply', '-0.2', 'x']
                }
            }]
        },
        {
            id: nodeIds.squarer, name: 'Squarer',
            states: [{ id: stateIds.squarer, name: 'Value', symbol: 'value', initialValue: 1, unit: '' }],
            numerics: { substepsPerGlobalStep: 3 },
            sourceTerms: []
        },
        {
            id: nodeIds.adder, name: 'Adder',
            states: [{ id: stateIds.adder, name: 'Value', symbol: 'value', initialValue: 0, unit: '' }],
            numerics: { substepsPerGlobalStep: 1 },
            sourceTerms: [{
                id: 102, state: 'value', expression: '-0.05 value + growth',
                expressionModel: {
                    latex: '-0.05 x + g', bindings: [
                        { kind: 'state', nodeId: nodeIds.adder, stateId: stateIds.adder, symbol: 'x' },
                        { kind: 'parameter', parameterId: paramIds.growth, symbol: 'g' }
                    ],
                    output: { stateId: stateIds.adder }, mathJson: ['Add', ['Multiply', '-0.05', 'x'], 'g']
                },
                parameters: [{ id: paramIds.growth, name: 'Growth', symbol: 'g', value: 0.3, mode: 'live', control: { minimum: 0, maximum: 1, step: 0.05 } }]
            }]
        },
        {
            id: nodeIds.power, name: 'Power',
            states: [{ id: stateIds.power, name: 'Value', symbol: 'value', initialValue: 4, unit: '' }],
            numerics: { substepsPerGlobalStep: 1 },
            sourceTerms: [{
                id: 103, state: 'value', expression: '-0.01 value^2',
                expressionModel: {
                    latex: '-0.01 x^2', bindings: [{ kind: 'state', nodeId: nodeIds.power, stateId: stateIds.power, symbol: 'x' }],
                    output: { stateId: stateIds.power }, mathJson: ['Multiply', '-0.01', ['Power', 'x', '2']]
                }
            }]
        },
        {
            id: nodeIds.coupled, name: 'Coupled',
            states: [{ id: stateIds.coupled, name: 'Value', symbol: 'value', initialValue: 2, unit: '' }],
            numerics: { substepsPerGlobalStep: 1 },
            sourceTerms: []
        },
        {
            id: nodeIds.algebraic, name: 'Algebraic',
            states: [
                { id: stateIds.driver, name: 'Driver', symbol: 'driver', initialValue: 1, unit: '' },
                { id: stateIds.doubled, name: 'Doubled', symbol: 'doubled', initialValue: 0, unit: '' },
                { id: stateIds.shifted, name: 'Shifted', symbol: 'shifted', initialValue: 0, unit: '' },
                { id: stateIds.follower, name: 'Follower', symbol: 'follower', initialValue: 0, unit: '' }
            ],
            numerics: { substepsPerGlobalStep: 2 },
            sourceTerms: [
                {
                    // driver' = 0.5 while driver < 1.4 and t < 1.23, otherwise 0.1
                    id: 104, state: 'driver', expression: 'cases',
                    expressionModel: {
                        latex: '', bindings: [{ kind: 'state', nodeId: nodeIds.algebraic, stateId: stateIds.driver, symbol: 'x' }, { kind: 'time', symbol: 't' }],
                        output: { stateId: stateIds.driver }, mathJson: ['Which', ['And', ['Less', 'x', '1.4'], ['Less', 't', '1.23']], '0.5', 'True', '0.1']
                    }
                },
                {
                    // shifted = doubled + 1 + t -- depends on doubled, which is declared after it,
                    // and reads the substep's end time
                    id: 105, state: 'shifted', expression: 'doubled + 1 + t', setsValue: true,
                    expressionModel: {
                        latex: '', bindings: [{ kind: 'state', nodeId: nodeIds.algebraic, stateId: stateIds.doubled, symbol: 'y' }, { kind: 'time', symbol: 't' }],
                        output: { stateId: stateIds.shifted }, mathJson: ['Add', 'y', '1', 't']
                    }
                },
                {
                    // doubled = 2 driver
                    id: 106, state: 'doubled', expression: '2 driver', setsValue: true,
                    expressionModel: {
                        latex: '', bindings: [{ kind: 'state', nodeId: nodeIds.algebraic, stateId: stateIds.driver, symbol: 'x' }],
                        output: { stateId: stateIds.doubled }, mathJson: ['Multiply', '2', 'x']
                    }
                },
                {
                    // follower' = 0.8 (shifted - follower), reading an algebraic state
                    id: 107, state: 'follower', expression: '0.8 (shifted - follower)',
                    expressionModel: {
                        latex: '', bindings: [
                            { kind: 'state', nodeId: nodeIds.algebraic, stateId: stateIds.shifted, symbol: 's' },
                            { kind: 'state', nodeId: nodeIds.algebraic, stateId: stateIds.follower, symbol: 'f' }
                        ],
                        output: { stateId: stateIds.follower }, mathJson: ['Multiply', '0.8', ['Add', 's', ['Negate', 'f']]]
                    }
                }
            ]
        },
        {
            id: nodeIds.tank, name: 'Tank',
            states: [{ id: stateIds.tank, name: 'Level', symbol: 'level', initialValue: 0, unit: '' }],
            numerics: { substepsPerGlobalStep: 1 },
            sourceTerms: []
        }
    ],
    edges: [
        {
            id: 201, name: 'Source to Squarer', source: { nodeId: nodeIds.source, stateId: stateIds.source }, target: { nodeId: nodeIds.squarer, stateId: stateIds.squarer },
            directionality: 'directed',
            equationModel: {
                latex: 'k \\sqrt{|x|} (1 + 0.1 t)', bindings: [
                    { kind: 'state', role: 'source', nodeId: nodeIds.source, stateId: stateIds.source, symbol: 'x' },
                    { kind: 'parameter', parameterId: paramIds.k, symbol: 'k' },
                    { kind: 'time', symbol: 't' }
                ],
                output: { role: 'target', stateId: stateIds.squarer }, mathJson: ['Multiply', 'k', ['Sqrt', ['Abs', 'x']], ['Add', '1', ['Multiply', '0.1', 't']]]
            },
            parameters: [{ id: paramIds.k, name: 'Gain', symbol: 'k', value: 0.4, mode: 'constant' }]
        },
        {
            id: 202, name: 'Adder-Coupled coupling', source: { nodeId: nodeIds.adder, stateId: stateIds.adder }, target: { nodeId: nodeIds.coupled, stateId: stateIds.coupled },
            directionality: 'bidirectional',
            equationModel: {
                latex: 'c \\cdot x', bindings: [
                    { kind: 'state', role: 'source', nodeId: nodeIds.adder, stateId: stateIds.adder, symbol: 'x' },
                    { kind: 'parameter', parameterId: paramIds.coupling, symbol: 'c' }
                ],
                output: { role: 'target', stateId: stateIds.coupled }, mathJson: ['Multiply', 'c', 'x']
            },
            parameters: [{ id: paramIds.coupling, name: 'Coupling', symbol: 'c', value: 0.15, mode: 'constant' }]
        },
        {
            // level' = 0.05 shifted, drawn from Algebraic's follower: the tank reads the algebraic
            // state through the snapshot, the algebraic node reads it locally
            id: 203, name: 'Algebraic to Tank', source: { nodeId: nodeIds.algebraic, stateId: stateIds.follower }, target: { nodeId: nodeIds.tank, stateId: stateIds.tank },
            directionality: 'bidirectional',
            equationModel: {
                latex: '0.05 s', bindings: [{ kind: 'state', role: 'source', nodeId: nodeIds.algebraic, stateId: stateIds.shifted, symbol: 's' }],
                output: { role: 'target', stateId: stateIds.tank }, mathJson: ['Multiply', '0.05', 's']
            },
            parameters: []
        }
    ]
};

// An eighth node follows stored parameter schedules (held and linear, one of them live and linked twice).
addScheduledNode(document, {
    nodeId: 8, stateIds: { inflow: 31, level: 32, drift: 33 }, termIds: { inflow: 131, level: 132, drift: 133 },
    parameterIds: { rate: 141, ramp: 142, rampAgain: 143 }
});

// Provider-based algebraic states. Providers can't be exported across languages, so these are
// separate one-language documents: a C++ relationship provider with setsValue (C++ export), and a
// Python relationship provider with setsValue plus a Python node provider with one derivative
// output and one setsValue output (Python export). Each provider reads simulationTime, which pins
// down the engine's timing rule (an algebraic provider is evaluated at the end of its substep).
const cppAlgebraicProvider = `#include <konjugate/relationshipProvider.hpp>
#include <memory>

class ScaledDriver final : public konjugate::sdk::v1::RelationshipProvider {
public:
    konjugate::sdk::v1::RelationshipDescription describe() const override {
        return {"fidelity.scaledDriver", "Scaled driver", {{"driver", "Driver", ""}}, {"value", "Value", ""}};
    }
    void evaluate(const konjugate::sdk::v1::EvaluationContext& context, konjugate::sdk::v1::OutputCollector& output) override {
        output.addGradient(2.0 * context.inputs.at("driver") + context.simulationTime);
    }
};

std::unique_ptr<konjugate::sdk::v1::RelationshipProvider> createRelationshipProvider() {
    return std::make_unique<ScaledDriver>();
}
`;
const pythonAlgebraicProvider = `from konjugate import RelationshipDescription, RelationshipProvider, ScalarPort


class ScaledDriver(RelationshipProvider):
    def describe(self):
        return RelationshipDescription("fidelity.scaledDriver", "Scaled driver", [ScalarPort("driver", "Driver", "")], ScalarPort("value", "Value", ""))

    def evaluate(self, context, inputs, outputs):
        outputs.add_gradient(2.0 * inputs["driver"] + context.simulation_time)
`;
const pythonNodeProvider = `from konjugate import NodeProvider, NodeProviderDescription, ScalarPort


class LevelWithReading(NodeProvider):
    def describe(self):
        return NodeProviderDescription("fidelity.levelWithReading", "Level with reading", [ScalarPort("level", "Level", ""), ScalarPort("other", "Other node", ""), ScalarPort("gain", "Gain", "")],
                                       [ScalarPort("levelRate", "Level rate", ""), ScalarPort("reading", "Reading", "")])

    def evaluate(self, context, inputs, outputs):
        outputs.add_gradient("levelRate", 0.3 - 0.1 * inputs["level"])
        outputs.add_gradient("reading", 3.0 * inputs["level"] + context.simulation_time + 0.5 * inputs["other"] + inputs["gain"])

    def checkpoint(self):
        return b""

    def restore(self, payload):
        pass
`;

function providerAlgebraicDocument(kind) {
    const node = {
        id: 1, name: 'Provider algebraic',
        states: [
            { id: 11, name: 'Driver', symbol: 'driver', initialValue: 1, unit: '' },
            { id: 12, name: 'Scaled', symbol: 'scaled', initialValue: 0, unit: '' },
            { id: 13, name: 'Follower', symbol: 'follower', initialValue: 0, unit: '' }
        ],
        numerics: { substepsPerGlobalStep: 2 },
        sourceTerms: [
            {
                id: 101, state: 'driver', expression: '0.5',
                expressionModel: { latex: '0.5', bindings: [], output: { stateId: 11 }, mathJson: '0.5' }
            },
            {
                id: 102, state: 'scaled', expression: '', setsValue: true,
                implementation: {
                    kind, providerApiVersion: 1, source: kind === 'cpp' ? cppAlgebraicProvider : pythonAlgebraicProvider,
                    bindings: [{ key: 'driver', kind: 'state', stateId: 11 }], output: { key: 'value', stateId: 12 }
                }
            },
            {
                id: 103, state: 'follower', expression: '0.8 (scaled - follower)',
                expressionModel: {
                    latex: '', bindings: [
                        { kind: 'state', nodeId: 1, stateId: 12, symbol: 's' },
                        { kind: 'state', nodeId: 1, stateId: 13, symbol: 'f' }
                    ],
                    output: { stateId: 13 }, mathJson: ['Multiply', '0.8', ['Add', 's', ['Negate', 'f']]]
                }
            }
        ]
    };
    const nodes = [node];
    if (kind === 'python') {
        nodes.push({
            id: 2, name: 'Node provider',
            states: [
                { id: 21, name: 'Level', symbol: 'level', initialValue: 1, unit: '' },
                { id: 22, name: 'Reading', symbol: 'reading', initialValue: 0, unit: '' },
                { id: 23, name: 'Tracker', symbol: 'tracker', initialValue: 0, unit: '' }
            ],
            numerics: { substepsPerGlobalStep: 3 },
            implementation: {
                kind: 'python', providerApiVersion: 1, source: pythonNodeProvider,
                // "other" is another node's state, which the engine reads from the step's snapshot.
                // "gain" is a shared parameter following a stored schedule, read at the substep's start.
                bindings: [{ key: 'level', kind: 'state', stateId: 21 }, { key: 'other', kind: 'state', nodeId: 1, stateId: 13 },
                    { key: 'gain', kind: 'parameter', sharedParameterId: 90 }],
                outputs: [{ key: 'levelRate', stateId: 21 }, { key: 'reading', stateId: 22, setsValue: true }]
            },
            sourceTerms: [{
                // Reads the node provider's algebraic output, which the engine writes only after
                // every contribution in the substep has been evaluated.
                id: 201, state: 'tracker', expression: 'reading - tracker',
                expressionModel: {
                    latex: '', bindings: [
                        { kind: 'state', nodeId: 2, stateId: 22, symbol: 'r' },
                        { kind: 'state', nodeId: 2, stateId: 23, symbol: 't' }
                    ],
                    output: { stateId: 23 }, mathJson: ['Add', 'r', ['Negate', 't']]
                }
            }]
        });
    }
    return {
        format: 'konjugate', version: 1, metadata: { projectName: `Provider algebraic fixture (${kind})` },
        ...(kind === 'python' ? { sharedParameters: [{ id: 90, name: 'Gain', symbol: 'gain', value: 1, unit: '', mode: 'constant', schedule: { interpolation: 'linear', samples: [[0, 0.5], [1.5, 2]] } }] } : {}),
        nodes, edges: []
    };
}

const globalTimeStep = 0.1;
const outputInterval = 0.2;
const targetTime = 2;
const absoluteTolerance = 1e-6;
const relativeTolerance = 1e-6;

const executable = process.argv[2] ?? join(import.meta.dirname, '..', '..', 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
const cxx = process.env.CXX || 'c++';
const python = process.env.PYTHON || 'python3';

const directory = await mkdtemp(join(tmpdir(), 'konjugateCodeExportFidelity-'));
try {
    // --- 1. run the real engine ---
    const inputPath = join(directory, 'fixture.kjt');
    const configurationPath = join(directory, 'configuration.json');
    const enginePath = join(directory, 'engineResult.bin');
    const validationPath = join(directory, 'validation.bin');
    await writeFile(inputPath, await encodeProjectFile(JSON.stringify(document)));
    await writeFile(configurationPath, JSON.stringify({ name: 'fidelity', targetTime, globalTimeStep, outputInterval }));
    const validateExitCode = (await execute(executable, ['validate', inputPath, '--report', validationPath])).code;
    if (validateExitCode !== 0) {
        const report = decodeValidationReport(await readFile(validationPath));
        throw new Error(`The fixture model must validate: ${JSON.stringify(report.errors ?? report)}`);
    }
    assert.equal((await execute(executable, ['run', inputPath, '--configuration', configurationPath, '--output', enginePath])).code, 0, 'The engine must run the fixture model.');
    const engineResult = decodeResultFile(await readFile(enginePath));

    // --- 2. generate, compile and run the standalone programs ---
    document.exportDefaultTargetTime = targetTime;
    document.runConfigurations = [{ id: 900, globalTimeStep, outputInterval }];
    document.activeRunConfigurationId = 900;

    // Column 0 is time; columns 1.. follow document.nodes/states order, which is exactly how
    // codeExport.mjs assigns its global state indices (buildModel walks the same document).
    const orderedStateIds = document.nodes.flatMap((node) => node.states.map((state) => state.id));
    const expectedTimes = [];
    for (let time = 0; time <= targetTime + 1e-9; time += outputInterval) expectedTimes.push(Number(time.toFixed(10)));

    let comparisons = 0;
    const compareRowsAgainstEngine = (rows, label, reference = engineResult, stateOrder = orderedStateIds, tolerances = { absolute: absoluteTolerance, relative: relativeTolerance }) => {
        for (const time of expectedTimes) {
            const engineSample = reference.samples.find((sample) => Math.abs(sample.time - time) < 1e-6);
            assert.ok(engineSample, `The real engine did not emit a sample at ${time} s.`);
            const engineValues = new Map(engineSample.states.map((state) => [state.stateId, state.value]));
            const row = rows.find((candidate) => Math.abs(candidate[0] - time) < 1e-6);
            assert.ok(row, `${label} did not emit a row at ${time} s.`);
            stateOrder.forEach((stateId, index) => {
                const engineValue = engineValues.get(stateId);
                const value = row[index + 1];
                assert.ok(Number.isFinite(engineValue) && Number.isFinite(value),
                    `Non-finite value for state ${stateId} at ${time} s (engine=${engineValue}, ${label}=${value}).`);
                assert.ok(closeEnough(value, engineValue, tolerances.absolute, tolerances.relative),
                    `${label} diverges from the real engine for state ${stateId} at ${time} s: engine=${engineValue}, ${label}=${value}.`);
                comparisons += 1;
            });
        }
    };

    // Every C++ parallelism mode reproduces the exact same math (only dispatch differs -- see
    // src/codeExport.mjs), so each is checked against the real engine the same way the plain
    // serial export always was.
    let variantIndex = 0;
    const verifyCppVariant = async (parallelism, { compilerArgs = [], runViaMpi = null } = {}) => {
        const cppPath = join(directory, `exported${variantIndex}.cpp`);
        const cppBinaryPath = join(directory, `exported${variantIndex}${process.platform === 'win32' ? '.exe' : ''}`);
        const cppCsvPath = join(directory, `cpp${variantIndex}.csv`);
        variantIndex += 1;
        await writeFile(cppPath, generateStandaloneProgram(document, 'cpp', { parallelism }));
        const compiler = runViaMpi ? (process.env.MPICXX || 'mpic++') : cxx;
        const compile = await execute(compiler, [...compilerArgs, '-std=c++20', '-O2', cppPath, '-o', cppBinaryPath]);
        assert.equal(compile.code, 0, `The exported C++ (${parallelism}) program must compile.`);
        const runArgs = ['--target-time', String(targetTime), '--output', cppCsvPath];
        const runResult = runViaMpi
            ? await execute(process.env.MPIRUN || 'mpirun', ['--oversubscribe', '-n', String(runViaMpi), cppBinaryPath, ...runArgs])
            : await execute(cppBinaryPath, runArgs);
        assert.equal(runResult.code, 0, `The exported C++ (${parallelism}) program must run.`);
        compareRowsAgainstEngine(parseCsv(await readFile(cppCsvPath, 'utf8')), `C++ (${parallelism})`);
    };

    // libomp is keg-only on macOS (not symlinked into the Homebrew prefix), so -I/-L must name its
    // keg path explicitly -- matches the exact flags documented in the generated header comment
    // (src/codeExport.mjs's cppRunInstructionLines). KONJUGATE_LIBOMP_PREFIX names another libomp (the Intel Mac release check uses
    // conda-forge's, since Homebrew no longer has it prebuilt there); its library is found through @rpath, hence the rpath.
    // KONJUGATE_SKIP_OPENMP, when set, is why OpenMP is not checked here (the coverage job compiles with Konjugate's own Zig, which has no
    // OpenMP): each openmp case then says it is skipped and why. A release run never sets it, so a missing libomp still fails there.
    const skipOpenmp = process.env.KONJUGATE_SKIP_OPENMP;
    const openmp = async (label, check) => (skipOpenmp ? console.log(`  (skipping ${label}: ${skipOpenmp})`) : check());
    let openmpCompilerArgs = ['-fopenmp'];
    if (process.platform === 'darwin') {
        const libompPrefix = process.env.KONJUGATE_LIBOMP_PREFIX || (await execute('brew', ['--prefix', 'libomp'])).stdout.trim();
        openmpCompilerArgs = ['-Xpreprocessor', '-fopenmp', '-I', `${libompPrefix}/include`, '-L', `${libompPrefix}/lib`, '-lomp', `-Wl,-rpath,${libompPrefix}/lib`];
    }

    await verifyCppVariant('serial');
    await openmp('C++ openmp', () => verifyCppVariant('openmp', { compilerArgs: openmpCompilerArgs }));
    await verifyCppVariant('stdThread', { compilerArgs: process.platform === 'win32' ? [] : ['-pthread'] });

    if (await commandExists(process.env.MPICXX || 'mpic++') && await commandExists(process.env.MPIRUN || 'mpirun')) {
        // 5 ranks against a model with fewer nodes deliberately exercises the "this rank owns zero
        // nodes" edge case in the contiguous block partition (src/codeExport.mjs's mpiSetupLines).
        await verifyCppVariant('mpi', { runViaMpi: 5 });
    } else {
        console.log('  (skipping mpi variant: mpic++/mpirun not found on PATH)');
    }

    const pythonPath = join(directory, 'exported.py');
    const pythonCsvPath = join(directory, 'python.csv');
    await writeFile(pythonPath, generateStandaloneProgram(document, 'python'));
    assert.equal((await execute(python, [pythonPath, '--target-time', String(targetTime), '--output', pythonCsvPath])).code, 0, 'The exported Python program must run.');
    compareRowsAgainstEngine(parseCsv(await readFile(pythonCsvPath, 'utf8')), 'Python');

    if (await commandExists(process.env.MPIRUN || 'mpirun') && (await execute(python, ['-c', 'import mpi4py'])).code === 0) {
        const pythonMpiPath = join(directory, 'exportedMpi.py');
        const pythonMpiCsvPath = join(directory, 'pythonMpi.csv');
        await writeFile(pythonMpiPath, generateStandaloneProgram(document, 'python', { parallelism: 'mpi' }));
        // Same 5-ranks-against-4-nodes edge case as the C++ mpi variant.
        const runResult = await execute(process.env.MPIRUN || 'mpirun', ['--oversubscribe', '-n', '5', python, pythonMpiPath, '--target-time', String(targetTime), '--output', pythonMpiCsvPath]);
        assert.equal(runResult.code, 0, 'The exported Python (mpi) program must run.');
        compareRowsAgainstEngine(parseCsv(await readFile(pythonMpiCsvPath, 'utf8')), 'Python (mpi)');
    } else {
        console.log('  (skipping python mpi variant: mpirun/mpi4py not available)');
    }

    // --- 3. provider-based algebraic states, one language per document ---
    const runEngine = async (doc, label) => {
        const path = join(directory, `${label}.kjt`);
        const resultPath = join(directory, `${label}.bin`);
        const reportPath = join(directory, `${label}Validation.bin`);
        await writeFile(path, await encodeProjectFile(JSON.stringify(doc)));
        if ((await execute(executable, ['validate', path, '--report', reportPath])).code !== 0) {
            throw new Error(`The ${label} model must validate: ${JSON.stringify(decodeValidationReport(await readFile(reportPath)))}`);
        }
        // Providers need the SDKs from this checkout.
        const providerConfigurationPath = join(directory, `${label}Configuration.json`);
        await writeFile(providerConfigurationPath, JSON.stringify({
            name: label, targetTime, globalTimeStep, outputInterval,
            providers: {
                cpp: { sdkPath: join(import.meta.dirname, '..', '..', 'engine') },
                python: { sdkPath: join(import.meta.dirname, '..', '..', 'engine', 'sdk', 'python') }
            }
        }));
        assert.equal((await execute(executable, ['run', path, '--configuration', providerConfigurationPath, '--output', resultPath])).code, 0, `The engine must run the ${label} model.`);
        return decodeResultFile(await readFile(resultPath));
    };
    for (const kind of ['cpp', 'python']) {
        const providerDocument = providerAlgebraicDocument(kind);
        const reference = await runEngine(providerDocument, `${kind}ProviderAlgebraic`);
        providerDocument.exportDefaultTargetTime = targetTime;
        providerDocument.runConfigurations = [{ id: 900, globalTimeStep, outputInterval }];
        providerDocument.activeRunConfigurationId = 900;
        const stateOrder = providerDocument.nodes.flatMap((node) => node.states.map((state) => state.id));
        const label = `${kind === 'cpp' ? 'C++' : 'Python'} (provider algebraic)`;
        const csvPath = join(directory, `${kind}ProviderAlgebraic.csv`);
        if (kind === 'cpp') {
            const sourcePath = join(directory, 'providerAlgebraic.cpp');
            const binaryPath = join(directory, `providerAlgebraic${process.platform === 'win32' ? '.exe' : ''}`);
            await writeFile(sourcePath, generateStandaloneProgram(providerDocument, 'cpp'));
            assert.equal((await execute(cxx, ['-std=c++20', '-O2', sourcePath, '-o', binaryPath])).code, 0, `The ${label} program must compile.`);
            assert.equal((await execute(binaryPath, ['--target-time', String(targetTime), '--output', csvPath])).code, 0, `The ${label} program must run.`);
        } else {
            const sourcePath = join(directory, 'providerAlgebraic.py');
            await writeFile(sourcePath, generateStandaloneProgram(providerDocument, 'python'));
            assert.equal((await execute(python, [sourcePath, '--target-time', String(targetTime), '--output', csvPath])).code, 0, `The ${label} program must run.`);
        }
        compareRowsAgainstEngine(parseCsv(await readFile(csvPath, 'utf8')), label, reference, stateOrder);
    }

    // --- 4. Runge–Kutta 4, the whole model at once (docs/proposals/integrators.md), two steps per global step ---
    const rungeKutta4 = { method: 'rungeKutta4', stepsPerGlobalStep: 2 };
    const exportAndCompare = async (doc, reference, stateOrder, label, kind, parallelism = 'serial', options = {}) => {
        const base = join(directory, `rk4${variantIndex}`);
        variantIndex += 1;
        const csvPath = `${base}.csv`;
        const runArgs = ['--target-time', String(targetTime), '--output', csvPath];
        if (kind === 'cpp') {
            const binaryPath = `${base}${process.platform === 'win32' ? '.exe' : ''}`;
            await writeFile(`${base}.cpp`, generateStandaloneProgram(doc, 'cpp', { parallelism }));
            const compile = await execute(options.runViaMpi ? (process.env.MPICXX || 'mpic++') : cxx, [...(options.compilerArgs ?? []), '-std=c++20', '-O2', `${base}.cpp`, '-o', binaryPath]);
            assert.equal(compile.code, 0, `The ${label} program must compile.`);
            const run = options.runViaMpi
                ? await execute(process.env.MPIRUN || 'mpirun', ['--oversubscribe', '-n', String(options.runViaMpi), binaryPath, ...runArgs])
                : await execute(binaryPath, runArgs);
            assert.equal(run.code, 0, `The ${label} program must run.`);
        } else {
            await writeFile(`${base}.py`, generateStandaloneProgram(doc, 'python', { parallelism }));
            const run = options.runViaMpi
                ? await execute(process.env.MPIRUN || 'mpirun', ['--oversubscribe', '-n', String(options.runViaMpi), python, `${base}.py`, ...runArgs])
                : await execute(python, [`${base}.py`, ...runArgs]);
            assert.equal(run.code, 0, `The ${label} program must run.`);
        }
        compareRowsAgainstEngine(parseCsv(await readFile(csvPath, 'utf8')), label, reference, stateOrder, options.tolerances);
    };
    const rungeKutta4Document = { ...structuredClone(document), runConfigurations: [{ id: 900, globalTimeStep, outputInterval, ...rungeKutta4 }] };
    await writeFile(configurationPath, JSON.stringify({ name: 'fidelity', targetTime, globalTimeStep, outputInterval, ...rungeKutta4 }));
    assert.equal((await execute(executable, ['run', inputPath, '--configuration', configurationPath, '--output', enginePath])).code, 0, 'The engine must run the fixture with Runge–Kutta 4.');
    const rungeKutta4Result = decodeResultFile(await readFile(enginePath));
    assert.equal(rungeKutta4Result.integration?.method, 'rungeKutta4');
    const mpiAvailable = await commandExists(process.env.MPICXX || 'mpic++') && await commandExists(process.env.MPIRUN || 'mpirun');
    await exportAndCompare(rungeKutta4Document, rungeKutta4Result, orderedStateIds, 'C++ (Runge–Kutta 4, serial)', 'cpp');
    await openmp('C++ (Runge–Kutta 4, openmp)', () => exportAndCompare(rungeKutta4Document, rungeKutta4Result, orderedStateIds, 'C++ (Runge–Kutta 4, openmp)', 'cpp', 'openmp', { compilerArgs: openmpCompilerArgs }));
    await exportAndCompare(rungeKutta4Document, rungeKutta4Result, orderedStateIds, 'C++ (Runge–Kutta 4, stdThread)', 'cpp', 'stdThread', { compilerArgs: process.platform === 'win32' ? [] : ['-pthread'] });
    if (mpiAvailable) await exportAndCompare(rungeKutta4Document, rungeKutta4Result, orderedStateIds, 'C++ (Runge–Kutta 4, mpi)', 'cpp', 'mpi', { runViaMpi: 5 });
    else console.log('  (skipping Runge–Kutta 4 mpi variant: mpic++/mpirun not found on PATH)');
    await exportAndCompare(rungeKutta4Document, rungeKutta4Result, orderedStateIds, 'Python (Runge–Kutta 4)', 'python');
    if (await commandExists(process.env.MPIRUN || 'mpirun') && (await execute(python, ['-c', 'import mpi4py'])).code === 0) {
        await exportAndCompare(rungeKutta4Document, rungeKutta4Result, orderedStateIds, 'Python (Runge–Kutta 4, mpi)', 'python', 'mpi', { runViaMpi: 5 });
    } else {
        console.log('  (skipping Runge–Kutta 4 python mpi variant: mpirun/mpi4py not available)');
    }
    // A program adding a rate, held through the step as the engine holds it, in each language.
    const feedSource = (kind) => (kind === 'cpp' ? `#include <konjugate/relationshipProvider.hpp>
#include <memory>

class Feed final : public konjugate::sdk::v1::RelationshipProvider {
public:
    konjugate::sdk::v1::RelationshipDescription describe() const override {
        return {"fidelity.feed", "Feed", {{"y", "Y", ""}}, {"rate", "Rate", ""}};
    }
    void evaluate(const konjugate::sdk::v1::EvaluationContext& context, konjugate::sdk::v1::OutputCollector& output) override {
        output.addGradient(2.0 * context.inputs.at("y") + context.simulationTime);
    }
};

std::unique_ptr<konjugate::sdk::v1::RelationshipProvider> createRelationshipProvider() {
    return std::make_unique<Feed>();
}
` : `from konjugate import RelationshipDescription, RelationshipProvider, ScalarPort


class Feed(RelationshipProvider):
    def describe(self):
        return RelationshipDescription("fidelity.feed", "Feed", [ScalarPort("y", "Y", "")], ScalarPort("rate", "Rate", ""))

    def evaluate(self, context, inputs, outputs):
        outputs.add_gradient(2.0 * inputs["y"] + context.simulation_time)
`);
    const feedDocument = (kind) => ({
        format: 'konjugate', version: 1, metadata: { projectName: 'Runge–Kutta 4 programs' },
        nodes: [
            { id: 1, name: 'Source', states: [{ id: 11, name: 'Y', symbol: 'y', initialValue: 1, unit: '' }], sourceTerms: [{
                id: 101, state: 'y', expression: '-0.5 y', expressionModel: { latex: '', bindings: [{ kind: 'state', nodeId: 1, stateId: 11, symbol: 'y' }], output: { stateId: 11 }, mathJson: ['Multiply', '-0.5', 'y'] }
            }] },
            { id: 2, name: 'Sink', states: [{ id: 21, name: 'Z', symbol: 'z', initialValue: 0, unit: '' }], sourceTerms: [] }
        ],
        edges: [{
            id: 31, name: 'Feed', source: { nodeId: 1, stateId: 11 }, target: { nodeId: 2, stateId: 21 }, directionality: 'directed', parameters: [], equation: '',
            implementation: { kind, providerApiVersion: 1, source: feedSource(kind), bindings: [{ key: 'y', kind: 'state', nodeId: 1, stateId: 11 }], output: { role: 'target', key: 'rate', stateId: 21 } }
        }],
        exportDefaultTargetTime: targetTime,
        runConfigurations: [{ id: 900, globalTimeStep, outputInterval, ...rungeKutta4 }],
        activeRunConfigurationId: 900
    });
    for (const kind of ['cpp', 'python']) {
        {
            const feed = feedDocument(kind);
            const path = join(directory, `feed${kind}.kjt`);
            const resultPath = join(directory, `feed${kind}.bin`);
            await writeFile(path, await encodeProjectFile(JSON.stringify(feed)));
            const feedConfigurationPath = join(directory, `feed${kind}.json`);
            await writeFile(feedConfigurationPath, JSON.stringify({
                name: 'feed', targetTime, globalTimeStep, outputInterval, ...rungeKutta4,
                providers: { cpp: { sdkPath: join(import.meta.dirname, '..', '..', 'engine') }, python: { sdkPath: join(import.meta.dirname, '..', '..', 'engine', 'sdk', 'python') } }
            }));
            assert.equal((await execute(executable, ['run', path, '--configuration', feedConfigurationPath, '--output', resultPath])).code, 0, 'The engine must run the program feed.');
            const reference = decodeResultFile(await readFile(resultPath));
            assert.equal(reference.integration.heldTerms.length, 1);
            await exportAndCompare(feed, reference, [11, 21], `${kind === 'cpp' ? 'C++' : 'Python'} (Runge–Kutta 4, held program)`, kind);
        }
    }
    // --- 5. Adaptive, Dormand–Prince 5(4) (docs/proposals/integrators.md): the error control, its tolerances, and its steps landing on
    // where a stored schedule jumps inside a global step, as the engine lands them; and at fixed steps, its error control off ---
    const runAndCompareAll = async (doc, configuration, label, stateOrder, kinds = ['cpp', 'python'], tolerances = undefined) => {
        const path = join(directory, `${label.replace(/\W+/g, '')}.kjt`);
        const resultPath = join(directory, `${label.replace(/\W+/g, '')}.bin`);
        const runConfigurationPath = join(directory, `${label.replace(/\W+/g, '')}.json`);
        await writeFile(path, await encodeProjectFile(JSON.stringify(doc)));
        await writeFile(runConfigurationPath, JSON.stringify({
            name: 'fidelity', targetTime, globalTimeStep, outputInterval, ...configuration,
            providers: { cpp: { sdkPath: join(import.meta.dirname, '..', '..', 'engine') }, python: { sdkPath: join(import.meta.dirname, '..', '..', 'engine', 'sdk', 'python') } }
        }));
        assert.equal((await execute(executable, ['run', path, '--configuration', runConfigurationPath, '--output', resultPath])).code, 0, `The engine must run ${label}.`);
        const reference = decodeResultFile(await readFile(resultPath));
        assert.equal(reference.integration?.method, configuration.method);
        const exported = { ...structuredClone(doc), exportDefaultTargetTime: targetTime, runConfigurations: [{ id: 900, globalTimeStep, outputInterval, ...configuration }], activeRunConfigurationId: 900 };
        if (kinds.includes('cpp')) {
            await exportAndCompare(exported, reference, stateOrder, `C++ (${label}, serial)`, 'cpp', 'serial', { tolerances });
            await exportAndCompare(exported, reference, stateOrder, `C++ (${label}, stdThread)`, 'cpp', 'stdThread', { compilerArgs: process.platform === 'win32' ? [] : ['-pthread'], tolerances });
            if (mpiAvailable) await exportAndCompare(exported, reference, stateOrder, `C++ (${label}, mpi)`, 'cpp', 'mpi', { runViaMpi: 5, tolerances });
            else console.log(`  (skipping ${label} mpi variant: mpic++/mpirun not found on PATH)`);
        }
        if (kinds.includes('python')) await exportAndCompare(exported, reference, stateOrder, `Python (${label})`, 'python', 'serial', { tolerances });
        return reference;
    };
    const adaptive = { method: 'dormandPrince54', tolerance: { relative: 1e-8, absolute: 1e-10 } };
    const fixtureAdaptive = await runAndCompareAll(structuredClone(document), adaptive, 'Adaptive', orderedStateIds);
    assert.ok(fixtureAdaptive.integration.steps >= targetTime / globalTimeStep, 'Adaptive must take at least one step a global step.');
    await runAndCompareAll(structuredClone(document), { method: 'dormandPrince54', stepsPerGlobalStep: 3 }, 'Dormand–Prince at fixed steps', orderedStateIds);
    const fixtureTsit5 = await runAndCompareAll(structuredClone(document), { method: 'tsit5', tolerance: { relative: 1e-8, absolute: 1e-10 } }, 'Tsit5', orderedStateIds);
    assert.equal(fixtureTsit5.integration.method, 'tsit5');
    await runAndCompareAll(structuredClone(document), { method: 'tsit5', stepsPerGlobalStep: 3 }, 'Tsit5 at fixed steps', orderedStateIds);
    // y' = -k y with k a shared parameter held at 0.5 until 0.73 s, then 3 until 1.31 s, then 1: both jumps inside a global step.
    const scheduled = {
        format: 'konjugate', version: 1, metadata: { projectName: 'Adaptive with a schedule' },
        sharedParameters: [{ id: 90, name: 'Rate', symbol: 'rate', value: 1, unit: '', mode: 'constant', schedule: { interpolation: 'hold', samples: [[0, 0.5], [0.73, 3], [1.31, 1]] } }],
        nodes: [
            { id: 1, name: 'Source', states: [{ id: 11, name: 'Y', symbol: 'y', initialValue: 1, unit: '' }], sourceTerms: [{
                id: 101, state: 'y', expression: '-k y', parameters: [{ id: 501, name: 'Rate', symbol: 'k', value: 1, unit: '', mode: 'constant', sharedParameterId: 90 }],
                expressionModel: { latex: '', bindings: [{ kind: 'parameter', parameterId: 501, symbol: 'k' }, { kind: 'state', nodeId: 1, stateId: 11, symbol: 'y' }], output: { stateId: 11 }, mathJson: ['Negate', ['Multiply', 'k', 'y']] }
            }] },
            { id: 2, name: 'Sink', states: [{ id: 21, name: 'Z', symbol: 'z', initialValue: 0, unit: '', numerics: { absoluteTolerance: 1e-12 } }], sourceTerms: [] }
        ],
        edges: [{
            id: 31, name: 'Feed', source: { nodeId: 1, stateId: 11 }, target: { nodeId: 2, stateId: 21 }, directionality: 'directed', parameters: [],
            equation: 'y', equationModel: { latex: 'y', bindings: [{ kind: 'state', nodeId: 1, stateId: 11, symbol: 'y' }], output: { role: 'target', stateId: 21 }, mathJson: 'y' }
        }]
    };
    await runAndCompareAll(scheduled, adaptive, 'Adaptive, scheduled', [11, 21]);
    // A held program under Adaptive: evaluated at the global step's start, in each language.
    for (const kind of ['cpp', 'python']) {
        const feed = feedDocument(kind);
        const reference = await runAndCompareAll(feed, adaptive, `Adaptive, held ${kind} program`, [11, 21], [kind]);
        assert.equal(reference.integration.heldTerms.length, 1);
    }

    // --- 6. Stiff, Rodas4: its Jacobian from the graph, coloured finite differences and Konjugate's own LU, written as the engine has them;
    // its steps landing on a schedule's jumps; at fixed steps, its error control off; and a held program in each language ---
    const stiff = { method: 'rodas4', tolerance: { relative: 1e-8, absolute: 1e-10 } };
    // The fixture's driver switches its rate where its state crosses 1.4, a corner no method lands on. Stiff's Jacobian is a finite
    // difference, which turns the last-bit difference between an exported expression and the engine's into about 1e-8 of an entry, and
    // across that corner the error control can then accept a step one program rejects: the two take equally valid steps, within the
    // tolerance's reach of each other (seen: 1.6e-6 relative), not to the last bits. Everywhere else they agree to 1e-10 or better.
    const fixtureStiff = await runAndCompareAll(structuredClone(document), stiff, 'Stiff', orderedStateIds, ['cpp', 'python'], { absolute: 1e-5, relative: 1e-5 });
    assert.ok(fixtureStiff.integration.jacobians >= targetTime / globalTimeStep, 'Stiff works out a Jacobian at least once a global step.');
    await runAndCompareAll(structuredClone(document), { method: 'rodas4', stepsPerGlobalStep: 3 }, 'Rodas4 at fixed steps', orderedStateIds);
    await runAndCompareAll(scheduled, stiff, 'Stiff, scheduled', [11, 21]);
    for (const kind of ['cpp', 'python']) {
        const reference = await runAndCompareAll(feedDocument(kind), stiff, `Stiff, held ${kind} program`, [11, 21], [kind]);
        assert.equal(reference.integration.heldTerms.length, 1);
    }
    // Rodas5P, the fifth-order Rosenbrock method, the same ways: adaptive (the fixture's corner as for Rodas4), at fixed steps, landing
    // on a schedule's jumps, and with a held program.
    const fifth = { method: 'rodas5p', tolerance: { relative: 1e-8, absolute: 1e-10 } };
    const fixtureFifth = await runAndCompareAll(structuredClone(document), fifth, 'Rodas5P', orderedStateIds, ['cpp', 'python'], { absolute: 1e-5, relative: 1e-5 });
    assert.equal(fixtureFifth.integration.method, 'rodas5p');
    await runAndCompareAll(structuredClone(document), { method: 'rodas5p', stepsPerGlobalStep: 3 }, 'Rodas5P at fixed steps', orderedStateIds);
    await runAndCompareAll(scheduled, fifth, 'Rodas5P, scheduled', [11, 21]);
    for (const kind of ['cpp', 'python']) await runAndCompareAll(feedDocument(kind), fifth, `Rodas5P, held ${kind} program`, [11, 21], [kind]);

    // --- 7. Event location (docs/proposals/integrators.md): a diode-like term whose condition reads a state, and a switch on time alone,
    // under Runge–Kutta 4, Adaptive and Stiff, each switch located and stepped to in the engine and in every exported program ---
    const state = (nodeId, stateId, symbol) => ({ kind: 'state', nodeId, stateId, symbol });
    const switchedDocument = {
        format: 'konjugate', version: 1, metadata: { projectName: 'Switched' },
        nodes: [
            { id: 1, name: 'Diode', states: [{ id: 11, name: 'Y', symbol: 'y', initialValue: 0, unit: '' }], sourceTerms: [{
                id: 101, state: 'y', expression: 'cases', expressionModel: { latex: '', bindings: [state(1, 11, 'y'), { kind: 'time', symbol: 't' }], output: { stateId: 11 },
                    mathJson: ['Which', ['Greater', ['Add', ['Sin', ['Multiply', '6.283185307179586', 't']], ['Negate', 'y']], '0'],
                        ['Multiply', '5', ['Add', ['Sin', ['Multiply', '6.283185307179586', 't']], ['Negate', 'y']]], 'True', ['Multiply', '-0.5', 'y']] }
            }] },
            { id: 2, name: 'Switch', states: [{ id: 21, name: 'Z', symbol: 'z', initialValue: 0, unit: '' }], sourceTerms: [{
                id: 201, state: 'z', expression: 'cases', expressionModel: { latex: '', bindings: [state(2, 21, 'z'), { kind: 'time', symbol: 't' }], output: { stateId: 21 },
                    mathJson: ['Which', ['Less', ['Sin', ['Multiply', '7', 't']], '0.3'], ['Add', '1', ['Multiply', '-0.2', 'z']], 'True', '-2'] }
            }] }
        ],
        edges: []
    };
    for (const [label, configuration] of [['Runge–Kutta 4, events', { method: 'rungeKutta4', stepsPerGlobalStep: 2 }], ['Adaptive, events', { method: 'dormandPrince54', tolerance: { relative: 1e-9 } }],
        ['Tsit5, events', { method: 'tsit5', tolerance: { relative: 1e-9 } }],
        ['Stiff, events', { method: 'rodas4', tolerance: { relative: 1e-8, absolute: 1e-10 } }], ['Rodas5P, events', { method: 'rodas5p', tolerance: { relative: 1e-8, absolute: 1e-10 } }],
        ['BDF, events', { method: 'bdf', tolerance: { relative: 1e-8, absolute: 1e-10 } }]]) {
        const reference = await runAndCompareAll(structuredClone(switchedDocument), configuration, label, [11, 21]);
        assert.ok(reference.integration.events >= 4, `The switches must be located: ${JSON.stringify(reference.integration.events)}.`);
    }
    // --- 8. BDF: its table of differences carried from one global step to the next, its Jacobian and factorisation kept from step to
    // step, written as the engine has them; the fixture's corner and the scheduled model's jumps as for Stiff; a held program ---
    const bdf = { method: 'bdf', tolerance: { relative: 1e-8, absolute: 1e-10 } };
    await runAndCompareAll(structuredClone(document), bdf, 'BDF', orderedStateIds, ['cpp', 'python'], { absolute: 1e-5, relative: 1e-5 });
    await runAndCompareAll(scheduled, bdf, 'BDF, scheduled', [11, 21]);
    for (const kind of ['cpp', 'python']) await runAndCompareAll(feedDocument(kind), bdf, `BDF, held ${kind} program`, [11, 21], [kind]);

    // --- 9. The exact Jacobian (docs/proposals/integrators.md, Jacobians for Rodas4 and BDF): a model using every operation an equation
    // can, its derivatives written by code export as the engine differentiates them (src/expressionDerivative.mjs), under Rodas4 and BDF;
    // and finite differences, chosen by name, as before (a difference Jacobian magnifies the last bit, so within the tolerance's reach) ---
    for (const [label, configuration, tolerances] of [
        ['Stiff, every operation', { method: 'rodas4', tolerance: { relative: 1e-8, absolute: 1e-10 } }],
        ['Rodas5P, every operation', { method: 'rodas5p', tolerance: { relative: 1e-8, absolute: 1e-10 } }],
        ['BDF, every operation', { method: 'bdf', tolerance: { relative: 1e-8, absolute: 1e-10 } }],
        ['Stiff, every operation, finite differences', { method: 'rodas4', tolerance: { relative: 1e-8, absolute: 1e-10 }, jacobian: 'finiteDifference' }, { absolute: 1e-5, relative: 1e-5 }]]) {
        const reference = await runAndCompareAll(everyOperationDocument(), configuration, label, [11, 12, 13], ['cpp', 'python'], tolerances);
        assert.equal(reference.integration.exactColumns, configuration.jacobian ? 0 : 3, `${label}: the engine's Jacobian as the run asks.`);
    }

    // --- 10. = and ≠ within a tolerance (docs/proposals/equalityTolerance.md): by default 10^-12 scaled with the values, so a step's time
    // 3 × 0.1 counts as 0.3; a tolerance of its own, 0 being exact; ≠ the opposite; a chain each pair. Exported code takes the same branches. ---
    {
        const bindings = [{ kind: 'state', nodeId: 1, stateId: 11, symbol: 'x' }, { kind: 'state', nodeId: 1, stateId: 12, symbol: 'y' }, { kind: 'time', symbol: 't' }];
        const term = (id, state, stateId, mathJson) => ({ id, state, expression: 'f', expressionModel: { latex: '', bindings, output: { stateId }, mathJson } });
        const equalityDocument = {
            format: 'konjugate', version: 1, metadata: { units: 'SI' }, requires: ['equalityTolerance'],
            nodes: [{ id: 1, name: 'Equalities', position: [0, 0, 0], appearance: { type: 'primitive', shape: 'box', color: '#2f6970' },
                states: [{ id: 11, name: 'X', symbol: 'x', initialValue: 0, unit: '' }, { id: 12, name: 'Y', symbol: 'y', initialValue: 0, unit: '' }],
                sourceTerms: [
                    term(101, 'x', 11, ['Which', ['Equal', 't', '0.3'], '1', ['EqualWithin', 't', '0.5', '0'], '2', ['Equal', 't', '0.6', ['Multiply', '6', '0.1']], '3', 'True', '0']),
                    term(102, 'y', 12, ['Which', ['NotEqualWithin', 'x', '0.1', '1e-9'], '1', ['NotEqual', 't', '0.7'], '-1', 'True', '0.5'])
                ] }],
            edges: []
        };
        const euler = await runAndCompareAll(equalityDocument, {}, 'Euler, equalities', [11, 12]);
        assert.ok(euler.samples.at(-1).states.find((state) => state.stateId === 11).value > 0, 'Euler, equalities: t = 0.3 must hold at the step at 3 × 0.1.');
        await runAndCompareAll(equalityDocument, { method: 'rungeKutta4', stepsPerGlobalStep: 2 }, 'Runge–Kutta 4, equalities', [11, 12]);
        console.log('  Equalities: = and ≠ within the default and their own tolerances, and a chain, matched the engine under Euler and Runge–Kutta 4 in every C++ mode and Python.');
    }

    // A node that is a program of its own is refused by name under a whole-model method, for now.
    const nodeProgram = providerAlgebraicDocument('python');
    nodeProgram.runConfigurations = [{ id: 900, globalTimeStep, outputInterval, ...rungeKutta4 }];
    nodeProgram.activeRunConfigurationId = 900;
    assert.throws(() => generateStandaloneProgram(nodeProgram, 'python'), /Node "Node provider" is a program of its own, which code export cannot write under Runge–Kutta 4 yet/);

    // --- 5. Verlet, node by node (docs/proposals/integrators.md): velocity- and position-first nodes with substeps, a time-dependent
    // force, a scheduled parameter and a relationship from an explicit node, in every C++ mode and in Python ---
    const verlet = verletDocument();
    const verletReference = await runEngine(verlet, 'verlet');
    verlet.exportDefaultTargetTime = targetTime;
    verlet.runConfigurations = [{ id: 900, globalTimeStep, outputInterval }];
    verlet.activeRunConfigurationId = 900;
    const verletStates = verlet.nodes.flatMap((node) => node.states.map((state) => state.id));
    const verletSerial = variantIndex;
    await exportAndCompare(verlet, verletReference, verletStates, 'C++ (Verlet, serial)', 'cpp');
    await openmp('C++ (Verlet, openmp)', () => exportAndCompare(verlet, verletReference, verletStates, 'C++ (Verlet, openmp)', 'cpp', 'openmp', { compilerArgs: openmpCompilerArgs }));
    await exportAndCompare(verlet, verletReference, verletStates, 'C++ (Verlet, stdThread)', 'cpp', 'stdThread', { compilerArgs: process.platform === 'win32' ? [] : ['-pthread'] });
    if (mpiAvailable) await exportAndCompare(verlet, verletReference, verletStates, 'C++ (Verlet, mpi)', 'cpp', 'mpi', { runViaMpi: 5 });
    else console.log('  (skipping Verlet mpi variant: mpic++/mpirun not found on PATH)');
    await exportAndCompare(verlet, verletReference, verletStates, 'Python (Verlet)', 'python');
    // Not just close: the export takes the engine's steps, so its numbers are the engine's but for the 15 digits C++ prints.
    const verletCsv = parseCsv(await readFile(join(directory, `rk4${verletSerial}.csv`), 'utf8'));
    let largestVerletDifference = 0;
    for (const sample of verletReference.samples) {
        const row = verletCsv.find((candidate) => Math.abs(candidate[0] - sample.time) < 1e-6);
        if (!row) continue;
        for (const { stateId, value } of sample.states) {
            largestVerletDifference = Math.max(largestVerletDifference, Math.abs(row[verletStates.indexOf(stateId) + 1] - value) / Math.max(1, Math.abs(value)));
        }
    }
    assert.ok(largestVerletDifference < 1e-12, `The Verlet export should give the engine's numbers, differed by ${largestVerletDifference}.`);
    console.log(`  Verlet: largest relative difference from the engine ${largestVerletDifference.toExponential(2)}`);
    // A node whose rates do not split is refused in the engine's words.
    const damped = verletDocument();
    damped.nodes[1].sourceTerms[0].expressionModel.bindings = [...verletDocument().nodes[1].sourceTerms[0].expressionModel.bindings, { kind: 'state', nodeId: 2, stateId: 21, symbol: 'v' }];
    damped.nodes[1].sourceTerms[0].expressionModel.mathJson = ['Add', ['Multiply', '-1', 'k', 'x'], ['Negate', 'v']];
    damped.runConfigurations = verlet.runConfigurations;
    damped.activeRunConfigurationId = 900;
    assert.throws(() => generateStandaloneProgram(damped, 'cpp'), /Node "Mass" cannot be integrated with Verlet: the rate of V reads V itself/);

    // --- 10. Resets at events (docs/proposals/resetAtEvent.md): a ball that bounces and comes to rest, a counter of a neuron's spikes and a
    // relay with hysteresis, under Euler, node by node (resets at substep ends) in every C++ mode and in Python, their numbers the engine's
    // but for the digits the CSV keeps; and under every method that locates them, in C++ and Python ---
    const stateBinding = (nodeId, stateId, symbol) => ({ kind: 'state', nodeId, stateId, symbol });
    const parameterBinding = (parameterId, symbol) => ({ kind: 'parameter', parameterId, symbol });
    const parameterOf = (id, symbol, value) => ({ id, name: symbol, symbol, value, unit: '', mode: 'constant' });
    const ownPart = (id, stateId, state, mathJson, bindings, parameters = []) => ({ id, state, expression: 'x', expressionModel: { latex: 'x', bindings, output: { stateId }, mathJson }, parameters });
    const resetOf = (id, stateId, state, when, value, bindings, parameters = []) => ({ id, state, stateId, when: { latex: 'c', mathJson: when }, value: { latex: 'v', mathJson: value }, bindings, parameters });
    const resetDocument = (name, states, sourceTerms, resets, substeps = 1) => ({
        format: 'konjugate', version: 1, requires: ['resets'], metadata: { units: 'SI' },
        nodes: [{ id: 1, name, position: [0, 0, 0], numerics: { substepsPerGlobalStep: substeps }, states, sourceTerms, resets, appearance: { type: 'primitive', shape: 'box', color: '#2f6970' } }],
        edges: []
    });
    const bounced = ['Negate', ['Multiply', 'restitution', 'velocity']];
    const resetModels = {
        ball: resetDocument('Ball', [{ id: 11, name: 'Height', symbol: 'height', initialValue: 1, unit: 'm' }, { id: 12, name: 'Velocity', symbol: 'velocity', initialValue: 0, unit: 'm/s' }], [
            ownPart(101, 11, 'height', 'velocity', [stateBinding(1, 12, 'velocity')]),
            ownPart(102, 12, 'velocity', ['Which', ['Or', ['Greater', 'height', '0'], ['Greater', 'velocity', '0']], ['Negate', 'gravity'], 'True', '0'],
                [stateBinding(1, 11, 'height'), stateBinding(1, 12, 'velocity'), parameterBinding(103, 'gravity')], [parameterOf(103, 'gravity', 9.81)])
        ], [resetOf(104, 12, 'velocity', ['Less', 'height', '0'], ['Which', ['Greater', bounced, 'restSpeed'], bounced, 'True', '0'],
            [stateBinding(1, 11, 'height'), stateBinding(1, 12, 'velocity'), parameterBinding(105, 'restitution'), parameterBinding(106, 'restSpeed')],
            [parameterOf(105, 'restitution', 0.8), parameterOf(106, 'restSpeed', 0.5)])], 4),
        counter: resetDocument('Neuron', [{ id: 11, name: 'Potential', symbol: 'potential', initialValue: 0, unit: '' }, { id: 12, name: 'Spikes', symbol: 'spikes', initialValue: 0, unit: '' }], [
            ownPart(101, 11, 'potential', ['Divide', ['Add', 'current', ['Negate', 'potential']], 'tau'], [stateBinding(1, 11, 'potential'), parameterBinding(102, 'current'), parameterBinding(103, 'tau')],
                [parameterOf(102, 'current', 1.5), parameterOf(103, 'tau', 0.1)])
        ], [
            resetOf(104, 11, 'potential', ['Greater', 'potential', 'threshold'], '0', [stateBinding(1, 11, 'potential'), parameterBinding(105, 'threshold')], [parameterOf(105, 'threshold', 1)]),
            resetOf(106, 12, 'spikes', ['Greater', 'potential', 'threshold'], ['Add', 'spikes', '1'], [stateBinding(1, 11, 'potential'), stateBinding(1, 12, 'spikes'), parameterBinding(107, 'threshold')], [parameterOf(107, 'threshold', 1)])
        ], 4),
        relay: resetDocument('Room', [{ id: 11, name: 'Temperature', symbol: 'temperature', initialValue: 20.5, unit: '°C' }, { id: 12, name: 'On', symbol: 'on', initialValue: 0, unit: '' }], [
            ownPart(101, 11, 'temperature', ['Divide', ['Add', '15', ['Multiply', '10', 'on'], ['Negate', 'temperature']], '1'], [stateBinding(1, 11, 'temperature'), stateBinding(1, 12, 'on')])
        ], [
            resetOf(104, 12, 'on', ['Less', 'temperature', '19.5'], '1', [stateBinding(1, 11, 'temperature')]),
            resetOf(105, 12, 'on', ['Greater', 'temperature', '20.5'], '0', [stateBinding(1, 11, 'temperature')])
        ], 2),
        // Crossings (docs/proposals/resetAtEvent.md, Addendum: crossing operators): x = sin 2πt counted rising and falling through 0.5, either way,
        // rising under a guard read at the instant, and a crossing a reset's jump would make (never counted).
        wave: {
            ...resetDocument('Wave', [{ id: 11, name: 'X', symbol: 'x', initialValue: 0, unit: '' }, { id: 12, name: 'Up', symbol: 'up', initialValue: 0, unit: '' },
                { id: 13, name: 'Down', symbol: 'down', initialValue: 0, unit: '' }, { id: 14, name: 'Either', symbol: 'either', initialValue: 0, unit: '' },
                { id: 15, name: 'Guarded', symbol: 'guarded', initialValue: 0, unit: '' }, { id: 16, name: 'Jumped', symbol: 'jumped', initialValue: 0, unit: '' },
                { id: 17, name: 'Seen', symbol: 'seen', initialValue: 0, unit: '' }], [
                ownPart(101, 11, 'x', ['Multiply', 2 * Math.PI, ['Cos', ['Multiply', 2 * Math.PI, 't']]], [{ kind: 'time', symbol: 't' }])
            ], [
                resetOf(104, 12, 'up', ['RisesThrough', 'x', '0.5'], ['Add', 'up', '1'], [stateBinding(1, 11, 'x'), stateBinding(1, 12, 'up')]),
                resetOf(105, 13, 'down', ['FallsThrough', 'x', '0.5'], ['Add', 'down', '1'], [stateBinding(1, 11, 'x'), stateBinding(1, 13, 'down')]),
                resetOf(106, 14, 'either', ['Crosses', 'x', '0.5'], ['Add', 'either', '1'], [stateBinding(1, 11, 'x'), stateBinding(1, 14, 'either')]),
                resetOf(107, 15, 'guarded', ['And', ['RisesThrough', 'x', '0.5'], ['Greater', 't', '1.2']], ['Add', 'guarded', '1'], [stateBinding(1, 11, 'x'), stateBinding(1, 15, 'guarded'), { kind: 'time', symbol: 't' }]),
                resetOf(108, 16, 'jumped', ['Greater', 't', '0.55'], '2', [{ kind: 'time', symbol: 't' }]),
                resetOf(109, 17, 'seen', ['RisesThrough', 'jumped', '1'], ['Add', 'seen', '1'], [stateBinding(1, 16, 'jumped'), stateBinding(1, 17, 'seen')])
            ], 8),
            requires: ['resets', 'resetCrossings']
        }
    };
    for (const [name, model] of Object.entries(resetModels)) {
        const states = model.nodes.flatMap((node) => node.states.map((state) => state.id));
        const reference = await runEngine(model, `${name}Resets`);
        assert.ok((reference.resetsAtSubsteps?.fired ?? 0) > 0, `The ${name} must reset under Euler.`);
        const exported = { ...structuredClone(model), exportDefaultTargetTime: targetTime, runConfigurations: [{ id: 900, globalTimeStep, outputInterval }], activeRunConfigurationId: 900 };
        const digits = { absolute: 1e-12, relative: 1e-12 };
        await exportAndCompare(exported, reference, states, `C++ (${name}, Euler with resets, serial)`, 'cpp', 'serial', { tolerances: digits });
        await openmp(`C++ (${name}, Euler with resets, openmp)`, () => exportAndCompare(exported, reference, states, `C++ (${name}, Euler with resets, openmp)`, 'cpp', 'openmp', { compilerArgs: openmpCompilerArgs, tolerances: digits }));
        await exportAndCompare(exported, reference, states, `C++ (${name}, Euler with resets, stdThread)`, 'cpp', 'stdThread', { compilerArgs: process.platform === 'win32' ? [] : ['-pthread'], tolerances: digits });
        if (mpiAvailable) await exportAndCompare(exported, reference, states, `C++ (${name}, Euler with resets, mpi)`, 'cpp', 'mpi', { runViaMpi: 2, tolerances: digits });
        await exportAndCompare(exported, reference, states, `Python (${name}, Euler with resets)`, 'python', 'serial', { tolerances: { absolute: 1e-9, relative: 1e-9 } });
        for (const configuration of [{ method: 'rungeKutta4', stepsPerGlobalStep: 2 }, { method: 'dormandPrince54', tolerance: { relative: 1e-9 } }, { method: 'tsit5', tolerance: { relative: 1e-9 } },
            { method: 'rodas4', tolerance: { relative: 1e-8, absolute: 1e-10 } }, { method: 'rodas5p', tolerance: { relative: 1e-8, absolute: 1e-10 } }, { method: 'bdf', tolerance: { relative: 1e-8, absolute: 1e-10 } }]) {
            const located = await runAndCompareAll(structuredClone(model), configuration, `${name} with resets, ${configuration.method}`, states);
            assert.ok(located.integration.resets > 0, `The ${name} must reset under ${configuration.method}.`);
        }
    }
    // Where resets would not be located, export refuses them as the engine does; an FMU writes them under Euler only.
    assert.throws(() => generateStandaloneProgram({ ...structuredClone(resetModels.ball), runConfigurations: [{ id: 900, globalTimeStep, outputInterval, method: 'dormandPrince54', stepsPerGlobalStep: 3 }], activeRunConfigurationId: 900 }, 'cpp'),
        /resets, which need the instants their conditions become true/);
    console.log('  Resets: the ball, the counter, the relay and a wave counted by its crossings matched the engine under Euler in every C++ mode and Python, and under every located method.');

    // --- 11. A relationship's resets (docs/proposals/resetAtEvent.md, stage 3): two carts colliding, B on a spring, the relationship with no
    // equation setting both velocities at one condition; and pulse coupling, A's relationship to B setting A and kicking B, with B's own reset
    // firing in the next round when a kick takes it over. Under Euler, node by node (the relationship's at global steps, with the nodes'), in
    // every C++ mode and in Python; and under every method that locates them ---
    const endsReset = (id, role, stateId, when, value, bindings) => ({ id, role, stateId, when: { latex: 'c', mathJson: when }, value: { latex: 'v', mathJson: value }, bindings });
    const resetsOnlyEdge = (id, name, source, target, parameters, resets) => ({
        id, name, source, target, directionality: 'directed', enabled: true, equation: '',
        equationModel: { latex: '', output: { role: 'target', stateId: target.stateId }, bindings: [], mathJson: null }, parameters, resets, appearance: { color: '#9c83c4', offset: 0 }
    });
    const bodyNode = (id, name, states, sourceTerms, extra = {}) => ({ id, name, position: [0, 0, 0], numerics: { substepsPerGlobalStep: 2 }, states, sourceTerms,
        appearance: { type: 'primitive', shape: 'box', color: '#2f6970' }, ...extra });
    const touching = ['Less', ['Add', 'xB', ['Negate', 'xA']], 'width'];
    const leaving = (own, ownMass, other, otherMass) => ['Divide', ['Add', ['Multiply', ['Add', ownMass, ['Negate', ['Multiply', 'e', otherMass]]], own], ['Multiply', ['Add', '1', 'e'], otherMass, other]], ['Add', 'mA', 'mB']];
    const cartReads = [stateBinding(1, 11, 'xA'), stateBinding(2, 21, 'xB'), stateBinding(1, 12, 'vA'), stateBinding(2, 22, 'vB'),
        parameterBinding(31, 'mA'), parameterBinding(32, 'mB'), parameterBinding(33, 'e'), parameterBinding(34, 'width'), { kind: 'time', symbol: 't' }];
    const leak = ['Divide', ['Add', 'current', ['Negate', 'v']], 'tau'];
    const relationshipResetModels = {
        collision: {
            format: 'konjugate', version: 1, requires: ['resets'], metadata: { units: 'SI' },
            nodes: [
                bodyNode(1, 'Cart A', [{ id: 11, name: 'Position', symbol: 'x', initialValue: 0, unit: 'm' }, { id: 12, name: 'Velocity', symbol: 'v', initialValue: 2, unit: 'm/s' }],
                    [ownPart(101, 11, 'x', 'v', [stateBinding(1, 12, 'v')])]),
                bodyNode(2, 'Cart B', [{ id: 21, name: 'Position', symbol: 'x', initialValue: 1, unit: 'm' }, { id: 22, name: 'Velocity', symbol: 'v', initialValue: 0, unit: 'm/s' }],
                    [ownPart(201, 21, 'x', 'v', [stateBinding(2, 22, 'v')]), ownPart(202, 22, 'v', ['Multiply', '-40', ['Add', 'x', '-1']], [stateBinding(2, 21, 'x')])])
            ],
            edges: [resetsOnlyEdge(30, 'Collision', { nodeId: 1, stateId: 11 }, { nodeId: 2, stateId: 21 },
                [parameterOf(31, 'mA', 1), parameterOf(32, 'mB', 1.5), parameterOf(33, 'e', 0.9), parameterOf(34, 'width', 0.2)],
                [endsReset(35, 'source', 12, touching, leaving('vA', 'mA', 'vB', 'mB'), cartReads), endsReset(36, 'target', 22, touching, leaving('vB', 'mB', 'vA', 'mA'), cartReads)])]
        },
        pulses: {
            format: 'konjugate', version: 1, requires: ['resets'], metadata: { units: 'SI' },
            nodes: [
                bodyNode(1, 'A', [{ id: 11, name: 'Potential', symbol: 'v', initialValue: 0, unit: '' }],
                    [ownPart(101, 11, 'v', leak, [stateBinding(1, 11, 'v'), parameterBinding(102, 'current'), parameterBinding(103, 'tau')], [parameterOf(102, 'current', 1.5), parameterOf(103, 'tau', 0.1)])]),
                bodyNode(2, 'B', [{ id: 21, name: 'Potential', symbol: 'v', initialValue: 0.5, unit: '' }],
                    [ownPart(201, 21, 'v', leak, [stateBinding(2, 21, 'v'), parameterBinding(202, 'current'), parameterBinding(203, 'tau')], [parameterOf(202, 'current', 0.9), parameterOf(203, 'tau', 0.1)])],
                    { resets: [resetOf(204, 21, 'v', ['Greater', 'v', 'theta'], '0', [stateBinding(2, 21, 'v'), parameterBinding(205, 'theta')], [parameterOf(205, 'theta', 1)])] })
            ],
            edges: [resetsOnlyEdge(30, 'Pulse', { nodeId: 1, stateId: 11 }, { nodeId: 2, stateId: 21 }, [parameterOf(31, 'theta', 1), parameterOf(32, 'epsilon', 0.2)], [
                endsReset(33, 'source', 11, ['Greater', 'vA', 'theta'], '0', [stateBinding(1, 11, 'vA'), parameterBinding(31, 'theta')]),
                endsReset(34, 'target', 21, ['Greater', 'vA', 'theta'], ['Add', 'vB', 'epsilon'], [stateBinding(1, 11, 'vA'), stateBinding(2, 21, 'vB'), parameterBinding(31, 'theta'), parameterBinding(32, 'epsilon')])
            ])]
        }
    };
    // Additive kicks (docs/proposals/resetAtEvent.md, Additive kicks): three clocks kick one hub at the same instant, their kicks added up,
    // taking it over its threshold, where its own reset fires in the next round.
    relationshipResetModels.kicks = {
        format: 'konjugate', version: 1, requires: ['resets'], metadata: { units: 'SI' },
        nodes: [
            ...[1, 2, 3].map((index) => bodyNode(index, `Clock ${index}`, [{ id: 10 * index + 1, name: 'Phase', symbol: 'c', initialValue: 0, unit: '' }],
                [ownPart(100 * index, 10 * index + 1, 'c', '1', [])])),
            bodyNode(9, 'Hub', [{ id: 91, name: 'Level', symbol: 'x', initialValue: 0.1, unit: '' }], [ownPart(901, 91, 'x', ['Multiply', '-0.5', 'x'], [stateBinding(9, 91, 'x')])],
                { resets: [resetOf(902, 91, 'x', ['Greater', 'x', '1'], '0', [stateBinding(9, 91, 'x')])] })
        ],
        edges: [1, 2, 3].map((index) => resetsOnlyEdge(50 + index, `Kick ${index}`, { nodeId: index, stateId: 10 * index + 1 }, { nodeId: 9, stateId: 91 },
            [parameterOf(60 + index, 'delta', 0.4)],
            [endsReset(70 + index, 'target', 91, ['Greater', 'c', '0.5'], ['Add', 'x', 'delta'], [stateBinding(index, 10 * index + 1, 'c'), stateBinding(9, 91, 'x'), parameterBinding(60 + index, 'delta')])]))
    };
    // Crossings in a relationship's resets (Addendum: crossing operators): three fireflies, x' = 2 - x, each going to 0 at x >= 1 by its own
    // reset, pulsing the others (x+ = x + 0.15) when it rises through 1, so an absorbed one sends no pulse at that instant.
    relationshipResetModels.fireflies = {
        format: 'konjugate', version: 1, requires: ['resets', 'resetCrossings'], metadata: { units: 'SI' },
        nodes: [[1, 0.95], [2, 0.3], [3, 0.9]].map(([index, start]) => bodyNode(index, `Firefly ${index}`, [{ id: 10 * index + 1, name: 'Excitation', symbol: 'x', initialValue: start, unit: '' }],
            [ownPart(100 * index, 10 * index + 1, 'x', ['Add', '2', ['Negate', 'x']], [stateBinding(index, 10 * index + 1, 'x')])],
            { resets: [resetOf(100 * index + 1, 10 * index + 1, 'x', ['GreaterEqual', 'x', '1'], '0', [stateBinding(index, 10 * index + 1, 'x')])] })),
        edges: [[1, 2], [1, 3], [2, 3]].map(([a, b], position) => resetsOnlyEdge(40 + 10 * position, `Pulses ${a}-${b}`, { nodeId: a, stateId: 10 * a + 1 }, { nodeId: b, stateId: 10 * b + 1 },
            [parameterOf(41 + 10 * position, 'epsilon', 0.15)], [
                endsReset(42 + 10 * position, 'target', 10 * b + 1, ['RisesThrough', 'xA', '1'], ['Add', 'xB', 'epsilon'], [stateBinding(a, 10 * a + 1, 'xA'), stateBinding(b, 10 * b + 1, 'xB'), parameterBinding(41 + 10 * position, 'epsilon')]),
                endsReset(43 + 10 * position, 'source', 10 * a + 1, ['RisesThrough', 'xB', '1'], ['Add', 'xA', 'epsilon'], [stateBinding(a, 10 * a + 1, 'xA'), stateBinding(b, 10 * b + 1, 'xB'), parameterBinding(41 + 10 * position, 'epsilon')])
            ]))
    };
    for (const [name, model] of Object.entries(relationshipResetModels)) {
        const states = model.nodes.flatMap((node) => node.states.map((state) => state.id));
        const reference = await runEngine(model, `${name}RelationshipResets`);
        assert.ok((reference.resetsAtSubsteps?.fired ?? 0) > 0, `The ${name} must reset under Euler.`);
        assert.ok(reference.resetsAtSubsteps.resets.some((reset) => reset.relationshipId !== undefined), `The ${name}'s relationship resets under Euler.`);
        const exported = { ...structuredClone(model), exportDefaultTargetTime: targetTime, runConfigurations: [{ id: 900, globalTimeStep, outputInterval }], activeRunConfigurationId: 900 };
        const digits = { absolute: 1e-12, relative: 1e-12 };
        await exportAndCompare(exported, reference, states, `C++ (${name}, Euler with a relationship's resets, serial)`, 'cpp', 'serial', { tolerances: digits });
        await openmp(`C++ (${name}, Euler with a relationship's resets, openmp)`, () => exportAndCompare(exported, reference, states, `C++ (${name}, Euler with a relationship's resets, openmp)`, 'cpp', 'openmp', { compilerArgs: openmpCompilerArgs, tolerances: digits }));
        await exportAndCompare(exported, reference, states, `C++ (${name}, Euler with a relationship's resets, stdThread)`, 'cpp', 'stdThread', { compilerArgs: process.platform === 'win32' ? [] : ['-pthread'], tolerances: digits });
        if (mpiAvailable) await exportAndCompare(exported, reference, states, `C++ (${name}, Euler with a relationship's resets, mpi)`, 'cpp', 'mpi', { runViaMpi: 2, tolerances: digits });
        await exportAndCompare(exported, reference, states, `Python (${name}, Euler with a relationship's resets)`, 'python', 'serial', { tolerances: { absolute: 1e-9, relative: 1e-9 } });
        for (const configuration of [{ method: 'rungeKutta4', stepsPerGlobalStep: 2 }, { method: 'dormandPrince54', tolerance: { relative: 1e-9 } }, { method: 'tsit5', tolerance: { relative: 1e-9 } },
            { method: 'rodas4', tolerance: { relative: 1e-8, absolute: 1e-10 } }, { method: 'rodas5p', tolerance: { relative: 1e-8, absolute: 1e-10 } }, { method: 'bdf', tolerance: { relative: 1e-8, absolute: 1e-10 } }]) {
            const located = await runAndCompareAll(structuredClone(model), configuration, `${name} with a relationship's resets, ${configuration.method}`, states);
            assert.ok(located.integration.resets > 0, `The ${name} must reset under ${configuration.method}.`);
        }
    }
    assert.throws(() => generateStandaloneProgram({ ...structuredClone(relationshipResetModels.collision), runConfigurations: [{ id: 900, globalTimeStep, outputInterval, method: 'dormandPrince54', stepsPerGlobalStep: 3 }], activeRunConfigurationId: 900 }, 'cpp'),
        /Relationship "Collision" has resets, which need the instants/);
    console.log('  Relationship resets: the collision, the pulses, three kicks at once and fireflies pulsing on crossings matched the engine under Euler in every C++ mode and Python, and under every located method.');

    assert.ok(comparisons >= 5 * expectedTimes.length * 3, 'Expected at least 5 states compared at every sampled time across several variants.');
    console.log(`✓ code export fidelity: every generated variant matched the real engine across ${comparisons} state/time comparisons.`);
} finally {
    // Matches this project's other engine test scripts (see numericalRegression.mjs): always
    // remove the temp directory, even on failure. The exact generated .cpp/.py that failed can be
    // reproduced by rerunning this fixture rather than needing the leftover files.
    await rm(directory, { recursive: true, force: true });
}
