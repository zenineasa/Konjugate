/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// FMI Model Exchange import, stage 1 (docs/proposals/modelExchange.md): FMUs integrated by Konjugate with the rest of the model, checked
// against two other tools and against the same FMUs run in Co-Simulation.
//
//   - Euler, to the bit: the Reference FMUs Dahlquist and VanDerPol (FMI 2.0 and 3.0) under Euler node by node at h = 2^-10 equal FMPy's
//     fixed-step Euler and OMSimulator's explicit Euler at every 0.125 s to t = 2. With h a power of two every h * dx is exact, so whether a
//     binary or the engine fuses the multiply-add changes nothing: the same derivatives give the same bits.
//   - Adaptive (Tsit5) and Stiff (Rodas5P) at tolerance 1e-10 (absolute 1e-10, the states' nominal being 1): within 2e-8 of OMSimulator's
//     CVODE at relative tolerance 1e-10 (FMPy 0.3.21 has no CVODE on Apple Silicon), and Dahlquist within 1e-9 of e^-t. Each method keeps
//     its own local error near its tolerance; over the run their global errors differ by a few 1e-9 (measured 3.6e-9 for VanDerPol at t = 2),
//     so they agree to that and not to the bit.
//   - The order a coupled model keeps: a Konjugate state z' = x reading Dahlquist's x, under Runge–Kutta 4, converges at order 4 with the FMU
//     in Model Exchange and at order 1 with it in Co-Simulation (x held over each step), measured from steps of 0.4, 0.2 and 0.1.
//   - The same FMU (offering both) run in Co-Simulation and in Model Exchange, compared; a checkpoint continued to the bit; two instances.
//   - Outputs worked out at the stages (Feedthrough's output reading Dahlquist's state), in the order of their instant dependencies whatever
//     the file's order; a singular ring of them (two Feedthroughs) refused by name (rings that decide their values: modelExchangeLoops.mjs); a term on an owned state refused in words. Events: tests/engine/fmiModelExchangeEvents.mjs.
//   - A hand-authored FMI 2.0 Model Exchange FMU (fixtures/fmi2LagModelExchangeFixture.cpp, compiled here): y = c x + u worked out from
//     its own state, read by a Konjugate state under every Stiff method (Rodas4, Rodas5P, BDF, each Jacobian's pattern holding dz'/dx through
//     y) and by a switching condition, located inside the step; memory of its own a checkpoint must restore; a checkpoint continued with a
//     tunable parameter changed (taken), a fixed one changed (refused in words); and no call the standard forbids in the FMU's state (after
//     an error, in initialization mode, to an earlier state after noSetFMUStatePriorToCurrentPoint), which the FMU records.
//   - With KONJUGATE_OPENMODELICA_HOME (an OpenModelica installation): a Model Exchange FMU built by OpenModelica from fixtures/modelExchange/
//     Lag.mo (a state and an output depending on it and on the input), compared with FMPy and OMSimulator run here as above; then the same
//     FMU with its binaries taken out, built here from its sources (<ModelExchange><SourceFiles>) by its Model Exchange identifier with the
//     OpenModelica recipe, against the same runs (to the bit on Apple Silicon, within 1e-12 elsewhere). Skipped, and said, without it. KONJUGATE_OMSIMULATOR_PYTHON names a Python 3.10 or later with lxml for OMSimulator's package (else python3).
//
// FMPy's and OMSimulator's runs of the Reference FMUs are committed (fixtures/modelExchange/*.json, made on Apple Silicon with FMPy 0.3.21
// and OpenModelica 1.28's OMSimulator); the Euler comparison is to the bit only on the binaries they ran, so elsewhere FMPy's run is made
// here (fixtures/modelExchange/fmpyModelExchange.py), as for the Co-Simulation fidelity checks, where FMPy is installed.
//
//   node tests/engine/fmiModelExchangeImport.mjs

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installFmuArchive } from '../../src/fmuPackage.mjs';
import { describeInstalledFmuPorts } from '../../src/fmuDescription.mjs';
import { runWithEngine, validateWithEngine } from '../../src/engineAdapter.mjs';
import { fmiNodeFromPorts } from '../../src/nodeProgram.mjs';
import { unzipSync, zipSync } from 'fflate';
import { exporterRecipe } from '../../src/fmuRecipes.mjs';
import { buildInstalledFmu } from '../../src/fmuBuilds.mjs';
import { findCCompiler } from './fixtures/fmuSourceBuildReference.mjs';
import { engineOptionsFor, installReferenceFmu, referenceFmuArchive } from './fixtures/referenceFmuFidelity.mjs';
import { installLagFmu } from './fixtures/modelExchange/lagFixture.mjs';

const fixtures = join(import.meta.dirname, 'fixtures', 'modelExchange');
const appleSilicon = process.platform === 'darwin' && process.arch === 'arm64';
const STEP = 2 ** -10;
const INTERVAL = 0.125;
const STOP = 2;
const lines = [];

const drivenBy = (id, sourceNodeId, sourceStateId, targetNodeId, targetStateId, mathJson) => ({
    id, name: 'Reads', source: { nodeId: sourceNodeId, stateId: sourceStateId }, target: { nodeId: targetNodeId, stateId: targetStateId }, directionality: 'directed', equation: 'y', parameters: [],
    equationModel: { latex: 'y', output: { role: 'target', stateId: targetStateId }, mathJson, bindings: [{ kind: 'state', role: 'source', nodeId: sourceNodeId, stateId: sourceStateId, symbol: 'y' }] }
});


const packages = await mkdtemp(join(tmpdir(), 'konjugateModelExchange-'));
const options = engineOptionsFor(packages);

