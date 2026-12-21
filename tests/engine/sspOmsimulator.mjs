/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Konjugate's SSP exports through OMSimulator 3.0 (docs/proposals/ssp.md, The round trip; a stable tool that reads and writes SSP 2.0
// and reads 1.0), run by hand like tests/engine/sspFmpyDrivetrain.mjs: OMSimulator is OSMC-PL/GPL software, only run here, never
// shipped. Its Python is taken from KONJUGATE_OMSIMULATOR_PYTHON; without it the test says it was skipped.
//
//   KONJUGATE_OMSIMULATOR_PYTHON=/path/to/venv/bin/python npm run test:sspOmsimulator
//
// For each export tests/engine/sspExport.mjs and tests/engine/sspRoundTrip.mjs make (the shipped FMI examples, each example FMU beside
// a part Konjugate runs, the PID controller, the PID controller in kelvin, a nested system with a Konjugate part, and the hand-written
// SSP systems OMSimulator can run), as SSP 2.0 and, where it fits, SSP 1.0:
//   1. OMSimulator opens it and says what it sees (components, connectors with their kinds, types and units, connections, units, the
//      parameter values it applies), compared with what Konjugate wrote;
//   2. OMSimulator runs it at Konjugate's step to the same end, compared with Konjugate's run of the same package state by state;
//   3. OMSimulator saves it back, and Konjugate opens what it saved and runs it: Konjugate's own results again.
// Every difference is listed by name with why (the evidence: tests/fixtures/ssp/omsimulator/README.md, Konjugate's exports through
// OMSimulator); one not listed fails the test, and so does a listed one no longer found. KONJUGATE_OMSIMULATOR_KEEP=1 keeps the files.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runWithEngine } from '../../src/engineAdapter.mjs';
import { decodeProjectBundle } from '../../src/projectFile.mjs';
import { installOrReuseFmu } from '../../src/fmuPackage.mjs';
import { executionProjectDocument } from '../../src/subsystems.mjs';
import { stripEdgeGroups } from '../../src/edgeGroups.mjs';
import { readSspArchive, writeSspArchive } from '../../src/sspPackage.mjs';
import { importSspSystem } from '../../src/sspImport.mjs';
import { buildSspExport } from '../../src/sspExportBuild.mjs';
import { compareSspRuns, sspStateNames } from '../../src/fmuComparison.mjs';
import { exampleFolder, exportDocument, fmiExamples } from '../../scripts/fmiExamples.mjs';
import { libraryPreparer, root } from '../sspFixtures.mjs';
import { chainedGains, fmuBesideKonjugate, kelvinPid, nestedWithKonjugatePart } from '../sspExportCases.mjs';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import { includedProjectPath, readIncludedProject } from '../../src/sspIncludedProject.mjs';
import { ssp1Case, syntheticSspCases } from '../sspSyntheticCases.mjs';
import { shapeDifferences, sspShape } from '../sspShape.mjs';

const python = process.env.KONJUGATE_OMSIMULATOR_PYTHON;
if (!python || !existsSync(python)) {
    console.log('- skipped: OMSimulator not found (set KONJUGATE_OMSIMULATOR_PYTHON to a Python with the OMSimulator package, e.g. a venv with `pip install OMSimulator`).');
    process.exit(0);
}

const engineOptions = { applicationPath: root, resourcesPath: '', packaged: false };
const directory = await mkdtemp(join(tmpdir(), 'konjugateSspOms-'));
const work = join(directory, 'work');
const findings = { cases: 0, described: 0, ran: 0, saved: 0, reopened: 0, values: 0 };

async function runKonjugate(document, settings, what) {
    const flat = stripEdgeGroups(executionProjectDocument(document));
    flat.requires = (flat.requires ?? []).filter((entry) => entry !== 'fmuAttachments' && entry !== 'fmuStartValues');
    const outcome = await runWithEngine(JSON.stringify(flat), { ...settings, pacing: { mode: 'fastest' } }, { ...engineOptions, fmuDirectory: directory, disabledFmuKeys: [] });
    if (!outcome.available) throw new Error(`${what}: the engine was not available.`);
    if (outcome.error || !outcome.result) throw new Error(`${what}: the run failed: ${outcome.error ?? outcome.diagnostics ?? 'no result'}`);
    return outcome.result.samples;
}

// ---- What each side says the system is --------------------------------------------------------------------------------------

const typeName = (name) => ({ Real: 'Float64', Float64: 'Float64', Integer: 'Int32', Int32: 'Int32' }[name] ?? name);
const numberText = (value) => (value === undefined || value === null || value === '' ? null : Number(value));
const baseUnitOf = (baseUnit) => Object.fromEntries(Object.entries(baseUnit ?? {}).filter(([, value]) => value !== undefined && value !== null).map(([key, value]) => [key, Number(value)]).filter(([key, value]) => !(key === 'factor' && value === 1) && !(key === 'offset' && value === 0)).sort());

