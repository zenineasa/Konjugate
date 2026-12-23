/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Konjugate's SSP exports run by FMPy (docs/proposals/ssp.md, Tests: "Konjugate's SSP in other tools"), a release check where FMPy is
// installed (pip install fmpy; PYTHON names the interpreter), skipped where it is not. FMPy's SSP support (fmpy.ssp.simulation) reads
// SSP 1.0 only, so each case is exported with Save as SSP 1.0, for older tools: the shipped FMI examples (one part Konjugate builds),
// each example FMU beside a part Konjugate runs, the PID controller (an OpenModelica FMU in a loop with a room Konjugate runs), the same
// with its room in kelvin, two components as their own FMUs, and a hand-written SSP 1.0 system opened and exported again.
//
// Each is run by FMPy at Konjugate's step to the same end and compared, state by state, with Konjugate's run of the same package (FMPy
// steps by Jacobi as Konjugate does, so the same numbers are expected where it reads what Konjugate wrote). Every difference is listed below by case with
// why; one that is not listed fails the test, and so does a listed one no longer found. KONJUGATE_SSP_FMPY_REPORT=1 prints every
// comparison.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { unzipSync } from 'fflate';
import { join } from 'node:path';
import { runWithEngine } from '../../src/engineAdapter.mjs';
import { chooseFmuBinary } from '../../src/fmiBinary.mjs';
import { decodeProjectBundle } from '../../src/projectFile.mjs';
import { installOrReuseFmu } from '../../src/fmuPackage.mjs';
import { executionProjectDocument } from '../../src/subsystems.mjs';
import { stripEdgeGroups } from '../../src/edgeGroups.mjs';
import { readSspArchive, writeSspArchive } from '../../src/sspPackage.mjs';
import { importSspSystem } from '../../src/sspImport.mjs';
import { buildSspExport } from '../../src/sspExportBuild.mjs';
import { sspStateNames } from '../../src/fmuComparison.mjs';
import { exportDocument, fmiExamples } from '../../scripts/fmiExamples.mjs';
import { exampleFmuHere, libraryPreparer, root } from '../sspFixtures.mjs';
import { chainedGains, fmuBesideKonjugate, kelvinPid } from '../sspExportCases.mjs';
import { ssp1Case } from '../sspSyntheticCases.mjs';

const python = process.env.PYTHON || 'python3';
if (spawnSync(python, ['-c', 'import fmpy.ssp.simulation'], { stdio: 'ignore' }).status !== 0) {
    console.log(`  (skipping the SSP check with FMPy: fmpy not importable with ${python} -- pip install fmpy, or set PYTHON)`);
    process.exit(0);
}

const engineOptions = { applicationPath: root, resourcesPath: '', packaged: false };
const directory = await mkdtemp(join(tmpdir(), 'konjugateSspFmpy-'));
const report = process.env.KONJUGATE_SSP_FMPY_REPORT === '1';

// ---- The cases ----------------------------------------------------------------------------------------------------------------

async function cases() {
    const list = [];
    for (const example of fmiExamples) {
        const document = await exportDocument(example);
        document.runConfigurations[0].targetTime = example.stopTime;
        list.push({ name: `${example.name}`, document });
        const fmuPath = await exampleFmuHere(example, '2.0', directory);
        list.push({ name: `${example.name} as a node`, document: await fmuBesideKonjugate(directory, fmuPath, { step: example.stepSize, output: example.stepSize, stop: example.stopTime }) });
    }
    list.push({ name: 'Chained gains as their own FMUs', document: chainedGains().document, componentFmus: true });
    // The PID controller is OpenModelica's FMU (examples/pidController), with binaries for macOS on Apple silicon and Linux only. Elsewhere
    // (Windows, an Intel Mac) Konjugate builds it from its sources for its own run, but the SSP carries the FMU as it came, so FMPy has
    // no binary to load: those cases are left out there, and said so. The SSP export and round-trip checks run them in Konjugate.
    const pidFmu = new Uint8Array(await readFile(join(root, 'examples', 'pidController', 'PidController.fmu')));
    const pidFiles = unzipSync(pidFmu);
    if ((await chooseFmuBinary({ fmiVersion: '2.0', modelIdentifier: 'PidController' }, async (path) => pidFiles[path] ?? null)).error) {
        console.log(`  (left out here: HeatedRoomPid, HeatedRoomPid in kelvin and ssp1Pid, as examples/pidController/PidController.fmu has no binary for ${process.platform} ${process.arch} for FMPy to load)`);
        return list;
    }
    const bundle = await decodeProjectBundle(await readFile(join(root, 'examples', 'pidController', 'HeatedRoomPid.kjt')));
    for (const attachment of bundle.attachments ?? []) await installOrReuseFmu(directory, Buffer.from(attachment.buffer));
    const pid = JSON.parse(bundle.content);
    list.push({ name: 'HeatedRoomPid', document: pid });
    list.push({ name: 'HeatedRoomPid in kelvin', document: kelvinPid(pid) });
    const ssp1 = ssp1Case({
        thermalEquilibrium: new Uint8Array(await readFile(await exampleFmuHere(fmiExamples.find((example) => example.name === 'ThermalEquilibrium'), '2.0', directory))),
        pidController: pidFmu
    });
    const opened = await importSspSystem(readSspArchive(writeSspArchive(ssp1.files), { fileName: ssp1.fileName }), { prepareFmu: libraryPreparer(directory) });
    list.push({ name: 'ssp1Pid', document: opened.document });
    return list;
}

