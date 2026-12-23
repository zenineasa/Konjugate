/* Copyright © 2026 Zenin Easa Panthakkalakath */

// SSP → Konjugate → SSP (docs/proposals/ssp.md, stage 4, The round trip): each SSP fixture opened as the app opens one
// (src/sspImport.mjs), exported again by File › Export › SSP…'s own code (src/sspExportBuild.mjs), and the two packages compared
// for what the round trip promises (tests/sspShape.mjs): the same components with the same FMUs (by SHA-256), the same connector
// names, kinds, types and units, the same connections and transformations, the same parameter values with their units, the same
// nesting, signal dictionaries and layout (to a millionth of a millimetre). Only what the import refused and listed may be missing,
// and the export's own list of what does not come back must name it; exported as SSP 1.0, a unit conversion comes back as an explicit
// linear transformation with unit conversion off, a listed change for 1.0 only. The export is then opened again and run beside the first
// import, with the same settings: the same numbers, bit for bit.
//
// The fixtures: OMSimulator's TwoFmus and Nested (tests/fixtures/ssp/omsimulator), and the hand-written systems of stages 2 and 3
// (tests/sspSyntheticCases.mjs: transformations and unit conversions, an integer map on a setting relationship, a placeholder,
// signal dictionaries with a nested reference, enumerations, a Model Exchange FMU as a placeholder, a dictionary read and written
// across levels). FMPy's controlled drivetrain, which needs a download, is round-tripped in tests/engine/sspFmpyDrivetrain.mjs.
//
//   node tests/engine/sspRoundTrip.mjs

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runWithEngine } from '../../src/engineAdapter.mjs';
import { readSspArchive, writeSspArchive } from '../../src/sspPackage.mjs';
import { importSspSystem } from '../../src/sspImport.mjs';
import { buildSspExport } from '../../src/sspExportBuild.mjs';
import { compareSspRuns } from '../../src/fmuComparison.mjs';
import { executionProjectDocument } from '../../src/subsystems.mjs';
import { stripEdgeGroups } from '../../src/edgeGroups.mjs';
import { parseOutputStartValues } from '../../src/fmiModelDescription.mjs';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { exampleFmuHere, fixtures, libraryPreparer, omSimulatorPackage, root } from '../sspFixtures.mjs';
import { fmiExamples } from '../../scripts/fmiExamples.mjs';
import { meModelDesc, ssp1Case, syntheticSspCases } from '../sspSyntheticCases.mjs';
import { shapeDifferences, sspShape } from '../sspShape.mjs';

const engineOptions = { applicationPath: root, resourcesPath: '', packaged: false };
const directory = await mkdtemp(join(tmpdir(), 'konjugateSspRoundTrip-'));

const xmllint = ['/usr/bin/xmllint', '/opt/homebrew/bin/xmllint', '/usr/local/bin/xmllint'].find((path) => existsSync(path))
    ?? (() => { try { execFileSync('xmllint', ['--version'], { stdio: 'ignore' }); return 'xmllint'; } catch { return null; } })();
const schemaFiles = { ssd: 'SystemStructureDescription.xsd', ssv: 'SystemStructureParameterValues.xsd', ssb: 'SystemStructureSignalDictionary.xsd' };
let schemaChecked = 0;
// On Windows, which has no xmllint, the schema checks are skipped and say so once, as tests/sspModel.test.mjs skips them: the files
// written are the same on every computer, and Linux and macOS check them. Missing on Linux or macOS is a failure, never a silent pass.
let schemaSkipSaid = false;
function schemaCheckSkipped() {
    if (xmllint || process.platform !== 'win32') return false;
    if (!schemaSkipSaid) console.log('  (skipping the schema checks: xmllint is not available on Windows; they run on Linux and macOS)');
    schemaSkipSaid = true;
    return true;
}

// Every SSD, parameter set and signal dictionary of an export against the official schema of its version (1.0.1 or 2.0.1).
async function assertSchemaValid(plan, what) {
    if (schemaCheckSkipped()) return;
    assert.ok(xmllint, `${what}: schema check not run: xmllint (libxml2) is missing, and it is needed to check exported SSP files against the official schemas.`);
    for (const [path, text] of Object.entries(plan.files)) {
        const kind = path.endsWith('.ssd') ? 'ssd' : path.endsWith('.ssv') ? 'ssv' : path.endsWith('.ssb') ? 'ssb' : null;
        if (!kind) continue;
        const file = join(directory, `checked.${kind}`);
        await writeFile(file, text);
        try {
            execFileSync(xmllint, ['--noout', '--schema', join(fixtures, 'schema', plan.sspVersion === '1.0' ? '1.0.1' : '2.0.1', schemaFiles[kind]), file], { stdio: 'pipe' });
        } catch (error) {
            assert.fail(`${what}: ${path} is not valid SSP ${plan.sspVersion}:\n${error.stderr?.toString() ?? error.message}`);
        }
        schemaChecked += 1;
    }
}

