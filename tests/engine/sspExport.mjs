/* Copyright © 2026 Zenin Easa Panthakkalakath */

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
import { exampleFolder, exportDocument, fmiExamples } from '../../scripts/fmiExamples.mjs';
import { libraryPreparer, root, fixtures } from '../sspFixtures.mjs';
import { fmuBesideKonjugate, kelvinPid, nestedWithKonjugatePart } from '../sspExportCases.mjs';
import { buildFused, mismatchMessage } from './fixtures/multiplyAddRounding.mjs';

const engineOptions = { applicationPath: root, resourcesPath: '', packaged: false };
const xmllint = ['/usr/bin/xmllint', '/opt/homebrew/bin/xmllint', '/usr/local/bin/xmllint'].find((path) => existsSync(path))
    ?? (() => { try { execFileSync('xmllint', ['--version'], { stdio: 'ignore' }); return 'xmllint'; } catch { return null; } })();
const schemaFiles = { ssd: 'SystemStructureDescription.xsd', ssv: 'SystemStructureParameterValues.xsd', ssb: 'SystemStructureSignalDictionary.xsd' };

const directory = await mkdtemp(join(tmpdir(), 'konjugateSspExport-'));
const summary = { exports: 0, values: 0, schemaChecked: 0 };

// Every SSD, parameter set and signal dictionary of an export, against the official schema of its version.
async function assertSchemaValid(plan, what) {
    // Without xmllint the files cannot be checked, and a run that cannot check them fails: the release checks run on Linux and macOS,
    // where it is installed (on Windows install libxml2's xmllint to run this test).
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
async function exportAndOpen(document, { what, sspVersion, fmiVersion, build = {} }) {
    const { bytes, plan } = await buildSspExport(structuredClone(document), { fmuDirectory: directory, engineOptions, name: what.replace(/[^A-Za-z0-9 ]+/g, ' ').trim(), sspVersion, fmiVersion, build });
    const opened = await importSspSystem(readSspArchive(bytes, { fileName: `${what}.ssp` }), { prepareFmu: libraryPreparer(directory) });
    return { bytes, plan, opened };
}

// Whether two runs of the same project are the same, bit for bit: every sample's time and every state's value.
const sameRun = (a, b) => a.length === b.length && a.every((sample, index) => sample.time === b[index].time && sample.states.length === b[index].states.length
    && sample.states.every((state, column) => state.stateId === b[index].states[column].stateId && Object.is(state.value, b[index].states[column].value)));

// Exports `document`, checks the files, opens the package, runs both and compares: bit for bit, or a failure that says whether the
// difference is multiply-add rounding (the export built again with each multiply-add rounded once, and run). Returns the comparison.
// `notCompared` lists exactly the states the opened SSP cannot show.
async function roundTrip(document, { what, sspVersion = '2.0', fmiVersion = '2.0', expectParts = null, notCompared: expectedNotCompared = [] }) {
    const { plan, opened } = await exportAndOpen(document, { what, sspVersion, fmiVersion });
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
    console.log(`✓ ${what} (SSP ${sspVersion}, FMI ${plan.fmiVersion}): bit for bit over ${comparison.compared} states, ${comparison.values} values${notCompared}.`);
    return { comparison, plan, opened };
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
            const fmuPath = join(root, 'examples', 'fmi', exampleFolder(example, fmiVersion), `${example.name}.fmu`);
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

    console.log(`✓ Konjugate → SSP → Konjugate: ${summary.exports} exports opened and run again, every one bit for bit, ${summary.values} values compared; ${summary.schemaChecked} SSD, SSV and SSB files valid against the official schemas.`);
} finally {
    await rm(directory, { recursive: true, force: true });
}