// ---- What is known -------------------------------------------------------------------------------------------------------------

// Each case's differences with FMPy: [{ match (a state's name), why, below (the largest difference allowed) }]. A state not listed must
// agree with FMPy to 1e-12 of its size.
const why = {
    start: 'FMPy sets every connection to 0.0 before the first step (fmpy/ssp/simulation.py: "connector.value = 0.0"), so the first step reads 0 where Konjugate reads the output the FMU gives once initialized; the difference dies away over the run',
    transformation: 'FMPy does not apply a LinearTransformation on a connection (fmpy/ssp/simulation.py copies the value: "end_connector.value = start_connector.value"), which SSP 1.0 needs for a unit conversion; the SSP is right for any tool that applies it'
};
// The bounds are the differences found (macOS arm64, FMPy 0.3.21) with about 1% of room.
const known = {
    // The part's follower reads the FMU node's output across the connection, 0 in FMPy's first step.
    'ThermalEquilibrium as a node': [{ match: /^follower\.follower$/, why: why.start, below: 177 }],
    'SpringMassDamper as a node': [{ match: /^follower\.follower$/, why: why.start, below: 0.0026 }],
    'HeatedRoom as a node': [{ match: /^follower\.follower$/, why: why.start, below: 72 }],
    // The controller reads 0 °C in FMPy's first step and heats at full power; 21 °C again by the end, to 3e-8.
    HeatedRoomPid: [{ match: /^Room\.Temperature$/, why: why.start, below: 0.72 }],
    // The room's K reaches the controller as if degC: it never heats, and the room cools to the outside's temperature.
    'HeatedRoomPid in kelvin': [{ match: /^Room\.Temperature$/, why: why.transformation, below: 15.6 }],
    // The setpoint's offset of 25 (and the unit conversion with it) left out: the controller sees the cold body 25 K short and stays off.
    ssp1Pid: [{ match: /^command\.command$/, why: why.transformation, below: 1 }]
};

// ---- Running and comparing ------------------------------------------------------------------------------------------------------

async function runKonjugate(document, settings, what) {
    const flat = stripEdgeGroups(executionProjectDocument(document));
    flat.requires = (flat.requires ?? []).filter((entry) => entry !== 'fmuAttachments' && entry !== 'fmuStartValues');
    const outcome = await runWithEngine(JSON.stringify(flat), { ...settings, pacing: { mode: 'fastest' } }, { ...engineOptions, fmuDirectory: directory, disabledFmuKeys: [] });
    if (!outcome.available) throw new Error(`${what}: the engine was not available.`);
    if (outcome.error || !outcome.result) throw new Error(`${what}: the run failed: ${outcome.error ?? outcome.diagnostics ?? 'no result'}`);
    return outcome.result.samples;
}

// Konjugate's run against FMPy's, state by state: [{ name, column, largest, at, size }]. FMPy (fmpy/ssp/simulation.py) steps every
// component, then passes each connection on, as Konjugate does (Jacobi), and records each row after the step under the time the step
// started from: its row i is Konjugate's sample i + 1, and it records no row at t = 0. A state is found under the column ending in its
// name with the shortest path (a longer one is a variable inside an FMU that ends the same way).
function compare(document, samples, fmpy) {
    const names = sspStateNames(document);
    const compared = [];
    const seen = new Set();
    for (const [name, id] of names) {
        if (seen.has(id)) continue;
        const [first, second] = name.split('.');
        // A root port's state is named after the port twice ("follower.follower"); FMPy names the system's connector by its name alone.
        const rootPort = name.split('.').length === 2 && first === second && Object.hasOwn(fmpy.columns, first) ? first : undefined;
        const column = rootPort ?? Object.keys(fmpy.columns).filter((key) => key.endsWith(`.${name}`) && key.split('.').length >= name.split('.').length + 1).sort((x, y) => x.split('.').length - y.split('.').length)[0];
        if (!column) continue;
        seen.add(id);
        const values = fmpy.columns[column];
        let largest = 0;
        let at = null;
        let size = 0;
        let count = 0;
        values.forEach((theirs, index) => {
            const sample = samples[index + 1];
            const ours = sample?.states.find((state) => state.stateId === id)?.value;
            if (typeof ours !== 'number') return;
            assert.ok(Math.abs(sample.time - (fmpy.time[index] + (fmpy.time[1] - fmpy.time[0]))) < 1e-9 * Math.max(1, sample.time), `FMPy's row ${index} is not Konjugate's sample at ${sample.time}.`);
            count += 1;
            size = Math.max(size, Math.abs(ours), Math.abs(theirs));
            const gap = Object.is(ours, theirs) ? 0 : Math.abs(ours - theirs);
            if (gap > largest) { largest = gap; at = sample.time; }
        });
        const last = values.length - 1;
        const end = `${samples[last + 1]?.states.find((state) => state.stateId === id)?.value} (FMPy ${values[last]})`;
        if (count) compared.push({ name, column, largest, at, size, count, end });
    }
    return compared;
}