// Konjugate's export as a flat list of facts: "component Room source=resources/Room.fmu", "connector Room.T output Float64 K", ...
function ourFacts(pkg) {
    const shape = sspShape(pkg);
    const facts = new Set();
    const values = new Map();
    const walk = (system, path) => {
        const where = (name) => [...path, name].join('.');
        for (const connector of system.connectors) facts.add(`connector ${where(connector.name)} ${connector.kind} ${typeName(connector.type?.name)} ${connector.type?.unit ?? ''}`.trim());
        for (const element of system.elements) {
            if (element.kind === 'system') { facts.add(`system ${where(element.name)}`); walk(element, [...path, element.name]); continue; }
            if (element.kind !== 'component') continue;
            facts.add(`component ${where(element.name)}${element.abstract ? ' abstract' : ''}`);
            for (const connector of element.connectors) facts.add(`connector ${where(element.name)}.${connector.name} ${connector.kind} ${typeName(connector.type?.name)} ${connector.type?.unit ?? ''}`.trim());
        }
        for (const connection of system.connections) {
            const linear = connection.transformation?.kind === 'linear' ? ` × ${connection.transformation.factor ?? 1} + ${connection.transformation.offset ?? 0}` : connection.transformation ? ` ${connection.transformation.kind}` : '';
            facts.add(`connection ${[...path, connection.start].join('.')} → ${[...path, connection.end].join('.')}${linear}`);
        }
    };
    walk(shape.system, []);
    for (const unit of shape.units) facts.add(`unit ${unit.name} ${JSON.stringify(baseUnitOf(unit.baseUnit))}`);
    for (const [name, entry] of Object.entries(shape.values)) values.set(name, numberText(entry.value));
    return { facts, values, stopTime: shape.experiment?.stopTime ?? null };
}

// OMSimulator's description as the same facts.
function omsFacts(described, appliedValues) {
    const facts = new Set();
    const walk = (system, path) => {
        const where = (name) => [...path, name].join('.');
        for (const connector of system.connectors) facts.add(`connector ${where(connector.name)} ${connector.kind} ${typeName(connector.type)} ${connector.unit ?? ''}`.trim());
        for (const element of system.elements) {
            if (element.kind === 'system') { facts.add(`system ${where(element.name)}`); walk(element, [...path, element.name]); continue; }
            facts.add(`component ${where(element.name)}${element.source ? '' : ' abstract'}`);
            for (const connector of element.connectors) facts.add(`connector ${where(element.name)}.${connector.name} ${connector.kind} ${typeName(connector.type)} ${connector.unit ?? ''}`.trim());
        }
        for (const connection of system.connections) {
            const linear = connection.linear ? ` × ${Number(connection.linear.factor ?? 1)} + ${Number(connection.linear.offset ?? 0)}` : '';
            facts.add(`connection ${[...path, connection.start].join('.')} → ${[...path, connection.end].join('.')}${linear}`);
        }
    };
    walk(described.system, []);
    for (const unit of described.units) facts.add(`unit ${unit.name} ${JSON.stringify(baseUnitOf(unit.baseUnit))}`);
    const values = new Map(Object.entries(appliedValues ?? {}).map(([name, value]) => [name, typeof value === 'number' ? value : numberText(value)]));
    return { facts, values, stopTime: numberText(described.stopTime) };
}

// ---- OMSimulator's results ----------------------------------------------------------------------------------------------------

// Its CSV as Map(column → { after: Map(time key → value), before: Map(...) }). After the first time it writes two rows at a time: the
// values before it passed the outputs on through the connections, then after; the one after is its result at that time.
async function omsResults(path) {
    const lines = (await readFile(path, 'utf8')).trim().split(/\r?\n/);
    const header = lines[0].split(',').map((cell) => cell.trim().replace(/^"|"$/g, ''));
    const columns = new Map(header.slice(1).map((name) => [name, { after: new Map(), before: new Map() }]));
    for (const line of lines.slice(1)) {
        const cells = line.split(',').map((cell) => Number(cell.trim()));
        const key = cells[0].toPrecision(12);
        header.slice(1).forEach((name, index) => {
            const column = columns.get(name);
            if (!column.before.has(key)) column.before.set(key, cells[index + 1]);
            column.after.set(key, cells[index + 1]);
        });
    }
    return columns;
}