// SSP → Konjugate → SSP for one package. `expected` lists exactly what differs beyond the import's refusals: { path, a, b } as
// tests/sspShape.mjs's shapeDifferences gives them, each said.
async function sspRoundTrip(pkg, { what, prepareFmu, expected = [], run = true, sspVersion = '2.0' }) {
    const first = await importSspSystem(pkg, { prepareFmu });
    const { bytes, plan } = await buildSspExport(structuredClone(first.document), { fmuDirectory: directory, engineOptions, name: first.name, sspVersion });
    assert.equal(plan.sspVersion, sspVersion);
    await assertSchemaValid(plan, `${what} (SSP ${sspVersion})`);
    // Everything the import refused is said by the export as not coming back.
    for (const item of first.report.notBroughtIn.filter((entry) => entry.kind === 'refused')) {
        assert.ok(plan.losses.some((loss) => loss.key === 'sspExport.loss.refused' && loss.values.name === item.name), `${what}: the export says ${item.name} does not come back.`);
    }
    const refused = new Set(first.report.notBroughtIn.filter((item) => item.kind === 'refused').map((item) => item.name));
    const back = readSspArchive(bytes, { fileName: `${what} back.ssp` });
    const differences = shapeDifferences(sspShape(pkg, { leave: (path) => refused.has(path) }), sspShape(back));
    assert.deepEqual(differences, expected, `${what}: the system exported again is the system that was opened, but for what is expected.`);
    const second = await importSspSystem(back, { prepareFmu });
    const placeholders = (report) => report.notBroughtIn.filter((item) => item.kind === 'placeholder').map((item) => item.name).sort();
    assert.deepEqual(second.report.notBroughtIn.filter((item) => item.kind !== 'placeholder'), [], `${what}: everything exported comes back in.`);
    assert.deepEqual(placeholders(second.report), placeholders(first.report), `${what}: the same placeholders.`);
    const firstRun = first.document.runConfigurations[0];
    const secondRun = second.document.runConfigurations[0];
    assert.deepEqual({ ...secondRun, id: 0 }, { ...firstRun, id: 0 }, `${what}: the same run.`);
    let comparison = null;
    if (run) {
        const settings = { targetTime: firstRun.targetTime ?? 1, globalTimeStep: firstRun.globalTimeStep, outputInterval: firstRun.outputInterval, pacing: { mode: 'fastest' } };
        const runOf = async (document, label) => {
            const outcome = await runWithEngine(JSON.stringify(stripEdgeGroups(executionProjectDocument(document))), settings, { ...engineOptions, fmuDirectory: directory, disabledFmuKeys: [] });
            if (outcome.error || !outcome.result) throw new Error(`${what} (${label}): the run failed: ${outcome.error ?? outcome.diagnostics ?? 'no result'}`);
            return outcome.result.samples;
        };
        comparison = compareSspRuns({
            original: { document: first.document, samples: await runOf(first.document, 'first import') },
            opened: { document: second.document, samples: await runOf(second.document, 'export opened') }, modelName: what
        });
        assert.ok(comparison.identical, `${what}: ${comparison.title} ${comparison.lines.join(' ')}`);
        assert.deepEqual(comparison.notInExport, [], `${what}: every state of the first import is in the second.`);
    }
    return { first, second, plan, comparison };
}

