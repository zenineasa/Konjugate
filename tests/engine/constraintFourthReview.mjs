/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The fourth review of algebraic constraints (2026-12-31): each case a model that went wrong at 1372b8f1, through the engine and, where the
// engine's behaviour has an export twin, through the exported C++, Python, Co-Simulation and Model Exchange code. Each case returns its line
// and throws when it fails. KONJUGATE_REVIEW_ONLY=1,7 runs only the cases named.

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { checkGradientWithEngine, resolveEnginePath, runWithEngine, startEngineRun, validateWithEngine } from '../../src/engineAdapter.mjs';
import { EngineSession } from '../../src/engineSession.mjs';
import { parameterScheduleCommand } from '../../src/parameterSchedule.mjs';
import { decodeProjectBundle } from '../../src/projectFile.mjs';
import { pendulum } from './fixtures/reducedModels.mjs';
import { fourBar } from './fixtures/algebraicModels.mjs';
import { controllerSource } from './fixtures/olderNodeProgramFixture.mjs';
import { generateStandaloneProgram } from '../../src/codeExport.mjs';
import { generateFmuPackage } from '../../src/fmiExport.mjs';
import { unzipSync } from 'fflate';
import { createModel, difference, parameter, product, state, sum, time } from '../../benchmarks/lib/project.mjs';
import { engineContractFlag, root, run as execute } from './fixtures/multiplyAddRounding.mjs';

import { pathToFileURL } from 'node:url';

const main = import.meta.url === pathToFileURL(process.argv[1]).href;
if (main && process.argv[2]) process.env.KONJUGATE_ENGINE_PATH = process.argv[2];
const appleSilicon = process.platform === 'darwin' && process.arch === 'arm64';
const cxx = process.env.CXX || 'c++';
const python = process.env.PYTHON || 'python3';
const work = await mkdtemp(join(tmpdir(), 'konjugateFourthReview-'));
const options = { applicationPath: root, resourcesPath: '', packaged: false, fmuDirectory: work, disabledFmuKeys: [] };
const only = (process.env.KONJUGATE_REVIEW_ONLY ?? '').split(',').filter(Boolean);
const exp = (value) => value.toExponential(1);
const valueAt = (sample, stateId) => sample.states.find((entry) => entry.stateId === stateId).value;
let built = 0;
// For a file importing these helpers (tests/engine/constraintFifthReview.mjs): this file's scratch folder removed once it is done.
export const removeReviewWork = () => rm(work, { recursive: true, force: true });

// The run's result, or { error, code } when the engine stops.
async function run(document, configuration = {}) {
    try {
        const execution = await startEngineRun(JSON.stringify(document), { pacing: { mode: 'fastest' }, ...(document.runConfigurations?.[0] ?? {}), ...configuration }, options, { onUpdate: () => {} });
        return await execution.completion;
    } catch (error) {
        return { error: error.message, code: error.runFailure?.code, arguments: error.runFailure?.arguments };
    }
}
async function samplesOf(document, configuration, label) {
    const result = await run(document, configuration);
    if (result.error) throw new assert.AssertionError({ message: `${label}: ${result.error}` });
    return result;
}
const stateIds = (document) => document.nodes.flatMap((node) => node.states.map((item) => item.id));
const rowsOf = (result, document) => result.samples.map((sample) => [sample.time, ...stateIds(document).map((id) => valueAt(sample, id))]);

// The exported program's rows at every output time: the C++ built with the engine's flags and every digit printed, the Python with repr.
export async function programRows(document, language) {
    built += 1;
    const base = join(work, `program${built}`);
    const targetTime = String(document.runConfigurations[0].targetTime);
    let source = generateStandaloneProgram(document, language);
    let ran;
    if (language === 'cpp') {
        source = source.replace('output << std::setprecision(15);', 'output << std::setprecision(17);');
        await writeFile(`${base}.cpp`, source);
        const compiled = await execute(cxx, ['-std=c++20', '-O1', engineContractFlag, `${base}.cpp`, '-o', base]);
        if (compiled.code !== 0) throw new Error(`The exported C++ program does not build: ${compiled.output.slice(0, 4000)}`);
        ran = await execute(base, ['--target-time', targetTime, '--output', `${base}.csv`]);
    } else {
        source = source.split('{value:.10g}').join('{value!r}');
        await writeFile(`${base}.py`, source);
        ran = await execute(python, [`${base}.py`, '--target-time', targetTime, '--output', `${base}.csv`]);
    }
    if (ran.code !== 0) throw new Error(`The exported ${language} program failed: ${ran.output.slice(0, 4000)}`);
    return (await readFile(`${base}.csv`, 'utf8')).trim().split('\n').slice(1).map((line) => line.split(',').map(Number));
}

// The largest gap between the engine's rows and `rows`, each column measured against its largest size, and whether every value is the same.
export function compareRows(engineRows, rows, floor = 1e-300) {
    const sizes = engineRows[0].map((_, column) => Math.max(floor, ...engineRows.map((row) => Math.abs(row[column]))));
    let worst = 0;
    let same = true;
    let first = null;
    for (const engineRow of engineRows) {
        const row = rows.find((candidate) => Math.abs(candidate[0] - engineRow[0]) <= 1e-9 * Math.max(1, Math.abs(engineRow[0])));
        if (!row) return { worst: Infinity, same: false, first: { time: engineRow[0], missing: true } };
        for (let column = 1; column < engineRow.length; column += 1) {
            if (!Object.is(row[column], engineRow[column])) {
                same = false;
                first ??= { time: engineRow[0], column, engine: engineRow[column], other: row[column] };
            }
            worst = Math.max(worst, Math.abs(row[column] - engineRow[column]) / sizes[column]);
        }
    }
    return { worst, same, first };
}
function configured(document, extra) {
    const copy = structuredClone(document);
    copy.runConfigurations[0] = { ...copy.runConfigurations[0], ...extra };
    return copy;
}

// ---- 1. A version 2 relationship program with memory as a part of a junction's balance --------------------------------------------------
// A sample-and-hold: the relationship from a clock (s' = 1) onto the junction's balance gives the value it held at the last accepted step,
// and its advance() holds s there. 0 = held - v: v follows s a step behind, never stays at the program's first memory, 0.
const holdPython = `from konjugate.v2 import Input, Memory, Output, Relationship


class Hold(Relationship):
    clock = Input()
    value = Output()
    held = Memory(0.0)

    def evaluate(self, t, x):
        return x.held

    def advance(self, step, x, m):
        m.held = x.clock
`;
const holdCpp = `#include <konjugate/sdk/v2/program.hpp>
#include <memory>
namespace k = konjugate::sdk::v2;
namespace {
class Hold final : public k::Relationship {
public:
    k::Input clock{this, "clock"};
    k::Output value{this, "value"};
    k::Memory<double> held{this, "held", 0.0};
    double evaluate(double t, const k::Inputs& x) const override { static_cast<void>(t); return x[held]; }
    void advance(const k::Step& step, const k::Inputs& x, k::MemoryWriter& m) const override { static_cast<void>(step); m[held] = x[clock]; }
};
}
std::unique_ptr<k::Program> createProgram() { return std::make_unique<Hold>(); }
`;
export function sampleAndHold(kind = 'python') {
    const model = createModel('Sample and hold onto a balance');
    const clock = model.node('Clock', { states: [['s', 'S', 0, '']] });
    const junction = model.node('Junction', { position: [3, 0, 0], states: [['v', 'Voltage', 0, '', 'algebraic'], ['q', 'Charge', 0, '']] });
    model.sourceTerm(clock, 's', 1, {});
    model.sourceTerm(junction, 'v', ['Negate', 'v'], { v: state(junction, 'v') });
    model.sourceTerm(junction, 'q', 'v', { v: state(junction, 'v') });
    const hold = model.edge('Hold', clock, junction, 'v', 's', { s: state(clock, 's') });
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
    const edge = document.edges.find((item) => item.id === hold.id);
    delete edge.equationModel;
    edge.implementation = { kind, providerApiVersion: 2, source: kind === 'cpp' ? holdCpp : holdPython,
        bindings: [{ key: 'clock', kind: 'state', nodeId: clock.id, stateId: clock.stateIds.s }], output: { role: 'target', key: 'value', stateId: junction.stateIds.v } };
    return { document, v: junction.stateIds.v, q: junction.stateIds.q };
}