// A node running an installed FMU, built as the card builds it (fmiNodeFromPorts), its ids from `firstId`, its inputs bound as `bind` says
// ({ key: { stateId } | { value } }), the others reading nothing.
let nextId = 1000;
function fmuNode(id, name, { installed, ports }, fmuInterface, bind = {}) {
    const built = fmiNodeFromPorts({ title: name, states: [] }, { guid: installed.guid, version: installed.version, ports, newId: () => nextId++, fmuInterface });
    const bindings = built.implementation.bindings.flatMap((binding) => {
        const given = bind[binding.key];
        if (!given) return [];
        if (given.sharedParameterId !== undefined) return [{ key: binding.key, kind: 'parameter', sharedParameterId: given.sharedParameterId }];
        return [given.value !== undefined ? { key: binding.key, kind: 'value', value: given.value } : { key: binding.key, kind: 'state', stateId: given.stateId }];
    });
    return { id, name, states: built.states, numerics: { substepsPerGlobalStep: 1 }, sourceTerms: [], implementation: { ...built.implementation, bindings, providerApiVersion: 1 } };
}

// A relationship adding the source's state to the target state's rate: z' = x.
const reading = (id, sourceNodeId, sourceStateId, targetNodeId, targetStateId) => ({
    id, name: 'Reads', source: { nodeId: sourceNodeId, stateId: sourceStateId }, target: { nodeId: targetNodeId, stateId: targetStateId }, directionality: 'directed', equation: 'x', parameters: [],
    equationModel: { latex: 'x', output: { role: 'target', stateId: targetStateId }, mathJson: 'x', bindings: [{ kind: 'state', role: 'source', nodeId: sourceNodeId, stateId: sourceStateId, symbol: 'x' }] }
});

const stateOf = (node, key) => node.implementation.states?.find((entry) => entry.key === key)?.stateId ?? node.implementation.outputs.find((entry) => entry.key === key).stateId;

function project(nodes, edges = []) {
    const exchange = nodes.some((node) => node.implementation?.interface === 'modelExchange');
    return { format: 'konjugate', version: 1, metadata: { projectName: 'Model Exchange' }, ...(exchange ? { requires: ['fmiModelExchange'] } : {}), nodes, edges, runConfigurations: [], activeRunConfigurationId: null };
}

// The run's result, or { error } with what stopped it: the run's failure, or the validation report's issues for a model that does not validate.
async function run(document, configuration) {
    try {
        const outcome = await runWithEngine(JSON.stringify(document), { pacing: { mode: 'fastest' }, ...configuration }, options);
        if (outcome.error || !outcome.result) return { error: String(outcome.error ?? outcome.diagnostics ?? 'no result') };
        return outcome.result;
    } catch (error) {
        const report = await validateWithEngine(JSON.stringify(document), options).catch(() => null);
        const issues = (report?.report?.issues ?? []).map((issue) => issue.message).join(' ');
        return { error: `${error.message}${issues ? ` ${issues}` : ''}` };
    }
}

async function samplesOf(document, configuration) {
    const result = await run(document, configuration);
    if (result.error) throw new Error(result.error);
    return result;
}

const valueAt = (sample, stateId) => sample.states.find((state) => state.stateId === stateId).value;

const timing = { targetTime: STOP, globalTimeStep: STEP, outputInterval: INTERVAL };
const tight = (method) => ({ targetTime: STOP, globalTimeStep: INTERVAL, outputInterval: INTERVAL, method, tolerance: { relative: 1e-10, absolute: 1e-10 } });

// ---- FMPy's and OMSimulator's runs ---------------------------------------------------------------------------------------------------------
// Elsewhere without FMPy (the cross-platform CI job has none), FMPy's comparison is skipped, and said, and OMSimulator's committed Euler (of
// the Apple Silicon binaries) is compared within 1e-12, the other platforms' binaries rounding differently.
const fmpyInstalled = appleSilicon || spawnSync(process.env.PYTHON || 'python3', ['-E', '-c', 'import fmpy'], { encoding: 'utf8' }).status === 0;
const fmpy = appleSilicon ? JSON.parse(await readFile(join(fixtures, 'fmpyModelExchange.json'), 'utf8')) : fmpyInstalled ? await fmpyHere() : null;
const oms = JSON.parse(await readFile(join(fixtures, 'omsimulatorModelExchange.json'), 'utf8'));