try {
    const prepare = libraryPreparer(directory);
    // A Model Exchange FMU is refused by the library as it is by the app's import: a placeholder holding its outputs' start values.
    const prepareFmu = async (bytes, info) => (info.path === 'resources/MeOnly.fmu'
        ? { refused: { reason: 'modelExchangeOnly', detail: 'Model Exchange only', starts: parseOutputStartValues(meModelDesc) } }
        : prepare(bytes, info));
    const fmus = {
        dahlquist: new Uint8Array(await readFile(join(root, 'examples', 'tutorialFmus', 'Dahlquist.fmu'))),
        feedthrough: new Uint8Array(await readFile(join(root, 'examples', 'tutorialFmus', 'Feedthrough.fmu')))
    };
    const packages = [
        ['OMSimulator TwoFmus', readSspArchive((await omSimulatorPackage('TwoFmus')).bytes, { fileName: 'TwoFmus.ssp' })],
        ['OMSimulator Nested', readSspArchive((await omSimulatorPackage('Nested')).bytes, { fileName: 'Nested.ssp' })],
        ...Object.entries(syntheticSspCases(fmus)).map(([name, item]) => [name, readSspArchive(writeSspArchive(item.files), { fileName: item.fileName })])
    ];
    // The Model Exchange FMU is not in the project (it cannot run here), so it comes back as an abstract component holding its start
    // value through the parameter set: the export says so (sspExport.loss.placeholderSource).
    // (The synthetic FMU is zipped afresh each run, so its hash is read from the package.)
    const expected = { meOnly: (pkg) => [
        { path: '.system.elements.0.fmuSha256', a: sspShape(pkg).system.elements[0].fmuSha256, b: undefined },
        { path: '.system.elements.0.type', a: 'application/x-fmu-sharedlibrary', b: undefined },
        { path: '.system.elements.0.implementation', a: 'any', b: undefined },
        { path: '.system.elements.0.abstract', a: undefined, b: true },
        { path: '.values.Plant.out', a: undefined, b: { type: 'Float64', value: '2.75' } }
    ] };
    let values = 0;
    for (const [name, pkg] of packages) {
        const { plan, comparison } = await sspRoundTrip(pkg, { what: name, prepareFmu, expected: expected[name]?.(pkg) ?? [] });
        if (name === 'meOnly') assert.ok(plan.losses.some((loss) => loss.key === 'sspExport.loss.placeholderSource'), 'The Model Exchange FMU left out is said.');
        values += comparison.values;
        const losses = plan.losses.map((loss) => loss.key.replace('sspExport.loss.', '')).reduce((counts, key) => ({ ...counts, [key]: (counts[key] ?? 0) + 1 }), {});
        console.log(`✓ ${name}: the same system back (${plan.fmuFiles.length} FMU${plan.fmuFiles.length === 1 ? '' : 's'} byte for byte${plan.konjugateParts.length ? `, ${plan.konjugateParts.length} part Konjugate built` : ''}), opened again and run bit for bit over ${comparison.compared} states, ${comparison.values} values${Object.keys(losses).length ? `; said not to come back: ${Object.entries(losses).map(([key, count]) => `${count} ${key}`).join(', ')}` : ''}.`);
    }
    // The same again as SSP 1.0, for each system that fits it: the files valid against the 1.0.1 schema, the same system back and the
    // same numbers. The tutorial FMUs are FMI 3.0, so the systems above need SSP 2.0; `ssp1Pid` is an SSP 1.0 system of two FMI 2.0
    // FMUs with a K → degC conversion, a linear transformation, a parameter value and a system output.
    const ssp1 = ssp1Case({
        thermalEquilibrium: new Uint8Array(await readFile(await exampleFmuHere(fmiExamples.find((example) => example.name === 'ThermalEquilibrium'), '2.0', directory))),
        pidController: new Uint8Array(await readFile(join(root, 'examples', 'pidController', 'PidController.fmu')))
    });
    const ssp1Package = readSspArchive(writeSspArchive(ssp1.files), { fileName: ssp1.fileName });
    {
        const { plan, comparison } = await sspRoundTrip(ssp1Package, { what: 'ssp1Pid', prepareFmu });
        assert.ok(plan.ssp1.fits, 'ssp1Pid fits SSP 1.0.');
        values += comparison.values;
        console.log(`✓ ssp1Pid: the same system back as SSP 2.0, run again bit for bit over ${comparison.compared} states, ${comparison.values} values.`);
    }
    // SSP 1.0 writes each unit conversion as an explicit linear transformation with unit conversion off (tools that read 1.0,
    // OMSimulator and FMPy, do not convert units): ssp1Pid's K → degC measurement comes back as × 1 − 273.15, and its setpoint's
    // own linear transformation after the conversion as the whole transform, × 1 + (1 × −273.15 + 25) (SSP 2.0.1 §5.3.2, conversion
    // first). The only changes a 1.0 export makes; the numbers are the same.
    const ssp1Expected = { ssp1Pid: () => [
        { path: '.system.connections.0.transformation.offset', a: 25, b: 1 * -273.15 + 25 },
        { path: '.system.connections.0.suppressUnitConversion', a: undefined, b: true },
        { path: '.system.connections.1.transformation', a: null, b: { kind: 'linear', factor: 1, offset: -273.15 } },
        { path: '.system.connections.1.suppressUnitConversion', a: undefined, b: true }
    ] };
    const asSsp1 = [];
    for (const [name, pkg] of [...packages, ['ssp1Pid', ssp1Package]]) {
        const first = await importSspSystem(pkg, { prepareFmu });
        const { plan } = await buildSspExport(structuredClone(first.document), { fmuDirectory: directory, engineOptions, name: first.name, sspVersion: '2.0' });
        if (!plan.ssp1.fits) continue;
        const { comparison } = await sspRoundTrip(pkg, { what: `${name} as SSP 1.0`, prepareFmu, expected: [...(expected[name]?.(pkg) ?? []), ...(ssp1Expected[name]?.(pkg) ?? [])], sspVersion: '1.0' });
        values += comparison.values;
        asSsp1.push(name);
        console.log(`✓ ${name} as SSP 1.0: valid against the 1.0.1 schema, the same system back, run again bit for bit over ${comparison.compared} states, ${comparison.values} values.`);
    }
    assert.ok(asSsp1.includes('ssp1Pid'), 'The SSP 1.0 system with a unit conversion is exported back as SSP 1.0.');
    assert.deepEqual(Object.keys(ssp1Expected).filter((name) => !asSsp1.includes(name)), [], 'Every expected SSP 1.0 change was checked.');
    console.log(`✓ SSP → Konjugate → SSP: ${packages.length} systems exported back as they came (${asSsp1.length} of them also as SSP 1.0: ${asSsp1.join(', ')}) and run again bit for bit, ${values} values compared; ${schemaChecked} files valid against the official schemas.`);
} finally {
    await rm(directory, { recursive: true, force: true });
}