async function heldPart() {
    const found = [];
    for (const method of ['nodeByNode', 'rungeKutta4', 'dormandPrince54', 'rodas5p', 'bdf']) {
        const { document, v } = sampleAndHold();
        const result = await samplesOf(document, { method, targetTime: 1, globalTimeStep: 0.1, outputInterval: 0.1, tolerance: { relative: 1e-8, absolute: 1e-10 } }, `Sample and hold under ${method}`);
        const last = result.samples.at(-1);
        // Held at the last accepted step before the sample: at least the step before's clock (0.9 at t = 1).
        assert.ok(valueAt(last, v) >= 0.85 && valueAt(last, v) <= 1 + 1e-9, `Sample and hold under ${method}: v(1) = ${valueAt(last, v)}, the program never advanced (its memory stays 0).`);
        found.push(`${method} ${valueAt(last, v).toFixed(3)}`);
    }
    // The exports advance it as the engine does: C++ to the bit (Apple silicon), Python within rounding.
    const exported = [];
    for (const [kind, language] of [['cpp', 'cpp'], ['python', 'python']]) {
        for (const method of ['nodeByNode', 'rungeKutta4', 'dormandPrince54', 'rodas5p']) {
            const document = configured(sampleAndHold(kind).document, { method, targetTime: 1, tolerance: { relative: 1e-8, absolute: 1e-10 } });
            const engineRows = rowsOf(await samplesOf(document, {}, `Sample and hold (${kind}) under ${method}`), document);
            const gap = compareRows(engineRows, await programRows(document, language));
            const bound = language === 'cpp' ? (appleSilicon ? 0 : 1e-12) : (method === 'rodas5p' ? 1e-6 : 1e-9);
            assert.ok(language === 'cpp' && appleSilicon ? gap.same : gap.worst <= bound, `Sample and hold exported as ${language} under ${method}: ${JSON.stringify(gap.first)} (${gap.worst}).`);
            exported.push(`${language} ${method} ${gap.same ? 'bitwise' : exp(gap.worst)}`);
        }
    }
    // As a Co-Simulation FMU (the C++ program's code inside), to the bit; a Model Exchange FMU refuses a program advancing after every step by
    // name (fmiExport.modelExchange.advancesEachStep), its steps being the host's. At fixed steps: under an adaptive method the FMU's host sums
    // its time step by step where the engine multiplies, a few ulps apart.
    for (const method of ['nodeByNode', 'rungeKutta4']) {
        const document = configured(sampleAndHold('cpp').document, { method, targetTime: 1, tolerance: { relative: 1e-8, absolute: 1e-10 } });
        exported.push(`${method}: ${await exportsMatch(document, `Sample and hold under ${method}`, { python: false })}`);
    }
    return `1. A version 2 relationship program with memory, a part of a junction's balance, advances at accepted steps: v(1) ${found.join(', ')}; exported ${exported.join(', ')}.`;
}


// ---- 2. A reset at a global step's start under Euler, node by node, jumping a Rate state a balance reads --------------------------------------
// A capacitor q (q' = 1 - v) whose junction voltage v is found from 0 = q - v - v^3, and a reset q = 0 once the Update u = t passes 0.25:
// it fires at the instant t = 0.26, before the nodes step, and the engine finds v again from the reset q (acceptStageValues, jump). The
// exports must too, or the next step reads the v from before the reset. With index reduction (the pendulum kicked along its rod), the kick
// is projected away before the solve.
export function resetIntoBalance() {
    const model = createModel('Reset into a balance');
    const node = model.node('Cell', { states: [['q', 'Charge', 1, ''], ['v', 'Voltage', 0, '', 'algebraic'], ['u', 'Clock', 0, '', 'update']] });
    model.sourceTerm(node, 'q', difference(1, 'v'), { v: state(node, 'v') });
    model.sourceTerm(node, 'v', difference('q', sum('v', ['Power', 'v', 3])), { q: state(node, 'q'), v: state(node, 'v') });
    model.sourceTerm(node, 'u', sum('u', 1), { u: state(node, 'u') });
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.01, outputInterval: 0.01 } });
    document.runConfigurations[0] = { ...document.runConfigurations[0], method: 'nodeByNode', globalTimeStep: 0.01, outputInterval: 0.01, targetTime: 0.5 };
    const cell = document.nodes[0];
    cell.resets = [{ id: 9101, state: 'q', stateId: node.stateIds.q, when: { latex: 'u > 25.5', mathJson: ['Greater', 'u', 25.5] }, value: { latex: '0', mathJson: 0 },
        bindings: [{ kind: 'state', stateId: node.stateIds.u, symbol: 'u' }] }];
    document.requires = [...(document.requires ?? []), 'resets'];
    return { document, q: node.stateIds.q, v: node.stateIds.v };
}
export function kickedPendulum() {
    const document = pendulum({ reset: (s) => ({ id: 9001, state: 'vx', stateId: s.vx, when: { latex: 'u > 5.5', mathJson: ['Greater', 'u', 5.5] }, value: { latex: '', mathJson: ['Add', 'vx', ['Multiply', 0.5, 'x']] },
        bindings: [{ kind: 'state', stateId: 16, symbol: 'u' }, { kind: 'state', stateId: s.vx, symbol: 'vx' }, { kind: 'state', stateId: s.x, symbol: 'x' }] }) });
    const bob = document.nodes[0];
    bob.states.push({ id: 16, name: 'Clock', symbol: 'u', initialValue: 0, unit: 's', kind: 'update' });
    bob.sourceTerms.push({ id: 35, state: 'u', expression: 'u + 1', expressionModel: { latex: 'u + 1', output: { stateId: 16 }, bindings: [{ kind: 'state', stateId: 16, symbol: 'u' }], mathJson: ['Add', 'u', 1] }, parameters: [] });
    document.requires = [...document.requires, 'resets'];
    document.runConfigurations = [{ id: 900, name: 'Run', method: 'nodeByNode', globalTimeStep: 0.01, outputInterval: 0.01, targetTime: 0.3 }];
    document.activeRunConfigurationId = 900;
    return { document };
}
const library = process.platform === 'win32' ? '.dll' : process.platform === 'darwin' ? '.dylib' : '.so';
// The engine's runFmu: the Co-Simulation FMU (FMI 2.0) stepped at its global step, every bit printed.
async function viaRunFmu(document) {
    const bytes = await generateFmuPackage(document, { modelName: 'M', engineOptions: options });
    const entries = unzipSync(new Uint8Array(bytes));
    built += 1;
    const path = join(work, `cs${built}${library}`);
    await writeFile(path, entries[Object.keys(entries).find((name) => name.startsWith('binaries/') && name.endsWith(library))]);
    const configurationPath = join(work, `cs${built}.json`);
    const output = join(work, `cs${built}.csv`);
    const runConfiguration = document.runConfigurations[0];
    await writeFile(configurationPath, JSON.stringify({ targetTime: runConfiguration.targetTime, globalTimeStep: runConfiguration.globalTimeStep, outputInterval: runConfiguration.outputInterval }));
    const xml = Buffer.from(entries['modelDescription.xml']).toString('utf8');
    const driven = await execute(await resolveEnginePath(options), ['runFmu', path, '--state-count', String(stateIds(document).length), '--configuration', configurationPath, '--output', output, '--guid', /guid="([^"]+)"/.exec(xml)[1]]);
    if (driven.code !== 0) throw new Error(`runFmu drives the FMU: ${driven.output.slice(0, 2000)}`);
    return (await readFile(output, 'utf8')).trim().split('\n').map((line) => line.split(',').map(Number)).filter((row) => Number.isFinite(row[0]));
}
// The engine's rows against the C++ program (to the bit on Apple silicon), the Python one (within `pythonBound`) and the Co-Simulation FMU
// under runFmu (to the bit); `label` names the model in a failure.
export async function exportsMatch(document, label, { pythonBound = 1e-9, fmu = true, python: withPython = true, cpp: withCpp = true, fmuBound = 0 } = {}) {
    const engineRows = rowsOf(await samplesOf(document, {}, label), document);
    const said = [];
    if (withCpp) {
        const cpp = compareRows(engineRows, await programRows(document, 'cpp'));
        assert.ok(appleSilicon ? cpp.same : cpp.worst <= 1e-12, `${label} exported as C++: ${JSON.stringify(cpp.first)} (${cpp.worst}).`);
        said.push(`C++ ${cpp.same ? 'bitwise' : exp(cpp.worst)}`);
    }
    if (withPython) {
        const py = compareRows(engineRows, await programRows(document, 'python'));
        assert.ok(py.worst <= pythonBound, `${label} exported as Python: ${JSON.stringify(py.first)} (${py.worst}).`);
        said.push(`Python ${py.same ? 'bitwise' : exp(py.worst)}`);
    }
    if (fmu) {
        const cs = compareRows(engineRows, await viaRunFmu(document));
        assert.ok(appleSilicon && !fmuBound ? cs.same : cs.worst <= Math.max(fmuBound, 1e-12), `${label} as a Co-Simulation FMU: ${JSON.stringify(cs.first)} (${cs.worst}).`);
        said.push(`Co-Simulation FMU ${cs.same ? 'bitwise' : exp(cs.worst)}`);
    }
    return said.join(', ');
}
async function resetAtStepStart() {
    const lines = [];
    const made = resetIntoBalance();
    const result = await samplesOf(made.document, {}, 'The reset into a balance');
    // At the sample after the reset (t = 0.27), v was found from q = 0 before the step: q = 0.01 (1 - v(0.26+)) with v(0.26+) = 0.
    const after = result.samples.find((sample) => Math.abs(sample.time - 0.27) < 1e-9);
    assert.ok(Math.abs(valueAt(after, made.q) - 0.01) <= 1e-12, `The reset into a balance: q(0.27) = ${valueAt(after, made.q)}, not 0.01 (the step read v from before the reset).`);
    lines.push(`the cell ${await exportsMatch(made.document, 'The reset into a balance')}`);
    lines.push(`the kicked pendulum ${await exportsMatch(kickedPendulum().document, 'The kicked pendulum', { pythonBound: 1e-8 })}`);
    return `2. A reset at a global step's start under Euler, node by node, the balance found again (and the pendulum's kick projected away) before the step: ${lines.join('; ')}.`;
}

