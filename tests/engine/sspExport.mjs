/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// Konjugate → SSP → Konjugate (docs/proposals/ssp.md, stage 4, The round trip): projects exported as SSP by File › Export › SSP…'s
// own code (src/sspExportBuild.mjs), each SSD and parameter set checked against the official schemas, the package opened again as
// the app opens one (src/sspImport.mjs), and both run with the same settings, their states compared by name as Open it and compare
// does (src/fmuComparison.mjs compareSspRuns). Expected: the same numbers, bit for bit, on every platform: the part Konjugate builds is
// an FMU of Konjugate's FMU export, which rounds each equation as the engine's interpreter does (src/codeExport.mjs,
// KONJUGATE_AS_INTERPRETED). A case that is not bit for bit fails, named by its first state and time; before it fails, its export is built
// again with each multiply-add rounded once and run, and the failure says whether the difference is that rounding
// (tests/engine/fixtures/multiplyAddRounding.mjs; tests/engine/multiplyAddRounding.mjs holds both roundings on a model made for it).
//
// The projects:
//   1. The shipped FMI examples (scripts/fmiExamples.mjs): ThermalEquilibrium, SpringMassDamper and HeatedRoom (a C++ program),
//      each exported with FMI 2.0 and FMI 3.0 for the part Konjugate builds; ThermalEquilibrium also as SSP 1.0.
//   2. Each shipped example FMU (examples/fmi, FMI 2.0 and 3.0) as an FMU node beside a part Konjugate runs: a state following an
//      FMU output through a relationship, and an Update a setting relationship copies the output to.
//   3. The PID controller example (examples/pidController/HeatedRoomPid.kjt): an OpenModelica FMU driving a room written in Konjugate,
//      beside the same room with the controller in Konjugate.
//   4. OMSimulator's Nested system with a part added in Konjugate: a nested system holding an FMU, a unit conversion on a connection,
//      a state following the FMU's output and a new root port set from it.
//   5. Components as their own FMUs (stage 5): two instances of one component sharing its FMU, chained (a gain a one-step delay changes),
//      and the Replace with its FMU host (in ports, an out port, an exposed parameter with the instance's own value). Each connection at a
//      component's port adds a one-step delay, so the opened SSP is compared with a Konjugate run that has the same delays: the project
//      with each component instance replaced by an FMU node of the component's FMU (src/fmuReplacement.mjs, the app's own Replace with its
//      FMU), which Konjugate couples one step late as it couples every FMU node. Expected bit for bit against that; against the original,
//      a difference Open it and compare says is the delays' (with their number). The same projects without the option stay bit for bit.
//   6. Include the Konjugate project (stage 5): the PID controller exported with its project; the package's record checked, the project
//      opened from it as the app opens it (its FMU installed from the package) giving the project's own text byte for byte, the FMU side
//      still opening and running bit for bit, and a package another tool changed (its SSD, an FMU) or a project of a newer Konjugate told.
//
//   node tests/engine/sspExport.mjs

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runWithEngine, validateWithEngine } from '../../src/engineAdapter.mjs';
import { decodeProjectBundle } from '../../src/projectFile.mjs';
import { installOrReuseFmu } from '../../src/fmuPackage.mjs';
import { executionProjectDocument } from '../../src/subsystems.mjs';
import { stripEdgeGroups } from '../../src/edgeGroups.mjs';
import { readSspArchive } from '../../src/sspPackage.mjs';
import { importSspSystem } from '../../src/sspImport.mjs';
import { buildSspExport } from '../../src/sspExportBuild.mjs';
import { compareSspRuns } from '../../src/fmuComparison.mjs';
import { exportDocument, fmiExamples } from '../../scripts/fmiExamples.mjs';
import { exampleFmuHere, libraryPreparer, root, fixtures } from '../sspFixtures.mjs';
import { fmuBesideKonjugate, kelvinPid, nestedWithKonjugatePart } from '../sspExportCases.mjs';
import { buildFused, mismatchMessage } from './fixtures/multiplyAddRounding.mjs';
import { chainedGains } from '../sspExportCases.mjs';
import { replacementHost } from '../fixtures/fmuReplacementHost.mjs';
import { describeInstalledFmuPorts } from '../../src/fmuDescription.mjs';
import { replaceInstanceWithFmu } from '../../src/fmuReplacement.mjs';
import { decodeProjectBundle as decodeBundle, encodeProjectFile } from '../../src/projectFile.mjs';
import { installProjectAttachments } from '../../src/fmuPackage.mjs';
import { packageFmuAttachments, readIncludedProject, includedProjectPath, includedRecordPath } from '../../src/sspIncludedProject.mjs';
import { writeSspArchive } from '../../src/sspPackage.mjs';
import { unzipSync } from 'fflate';