// Konjugate's run of the package against OMSimulator's, state by state: { compared: [{ name, column, largest, at, size, count,
// asBefore }], missing }. `asBefore` says Konjugate's values are, at every time, OMSimulator's before it passed the outputs on: what a
// state set through a connection or relationship shows when it takes the value at the next step (Konjugate) rather than within it. OMSimulator's CSV has 12 significant digits ("%.12g"), so a value is the same when Konjugate's, written so, is OMSimulator's:
// `largest` is 0 then, and otherwise the largest difference with the value OMSimulator wrote.
function compareWithOms(document, samples, columns) {
    const names = sspStateNames(document);
    const compared = [];
    const missing = [];
    const seen = new Set();
    for (const [name, id] of names) {
        // A state of the part Konjugate built is known by two names ("ThermalEquilibrium.Hot body.Temperature" and
        // "Hot body.Temperature"): compared once, by the first that OMSimulator's results have.
        if (seen.has(id)) continue;
        // A root port's state is named after the port twice ("command.command"); OMSimulator names the system connector once.
        const [first, second] = name.split('.');
        const rootPort = name.split('.').length === 2 && first === second ? [...columns.keys()].find((key) => key.split('.').length === 3 && key.endsWith(`.${first}`)) : undefined;
        // The shortest column with the name: a longer one is a variable inside an FMU that happens to end the same way (the part
        // Konjugate builds has its inputs' copies, "ThermalEquilibrium.Cold body.Temperature", as variables of its own).
        const column = rootPort ?? [...columns.keys()].filter((key) => key.endsWith(`.${name}`) && key.split('.').length >= name.split('.').length + 2).sort((x, y) => x.split('.').length - y.split('.').length)[0];
        if (!column) { if (![...names].some(([other, otherId]) => otherId === id && other !== name)) missing.push(name); continue; }
        seen.add(id);
        const { after: values, before } = columns.get(column);
        let asBefore = true;
        let laterLargest = 0;
        let start = null;
        let largest = 0;
        let at = null;
        let size = 0;
        let count = 0;
        for (const sample of samples) {
            const ours = sample.states.find((state) => state.stateId === id)?.value;
            const theirs = values.get(Number(sample.time).toPrecision(12));
            if (typeof ours !== 'number' || typeof theirs !== 'number') continue;
            count += 1;
            size = Math.max(size, Math.abs(ours));
            const same = Number(ours.toPrecision(12)) === theirs || (Number.isNaN(ours) && Number.isNaN(theirs));
            if (sample.time > 0 && Number(ours.toPrecision(12)) !== before.get(Number(sample.time).toPrecision(12))) asBefore = false;
            if (sample.time === 0) start = { ours, theirs };
            else if (!same) laterLargest = Math.max(laterLargest, Math.abs(ours - theirs));
            const gap = same ? 0 : Math.abs(ours - theirs);
            if (!(gap <= largest)) { largest = gap; at = sample.time; }
        }
        if (count) compared.push({ name, column, largest, at, size, count, asBefore, laterLargest, start });
        else missing.push(name);
    }
    return { compared, missing };
}

// The paths where two shapes differ, each once and named by the elements on it ("system.elements[Room].geometry.x1").
function shapePaths(a, b) {
    const named = (root, path) => {
        let node = root;
        return path.split('.').filter(Boolean).map((key) => {
            const label = Array.isArray(node) && node[key] ? `[${node[key].name ?? node[key].start ?? key}]` : `.${key}`;
            node = node?.[key];
            return label;
        }).join('').replace(/^\./, '');
    };
    return [...new Set(shapeDifferences(a, b).map((difference) => named(a, difference.path)))];
}

// ---- The cases ----------------------------------------------------------------------------------------------------------------

