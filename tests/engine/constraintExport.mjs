/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// Algebraic states, found states and conditions in every export (docs/proposals/algebraicConstraints.md, Code export, FMU export and SSP
// export; stages 5, 6 and 7), checked against the engine and against other tools. The models: the diode clamp (a junction's voltage found at every
// instant through the diode's exponential), the acausal RLC circuit (a balance at each junction), the four-bar linkage (a closed loop's
// positions found from its conditions) and a hub whose balance reads a scheduled parameter (a corner between the global steps).
//
//   1. C++ and Python: each model exported under every method -- Euler node by node (the four-bar with three substeps too), Runge–Kutta 4
//      (with four steps to a global step too), Dormand–Prince, Tsit5, Rodas4, Rodas5P and BDF, and the stiff ones in the mass-matrix form
//      (`constraints.form`) -- the C++ program built with the engine's flags gives the engine's samples to the bit (every digit printed;
//      within 1e-12 off Apple Silicon); the Python program, which cannot round a multiply-add as C++ does, within 1e-9 of each state's
//      size for the explicit methods and 1e-6 for the stiff ones.
//   2. Co-Simulation FMU: the diode clamp under each method, driven by the engine's runFmu (FMI 2.0) and by FMPy (FMI 2.0 and 3.0), within
//      1e-9 of the engine's run (the FMU's host sums its time step by step where the engine multiplies, so the source's sine is read at
//      times a few ulps apart: not to the bit; BDF, whose step sizes those ulps move, within 1e-5), the RLC circuit, which reads no time, at fixed
//      steps to the bit; the diode added back and run as a node of
//      Konjugate within 1e-6 (FMU export's standard); a parameter changed between two steps solved first, as the engine solves at a
//      schedule's corner; the FMU state set back continuing to the bit, and a value set after it is set back or before it is taken found
//      from (0 = 2u - z, with and without a condition, under Euler, Runge–Kutta 4 and Rodas4); the junction's voltage an output.
//   3. Model Exchange FMU: the descriptions (the algebraic states outputs, completed integrator steps asked for, directional derivatives
//      offered, a derivative depending on an input read only through an algebraic state), FMPy's validate_fmu, the FMI 3.0 XSD (xmllint) and VDMCheck (KONJUGATE_VDMCHECK: the folder holding vdmcheck2-* and
//      vdmcheck3-*); the derivatives at chosen points equal to the engine's (rateProbe) to the bit; each FMU added back and imported for
//      Model Exchange under Runge–Kutta 4, Tsit5 and Rodas4 (absolute tolerance the relative one, `constraints.tolerance` 1e-10 so the solve
//      stops where the engine's does whatever the method) equal to the engine's run to the bit, but the diode and the hub under Rodas4,
//      whose time derivative the importer takes by differences of an opaque FMU while the engine has it exactly (within their tolerances);
//      the hub's schedule corner a time event whose update solves again; FMPy's CVODE (KONJUGATE_FMPY_PYTHON), fmusim's CVODE
//      (KONJUGATE_FMUSIM) and OMSimulator (KONJUGATE_OPENMODELICA_HOME, KONJUGATE_OMSIMULATOR_PYTHON) near the engine; the directional
//      derivatives equal to central differences of the FMU's derivatives, the importer's `jacobian: "check"` finding none wrong and the
//      engine's own check of its reduced Jacobian agreeing with the same differences; the FMU state set back continuing to the bit (a
//      residual's program with memory too), a parameter set before the state is taken solved from after it is set back, and a fresh
//      instance given a state taking an event update as the instance it was taken from (the indicators read carried in it).
//   4. SSP: the diode clamp, its block inside the part Konjugate builds, exported and opened again by Konjugate within 1e-9 of the engine;
//      a block across two components written as their own FMUs refused by name (sspExport.constraintAcrossComponents), and the same
//      project without that option written; a relationship outside a component adding to its algebraic state refused by the port it sets.
//   5. Beside algebraic states (fixtures/constraintExport/besideConstraints.mjs): a switched diode with a reset (a condition latched and
//      located, the block solved again after the jump and after the reset), resets chained through a found state, the diode a node
//      program, the resistor a relationship's program and the junction's source a program that is the residual's first part (parts of a
//      residual the solve differences), in C++ and in Python, a row of junctions linked by a relationship array (its members parts of the
//      residuals), and a start whose part overflows in a trial point (the step halved, not a crash in Python). C++ and Python under every method and the
//      mass-matrix form, as in 1. Co-Simulation FMUs (runFmu) within 1e-9 of the engine, BDF within 1e-4: the reset under Euler (an FMU
//      writes resets under Euler only), the rest under Euler, Runge–Kutta 4, Tsit5, Rodas4, BDF and the mass-matrix form; FMPy steps the
//      reset's FMU (FMI 2.0 and 3.0) within 1e-9. Model Exchange FMUs (FMI 2.0 and 3.0) valid by FMPy, the FMI 3.0 XSD and VDMCheck, added
//      back and imported under Runge–Kutta 4, Tsit5 and Rodas4: the chained resets to the bit, the row to the bit but under Rodas4 (its
//      source reads the time), the programs within 1e-12, the switch within 1e-8 under Runge–Kutta 4 (the importer's event location),
//      1e-12 under Tsit5 and 1e-4 under Rodas4 (as the diode's, the reset too); FMPy's Euler meets the switch's crossings and the reset.
//   6. Conditions on Rate states alone, reduced (fixtures/constraintExport/reducedAndRings.mjs; stage 7): the reduced pendulum under every
//      method and the mass-matrix form, its speeds or its positions starting near, with a reset, pushed by a relationship array, and the
//      examples cartesianPendulum.kjt and sliderCrank.kjt, the C++ to the bit, the Python as in 1 (the slider crank under Euler within 1e-8:
//      its forces carry a thousand steps of multiply-adds the Python rounds twice); a start off the derived conditions refused by both, as by
//      the engine. Co-Simulation FMUs (runFmu) to the bit at fixed steps, within 1e-9 under Adaptive and Stiff (BDF 1e-5), FMPy (FMI 2.0 and
//      3.0) within 1e-9. Model Exchange FMUs valid by FMPy, the FMI 3.0 XSD and VDMCheck, added back under Runge–Kutta 4, Tsit5 and Rodas4
//      within 1e-9 and on the rod within 1e-8, and on it under FMPy's CVODE within 1e-6. SSP: a reduced condition reaching across
//      components written as their own FMUs refused by name (sspExport.reducedAcrossComponents), written without that option.
//   7. Updates solved at once (stage 6): a node reading its own Update and a nonlinear ring beside a term reading itself, under Euler,
//      Runge–Kutta 4, Dormand–Prince and Rodas4, the C++ to the bit, the Python within 1e-12, Co-Simulation FMUs equal to the engine's (Rodas4
//      within 1e-12); rings stopped after two iterations keeping their last iterate, said once each on standard error; the Model Exchange
//      FMU valid and added back within 1e-12; a ring holding a program's part and a ring state set from outside refused by name.
//
//   node tests/engine/constraintExport.mjs [engine]

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync, zipSync } from 'fflate';
import { generateStandaloneProgram } from '../../src/codeExport.mjs';
import { describeFmu, generateFmuPackage } from '../../src/fmiExport.mjs';
import { installFmuArchive } from '../../src/fmuPackage.mjs';
import { describeInstalledFmuPorts } from '../../src/fmuDescription.mjs';
import { runWithEngine } from '../../src/engineAdapter.mjs';
import { fmiNodeFromPorts } from '../../src/nodeProgram.mjs';
import { buildSspExport } from '../../src/sspExportBuild.mjs';
import { readSspArchive } from '../../src/sspPackage.mjs';
import { importSspSystem } from '../../src/sspImport.mjs';
import { instancePorts } from '../../src/components.mjs';
import { createModel, difference, parameter, product, state, sum } from '../../benchmarks/lib/project.mjs';
import { diodeClamp, fourBar, rlcCircuit } from './fixtures/algebraicModels.mjs';
import { chainedResets, diodeNodeProgram, junctionRow, overflowingStart, resistorProgram, sourceProgram, switchedDiode } from './fixtures/constraintExport/besideConstraints.mjs';
import { mixedRings, ownCycle, reducedAtBottom, reducedBesideFixed, reducedPendulum, reducedPendulumWithReset, reducedWithRateParameter, reducedThroughArray, ringShared, ringWithProgram } from './fixtures/constraintExport/reducedAndRings.mjs';
import { decodeProjectFile } from '../../src/projectFile.mjs';
import { executionProjectDocument } from '../../src/subsystems.mjs';
import { stripEdgeGroups } from '../../src/edgeGroups.mjs';
import { engineContractFlag, root, run as execute } from './fixtures/multiplyAddRounding.mjs';
import { chainedGains } from '../sspExportCases.mjs';
import { libraryPreparer } from '../sspFixtures.mjs';

if (process.argv[2]) process.env.KONJUGATE_ENGINE_PATH = process.argv[2];
const engine = process.argv[2] ?? join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
const appleSilicon = process.platform === 'darwin' && process.arch === 'arm64';
const cxx = process.env.CXX || 'c++';
const python = process.env.PYTHON || 'python3';
const fmpyInstalled = spawnSync(python, ['-E', '-c', 'import fmpy'], { encoding: 'utf8' }).status === 0;
const cvodePython = process.env.KONJUGATE_FMPY_PYTHON ?? null;
const meFixtures = join(import.meta.dirname, 'fixtures', 'modelExchange');
const work = await mkdtemp(join(tmpdir(), 'konjugateConstraintExport-'));
const options = { applicationPath: root, resourcesPath: '', packaged: false, fmuDirectory: work, disabledFmuKeys: [] };
const lines = [];
let built = 0;
// The last exported program's standard output and error together.
let lastStderr = '';

// A hub whose balance reads a parameter following a stored schedule (a corner at 0.73 s, between the global steps of 0.1 s), ten nodes
// tied to it; `cubic` makes the balance nonlinear.
function scheduledHub({ cubic = true } = {}) {
    const model = createModel('Scheduled hub');
    const hub = model.node('A', { type: 'A', states: [['z', 'Z', 0, '', 'algebraic']] });
    for (let index = 0; index < 10; index += 1) {
        const node = model.node(`B${index}`, { type: 'B', position: [3, index, 0], states: [['x', 'X', 0, '']] });
        model.edge(`L${index}`, hub, node, 'x', difference('sz', 'tx'), { sz: state(hub, 'z'), tx: state(node, 'x') }, { twoWay: true });
    }
    model.sourceTerm(hub, 'z', difference(cubic ? sum('z', product(0.1, 'z', 'z', 'z')) : 'z', 'p'), { z: state(hub, 'z'), p: parameter('P', 1, '') });
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1, tolerance: { relative: 1e-6, absolute: 1e-8 } } });
    document.sharedParameters = [{ id: 900, name: 'P', symbol: 'p', value: 1, unit: '', mode: 'constant', schedule: { interpolation: 'hold', samples: [[0, 1], [0.73, 5], [1.93, 5]] } }];
    document.nodes[0].sourceTerms[0].parameters.find((item) => item.symbol === 'p').sharedParameterId = 900;
    return { document };
}
const withSubsteps = (made, count) => {
    for (const node of made.document.nodes) node.numerics = { ...(node.numerics ?? {}), substepsPerGlobalStep: count };
    return made;
};
// The document with its run set: the method and whatever else `extra` says.
// x' = z with 0 = 2u - z, u a parameter (`switched`: 0 = (x > -1 ? 2u : u) - z, a condition that holds throughout, so its events are
// located), for an FMU state set back around a value the host sets.
function gainModel({ switched = false } = {}) {
    const model = createModel(switched ? 'Gain with a condition' : 'Gain');
    const node = model.node('Node', { states: [['x', 'X', 0, ''], ['z', 'Z', 0, '', 'algebraic']] });
    model.sourceTerm(node, 'x', 'z', { z: state(node, 'z') });
    const gain = switched ? ['Which', ['Greater', 'x', -1], product(2, 'u'), 'True', 'u'] : product(2, 'u');
    model.sourceTerm(node, 'z', difference(gain, 'z'), { u: parameter('U', 1, ''), z: state(node, 'z'), ...(switched ? { x: state(node, 'x') } : {}) });
    return { document: model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } }) };
}