const engineOptions = { applicationPath: root, resourcesPath: '', packaged: false };
const xmllint = ['/usr/bin/xmllint', '/opt/homebrew/bin/xmllint', '/usr/local/bin/xmllint'].find((path) => existsSync(path))
    ?? (() => { try { execFileSync('xmllint', ['--version'], { stdio: 'ignore' }); return 'xmllint'; } catch { return null; } })();
const schemaFiles = { ssd: 'SystemStructureDescription.xsd', ssv: 'SystemStructureParameterValues.xsd', ssb: 'SystemStructureSignalDictionary.xsd' };
// On Windows, which has no xmllint, the schema checks are skipped and say so once, as tests/sspModel.test.mjs skips them: the files
// written are the same on every computer, and Linux and macOS check them. Missing on Linux or macOS is a failure, never a silent pass.
let schemaSkipSaid = false;
function schemaCheckSkipped() {
    if (xmllint || process.platform !== 'win32') return false;
    if (!schemaSkipSaid) console.log('  (skipping the schema checks: xmllint is not available on Windows; they run on Linux and macOS)');
    schemaSkipSaid = true;
    return true;
}

const directory = await mkdtemp(join(tmpdir(), 'konjugateSspExport-'));
const summary = { exports: 0, values: 0, schemaChecked: 0 };

// Every SSD, parameter set and signal dictionary of an export, against the official schema of its version.
async function assertSchemaValid(plan, what) {
    if (schemaCheckSkipped()) return;
    assert.ok(xmllint, `${what}: schema check not run: xmllint (libxml2) is missing, and it is needed to check exported SSP files against the official schemas.`);
    for (const [path, text] of Object.entries(plan.files)) {
        const kind = path.endsWith('.ssd') ? 'ssd' : path.endsWith('.ssv') ? 'ssv' : path.endsWith('.ssb') ? 'ssb' : null;
        if (!kind) continue;
        const file = join(directory, `checked.${kind}`);
        await writeFile(file, text);
        const schema = join(fixtures, 'schema', plan.sspVersion === '1.0' ? '1.0.1' : '2.0.1', schemaFiles[kind]);
        try {
            execFileSync(xmllint, ['--noout', '--schema', schema, file], { stdio: 'pipe' });
        } catch (error) {
            assert.fail(`${what}: ${path} is not valid SSP ${plan.sspVersion}:\n${error.stderr?.toString() ?? error.message}`);
        }
        summary.schemaChecked += 1;
    }
}

async function run(document, configuration, what) {
    const flat = stripEdgeGroups(executionProjectDocument(document));
    flat.requires = (flat.requires ?? []).filter((entry) => entry !== 'fmuAttachments' && entry !== 'fmuStartValues');
    const validation = await validateWithEngine(JSON.stringify(flat), { ...engineOptions, fmuDirectory: directory, disabledFmuKeys: [] });
    const errors = (validation.report?.issues ?? []).filter((issue) => issue.severity === 'error');
    assert.deepEqual(errors.map((issue) => `${issue.location?.kind} ${issue.location?.entityId}: ${issue.message}`), [], `${what}: the model is valid.`);
    const outcome = await runWithEngine(JSON.stringify(flat), { ...configuration, pacing: { mode: 'fastest' } }, { ...engineOptions, fmuDirectory: directory, disabledFmuKeys: [] });
    if (!outcome.available) throw new Error(`${what}: the engine was not available.`);
    if (outcome.error || !outcome.result) throw new Error(`${what}: the run failed: ${outcome.error ?? outcome.diagnostics ?? 'no result'}`);
    return outcome.result.samples;
}