async function cases() {
    const list = [];
    for (const example of fmiExamples) {
        const document = await exportDocument(example);
        document.runConfigurations[0].targetTime = example.stopTime;
        list.push({ name: `${example.name} SSP 2.0`, kind: 'part', example: example.name, document, sspVersion: '2.0', fmiVersion: '2.0' });
        list.push({ name: `${example.name} SSP 2.0 FMI 3.0`, kind: 'part', example: example.name, document, sspVersion: '2.0', fmiVersion: '3.0' });
        list.push({ name: `${example.name} SSP 1.0`, kind: 'part', example: example.name, document, sspVersion: '1.0', fmiVersion: '2.0' });
    }
    for (const example of fmiExamples) {
        for (const fmiVersion of ['2.0', '3.0']) {
            const fmuPath = join(root, 'examples', 'fmi', exampleFolder(example, fmiVersion), `${example.name}.fmu`);
            const document = await fmuBesideKonjugate(directory, fmuPath, { step: example.stepSize, output: example.stepSize, stop: example.stopTime });
            list.push({ name: `${example.name} FMI ${fmiVersion} as a node SSP 2.0`, kind: 'node', example: example.name, document, sspVersion: '2.0', fmiVersion });
            if (fmiVersion === '2.0') list.push({ name: `${example.name} FMI 2.0 as a node SSP 1.0`, kind: 'node', example: example.name, document, sspVersion: '1.0', fmiVersion });
            // The same with the project named as a project often is, with spaces: the part Konjugate builds is named without them
            // (ThermalEquilibriumAsANode), as OMSimulator cannot run a component whose name has one.
            if (fmiVersion === '2.0' && example === fmiExamples[0]) list.push({ name: `${example.name} FMI 2.0 as a node, its project named with spaces SSP 2.0`, exportName: `${example.name} as a node`, kind: 'spacedName', example: example.name, document, sspVersion: '2.0', fmiVersion });
        }
    }
    const bundle = await decodeProjectBundle(await readFile(join(root, 'examples', 'pidController', 'HeatedRoomPid.kjt')));
    for (const attachment of bundle.attachments ?? []) await installOrReuseFmu(directory, Buffer.from(attachment.buffer));
    const pid = JSON.parse(bundle.content);
    list.push({ name: 'HeatedRoomPid SSP 2.0', kind: 'pid', document: pid, sspVersion: '2.0', fmiVersion: '2.0' });
    list.push({ name: 'HeatedRoomPid SSP 1.0', kind: 'pid', document: pid, sspVersion: '1.0', fmiVersion: '2.0' });
    list.push({ name: 'HeatedRoomPid in kelvin SSP 1.0', kind: 'kelvin', document: kelvinPid(pid), sspVersion: '1.0', fmiVersion: '2.0' });
    list.push({ name: 'Nested with a Konjugate part SSP 2.0', kind: 'nested', document: await nestedWithKonjugatePart(directory), sspVersion: '2.0', fmiVersion: '2.0' });
    // Stage 5's options: Components as their own FMUs (two instances sharing one component's FMU, chained), and Include the Konjugate
    // project (extra/com.konjugate/, which another tool should leave alone when it runs the system).
    const gains = chainedGains().document;
    list.push({ name: 'Chained gains as their own FMUs SSP 2.0', kind: 'components', document: gains, sspVersion: '2.0', fmiVersion: '2.0', componentFmus: true });
    list.push({ name: 'Chained gains as their own FMUs SSP 1.0', kind: 'components', document: gains, sspVersion: '1.0', fmiVersion: '2.0', componentFmus: true });
    const project = { kjt: new Uint8Array(await encodeProjectFile(`${JSON.stringify(pid, null, 4)}\n`, {})), fileName: 'HeatedRoomPid.kjt', requires: pid.requires ?? [], konjugateVersion: 'test', encrypted: false };
    list.push({ name: 'HeatedRoomPid with its project SSP 1.0', kind: 'withProject', document: pid, sspVersion: '1.0', fmiVersion: '2.0', project });
    // The hand-written SSP systems, opened by Konjugate and exported again. The placeholder and Model Exchange ones are left out: their
    // abstract component has no FMU, so no tool can run them.
    const fmus = {
        dahlquist: new Uint8Array(await readFile(join(root, 'examples', 'tutorialFmus', 'Dahlquist.fmu'))),
        feedthrough: new Uint8Array(await readFile(join(root, 'examples', 'tutorialFmus', 'Feedthrough.fmu')))
    };
    const synthetic = Object.entries(syntheticSspCases(fmus)).filter(([name]) => !['placeholder', 'meOnly'].includes(name));
    const ssp1 = ssp1Case({
        thermalEquilibrium: new Uint8Array(await readFile(join(root, 'examples', 'fmi', 'ThermalEquilibrium', 'ThermalEquilibrium.fmu'))),
        pidController: new Uint8Array(await readFile(join(root, 'examples', 'pidController', 'PidController.fmu')))
    });
    for (const [name, item] of [...synthetic, ['ssp1Pid', ssp1]]) {
        const opened = await importSspSystem(readSspArchive(writeSspArchive(item.files), { fileName: item.fileName }), { prepareFmu: libraryPreparer(directory) });
        list.push({ name: `${name} SSP 2.0`, kind: name, document: opened.document, sspVersion: '2.0', fmiVersion: '2.0' });
        if (name === 'ssp1Pid') list.push({ name: `${name} SSP 1.0`, kind: name, document: opened.document, sspVersion: '1.0', fmiVersion: '2.0' });
    }
    return list;
}

// ---- What is known -------------------------------------------------------------------------------------------------------------