// ---- 3. An index-1 balance whose only part reading the unknown is a program --------------------------------------------------------------
// An inductor's current i (i' = (sin t + 1 - V) / 0.1) into a junction whose voltage V is a balance: 0 = i - (V + V^3), the second part a
// version 2 program reading V. Its equation parts read only the Rate state i, but the program reads V: index 1, solved at the instant.
const conductorPython = `from konjugate.v2 import Input, Output, Relationship


class Conductor(Relationship):
    voltage = Input()
    current = Output()

    def evaluate(self, t, x):
        return -(x.voltage + x.voltage ** 3)
`;
const conductorCpp = `#include <konjugate/sdk/v2/program.hpp>
#include <memory>
namespace k = konjugate::sdk::v2;
namespace {
class Conductor final : public k::Relationship {
public:
    k::Input voltage{this, "voltage"};
    k::Output current{this, "current"};
    double evaluate(double t, const k::Inputs& x) const override { static_cast<void>(t); return -(x[voltage] + x[voltage] * x[voltage] * x[voltage]); }
};
}
std::unique_ptr<k::Program> createProgram() { return std::make_unique<Conductor>(); }
`;
export function programConductor(kind = 'python') {
    const model = createModel('Inductor into a program conductor');
    const inductor = model.node('Inductor', { states: [['i', 'Current', 0, 'A']] });
    const junction = model.node('Junction', { position: [3, 0, 0], states: [['v', 'Voltage', 0, 'V', 'algebraic']] });
    model.edge('Drive', junction, inductor, 'i', product(10, difference(sum(['Sin', 't'], 1), 'v')), { v: state(junction, 'v'), t: time });
    model.edge('Feed', inductor, junction, 'v', 'i', { i: state(inductor, 'i') });
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.01, outputInterval: 0.1 } });
    document.nodes.find((node) => node.id === junction.id).sourceTerms.push({ id: 7001, state: 'v', parameters: [], implementation: { kind, providerApiVersion: 2,
        source: kind === 'cpp' ? conductorCpp : conductorPython,
        bindings: [{ key: 'voltage', kind: 'state', nodeId: junction.id, stateId: junction.stateIds.v }], output: { key: 'current', stateId: junction.stateIds.v } } });
    return { document, i: inductor.stateIds.i, v: junction.stateIds.v };
}

async function programOnlyReader() {
    const found = [];
    for (const method of ['nodeByNode', 'rungeKutta4', 'dormandPrince54', 'rodas5p', 'bdf']) {
        const { document, i, v } = programConductor();
        const result = await samplesOf(document, { method, targetTime: 1, globalTimeStep: 0.01, outputInterval: 0.1, tolerance: { relative: 1e-8, absolute: 1e-10 } }, `0 = i - (V + V^3) under ${method}`);
        let worst = 0;
        for (const sample of result.samples) {
            const [current, voltage] = [valueAt(sample, i), valueAt(sample, v)];
            worst = Math.max(worst, Math.abs(current - voltage - voltage ** 3));
        }
        assert.ok(worst <= 1e-8, `0 = i - (V + V^3) under ${method}: off by ${worst}.`);
        found.push(`${method} ${exp(worst)}`);
    }
    const exported = [];
    for (const [kind, language] of [['cpp', 'cpp'], ['python', 'python']]) {
        for (const method of ['rungeKutta4', 'dormandPrince54']) {
            const document = configured(programConductor(kind).document, { method, targetTime: 1, tolerance: { relative: 1e-8, absolute: 1e-10 } });
            const engineRows = rowsOf(await samplesOf(document, {}, `The program conductor (${kind}) under ${method}`), document);
            const gap = compareRows(engineRows, await programRows(document, language));
            assert.ok(language === 'cpp' && appleSilicon ? gap.same : gap.worst <= 1e-9, `The program conductor exported as ${language} under ${method}: ${JSON.stringify(gap.first)} (${gap.worst}).`);
            exported.push(`${language} ${method} ${gap.same ? 'bitwise' : exp(gap.worst)}`);
        }
    }
    return `3. 0 = i - (V + V^3), V read only by a program part: solved at the instant (residual ${found.join(', ')}); exported ${exported.join(', ')}.`;
}

// ---- 4. A condition flipped by an Update at a global step, in both forms --------------------------------------------------------------------
// A ladder of twelve junctions (algebraic voltages), each with a capacitor; the first fed through 1 Ω from a source of 2 V while the Update u
// (u = t) is above 0.5 and 1 V before: a part with a condition reading an Update. At t = 0.6 the Update flips it at the global step's end: the
// sample there shows the voltages on the new branch, and the mass-matrix form, whose method carries the voltages, starts the next step from
// them and runs as the state-space form does.
export function switchedLadder(size = 12) {
    const model = createModel('Switched ladder');
    const source = model.node('Source', { states: [['u', 'U', 0, '', 'update']] });
    // u counts the global steps (u <- u + 1), so the exports read no time the engine rounds differently: past 5.5 at t = 0.6.
    model.sourceTerm(source, 'u', sum('u', 1), { u: state(source, 'u') });
    const junctions = [];
    const capacitors = [];
    for (let place = 0; place < size; ++place) {
        const junction = model.node(`J${place}`, { position: [place, 0, 0], states: [['v', 'Voltage', 0, 'V', 'algebraic']] });
        const capacitor = model.node(`C${place}`, { position: [place, 2, 0], states: [['q', 'Charge', 0, 'C']] });
        model.edge(`R${place}`, junction, capacitor, 'q', difference('a', 'b'), { a: state(junction, 'v'), b: state(capacitor, 'q') }, { twoWay: true });
        junctions.push(junction);
        capacitors.push(capacitor);
    }
    for (let place = 0; place + 1 < size; ++place) {
        model.edge(`L${place}`, junctions[place], junctions[place + 1], 'v', product(2, difference('a', 'b')), { a: state(junctions[place], 'v'), b: state(junctions[place + 1], 'v') }, { twoWay: true });
    }
    model.edge('Feed', source, junctions[0], 'v', difference(['Which', ['Greater', 'u', 5.5], 2, 'True', 1], 'v'), { u: state(source, 'u'), v: state(junctions[0], 'v') });
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
    return { document, u: source.stateIds.u, v: junctions.map((junction) => junction.stateIds.v), q: capacitors.map((capacitor) => capacitor.stateIds.q) };
}
// The junctions' residuals at a sample: the feed (on the branch the Update there takes), the links and the capacitors.
function ladderResidual(made, sample) {
    const v = made.v.map((id) => valueAt(sample, id));
    const q = made.q.map((id) => valueAt(sample, id));
    const u = valueAt(sample, made.u);
    let worst = 0;
    for (let place = 0; place < v.length; ++place) {
        let residual = -(v[place] - q[place]);
        if (place > 0) residual += 2 * (v[place - 1] - v[place]);
        if (place + 1 < v.length) residual -= 2 * (v[place] - v[place + 1]);
        if (place === 0) residual += (u > 5.5 ? 2 : 1) - v[0];
        worst = Math.max(worst, Math.abs(residual));
    }
    return worst;
}

async function updateFlip() {
    const found = [];
    for (const method of ['rodas5p', 'bdf', 'dormandPrince54', 'rungeKutta4', 'nodeByNode']) {
        const forms = ['rodas5p', 'bdf'].includes(method) ? ['stateSpace', 'massMatrix'] : ['stateSpace'];
        const runs = {};
        for (const form of forms) {
            const made = switchedLadder();
            const result = await samplesOf(made.document, { method, targetTime: 1.2, globalTimeStep: 0.1, outputInterval: 0.1, tolerance: { relative: 1e-9, absolute: 1e-11 }, constraints: { form } }, `The switched ladder under ${method} (${form})`);
            assert.equal(result.constraints?.form ?? 'stateSpace', form, `The switched ladder under ${method}: run in ${result.constraints?.form}.`);
            let worst = 0;
            for (const sample of result.samples) worst = Math.max(worst, ladderResidual(made, sample));
            assert.ok(worst <= 1e-6, `The switched ladder under ${method} (${form}): a sample's voltages off their branch by ${worst} (at the flip, t = 0.6, the Update's new branch).`);
            runs[form] = { made, result, worst };
        }
        if (runs.massMatrix) {
            const { made } = runs.stateSpace;
            let gap = 0;
            runs.stateSpace.result.samples.forEach((sample, index) => {
                for (const id of [...made.q, ...made.v]) gap = Math.max(gap, Math.abs(valueAt(sample, id) - valueAt(runs.massMatrix.result.samples[index], id)));
            });
            assert.ok(gap <= 1e-6, `The switched ladder under ${method}: the mass-matrix form ${gap} off the state-space form.`);
            found.push(`${method} ${exp(runs.stateSpace.worst)} / ${exp(runs.massMatrix.worst)} (forms ${exp(gap)} apart)`);
        } else {
            found.push(`${method} ${exp(runs.stateSpace.worst)}`);
        }
    }
    // The exports solve again after the Updates as the engine does: C++ and the Co-Simulation FMU to the bit, Python within rounding. Code
    // export writes Updates worked out once per step under Euler, node by node, only (a whole-model method is refused by name, so far), and
    // Euler latches no condition: the only twin.
    const exported = [];
    for (const [method, form] of [['nodeByNode', 'stateSpace']]) {
        const document = configured(switchedLadder().document, { method, targetTime: 1.2, tolerance: { relative: 1e-9, absolute: 1e-11 }, constraints: { form } });
        exported.push(`${method} ${form}: ${await exportsMatch(document, `The switched ladder under ${method} (${form})`, { pythonBound: ['rodas5p', 'bdf'].includes(method) ? 1e-6 : 1e-9 })}`);
    }
    return `4. A ladder of twelve junctions fed through a part whose condition reads an Update, flipped at t = 0.6: every sample on its branch (largest residual, state-space / mass-matrix: ${found.join(', ')}); exported ${exported.join('; ')}.`;
}