// The SSP of `document` opened again as the app opens one: { bytes, plan, opened }. `build` goes to each part's FMU export (the
// rounding a test asks for, and the compiler that can build it).
async function exportAndOpen(document, { what, sspVersion, fmiVersion, build = {}, componentFmus = false, project = null }) {
    const { bytes, plan } = await buildSspExport(structuredClone(document), { fmuDirectory: directory, engineOptions, name: what.replace(/[^A-Za-z0-9 ]+/g, ' ').trim(), sspVersion, fmiVersion, build, componentFmus, project });
    const opened = await importSspSystem(readSspArchive(bytes, { fileName: `${what}.ssp` }), { prepareFmu: libraryPreparer(directory) });
    return { bytes, plan, opened };
}

// Whether two runs of the same project are the same, bit for bit: every sample's time and every state's value.
const sameRun = (a, b) => a.length === b.length && a.every((sample, index) => sample.time === b[index].time && sample.states.length === b[index].states.length
    && sample.states.every((state, column) => state.stateId === b[index].states[column].stateId && Object.is(state.value, b[index].states[column].value)));

// Exports `document`, checks the files, opens the package, runs both and compares: bit for bit, or a failure that says whether the
// difference is multiply-add rounding (the export built again with each multiply-add rounded once, and run). Returns the comparison.
// `notCompared` lists exactly the states the opened SSP cannot show.
async function roundTrip(document, { what, sspVersion = '2.0', fmiVersion = '2.0', expectParts = null, notCompared: expectedNotCompared = [], project = null }) {
    const { bytes, plan, opened } = await exportAndOpen(document, { what, sspVersion, fmiVersion, project });
    assert.equal(opened.report.extraFiles, undefined, `${what}: Konjugate's own files in extra/ are not another tool's.`);
    assert.equal(plan.sspVersion, sspVersion);
    if (expectParts !== null) assert.equal(plan.konjugateParts.length, expectParts, `${what}: ${plan.konjugateParts.length} parts Konjugate builds, not ${expectParts}.`);
    await assertSchemaValid(plan, what);
    assert.deepEqual(opened.report.notBroughtIn, [], `${what}: everything Konjugate exported comes back in.`);
    const configuration = document.runConfigurations.find((item) => item.id === document.activeRunConfigurationId) ?? document.runConfigurations[0];
    const settings = { targetTime: configuration.targetTime, globalTimeStep: configuration.globalTimeStep, outputInterval: configuration.outputInterval ?? configuration.globalTimeStep };
    // The opened project's run is the original's: the export says the step and output interval in its own annotation.
    const openedRun = opened.document.runConfigurations[0];
    assert.equal(openedRun.globalTimeStep, settings.globalTimeStep, `${what}: the opened project's step is the original's.`);
    assert.equal(openedRun.outputInterval, settings.outputInterval, `${what}: the opened project's output interval is the original's.`);
    // Each runs with its own settings (the opened one's as the SSP brought them back), to the same end.
    const openedSettings = { targetTime: settings.targetTime, globalTimeStep: openedRun.globalTimeStep, outputInterval: openedRun.outputInterval };
    const original = await run(document, settings, `${what} (original)`);
    const back = await run(opened.document, openedSettings, `${what} (opened)`);
    const comparison = compareSspRuns({ original: { document, samples: original, settings }, opened: { document: opened.document, samples: back, settings: openedSettings }, modelName: what });
    assert.ok(comparison.values > 0, `${what}: no state was compared (${comparison.title}).`);
    assert.equal(comparison.values, comparison.compared * original.length, `${what}: every state compared at every time of the original's run.`);
    assert.deepEqual(comparison.notInExport, expectedNotCompared, `${what}: the states the opened SSP does not show.`);
    if (!comparison.status.startsWith('identical')) {
        // The second build only when the first does not match: each multiply-add rounded once, run as the opened one was.
        const again = await buildFused(async (compiler) => {
            const fused = await exportAndOpen(document, { what, sspVersion, fmiVersion, build: { rounding: 'fused', ...(compiler ? { compiler } : {}) } });
            return run(fused.opened.document, openedSettings, `${what} (opened, built with each multiply-add rounded once)`);
        }, directory);
        const fusedComparison = again.skipped ? null : compareSspRuns({ original: { document, samples: original, settings }, opened: { document: opened.document, samples: again.value, settings: openedSettings }, modelName: what });
        const fused = again.skipped ? { skipped: again.skipped } : { matchesEngine: fusedComparison.status.startsWith('identical'), matchesExport: sameRun(again.value, back) };
        const first = comparison.first && { name: comparison.first.name, time: comparison.first.time, original: comparison.first.original, export: comparison.first.opened };
        assert.fail(`${mismatchMessage(what, first, fused)} ${comparison.title} ${comparison.lines.join(' ')}`);
    }
    summary.exports += 1;
    summary.values += comparison.values;
    const notCompared = comparison.notInExport.length ? `; inside the part Konjugate built, not compared: ${comparison.notInExport.join(', ')}` : '';
    console.log(`✓ ${what} (SSP ${sspVersion}, FMI ${plan.fmiVersion}${project ? ', with its project' : ''}): bit for bit over ${comparison.compared} states, ${comparison.values} values${notCompared}.`);
    return { comparison, plan, opened, bytes };
}