// Each case's known differences with OMSimulator, by stage: [{ match, why, below }], every one required to be found (a fixed
// OMSimulator or a changed export shows here) and `below` bounding a run's difference. The evidence for each is in
// tests/fixtures/ssp/omsimulator/README.md.
const why = {
    annotations: 'OMSimulator saves only its own annotations (org.openmodelica)',
    runSettings: 'without kj:Run, Konjugate opens it with the FMUs\' step and at most 2000 samples a run (src/sspImport.mjs)',
    binary: 'OMSimulator cannot read an FMI 3.0 Binary variable ("[getReal] UnSupported Numeric Type: … Binary_output"), so its result file stays empty',
    mapping: 'OMSimulator does not read SSP mapping transformations (its utils.py: "TODO add support for … IntegerMappingTransformation")',
    mappingType: 'without the mapping transformation, OMSimulator refuses a Float64 → Int32 connection ("Type mismatch in connection")',
    mappingSaved: 'OMSimulator saves the connection without the mapping transformation, so the value goes through unmapped',
    notRead: 'the run failed before OMSimulator applied the values',
    dictionary: 'OMSimulator does not read signal dictionaries: a SignalDictionaryReference is not an element it knows',
    enumeration: 'OMSimulator reads an Enumeration parameter value with int(), where SSP writes the item\'s name',
    float64Unit: 'OMSimulator reads an ssv:Float64 value as an FMI 3.0 type object and then refuses its unit ("Unit can only be set for Real values"); an ssv:Real one it reads',
    atStart: 'Konjugate sets a root port through its connection from the first step on, showing its start value at t = 0; OMSimulator passes it on while initializing',
    loop: 'OMSimulator solves the loop between the controller and the room within each step (its log: "Alg. loop (size 3/7)"); Konjugate passes each connection on at the next step. The twin room with its controller inside Konjugate\'s part agrees to OMSimulator\'s 12 digits',
    ordering: 'OMSimulator passes Bodies\' output to the controller within the step, Konjugate at the next: after t = 0 Konjugate\'s command is OMSimulator\'s before the connections pass it on, at every time',
    linearInLoop: 'OMSimulator does not apply a LinearTransformation on a connection inside an algebraic loop it solves (its log: "Alg. loop (size 3/7)"): after t = 0 the controller\'s degC measurement gets the room\'s 288.15 K as it is, so the room cools 15 K below Konjugate\'s; outside a loop (ssp1Pid) it applies it',
    suppressDropped: 'OMSimulator neither reads nor writes suppressUnitConversion (its connection.py), so it saves an SSP 1.0 conversion written out as a LinearTransformation without it, and an SSP reader then converts the units as well as applying the transformation'
};