// ---- 5. The mass-matrix form's restart at a stored schedule's corner that flips a condition --------------------------------------------------
// A junction 0 = (p - v) - (v > 0.6 ? 10 (v - 0.6) : 0) - (v - q) / 2 tied to a capacitor q' = (v - q) / 2, p a shared parameter whose stored
// schedule steps from 0.3 to 1.5 a rounding after t = 0.5, a global step's start (so the step to 0.5 ends before it): in the mass-matrix
// form the method starts over at the corner with v found again (massMatrixRestart), on the branch the jump makes the condition take, as at
// an event (findAlgebraicStatesAtEvent), not on the branch it was latched on.
export function scheduledSwitch() {
    const model = createModel('Scheduled switch');
    const junction = model.node('Junction', { states: [['v', 'Voltage', 0, 'V', 'algebraic']] });
    const capacitor = model.node('Capacitor', { position: [3, 0, 0], states: [['q', 'Charge', 0, 'C']] });
    model.sourceTerm(junction, 'v', difference(difference('p', 'v'), ['Which', ['Greater', 'v', 0.6], product(10, sum('v', -0.6)), 'True', 0]), { v: state(junction, 'v'), p: parameter('P', 0.3, '') });
    model.edge('Resistor', junction, capacitor, 'q', product(0.5, difference('a', 'b')), { a: state(junction, 'v'), b: state(capacitor, 'q') }, { twoWay: true });
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
    document.sharedParameters = [{ id: 900, name: 'P', symbol: 'p', value: 0.3, unit: '', mode: 'constant', schedule: { interpolation: 'hold', samples: [[0, 0.3], [0.5 + 1e-12, 1.5], [2, 1.5]] } }];
    document.nodes[0].sourceTerms[0].parameters.find((item) => item.symbol === 'p').sharedParameterId = 900;
    return { document, v: junction.stateIds.v, q: capacitor.stateIds.q };
}
async function scheduleCornerRestart() {
    const lines = [];
    for (const method of ['rodas5p', 'rodas4', 'bdf']) {
        const made = scheduledSwitch();
        const document = configured(made.document, { method, targetTime: 1, tolerance: { relative: 1e-8, absolute: 1e-10 }, constraints: { form: 'massMatrix' } });
        const result = await samplesOf(document, {}, `The scheduled switch under ${method}`);
        // Every sample on its branch.
        let worst = 0;
        for (const sample of result.samples) {
            const v = valueAt(sample, made.v);
            const q = valueAt(sample, made.q);
            const p = sample.time <= 0.5 + 1e-9 ? 0.3 : 1.5;
            worst = Math.max(worst, Math.abs((p - v) - (v > 0.6 ? 10 * (v - 0.6) : 0) - (v - q) / 2));
        }
        assert.ok(worst <= 1e-6, `The scheduled switch under ${method}: a sample off its branch by ${worst}.`);
        lines.push(`${method} (residual ${exp(worst)}): ${await exportsMatch(document, `The scheduled switch under ${method} (mass-matrix form)`, { pythonBound: 1e-6, fmu: method !== 'bdf', fmuBound: 1e-9 })}`);
    }
    // (The Co-Simulation FMU's host sums its time step by step where the engine multiplies: within 1e-9, as tests/engine/constraintExport.mjs
    // says; BDF, whose step sizes those ulps move, left to the C++ program.)
    return `5. The mass-matrix form starting over at a stored schedule's corner that flips a condition, the junction found on the new branch: ${lines.join('; ')}.`;
}