// Components as their own FMUs: the project exported with the option, opened again and run, compared with the Konjugate run that has the
// same delays (`instances`: the component instances, each replaced by an FMU node of its component's FMU taken from the package, as
// Replace with its FMU does in the app) bit for bit, and with the original as Open it and compare does, which says the delays.
async function componentRoundTrip(document, { what, instances, fmiVersion = '2.0', sspVersion = '2.0', expectCuts, expectFiles }) {
    const { bytes, plan, opened } = await exportAndOpen(document, { what, sspVersion, fmiVersion, componentFmus: true });
    await assertSchemaValid(plan, what);
    assert.deepEqual(opened.report.notBroughtIn, [], `${what}: everything Konjugate exported comes back in.`);
    assert.equal(plan.componentCuts, expectCuts, `${what}: ${plan.componentCuts} cuts at components' ports, not ${expectCuts}.`);
    assert.deepEqual(plan.componentParts.map((part) => part.path), expectFiles, `${what}: the components' FMUs.`);
    const pkg = readSspArchive(bytes, { fileName: `${what}.ssp` });
    // The reference: each instance replaced by an FMU node of its component's FMU, which every instance of the component shares.
    let reference = structuredClone(document);
    for (const [instanceName, subsystemId] of Object.entries(instances)) {
        const part = plan.componentParts.find((item) => item.instances.includes(instanceName));
        assert.ok(part, `${what}: ${instanceName} is an instance of a component's FMU.`);
        const installed = await installOrReuseFmu(directory, Buffer.from(pkg.read(part.path)));
        const fmuPorts = await describeInstalledFmuPorts(directory, installed.guid, installed.version);
        reference = replaceInstanceWithFmu(reference, subsystemId, { fmuPorts, guid: installed.guid, version: installed.version }).document;
    }
    const configuration = document.runConfigurations.find((item) => item.id === document.activeRunConfigurationId) ?? document.runConfigurations[0];
    const settings = { targetTime: configuration.targetTime, globalTimeStep: configuration.globalTimeStep, outputInterval: configuration.outputInterval ?? configuration.globalTimeStep };
    const back = await run(opened.document, settings, `${what} (opened)`);
    const referenceRun = await run(reference, settings, `${what} (each component replaced by its FMU)`);
    const same = compareSspRuns({ original: { document: reference, samples: referenceRun, settings }, opened: { document: opened.document, samples: back, settings }, modelName: `${what} with each component its FMU` });
    assert.equal(same.status, 'identical', `${what}: the SSP gives the run with the same delays bit for bit: ${same.title} ${same.lines.join(' ')}`);
    // Against the original, as Open it and compare compares: the delays said, with their number.
    const originalRun = await run(document, settings, `${what} (original)`);
    const against = compareSspRuns({ original: { document, samples: originalRun, settings }, opened: { document: opened.document, samples: back, settings }, modelName: what, addedDelays: plan.componentCuts });
    assert.ok(['delays', 'identical', 'identicalPartial'].includes(against.status), `${what}: against the original, only the delays' differences: ${against.title}`);
    if (against.status === 'delays') assert.match(against.title, new RegExp(`${expectCuts} one-step delay`));
    summary.exports += 1;
    summary.values += same.values;
    console.log(`✓ ${what} (Components as their own FMUs, SSP ${sspVersion}, FMI ${plan.fmiVersion}): ${plan.componentParts.length} component FMU${plan.componentParts.length === 1 ? '' : 's'}, ${plan.componentCuts} cuts; bit for bit against each component replaced by its FMU over ${same.compared} states, ${same.values} values; against the original: ${against.title}`);
    return { plan, opened, bytes };
}