function omsimulatorExpectations(item) {
    const known = { describe: [], run: [], resave: [] };
    const add = (stage, match, reason, extra = {}) => known[stage].push({ match, why: reason, ...extra });
    const saved = !['dictionary', 'inoutDictionary', 'enumeration'].includes(item.kind) && !(item.kind === 'ssp1Pid' && item.sspVersion === '2.0');
    if (saved) {
        add('resave', /^Konjugate's kj:Run annotation not kept$/, why.annotations);
        if (item.plan.konjugateParts.length) add('resave', /^Konjugate's kj:KonjugatePart annotation not kept$/, why.annotations);
    }
    if (['part', 'pid', 'kelvin', 'withProject'].includes(item.kind)) add('resave', /^run settings lost: /, why.runSettings);
    if (item.kind === 'node' || item.kind === 'spacedName') add('run', /^copy\.copy differs only at t = 0: 0 in Konjugate/, why.atStart);
    if (item.kind === 'withProject') {
        add('run', /^HeatedRoomPidWithItsProject\.Room\.Temperature differs: /, why.loop, { below: 0.05 });
        add('run', /^PidController\.command differs: /, why.loop, { below: 0.6 });
    }
    if (item.kind === 'pid') {
        add('run', /^HeatedRoomPid\.Room\.Temperature differs: /, why.loop, { below: 0.05 });
        add('run', /^PidController\.command differs: /, why.loop, { below: 0.6 });
    }
    if (item.kind === 'kelvin') {
        add('run', /^HeatedRoomPidInKelvin\.Room\.Temperature differs: /, why.linearInLoop, { below: 20 });
        add('run', /^PidController\.command differs: /, why.linearInLoop, { below: 1.01 });
        add('resave', /^changed: system\.connections\[HeatedRoomPidInKelvin\.Room\.Temperature\]\.suppressUnitConversion$/, why.suppressDropped);
        add('resave', /^rerun differs: largest 12\.88\d* \(HeatedRoomPidInKelvin\.Room\.Temperature/, why.suppressDropped);
    }
    if (item.kind === 'nested') add('run', /^ran, but wrote no results$/, why.binary);
    if (item.kind === 'transforms') {
        add('describe', /^OMSimulator lacks: connection Driver\.Int32_output → Linear\.Int32_input integer$/, why.mapping);
        add('describe', /^OMSimulator adds: connection Driver\.Int32_output → Linear\.Int32_input$/, why.mapping);
        add('run', /^ran, but wrote no results$/, why.binary);
        add('resave', /^changed: system\.connections\[Driver\.Int32_output\]\.transformation$/, why.mappingSaved);
        add('resave', /^rerun differs: largest 9 \(Linear\.Int32_output/, why.mappingSaved);
    }
    if (item.kind === 'mapEdge') {
        for (const end of ['Sink\\.Int32_input', 'mappedOut']) {
            add('describe', new RegExp(`^OMSimulator lacks: connection Driver\\.Float64_continuous_output → ${end} integer$`), why.mapping);
            add('describe', new RegExp(`^OMSimulator adds: connection Driver\\.Float64_continuous_output → ${end}$`), why.mapping);
        }
        add('describe', /^value Driver\.Float64_continuous_input: not applied by OMSimulator$/, why.notRead);
        add('run', /^not run: RuntimeError: Failed to add oms_addConnection/, why.mappingType);
        add('resave', /^changed: system\.connections\[Driver\.Float64_continuous_output\]\.transformation$/, why.mappingSaved);
        add('resave', /^rerun differs: largest 9\.0000001 \(Sink\.Int32_output/, why.mappingSaved);
    }
    if (item.kind === 'dictionary') add('describe', /^not read: ValueError: Component 'Reader' not found in system 'Sub'/, why.dictionary);
    if (item.kind === 'inoutDictionary') add('describe', /^not read: ValueError: Component 'SubBus' not found in system 'Sub'/, why.dictionary);
    if (item.kind === 'enumeration') add('describe', /^not read: ValueError: invalid literal for int\(\) with base 10: 'Option 2'$/, why.enumeration);
    if (item.kind === 'ssp1Pid' && item.sspVersion === '2.0') add('describe', /^not read: TypeError: Unit can only be set for Real values\.$/, why.float64Unit);
    if (item.kind === 'ssp1Pid' && item.sspVersion === '1.0') {
        add('run', /^Controller\.command differs: .*after t = 0 it is OMSimulator's value before the connections pass it on, at every time$/, why.ordering, { below: 0.07 });
        add('run', /^command\.command differs: /, `the system output carries Controller.command: ${why.ordering.split(':')[0]}`, { below: 0.07 });
        // Both of the controller's inputs are converted from K, so with the conversion done twice their difference, all the
        // controller uses, is the same, and the rerun is too.
        add('resave', /^changed: system\.connections\[Bodies\.Hot body\.Temperature\]\.suppressUnitConversion$/, why.suppressDropped);
        add('resave', /^changed: system\.connections\[Bodies\.Cold body\.Temperature\]\.suppressUnitConversion$/, why.suppressDropped);
    }
    return known;
}

// ---- The run --------------------------------------------------------------------------------------------------------------------

const fileSafe = (name) => name.replace(/[^A-Za-z0-9]+/g, '-');
try {
    await mkdir(work, { recursive: true });
    const list = await cases();
    const prepared = [];
    for (const item of list) {
        // Exported under the case's name as a person names a project, spaces kept ("HeatedRoomPid in kelvin"; the part Konjugate
        // builds is named without them), but not the version's dot: the system is named after the project, and OMSimulator cannot
        // run a system whose name has a dot ("[addConnector] "0 as a node_follower" is not a valid ident").
        const { bytes, plan } = await buildSspExport(structuredClone(item.document), {
            fmuDirectory: directory, engineOptions, name: item.exportName ?? item.name.replace(/ SSP .*$/, '').replace(/\./g, ''), sspVersion: item.sspVersion, fmiVersion: item.fmiVersion,
            componentFmus: item.componentFmus === true, project: item.project ?? null
        });
        const ssp = join(work, `${fileSafe(item.name)}.ssp`);
        await writeFile(ssp, bytes);
        const run = item.document.runConfigurations.find((entry) => entry.id === item.document.activeRunConfigurationId) ?? item.document.runConfigurations[0];
        prepared.push({ ...item, plan, bytes, ssp, step: Number(run.globalTimeStep), output: Number(run.outputInterval ?? run.globalTimeStep), stop: Number(run.targetTime), csv: join(work, `${fileSafe(item.name)}.csv`), resave: join(work, `${fileSafe(item.name)} back.ssp`) });
    }
    // One OMSimulator process for each SSP: after a run fails, the process cannot create another model ("Failed to create new model").
    const results = new Map();
    for (const item of prepared) {
        const job = join(work, `${fileSafe(item.name)}.job.json`);
        const out = join(work, `${fileSafe(item.name)}.out.json`);
        await writeFile(job, JSON.stringify({ work, out, cases: [{ name: fileSafe(item.name), ssp: item.ssp, csv: item.csv, resave: item.resave, step: item.step, output: item.output, stop: item.stop }] }));
        // OMSimulator's log and errors, kept beside the results: the reason a stage failed is in them.
        const driver = spawnSync(python, ['-I', join(import.meta.dirname, 'sspOmsimulator.py'), job], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
        await writeFile(join(work, `${fileSafe(item.name)}.log`), `${driver.stdout ?? ''}${driver.stderr ?? ''}`);
        if (driver.status !== 0) assert.fail(`${item.name}: OMSimulator's driver failed: ${driver.error?.message ?? driver.stderr?.slice(-2000)}`);
        results.set(item.name, JSON.parse(await readFile(out, 'utf8')).cases[0]);
    }
    const report = [];
    for (const item of prepared) {
        findings.cases += 1;
        const result = results.get(item.name);
        const expected = omsimulatorExpectations(item);
        const lines = [];
        // Konjugate's own run of the package it exported, opened as Konjugate opens it.
        const pkg = readSspArchive(item.bytes, { fileName: `${item.name}.ssp` });
        const opened = await importSspSystem(pkg, { prepareFmu: libraryPreparer(directory) });
        const settings = { targetTime: item.stop, globalTimeStep: item.step, outputInterval: item.output };
        const ours = await runKonjugate(opened.document, settings, `${item.name} (Konjugate)`);

        // 1. What OMSimulator sees.
        const describeFindings = [];
        const notOpened = !result.describe?.ok && result.run === undefined;
        if (!result.describe?.ok) describeFindings.push(`not read: ${result.describe?.error}`);
        else {
            findings.described += 1;
            const mine = ourFacts(pkg);
            const theirs = omsFacts(result.describe, result.run?.values);
            for (const fact of mine.facts) if (!theirs.facts.has(fact)) describeFindings.push(`OMSimulator lacks: ${fact}`);
            for (const fact of theirs.facts) if (!mine.facts.has(fact)) describeFindings.push(`OMSimulator adds: ${fact}`);
            for (const [name, value] of mine.values) {
                if (!theirs.values.has(name)) describeFindings.push(`value ${name}: not applied by OMSimulator`);
                else if (theirs.values.get(name) !== value) describeFindings.push(`value ${name}: ${value} in the SSP, ${theirs.values.get(name)} applied by OMSimulator`);
            }
            if (mine.stopTime !== theirs.stopTime) describeFindings.push(`stop time ${mine.stopTime} in the SSP, ${theirs.stopTime} read by OMSimulator`);
        }

        // 2. OMSimulator's run against Konjugate's.
        const runFindings = [];
        let compared = null;
        if (notOpened) { /* not read, so neither run nor saved */ } else if (!result.run?.ok) runFindings.push(`not run: ${result.run?.error ?? 'no result file'}`);
        else {
            findings.ran += 1;
            const columns = await omsResults(result.run.csv);
            if (![...columns.values()].some((values) => values.after.size)) runFindings.push('ran, but wrote no results');
            else {
                compared = compareWithOms(opened.document, ours, columns);
                for (const entry of compared.compared) {
                    findings.values += entry.count;
                    if (entry.largest === 0) continue;
                                        const onlyAtStart = entry.laterLargest === 0 && entry.start && entry.start.ours !== entry.start.theirs;
                    const text = onlyAtStart
                        ? `${entry.name} differs only at t = 0: ${entry.start.ours} in Konjugate, ${entry.start.theirs} in OMSimulator`
                        : `${entry.name} differs: largest ${entry.largest.toPrecision(3)} at t = ${entry.at} s (of ${entry.size.toPrecision(3)})${entry.asBefore ? '; after t = 0 it is OMSimulator\'s value before the connections pass it on, at every time' : ''}`;
                    runFindings.push({ text, largest: entry.largest });
                }
                for (const name of compared.missing) runFindings.push(`${name}: not in OMSimulator's results`);
            }
        }

        // 3. What OMSimulator saves, opened by Konjugate and run.
        const saveFindings = [];
        if (notOpened) { /* not read */ } else if (!result.resave?.ok) saveFindings.push(`not saved: ${result.resave?.error}`);
        else {
            findings.saved += 1;
            try {
                const back = await importSspSystem(readSspArchive(new Uint8Array(await readFile(result.resave.ssp)), { fileName: `${item.name} back.ssp` }), { prepareFmu: libraryPreparer(directory) });
                findings.reopened += 1;
                for (const entry of back.report.notBroughtIn) saveFindings.push(`reopened without ${entry.name} (${entry.kind}: ${entry.reason})`);
                // What OMSimulator changed in the package: Konjugate's own annotations, and anything the round trip promises to keep.
                const backPkg = readSspArchive(new Uint8Array(await readFile(result.resave.ssp)), { fileName: `${item.name} back.ssp` });
                const annotations = (text) => new Set(text.match(/<kj:[A-Za-z]+/g)?.map((tag) => tag.slice(1)) ?? []);
                const backAnnotations = annotations(backPkg.ssds.length ? new TextDecoder().decode(backPkg.read(backPkg.ssds[0])) : '');
                for (const tag of annotations(item.plan.files[pkg.ssds[0]] ?? '')) if (!backAnnotations.has(tag)) saveFindings.push(`Konjugate's ${tag} annotation not kept`);
                for (const path of shapePaths(sspShape(pkg), sspShape(backPkg))) saveFindings.push(`changed: ${path}`);
                if (item.project && !backPkg.names.includes(includedProjectPath)) saveFindings.push('Konjugate\'s project in extra/com.konjugate/ not kept');
                // A system another tool saved over the project's: opening it must say the system changed (the project recommends FMUs).
                if (item.project && backPkg.names.includes(includedProjectPath)) {
                    const included = readIncludedProject(backPkg);
                    if (!included?.changed.length) saveFindings.push('Konjugate\'s project offered as unchanged after OMSimulator saved the system');
                }
                const backRun = back.document.runConfigurations[0];
                if (backRun.globalTimeStep !== item.step || backRun.outputInterval !== item.output) {
                    saveFindings.push(`run settings lost: step ${backRun.globalTimeStep} s and output every ${backRun.outputInterval} s reopened, ${item.step} s and ${item.output} s exported`);
                }
                // Run with the exported settings, so what the structure gives back is compared.
                const again = await runKonjugate(back.document, settings, `${item.name} (saved by OMSimulator)`);
                const comparison = compareSspRuns({ original: { document: opened.document, samples: ours, settings }, opened: { document: back.document, samples: again, settings }, modelName: item.name });
                if (comparison.status !== 'identical') saveFindings.push(`rerun differs: largest ${comparison.largest} (${comparison.first?.name} at t = ${comparison.first?.time} s)`);
                if (comparison.notInExport.length) saveFindings.push(`rerun: not compared ${comparison.notInExport.join(', ')}`);
            } catch (error) {
                saveFindings.push(`not reopened: ${error.message}`);
            }
        }

        // Every finding is one the expectations name, with why; and each expectation is met.
        for (const [stageName, found] of [['describe', describeFindings], ['run', runFindings], ['resave', saveFindings]]) {
            // A finding is a text, or { text, largest } for a run's difference, which a known one holds `below` a bound.
            const known = expected[stageName] ?? [];
            const textOf = (finding) => (typeof finding === 'string' ? finding : finding.text);
            const explains = (entry, finding) => entry.match.test(textOf(finding)) && (entry.below === undefined || finding.largest < entry.below);
            const unexplained = found.filter((finding) => !known.some((entry) => explains(entry, finding))).map(textOf);
            const unmet = known.filter((entry) => entry.required !== false && !found.some((finding) => explains(entry, finding)));
            for (const finding of found) {
                const entry = known.find((candidate) => explains(candidate, finding));
                lines.push(`  ${stageName}: ${textOf(finding)}${entry ? ` (${entry.why})` : ' (NOT EXPLAINED)'}`);
            }
            report.push({ name: item.name, stageName, unexplained, unmet: unmet.map((entry) => String(entry.match)) });
        }
        const status = [['read', result.describe?.ok], ['run', result.run?.ok], ['saved', result.resave?.ok]].map(([what, ok]) => `${ok ? '' : 'not '}${what}`).join(', ');
        console.log(`${lines.length ? '•' : '✓'} ${item.name}: ${status}${compared ? `; ${compared.compared.length} states compared with OMSimulator's run` : ''}.`);
        for (const line of lines) console.log(line);
    }
    const failures = report.filter((entry) => entry.unexplained.length || entry.unmet.length);
    assert.deepEqual(failures, [], 'Every difference with OMSimulator is a known one, and every known one is still there.');
    console.log(`✓ OMSimulator: ${findings.cases} SSPs Konjugate exported; ${findings.described} read, ${findings.ran} run (${findings.values} values compared with Konjugate's), ${findings.saved} saved back and ${findings.reopened} of those opened and run again by Konjugate; every difference listed above is a known one.`);
} finally {
    // KONJUGATE_OMSIMULATOR_KEEP=1 keeps the exports, OMSimulator's results, logs and saved packages, and says where.
    if (process.env.KONJUGATE_OMSIMULATOR_KEEP) console.log(`Kept: ${work}`);
    else await rm(directory, { recursive: true, force: true });
}