// ---- 6. A schedule on a parameter only the solved level reads -------------------------------------------------------------------------------
async function exampleDocument(name) {
    return JSON.parse((await decodeProjectBundle(await readFile(join(root, 'examples', name)))).content);
}
async function sessionAdvance(document, configuration, prepare, until) {
    const session = await EngineSession.start(JSON.stringify(document), configuration, options);
    try {
        await prepare(session);
        return { reply: await session.advanceTo(until), session };
    } catch (error) {
        return { error };
    } finally {
        await session.close().catch(() => {});
    }
}
async function rampedSolvedLevel() {
    const document = await exampleDocument('sliderCrank.kjt');
    const configuration = { globalTimeStep: 0.002, outputInterval: 0.002, method: 'dormandPrince54', tolerance: { relative: 1e-9, absolute: 1e-11 } };
    // The drive torque, read only where the slider's accelerations are (the level the forces are found at): its ramp needs no rate.
    const torques = document.edges.flatMap((edge) => (edge.parameters ?? []).filter((item) => item.symbol === 'tau').map((item) => item.id));
    const ramped = await sessionAdvance(document, configuration, (session) => session.run(torques.map((id) => parameterScheduleCommand(id, { mode: 'ramp', startTime: 0, duration: 0.5, baseValue: 1, targetValue: 3 }))), 0.6);
    assert.ok(!ramped.error, `Slider Crank with a ramp on its drive torque: ${ramped.error?.message}`);
    const last = ramped.reply.samples.at(-1);
    // A ramp on a rod's length, which the position level reads (its rate is needed), is still refused, naming that rod's condition.
    const rod = structuredClone(document);
    const rodLength = rod.edges.find((edge) => edge.name === 'Connecting rod').parameters.find((item) => item.symbol === 'restLength');
    rodLength.mode = 'live';
    const refused = await sessionAdvance(rod, configuration, (session) => session.run([parameterScheduleCommand(rodLength.id, { mode: 'ramp', startTime: 0, duration: 0.5, baseValue: 0.3, targetValue: 0.32 })]), 0.6);
    assert.match(refused.error?.message ?? 'ran', /Connecting rod's length condition .*follows a schedule/, `A ramp on the connecting rod's length: ${refused.error?.message ?? 'it ran'}`);
    // And a ramp on the crank's length names the crank's, not the first reduced equation's.
    const crank = structuredClone(document);
    const crankLength = crank.edges.find((edge) => edge.name === 'Crank').parameters.find((item) => item.symbol === 'restLength');
    crankLength.mode = 'live';
    const crankRefused = await sessionAdvance(crank, configuration, (session) => session.run([parameterScheduleCommand(crankLength.id, { mode: 'ramp', startTime: 0, duration: 0.5, baseValue: 0.1, targetValue: 0.11 })]), 0.6);
    assert.match(crankRefused.error?.message ?? 'ran', /Crank's length condition .*follows a schedule/, `A ramp on the crank's length: ${crankRefused.error?.message ?? 'it ran'}`);
    return `6. Slider Crank with its drive torque ramped from 1 to 3 N m runs (t = ${last.time}); a ramp on the connecting rod's or the crank's length, which a derived level reads, is refused naming that rod.`;
}

// ---- 7. The start projection's gradient --------------------------------------------------------------------------------------------------
// The Cartesian pendulum started at (0.9, -0.6), off its 1 m rod, its positions starts near: moved onto the circle the least distance. With x's
// start tuned, the gradient of the integral of x follows the converged projection exactly (curvature included), as whole-run differences do.
async function startProjectionGradient() {
    const document = pendulum({ start: { x: 0.9, y: -0.6 }, startsNear: 'positions' });
    document.nodes[0].states.find((item) => item.symbol === 'x').tuning = { minimum: 0.5, maximum: 1.2 };
    document.nodes[0].sourceTerms.find((term) => term.id === 34).parameters[0].tuning = { minimum: 5, maximum: 15 };
    document.runConfigurations = [{ id: 99, name: 'Run', targetTime: 0.5, globalTimeStep: 0.01, outputInterval: 0.01, method: 'dormandPrince54', tolerance: { relative: 1e-10, absolute: 1e-12 } }];
    document.activeRunConfigurationId = 99;
    const objective = { expression: 'integral(x)', direction: 'minimise', targetTime: 0.5, timeStep: 0.01, variables: [{ name: 'x', kind: 'state', id: 11 }] };
    const check = await checkGradientWithEngine(JSON.stringify(document), '', { objective, points: [[0.9, 9.81], [0.7, 9.81]] }, options);
    assert.equal(check.kind, 'exact', `The start projection's gradient is ${check.kind} (${check.reason}).`);
    let worst = 0;
    for (const point of check.points) {
        assert.equal(point.unavailable, '', point.unavailable);
        const largest = Math.max(...point.finerDifferences.map(Math.abs), 1e-12);
        point.gradient.forEach((value, index) => { worst = Math.max(worst, Math.abs(value - point.finerDifferences[index]) / largest); });
    }
    assert.ok(worst <= 1e-5, `The start projection's gradient is ${worst} (relative) off central differences.`);
    // The start's projection now lands on the nearest point (weighted) to where it began, which the gradient differentiates: the exports
    // land where the engine does.
    const exported = [];
    for (const [x, y] of [[0.9, -0.6], [0.3, -1.4]]) {
        const document = pendulum({ start: { x, y }, startsNear: 'positions' });
        document.runConfigurations = [{ id: 900, name: 'Run', method: 'rungeKutta4', globalTimeStep: 0.01, outputInterval: 0.01, targetTime: 0.1 }];
        document.activeRunConfigurationId = 900;
        exported.push(`from (${x}, ${y}): ${await exportsMatch(document, `The pendulum started near from (${x}, ${y})`)}`);
    }
    return `7. The start projection's gradient (pendulum from (0.9, -0.6) and (0.7, -0.6), x's start and gravity tuned): within ${exp(worst)} of central differences; the start exported ${exported.join('; ')}.`;
}

// ---- 8. An FMU's start projection after a host sets a parameter before the first step --------------------------------------------------
// The pendulum on an ellipse, (c x)^2 + (d y)^2 = 1, its positions starting near at (0.9, -0.6). From c = d = 1, a host setting c = 2
// before the first step must get the engine's start with c = 2 in the file: (0.9, -0.6) moved onto the ellipse, not the point the
// construction's projection (onto the circle) reached moved again. From c = 1, d = 0 (x = 1 alone), a host setting c = 0 and then d = 1
// passes c = d = 0, where 0 = 1 cannot be met: not an error while the parameters are still being set, and the start (0.9, -1), x as the
// file has it.
export function ellipsePendulum({ c = 1, d = 1 } = {}) {
    const document = pendulum({ start: { x: 0.9, y: -0.6 }, startsNear: 'positions' });
    document.nodes = [document.nodes[0]];
    const rod = document.nodes[0].conditions[0];
    rod.left = { latex: '(cx)^2+(dy)^2', mathJson: ['Add', ['Power', ['Multiply', 'c', 'x'], 2], ['Power', ['Multiply', 'd', 'y'], 2]] };
    rod.right = { latex: '1', mathJson: 1 };
    rod.parameters = [{ id: 23, name: 'C', symbol: 'c', value: c, unit: '1/m', mode: 'constant' }, { id: 24, name: 'D', symbol: 'd', value: d, unit: '1/m', mode: 'constant' }];
    rod.bindings = [{ kind: 'state', stateId: 11, symbol: 'x' }, { kind: 'state', stateId: 12, symbol: 'y' },
        ...rod.parameters.map((item) => ({ kind: 'parameter', parameterId: item.id, symbol: item.symbol }))];
    document.runConfigurations = [{ id: 900, name: 'Run', method: 'rungeKutta4', globalTimeStep: 0.01, outputInterval: 0.01, targetTime: 0.05 }];
    document.activeRunConfigurationId = 900;
    return document;
}
const meFixtures = join(import.meta.dirname, 'fixtures', 'modelExchange');
export async function pythonJob(script, job, interpreter = python) {
    built += 1;
    const jobPath = join(work, `job${built}.json`);
    const outPath = join(work, `out${built}.json`);
    await writeFile(jobPath, JSON.stringify(job));
    const done = await execute(interpreter, [interpreter === python ? '-E' : '-I', script, jobPath, outPath]);
    if (done.code !== 0) throw new Error(`${script} failed: ${done.output.slice(0, 2000)}`);
    return JSON.parse(await readFile(outPath, 'utf8'));
}
async function fmuPath(bytes) {
    built += 1;
    const path = join(work, `model${built}.fmu`);
    await writeFile(path, bytes);
    return path;
}
const fmpyInterpreter = process.env.KONJUGATE_FMPY_PYTHON || python;
export const fmpyScript = async (bytes, ops) => (await pythonJob(join(meFixtures, 'fmpyModelExchangeExport.py'), { fmu: await fmuPath(bytes), tasks: [{ kind: 'script', ops }] }, fmpyInterpreter)).tasks[0].records;
async function fmuStartAfterParameters() {
    const lines = [];
    const stateNames = ['Bob.X position', 'Bob.Y position', 'Bob.X velocity', 'Bob.Y velocity'];
    for (const [label, file, sets, final] of [['c = 2', {}, [['c', 2]], { c: 2 }], ['c = 0, then d = 1', { d: 0 }, [['c', 0], ['d', 1]], { c: 0, d: 1 }]]) {
        const reference = await samplesOf(ellipsePendulum(final), {}, `The ellipse pendulum with ${label} in the file`);
        const expected = [11, 12, 13, 14].map((id) => valueAt(reference.samples[0], id));
        for (const modelExchange of [false, true]) {
            for (const fmiVersion of ['2.0', '3.0']) {
                const bytes = await generateFmuPackage(ellipsePendulum(file), { modelName: 'M', fmiVersion, modelExchange, engineOptions: options });
                const description = Buffer.from(unzipSync(new Uint8Array(bytes))['modelDescription.xml']).toString('utf8');
                const variables = [...description.matchAll(/name="([^"]+)"/g)].map((match) => match[1]);
                assert.ok(sets.every(([name]) => variables.includes(name)), `The ellipse pendulum's FMU offers ${sets.map(([name]) => name).join(' and ')}: ${variables.join(', ')}.`);
                let got;
                if (modelExchange) {
                    // In Initialization Mode, as a host sets parameters before the start.
                    const records = await fmpyScript(bytes, [{ op: 'start', init: true }, ...sets.map(([name, value]) => ({ op: 'set', name, value })),
                        { op: 'exitInit' }, { op: 'eventLoop' }, { op: 'get', names: stateNames }]);
                    const failed = records.find((record) => record?.error);
                    assert.ok(!failed, `The ellipse pendulum's Model Exchange FMU (FMI ${fmiVersion}) with ${label} set before the first step: ${failed?.error} (${JSON.stringify(records)}).`);
                    got = records.at(-1);
                } else {
                    // After initialization, before the first step (FMPy's script), each value set one call at a time.
                    let result;
                    try {
                        result = await pythonJob(join(import.meta.dirname, 'fixtures', 'constraintExport', 'fmpyCoSimulation.py'), { fmu: await fmuPath(bytes), step: 0.01, stop: 0.01, script: [...sets.map(([name, value]) => ['write', name, value]), ['read']] }, fmpyInterpreter);
                    } catch (error) {
                        throw new assert.AssertionError({ message: `The ellipse pendulum's Co-Simulation FMU (FMI ${fmiVersion}) with ${label} set before the first step: ${error.message.slice(0, 600)}` });
                    }
                    got = stateNames.map((name) => result.reads[0][result.names.indexOf(name)]);
                }
                const gap = Math.max(...got.map((value, index) => Math.abs(value - expected[index])));
                assert.ok(gap <= 1e-12, `The ellipse pendulum's ${modelExchange ? 'Model Exchange' : 'Co-Simulation'} FMU (FMI ${fmiVersion}) with ${label} set before the first step starts at ${JSON.stringify(got)}, the engine at ${JSON.stringify(expected)}.`);
                lines.push(`${label} ${modelExchange ? 'ME' : 'CS'} ${fmiVersion} ${exp(gap)}`);
            }
        }
    }
    // Left at c = d = 0, where 0 = 1 cannot be met: refused as the run starts (the Co-Simulation FMU's first step, the Model Exchange FMU's
    // leaving Initialization Mode), as the engine refuses that start.
    const refusedAt = [];
    for (const fmiVersion of ['2.0', '3.0']) {
        const cs = await generateFmuPackage(ellipsePendulum({ d: 0 }), { modelName: 'M', fmiVersion, engineOptions: options });
        const stepped = await pythonJob(join(import.meta.dirname, 'fixtures', 'constraintExport', 'fmpyCoSimulation.py'), { fmu: await fmuPath(cs), step: 0.01, stop: 0.01, script: [['write', 'c', 0], ['read'], ['step']] }, fmpyInterpreter).then(() => null, (error) => error);
        assert.ok(stepped, `The ellipse pendulum's Co-Simulation FMU (FMI ${fmiVersion}) left at c = d = 0 stepped.`);
        const me = await generateFmuPackage(ellipsePendulum({ d: 0 }), { modelName: 'M', fmiVersion, modelExchange: true, engineOptions: options });
        const records = await fmpyScript(me, [{ op: 'start', init: true }, { op: 'set', name: 'c', value: 0 }, { op: 'exitInit' }]);
        assert.ok(records[1] === 'ok' && records[2]?.error, `The ellipse pendulum's Model Exchange FMU (FMI ${fmiVersion}) left at c = d = 0: ${JSON.stringify(records)}.`);
        refusedAt.push(fmiVersion);
    }
    return `8. An FMU's start after a host sets parameters before the first step is the engine's with them in the file (moved from the file's starts, never refused part way): ${lines.join(', ')}; left where the start cannot be met, refused as the run starts (FMI ${refusedAt.join(' and ')}).`;
}

// ---- 12. A Model Exchange FMU given a new parameter in Event Mode, beside found states alone ---------------------------------------------
// The four-bar linkage (a crank driving a coupler and a rocker, whose angles are found states; two assembly modes for each crank angle): at
// t = 0.5 (the host's step there completed) a host sets the coupler's length from 3.5 m to 7.9 m in Event Mode, near where the linkage
// stops closing, so that a plain Newton step from where the angles were reaches the other assembly mode. The engine finds the angles again by the jump's damped search
// from where they were (settleIfParametersChanged, resolveConstraintsAfterJump); the FMU must too, before the host reads them, and keep
// them as the point its next solves start from.
async function modelExchangeParameterJump() {
    const lines = [];
    const made = fourBar();
    const document = configured(made.document, { method: 'rungeKutta4', targetTime: 1 });
    const couplers = document.nodes[0].conditions.flatMap((condition) => condition.parameters.filter((item) => item.symbol === 'coupler').map((item) => item.id));
    // The session's copy with the lengths live, so a session may set them.
    const live = structuredClone(document);
    for (const condition of live.nodes[0].conditions) for (const item of condition.parameters) if (item.symbol === 'coupler') Object.assign(item, { mode: 'live', control: { minimum: 0, maximum: 10, step: 0.1 } });
    const session = await EngineSession.start(JSON.stringify(live), { globalTimeStep: 0.01, outputInterval: 0.01, method: 'rungeKutta4' }, options);
    let before;
    let after;
    let index;
    try {
        before = (await session.advanceTo(0.5)).samples.at(-1);
        await session.run(couplers.map((parameterId) => ({ type: 'setParameterValue', parameterId, value: 7.9 })));
        after = (await session.advanceTo(0.51)).samples.at(-1);
        index = (id) => session.stateIds.indexOf(id);
    } finally {
        await session.close();
    }
    const beforeValues = [made.a, made.b, made.c].map((id) => before.values[index(id)]);
    const afterValues = [made.a, made.b, made.c].map((id) => after.values[index(id)]);
    // The rocker's angle moved by the change (else the check sees nothing).
    assert.ok(Math.abs(afterValues[2] - beforeValues[2]) > 0.05, `The four-bar's rocker hardly moved: ${beforeValues} -> ${afterValues}.`);
    const names = ['Linkage.Coupler angle', 'Linkage.Rocker angle'];
    // Each condition's coupler, named after its owner and condition, as the export names a symbol two conditions share (fmiCodeGen.mjs).
    const couplerNames = document.nodes[0].conditions.filter((condition) => condition.parameters.some((item) => item.symbol === 'coupler')).map((condition) => `${document.nodes[0].name}.${condition.name}.coupler`);
    const setCouplers = couplerNames.map((name) => ({ op: 'set', name, value: 7.9 }));
    for (const fmiVersion of ['2.0', '3.0']) {
        const bytes = await generateFmuPackage(document, { modelName: 'M', fmiVersion, modelExchange: true, engineOptions: options });
        // At t = 0.5 on the engine's crank angle, the angles read; the coupler set in Event Mode; then at t = 0.51 on the engine's crank angle
        // there, the angles read: found from the point the event kept, as the engine's step found them from the angles it settled.
        const records = await fmpyScript(bytes, [{ op: 'start' }, { op: 'time', value: 0.5 }, { op: 'states', values: [beforeValues[0]] }, { op: 'completed' }, { op: 'get', names },
            { op: 'enterEvent' }, ...setCouplers, { op: 'eventLoop' }, { op: 'continuous' }, { op: 'get', names },
            { op: 'time', value: 0.51 }, { op: 'states', values: [afterValues[0]] }, { op: 'get', names }]);
        const failed = records.find((record) => record?.error);
        assert.ok(!failed, `The four-bar's Model Exchange FMU (FMI ${fmiVersion}): ${failed?.error} (${JSON.stringify(records)}).`);
        const read = records[13];
        const gap = Math.max(Math.abs(read[0] - afterValues[1]), Math.abs(read[1] - afterValues[2]));
        assert.ok(gap <= 1e-9, `The four-bar's Model Exchange FMU (FMI ${fmiVersion}) after the coupler's change in Event Mode reads ${JSON.stringify(read)} at t = 0.51, the engine ${JSON.stringify(afterValues.slice(1))} (at the event: FMU ${JSON.stringify(records[10])}; before it: FMU ${JSON.stringify(records[4])}, engine ${JSON.stringify(beforeValues.slice(1))}).`);
        // The FMU state taken in Event Mode after the change, before the update, and set back once the update is done: the update after it
        // solves again (the state carries that a value was set in Event Mode, and the mode).
        const restored = await fmpyScript(bytes, [{ op: 'start' }, { op: 'time', value: 0.5 }, { op: 'states', values: [beforeValues[0]] }, { op: 'completed' },
            { op: 'enterEvent' }, ...setCouplers, { op: 'save' },
            { op: 'eventLoop' }, { op: 'continuous' }, { op: 'enterEvent' }, { op: 'load' }, { op: 'eventLoop' }, { op: 'continuous' },
            { op: 'time', value: 0.51 }, { op: 'states', values: [afterValues[0]] }, { op: 'get', names }]);
        const failedAgain = restored.find((record) => record?.error);
        assert.ok(!failedAgain, `The four-bar's Model Exchange FMU (FMI ${fmiVersion}) set back in Event Mode: ${failedAgain?.error}.`);
        const again = restored.at(-1);
        // Against the same FMU's reading without the state set back: the update solved again from the same point (not the next solve
        // taking the new length from the point kept before it, 6e-11 apart).
        const gapAgain = Math.max(Math.abs(again[0] - read[0]), Math.abs(again[1] - read[1]));
        assert.ok(gapAgain <= 1e-12, `The four-bar's Model Exchange FMU (FMI ${fmiVersion}) set back to its state taken after the change in Event Mode reads ${JSON.stringify(again)} at t = 0.51, without the state set back ${JSON.stringify(read)}.`);
        lines.push(`FMI ${fmiVersion} ${exp(gap)} (its state set back ${exp(gapAgain)})`);
    }
    return `12. A Model Exchange FMU given the four-bar's coupler length (3.5 m to 7.9 m) in Event Mode finds the angles again as the engine does (rocker ${beforeValues[2].toFixed(4)} -> ${afterValues[2].toFixed(4)} rad at t = 0.51): ${lines.join(', ')}.`;
}

// ---- Minor: a model the engine refuses, refused by the exports with the engine's own finding ------------------------------------------------
// Index five (a balance needing a fourth differentiation), a part onto a found state, a reset on an algebraic state and an unknown
// constraints.form: the exporter's error is the engine's finding (its key, engine.issue.<code>, or the export's own for the form, which the
// engine says in no finding), and the engine's validation finds the same.
export function refusedModels() {
    const small = (name, states, build) => {
        const model = createModel(name);
        const node = model.node('Node', { states });
        build(model, node);
        return model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
    };
    const indexFive = small('Index five', [['a', 'A', 0, ''], ['b', 'B', 1, ''], ['c', 'C', 0, ''], ['d', 'D', -1, ''], ['w', 'W', 0, '', 'algebraic']], (model, node) => {
        model.sourceTerm(node, 'a', 'b', { b: state(node, 'b') });
        model.sourceTerm(node, 'b', 'c', { c: state(node, 'c') });
        model.sourceTerm(node, 'c', 'd', { d: state(node, 'd') });
        model.sourceTerm(node, 'd', 'w', { w: state(node, 'w') });
        model.sourceTerm(node, 'w', difference(['Sin', 't'], 'a'), { t: time, a: state(node, 'a') });
    });
    const foundPart = small('Found with a part', [['x', 'X', 0, ''], ['y', 'Y', 0, '', 'found']], (model, node) => {
        model.sourceTerm(node, 'x', 'y', { y: state(node, 'y') });
        model.sourceTerm(node, 'y', 1, {});
        model.condition(node, 'holds', 'y', ['Sin', 't'], { y: state(node, 'y'), t: time });
    });
    const resetAlgebraic = small('Reset', [['x', 'X', 1, ''], ['w', 'W', 0, '', 'algebraic']], (model, node) => {
        model.sourceTerm(node, 'x', ['Negate', 'x'], { x: state(node, 'x') });
        model.sourceTerm(node, 'w', difference('x', 'w'), { x: state(node, 'x'), w: state(node, 'w') });
        model.reset(node, 'w', ['Greater', 't', 0.5], 0, { t: time });
    });
    const unknownForm = small('Unknown form', [['x', 'X', 1, ''], ['w', 'W', 0, '', 'algebraic']], (model, node) => {
        model.sourceTerm(node, 'x', ['Negate', 'w'], { w: state(node, 'w') });
        model.sourceTerm(node, 'w', difference('x', 'w'), { x: state(node, 'x'), w: state(node, 'w') });
    });
    return [['index five', indexFive, 'engine.issue.constraintIndexTooHigh', 'constraintIndexTooHigh', 'rodas5p', {}],
        ['a part onto a found state', foundPart, 'engine.issue.foundStateHasParts', 'foundStateHasParts', 'rodas5p', {}],
        ['a reset on an algebraic state', resetAlgebraic, 'engine.issue.resetOnAlgebraicState', 'resetOnAlgebraicState', 'nodeByNode', {}],
        ['an unknown constraints.form', unknownForm, 'codeExport.unknownConstraintForm', null, 'rodas5p', { constraints: { form: 'massMatix' } }]];
}
async function exportRefusals() {
    const lines = [];
    for (const [label, document, key, code, method, extra] of refusedModels()) {
        const configuredDocument = configured(document, { method, targetTime: 1, ...extra });
        let sentence = null;
        if (code) {
            const issues = (await validateWithEngine(JSON.stringify(configuredDocument), options)).report.issues.filter((issue) => issue.severity === 'error');
            sentence = issues.find((issue) => issue.code === code)?.message;
            assert.ok(sentence, `The engine finds ${code} in ${label}: ${issues.map((issue) => issue.code).join(', ')}.`);
        } else {
            const refused = await run(configuredDocument);
            assert.match(refused.error ?? 'ran', /constraints\.form must be/, `The engine refuses ${label}: ${refused.error ?? 'it ran'}`);
        }
        for (const language of ['cpp', 'python']) {
            let thrown = null;
            try {
                generateStandaloneProgram(configuredDocument, language);
            } catch (error) {
                thrown = error;
            }
            assert.equal(thrown?.key ?? thrown?.message ?? 'exported', key, `Exporting ${label} as ${language}: ${thrown?.message ?? 'exported'}`);
            if (sentence) assert.equal(thrown.message, sentence, `Exporting ${label} as ${language} says the engine's sentence.`);
        }
        for (const modelExchange of method === 'nodeByNode' ? [false] : [false, true]) {
            let thrown = null;
            try {
                await generateFmuPackage(configuredDocument, { modelName: 'M', modelExchange, engineOptions: options });
            } catch (error) {
                thrown = error;
            }
            if (!modelExchange || code) assert.equal(thrown?.key ?? thrown?.message ?? 'exported', key, `Exporting ${label} as a ${modelExchange ? 'Model Exchange' : 'Co-Simulation'} FMU: ${thrown?.message ?? 'exported'}`);
        }
        lines.push(`${label} (${key})`);
    }
    return `Minor. Refused by export with the engine's own finding: ${lines.join(', ')}.`;
}

// ---- 10. What the projection moves, and where it is made --------------------------------------------------------------------------------
// a. A pendulum hung from a pivot whose position is two Rate states with no rate: the pivot never moves.
function pivotedPendulum() {
    const model = createModel('Pivoted pendulum');
    const pivot = model.node('Pivot', { states: [['x', 'X', 0, 'm'], ['y', 'Y', 0, 'm']] });
    const bob = model.node('Bob', { position: [3, 0, 0], states: [['x', 'X', 1, 'm'], ['y', 'Y', 0, 'm'], ['vx', 'VX', 0, 'm/s'], ['vy', 'VY', 0, 'm/s'], ['lambda', 'Tension', 0, '', 'found']] });
    model.sourceTerm(bob, 'x', 'vx', { vx: state(bob, 'vx') });
    model.sourceTerm(bob, 'y', 'vy', { vy: state(bob, 'vy') });
    model.sourceTerm(bob, 'vx', ['Negate', product('lambda', 'x')], { lambda: state(bob, 'lambda'), x: state(bob, 'x') });
    model.sourceTerm(bob, 'vy', sum(-9.81, ['Negate', product('lambda', 'y')]), { lambda: state(bob, 'lambda'), y: state(bob, 'y') });
    const rod = model.holding('Rod', pivot, bob);
    model.condition(rod, 'length', sum(['Power', difference('tx', 'sx'), 2], ['Power', difference('ty', 'sy'), 2]), 1,
        { sx: state(pivot, 'x'), sy: state(pivot, 'y'), tx: state(bob, 'x'), ty: state(bob, 'y') });
    return { document: model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.01, outputInterval: 0.1 } }), px: pivot.stateIds.x, py: pivot.stateIds.y };
}
async function projectionMoves() {
    const lines = [];
    const failures = [];
    const sub = async (name, check) => {
        try {
            await check();
        } catch (error) {
            failures.push(`${name}. ${error.message}`);
        }
    };
    await sub('a', async () => {
    for (const method of ['dormandPrince54', 'rungeKutta4', 'nodeByNode']) {
        const made = pivotedPendulum();
        const result = await samplesOf(made.document, { method, targetTime: 2, globalTimeStep: method === 'nodeByNode' ? 1e-3 : 0.01, outputInterval: 0.1, tolerance: { relative: 1e-6, absolute: 1e-8 } }, `The pivoted pendulum under ${method}`);
        for (const sample of result.samples) {
            assert.ok(valueAt(sample, made.px) === 0 && valueAt(sample, made.py) === 0, `The pivoted pendulum under ${method}: its pivot moved to (${valueAt(sample, made.px)}, ${valueAt(sample, made.py)}) at t = ${sample.time}.`);
        }
    }
    // The exports leave it too, moving the bob as the engine does.
    const exported = [];
    for (const method of ['dormandPrince54', 'rungeKutta4']) {
        const document = configured(pivotedPendulum().document, { method, targetTime: 0.5, globalTimeStep: 0.01, outputInterval: 0.1, tolerance: { relative: 1e-6, absolute: 1e-8 } });
        exported.push(`${method}: ${await exportsMatch(document, `The pivoted pendulum under ${method}`, { fmu: method === 'rungeKutta4' })}`);
    }
    lines.push(`a. a pivot whose position has no rate stays where it is under Dormand–Prince, Runge–Kutta 4 and Euler (exported ${exported.join('; ')})`);
    });
    await sub('b', async () => {
    // b. A twin's restore replacing x with a measured value off the rod: x stays as measured, y and the speeds move.
    {
        const configuration = { globalTimeStep: 0.01, outputInterval: 0.01, method: 'dormandPrince54', tolerance: { relative: 1e-9, absolute: 1e-11 } };
        const session = await EngineSession.start(JSON.stringify(pendulum()), configuration, options);
        try {
            await session.advanceTo(0.5, { takeCheckpoints: true });
            const restored = await session.restoreCheckpoint(0.5, [{ stateId: 11, value: 0.6 }]);
            const at = (id) => restored.values[session.stateIds.indexOf(id)];
            assert.equal(at(11), 0.6, `A twin's restore: the measured x became ${at(11)}.`);
            assert.ok(Math.abs(at(11) ** 2 + at(12) ** 2 - 1) <= 1e-9, `A twin's restore: the rod is ${Math.hypot(at(11), at(12))} long.`);
        } finally {
            await session.close();
        }
    }
    lines.push('b. a twin\'s restore keeps the measured x and moves y onto the rod');
    });
    await sub('c', async () => {
    // c. A state given back to a session off the rod: projected onto it before the run goes on.
    {
        const configuration = { globalTimeStep: 0.01, outputInterval: 0.01, method: 'dormandPrince54', tolerance: { relative: 1e-9, absolute: 1e-11 } };
        const session = await EngineSession.start(JSON.stringify(pendulum()), configuration, options);
        try {
            const reply = await session.advanceTo(0.3);
            const values = [...reply.samples.at(-1).values];
            values[session.stateIds.indexOf(11)] *= 1.05;
            const restored = await session.restoreState(0.3, values);
            const at = (id) => restored.values[session.stateIds.indexOf(id)];
            assert.ok(Math.abs(Math.hypot(at(11), at(12)) - 1) <= 1e-9 && Math.abs(at(11) * at(13) + at(12) * at(14)) <= 1e-8,
                `A state given back off the rod: the rod is ${Math.hypot(at(11), at(12))} long, the speed along it ${at(11) * at(13) + at(12) * at(14)}.`);
        } finally {
            await session.close();
        }
    }
    lines.push('c. a state given back off the rod is moved onto it');
    });
    await sub('d', async () => {
    // d. Euler: a reset at a global step's start (an Update makes it true) adding a radial speed: projected away before the step, so the
    //    run is the run without the reset. The projection weighs each speed by its scale, max(1, |v|) times the constraints' tolerance,
    //    so with every speed under 1 m/s at the kick (t = 0.06) the weights are equal and the nearest point is the speed before the kick.
    {
        const withReset = (reset) => {
            const document = pendulum({ reset: reset ? (s) => ({ id: 9001, state: 'vx', stateId: s.vx, when: { latex: 'u > 0.05', mathJson: ['Greater', 'u', 0.05] }, value: { latex: '', mathJson: ['Add', 'vx', ['Multiply', 0.5, 'x']] },
                bindings: [{ kind: 'state', stateId: 16, symbol: 'u' }, { kind: 'state', stateId: s.vx, symbol: 'vx' }, { kind: 'state', stateId: s.x, symbol: 'x' }] }) : null });
            const bob = document.nodes[0];
            bob.states.push({ id: 16, name: 'Clock', symbol: 'u', initialValue: 0, unit: 's', kind: 'update' });
            bob.sourceTerms.push({ id: 35, state: 'u', expression: 't', expressionModel: { latex: 't', output: { stateId: 16 }, bindings: [{ kind: 'time', symbol: 't' }], mathJson: 't' }, parameters: [] });
            if (reset) {
                bob.resets.push({ id: 9002, state: 'vy', stateId: 14, when: { latex: 'u > 0.05', mathJson: ['Greater', 'u', 0.05] }, value: { latex: '', mathJson: ['Add', 'vy', ['Multiply', 0.5, 'y']] },
                    bindings: [{ kind: 'state', stateId: 16, symbol: 'u' }, { kind: 'state', stateId: 14, symbol: 'vy' }, { kind: 'state', stateId: 12, symbol: 'y' }] });
                document.requires = [...document.requires, 'resets'];
            }
            return document;
        };
        const configuration = { method: 'nodeByNode', targetTime: 0.6, globalTimeStep: 0.01, outputInterval: 0.05, constraints: { tolerance: 1e-10 } };
        const plain = await samplesOf(withReset(false), configuration, 'Euler without the reset');
        const reset = await samplesOf(withReset(true), configuration, 'Euler with a radial kick at a global step');
        let gap = 0;
        plain.samples.forEach((sample, index) => { for (const id of [11, 12, 13, 14]) gap = Math.max(gap, Math.abs(valueAt(sample, id) - valueAt(reset.samples[index], id))); });
        assert.ok(gap <= 1e-9, `Euler with a radial kick at a global step's start: ${gap} off the run without it (it was not projected away before the step).`);
        lines.push(`d. Euler: a radial kick at a global step's start is projected away before the step (${exp(gap)} off the run without it)`);
    }
    });
    await sub('e', async () => {
    // e. A node program in the older format giving its outputs at the start, beside a pendulum started off its rod (positions starts near):
    //    the tension found again after the start's projection, as without the program.
    {
        const document = pendulum({ start: { x: 0.9, y: -0.6 }, startsNear: 'positions' });
        const beside = structuredClone(document);
        beside.nodes.push({ id: 7, name: 'Controller', position: [0, 5, 0], appearance: document.nodes[0].appearance,
            states: [{ id: 701, name: 'Integral', symbol: 'integral', initialValue: 0, unit: '', kind: 'rate' }, { id: 702, name: 'Command', symbol: 'command', initialValue: 0, unit: '', kind: 'update' }],
            sourceTerms: [],
            implementation: { kind: 'cpp', providerApiVersion: 1, source: controllerSource,
                bindings: [{ key: 'level', kind: 'state', nodeId: 1, stateId: 11 }, { key: 'own', kind: 'state', nodeId: 7, stateId: 701 }, { key: 'gain', kind: 'parameter', sharedParameterId: 703 }],
                outputs: [{ key: 'integral', stateId: 701 }, { key: 'command', stateId: 702, setsValue: true }] } });
        beside.sharedParameters = [{ id: 703, name: 'Gain', symbol: 'gain', value: 2, unit: '', mode: 'constant' }];
        const configuration = { method: 'nodeByNode', targetTime: 0.05, globalTimeStep: 0.01, outputInterval: 0.01 };
        const alone = await samplesOf(document, configuration, 'The pendulum alone');
        const together = await samplesOf(beside, configuration, 'The pendulum beside a program giving its start outputs');
        const tension = (result) => valueAt(result.samples[0], 15);
        assert.ok(Math.abs(tension(alone) - tension(together)) <= 1e-12 * Math.abs(tension(alone)), `Beside a program giving start outputs, the start's tension is ${tension(together)}, alone ${tension(alone)}.`);
        // The Co-Simulation FMU finds it again there too (it steps the older program; the plain C++ export does not write one).
        const exported = { ...structuredClone(beside), runConfigurations: [{ id: 900, name: 'Run', ...configuration }], activeRunConfigurationId: 900 };
        const exports = await exportsMatch(exported, 'The pendulum beside a program giving its start outputs', { python: false, cpp: false });
        lines.push(`e. beside a program giving start outputs the tension is found again after the start's projection (${tension(together).toFixed(6)}; exported ${exports})`);
    }
    });
    if (failures.length) throw new assert.AssertionError({ message: failures.join(' | ') });
    return `10. ${lines.join('; ')}.`;
}