// x' = z with 0 = (1 + n) (sin t - z - z^3 / 10), the part a C++ program whose memory n counts its clock's ticks (every 10 ms): a residual
// read through memory, for a Model Exchange FMU's state set back.
const countedSource = `#include <konjugate/sdk/v2/program.hpp>
#include <cmath>
#include <memory>
namespace k = konjugate::sdk::v2;
namespace {
class Counted final : public k::Relationship {
public:
    k::Input z{this, "z"};
    k::Output part{this, "part"};
    k::Memory<double> count{this, "count", 0.0};
    k::Clock clock{this, 0.01};
    double evaluate(double t, const k::Inputs& x) const override { return (1.0 + x[count]) * (std::sin(t) - x[z] - 0.1 * x[z] * x[z] * x[z]); }
    void advance(const k::Step&, const k::Inputs& x, k::MemoryWriter& m) const override { m[count] = x[count] + 1.0; }
};
}
std::unique_ptr<k::Program> createProgram() { return std::make_unique<Counted>(); }
`;
function countedModel() {
    const model = createModel('Counted');
    const node = model.node('Node', { states: [['x', 'X', 0, ''], ['z', 'Z', 0, '', 'algebraic']] });
    model.sourceTerm(node, 'x', 'z', { z: state(node, 'z') });
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.01, outputInterval: 0.01 } });
    document.nodes[0].sourceTerms.push({ id: 7002, state: 'z', parameters: [], implementation: { kind: 'cpp', providerApiVersion: 2, source: countedSource,
        bindings: [{ key: 'z', kind: 'state', nodeId: node.id, stateId: node.stateIds.z }], output: { key: 'part', stateId: node.stateIds.z } } });
    document.runConfigurations[0] = { ...document.runConfigurations[0], method: 'rungeKutta4', targetTime: 1 };
    return document;
}

function configured(make, method, targetTime, extra = {}) {
    const { document } = make();
    document.runConfigurations[0] = { ...document.runConfigurations[0], method, targetTime, ...extra };
    return document;
}
const stateIds = (document) => document.nodes.flatMap((node) => node.states.map((item) => item.id));
const names = (document) => new Map(document.nodes.flatMap((node) => node.states.map((item) => [item.id, `${node.name}.${item.name}`])));

async function engineRun(document, configuration = {}) {
    const outcome = await runWithEngine(JSON.stringify(document), { pacing: { mode: 'fastest' }, ...(document.runConfigurations?.[0] ?? {}), ...configuration }, options);
    if (outcome.error || !outcome.result) throw new Error(String(outcome.error ?? outcome.diagnostics ?? 'no result'));
    return outcome.result;
}
const rowsOf = (result, document) => result.samples.map((sample) => [sample.time, ...stateIds(document).map((id) => sample.states.find((entry) => entry.stateId === id).value)]);

// The exported program's rows at every output time: the C++ built with the engine's flags and every digit printed, the Python with repr.
async function programRows(document, language) {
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
    lastStderr = ran.output;
    if (ran.code !== 0) throw new Error(`The exported ${language} program failed: ${ran.output.slice(0, 4000)}`);
    return (await readFile(`${base}.csv`, 'utf8')).trim().split('\n').slice(1).map((line) => line.split(',').map(Number));
}