const summary = { cases: 0, states: 0, values: 0, same: 0 };
try {
    const jobs = [];
    const runs = [];
    for (const item of await cases()) {
        const configuration = item.document.runConfigurations.find((entry) => entry.id === item.document.activeRunConfigurationId) ?? item.document.runConfigurations[0];
        const { bytes, plan } = await buildSspExport(structuredClone(item.document), { fmuDirectory: directory, engineOptions, name: item.name, sspVersion: '1.0', fmiVersion: '2.0', build: {}, componentFmus: item.componentFmus === true });
        assert.deepEqual(plan.problems, [], `${item.name}: exported as SSP 1.0 without problems.`);
        const path = join(directory, `${item.name.replace(/[^A-Za-z0-9]+/g, '_')}.ssp`);
        await writeFile(path, bytes);
        const opened = await importSspSystem(readSspArchive(bytes, { fileName: `${item.name}.ssp` }), { prepareFmu: libraryPreparer(directory) });
        const run = opened.document.runConfigurations[0];
        const step = run.outputInterval ?? run.globalTimeStep;
        const settings = { targetTime: configuration.targetTime, globalTimeStep: run.globalTimeStep, outputInterval: step };
        runs.push({ item, opened, samples: await runKonjugate(opened.document, settings, item.name) });
        jobs.push({ name: item.name, path, stop: configuration.targetTime, step });
    }
    const jobsFile = join(directory, 'jobs.json');
    const resultsFile = join(directory, 'results.json');
    await writeFile(jobsFile, JSON.stringify(jobs));
    const ran = spawnSync(python, [join(root, 'tests', 'engine', 'sspFmpy.py'), jobsFile, resultsFile], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    assert.equal(ran.status, 0, `FMPy did not run: ${ran.stderr || ran.stdout}`);
    const results = JSON.parse(await readFile(resultsFile, 'utf8'));
    const problems = [];
    for (const { item, opened, samples } of runs) {
        const result = results[item.name];
        if (result.error) { problems.push(`${item.name}: FMPy could not run it: ${result.error}`); continue; }
        if (process.env.KONJUGATE_SSP_FMPY_DUMP === item.name) for (const [column, values] of Object.entries(result.columns)) console.log(`  dump ${column}: ${[0, 1, 2, 100, values.length - 1].map((index) => values[index]).join(', ')}`);
        const compared = compare(opened.document, samples, result);
        assert.ok(compared.length, `${item.name}: no state of Konjugate's run is in FMPy's results (${Object.keys(result.columns).join(', ')}).`);
        const expected = known[item.name] ?? [];
        const found = new Set();
        for (const entry of compared) {
            const same = entry.largest <= 1e-12 * Math.max(1, entry.size);
            summary.states += 1;
            summary.values += entry.count;
            if (same) summary.same += 1;
            if (report) console.log(`  ${item.name}: ${entry.name} (${entry.column}) ${same ? 'same' : `differs by ${entry.largest} at ${entry.at}; at the end ${entry.end}`}`);
            if (same) continue;
            const listed = expected.find((item) => item.match.test(entry.name) && entry.largest <= item.below);
            if (listed) found.add(listed);
            else problems.push(`${item.name}: ${entry.name} differs from FMPy by ${entry.largest} at t = ${entry.at}, which is not listed.`);
        }
        for (const entry of expected) if (!found.has(entry)) problems.push(`${item.name}: the listed difference ${entry.match} (${entry.why}) was not found.`);
        summary.cases += 1;
    }
    assert.deepEqual(problems, [], problems.join('\n'));
    console.log(`✓ Konjugate's SSP 1.0 exports run by FMPy: ${summary.cases} systems, ${summary.states} states compared over ${summary.values} values, ${summary.same} the same; every difference listed with why.`);
} finally {
    await rm(directory, { recursive: true, force: true });
}