async function fmpyHere() {
    const directory = await mkdtemp(join(tmpdir(), 'konjugateFmpyExchange-'));
    try {
        const fmus = [];
        for (const fmiVersion of ['2.0', '3.0']) {
            for (const name of ['Dahlquist', 'VanDerPol']) {
                const path = join(directory, `${name}${fmiVersion[0]}.fmu`);
                await writeFile(path, await referenceFmuArchive(fmiVersion, name));
                fmus.push(`${name}${fmiVersion[0]}=${path}`);
            }
        }
        return runFmpy(directory, fmus);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

async function runFmpy(directory, fmus) {
    const output = join(directory, 'fmpy.json');
    const python = process.env.PYTHON || 'python3';
    const done = spawnSync(python, ['-E', join(fixtures, 'fmpyModelExchange.py'), output, ...fmus], { encoding: 'utf8' });
    if (done.status !== 0) throw new Error(`FMPy's Model Exchange runs failed: ${done.error?.message ?? done.stderr}`);
    return JSON.parse(await readFile(output, 'utf8'));
}

const reference = (runs, name, solver) => {
    const found = runs.runs.find((entry) => entry.name === name && entry.solver === solver);
    assert.ok(found, `No ${solver} run of ${name} in the reference.`);
    return found;
};

try {
    // ---- Euler to the bit, Tsit5 and Rodas5P within tolerance ---------------------------------------------------------------------------
    const exactly = [];
    const closely = [];
    for (const fmiVersion of ['2.0', '3.0']) {
        for (const name of ['Dahlquist', 'VanDerPol']) {
            const fmu = await installReferenceFmu(fmiVersion, name, packages);
            const node = fmuNode(1, name, fmu, 'modelExchange');
            const tag = `${name}${fmiVersion[0]}`;
            const states = fmu.ports.modelExchange.continuousStates;
            const euler = await samplesOf(project([node]), timing);
            assert.equal(euler.samples.length, 17, `${tag}: 17 samples at 0.125 s.`);
            for (const [tool, runs] of [['FMPy', fmpy], ['OMSimulator', oms]]) {
                if (!runs) continue;
                const expected = reference(runs, tag, 'euler');
                const toTheBit = tool === 'FMPy' || appleSilicon;
                for (const state of states) {
                    euler.samples.forEach((sample, index) => {
                        const konjugate = valueAt(sample, stateOf(node, state.key));
                        const other = expected.values[state.name][index];
                        assert.ok(toTheBit ? Object.is(konjugate, other) : Math.abs(konjugate - other) <= 1e-12 * Math.max(1, Math.abs(other)),
                            `${tag} Euler: ${state.name} at t = ${sample.time} is ${konjugate} in Konjugate but ${expected.values[state.name][index]} in ${tool}.`);
                    });
                }
            }
            exactly.push(tag);
            const cvode = reference(oms, tag, 'cvode');
            for (const method of ['tsit5', 'rodas5p']) {
                const result = await samplesOf(project([node]), tight(method));
                for (const state of states) {
                    result.samples.forEach((sample, index) => {
                        const konjugate = valueAt(sample, stateOf(node, state.key));
                        const other = cvode.values[state.name][index];
                        assert.ok(Math.abs(konjugate - other) <= 2e-8 * Math.max(1, Math.abs(other)),
                            `${tag} ${method}: ${state.name} at t = ${sample.time} is ${konjugate}, OMSimulator's CVODE ${other}.`);
                        if (name === 'Dahlquist') {
                            assert.ok(Math.abs(konjugate - Math.exp(-sample.time)) <= 1e-9, `${tag} ${method}: x at t = ${sample.time} is ${konjugate}, e^-t ${Math.exp(-sample.time)}.`);
                        }
                    });
                }
            }
            closely.push(tag);
        }
    }
    lines.push(`Euler at h = 2^-10 at 17 points for ${exactly.join(', ')}: ${fmpy ? `equal to FMPy ${fmpy.fmpy}${appleSilicon ? ' (committed run)' : ''} to the bit` : 'FMPy not installed, its comparison skipped'}; ${appleSilicon ? 'equal to OMSimulator to the bit' : 'within 1e-12 of OMSimulator\'s run of the Apple Silicon binaries'}. Tsit5 and Rodas5P at 1e-10 within 2e-8 of OMSimulator's CVODE (and Dahlquist within 1e-9 of e^-t).`);

    // ---- The order of a coupled model, Model Exchange against Co-Simulation ------------------------------------------------------------
    const dahlquist = await installReferenceFmu('3.0', 'Dahlquist', packages);
    const coupled = (fmuInterface) => {
        const plant = fmuNode(1, 'Dahlquist', dahlquist, fmuInterface);
        const x = stateOf(plant, 'x');
        const reader = {
            id: 2, name: 'Integral', states: [{ id: 21, name: 'z', symbol: 'z', initialValue: 0, unit: '' }],
            sourceTerms: []
        };
        return project([plant, reader], [reading(30, 1, x, 2, 21)]);
    };
    // The order from three runs halving the step (Richardson: the ratio of successive differences), so that the Co-Simulation FMU's own
    // fixed internal Euler step of 0.1, the same in every run (the steps are multiples of it), cancels out and only how z is integrated is left.
    const orderOf = async (fmuInterface) => {
        const ends = [];
        for (const step of [0.4, 0.2, 0.1]) {
            const result = await samplesOf(coupled(fmuInterface), { targetTime: 1.2, globalTimeStep: step, outputInterval: step, method: 'rungeKutta4' });
            ends.push(valueAt(result.samples.at(-1), 21));
        }
        return Math.log2(Math.abs(ends[0] - ends[1]) / Math.abs(ends[1] - ends[2]));
    };
    const exchangeOrder = await orderOf('modelExchange');
    const cosimulationOrder = await orderOf('coSimulation');
    assert.ok(exchangeOrder > 3.6 && exchangeOrder < 4.4, `Runge–Kutta 4 with the FMU in Model Exchange converges at order ${exchangeOrder}, not 4.`);
    assert.ok(cosimulationOrder > 0.6 && cosimulationOrder < 1.4, `Runge–Kutta 4 with the FMU in Co-Simulation converges at order ${cosimulationOrder}, not 1.`);
    lines.push(`Coupled order under Runge–Kutta 4: ${exchangeOrder.toFixed(2)} in Model Exchange, ${cosimulationOrder.toFixed(2)} in Co-Simulation.`);

    // ---- The same FMU both ways: Euler in Model Exchange at the FMU's own Co-Simulation step ---------------------------------------------
    {
        const step = 0.1;
        const cs = fmuNode(1, 'Dahlquist', dahlquist, 'coSimulation');
        const me = fmuNode(1, 'Dahlquist', dahlquist, 'modelExchange');
        const ran = { targetTime: 1, globalTimeStep: step, outputInterval: step };
        const [csRun, meRun] = [await samplesOf(project([cs]), ran), await samplesOf(project([me]), ran)];
        let largest = 0;
        csRun.samples.forEach((sample, index) => {
            const difference = Math.abs(valueAt(sample, stateOf(cs, 'x')) - valueAt(meRun.samples[index], stateOf(me, 'x')));
            largest = Math.max(largest, difference);
        });
        // Both are x += 0.1 * (-k x): the Co-Simulation binary's own Euler and Konjugate's, differing at most in a fused multiply-add's last bit.
        assert.ok(largest <= 1e-15, `Dahlquist in Co-Simulation and in Model Exchange at the same Euler step differ by ${largest}.`);
        lines.push(`Dahlquist run in Co-Simulation and in Model Exchange (Euler, h = 0.1) agree within ${largest.toExponential(1)} at 11 points.`);
    }

    // ---- A checkpoint continued, and two instances ------------------------------------------------------------------------------------
    {
        const node = fmuNode(1, 'Dahlquist', dahlquist, 'modelExchange');
        const x = stateOf(node, 'x');
        for (const method of ['rungeKutta4', 'tsit5']) {
            const configuration = { globalTimeStep: INTERVAL, outputInterval: INTERVAL, method, ...(method === 'tsit5' ? { tolerance: { relative: 1e-8, absolute: 1e-8 } } : {}) };
            const whole = await samplesOf(project([node]), { ...configuration, targetTime: 2 });
            const first = await samplesOf(project([node]), { ...configuration, targetTime: 1 });
            const continued = await samplesOf(project([node]), { ...configuration, targetTime: 2, startCheckpoint: first.checkpoints.at(-1) });
            assert.ok(Object.is(valueAt(continued.samples.at(-1), x), valueAt(whole.samples.at(-1), x)), `${method}: a run continued from its checkpoint at t = 1 ends at ${valueAt(continued.samples.at(-1), x)}, the whole run at ${valueAt(whole.samples.at(-1), x)}.`);
        }
        const second = fmuNode(2, 'Faster', dahlquist, 'modelExchange', { k: { value: 2 } });
        const both = await samplesOf(project([node, second]), tight('tsit5'));
        const end = both.samples.at(-1);
        assert.ok(Math.abs(valueAt(end, x) - Math.exp(-2)) < 1e-9 && Math.abs(valueAt(end, stateOf(second, 'x')) - Math.exp(-4)) < 1e-9, 'Two instances of one FMU keep their own states.');
        lines.push('A checkpoint continues to the bit (Runge–Kutta 4, Tsit5); two instances with different k keep their own states.');
    }

    // ---- Outputs worked out at the stages, their order, and a ring of them refused -----------------------------------------------------
    const feedthrough = await installReferenceFmu('3.0', 'Feedthrough', packages);
    {
        const plant = fmuNode(3, 'Dahlquist', dahlquist, 'modelExchange');
        // Feedthrough's continuous output is its continuous input at the same instant: read here from Dahlquist's state, then passed on through
        // a second Feedthrough, the file listing them in the reverse of the order they must be worked out in.
        const second = fmuNode(1, 'Second', feedthrough, 'modelExchange');
        const first = fmuNode(2, 'First', feedthrough, 'modelExchange', { float64ContinuousInput: { stateId: stateOf(plant, 'x') } });
        second.implementation.bindings = [{ key: 'float64ContinuousInput', kind: 'state', stateId: stateOf(first, 'float64ContinuousOutput') }];
        const reader = {
            id: 4, name: 'Integral', states: [{ id: 41, name: 'z', symbol: 'z', initialValue: 0, unit: '' }],
            sourceTerms: []
        };
        const result = await samplesOf(project([second, first, plant, reader], [reading(43, 1, stateOf(second, 'float64ContinuousOutput'), 4, 41)]), { targetTime: 1, globalTimeStep: 0.1, outputInterval: 0.1, method: 'rungeKutta4' });
        const end = result.samples.at(-1);
        const z = valueAt(end, 41);
        assert.ok(Math.abs(z - (1 - Math.exp(-1))) < 1e-6, `z' = x through two Feedthroughs under Runge–Kutta 4 ends at ${z}, not 1 - e^-1 to order 4.`);
        assert.ok(Object.is(valueAt(end, stateOf(second, 'float64ContinuousOutput')), valueAt(end, stateOf(plant, 'x'))), 'The outputs at the step\'s end are Dahlquist\'s state passed through.');
        lines.push(`Outputs worked out at the stages, in dependency order against the file's: z' = x through two Feedthroughs, Runge–Kutta 4 at 0.1, error ${Math.abs(z - (1 - Math.exp(-1))).toExponential(1)}.`);

        const a = fmuNode(1, 'PlantA', feedthrough, 'modelExchange');
        const b = fmuNode(2, 'PlantB', feedthrough, 'modelExchange');
        a.implementation.bindings = [{ key: 'float64ContinuousInput', kind: 'state', stateId: stateOf(b, 'float64ContinuousOutput') }];
        b.implementation.bindings = [{ key: 'float64ContinuousInput', kind: 'state', stateId: stateOf(a, 'float64ContinuousOutput') }];
        // Each passing the other's value straight through (y = u twice): a ring the instant system solves (docs/proposals/
        // algebraicConstraints.md, stage 1), but this one decides nothing, so its matrix I - H is singular and the run says so, naming both.
        const ring = await run(project([a, b]), { targetTime: 0.1, globalTimeStep: 0.1, outputInterval: 0.1 });
        assert.match(ring.error ?? '', /The outputs of 'PlantA' and 'PlantB' pass each other's values straight through, so nothing decides them \(at t = 0 s\)\. Put a gain, a state or another FMU in the loop, or run one of them in Co-Simulation\./);
        lines.push('A ring of instant outputs that pass each other\'s values straight through is refused as singular, naming both nodes.');
    }

    // ---- Refusals in words ----------------------------------------------------------------------------------------------------------------
    {
        const plant = fmuNode(1, 'Dahlquist', dahlquist, 'modelExchange');
        plant.sourceTerms = [{ id: 50, state: 'x', expression: '1', expressionModel: { latex: '1', bindings: [], output: { stateId: stateOf(plant, 'x') }, mathJson: 1 }, parameters: [] }];
        const term = await run(project([plant]), { targetTime: 0.1, globalTimeStep: 0.1, outputInterval: 0.1 });
        assert.match(term.error ?? '', /The states of 'Dahlquist' are worked out by its FMU|The states of Dahlquist are worked out by its FMU/, `A term on an owned state is refused: ${term.error}`);
        const unknown = await run({ ...project([fmuNode(1, 'Dahlquist', dahlquist, 'modelExchange')]), requires: ['fmiModelExchange', 'somethingNewer'] }, { targetTime: 0.1, globalTimeStep: 0.1, outputInterval: 0.1 });
        assert.match(unknown.error ?? '', /somethingNewer/);
        lines.push('A term on an owned state and an unknown requirement are refused in words.');
    }

    lines.push(...await checkLagFixture());

    // ---- An FMU built by OpenModelica ----------------------------------------------------------------------------------------------------
    const openModelica = process.env.KONJUGATE_OPENMODELICA_HOME;
    if (!openModelica) {
        lines.push('OpenModelica checks skipped: set KONJUGATE_OPENMODELICA_HOME to an OpenModelica installation to run them.');
    } else {
        lines.push(await checkOpenModelica(openModelica));
    }
    console.log(`fmiModelExchangeImport: passed.\n  ${lines.join('\n  ')}`);
} finally {
    await rm(packages, { recursive: true, force: true });
}

// Lag (fixtures/modelExchange/Lag.mo): x' = -k x + u with x an output, and y = 3 x + u an output depending on x and u at the same instant,
// built as an FMI 2.0 Model Exchange FMU by omc, then run by FMPy (Euler), OMSimulator (Euler and CVODE) and Konjugate, its input reading a
// state that stays 0 (u's start in the other tools).
async function checkOpenModelica(home) {
    const directory = await mkdtemp(join(tmpdir(), 'konjugateOpenModelica-'));
    try {
        await cp(join(fixtures, 'Lag.mo'), join(directory, 'Lag.mo'));
        // With its sources too (--fmiSources), so the same FMU, its binaries taken out, is built here from them below.
        await writeFile(join(directory, 'build.mos'), 'setCommandLineOptions("--fmiSources=true"); loadFile("Lag.mo"); getErrorString();\nbuildModelFMU(Lag, version="2.0", fmuType="me", platforms={"static"}); getErrorString();\n');
        const omc = join(home, 'bin', process.platform === 'win32' ? 'omc.exe' : 'omc');
        const built = spawnSync(omc, ['build.mos'], { cwd: directory, encoding: 'utf8' });
        const fmuPath = join(directory, 'Lag.fmu');
        if (built.status !== 0 || !existsSync(fmuPath)) throw new Error(`omc could not build Lag.fmu: ${built.stdout}${built.stderr}`);
        const fmpyRuns = await runFmpy(directory, [`Lag=${fmuPath}`]);
        const omsOutput = join(directory, 'oms.json');
        const library = (await import('node:fs')).readdirSync(join(home, 'lib')).map((entry) => join(home, 'lib', entry, 'omc')).find((path) => existsSync(join(path, 'OMSimulator')));
        const omsRun = spawnSync(process.env.KONJUGATE_OMSIMULATOR_PYTHON || 'python3', [join(fixtures, 'omsimulatorModelExchange.py'), omsOutput, `Lag=${fmuPath}:x,y`],
            { encoding: 'utf8', env: { ...process.env, PYTHONPATH: library ?? '' } });
        if (omsRun.status !== 0) throw new Error(`OMSimulator's runs of Lag failed: ${omsRun.stderr}`);
        const omsRuns = JSON.parse(await readFile(omsOutput, 'utf8'));
        const installed = await installFmuArchive(await readFile(fmuPath), { directory: packages, version: '1.0.0', overwrite: true });
        const ports = await describeInstalledFmuPorts(packages, installed.guid, installed.version);
        const input = { id: 2, name: 'Input', states: [{ id: 21, name: 'u', symbol: 'u', initialValue: 0, unit: '' }], sourceTerms: [] };
        const lag = fmuNode(1, 'Lag', { installed, ports }, 'modelExchange', { u: { stateId: 21 } });
        const x = stateOf(lag, 'x');
        const y = stateOf(lag, 'y');
        assert.notEqual(x, y, 'y is an output of its own, worked out at the stages.');
        const euler = await samplesOf(project([lag, input]), timing);
        for (const [tool, expected] of [['FMPy', reference(fmpyRuns, 'Lag', 'euler')], ['OMSimulator', reference(omsRuns, 'Lag', 'euler')]]) {
            euler.samples.forEach((sample, index) => {
                for (const [stateId, name] of [[x, 'x'], [y, 'y']]) {
                    assert.ok(Object.is(valueAt(sample, stateId), expected.values[name][index]), `Lag Euler: ${name} at t = ${sample.time} is ${valueAt(sample, stateId)} in Konjugate but ${expected.values[name][index]} in ${tool}.`);
                }
            });
        }
        const cvode = reference(omsRuns, 'Lag', 'cvode');
        const adaptive = await samplesOf(project([lag, input]), tight('tsit5'));
        adaptive.samples.forEach((sample, index) => {
            for (const [stateId, name] of [[x, 'x'], [y, 'y']]) {
                const other = cvode.values[name][index];
                assert.ok(Math.abs(valueAt(sample, stateId) - other) <= 2e-8 * Math.max(1, Math.abs(other)), `Lag Tsit5: ${name} at t = ${sample.time} is ${valueAt(sample, stateId)}, OMSimulator's CVODE ${other}.`);
            }
        });
        const fromSources = await checkOpenModelicaSources(fmuPath, { fmpy: reference(fmpyRuns, 'Lag', 'euler'), oms: reference(omsRuns, 'Lag', 'euler') });
        return `OpenModelica's Lag FMU (FMI 2.0 Model Exchange): Euler equals FMPy and OMSimulator to the bit for x and y at 17 points; Tsit5 within 2e-8 of OMSimulator's CVODE; ${fromSources}.`;
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

// The same Lag FMU with its binaries taken out, only its sources left (<ModelExchange><SourceFiles>, OpenModelica's runtime in sources/):
// Konjugate builds it by its Model Exchange identifier with its OpenModelica recipe and runs it integrated, against FMPy's and
// OMSimulator's Euler runs of OpenModelica's own binary. To the bit where the compiler makes the same arithmetic as the one OpenModelica
// built with (both clang on Apple Silicon); elsewhere the gap is measured and must stay within 1e-12, a compiler's contraction or
// library differing in the last bits.
async function checkOpenModelicaSources(fmuPath, references) {
    const recipe = exporterRecipe({ id: 'openModelica', version: '1.28' }).recipe;
    const compiler = await findCCompiler({ flavors: recipe.compilerFlavors });
    if (compiler.message) return `not built from its sources: ${compiler.message}`;
    const files = unzipSync(new Uint8Array(await readFile(fmuPath)));
    const description = Buffer.from(files['modelDescription.xml']).toString('utf8');
    assert.match(description, /<ModelExchange[^>]*>[\s\S]*<SourceFiles>[\s\S]*<\/ModelExchange>/, 'OpenModelica lists the sources inside <ModelExchange>.');
    assert.doesNotMatch(description, /<CoSimulation/, 'OpenModelica built Model Exchange only.');
    const sourcesOnly = Buffer.from(zipSync(Object.fromEntries(Object.entries(files).filter(([name]) => !name.startsWith('binaries/')))));
    // Installed beside OpenModelica's binary FMU as another version of it, so the run below can only take the build made here.
    const sourcePackages = packages;
    const installed = await installFmuArchive(sourcesOnly, { directory: sourcePackages, version: '2.0.0', overwrite: true });
    const engine = join(import.meta.dirname, '..', '..', 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
    const outcome = await buildInstalledFmu({ fmuDirectory: sourcePackages, guid: installed.guid, version: installed.version, engine, sdkPath: join(import.meta.dirname, '..', '..', 'engine'), compiler });
    assert.equal(outcome.status, 'built', `Lag from its sources: ${outcome.message ?? outcome.status}\n${outcome.log ?? ''}`);
    assert.deepEqual([outcome.record.recipe, outcome.record.modelIdentifier], [{ name: 'OpenModelica', version: 1 }, 'Lag']);
    const ports = await describeInstalledFmuPorts(sourcePackages, installed.guid, installed.version);
    assert.deepEqual(ports.interfaces, ['modelExchange']);
    assert.match(ports.binary, /build of its sources/, `Lag runs the build made here (${ports.binary}).`);
    const input = { id: 2, name: 'Input', states: [{ id: 21, name: 'u', symbol: 'u', initialValue: 0, unit: '' }], sourceTerms: [] };
    const lag = fmuNode(1, 'Lag', { installed, ports }, 'modelExchange', { u: { stateId: 21 } });
    const euler = await samplesOf(project([lag, input]), timing);
    let compared = 0;
    let largest = 0;
    for (const [tool, expected] of [['FMPy', references.fmpy], ['OMSimulator', references.oms]]) {
        euler.samples.forEach((sample, index) => {
            for (const name of ['x', 'y']) {
                const value = valueAt(sample, stateOf(lag, name));
                const other = expected.values[name][index];
                compared += 1;
                largest = Math.max(largest, Math.abs(value - other));
                if (appleSilicon) assert.ok(Object.is(value, other), `Lag built from its sources (${compiler.banner}) Euler: ${name} at t = ${sample.time} is ${value}, ${other} in ${tool}'s run of OpenModelica's binary.`);
                else assert.ok(Math.abs(value - other) <= 1e-12 * Math.max(1, Math.abs(other)), `Lag built from its sources (${compiler.banner}) Euler: ${name} at t = ${sample.time} is ${value}, ${other} in ${tool}'s.`);
            }
        });
    }
    return `the same FMU with only its sources built here by its Model Exchange identifier with the OpenModelica recipe (${compiler.banner}) ran ${largest === 0 ? 'equal to FMPy\'s and OMSimulator\'s Euler of OpenModelica\'s binary to the bit' : `within ${largest.toExponential(1)} of FMPy's and OMSimulator's Euler of OpenModelica's binary`} (${compared} values)`;
}

// ---- The hand-authored Lag FMU (fixtures/fmi2LagModelExchangeFixture.cpp, built by fixtures/modelExchange/lagFixture.mjs) ----------------
// A relationship giving the target state's rate from the source's state: `mathJson` in the source's symbol y.
async function checkLagFixture() {
    const done = [];
    const directory = await mkdtemp(join(tmpdir(), 'konjugateLagFixture-'));
    const log = join(directory, 'forbiddenCalls.log');
    const previousLog = process.env.KONJUGATE_FMU_FIXTURE_LOG;
    process.env.KONJUGATE_FMU_FIXTURE_LOG = log;
    try {
        const fmu = await installLagFmu(packages, directory);
        const forbidden = async () => (existsSync(log) ? (await readFile(log, 'utf8')).trim() : '');

        // y = 3x (u = 0, k = 1), read by z' = y: z = 3 (1 - e^-t). Every Stiff method's Jacobian needs dz'/dx, which only y carries.
        {
            const lag = fmuNode(1, 'Lag', fmu, 'modelExchange');
            const reader = { id: 2, name: 'Integral', states: [{ id: 21, name: 'z', symbol: 'z', initialValue: 0, unit: '' }], sourceTerms: [] };
            const document = project([lag, reader], [drivenBy(30, 1, stateOf(lag, 'y'), 2, 21, 'y')]);
            const exact = 3 * (1 - Math.exp(-STOP));
            const errors = [];
            for (const method of ['rodas4', 'rodas5p', 'bdf', 'tsit5']) {
                const result = await samplesOf(document, tight(method));
                const z = valueAt(result.samples.at(-1), 21);
                assert.ok(Math.abs(z - exact) <= 1e-7, `${method}: z' = y from the Lag FMU ends at ${z}, exactly ${exact}.`);
                errors.push(`${method} ${Math.abs(z - exact).toExponential(1)}`);
            }
            // At fixed steps the Rosenbrock method keeps its order only with the right Jacobian: against the same model in equations.
            const native = {
                format: 'konjugate', version: 1, metadata: { projectName: 'Lag in equations' }, runConfigurations: [], activeRunConfigurationId: null, edges: [],
                nodes: [{ id: 1, name: 'Lag', states: [{ id: 11, name: 'x', symbol: 'x', initialValue: 1, unit: '' }, { id: 21, name: 'z', symbol: 'z', initialValue: 0, unit: '' }], sourceTerms: [
                    { id: 101, state: 'x', expression: '-x', expressionModel: { latex: '-x', bindings: [{ kind: 'state', nodeId: 1, stateId: 11, symbol: 'x' }], output: { stateId: 11 }, mathJson: ['Negate', 'x'] } },
                    { id: 102, state: 'z', expression: '3x', expressionModel: { latex: '3x', bindings: [{ kind: 'state', nodeId: 1, stateId: 11, symbol: 'x' }], output: { stateId: 21 }, mathJson: ['Multiply', '3', 'x'] } }
                ] }]
            };
            const fixed = { targetTime: STOP, globalTimeStep: 0.25, outputInterval: 0.25, method: 'rodas5p', stepsPerGlobalStep: 1 };
            const [fromFmu, inEquations] = [await samplesOf(document, fixed), await samplesOf(native, fixed)];
            const difference = Math.abs(valueAt(fromFmu.samples.at(-1), 21) - valueAt(inEquations.samples.at(-1), 21));
            assert.ok(difference <= 1e-9, `Rodas5P at a fixed step of 0.25: z from the Lag FMU and from the same equations differ by ${difference}.`);
            done.push(`Lag's y = 3x read by z' = y: within 1e-7 of 3 (1 - e^-2) (${errors.join(', ')}); Rodas5P at fixed steps of 0.25 within ${difference.toExponential(1)} of the same model in equations.`);
        }

        // A switching condition on y: z' = 1 once y = 3 e^-t falls below 1.5, at t = ln 2, so z(2) = 2 - ln 2, located inside a global step.
        {
            const lag = fmuNode(1, 'Lag', fmu, 'modelExchange');
            const reader = { id: 2, name: 'Timer', states: [{ id: 21, name: 'z', symbol: 'z', initialValue: 0, unit: '' }], sourceTerms: [] };
            const document = project([lag, reader], [drivenBy(30, 1, stateOf(lag, 'y'), 2, 21, ['Which', ['Less', 'y', '1.5'], '1', 'True', '0'])]);
            const exact = STOP - Math.log(2);
            for (const method of ['rungeKutta4', 'tsit5', 'rodas5p']) {
                const result = await samplesOf(document, method === 'rungeKutta4' ? { targetTime: STOP, globalTimeStep: INTERVAL, outputInterval: INTERVAL, method } : tight(method));
                const z = valueAt(result.samples.at(-1), 21);
                assert.ok(Math.abs(z - exact) <= 1e-6, `${method}: a condition on Lag's y switches at ${STOP - z}, not at ln 2 = ${Math.log(2)}.`);
            }
            done.push('A switching condition on Lag\'s y (y < 1.5) is located at ln 2 within 1e-6 under Runge–Kutta 4, Tsit5 and Rodas5P.');
        }

        // A checkpoint restores what only the FMU holds (steps); a tunable parameter changed for the continued run is taken, a fixed one refused.
        {
            const lag = fmuNode(1, 'Lag', fmu, 'modelExchange', { k: { sharedParameterId: 90 }, c: { sharedParameterId: 91 } });
            const withParameters = (k, c) => ({
                ...project([lag]),
                sharedParameters: [{ id: 90, name: 'k', symbol: 'k', value: k, unit: '', mode: 'constant' }, { id: 91, name: 'c', symbol: 'c', value: c, unit: '', mode: 'constant' }]
            });
            const x = stateOf(lag, 'x');
            const steps = stateOf(lag, 'steps');
            const configuration = { globalTimeStep: INTERVAL, outputInterval: INTERVAL, method: 'rungeKutta4' };
            const whole = await samplesOf(withParameters(1, 3), { ...configuration, targetTime: 2 });
            const first = await samplesOf(withParameters(1, 3), { ...configuration, targetTime: 1 });
            const continued = await samplesOf(withParameters(1, 3), { ...configuration, targetTime: 2, startCheckpoint: first.checkpoints.at(-1) });
            for (const [stateId, name] of [[x, 'x'], [steps, 'steps']]) {
                assert.ok(Object.is(valueAt(continued.samples.at(-1), stateId), valueAt(whole.samples.at(-1), stateId)),
                    `Lag continued from its checkpoint at t = 1 ends with ${name} ${valueAt(continued.samples.at(-1), stateId)}, the whole run ${valueAt(whole.samples.at(-1), stateId)}.`);
            }
            assert.equal(valueAt(whole.samples.at(-1), steps), 16, 'Lag completed one integrator step per global step.');
            const xAtOne = valueAt(first.samples.at(-1), x);
            const faster = await samplesOf(withParameters(2, 3), { ...configuration, targetTime: 2, startCheckpoint: first.checkpoints.at(-1) });
            const xEnd = valueAt(faster.samples.at(-1), x);
            assert.ok(Math.abs(xEnd - xAtOne * Math.exp(-2)) <= 1e-5, `Continued with k = 2, Lag's x ends at ${xEnd}, not ${xAtOne * Math.exp(-2)} (with k = 1 it would be ${xAtOne * Math.exp(-1)}).`);
            const refused = await run(withParameters(1, 4), { ...configuration, targetTime: 2, startCheckpoint: first.checkpoints.at(-1) });
            assert.match(refused.error ?? '', /fixed parameter 'c'[^]*3[^]*4/, `A fixed parameter changed for a continued run is refused in words: ${refused.error}`);
            done.push('Lag continued from a checkpoint restores its own step count and x to the bit; a tunable k changed for the continued run is taken, a fixed c refused in words.');
        }

        // A tunable parameter changed for a continued run is taken at an event at its start, and a state the FMU puts elsewhere there (a
        // reinit: Lag's xAfterK) is the run's: x starts again from 0.25, not from the checkpoint's x.
        {
            const reinitFmu = await installLagFmu(packages, directory, { reinit: true });
            const lag = fmuNode(1, 'Lag', reinitFmu, 'modelExchange', { k: { sharedParameterId: 90 }, xAfterK: { sharedParameterId: 92 } });
            const withK = (k) => ({
                ...project([lag]),
                sharedParameters: [{ id: 90, name: 'k', symbol: 'k', value: k, unit: '', mode: 'constant' }, { id: 92, name: 'xAfterK', symbol: 'xAfterK', value: 0.25, unit: '', mode: 'constant' }]
            });
            const x = stateOf(lag, 'x');
            for (const method of ['rungeKutta4', 'tsit5']) {
                const configuration = method === 'rungeKutta4' ? { globalTimeStep: INTERVAL, outputInterval: INTERVAL, method } : { ...tight(method), targetTime: undefined };
                const first = await samplesOf(withK(1), { ...configuration, targetTime: 1 });
                const same = await samplesOf(withK(1), { ...configuration, targetTime: 2, startCheckpoint: first.checkpoints.at(-1) });
                const whole = await samplesOf(withK(1), { ...configuration, targetTime: 2 });
                assert.ok(Object.is(valueAt(same.samples.at(-1), x), valueAt(whole.samples.at(-1), x)), `${method}: k unchanged, the continued run is the whole run to the bit.`);
                const faster = await samplesOf(withK(2), { ...configuration, targetTime: 2, startCheckpoint: first.checkpoints.at(-1) });
                const xEnd = valueAt(faster.samples.at(-1), x);
                assert.ok(Math.abs(xEnd - 0.25 * Math.exp(-2)) <= 1e-5, `${method}: continued with k = 2, Lag's x set to 0.25 at the start ends at ${xEnd}, not ${0.25 * Math.exp(-2)} (from the checkpoint's x it would be ${valueAt(first.samples.at(-1), x) * Math.exp(-2)}).`);
            }
            done.push('A tunable k changed for a continued run is taken at an event at its start, and the state the FMU sets there (a reinit) is the run\'s, under Runge–Kutta 4 and Tsit5; unchanged, the continued run is the whole run to the bit.');
        }

        // An input fed by an Update: each sample shows y = 3x + u with the u the step's Update gave, not the one before it.
        {
            const counter = {
                id: 2, name: 'Counter', states: [{ id: 21, name: 'u', symbol: 'u', initialValue: 0, unit: '', kind: 'update' }],
                sourceTerms: [{ id: 22, state: 'u', expression: 'u + 1', setsValue: true, parameters: [],
                    expressionModel: { latex: 'u + 1', bindings: [{ kind: 'state', nodeId: 2, stateId: 21, symbol: 'u' }], output: { stateId: 21 }, mathJson: ['Add', 'u', '1'] } }]
            };
            const lag = fmuNode(1, 'Lag', fmu, 'modelExchange', { u: { stateId: 21 } });
            for (const method of ['euler', 'rungeKutta4', 'tsit5']) {
                const fixed = { targetTime: 1, globalTimeStep: INTERVAL, outputInterval: INTERVAL, ...(method === 'euler' ? {} : { method }) };
                const result = await samplesOf(project([lag, counter]), method === 'tsit5' ? tight(method) : fixed);
                result.samples.forEach((sample) => {
                    const [x, y, u] = [valueAt(sample, stateOf(lag, 'x')), valueAt(sample, stateOf(lag, 'y')), valueAt(sample, 21)];
                    assert.ok(Math.abs(y - (3 * x + u)) <= 1e-15 * Math.max(1, Math.abs(y)), `${method}: at t = ${sample.time} Lag's y is ${y}, but 3x + u is ${3 * x + u} (u = ${u}).`);
                });
            }
            done.push('Every sample shows Lag\'s y with the u its step\'s Update gave (Euler, Runge–Kutta 4, Tsit5).');
        }

        // No call the FMU's state forbids: after it refuses getDerivatives (failAfter), when its start fails in initialization mode (n out of
        // range), and in every run above.
        {
            const failing = await run(project([fmuNode(1, 'Lag', fmu, 'modelExchange', { failAfter: { value: 0.5 } })]), { targetTime: 1, globalTimeStep: INTERVAL, outputInterval: INTERVAL, method: 'rungeKutta4' });
            assert.match(failing.error ?? '', /Lag gives up after failAfter/, `Lag's refusal reaches the person: ${failing.error}`);
            const outOfRange = await run(project([fmuNode(1, 'Lag', fmu, 'modelExchange', { n: { value: 1e12 } })]), { targetTime: 1, globalTimeStep: INTERVAL, outputInterval: INTERVAL });
            assert.match(outOfRange.error ?? '', /'n'[^]*whole number/, `An Integer out of range is refused in words: ${outOfRange.error}`);
            assert.equal(await forbidden(), '', 'Konjugate made no call the FMI 2.0 standard forbids in the state the FMU was in.');
            done.push('Lag recorded no call the standard forbids, after an error, in initialization mode or in any run above.');
        }
        return done;
    } finally {
        if (previousLog === undefined) delete process.env.KONJUGATE_FMU_FIXTURE_LOG;
        else process.env.KONJUGATE_FMU_FIXTURE_LOG = previousLog;
        await rm(directory, { recursive: true, force: true });
    }
}