// The largest gap between the engine's rows and `rows`, each state's measured against its largest size in the run (at least `floor`, 1e-300
// unless given), and whether every value is the same double; a row the engine has and `rows` lacks is an infinite gap.
function compareRows(engineRows, rows, floor = 1e-300) {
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

// FMPy's side of the Co-Simulation checks (fixtures/constraintExport/fmpyCoSimulation.py) and of the Model Exchange ones
// (fixtures/modelExchange/fmpyModelExchangeExport.py).
async function pythonJob(script, job, interpreter = python) {
    built += 1;
    const jobPath = join(work, `job${built}.json`);
    const outPath = join(work, `out${built}.json`);
    await writeFile(jobPath, JSON.stringify(job));
    const done = spawnSync(interpreter, [interpreter === python ? '-E' : '-I', script, jobPath, outPath], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (done.status !== 0) throw new Error(`${script} failed: ${done.error?.message ?? done.stderr}`);
    return JSON.parse(await readFile(outPath, 'utf8'));
}
async function fmuFile(bytes) {
    built += 1;
    const path = join(work, `model${built}.fmu`);
    await writeFile(path, bytes);
    return path;
}
const fmpyCs = async (bytes, job) => pythonJob(join(import.meta.dirname, 'fixtures', 'constraintExport', 'fmpyCoSimulation.py'), { fmu: await fmuFile(bytes), ...job });
const fmpyMe = async (bytes, tasks, interpreter = python) => (await pythonJob(join(meFixtures, 'fmpyModelExchangeExport.py'), { fmu: await fmuFile(bytes), tasks }, interpreter)).tasks;

// Every method: Euler node by node, Runge–Kutta 4 (with four steps to a global step too), Dormand–Prince, Tsit5, Rodas4, Rodas5P and BDF,
// and the stiff ones in the mass-matrix form.
const massMatrix = { constraints: { form: 'massMatrix' } };
const every = [['nodeByNode'], ['rungeKutta4'], ['rungeKutta4', { stepsPerGlobalStep: 4 }], ['dormandPrince54'], ['tsit5'], ['rodas4'], ['rodas5p'], ['bdf'],
    ['rodas4', massMatrix], ['rodas5p', massMatrix], ['bdf', massMatrix]];

// The FMU added back: installed, and a node running it, each FMU variable's state found by its name.
let nextId = 50000;
async function addedBack(bytes, fmuInterface) {
    const installed = await installFmuArchive(Buffer.from(bytes), { directory: work, version: '1.0.0', overwrite: true });
    const ports = await describeInstalledFmuPorts(work, installed.guid, installed.version);
    const made = fmiNodeFromPorts({ title: 'M', states: [] }, { guid: installed.guid, version: installed.version, ports, newId: () => nextId++, fmuInterface });
    const node = { id: nextId++, name: 'M', states: made.states, numerics: { substepsPerGlobalStep: 1 }, sourceTerms: [], implementation: { ...made.implementation, bindings: [], providerApiVersion: 1 } };
    const byKey = new Map([...(node.implementation.states ?? []), ...node.implementation.outputs].map((entry) => [entry.key, entry.stateId]));
    const stateOf = new Map([...(ports.outputs ?? []), ...(ports.modelExchange?.continuousStates ?? [])].map((port) => [port.name, byKey.get(port.key)]));
    const document = { format: 'konjugate', version: 1, metadata: { projectName: 'Added back' }, requires: fmuInterface === 'modelExchange' ? ['fmiModelExchange'] : [], nodes: [node], edges: [] };
    return { document, stateOf };
}
// The original's samples beside the added-back FMU's, state by state by name.
function compareAddedBack(original, again, document, back) {
    const named = names(document);
    const engineRows = original.samples.map((sample) => [sample.time, ...stateIds(document).map((id) => sample.states.find((entry) => entry.stateId === id).value)]);
    const rows = again.samples.map((sample) => [sample.time, ...stateIds(document).map((id) => sample.states.find((entry) => entry.stateId === back.stateOf.get(named.get(id)))?.value ?? NaN)]);
    return compareRows(engineRows, rows);
}

const library = process.platform === 'win32' ? '.dll' : process.platform === 'darwin' ? '.dylib' : '.so';
// The engine's runFmu: an FMI 2.0 FMU stepped at its global step, every bit printed.
const viaRunFmu = async (document) => {
    const bytes = await generateFmuPackage(document, { modelName: 'M', engineOptions: options });
    const entries = unzipSync(new Uint8Array(bytes));
    built += 1;
    const path = join(work, `cs${built}${library}`);
    await writeFile(path, entries[Object.keys(entries).find((name) => name.startsWith('binaries/') && name.endsWith(library))]);
    const configuration = join(work, `cs${built}.json`);
    const output = join(work, `cs${built}.csv`);
    const runConfiguration = document.runConfigurations[0];
    await writeFile(configuration, JSON.stringify({ targetTime: runConfiguration.targetTime, globalTimeStep: runConfiguration.globalTimeStep, outputInterval: runConfiguration.outputInterval }));
    const xml = Buffer.from(entries['modelDescription.xml']).toString('utf8');
    const driven = await execute(engine, ['runFmu', path, '--state-count', String(stateIds(document).length), '--configuration', configuration, '--output', output, '--guid', /guid="([^"]+)"/.exec(xml)[1]]);
    assert.equal(driven.code, 0, `runFmu drives the FMU: ${driven.output}`);
    return { bytes, xml, rows: (await readFile(output, 'utf8')).trim().split('\n').map((line) => line.split(',').map(Number)).filter((row) => Number.isFinite(row[0])) };
};

// An example's document (examples/<name>.kjt) as it runs, with a run of its own for configured().
async function exampleOf(name) {
    const opened = stripEdgeGroups(executionProjectDocument(JSON.parse(await decodeProjectFile(await readFile(join(root, 'examples', `${name}.kjt`))))));
    opened.runConfigurations = [{ id: 900, name: 'Run', globalTimeStep: 0.01, outputInterval: 0.1 }];
    opened.activeRunConfigurationId = 900;
    return () => ({ document: structuredClone(opened) });
}

// A Model Exchange FMU (FMI 2.0 and 3.0) of `document` and its validity: FMPy's validate_fmu, the FMI 3.0 XSD (xmllint) and VDMCheck.
async function meValidity(label, document) {
    const fmus = {};
    for (const fmiVersion of ['2.0', '3.0']) fmus[fmiVersion] = await generateFmuPackage(document, { modelName: 'M', fmiVersion, modelExchange: true, engineOptions: options });
    const said = [];
    if (fmpyInstalled) {
        for (const fmiVersion of ['2.0', '3.0']) {
            const [validation] = await fmpyMe(fmus[fmiVersion], [{ kind: 'validate' }]);
            assert.deepEqual(validation.problems, [], `${label} (FMI ${fmiVersion}): FMPy finds no problem.`);
        }
        said.push('FMPy validates both');
        const xsd = spawnSync(python, ['-E', '-c', 'import fmpy, os; print(os.path.join(os.path.dirname(fmpy.__file__), "schema", "fmi3", "fmi3ModelDescription.xsd"))'], { encoding: 'utf8' }).stdout.trim();
        if (xsd && existsSync(xsd) && spawnSync('xmllint', ['--version']).status === 0) {
            built += 1;
            const path = join(work, `description${built}.xml`);
            await writeFile(path, unzipSync(new Uint8Array(fmus['3.0']))['modelDescription.xml']);
            const done = spawnSync('xmllint', ['--noout', '--schema', xsd, path], { encoding: 'utf8' });
            assert.equal(done.status, 0, `${label}: the FMI 3.0 description validates against the XSD: ${done.stderr}`);
            said.push('valid against the FMI 3.0 XSD');
        }
    }
    if (process.env.KONJUGATE_VDMCHECK) {
        for (const fmiVersion of ['2.0', '3.0']) {
            const major = fmiVersion[0];
            const folder = readdirSync(process.env.KONJUGATE_VDMCHECK).find((entry) => entry.startsWith(`vdmcheck${major}-`) && !entry.endsWith('.zip'));
            const script = folder && readdirSync(join(process.env.KONJUGATE_VDMCHECK, folder)).map((entry) => join(process.env.KONJUGATE_VDMCHECK, folder, entry, `VDMCheck${major}.sh`)).find(existsSync);
            assert.ok(script, `VDMCheck${major}.sh in ${process.env.KONJUGATE_VDMCHECK}.`);
            const done = spawnSync('bash', [script, await fmuFile(fmus[fmiVersion])], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
            assert.match(done.stdout, /No errors found/, `${label} (FMI ${fmiVersion}): VDMCheck finds no error:\n${done.stdout}\n${done.stderr}`);
        }
        said.push('VDMCheck finds no error in either');
    } else said.push('VDMCheck skipped (KONJUGATE_VDMCHECK not set)');
    return { fmus, line: said.join(', ') };
}

try {
    // ---- 1. C++ and Python under every method ----------------------------------------------------------------------------------------
    {
        const cases = [
            ['diode clamp', diodeClamp, 0.02, every],
            ['RLC circuit', rlcCircuit, 1, every],
            ['four-bar linkage', fourBar, 0.5, every],
            ['four-bar linkage, three substeps', () => withSubsteps(fourBar(), 3), 0.5, [['nodeByNode']]],
            ['scheduled hub', scheduledHub, 1.5, [['rodas4'], ['bdf'], ['rodas4', massMatrix], ['bdf', massMatrix]]]
        ];
        let programs = 0;
        let pythonWorst = { explicit: 0, stiff: 0 };
        for (const [label, make, targetTime, methods] of cases) {
            for (const [method, extra = {}] of methods) {
                const document = configured(make, method, targetTime, extra);
                const what = `${label}, ${method}${Object.keys(extra).length ? ` ${JSON.stringify(extra)}` : ''}`;
                const engineRows = rowsOf(await engineRun(document), document);
                const cpp = compareRows(engineRows, await programRows(document, 'cpp'));
                assert.ok(appleSilicon ? cpp.same : cpp.worst <= 1e-12, `${what}: the C++ program gives the engine's samples ${appleSilicon ? 'to the bit' : 'within 1e-12'} (${JSON.stringify(cpp.first)}, ${cpp.worst}).`);
                const stiff = ['rodas4', 'rodas5p', 'bdf'].includes(method);
                const py = compareRows(engineRows, await programRows(document, 'python'));
                assert.ok(py.worst <= (stiff ? 1e-6 : 1e-9), `${what}: the Python program within ${stiff ? '1e-6' : '1e-9'} of the engine (${py.worst}, ${JSON.stringify(py.first)}).`);
                pythonWorst[stiff ? 'stiff' : 'explicit'] = Math.max(pythonWorst[stiff ? 'stiff' : 'explicit'], py.worst);
                programs += 1;
            }
        }
        lines.push(`C++ and Python: ${programs} runs (the diode clamp, the RLC circuit and the four-bar linkage under every method and the mass-matrix form, the four-bar with substeps, the scheduled hub under Rodas4 and BDF in both forms), the C++ ${appleSilicon ? 'to the bit' : 'within 1e-12'}, the Python within ${pythonWorst.explicit.toExponential(1)} (explicit) and ${pythonWorst.stiff.toExponential(1)} (stiff) of each state's size`);
    }

    // ---- 2. Co-Simulation FMU --------------------------------------------------------------------------------------------------------
    {
        let worst = 0;
        let bdfGap = 0;
        for (const [method, extra = {}] of [['nodeByNode'], ['rungeKutta4'], ['tsit5'], ['rodas4'], ['bdf'], ['rodas4', { constraints: { form: 'massMatrix' } }]]) {
            const document = configured(diodeClamp, method, 0.02, extra);
            const engineRows = rowsOf(await engineRun(document), document);
            const { rows, xml } = await viaRunFmu(document);
            const gap = compareRows(engineRows, rows);
            // BDF's step sizes follow its error estimate, which the times a few ulps apart move: its run differs at its tolerance's level.
            const bound = method === 'bdf' ? 1e-5 : 1e-9;
            assert.ok(gap.worst <= bound, `Diode clamp ${method} as a Co-Simulation FMU (runFmu): within ${bound} of the engine (${gap.worst}, ${JSON.stringify(gap.first)}).`);
            assert.match(xml, /name="Junction.Voltage" valueReference="0" causality="output" variability="continuous"/, 'The junction\'s voltage, an algebraic state, is an output.');
            if (method === 'bdf') bdfGap = gap.worst;
            else worst = Math.max(worst, gap.worst);
        }
        // The RLC circuit reads no time: at fixed steps, the engine's numbers to the bit.
        for (const method of ['nodeByNode', 'rungeKutta4']) {
            const document = configured(rlcCircuit, method, 1);
            const gap = compareRows(rowsOf(await engineRun(document), document), (await viaRunFmu(document)).rows);
            assert.ok(appleSilicon ? gap.same : gap.worst <= 1e-12, `RLC circuit ${method} as a Co-Simulation FMU: the engine's samples ${appleSilicon ? 'to the bit' : 'within 1e-12'} (${JSON.stringify(gap.first)}).`);
        }
        let fmpyLine = 'FMPy not installed: its Co-Simulation checks skipped';
        if (fmpyInstalled) {
            // FMI 2.0 and 3.0 under FMPy; a parameter changed at 5 ms, between two steps, beside the engine's run of a schedule with its corner there.
            const document = configured(diodeClamp, 'nodeByNode', 0.01);
            const scheduled = structuredClone(document);
            scheduled.sharedParameters = [{ id: 990, name: 'R', symbol: 'resistance', value: 1000, unit: 'Ω', mode: 'constant', schedule: { interpolation: 'hold', samples: [[0, 1000], [0.005, 500], [1, 500]] } }];
            scheduled.edges.find((edge) => edge.name === 'Resistor').parameters.find((item) => item.symbol === 'resistance').sharedParameterId = 990;
            const engineRows = rowsOf(await engineRun(scheduled, { outputInterval: document.runConfigurations[0].globalTimeStep }), scheduled);
            const unchanged = rowsOf(await engineRun(document, { outputInterval: document.runConfigurations[0].globalTimeStep }), document);
            let changeGap = 0;
            for (const fmiVersion of ['2.0', '3.0']) {
                const bytes = await generateFmuPackage(document, { modelName: 'M', fmiVersion, engineOptions: options });
                const ran = await fmpyCs(bytes, { step: 1e-4, stop: 0.01, changes: [{ time: 0.005, name: 'resistance', value: 500 }] });
                const rows = ran.time.map((time, index) => [time, ran.values['Junction.Voltage'][index], ran.values['Capacitor.Charge'][index]]);
                // At 5 ms itself the engine's sample is after the corner's solve, the FMU's output before the change is set.
                const gap = compareRows(engineRows.filter((row) => Math.abs(row[0] - 0.005) > 1e-9), rows);
                assert.ok(gap.worst <= 1e-9, `Diode clamp (FMI ${fmiVersion}): a resistance changed between two steps is solved first, as the engine solves at a schedule's corner (${gap.worst}, ${JSON.stringify(gap.first)}).`);
                assert.ok(compareRows(unchanged, rows).worst > 1e-3, `Diode clamp (FMI ${fmiVersion}): the change shows.`);
                changeGap = Math.max(changeGap, gap.worst);
                const restore = await fmpyCs(bytes, { step: 1e-4, stop: 0.01, restoreAt: 0.004 });
                restore.first.forEach((value, index) => assert.ok(Object.is(value, restore.second[index]), `Diode clamp (FMI ${fmiVersion}): ${restore.names[index]} continued from the FMU state set back is ${restore.second[index]}, first ${value}.`));
            }
            // A value set after the FMU state is set back, and one set before it was taken: 0 = 2u - z found from the value set (z = 4 at
            // u = 2), not kept from before it (the residual where the state was kept travels in the FMU state, not one evaluated at the
            // restore, which would read the new value with the old z and pass for the point kept); a plain restore to the bit. Under Euler,
            // Runge–Kutta 4 and Rodas4, without a condition and with one (the step then holds the conditions' latches first).
            let restoreRuns = 0;
            for (const switched of [false, true]) {
                for (const method of ['nodeByNode', 'rungeKutta4', 'rodas4']) {
                    for (const fmiVersion of ['2.0', '3.0']) {
                        const bytes = await generateFmuPackage(configured(() => gainModel({ switched }), method, 1), { modelName: 'M', fmiVersion, engineOptions: options });
                        const what = `0 = 2u - z${switched ? ' with a condition' : ''}, ${method} (FMI ${fmiVersion})`;
                        const zOf = (ran) => ran.reads.map((values) => values[ran.names.indexOf('Node.Z')]);
                        const after = zOf(await fmpyCs(bytes, { step: 0.1, stop: 1, script: [['step'], ['get'], ['step'], ['set'], ['write', 'u', 2], ['step'], ['read'], ['step'], ['read']] }));
                        assert.deepEqual(after, [4, 4], `${what}: u set to 2 after the FMU state is set back finds z = 4 (${after}).`);
                        const before = zOf(await fmpyCs(bytes, { step: 0.1, stop: 1, script: [['step'], ['write', 'u', 2], ['get'], ['step'], ['set'], ['step'], ['read'], ['step'], ['read']] }));
                        assert.deepEqual(before, [4, 4], `${what}: u set to 2 between two steps, the FMU state then taken and set back, finds z = 4 (${before}).`);
                        const plain = await fmpyCs(bytes, { step: 0.1, stop: 1, script: [['step'], ['get'], ['step'], ['step'], ['read'], ['set'], ['step'], ['step'], ['read']] });
                        plain.reads[0].forEach((value, index) => assert.ok(Object.is(value, plain.reads[1][index]), `${what}: ${plain.names[index]} continued from the FMU state set back is ${plain.reads[1][index]}, first ${value}.`));
                        restoreRuns += 3;
                    }
                }
            }
            fmpyLine = `FMPy, FMI 2.0 and 3.0: a resistance changed between two steps within ${changeGap.toExponential(1)} of the engine's run of a schedule with its corner there, the FMU state set back continuing to the bit; ${restoreRuns} runs of 0 = 2u - z with u set after the state is set back or before it is taken finding z from it, a plain restore to the bit`;
        }
        // Added back and run as a node of Konjugate, stepping by Jacobi at the FMU's step.
        const document = configured(diodeClamp, 'nodeByNode', 0.05);
        const back = await addedBack(await generateFmuPackage(document, { modelName: 'M', engineOptions: options }), 'coSimulation');
        const added = compareAddedBack(await engineRun(document), await engineRun(back.document, { ...document.runConfigurations[0], method: 'nodeByNode' }), document, back);
        assert.ok(added.worst <= 1e-6, `Diode clamp added back: within 1e-6 of the engine (${added.worst}, ${JSON.stringify(added.first)}).`);
        lines.push(`Co-Simulation FMU: the diode clamp under Euler, Runge–Kutta 4, Tsit5, Rodas4 and the mass-matrix form within ${worst.toExponential(1)} of the engine (runFmu), BDF within ${bdfGap.toExponential(1)}, the RLC circuit under Euler and Runge–Kutta 4 to the bit; added back within ${added.worst.toExponential(1)}; ${fmpyLine}`);
    }

    // ---- 3. Model Exchange FMU -------------------------------------------------------------------------------------------------------
    {
        const tight = { constraints: { tolerance: 1e-10 } };
        const models = {
            diode: { make: diodeClamp, step: 1e-4, stop: 0.02 },
            rlc: { make: rlcCircuit, step: 0.01, stop: 1 },
            fourBar: { make: fourBar, step: 0.01, stop: 0.5 },
            hub: { make: () => scheduledHub({ cubic: false }), step: 0.1, stop: 1.5 }
        };
        const fmus = {};
        for (const [name, model] of Object.entries(models)) {
            const document = configured(model.make, 'rungeKutta4', model.stop, tight);
            fmus[name] = { document };
            for (const fmiVersion of ['2.0', '3.0']) fmus[name][fmiVersion] = await generateFmuPackage(document, { modelName: 'M', fmiVersion, modelExchange: true, engineOptions: options });
        }
        // Descriptions.
        const diode2 = describeFmu(fmus.diode.document, 'M', { fmiVersion: '2.0', modelExchange: true });
        assert.match(diode2.xml, /completedIntegratorStepNotNeeded="false"/, 'The FMU keeps its solve at each completed step: FMI 2.0 asks for the call.');
        assert.match(diode2.xml, /providesDirectionalDerivative="true"/, 'Every column exact through the implicit function theorem: directional derivatives offered.');
        assert.match(diode2.xml, /name="Junction.Voltage" valueReference="\d+" causality="output" variability="continuous"/, 'The junction\'s voltage an output.');
        const diode3 = describeFmu(fmus.diode.document, 'M', { fmiVersion: '3.0', modelExchange: true });
        assert.match(diode3.xml, /needsCompletedIntegratorStep="true"/, 'FMI 3.0 asks for completed integrator steps.');
        const plain = describeFmu(configured(() => { const made = diodeClamp(); made.document.nodes[0].states[0].kind = 'rate'; return made; }, 'rungeKutta4', 0.01), 'M', { fmiVersion: '2.0', modelExchange: true });
        assert.match(plain.xml, /completedIntegratorStepNotNeeded="true"/, 'Without algebraic states the call is not needed, as before.');
        // A live parameter (an input) read only through an algebraic state, der(x) = z with 0 = p - z: der(x) depends on p.
        const through = configured(() => {
            const made = createModel('Through an algebraic state');
            const node = made.node('Node', { states: [['x', 'X', 0, ''], ['z', 'Z', 0, '', 'algebraic']] });
            made.sourceTerm(node, 'x', 'z', { z: state(node, 'z') });
            made.sourceTerm(node, 'z', difference('p', 'z'), { p: parameter('P', 1, ''), z: state(node, 'z') });
            const document = made.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
            document.nodes[0].sourceTerms[1].parameters[0].mode = 'live';
            return { document };
        }, 'rungeKutta4', 1);
        const through2 = describeFmu(through, 'M', { fmiVersion: '2.0', modelExchange: true }).xml;
        const through3 = describeFmu(through, 'M', { fmiVersion: '3.0', modelExchange: true }).xml;
        assert.match(through2, /<ScalarVariable name="p" valueReference="2" causality="input"/, 'p is an input (the third variable).');
        assert.match(through2, /<Derivatives>\s*<Unknown index="4" dependencies="3"\/>/, `FMI 2.0: der(x) depends on p, read through z: ${through2.match(/<Derivatives>[\s\S]*?<\/Derivatives>/)?.[0]}`);
        assert.match(through3, /<ContinuousStateDerivative valueReference="4" dependencies="2"\/>/, `FMI 3.0: der(x) depends on p, read through z: ${through3.match(/<ContinuousStateDerivative [^>]*>/)?.[0]}`);
        // Validators.
        let validated = 0;
        if (fmpyInstalled) {
            for (const name of Object.keys(models)) {
                for (const fmiVersion of ['2.0', '3.0']) {
                    const [validation] = await fmpyMe(fmus[name][fmiVersion], [{ kind: 'validate' }]);
                    assert.deepEqual(validation.problems, [], `${name} (FMI ${fmiVersion}): FMPy finds no problem.`);
                    validated += 1;
                }
            }
        }
        let schemaChecked = 0;
        const xsd = fmpyInstalled ? spawnSync(python, ['-E', '-c', 'import fmpy, os; print(os.path.join(os.path.dirname(fmpy.__file__), "schema", "fmi3", "fmi3ModelDescription.xsd"))'], { encoding: 'utf8' }).stdout.trim() : '';
        if (xsd && existsSync(xsd) && spawnSync('xmllint', ['--version']).status === 0) {
            for (const name of Object.keys(models)) {
                const path = join(work, `${name}.xml`);
                await writeFile(path, unzipSync(new Uint8Array(fmus[name]['3.0']))['modelDescription.xml']);
                const done = spawnSync('xmllint', ['--noout', '--schema', xsd, path], { encoding: 'utf8' });
                assert.equal(done.status, 0, `${name}: the FMI 3.0 description validates against the XSD: ${done.stderr}`);
                schemaChecked += 1;
            }
        }
        let vdmLine = 'VDMCheck skipped (KONJUGATE_VDMCHECK not set)';
        if (process.env.KONJUGATE_VDMCHECK) {
            let checked = 0;
            for (const fmiVersion of ['2.0', '3.0']) {
                const major = fmiVersion[0];
                const folder = readdirSync(process.env.KONJUGATE_VDMCHECK).find((entry) => entry.startsWith(`vdmcheck${major}-`) && !entry.endsWith('.zip'));
                const script = folder && readdirSync(join(process.env.KONJUGATE_VDMCHECK, folder)).map((entry) => join(process.env.KONJUGATE_VDMCHECK, folder, entry, `VDMCheck${major}.sh`)).find(existsSync);
                assert.ok(script, `VDMCheck${major}.sh in ${process.env.KONJUGATE_VDMCHECK}.`);
                for (const name of Object.keys(models)) {
                    const done = spawnSync('bash', [script, await fmuFile(fmus[name][fmiVersion])], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
                    assert.match(done.stdout, /No errors found/, `${name} (FMI ${fmiVersion}): VDMCheck finds no error:\n${done.stdout}\n${done.stderr}`);
                    checked += 1;
                }
            }
            vdmLine = `VDMCheck finds no error in ${checked} FMUs`;
        }
        lines.push(`Model Exchange descriptions: the algebraic states outputs, completed steps asked for, directional derivatives offered; FMPy validates ${validated}, ${schemaChecked} valid against the FMI 3.0 XSD; ${vdmLine}`);

        // The derivatives at chosen points to the bit (FMPy's FMU2Model / FMU3Model against the engine's rateProbe).
        if (fmpyInstalled) {
            let compared = 0;
            for (const name of ['diode', 'rlc', 'fourBar']) {
                const document = fmus[name].document;
                for (const fmiVersion of ['2.0', '3.0']) {
                    const description = describeFmu(document, 'M', { fmiVersion, modelExchange: true });
                    const integrated = [...description.xml.matchAll(/derivative="(\d+)"/g)].map((match) => Number(match[1]) - (fmiVersion === '3.0' ? 0 : 1));
                    const [startProbe] = await fmpyMe(fmus[name][fmiVersion], [{ kind: 'probe', points: [] }]);
                    const start = startProbe.start.slice(0, stateIds(document).length);
                    let seed = 7;
                    const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
                    // Points near the start, so each solve starts from the FMU's kept point as the engine's does.
                    const points = Array.from({ length: 6 }, () => ({ time: random() * models[name].step, states: integrated.map((index) => start[index] * (1 + 0.01 * (random() - 0.5)) + 1e-6 * (random() - 0.5)) }));
                    const [fromFmu] = await fmpyMe(fmus[name][fmiVersion], [{ kind: 'probe', points }]);
                    const output = join(work, `probe${name}${fmiVersion}.json`);
                    const enginePoints = points.map((point) => {
                        const states = [...start];
                        integrated.forEach((index, position) => { states[index] = point.states[position]; });
                        return { time: point.time, states };
                    });
                    await engineRun(document, { targetTime: models[name].step, globalTimeStep: models[name].step, outputInterval: models[name].step, method: 'rungeKutta4', rateProbe: { output, points: enginePoints } });
                    const fromEngine = JSON.parse(await readFile(output, 'utf8'));
                    points.forEach((_, at) => integrated.forEach((index, position) => {
                        assert.ok(Object.is(fromFmu.points[at].derivatives[position], fromEngine.points[at].derivatives[index]),
                            `${name} (FMI ${fmiVersion}): der of state ${index} at point ${at} is ${fromFmu.points[at].derivatives[position]} from the FMU, ${fromEngine.points[at].derivatives[index]} from the engine.`);
                        compared += 1;
                    }));
                }
            }
            lines.push(`Model Exchange right-hand side: ${compared} derivatives at chosen points, read through FMPy, equal to the engine's stage evaluation to the bit`);
        }

        // The round trip: each FMU added back, imported for Model Exchange.
        {
            let compared = 0;
            let within = 0;
            for (const [name, model] of Object.entries(models)) {
                for (const fmiVersion of ['2.0', '3.0']) {
                    const back = await addedBack(fmus[name][fmiVersion], 'modelExchange');
                    for (const method of name === 'hub' ? ['tsit5', 'rodas4'] : ['rungeKutta4', 'tsit5', 'rodas4']) {
                        const configuration = { targetTime: model.stop, globalTimeStep: model.step, outputInterval: model.step, method, tolerance: { relative: 1e-8, absolute: 1e-8 }, ...tight };
                        const gap = compareAddedBack(await engineRun(fmus[name].document, configuration), await engineRun(back.document, configuration), fmus[name].document, back);
                        // The importer takes an FMU's time derivative by differences (an FMU gives none), and a difference of two solves is the
                        // solves' own error: the diode's source and the hub's schedule make Rodas4's matrix differ in the last digits.
                        if (method === 'rodas4' && (name === 'diode' || name === 'hub')) {
                            assert.ok(gap.worst <= 1e-4, `${name} (FMI ${fmiVersion}) ${method}: within Rodas4's tolerance of the original (${gap.worst}).`);
                            within = Math.max(within, gap.worst);
                        } else {
                            assert.ok(gap.same, `${name} (FMI ${fmiVersion}) ${method}: equal to the original to the bit (${JSON.stringify(gap.first)}, ${gap.worst}).`);
                        }
                        compared += 1;
                    }
                }
            }
            // The default solve (no constraints.tolerance) under Runge–Kutta 4, where the FMU's settings are the method's.
            const document = configured(diodeClamp, 'rungeKutta4', 0.02);
            const back = await addedBack(await generateFmuPackage(document, { modelName: 'M', modelExchange: true, engineOptions: options }), 'modelExchange');
            const configuration = { method: 'rungeKutta4', tolerance: { relative: 1e-8, absolute: 1e-8 } };
            const gap = compareAddedBack(await engineRun(document, configuration), await engineRun(back.document, { ...document.runConfigurations[0], ...configuration }), document, back);
            assert.ok(gap.same, `Diode clamp, its own solve settings, Runge–Kutta 4: equal to the original to the bit (${JSON.stringify(gap.first)}).`);
            lines.push(`Model Exchange round trip: ${compared + 1} runs added back (Runge–Kutta 4, Tsit5, Rodas4; the hub's corner a time event solved again) equal to the original to the bit, but the diode and the hub under Rodas4 within ${within.toExponential(1)} (the importer differences an FMU's time derivative)`);
        }

        // Other tools: FMPy's CVODE, fmusim's CVODE, OMSimulator.
        const reference = await engineRun(configured(diodeClamp, 'tsit5', 0.02), { outputInterval: 0.005, tolerance: { relative: 1e-10, absolute: 1e-12 } });
        const referenceAt = (time, variable) => {
            const sample = reference.samples.find((entry) => Math.abs(entry.time - time) < 1e-9);
            const id = [...names(fmus.diode.document)].find(([, name]) => name === variable)[0];
            return sample?.states.find((entry) => entry.stateId === id).value;
        };
        // The other tools' CVODE holds the charge (some 1e-5 C) to an absolute tolerance of its relative one times the nominal 1, 1e-10 C a
        // step: the charge within 1e-8 C of the engine's, the voltage, which follows it through the diode, within 1e-3 V.
        const nearReference = (times, values, label) => {
            const gaps = {};
            for (const [variable, bound] of [['Junction.Voltage', 1e-3], ['Capacitor.Charge', 1e-8]]) {
                gaps[variable] = 0;
                times.forEach((time, index) => {
                    const expected = referenceAt(time, variable);
                    if (expected !== undefined) gaps[variable] = Math.max(gaps[variable], Math.abs(values[variable][index] - expected));
                });
                assert.ok(gaps[variable] <= bound, `${label}: the diode clamp's ${variable} within ${bound} of the engine's Tsit5 at 1e-10 (${gaps[variable]}).`);
            }
            return `${gaps['Junction.Voltage'].toExponential(1)} V and ${gaps['Capacitor.Charge'].toExponential(1)} C`;
        };
        const tools = [];
        if (cvodePython) {
            for (const fmiVersion of ['2.0', '3.0']) {
                const [cvode] = await fmpyMe(fmus.diode[fmiVersion], [{ kind: 'simulate', solver: 'CVode', step: 1e-5, stop: 0.02, interval: 0.005, tolerance: 1e-10 }], cvodePython);
                tools.push(`FMPy's CVODE (FMI ${fmiVersion}) within ${nearReference(cvode.time, cvode.values, `FMPy CVODE FMI ${fmiVersion}`)}`);
            }
        } else tools.push('FMPy\'s CVODE skipped (KONJUGATE_FMPY_PYTHON not set)');
        if (process.env.KONJUGATE_FMUSIM) {
            for (const fmiVersion of ['2.0', '3.0']) {
                const output = join(work, `fmusim${fmiVersion}.csv`);
                const done = spawnSync(process.env.KONJUGATE_FMUSIM, ['simulate', '--interface-type', 'me', '--solver', 'cvode', '--stop-time', '0.02', '--output-interval', '0.005', '--tolerance', '1e-10', '--set-tolerance', '--output-file', output, await fmuFile(fmus.diode[fmiVersion])], { encoding: 'utf8' });
                assert.equal(done.status, 0, `fmusim runs the diode clamp (FMI ${fmiVersion}): ${done.stderr}`);
                const [header, ...rows] = (await readFile(output, 'utf8')).trim().split('\n').map((line) => line.split(','));
                const column = (name) => header.findIndex((entry) => entry.replace(/"/g, '') === name);
                const times = rows.map((row) => Number(row[0]));
                const values = Object.fromEntries(['Junction.Voltage', 'Capacitor.Charge'].map((name) => [name, rows.map((row) => Number(row[column(name)]))]));
                tools.push(`fmusim's CVODE (FMI ${fmiVersion}) within ${nearReference(times, values, `fmusim FMI ${fmiVersion}`)}`);
            }
        } else tools.push('fmusim skipped (KONJUGATE_FMUSIM not set)');
        const openModelica = process.env.KONJUGATE_OPENMODELICA_HOME;
        if (openModelica) {
            const omc = readdirSync(join(openModelica, 'lib')).map((entry) => join(openModelica, 'lib', entry, 'omc')).find((path) => existsSync(join(path, 'OMSimulator', 'ssp.py')));
            assert.ok(omc, `No OMSimulator Python package in ${openModelica}/lib/*/omc.`);
            const files = unzipSync(new Uint8Array(fmus.diode['2.0']));
            for (const [path, bytes] of Object.entries(files)) if (path.startsWith('binaries/aarch64-darwin/')) files[path.replace('aarch64-darwin', 'darwin64')] = bytes;
            const fmuPath = join(work, 'diodeOms.fmu');
            await writeFile(fmuPath, zipSync(files));
            const out = join(work, 'oms.json');
            const done = spawnSync(process.env.KONJUGATE_OMSIMULATOR_PYTHON || 'python3', [join(meFixtures, 'omsimulatorModelExchange.py'), out, `diode=${fmuPath}:Junction.Voltage,Capacitor.Charge`],
                { encoding: 'utf8', env: { ...process.env, PYTHONPATH: omc }, maxBuffer: 64 * 1024 * 1024 });
            assert.ok(done.status === 0 && existsSync(out), `OMSimulator runs the diode clamp's FMU: ${done.stderr}`);
            const runs = JSON.parse(await readFile(out, 'utf8')).runs;
            // OMSimulator's explicit Euler at 2^-10 against Konjugate's Euler of the same FMU added back.
            const euler = runs.find((entry) => entry.solver === 'euler');
            const back = await addedBack(fmus.diode['2.0'], 'modelExchange');
            const konjugate = await engineRun(back.document, { targetTime: 2, globalTimeStep: 2 ** -10, outputInterval: 0.125, method: 'nodeByNode' });
            let eulerGap = 0;
            for (const variable of ['Junction.Voltage', 'Capacitor.Charge']) {
                konjugate.samples.forEach((sample, index) => {
                    const value = sample.states.find((entry) => entry.stateId === back.stateOf.get(variable)).value;
                    eulerGap = Math.max(eulerGap, Math.abs(value - euler.values[variable][index]) / Math.max(1e-12, Math.abs(value)));
                });
            }
            assert.ok(eulerGap <= 1e-9, `OMSimulator's Euler of the diode clamp's FMU within 1e-9 of Konjugate's Euler of it (${eulerGap}).`);
            const cvode = runs.find((entry) => entry.solver === 'cvode');
            const longReference = await engineRun(configured(diodeClamp, 'tsit5', 2), { outputInterval: 0.125, tolerance: { relative: 1e-10, absolute: 1e-12 } });
            let cvodeGap = 0;
            const voltageId = fmus.diode.document.nodes[0].states[0].id;
            longReference.samples.forEach((sample, index) => { cvodeGap = Math.max(cvodeGap, Math.abs(sample.states.find((entry) => entry.stateId === voltageId).value - cvode.values['Junction.Voltage'][index])); });
            assert.ok(cvodeGap <= 1e-3, `OMSimulator's CVODE of the diode clamp within 1e-3 V of the engine's Tsit5, its charge held to 1e-10 C a step as above (${cvodeGap}).`);
            tools.push(`OMSimulator's Euler within ${eulerGap.toExponential(1)} of Konjugate's Euler of the FMU, its CVODE within ${cvodeGap.toExponential(1)} V of the engine`);
        } else tools.push('OMSimulator skipped (KONJUGATE_OPENMODELICA_HOME not set)');
        lines.push(`other tools: ${tools.join('; ')}`);

        // Directional derivatives and the FMU state.
        if (fmpyInstalled) {
            let entries = 0;
            for (const [name, bound] of [['rlc', 1e-8], ['diode', 1e-6], ['fourBar', 1e-6]]) {
                for (const fmiVersion of ['2.0', '3.0']) {
                    const [startProbe] = await fmpyMe(fmus[name][fmiVersion], [{ kind: 'probe', points: [] }]);
                    const description = describeFmu(fmus[name].document, 'M', { fmiVersion, modelExchange: true });
                    const integrated = [...description.xml.matchAll(/derivative="(\d+)"/g)].map((match) => Number(match[1]) - (fmiVersion === '3.0' ? 0 : 1));
                    const points = [0, 1].map((k) => ({ time: k * models[name].step, states: integrated.map((index) => startProbe.start[index] * (1 + 0.001 * k)) }));
                    const [directional] = await fmpyMe(fmus[name][fmiVersion], [{ kind: 'directional', points }]);
                    for (const point of directional.points) {
                        point.columns.forEach((column, index) => column.forEach((value, row) => {
                            const difference = point.differences[index][row];
                            assert.ok(Math.abs(value - difference) <= bound * Math.max(1, Math.abs(difference)), `${name} (FMI ${fmiVersion}): d der(x${row}) / d x${index} is ${value}, by differences ${difference}.`);
                            entries += 1;
                        }));
                    }
                    const back = await addedBack(fmus[name][fmiVersion], 'modelExchange');
                    const checked = await engineRun(back.document, { targetTime: 5 * models[name].step, globalTimeStep: models[name].step, outputInterval: models[name].step, method: 'rodas4', jacobian: 'check', tolerance: { relative: 1e-8, absolute: 1e-8 } });
                    const [own] = checked.modelExchangeDerivatives ?? [];
                    assert.ok(own && own.differenced === false && own.failed === false, `${name} (FMI ${fmiVersion}): the importer takes the FMU's directional derivatives, agreeing with its differences: ${JSON.stringify(own)}`);
                }
                // The engine's own reduced Jacobian checked against differences of the same derivatives (which the FMU gives to the bit, above).
                const original = await engineRun(fmus[name].document, { targetTime: 5 * models[name].step, globalTimeStep: models[name].step, outputInterval: models[name].step, method: 'rodas4', jacobian: 'check', tolerance: { relative: 1e-8, absolute: 1e-8 } });
                assert.ok(original.integration.jacobianCheck && original.integration.jacobianCheck.largestDifference <= 1e-5, `${name}: the engine's reduced Jacobian agrees with differences: ${JSON.stringify(original.integration.jacobianCheck)}`);
            }
            for (const fmiVersion of ['2.0', '3.0']) {
                const [restore] = await fmpyMe(fmus.diode[fmiVersion], [{ kind: 'restore', step: 1e-5, stop: 0.004, at: 0.002 }]);
                restore.first.forEach((value, index) => assert.ok(Object.is(value, restore.second[index]), `Diode clamp (FMI ${fmiVersion}): state ${index} continued from the FMU state is ${restore.second[index]}, first ${value}.`));
            }
            // The FMU state carries each block's residual where it was kept, so a parameter set after that point, then the state taken and
            // set back, is solved from (0 = 2u - z: z = 4 at u = 2, not the 2 kept); a residual part a program with memory, the state set back
            // continuing to the bit (the point kept again once the memory is back); and the indicators the host read, so a fresh instance
            // given the state takes an event update as the instance it was taken from (x read at -2, then put a rounding past the switch).
            for (const fmiVersion of ['2.0', '3.0']) {
                for (const switched of [false, true]) {
                    const bytes = await generateFmuPackage(configured(() => gainModel({ switched }), 'rungeKutta4', 1), { modelName: 'M', fmiVersion, modelExchange: true, engineOptions: options });
                    const [script] = await fmpyMe(bytes, [{ kind: 'script', ops: [{ op: 'start' }, { op: 'set', name: 'u', value: 2 }, { op: 'save' }, { op: 'load' }, { op: 'get', names: ['Node.Z'] }, { op: 'derivatives' }] }]);
                    assert.deepEqual([script.records[4][0], script.records[5][0]], [4, 4], `0 = 2u - z${switched ? ' with a condition' : ''} (FMI ${fmiVersion}): u set to 2, the state taken and set back, finds z = 4: ${JSON.stringify(script.records.slice(3))}.`);
                    if (!switched) continue;
                    const [first] = await fmpyMe(bytes, [{ kind: 'script', ops: [{ op: 'start' }, { op: 'time', value: 0.05 }, { op: 'states', values: [-2] }, { op: 'indicators' }, { op: 'states', values: [-1 + 1e-12] }, { op: 'save' },
                        { op: 'enterEvent' }, { op: 'eventLoop' }, { op: 'get', names: ['Node.Z'] }] }]);
                    const [fresh] = await fmpyMe(bytes, [{ kind: 'script', ops: [{ op: 'start' }, { op: 'load', hex: first.records[5] }, { op: 'enterEvent' }, { op: 'eventLoop' }, { op: 'get', names: ['Node.Z'] }] }]);
                    assert.ok(Object.is(first.records.at(-1)[0], fresh.records.at(-1)[0]), `0 = (x > -1 ? 2u : u) - z (FMI ${fmiVersion}): a fresh instance given the state takes the event update as the instance (z = ${fresh.records.at(-1)[0]}, ${first.records.at(-1)[0]}).`);
                }
                const counted = await generateFmuPackage(countedModel(), { modelName: 'M', fmiVersion, modelExchange: true, engineOptions: options });
                for (const serialize of [false, true]) {
                    const [restore] = await fmpyMe(counted, [{ kind: 'restore', solver: 'Euler', step: 1e-3, stop: 0.2, at: 0.05, serialize }]);
                    restore.first.forEach((value, index) => assert.ok(Object.is(value, restore.second[index]), `A residual's program with memory (FMI ${fmiVersion}${serialize ? ', serialized' : ''}): state ${index} continued from the FMU state is ${restore.second[index]}, first ${value}.`));
                }
            }
            lines.push(`directional derivatives: ${entries} entries equal to central differences of the FMU's derivatives (1e-8 linear, 1e-6 otherwise), the importer's jacobian "check" and the engine's check of its reduced Jacobian agreeing; the Model Exchange FMU state set back continuing to the bit (a residual's program with memory too), a parameter set before it is taken solved from, and a fresh instance given it taking an event update as the instance`);
        }
    }

    // ---- 4. SSP ----------------------------------------------------------------------------------------------------------------------
    {
        const document = configured(diodeClamp, 'nodeByNode', 0.02);
        const { plan, bytes } = await buildSspExport(structuredClone(document), { fmuDirectory: work, engineOptions: options, name: 'Diode clamp' });
        assert.deepEqual(plan.problems, []);
        assert.deepEqual(plan.konjugateParts.map((part) => part.path), ['resources/DiodeClamp.fmu'], 'The block lies inside the one FMU Konjugate builds.');
        const opened = await importSspSystem(readSspArchive(bytes, { fileName: 'Diode clamp.ssp' }), { prepareFmu: libraryPreparer(work, { engine }) });
        const again = await engineRun(opened.document, { ...document.runConfigurations[0] });
        const engineRows = rowsOf(await engineRun(document), document);
        const named = names(document);
        const byName = new Map(opened.document.nodes.flatMap((node) => node.states.map((item) => [item.name, item.id])));
        const rows = again.samples.map((sample) => [sample.time, ...stateIds(document).map((id) => sample.states.find((entry) => entry.stateId === byName.get(named.get(id)))?.value ?? NaN)]);
        const gap = compareRows(engineRows, rows);
        assert.ok(gap.worst <= 1e-9, `The diode clamp's SSP opened again by Konjugate: within 1e-9 of the engine (${gap.worst}, ${JSON.stringify(gap.first)}).`);
        // A block across two components written as their own FMUs.
        const { document: gains, instances } = chainedGains();
        const y = instancePorts(gains, instances.GainB).find((port) => port.declared && port.name === 'y');
        for (const definition of gains.subsystemDefinitions) for (const node of definition.document.nodes) for (const item of node.states) if (item.symbol === 'y') item.kind = 'algebraic';
        for (const node of gains.nodes) for (const item of node.states) if (node.subsystemId != null && item.symbol === 'y') item.kind = 'algebraic';
        gains.nodes.find((node) => node.id === 1005).states[0].kind = 'algebraic';
        gains.edges.push({
            id: 2004, name: 'Back', source: { nodeId: 1005, stateId: 1006 }, target: { nodeId: y.nodeId, stateId: y.stateId }, directionality: 'directed', equation: '-w',
            equationModel: { latex: '-w', output: { role: 'target', stateId: y.stateId }, bindings: [{ kind: 'state', role: 'source', nodeId: 1005, stateId: 1006, symbol: 'w' }], mathJson: ['Negate', 'w'] }, parameters: []
        });
        await assert.rejects(buildSspExport(structuredClone(gains), { fmuDirectory: work, engineOptions: options, name: 'Chained gains', componentFmus: true }), (error) => {
            assert.ok(error.problems.some((problem) => problem.key === 'sspExport.constraintAcrossComponents' && problem.values.components === 'ChainedGains, GainB'), JSON.stringify(error.problems));
            return true;
        });
        // The same with the Sink's state left a rate: the block is GainB's y alone, inside GainB, but the relationship "Back" outside it adds
        // to y's balance. GainB's own FMU would lack that part; the export refuses it by the port it sets from outside (any part, or a
        // condition's switched part, reaching a component's state from outside arrives through such a port).
        gains.nodes.find((node) => node.id === 1005).states[0].kind = 'rate';
        await assert.rejects(buildSspExport(structuredClone(gains), { fmuDirectory: work, engineOptions: options, name: 'Chained gains', componentFmus: true }), (error) => {
            assert.ok(error.problems.some((problem) => problem.key === 'sspExport.problem.konjugatePart' && problem.values.problem.includes('GainB.y')), JSON.stringify(error.problems));
            return true;
        });
        lines.push(`SSP: the diode clamp's block solved inside the FMU Konjugate builds, the package opened again within ${gap.worst.toExponential(1)} of the engine; a block across two components written as their own FMUs refused by name, and a part from outside a component onto its algebraic state refused by the port`);
    }
    // ---- 5. Events, programs and a relationship array beside algebraic states ---------------------------------------------------------
    {
        // C++ and Python under every method: a program model in its own language (a C++ program is not written into Python, nor the other
        // way round).
        const cases = [
            ['switched diode with a reset', () => switchedDiode({ reset: true }), 0.02, ['cpp', 'python']],
            ['chained resets', chainedResets, 3, ['cpp', 'python']],
            ['diode as a C++ node program', () => diodeNodeProgram('cpp'), 0.02, ['cpp']],
            ['diode as a Python node program', () => diodeNodeProgram('python'), 0.02, ['python']],
            ['resistor as a C++ relationship program', () => resistorProgram('cpp'), 0.02, ['cpp']],
            ['resistor as a Python relationship program', () => resistorProgram('python'), 0.02, ['python']],
            ['source as a C++ program, the junction\'s first part', () => sourceProgram('cpp'), 0.02, ['cpp']],
            ['source as a Python program, the junction\'s first part', () => sourceProgram('python'), 0.02, ['python']],
            ['junction row', junctionRow, 1, ['cpp', 'python']],
            ['overflowing start', overflowingStart, 1, ['cpp', 'python']]
        ];
        let programs = 0;
        const pythonWorst = { explicit: 0, stiff: 0 };
        for (const [label, make, targetTime, languages] of cases) {
            for (const [method, extra = {}] of every) {
                const document = configured(make, method, targetTime, extra);
                const what = `${label}, ${method}${Object.keys(extra).length ? ` ${JSON.stringify(extra)}` : ''}`;
                const engineRows = rowsOf(await engineRun(document), document);
                if (languages.includes('cpp')) {
                    const cpp = compareRows(engineRows, await programRows(document, 'cpp'));
                    assert.ok(appleSilicon ? cpp.same : cpp.worst <= 1e-12, `${what}: the C++ program gives the engine's samples ${appleSilicon ? 'to the bit' : 'within 1e-12'} (${JSON.stringify(cpp.first)}, ${cpp.worst}).`);
                    programs += 1;
                }
                if (languages.includes('python')) {
                    const stiff = ['rodas4', 'rodas5p', 'bdf'].includes(method);
                    const py = compareRows(engineRows, await programRows(document, 'python'));
                    assert.ok(py.worst <= (stiff ? 1e-6 : 1e-9), `${what}: the Python program within ${stiff ? '1e-6' : '1e-9'} of the engine (${py.worst}, ${JSON.stringify(py.first)}).`);
                    pythonWorst[stiff ? 'stiff' : 'explicit'] = Math.max(pythonWorst[stiff ? 'stiff' : 'explicit'], py.worst);
                    programs += 1;
                }
            }
        }
        lines.push(`beside algebraic states, C++ and Python: ${programs} runs (a switched diode with a reset, resets chained through a found state, the diode a node program, the resistor a relationship's program and the source a program ahead of the junction's equations in C++ and in Python, a junction row linked by a relationship array, a start whose first Newton step overflows e^z (halved, in Python as in C++), each under every method and the mass-matrix form), the C++ ${appleSilicon ? 'to the bit' : 'within 1e-12'}, the Python within ${pythonWorst.explicit.toExponential(1)} (explicit) and ${pythonWorst.stiff.toExponential(1)} (stiff)`);

        // Co-Simulation FMU (runFmu): the reset under Euler (an FMU writes resets under Euler only, as before), the switch alone and the
        // programs and the array under each method; within 1e-9 of the engine (the host sums its time), BDF within 1e-4 (its step sizes
        // follow those ulps).
        let csWorst = 0;
        let csBdf = 0;
        const csCases = [
            ['switched diode with a reset', () => switchedDiode({ reset: true }), 0.02, [['nodeByNode']]],
            ...[['switched diode', () => switchedDiode()], ['diode as a node program', () => diodeNodeProgram('cpp')], ['resistor as a relationship program', () => resistorProgram('cpp')], ['source as a program before equations', () => sourceProgram('cpp')], ['junction row', junctionRow]]
                .map(([label, make]) => [label, make, label === 'junction row' ? 1 : 0.02, [['nodeByNode'], ['rungeKutta4'], ['tsit5'], ['rodas4'], ['bdf'], ['rodas4', massMatrix]]])
        ];
        let csRuns = 0;
        for (const [label, make, targetTime, methods] of csCases) {
            for (const [method, extra = {}] of methods) {
                const document = configured(make, method, targetTime, extra);
                const gap = compareRows(rowsOf(await engineRun(document), document), (await viaRunFmu(document)).rows);
                const bound = method === 'bdf' ? 1e-4 : 1e-9;
                assert.ok(gap.worst <= bound, `${label} ${method}${Object.keys(extra).length ? ' (mass-matrix form)' : ''} as a Co-Simulation FMU: within ${bound} of the engine (${gap.worst}, ${JSON.stringify(gap.first)}).`);
                if (method === 'bdf') csBdf = Math.max(csBdf, gap.worst);
                else csWorst = Math.max(csWorst, gap.worst);
                csRuns += 1;
            }
        }
        let csFmpy = 'FMPy not installed: its Co-Simulation run skipped';
        if (fmpyInstalled) {
            const document = configured(() => switchedDiode({ reset: true }), 'nodeByNode', 0.02);
            const engineRows = rowsOf(await engineRun(document, { outputInterval: document.runConfigurations[0].globalTimeStep }), document);
            let gapFmpy = 0;
            for (const fmiVersion of ['2.0', '3.0']) {
                const ran = await fmpyCs(await generateFmuPackage(document, { modelName: 'M', fmiVersion, engineOptions: options }), { step: 1e-4, stop: 0.02, changes: [] });
                const rows = ran.time.map((time, index) => [time, ran.values['Junction.Voltage'][index], ran.values['Capacitor.Charge'][index]]);
                const gap = compareRows(engineRows, rows);
                assert.ok(gap.worst <= 1e-9, `Switched diode with a reset (FMI ${fmiVersion}, FMPy): within 1e-9 of the engine (${gap.worst}, ${JSON.stringify(gap.first)}).`);
                gapFmpy = Math.max(gapFmpy, gap.worst);
            }
            csFmpy = `FMPy (FMI 2.0 and 3.0) steps the switched diode with a reset within ${gapFmpy.toExponential(1)} of the engine`;
        }
        lines.push(`beside algebraic states, Co-Simulation FMU: ${csRuns} runs (the reset under Euler; the switch, the programs and the array under Euler, Runge–Kutta 4, Tsit5, Rodas4, BDF and the mass-matrix form) within ${csWorst.toExponential(1)} of the engine, BDF within ${csBdf.toExponential(1)}; ${csFmpy}`);

        // Model Exchange FMU: each FMU (FMI 2.0 and 3.0) validated, then added back and imported under Runge–Kutta 4, Tsit5 and Rodas4. The
        // bound for each method (0: to the bit): where the importer locates a crossing of the switch the FMU's indicators give, its event
        // time is the location's, a step's error apart from the engine's; a program's part is differenced, so its solve's last digits move
        // with where the solve starts; under Rodas4 the importer differences an FMU's time derivative where a source reads the time (as for
        // the diode above). The switched diode with its reset under Rodas4 meets a switch whose two branches' values are within the solve's
        // accuracy of the switch at 9.47 ms (each branch's turning the condition to the other), kept on the event's branch.
        const tight = { constraints: { tolerance: 1e-10 } };
        const meCases = [
            ['switched diode with a reset', () => switchedDiode({ reset: true }), 1e-4, 0.02, { rungeKutta4: 1e-8, tsit5: 1e-12, rodas4: 1e-4 }],
            ['switched diode', () => switchedDiode(), 1e-4, 0.02, { rungeKutta4: 1e-8, tsit5: 1e-12, rodas4: 1e-4 }],
            ['chained resets', chainedResets, 0.05, 3, { rungeKutta4: 0, tsit5: 0, rodas4: 0 }],
            ['diode as a node program', () => diodeNodeProgram('cpp'), 1e-4, 0.02, { rungeKutta4: 1e-12, tsit5: 1e-12, rodas4: 1e-12 }],
            ['resistor as a relationship program', () => resistorProgram('cpp'), 1e-4, 0.02, { rungeKutta4: 1e-12, tsit5: 1e-12, rodas4: 1e-12 }],
            ['source as a program before equations', () => sourceProgram('cpp'), 1e-4, 0.02, { rungeKutta4: 1e-12, tsit5: 1e-12, rodas4: 1e-4 }],
            ['junction row', junctionRow, 0.1, 1, { rungeKutta4: 0, tsit5: 0, rodas4: 1e-4 }]
        ];
        const vdmScripts = process.env.KONJUGATE_VDMCHECK ? Object.fromEntries(['2', '3'].map((major) => {
            const folder = readdirSync(process.env.KONJUGATE_VDMCHECK).find((entry) => entry.startsWith(`vdmcheck${major}-`) && !entry.endsWith('.zip'));
            return [major, folder && readdirSync(join(process.env.KONJUGATE_VDMCHECK, folder)).map((entry) => join(process.env.KONJUGATE_VDMCHECK, folder, entry, `VDMCheck${major}.sh`)).find(existsSync)];
        })) : null;
        const xsd = fmpyInstalled ? spawnSync(python, ['-E', '-c', 'import fmpy, os; print(os.path.join(os.path.dirname(fmpy.__file__), "schema", "fmi3", "fmi3ModelDescription.xsd"))'], { encoding: 'utf8' }).stdout.trim() : '';
        const xmllint = Boolean(xsd && existsSync(xsd) && spawnSync('xmllint', ['--version']).status === 0);
        let validated = 0;
        let vdmChecked = 0;
        let schemaChecked = 0;
        let toTheBit = 0;
        let near = 0;
        let meRuns = 0;
        const meFmus = {};
        for (const [label, make, step, stop, bounds] of meCases) {
            const document = configured(make, 'rungeKutta4', stop, { globalTimeStep: step, outputInterval: step, ...tight });
            for (const fmiVersion of ['2.0', '3.0']) {
                const bytes = await generateFmuPackage(document, { modelName: 'M', fmiVersion, modelExchange: true, engineOptions: options });
                meFmus[`${label} ${fmiVersion}`] = bytes;
                if (fmpyInstalled) {
                    const [validation] = await fmpyMe(bytes, [{ kind: 'validate' }]);
                    assert.deepEqual(validation.problems, [], `${label} (FMI ${fmiVersion}): FMPy finds no problem.`);
                    validated += 1;
                }
                if (fmiVersion === '3.0' && xmllint) {
                    const path = join(work, `beside${schemaChecked}.xml`);
                    await writeFile(path, unzipSync(new Uint8Array(bytes))['modelDescription.xml']);
                    const done = spawnSync('xmllint', ['--noout', '--schema', xsd, path], { encoding: 'utf8' });
                    assert.equal(done.status, 0, `${label}: the FMI 3.0 description validates against the XSD: ${done.stderr}`);
                    schemaChecked += 1;
                }
                if (vdmScripts) {
                    const script = vdmScripts[fmiVersion[0]];
                    assert.ok(script, `VDMCheck${fmiVersion[0]}.sh in ${process.env.KONJUGATE_VDMCHECK}.`);
                    const done = spawnSync('bash', [script, await fmuFile(bytes)], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
                    assert.match(done.stdout, /No errors found/, `${label} (FMI ${fmiVersion}): VDMCheck finds no error:\n${done.stdout}\n${done.stderr}`);
                    vdmChecked += 1;
                }
                const back = await addedBack(bytes, 'modelExchange');
                for (const [method, bound] of Object.entries(bounds)) {
                    const configuration = { targetTime: stop, globalTimeStep: step, outputInterval: step, method, tolerance: { relative: 1e-8, absolute: 1e-8 }, ...tight };
                    const gap = compareAddedBack(await engineRun(document, configuration), await engineRun(back.document, configuration), document, back);
                    if (bound === 0) {
                        assert.ok(gap.same, `${label} (FMI ${fmiVersion}) ${method}: added back, equal to the original to the bit (${JSON.stringify(gap.first)}, ${gap.worst}).`);
                        toTheBit += 1;
                    } else {
                        assert.ok(gap.worst <= bound, `${label} (FMI ${fmiVersion}) ${method}: added back, within ${bound} of the original (${gap.worst}, ${JSON.stringify(gap.first)}).`);
                        near += 1;
                    }
                    meRuns += 1;
                }
            }
        }
        // FMPy's own event handling: its explicit Euler at 1 µs locates the switch's two crossings and the reset's time event of the FMU.
        let meFmpy = 'FMPy not installed: its Model Exchange run skipped';
        if (fmpyInstalled) {
            const document = configured(() => switchedDiode({ reset: true }), 'tsit5', 0.02);
            const reference = await engineRun(document, { outputInterval: 0.001, tolerance: { relative: 1e-10, absolute: 1e-12 } });
            const ids = stateIds(document);
            const gaps = { 'Junction.Voltage': 0, 'Capacitor.Charge': 0 };
            for (const fmiVersion of ['2.0', '3.0']) {
                const [euler] = await fmpyMe(meFmus[`switched diode with a reset ${fmiVersion}`], [{ kind: 'simulate', solver: 'Euler', step: 1e-6, stop: 0.02, interval: 0.001 }]);
                assert.equal(euler.events.length, 3, `Switched diode with a reset (FMI ${fmiVersion}): FMPy meets the switch's two crossings and the reset (${euler.events}).`);
                assert.ok(euler.events[2] > 0.01234 && euler.events[2] <= 0.01234 + 3e-6, `Switched diode with a reset (FMI ${fmiVersion}): the reset within three of its 1 µs steps after 12.34 ms (${euler.events[2]}).`);
                euler.time.forEach((time, index) => {
                    const sample = reference.samples.find((entry) => Math.abs(entry.time - time) < 1e-9);
                    if (!sample) return;
                    ['Junction.Voltage', 'Capacitor.Charge'].forEach((name, column) => {
                        gaps[name] = Math.max(gaps[name], Math.abs(sample.states.find((entry) => entry.stateId === ids[column]).value - euler.values[name][index]));
                    });
                });
            }
            assert.ok(gaps['Junction.Voltage'] <= 1e-3 && gaps['Capacitor.Charge'] <= 1e-8, `Switched diode with a reset, FMPy's Euler at 1 µs: within 1e-3 V and 1e-8 C of the engine's Tsit5 at 1e-10 (${JSON.stringify(gaps)}).`);
            meFmpy = `FMPy's Euler at 1 µs meets the switch's crossings and the reset of the FMU (FMI 2.0 and 3.0) within ${gaps['Junction.Voltage'].toExponential(1)} V and ${gaps['Capacitor.Charge'].toExponential(1)} C of the engine`;
        }
        const vdmLine = vdmScripts ? `VDMCheck finds no error in ${vdmChecked}` : 'VDMCheck skipped (KONJUGATE_VDMCHECK not set)';
        lines.push(`beside algebraic states, Model Exchange FMU: FMPy validates ${validated}, ${schemaChecked} valid against the FMI 3.0 XSD, ${vdmLine}; ${meRuns} runs added back (Runge–Kutta 4, Tsit5, Rodas4), ${toTheBit} equal to the original to the bit, ${near} within their bounds; ${meFmpy}`);
    }

    // ---- 6. Conditions on Rate states alone, reduced (stage 7) -----------------------------------------------------------------------
    {
        const tolerance = { tolerance: { relative: 1e-8, absolute: 1e-10 } };
        const settings = (method, extra = {}) => ({ ...tolerance, ...(method === 'nodeByNode' ? { globalTimeStep: 1e-3 } : {}), ...extra });
        const speeds = { x: Math.SQRT1_2, y: -Math.SQRT1_2, vx: 1, vy: 0 };
        const cases = [
            ['reduced pendulum', () => reducedPendulum(), 1, every],
            ['reduced pendulum, its speeds starting near', () => reducedPendulum({ start: speeds, startsNear: true }), 1, [['dormandPrince54'], ['rodas4']]],
            ['reduced pendulum, its positions starting near', () => reducedPendulum({ startsNear: 'positions', length: 1.3 }), 1, [['rungeKutta4', { globalTimeStep: 1e-3 }]]],
            ['reduced pendulum with a reset', () => reducedPendulumWithReset(), 3, [['nodeByNode'], ['dormandPrince54'], ['rodas4']]],
            ['a reduced pendulum starting near beside a fixed one', reducedBesideFixed, 1, [['dormandPrince54'], ['rungeKutta4', { globalTimeStep: 1e-3 }]]],
            ['a reduced pendulum at the bottom, x starting near', reducedAtBottom, 1, [['dormandPrince54']]],
            ['reduced pendulum pushed by a relationship array', reducedThroughArray, 1, [['nodeByNode'], ['rungeKutta4'], ['dormandPrince54'], ['rodas4']]],
            ['cartesianPendulum.kjt', await exampleOf('cartesianPendulum'), 1, [['nodeByNode'], ['dormandPrince54'], ['rodas4']]],
            // Under Euler at 1 ms the slider crank's forces carry the multiply-adds the Python cannot round as one a thousand steps on: within
            // 1e-8 (the C++ built without contraction differs from the engine by the same). Euler at 1 ms is run for half a second: past that
            // its error grows without bound (rod force 2.5e3 N at 0.98 s where Dormand–Prince gives 2.8e2 N at 1 s), and with Ground pivot A
            // held where it is (it has no rate) the projection gives up at 0.993 s; at 1e-4 s Euler reaches 1 s.
            ['sliderCrank.kjt', await exampleOf('sliderCrank'), 1, [['nodeByNode', { targetTime: 0.5 }], ['dormandPrince54'], ['rodas4']], 1e-8]
        ];
        let programs = 0;
        const pythonWorst = { explicit: 0, stiff: 0 };
        for (const [label, make, targetTime, methods, explicitBound = 1e-9] of cases) {
            for (const [method, extra = {}] of methods) {
                const document = configured(make, method, targetTime, settings(method, extra));
                const what = `${label}, ${method}${Object.keys(extra).length ? ` ${JSON.stringify(extra)}` : ''}`;
                const engineRows = rowsOf(await engineRun(document), document);
                const cpp = compareRows(engineRows, await programRows(document, 'cpp'));
                assert.ok(appleSilicon ? cpp.same : cpp.worst <= 1e-12, `${what}: the C++ program gives the engine's samples ${appleSilicon ? 'to the bit' : 'within 1e-12'} (${JSON.stringify(cpp.first)}, ${cpp.worst}).`);
                const stiff = ['rodas4', 'rodas5p', 'bdf'].includes(method);
                // A value that stays at rounding's size (the slider crank's offsets) is measured against 1e-3, not its own noise.
                const py = compareRows(engineRows, await programRows(document, 'python'), 1e-3);
                const bound = stiff ? 1e-6 : explicitBound;
                assert.ok(py.worst <= bound, `${what}: the Python program within ${bound} of the engine (${py.worst}, ${JSON.stringify(py.first)}).`);
                pythonWorst[stiff ? 'stiff' : 'explicit'] = Math.max(pythonWorst[stiff ? 'stiff' : 'explicit'], py.worst);
                programs += 2;
            }
        }
        // A start off the derived conditions with nothing marked as starting near: the engine refuses it, and so does each program.
        const inconsistent = configured(() => reducedPendulum({ start: speeds }), 'dormandPrince54', 1, settings('dormandPrince54'));
        let refusal = '';
        await assert.rejects(engineRun(inconsistent), (error) => { refusal = error.message; return true; });
        for (const language of ['cpp', 'python']) {
            await assert.rejects(programRows(inconsistent, language), (error) => {
                assert.match(error.message, /start/i, `The inconsistent start refused by the ${language} program: ${error.message}`);
                return true;
            }, `The ${language} program refuses a start off the derived conditions as the engine does (${refusal}).`);
        }
        lines.push(`reduced conditions, C++ and Python: ${programs} runs (the reduced pendulum under every method and the mass-matrix form, starting near by its speeds and by its positions, beside a fixed pendulum and at the bottom, with a reset, pushed by a relationship array; cartesianPendulum.kjt and sliderCrank.kjt), the C++ ${appleSilicon ? 'to the bit' : 'within 1e-12'}, the Python within ${pythonWorst.explicit.toExponential(1)} (explicit) and ${pythonWorst.stiff.toExponential(1)} (stiff); an inconsistent start refused by both as by the engine`);

        // Co-Simulation FMU (runFmu): at fixed steps to the bit; Adaptive and Stiff within 1e-9 (the host sums its time), BDF within 1e-5.
        let csWorst = 0;
        let csRuns = 0;
        const csCases = [
            ['reduced pendulum', () => reducedPendulum(), 1, [['nodeByNode'], ['rungeKutta4'], ['dormandPrince54'], ['tsit5'], ['rodas4'], ['bdf'], ['rodas4', massMatrix]]],
            ['reduced pendulum with a reset', () => reducedPendulumWithReset(), 3, [['nodeByNode']]]
        ];
        for (const [label, make, targetTime, methods] of csCases) {
            for (const [method, extra = {}] of methods) {
                const document = configured(make, method, targetTime, settings(method, extra));
                const gap = compareRows(rowsOf(await engineRun(document), document), (await viaRunFmu(document)).rows);
                const fixed = ['nodeByNode', 'rungeKutta4'].includes(method);
                const bound = method === 'bdf' ? 1e-5 : 1e-9;
                if (fixed) assert.ok(appleSilicon ? gap.same : gap.worst <= 1e-12, `${label} ${method} as a Co-Simulation FMU: the engine's samples ${appleSilicon ? 'to the bit' : 'within 1e-12'} (${JSON.stringify(gap.first)}, ${gap.worst}).`);
                else assert.ok(gap.worst <= bound, `${label} ${method}${Object.keys(extra).length ? ' (mass-matrix form)' : ''} as a Co-Simulation FMU: within ${bound} of the engine (${gap.worst}, ${JSON.stringify(gap.first)}).`);
                if (!fixed && method !== 'bdf') csWorst = Math.max(csWorst, gap.worst);
                csRuns += 1;
            }
        }
        let csFmpy = 'FMPy not installed: its Co-Simulation run skipped';
        if (fmpyInstalled) {
            const document = configured(() => reducedPendulum(), 'nodeByNode', 0.2, settings('nodeByNode', { outputInterval: 1e-3 }));
            const engineRows = rowsOf(await engineRun(document), document);
            let gapFmpy = 0;
            for (const fmiVersion of ['2.0', '3.0']) {
                const ran = await fmpyCs(await generateFmuPackage(document, { modelName: 'M', fmiVersion, engineOptions: options }), { step: 1e-3, stop: 0.2, changes: [] });
                const rows = ran.time.map((time, index) => [time, ...['Bob.X position', 'Bob.Y position', 'Bob.X velocity', 'Bob.Y velocity', 'Bob.Tension', 'Angle.Angle', 'Angle.Angular velocity'].map((name) => ran.values[name][index])]);
                const gap = compareRows(engineRows, rows);
                assert.ok(gap.worst <= 1e-9, `Reduced pendulum (FMI ${fmiVersion}, FMPy): within 1e-9 of the engine (${gap.worst}, ${JSON.stringify(gap.first)}).`);
                gapFmpy = Math.max(gapFmpy, gap.worst);
            }
            // A parameter the speed level reads, set before the first step: the start projected again, as the engine projects the file with
            // that value (its rows after the first step; the first is read before the change is set).
            const rated = (a) => { const { document: made } = reducedWithRateParameter(a); made.runConfigurations[0].method = 'rungeKutta4'; return made; };
            const ratedRows = rowsOf(await engineRun(rated(2)), rated(2));
            for (const fmiVersion of ['2.0', '3.0']) {
                const ran = await fmpyCs(await generateFmuPackage(rated(1), { modelName: 'M', fmiVersion, engineOptions: options }), { step: 0.01, stop: 0.05, changes: [{ time: 0, name: 'a', value: 2 }] });
                const rows = ran.time.map((time, index) => [time, ...['Slide.X', 'Slide.Y', 'Slide.U', 'Slide.V', 'Slide.Push'].map((name) => ran.values[name][index])]);
                const gap = compareRows(ratedRows.slice(1), rows.slice(1));
                assert.ok(appleSilicon ? gap.same : gap.worst <= 1e-12, `A parameter the speed level reads set before the first step (FMI ${fmiVersion}): the engine's run with it (${JSON.stringify(gap.first)}, ${gap.worst}).`);
            }
            csFmpy = `FMPy (FMI 2.0 and 3.0) steps the reduced pendulum within ${gapFmpy.toExponential(1)} of the engine, and a parameter its speed level reads set before the first step as the engine runs it`;
        }
        lines.push(`reduced conditions, Co-Simulation FMU: ${csRuns} runs (the pendulum under Euler, Runge–Kutta 4, Dormand–Prince, Tsit5, Rodas4, BDF and the mass-matrix form, with a reset under Euler), at fixed steps ${appleSilicon ? 'to the bit' : 'within 1e-12'}, the adaptive and stiff within ${csWorst.toExponential(1)}; ${csFmpy}`);

        // Model Exchange FMU: valid, added back and imported (the FMU projecting at every global step's end), on the constraint throughout.
        const meDocument = configured(() => reducedPendulum(), 'rungeKutta4', 1, { constraints: { tolerance: 1e-10 } });
        const checks = await meValidity('reduced pendulum', meDocument);
        let meWorst = 0;
        let drift = 0;
        for (const fmiVersion of ['2.0', '3.0']) {
            const back = await addedBack(checks.fmus[fmiVersion], 'modelExchange');
            for (const method of ['rungeKutta4', 'tsit5', 'rodas4']) {
                const configuration = { targetTime: 1, globalTimeStep: 0.01, outputInterval: 0.1, method, tolerance: { relative: 1e-8, absolute: 1e-8 }, constraints: { tolerance: 1e-10 } };
                const again = await engineRun(back.document, configuration);
                const gap = compareAddedBack(await engineRun(meDocument, configuration), again, meDocument, back);
                assert.ok(gap.worst <= 1e-9, `Reduced pendulum (FMI ${fmiVersion}) ${method}: added back, within 1e-9 of the original (${gap.worst}, ${JSON.stringify(gap.first)}).`);
                meWorst = Math.max(meWorst, gap.worst);
                const position = (sample, name) => sample.states.find((entry) => entry.stateId === back.stateOf.get(name)).value;
                for (const sample of again.samples) drift = Math.max(drift, Math.abs(position(sample, 'Bob.X position') ** 2 + position(sample, 'Bob.Y position') ** 2 - 1));
            }
        }
        assert.ok(drift <= 1e-8, `Reduced pendulum added back: on its rod throughout (|x² + y² - 1| up to ${drift}).`);
        let cvodeLine = 'FMPy\'s CVODE skipped (KONJUGATE_FMPY_PYTHON not set)';
        if (cvodePython) {
            let cvodeDrift = 0;
            for (const fmiVersion of ['2.0', '3.0']) {
                const [ran] = await fmpyMe(checks.fmus[fmiVersion], [{ kind: 'simulate', solver: 'CVode', step: 0.01, stop: 1, interval: 0.01, tolerance: 1e-8 }], cvodePython);
                ran.values['Bob.X position'].forEach((x, index) => { cvodeDrift = Math.max(cvodeDrift, Math.abs(x * x + ran.values['Bob.Y position'][index] ** 2 - 1)); });
            }
            assert.ok(cvodeDrift <= 1e-6, `Reduced pendulum under FMPy's CVODE: on its rod (|x² + y² - 1| up to ${cvodeDrift}).`);
            cvodeLine = `FMPy's CVODE keeps it on its rod within ${cvodeDrift.toExponential(1)}`;
        }
        lines.push(`reduced conditions, Model Exchange FMU: ${checks.line}; added back under Runge–Kutta 4, Tsit5 and Rodas4 within ${meWorst.toExponential(1)} of the original, |x² + y² - 1| up to ${drift.toExponential(1)}; ${cvodeLine}`);

        // SSP: a reduced condition whose states lie across components written as their own FMUs refused by name; without that option written.
        const { document: gains } = chainedGains();
        const sink = gains.nodes.find((node) => node.id === 1005);
        sink.states.push({ id: 1007, name: 'Push', symbol: 'f', initialValue: 0, unit: '', kind: 'found' });
        sink.sourceTerms.push({ id: 1008, state: 'z', expression: 'f', expressionModel: { latex: 'f', output: { stateId: 1006 }, bindings: [{ kind: 'state', stateId: 1007, symbol: 'f' }], mathJson: 'f' }, parameters: [] });
        sink.conditions = [{ id: 1009, name: 'hold', left: { latex: 'z', mathJson: 'z' }, right: { latex: 't', mathJson: 't' }, bindings: [{ kind: 'state', stateId: 1006, symbol: 'z' }, { kind: 'time', symbol: 't' }], parameters: [] }];
        gains.requires = [...(gains.requires ?? []), 'algebraicStates'];
        await assert.rejects(buildSspExport(structuredClone(gains), { fmuDirectory: work, engineOptions: options, name: 'Held', componentFmus: true }), (error) => {
            assert.ok(error.problems.some((problem) => problem.key === 'sspExport.reducedAcrossComponents' && problem.values.equation === 'Sink\'s hold condition' && problem.values.components.includes('GainB')), JSON.stringify(error.problems));
            return true;
        });
        const { plan } = await buildSspExport(structuredClone(gains), { fmuDirectory: work, engineOptions: options, name: 'Held' });
        assert.deepEqual(plan.problems, [], 'Without Components as their own FMUs the reduced condition is kept inside one FMU.');
        lines.push('reduced conditions, SSP: a condition reaching across components written as their own FMUs refused by name, written without that option');
    }

    // ---- 7. Updates solved at once (stage 6) -----------------------------------------------------------------------------------------
    {
        const methods = ['nodeByNode', 'rungeKutta4', 'dormandPrince54', 'rodas4'];
        let programs = 0;
        let pythonWorst = 0;
        let csRuns = 0;
        for (const [label, make] of [['a node reading its own Update', ownCycle], ['a nonlinear ring beside a term reading itself', mixedRings]]) {
            for (const method of methods) {
                const document = configured(make, method, make().document.runConfigurations[0].targetTime);
                const engineRows = rowsOf(await engineRun(document), document);
                const cpp = compareRows(engineRows, await programRows(document, 'cpp'));
                assert.ok(appleSilicon ? cpp.same : cpp.worst <= 1e-12, `${label}, ${method}: the C++ program gives the engine's samples ${appleSilicon ? 'to the bit' : 'within 1e-12'} (${JSON.stringify(cpp.first)}, ${cpp.worst}).`);
                const py = compareRows(engineRows, await programRows(document, 'python'));
                assert.ok(py.worst <= 1e-12, `${label}, ${method}: the Python program within 1e-12 of the engine (${py.worst}, ${JSON.stringify(py.first)}).`);
                pythonWorst = Math.max(pythonWorst, py.worst);
                programs += 2;
                if (method === 'dormandPrince54') continue;
                const gap = compareRows(engineRows, (await viaRunFmu(document)).rows);
                assert.ok(method === 'rodas4' ? gap.worst <= 1e-12 : appleSilicon ? gap.same : gap.worst <= 1e-12, `${label}, ${method} as a Co-Simulation FMU: the engine's samples (${JSON.stringify(gap.first)}, ${gap.worst}).`);
                csRuns += 1;
            }
        }
        // Rings stopped short of settling (two Newton iterations): the last iterate kept, as the engine keeps it, and said once for each ring.
        const short = configured(mixedRings, 'nodeByNode', 1);
        short.nodes[0].updatesLimit = 2;
        const shortResult = await engineRun(short);
        const shortRows = rowsOf(shortResult, short);
        const shortCpp = compareRows(shortRows, await programRows(short, 'cpp'));
        assert.ok(appleSilicon ? shortCpp.same : shortCpp.worst <= 1e-12, `A ring stopped after two iterations: the C++ program keeps the engine's last iterate (${JSON.stringify(shortCpp.first)}).`);
        assert.deepEqual(lastStderr.match(/warning: the ring of Updates .*/g), ['A · P and A · Q', 'A · C'].map((ring) => `warning: the ring of Updates ${ring} solved at once did not settle; its values are those of its last iterate.`), `The C++ program says once for each ring that it did not settle: ${lastStderr}`);
        const shortPy = compareRows(shortRows, await programRows(short, 'python'));
        assert.ok(shortPy.worst <= 1e-12, `A ring stopped after two iterations: the Python program keeps the last iterate (${shortPy.worst}).`);
        assert.deepEqual(lastStderr.match(/warning: the ring of Updates .*/g), ['A · P and A · Q', 'A · C'].map((ring) => `warning: the ring of Updates ${ring} solved at once did not settle; its values are those of its last iterate.`), `The Python program says once for each ring that it did not settle: ${lastStderr}`);
        // Model Exchange FMU of the nonlinear ring beside its Rate state: valid, added back within 1e-12.
        const meDocument = configured(mixedRings, 'rungeKutta4', 1);
        const checks = await meValidity('rings', meDocument);
        let meWorst = 0;
        for (const fmiVersion of ['2.0', '3.0']) {
            const back = await addedBack(checks.fmus[fmiVersion], 'modelExchange');
            for (const method of ['rungeKutta4', 'tsit5', 'rodas4']) {
                const configuration = { targetTime: 1, globalTimeStep: 0.1, outputInterval: 0.1, method, tolerance: { relative: 1e-8, absolute: 1e-8 } };
                const gap = compareAddedBack(await engineRun(meDocument, configuration), await engineRun(back.document, configuration), meDocument, back);
                assert.ok(gap.worst <= 1e-12, `Rings (FMI ${fmiVersion}) ${method}: added back, within 1e-12 of the original (${gap.worst}, ${JSON.stringify(gap.first)}).`);
                meWorst = Math.max(meWorst, gap.worst);
            }
        }
        // Refused by name: a ring holding a program's part, and a ring state set by a part outside the ring.
        for (const [make, key] of [[ringWithProgram, 'codeExport.solvedRingProgram'], [ringShared, 'codeExport.solvedRingShared']]) {
            const document = configured(make, 'nodeByNode', 3);
            for (const language of ['cpp', 'python']) assert.throws(() => generateStandaloneProgram(structuredClone(document), language), (error) => error.key === key, `${key} (${language}).`);
            await assert.rejects(generateFmuPackage(structuredClone(document), { modelName: 'M', engineOptions: options }), (error) => error.key === key, `${key} (FMU).`);
        }
        lines.push(`Updates solved at once: ${programs} C++ and Python runs (a node reading its own Update and a nonlinear ring beside a term reading itself, under Euler, Runge–Kutta 4, Dormand–Prince and Rodas4), the C++ ${appleSilicon ? 'to the bit' : 'within 1e-12'}, the Python within ${pythonWorst.toExponential(1)}; a ring stopped short kept at its last iterate and said once; ${csRuns} Co-Simulation runs equal to the engine's; Model Exchange: ${checks.line}, added back within ${meWorst.toExponential(1)}; a ring holding a program and a ring state set from outside refused by name`);
    }

    console.log(`✓ Constraint export: ${lines.join('; ')}.`);
} finally {
    await rm(work, { recursive: true, force: true });
}