try {
    // ---- 1. The shipped FMI examples, as SSP: one part Konjugate builds ---------------------------------------------------------
    for (const example of fmiExamples) {
        const document = await exportDocument(example);
        document.runConfigurations[0].targetTime = example.stopTime;
        for (const fmiVersion of ['2.0', '3.0']) await roundTrip(document, { what: example.name, fmiVersion, expectParts: 1 });
    }
    const thermal = await exportDocument(fmiExamples[0]);
    thermal.runConfigurations[0].targetTime = fmiExamples[0].stopTime;
    const { plan: ssp1 } = await roundTrip(thermal, { what: 'ThermalEquilibrium', sspVersion: '1.0' });
    assert.ok(ssp1.ssp1.fits, 'ThermalEquilibrium fits in SSP 1.0.');
    assert.match(ssp1.files['SystemStructure.ssd'], /version="1\.0"/);

    // ---- 2. Each shipped example FMU as a node beside a part Konjugate runs ---------------------------------------------------
    for (const example of fmiExamples) {
        for (const fmiVersion of ['2.0', '3.0']) {
            const fmuPath = await exampleFmuHere(example, fmiVersion, directory);
            const document = await fmuBesideKonjugate(directory, fmuPath, { step: example.stepSize, output: example.stepSize, stop: example.stopTime });
            const { plan } = await roundTrip(document, { what: `${example.name} FMI ${fmiVersion} as a node`, fmiVersion, expectParts: 1 });
            assert.equal(plan.fmuFiles.length, 1);
            if (fmiVersion === '3.0') assert.ok(plan.ssp1.needs2.some((item) => item.key === 'sspExport.needs2.fmi3'), 'An FMI 3.0 FMU needs SSP 2.0, and says so.');
        }
    }

    // ---- 3. The PID controller example --------------------------------------------------------------------------------------
    const bundle = await decodeProjectBundle(await readFile(join(root, 'examples', 'pidController', 'HeatedRoomPid.kjt')));
    for (const attachment of bundle.attachments ?? []) await installOrReuseFmu(directory, Buffer.from(attachment.buffer));
    const pid = JSON.parse(bundle.content);
    // Its room's heat balance, P·heater − UA·(T − outside), is a multiply-add the engine rounds as two operations: bit for bit only as the
    // export writes it (KONJUGATE_AS_INTERPRETED). Room.Heater is the built FMU's input, set from PidController.command, which is
    // compared: the SSP shows the connection, not a state of its own.
    for (const fmiVersion of ['2.0', '3.0']) {
        await roundTrip(pid, { what: 'HeatedRoomPid', fmiVersion, expectParts: 1, notCompared: ['Room.Heater'] });
    }

    // ---- 3b. SSP 1.0: an FMI 2.0 FMU node and a part Konjugate runs, connected through a unit conversion -------------------------
    // The PID controller's room in kelvin (its start and outside temperature shifted with it, so the same physics), read by the
    // controller's measurement in degC through the binding's unit conversion: the SSP 1.0 connection carries K → degC as an explicit
    // linear transformation with unit conversion off (tools that read 1.0 do not convert units), and the connectors keep their units.
    const kelvin = kelvinPid(pid);
    const controller = kelvin.nodes.find((node) => node.implementation?.kind === 'fmi');
    const { plan: kelvinPlan } = await roundTrip(kelvin, {
        what: 'HeatedRoomPid in kelvin', sspVersion: '1.0', expectParts: 1, notCompared: ['Room.Heater']
    });
    assert.ok(kelvinPlan.ssp1.fits, 'An FMI 2.0 FMU and Konjugate\'s FMI 2.0 part fit SSP 1.0.');
    const measured = kelvinPlan.ssd.system.connections.find((connection) => connection.endElement === controller.name && connection.endConnector === 'measurement');
    assert.deepEqual(measured && [measured.transformation, measured.suppressUnitConversion], [{ kind: 'linear', factor: 1, offset: -273.15 }, true], 'The measurement is connected through K → degC written out, unit conversion off.');
    const unitOf = (elementName, connectorName) => kelvinPlan.ssd.system.elements.find((element) => element.name === elementName).connectors.find((connector) => connector.name === connectorName).type.unit;
    assert.deepEqual([unitOf(measured.startElement, measured.startConnector), unitOf(measured.endElement, measured.endConnector)], ['K', 'degC']);
    assert.deepEqual(kelvinPlan.ssd.units.filter((unit) => ['K', 'degC'].includes(unit.name)).map((unit) => [unit.name, unit.baseUnit]).sort(), [['K', { K: 1 }], ['degC', { K: 1, offset: 273.15 }]]);

    // ---- 4. A nested system with an FMU, and a part added in Konjugate --------------------------------------------------------
    const withPort = await nestedWithKonjugatePart(directory);
    const { plan: nestedPlan } = await roundTrip(withPort, { what: 'Nested with a Konjugate part', expectParts: 1 });
    assert.ok(nestedPlan.ssd.system.elements.some((element) => element.kind === 'system' && element.name === 'Sub'), 'The nested system stays a nested system.');
    assert.ok(nestedPlan.ssd.system.connectors.some((connector) => connector.name === 'probeOut' && connector.kind === 'output'), 'The new root port is a system connector.');

    // ---- 5. Components as their own FMUs ---------------------------------------------------------------------------------------
    // Two instances of one component share its FMU, their gains (2 and 3) in the parameter set; three cuts: ramp → GainA, GainA → GainB,
    // GainB → sink.
    const gains = chainedGains();
    const { plan: gainsPlan } = await componentRoundTrip(gains.document, { what: 'Chained gains', instances: gains.instances, expectCuts: 3, expectFiles: ['resources/Gain.fmu'] });
    const gainsSsv = Object.entries(gainsPlan.files).find(([path]) => path.endsWith('.ssv'))[1];
    assert.match(gainsSsv, /name="GainA\.k"[\s\S]*?value="2"/);
    assert.match(gainsSsv, /name="GainB\.k"[\s\S]*?value="3"/);
    assert.equal(gainsPlan.ssd.system.elements.filter((element) => element.source === 'resources/Gain.fmu').length, 2, 'Both instances are components sharing resources/Gain.fmu.');
    await componentRoundTrip(gains.document, { what: 'Chained gains', instances: gains.instances, fmiVersion: '3.0', expectCuts: 3, expectFiles: ['resources/Gain.fmu'] });
    await componentRoundTrip(gains.document, { what: 'Chained gains', instances: gains.instances, sspVersion: '1.0', expectCuts: 3, expectFiles: ['resources/Gain.fmu'] });
    // The Replace with its FMU host: setpoint and measurement in ports read from the room and thermostat, the command driving a valve.
    const host = replacementHost();
    host.document.runConfigurations[0].targetTime = 3;
    await componentRoundTrip(host.document, { what: 'Ported controller host', instances: { 'Ported controller': host.subsystemId }, expectCuts: 3, expectFiles: ['resources/PortedController.fmu'] });
    // Without the option, the same projects are one part Konjugate builds, bit for bit with the original as before. The part's FMU names
    // a component's states after their nodes alone (as FMU export names every state), so the instances' states are not compared by name.
    await roundTrip(gains.document, { what: 'Chained gains', expectParts: 1, notCompared: ['GainA.Input.U', 'GainA.Output.Y', 'GainB.Input.U', 'GainB.Output.Y'] });
    await roundTrip(host.document, { what: 'Ported controller host', expectParts: 1, notCompared: ['Ported controller.Setpoint.Setpoint', 'Ported controller.Measurement.Measurement', 'Ported controller.Controller.Integral', 'Ported controller.Counter.Count'] });

    // ---- 6. Include the Konjugate project -----------------------------------------------------------------------------------------
    // The project's text as the window's Save sends it, made a .kjt as main makes it (without its FMUs, which the package holds).
    const pidText = `${JSON.stringify(pid, null, 4)}\n`;
    const included = { kjt: new Uint8Array(await encodeProjectFile(pidText, {})), fileName: 'HeatedRoomPid.kjt', requires: pid.requires ?? [], konjugateVersion: '9.9.9', encrypted: false };
    // The SSP side opens as FMUs as it does without the project, and runs as the project does, bit for bit.
    const { bytes: withProject, plan: projectPlan } = await roundTrip(pid, { what: 'HeatedRoomPid', expectParts: 1, notCompared: ['Room.Heater'], project: included });
    const projectPkg = readSspArchive(withProject, { fileName: 'withProject.ssp' });
    const offered = readIncludedProject(projectPkg);
    assert.ok(offered, 'The package includes the project.');
    assert.deepEqual([offered.fileName, offered.konjugateVersion, offered.encrypted, offered.unknownRequirement, offered.newerRecord, offered.changed], ['HeatedRoomPid.kjt', '9.9.9', false, null, false, []]);
    const record = JSON.parse(new TextDecoder().decode(projectPkg.read(includedRecordPath)));
    assert.deepEqual(Object.keys(record.files), Object.keys({ ...projectPlan.files, ...Object.fromEntries(projectPlan.konjugateParts.map((part) => [part.path, 1])), ...Object.fromEntries(projectPlan.fmuFiles.map((file) => [file.path, 1])) }).sort(), 'The record holds the SHA-256 of every file of the system.');
    // Opened as main opens it: decoded, its FMU installed from the package by the SHA-256 its node names; its text the project's own.
    const opening = await decodeBundle(offered.bytes());
    assert.equal(opening.content, pidText, 'The included project is the project\'s own text, byte for byte.');
    const attachments = packageFmuAttachments(projectPkg, opening.content);
    const controllerNode = pid.nodes.find((node) => node.implementation?.kind === 'fmi');
    assert.deepEqual(attachments.map((attachment) => attachment.sha256), [controllerNode.implementation.fmuSha256], 'The project\'s FMU comes from the package.');
    const placed = await installProjectAttachments(directory, opening.content, attachments);
    const pidOpened = JSON.parse(placed.content);
    const pidSettings = { targetTime: pid.runConfigurations[0].targetTime, globalTimeStep: pid.runConfigurations[0].globalTimeStep, outputInterval: pid.runConfigurations[0].outputInterval ?? pid.runConfigurations[0].globalTimeStep };
    assert.ok(sameRun(await run(pidOpened, pidSettings, 'HeatedRoomPid opened from its SSP\'s project'), await run(pid, pidSettings, 'HeatedRoomPid')), 'The project opened from the SSP runs as the project does, bit for bit.');
    // Another tool saved the package since: its SSD edited, an FMU gone, a file added; each is told.
    const entries = unzipSync(withProject);
    const edited = { ...entries, 'SystemStructure.ssd': new TextEncoder().encode(new TextDecoder().decode(entries['SystemStructure.ssd']).replace('generationTool="Konjugate"', 'generationTool="Another tool"')) };
    const fmuPath = projectPlan.fmuFiles[0].path;
    delete edited[fmuPath];
    edited['resources/Extra.ssv'] = new TextEncoder().encode('<x/>');
    const changed = readIncludedProject(readSspArchive(writeSspArchive(edited), { fileName: 'changed.ssp' }));
    assert.deepEqual(changed.changed, [{ path: 'SystemStructure.ssd', how: 'changed' }, { path: 'resources/Extra.ssv', how: 'added' }, { path: fmuPath, how: 'missing' }].sort((a, b) => (a.path < b.path ? -1 : 1)));
    // A project needing a feature this Konjugate does not know, and a record of a later version, are told: neither is offered.
    const newerRecord = { ...record, requires: [...record.requires, 'aFeatureOfLater'] };
    const newer = readIncludedProject(readSspArchive(writeSspArchive({ ...entries, [includedRecordPath]: new TextEncoder().encode(JSON.stringify(newerRecord)) }), { fileName: 'newer.ssp' }));
    assert.equal(newer.unknownRequirement, 'aFeatureOfLater');
    const laterForm = readIncludedProject(readSspArchive(writeSspArchive({ ...entries, [includedRecordPath]: new TextEncoder().encode(JSON.stringify({ ...record, version: 2 })) }), { fileName: 'later.ssp' }));
    assert.equal(laterForm.newerRecord, true);
    assert.ok(projectPkg.names.includes(includedProjectPath));
    console.log('✓ Include the Konjugate project: the record holds every file of the system, the project opens from the SSP byte for byte with its FMU from the package and runs bit for bit; changes by another tool and a newer project are told.');

    console.log(`✓ Konjugate → SSP → Konjugate: ${summary.exports} exports opened and run again, every one bit for bit, ${summary.values} values compared; ${summary.schemaChecked} SSD, SSV and SSB files valid against the official schemas.`);
} finally {
    await rm(directory, { recursive: true, force: true });
}