// ---- 11. A version 1 program as a part of a residual ------------------------------------------------------------------------------------
// Constant within a solve (evaluated once, at the solve's start, and adding nothing to which unknowns a residual reads); refused by name as the
// only route from a residual to its unknown.
const echoSource = `from konjugate import RelationshipDescription, RelationshipProvider, ScalarPort


class Echo(RelationshipProvider):
    def describe(self):
        return RelationshipDescription("review.echo", "Echo", [ScalarPort("x", "X", "")], ScalarPort("value", "Value", ""))

    def evaluate(self, context, inputs, outputs):
        outputs.add_gradient(0.5 * inputs["x"])
`;
const cppEchoSource = `#include <konjugate/relationshipProvider.hpp>
#include <memory>

class Echo final : public konjugate::sdk::v1::RelationshipProvider {
public:
    konjugate::sdk::v1::RelationshipDescription describe() const override {
        return {"review.echo", "Echo", {{"x", "X", ""}}, {"value", "Value", ""}};
    }
    void evaluate(const konjugate::sdk::v1::EvaluationContext& context, konjugate::sdk::v1::OutputCollector& output) override {
        output.addGradient(0.5 * context.inputs.at("x"));
    }
};

std::unique_ptr<konjugate::sdk::v1::RelationshipProvider> createRelationshipProvider() {
    return std::make_unique<Echo>();
}
`;
export function heldEcho({ alone = false, kind = 'python' } = {}) {
    const model = createModel('Held echo');
    const node = model.node('Node', { states: [['x', 'X', 0, ''], ['z', 'Z', 0, '', 'algebraic']] });
    model.sourceTerm(node, 'x', 'z', { z: state(node, 'z') });
    if (!alone) model.sourceTerm(node, 'z', difference(1, 'z'), { z: state(node, 'z') });
    else model.sourceTerm(node, 'z', 1, {});
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
    document.nodes[0].sourceTerms.push({ id: 9001, state: 'z', expression: '', implementation: { kind, providerApiVersion: 1, source: kind === 'cpp' ? cppEchoSource : echoSource,
        bindings: [{ key: 'x', kind: 'state', stateId: node.stateIds.z }], output: { key: 'value', stateId: node.stateIds.z } } });
    return { document, z: node.stateIds.z };
}
async function heldOlderProgram() {
    // 0 = 1 - z + P(z), P = z / 2 held within each solve: z_{n+1} = 1 + z_n / 2 from z = 0 (1, 1.5, 1.75, ...), not z = 2 at once.
    const lines = [];
    for (const method of ['nodeByNode', 'rungeKutta4', 'dormandPrince54']) {
        const made = heldEcho();
        const result = await samplesOf(made.document, { method, targetTime: 0.5, globalTimeStep: 0.1, outputInterval: 0.1, tolerance: { relative: 1e-6, absolute: 1e-8 } }, `A held older program under ${method}`);
        const first = valueAt(result.samples[0], made.z);
        assert.ok(Math.abs(first - 1) <= 1e-12, `A held older program under ${method}: z at the start is ${first}, not 1 + P(0) = 1 (the program was not held within the solve).`);
        lines.push(`${method} z(0) = ${first}, z(0.5) = ${valueAt(result.samples.at(-1), made.z).toFixed(4)}`);
    }
    // The exports hold it as the engine does: a Python program in the Python export, a C++ one in the C++ export and the Co-Simulation FMU.
    const exported = [];
    for (const method of ['nodeByNode', 'rungeKutta4']) {
        const document = configured(heldEcho().document, { method, targetTime: 0.5 });
        exported.push(`${method}: ${await exportsMatch(document, `A held older program under ${method}`, { cpp: false, fmu: false })}`);
        const native = configured(heldEcho({ kind: 'cpp' }).document, { method, targetTime: 0.5 });
        exported.push(`${method} (C++ program): ${await exportsMatch(native, `A held older C++ program under ${method}`, { python: false })}`);
    }
    lines.push(`exported ${exported.join('; ')}`);
    // The only route from z's residual to z: refused naming the program's owner.
    const issues = (await validateWithEngine(JSON.stringify(heldEcho({ alone: true }).document), options)).report.issues.filter((issue) => issue.severity === 'error');
    const held = issues.find((issue) => issue.code === 'constraintThroughHeldPart');
    assert.match(held?.message ?? JSON.stringify(issues), /only through 'Node's own part'/, `An older program as the only route: ${JSON.stringify(issues)}`);
    return `11. An older program's part held within each solve (${lines.join('; ')}); as the only route to its unknown, refused (constraintThroughHeldPart) naming it.`;
}

const cases = [['1', heldPart], ['2', resetAtStepStart], ['3', programOnlyReader], ['4', updateFlip], ['5', scheduleCornerRestart], ['6', rampedSolvedLevel], ['7', startProjectionGradient], ['8', fmuStartAfterParameters], ['10', projectionMoves], ['11', heldOlderProgram], ['12', modelExchangeParameterJump], ['minor', exportRefusals]];
let failed = 0;
for (const [name, check] of main ? cases : []) {
    if (only.length && !only.includes(name)) continue;
    try {
        console.log(`ok - ${await check()}`);
    } catch (error) {
        failed += 1;
        console.log(`not ok - case ${name}: ${error.message}`);
    }
}
if (main) await rm(work, { recursive: true, force: true });
if (main && failed) {
    console.log(`${failed} case(s) failed.`);
    process.exit(1);
}
