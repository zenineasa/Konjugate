/* Copyright © 2026 Zenin Easa Panthakkalakath */

// SSP export (docs/proposals/ssp.md, stage 4; src/sspExport.mjs): the pieces of the writer (transforms back as transformations, units
// with SI exponents, what needs SSP 2.0), the plan of a project (the part Konjugate builds, FMU nodes, nested systems, placeholders,
// root ports, exposed parameters, the parameter set, geometry, Konjugate's own annotations), every SSD and parameter set it writes
// valid against the official 2.0.1 and 1.0 schemas, and an SSP read, imported and planned again giving the same system back. What
// an import keeps for that (src/sspImport.mjs `kept`) and Open it and compare (src/fmuComparison.mjs compareSspRuns) are tested here
// too. The engine round trips are tests/engine/sspExport.mjs and tests/engine/sspRoundTrip.mjs.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parseSsd, parseSsv } from '../src/sspModel.mjs';
import { readSspArchive } from '../src/sspPackage.mjs';
import { importSspSystem, sspProjectDocument } from '../src/sspImport.mjs';
import { normalizeSspImport, normalizeSspKept } from '../src/sspImportRecord.mjs';
import { settingRelationship } from '../src/boxPorts.mjs';
import { assembleSspPackage, dottedNames, modelExchangeRings, partNameOf, planSspExport, settingTransformOf, sspReadme, sspUnitOf, transformationFor } from '../src/sspExport.mjs';
import { compareSspRuns, sspStateAliases, sspStateNames } from '../src/fmuComparison.mjs';
import { includedProjectPath, includedRecordPath, packageFmuAttachments, readIncludedProject } from '../src/sspIncludedProject.mjs';
import { instancePorts } from '../src/components.mjs';
import { nodeConditionFromFields } from '../src/conditions.mjs';
import { chainedGains } from './sspExportCases.mjs';
import { replacementHost } from './fixtures/fmuReplacementHost.mjs';
import { createHash } from 'node:crypto';
import { t as tr } from '../src/i18n.mjs';
import { fixtures, root } from './sspFixtures.mjs';
import { shapeDifferences, sspShape } from './sspShape.mjs';
import { syntheticSspCases } from './sspSyntheticCases.mjs';
import { writeSspArchive } from '../src/sspPackage.mjs';

const cases = join(fixtures, 'cases');
const xmllint = ['/usr/bin/xmllint', '/opt/homebrew/bin/xmllint', '/usr/local/bin/xmllint'].find((path) => existsSync(path))
    ?? (() => { try { execFileSync('xmllint', ['--version'], { stdio: 'ignore' }); return 'xmllint'; } catch { return null; } })();
const schemaSkip = !xmllint && process.platform === 'win32' ? 'xmllint is not available on Windows; the schema checks run on Linux and macOS' : false;
const schemaFiles = { ssd: 'SystemStructureDescription.xsd', ssv: 'SystemStructureParameterValues.xsd', ssb: 'SystemStructureSignalDictionary.xsd' };
let scratch;
test.before(async () => { scratch = await mkdtemp(join(tmpdir(), 'konjugateSspExport-')); });
test.after(async () => { await rm(scratch, { recursive: true, force: true }); });

// Every file of a plan, against the official schema of its version.
async function assertPlanValid(plan) {
    assert.ok(xmllint, 'xmllint (libxml2) is needed to check written SSP files against the official schemas; install libxml2-utils.');
    for (const [path, content] of Object.entries(plan.files)) {
        const kind = path.split('.').pop();
        if (!schemaFiles[kind]) continue;
        const file = join(scratch, `checked.${kind}`);
        await writeFile(file, content);
        try {
            execFileSync(xmllint, ['--noout', '--schema', join(fixtures, 'schema', plan.sspVersion === '1.0' ? '1.0.1' : '2.0.1', schemaFiles[kind]), file], { stdio: 'pipe' });
        } catch (error) {
            assert.fail(`${path} written as SSP ${plan.sspVersion} is not valid against the official schema:\n${error.stderr?.toString() ?? error.message}`);
        }
    }
}

// An FMU's description as describeInstalledFmuPorts gives it ("name:unit:type" per variable; the type Float64 unless said).
function describedFmu(name, inputs, outputs, { fmiVersion = '2.0', parameters = [] } = {}) {
    const port = (entry, causality) => {
        const [variable, unit, type = 'Float64'] = entry.split(':');
        return { key: variable.replace(/[^A-Za-z0-9]+(.)?/g, (_match, next) => (next ? next.toUpperCase() : '')).replace(/^./, (first) => first.toLowerCase()), name: variable, causality, type, start: 0, ...(unit ? { unit } : {}) };
    };
    return {
        guid: `{${name}}`, version: '1.0.0',
        ports: {
            name, fmiVersion, inputs: [...inputs.map((entry) => port(entry, 'input')), ...parameters.map((entry) => port(entry, 'parameter'))],
            outputs: outputs.map((entry) => port(entry, 'output')), notExposed: [], about: { archiveSha256: name.padEnd(64, '0').slice(0, 64), archiveBytes: 1000 }
        }
    };
}
const portsFrom = (fmus) => (implementation) => [...fmus.values()].find((fmu) => fmu.guid === implementation.fmuId)?.ports ?? null;
const ssdOf = (plan) => parseSsd(plan.files['SystemStructure.ssd']);

// A project of one node with a rate, no FMU: everything is the part Konjugate builds.
function konjugateOnly({ unit = 'K' } = {}) {
    return {
        format: 'konjugate', version: 1, metadata: { units: 'SI' },
        runConfigurations: [{ id: 50, name: 'Run', globalTimeStep: 0.1, outputInterval: 0.5, targetTime: 10 }], activeRunConfigurationId: 50,
        nodes: [{ id: 1, name: 'Body', position: [2, 1, 0], states: [{ id: 2, name: 'Temperature', symbol: 'T', initialValue: 300, unit, kind: 'rate' }], sourceTerms: [] }], edges: []
    };
}

test('A setting relationship is read back as the transform it carries', () => {
    const nodes = [{ id: 1, name: 'A', states: [{ id: 2, name: 'x', symbol: 'x' }] }, { id: 3, name: 'B', states: [{ id: 4, name: 'u', symbol: 'u' }] }];
    const edge = (transform) => settingRelationship({ id: 9, source: { nodeId: 1, stateId: 2 }, target: { nodeId: 3, stateId: 4 }, nodes, transform });
    assert.deepEqual(settingTransformOf(edge(null)), { transform: null });
    assert.deepEqual(settingTransformOf(edge({ factor: 1000, offset: 0 })), { transform: { factor: 1000, offset: 0 } });
    assert.deepEqual(settingTransformOf(edge({ factor: 2, offset: -1 })), { transform: { factor: 2, offset: -1 } });
    assert.deepEqual(settingTransformOf(edge({ map: [[1, 10], [2, 20]] })), { transform: { map: [[1, 10], [2, 20]] } });
    // As the editor saves it: time offered to the equation, unused.
    const saved = edge({ factor: 1000, offset: 0 });
    saved.equationModel.bindings.push({ kind: 'time', symbol: 't', label: 't (time)' });
    assert.deepEqual(settingTransformOf(saved), { transform: { factor: 1000, offset: 0 } }, 'An unused time binding does not hide the transform.');
    const other = edge(null);
    other.equationModel.mathJson = ['Power', other.equationModel.bindings[0].symbol, 2];
    assert.equal(settingTransformOf(other), null, 'Any other relationship is the Konjugate part\'s.');
});

test('A transform is written as the transformation SSP needs beside the units it converts itself', () => {
    const units = [{ name: 'm', baseUnit: { m: 1 } }, { name: 'mm', baseUnit: { m: 1, factor: 0.001 } }];
    assert.deepEqual(transformationFor(null, { fromUnit: 'm', toUnit: 'mm', units }), { transformation: null });
    // The conversion the units give is SSP's own: no transformation.
    assert.deepEqual(transformationFor({ factor: 1000, offset: 0, from: 'units' }, { fromUnit: 'm', toUnit: 'mm', units }), { transformation: null });
    // A linear transformation after the conversion: the linear part alone (2.0.1 §5.3.2, conversion first).
    assert.deepEqual(transformationFor({ factor: 500, offset: 10, from: 'linear' }, { fromUnit: 'm', toUnit: 'mm', units }), { transformation: { kind: 'linear', factor: 0.5, offset: 10 } });
    // The connection's own transformation, kept by the import, when it gives this transform.
    const kept = { kind: 'linear', factor: 0.5, offset: 10 };
    assert.equal(transformationFor({ factor: 500, offset: 10, from: 'linear' }, { fromUnit: 'm', toUnit: 'mm', units, kept }).transformation, kept);
    // Units Konjugate cannot convert between: written as it is, SSP's conversion off.
    assert.deepEqual(transformationFor({ factor: 3, offset: 0 }, { fromUnit: 'apples', toUnit: 'pears' }), { transformation: { kind: 'linear', factor: 3, offset: 0 }, suppressUnitConversion: true });
    assert.deepEqual(transformationFor({ map: [[1, 0], [0, 1]] }, { fromType: 'Boolean', toType: 'Boolean' }).transformation, { kind: 'boolean', entries: [{ source: true, target: false }, { source: false, target: true }] });
    assert.deepEqual(transformationFor({ map: [[1, 10]] }, {}).transformation, { kind: 'integer', entries: [{ source: '1', target: '10' }] });
    const enumerations = [{ name: 'Mode', items: [{ name: 'off', value: '0' }, { name: 'on', value: '1' }] }];
    assert.deepEqual(transformationFor({ map: [[0, 1]] }, { enumerations, fromEnumeration: 'Mode', toEnumeration: 'Mode' }).transformation, { kind: 'enumeration', entries: [{ source: 'off', target: 'on' }] });
});

test('SSP 1.0 writes a conversion the units give as an explicit linear transformation, unit conversion off', () => {
    const units = [{ name: 'm', baseUnit: { m: 1 } }, { name: 'mm', baseUnit: { m: 1, factor: 0.001 } }, { name: 'K', baseUnit: { K: 1 } }, { name: 'degC', baseUnit: { K: 1, offset: 273.15 } }];
    const explicitUnits = true;
    // Tools that read SSP 1.0 (OMSimulator, FMPy) do not convert units; every tool applies an explicit transformation.
    assert.deepEqual(transformationFor({ factor: 1000, offset: 0, from: 'units' }, { fromUnit: 'm', toUnit: 'mm', units, explicitUnits }), { transformation: { kind: 'linear', factor: 1000, offset: 0 }, suppressUnitConversion: true });
    assert.deepEqual(transformationFor({ factor: 1, offset: -273.15, from: 'units' }, { fromUnit: 'K', toUnit: 'degC', units, explicitUnits }), { transformation: { kind: 'linear', factor: 1, offset: -273.15 }, suppressUnitConversion: true });
    // A linear transformation after the conversion: the whole transform, not the linear part alone.
    assert.deepEqual(transformationFor({ factor: 500, offset: 10, from: 'linear' }, { fromUnit: 'm', toUnit: 'mm', units, explicitUnits, kept: { kind: 'linear', factor: 0.5, offset: 10 } }), { transformation: { kind: 'linear', factor: 500, offset: 10 }, suppressUnitConversion: true });
    // A kept explicit one (an SSP 1.0 file Konjugate wrote, opened again) is written as it came.
    const kept = { kind: 'linear', factor: 1000, offset: 0 };
    assert.equal(transformationFor({ factor: 1000, offset: 0, from: 'linear' }, { fromUnit: 'm', toUnit: 'mm', units, explicitUnits, kept, keptSuppress: true }).transformation, kept);
    // Nothing to convert, or a transform between the same units: as in SSP 2.0.
    assert.deepEqual(transformationFor(null, { fromUnit: 'm', toUnit: 'mm', units, explicitUnits }), { transformation: null });
    assert.deepEqual(transformationFor({ factor: 2, offset: -1, from: 'linear' }, { fromUnit: 'm', toUnit: 'm', units, explicitUnits }), { transformation: { kind: 'linear', factor: 2, offset: -1 } });
});

test('The part Konjugate builds is named without spaces, unique among the components beside it', () => {
    assert.equal(partNameOf('Heated room PID'), 'HeatedRoomPid');
    assert.equal(partNameOf('HeatedRoomPid'), 'HeatedRoomPid');
    assert.equal(partNameOf('ThermalEquilibrium as a node'), 'ThermalEquilibriumAsANode');
    assert.equal(partNameOf('Wärme-Übertragung (v2)'), 'WarmeUbertragungV2');
    assert.equal(partNameOf('2 tanks'), 'Model2Tanks');
    assert.equal(partNameOf('  '), 'Model');
    assert.equal(partNameOf('Heated room PID', new Set(['HeatedRoomPid', 'HeatedRoomPid2'])), 'HeatedRoomPid3');
    // In a plan: its component, its FMU's file and its model name; the project's name stays the system's.
    const document = konjugateOnly();
    const plan = planSspExport(document, { name: 'Heated room PID' });
    assert.deepEqual(plan.konjugateParts.map((part) => [part.path, part.modelName]), [['resources/HeatedRoomPid.fmu', 'HeatedRoomPid']]);
    const ssd = ssdOf(plan);
    assert.equal(ssd.system.name, 'Heated room PID');
    assert.deepEqual(ssd.system.elements.map((element) => [element.name, element.source]), [['HeatedRoomPid', 'resources/HeatedRoomPid.fmu']]);
});

test('A unit is declared with its SI exponents, factor and offset, or not at all', () => {
    assert.deepEqual(sspUnitOf('m/s'), { name: 'm/s', baseUnit: { m: 1, s: -1 }, annotations: [] });
    assert.deepEqual(sspUnitOf('mm').baseUnit, { m: 1, factor: 0.001 });
    assert.deepEqual(sspUnitOf('degC').baseUnit, { K: 1, offset: 273.15 });
    assert.deepEqual(sspUnitOf('1/K').baseUnit, { K: -1 }, 'A reciprocal as Modelica tools write it is a unit too.');
    assert.equal(sspUnitOf('bananas per fortnight'), null);
    assert.equal(sspUnitOf(''), null);
});

test('A project with no FMU node is one part Konjugate builds, valid as SSP 2.0 and 1.0', async (t) => {
    const document = konjugateOnly();
    const plan = planSspExport(document, { name: 'Body' });
    assert.deepEqual(plan.problems, []);
    assert.equal(plan.konjugateParts.length, 1);
    assert.equal(plan.konjugateParts[0].path, 'resources/Body.fmu');
    assert.equal(plan.fmuFiles.length, 0);
    assert.ok(plan.ssp1.fits, 'It fits in SSP 1.0.');
    const ssd = ssdOf(plan);
    assert.equal(ssd.version, '2.0');
    const component = ssd.system.elements[0];
    assert.equal(component.source, 'resources/Body.fmu');
    // No root port and no cut: every state an output, as FMU export names them.
    assert.deepEqual(component.connectors.map((connector) => [connector.name, connector.kind, connector.type.name, connector.type.unit]), [['Body.Temperature', 'output', 'Float64', 'K']]);
    assert.deepEqual(ssd.units.map((unit) => [unit.name, unit.baseUnit]), [['K', { K: 1 }]]);
    // The run: stop time as the default experiment, step and output interval in Konjugate's own annotation.
    assert.equal(ssd.defaultExperiment.stopTime, 10);
    const run = ssd.defaultExperiment.annotations[0];
    assert.equal(run.attributes.type, 'com.konjugate');
    assert.deepEqual(run.children[0].attributes, { globalTimeStep: '0.1', outputInterval: '0.5' });
    assert.match(sspReadme(plan), /communication\s+step of 0\.1 s/);
    // Konjugate's own FMU chosen as FMI 3.0 still fits SSP 1.0, which builds it as FMI 2.0.
    assert.equal(planSspExport(document, { name: 'Body', fmiVersion: '3.0' }).ssp1.fits, true);
    const one = planSspExport(document, { name: 'Body', sspVersion: '1.0', fmiVersion: '3.0' });
    assert.equal(one.fmiVersion, '2.0', 'SSP 1.0 builds the Konjugate part as FMI 2.0.');
    assert.equal(ssdOf(one).version, '1.0');
    assert.equal(ssdOf(one).system.elements[0].connectors[0].type.name, 'Real');
    if (schemaSkip) return t.skip(schemaSkip);
    await assertPlanValid(plan);
    await assertPlanValid(one);
});

test('An SSP opened and planned again is the same system: FMUs, connectors, connections, values, units and geometry', async (t) => {
    const ssd = parseSsd(await readFile(join(cases, 'v2Transformations', 'SystemStructure.ssd'), 'utf8'));
    const fmus = new Map([
        ['A', describedFmu('A', [], ['x:m', 't:degC', 'on::Boolean', 'n::Int32', 'mode::Enumeration'])],
        ['B', describedFmu('B', ['mm:mm', 'kelvin:K', 'raw:K', 'scaled', 'off::Boolean', 'm::Int32', 'state::Enumeration', 'twice'], [])]
    ]);
    for (const port of [...fmus.get('A').ports.outputs, ...fmus.get('B').ports.inputs]) if (port.type === 'Enumeration') port.enumeration = 'Mode';
    const { document } = sspProjectDocument({ ssd, fmus });
    const plan = planSspExport(document, { fmuPorts: portsFrom(fmus) });
    assert.deepEqual(plan.problems, []);
    assert.equal(plan.konjugateParts.length, 0, 'Nothing else is there: no part Konjugate builds.');
    const back = ssdOf(plan);
    assert.equal(back.name, 'Transformations');
    assert.deepEqual(back.system.elements.map((element) => [element.name, element.source]), [['A', 'resources/A.fmu'], ['B', 'resources/B.fmu']]);
    const connection = (start, end) => back.system.connections.find((item) => `${item.startElement}.${item.startConnector}` === start && `${item.endElement}.${item.endConnector}` === end);
    // The units' conversion is written as the units: no transformation; the others as they were.
    assert.equal(connection('A.x', 'B.mm').transformation, null);
    assert.equal(connection('A.t', 'B.kelvin').transformation, null);
    assert.equal(connection('A.t', 'B.raw').suppressUnitConversion, true);
    assert.deepEqual(connection('A.x', 'B.scaled').transformation, { kind: 'linear', factor: 2, offset: -1 });
    assert.equal(connection('A.on', 'B.off').transformation.kind, 'boolean');
    assert.equal(connection('A.n', 'B.m').transformation.kind, 'integer');
    assert.deepEqual(connection('A.mode', 'B.state').transformation, { kind: 'enumeration', entries: [{ source: 'off', target: 'on' }] });
    assert.equal(connection('A.x', 'B.twice'), undefined, 'What the import refused does not come back');
    assert.ok(plan.losses.some((loss) => loss.key === 'sspExport.loss.refused' && loss.values.name === 'A.x → B.twice'), '...and the export says so.');
    assert.deepEqual(back.units.map((unit) => unit.name), ['m', 'mm', 'K', 'degC']);
    assert.deepEqual(back.enumerations.map((enumeration) => enumeration.name), ['Mode']);
    // As SSP 1.0, the units' conversions are explicit linear transformations with unit conversion off; the others as they were.
    const one = planSspExport(document, { fmuPorts: portsFrom(fmus), sspVersion: '1.0' });
    assert.deepEqual(one.problems, []);
    const oneConnection = (start, end) => ssdOf(one).system.connections.find((item) => `${item.startElement}.${item.startConnector}` === start && `${item.endElement}.${item.endConnector}` === end);
    assert.deepEqual([oneConnection('A.x', 'B.mm').transformation, oneConnection('A.x', 'B.mm').suppressUnitConversion], [{ kind: 'linear', factor: 1000, offset: 0 }, true]);
    assert.deepEqual([oneConnection('A.t', 'B.kelvin').transformation, oneConnection('A.t', 'B.kelvin').suppressUnitConversion], [{ kind: 'linear', factor: 1, offset: 273.15 }, true]);
    assert.deepEqual(oneConnection('A.x', 'B.scaled').transformation, { kind: 'linear', factor: 2, offset: -1 });
    assert.equal(oneConnection('A.x', 'B.scaled').suppressUnitConversion, undefined);
    if (schemaSkip) return t.skip(schemaSkip);
    await assertPlanValid(plan);
    await assertPlanValid(one);
});

test('A nested system comes back nested, with its connectors\' and elements\' geometry', async (t) => {
    const ssd = parseSsd(await readFile(join(cases, 'v2Nested', 'SystemStructure.ssd'), 'utf8'));
    const fmus = new Map([['Source', describedFmu('Source', [], ['x'])], ['Pass', describedFmu('Pass', ['u'], ['y'])]]);
    const inner = ssd.system.elements.find((element) => element.kind === 'system');
    const nestedSystems = new Map([['Inner', { ssd: { version: '2.0', name: 'Inner', system: inner, units: [], enumerations: [] }, fmus: new Map([['Pass', fmus.get('Pass')]]), readText: () => '', sspOrigin: { kind: 'system' }, nestedSystems: new Map() }]]);
    const { document, report } = sspProjectDocument({ ssd, fmus: new Map([['Source', fmus.get('Source')]]), nestedSystems });
    assert.ok(document.subsystemDefinitions[0].sspOrigin.kept, 'The nested system keeps what export needs.');
    assert.ok(report.notBroughtIn.some((item) => item.reason === 'connectorGeometry'), 'The canvas does not draw where a connector is ...');
    const plan = planSspExport(document, { fmuPorts: portsFrom(fmus) });
    assert.ok(!plan.losses.some((loss) => /connectorGeometry/.test(JSON.stringify(loss))), '... but it comes back, so the export does not list it.');
    const back = ssdOf(plan);
    assert.equal(back.system.name, 'Outer');
    const innerBack = back.system.elements.find((element) => element.kind === 'system');
    assert.equal(innerBack.name, 'Inner');
    assert.deepEqual(innerBack.geometry, { x1: 0, y1: -10, x2: 20, y2: 10 });
    assert.deepEqual(innerBack.systemGeometry, { x1: -100, y1: -100, x2: 100, y2: 100 });
    assert.deepEqual(innerBack.connectors.find((connector) => connector.name === 'u').geometry, { x: 0, y: 0.5, systemInnerX: 0, systemInnerY: 0.5 });
    assert.deepEqual(back.system.elements.find((element) => element.name === 'Source').geometry, { x1: -30, y1: -5, x2: -20, y2: 5 });
    assert.deepEqual(innerBack.connections.map((item) => `${item.startElement ?? ''}.${item.startConnector}>${item.endElement ?? ''}.${item.endConnector}`).sort(), ['.u>Pass.u', 'Pass.y>.y']);
    // A node moved on the canvas is drawn where it now stands, at the size it had, on the scale the file was opened at: its boxes would
    // overlap at 5 mm a canvas unit, so the layout widened it, and the record says by how much.
    const scale = document.sspImport.kept.millimetresPerCanvasUnit;
    assert.ok(scale > 0 && scale < 5, `The layout widened the file's scale to keep its boxes apart (${scale} mm a canvas unit).`);
    const moved = structuredClone(document);
    moved.nodes.find((node) => node.name === 'Source').position[0] += 10 / scale;
    assert.deepEqual(ssdOf(planSspExport(moved, { fmuPorts: portsFrom(fmus) })).system.elements.find((element) => element.name === 'Source').geometry, { x1: -20, y1: -5, x2: -10, y2: 5 });
    if (schemaSkip) return t.skip(schemaSkip);
    await assertPlanValid(plan);
});

test('FMU nodes, root ports, exposed parameters and the part Konjugate builds in one system', async (t) => {
    const fmus = new Map([['Plant', describedFmu('Plant', ['u'], ['y:m'], { fmiVersion: '3.0', parameters: ['gain'] })]]);
    const plant = fmus.get('Plant');
    const document = {
        format: 'konjugate', version: 1, metadata: { units: 'SI' },
        runConfigurations: [{ id: 50, name: 'Run', globalTimeStep: 0.01, outputInterval: 0.01, targetTime: 1 }], activeRunConfigurationId: 50,
        sharedParameters: [{ id: 60, name: 'gain', symbol: 'gain', value: 4, mode: 'constant', exposed: true }],
        nodes: [
            {
                id: 1, name: 'Plant', position: [0, 0, 0], numerics: { substepsPerGlobalStep: 4 }, sourceTerms: [],
                states: [{ id: 2, name: 'y', symbol: 'y', initialValue: 0, unit: 'm', kind: 'update' }],
                implementation: { kind: 'fmi', fmuId: plant.guid, fmuVersion: plant.version, fmuSha256: plant.ports.about.archiveSha256, outputs: [{ key: 'y', stateId: 2 }], bindings: [{ key: 'u', kind: 'state', nodeId: 3, stateId: 4 }, { key: 'gain', kind: 'parameter', sharedParameterId: 60 }] }
            },
            { id: 3, name: 'Drive', position: [-6, 0, 0], sourceTerms: [], states: [{ id: 4, name: 'Level', symbol: 'level', initialValue: 1, unit: '', kind: 'rate' }] }
        ],
        edges: []
    };
    const plan = planSspExport(document, { name: 'Loop', fmuPorts: portsFrom(fmus) });
    assert.deepEqual(plan.problems, []);
    assert.deepEqual(plan.fmuFiles.map((file) => file.path), ['resources/Plant.fmu']);
    assert.equal(plan.konjugateParts.length, 1);
    assert.deepEqual(plan.konjugateParts[0].fmuInterface.outputs.map((output) => output.name), ['Drive.Level'], 'The part offers what the FMU reads.');
    const ssd = ssdOf(plan);
    const element = (name) => ssd.system.elements.find((item) => item.name === name);
    assert.ok(element('Loop').annotations.some((annotation) => annotation.attributes.type === 'com.konjugate'), 'The part Konjugate builds says so.');
    assert.deepEqual(element('Plant').annotations[0].children[0].attributes, { substepsPerGlobalStep: '4' });
    assert.deepEqual(ssd.system.connectors.map((connector) => [connector.name, connector.kind]), [['gain', 'parameter']]);
    assert.deepEqual(ssd.system.connections.map((item) => `${item.startElement ?? ''}.${item.startConnector}>${item.endElement}.${item.endConnector}`).sort(), ['.gain>Plant.gain', 'Loop.Drive.Level>Plant.u']);
    const values = parseSsv(plan.files[ssd.system.parameterBindings[0].source]);
    assert.deepEqual(values.parameters.map((parameter) => [parameter.name, parameter.values[0]]), [['gain', '4']]);
    // An FMI 3.0 FMU needs SSP 2.0: 1.0 is shown off, saying why.
    assert.equal(plan.ssp1.fits, false);
    assert.deepEqual(plan.ssp1.needs2, [{ key: 'sspExport.needs2.fmi3', values: { name: 'Plant.fmu' } }]);
    assert.deepEqual(planSspExport(document, { fmuPorts: portsFrom(fmus), sspVersion: '1.0' }).problems.map((problem) => problem.key), ['sspExport.problem.needs2']);
    // An FMU the library does not have is said by name.
    assert.deepEqual(planSspExport(document, { fmuPorts: () => null }).problems, [{ key: 'sspExport.problem.fmuMissing', values: { name: 'Plant' } }]);
    if (schemaSkip) return t.skip(schemaSkip);
    await assertPlanValid(plan);
});

test('A ring of Model Exchange components whose outputs depend instantly on each other is written as it is, the plan and the Readme saying a tool must solve the loop (docs/proposals/algebraicConstraints.md, stage 1)', async (t) => {
    // A plant x' = -x + u, y = x + u / 2 (y depends on u at the same instant) and a controller u = k (r - y) (u depends on r and y).
    const plant = describedFmu('LoopPlant', ['u'], ['y'], { fmiVersion: '2.0' });
    plant.ports.interfaces = ['modelExchange'];
    plant.ports.modelExchange = { continuousStates: [{ key: 'x', name: 'x', start: 0 }], numberOfEventIndicators: 0, instantInputs: { y: ['u'] } };
    const controller = describedFmu('LoopController', ['r', 'y'], ['u'], { fmiVersion: '2.0' });
    controller.ports.interfaces = ['modelExchange'];
    controller.ports.modelExchange = { continuousStates: [], numberOfEventIndicators: 0, instantInputs: { u: ['r', 'y'] } };
    const fmus = new Map([['LoopPlant', plant], ['LoopController', controller]]);
    const node = (id, name, fmu, states, outputs, bindings) => ({
        id, name, position: [id * 4, 0, 0], sourceTerms: [], states: states.map(([stateId, symbol, kind]) => ({ id: stateId, name: symbol, symbol, initialValue: 0, unit: '', kind })),
        implementation: { kind: 'fmi', fmuId: fmu.guid, fmuVersion: fmu.version, fmuSha256: fmu.ports.about.archiveSha256, interface: 'modelExchange', bindings, outputs,
            states: fmu === plant ? [{ key: 'x', stateId: 2 }] : [] }
    });
    const documentWith = (plantBindings) => ({
        format: 'konjugate', version: 1, requires: ['fmiModelExchange'], metadata: { units: 'SI' },
        runConfigurations: [{ id: 50, name: 'Run', globalTimeStep: 0.01, outputInterval: 0.01, targetTime: 1 }], activeRunConfigurationId: 50,
        nodes: [
            node(1, 'Plant', plant, [[2, 'x', 'rate'], [3, 'y', 'update']], [{ key: 'y', stateId: 3 }], plantBindings),
            node(10, 'Controller', controller, [[11, 'u', 'update']], [{ key: 'u', stateId: 11 }], [{ key: 'r', kind: 'value', value: 1 }, { key: 'y', kind: 'state', nodeId: 1, stateId: 3 }])
        ],
        edges: []
    });
    const ring = documentWith([{ key: 'u', kind: 'state', nodeId: 10, stateId: 11 }]);
    const plan = planSspExport(ring, { name: 'Loop', fmuPorts: portsFrom(fmus) });
    assert.deepEqual(plan.problems, []);
    assert.deepEqual(plan.modelExchangeLoops, [['Plant', 'Controller']], 'The plan names the ring.');
    assert.deepEqual(ssdOf(plan).system.connections.map((connection) => [connection.startElement, connection.startConnector, connection.endElement, connection.endConnector]).sort(),
        [['Controller', 'u', 'Plant', 'u'], ['Plant', 'y', 'Controller', 'y']], 'Both connections are written, the loop as it is.');
    assert.match(sspReadme(plan), /The outputs of 'Plant' and 'Controller' depend instantly on each other: a tool running this system must solve that loop \(OMSimulator does\)\./);
    // The plant's u read from nothing: no ring, nothing said.
    const open = planSspExport(documentWith([]), { name: 'Loop', fmuPorts: portsFrom(fmus) });
    assert.deepEqual(open.modelExchangeLoops, []);
    assert.doesNotMatch(sspReadme(open), /depend instantly/);
    // A ring through an output that does not depend on the input reading it is no loop: y depending on x alone.
    const throughState = new Map([['LoopPlant', { ...plant, ports: { ...plant.ports, modelExchange: { ...plant.ports.modelExchange, instantInputs: { y: [] } } } }], ['LoopController', controller]]);
    assert.deepEqual(modelExchangeRings(ring.nodes, portsFrom(throughState)), []);
    // Three in a ring, and a self loop, named in the nodes' order.
    const portsOf = (instant) => () => ({ modelExchange: { instantInputs: instant } });
    const three = [1, 2, 3].map((id) => ({ id, implementation: { outputs: [{ key: 'y', stateId: id * 10 }], bindings: [{ key: 'u', kind: 'state', stateId: (id % 3 + 1) * 10 }] } }));
    assert.deepEqual(modelExchangeRings(three, portsOf({ y: ['u'] })).map((nodes) => nodes.map((entry) => entry.id)), [[1, 2, 3]]);
    const self = [{ id: 7, implementation: { outputs: [{ key: 'y', stateId: 70 }], bindings: [{ key: 'u', kind: 'state', stateId: 70 }] } }];
    assert.deepEqual(modelExchangeRings(self, portsOf({ y: ['u'] })).map((nodes) => nodes.map((entry) => entry.id)), [[7]]);
    if (schemaSkip) return t.skip(schemaSkip);
    await assertPlanValid(plan);
});

test('A Model Exchange node is written implementation="ModelExchange", said in the plan and the Readme; an import of it runs it so again (docs/proposals/modelExchange.md, stage 3)', async (t) => {
    const plant = describedFmu('Plant', [], ['x'], { fmiVersion: '2.0' });
    plant.ports.interfaces = ['coSimulation', 'modelExchange'];
    plant.ports.modelExchange = { continuousStates: [{ key: 'x', name: 'x', start: 1, outputKey: 'x' }], numberOfEventIndicators: 0 };
    const fmus = new Map([['Plant', plant]]);
    const node = (id, name, exchange) => ({
        id, name, position: [id * 4, 0, 0], sourceTerms: [], states: [{ id: id + 1, name: 'x', symbol: 'x', initialValue: 1, unit: '', ...(exchange ? { kind: 'rate' } : { kind: 'update' }) }],
        implementation: {
            kind: 'fmi', fmuId: plant.guid, fmuVersion: plant.version, fmuSha256: plant.ports.about.archiveSha256, bindings: [],
            outputs: [{ key: 'x', stateId: id + 1, ...(exchange ? {} : { setsValue: true }) }], ...(exchange ? { interface: 'modelExchange', states: [{ key: 'x', stateId: id + 1 }] } : {})
        }
    });
    const document = {
        format: 'konjugate', version: 1, requires: ['fmiModelExchange'], metadata: { units: 'SI' },
        runConfigurations: [{ id: 50, name: 'Run', globalTimeStep: 0.01, outputInterval: 0.01, targetTime: 1 }], activeRunConfigurationId: 50,
        nodes: [node(1, 'Integrated', true), node(10, 'Stepped', false)], edges: []
    };
    const plan = planSspExport(document, { name: 'Exchange', fmuPorts: portsFrom(fmus) });
    assert.deepEqual(plan.problems, []);
    const ssd = ssdOf(plan);
    const element = (name) => ssd.system.elements.find((item) => item.name === name);
    assert.deepEqual([element('Integrated').implementation, element('Stepped').implementation], ['ModelExchange', 'CoSimulation']);
    assert.deepEqual(plan.modelExchange, ['Integrated'], 'The plan names the components another tool integrates.');
    assert.match(sspReadme(plan), /Integrated is a Model Exchange component: the tool running this system integrates it with its own solver, so its numbers there are close to Konjugate's, not the same/);
    assert.doesNotMatch(sspReadme(planSspExport({ ...document, nodes: [node(10, 'Stepped', false)] }, { name: 'Stepped', fmuPorts: portsFrom(fmus) })), /Model Exchange/);
    // Opened again: Integrated is a Model Exchange node, Stepped a Co-Simulation one, and the kept record writes them back as they came.
    const reopened = sspProjectDocument({ ssd, fmus: new Map([['Integrated', plant], ['Stepped', plant]]) }).document;
    const byName = (name) => reopened.nodes.find((item) => item.name === name);
    assert.deepEqual([byName('Integrated').implementation.interface, byName('Stepped').implementation.interface], ['modelExchange', undefined]);
    const again = ssdOf(planSspExport(reopened, { name: 'Exchange', fmuPorts: portsFrom(fmus) }));
    assert.deepEqual(again.system.elements.filter((item) => item.kind === 'component').map((item) => [item.name, item.implementation]), [['Integrated', 'ModelExchange'], ['Stepped', 'CoSimulation']]);
    // Taken back to Co-Simulation on its card, the component is written as Co-Simulation, whatever the import kept.
    const back = structuredClone(reopened);
    const integrated = back.nodes.find((item) => item.name === 'Integrated');
    delete integrated.implementation.interface;
    delete integrated.implementation.states;
    assert.equal(ssdOf(planSspExport(back, { name: 'Exchange', fmuPorts: portsFrom(fmus) })).system.elements.find((item) => item.name === 'Integrated').implementation, 'CoSimulation');
    // A component that asked for Co-Simulation of an FMU offering only Model Exchange (it came in running that, the report said so) is written
    // as ModelExchange, whatever the import kept.
    const insisted = structuredClone(reopened);
    insisted.sspImport.kept.elements.find((item) => item.name === 'Integrated').implementation = 'CoSimulation';
    assert.equal(ssdOf(planSspExport(insisted, { name: 'Exchange', fmuPorts: portsFrom(fmus) })).system.elements.find((item) => item.name === 'Integrated').implementation, 'ModelExchange');
    if (schemaSkip) return t.skip(schemaSkip);
    await assertPlanValid(plan);
});

test('A Model Exchange node\'s continuous state that is not an output of its FMU, read by the model, is said among what the export does not have', () => {
    const plant = describedFmu('Plant', [], ['x'], { fmiVersion: '2.0' });
    plant.ports.interfaces = ['coSimulation', 'modelExchange'];
    plant.ports.modelExchange = { continuousStates: [{ key: 'x', name: 'x', start: 1, outputKey: 'x' }, { key: 'v', name: 'v', start: 0 }], numberOfEventIndicators: 0 };
    const fmus = new Map([['Plant', plant]]);
    const integrated = {
        id: 1, name: 'Integrated', position: [0, 0, 0], sourceTerms: [],
        states: [{ id: 2, name: 'x', symbol: 'x', initialValue: 1, unit: '' }, { id: 3, name: 'v', symbol: 'v', initialValue: 0, unit: '' }],
        implementation: { kind: 'fmi', fmuId: plant.guid, fmuVersion: plant.version, fmuSha256: plant.ports.about.archiveSha256, bindings: [], outputs: [{ key: 'x', stateId: 2 }], interface: 'modelExchange', states: [{ key: 'x', stateId: 2 }, { key: 'v', stateId: 3, added: true }] }
    };
    const reader = { id: 20, name: 'Reader', position: [4, 0, 0], sourceTerms: [], states: [{ id: 21, name: 'z', symbol: 'z', initialValue: 0, unit: '' }] };
    const reads = (id, stateId) => ({
        id, name: `Reads ${id}`, source: { nodeId: 1, stateId }, target: { nodeId: 20, stateId: 21 }, directionality: 'directed', equation: 'y', parameters: [],
        equationModel: { latex: 'y', output: { role: 'target', stateId: 21 }, mathJson: 'y', bindings: [{ kind: 'state', role: 'source', nodeId: 1, stateId, symbol: 'y' }] }
    });
    const document = {
        format: 'konjugate', version: 1, requires: ['fmiModelExchange'], metadata: { units: 'SI' },
        runConfigurations: [{ id: 50, name: 'Run', globalTimeStep: 0.01, outputInterval: 0.01, targetTime: 1 }], activeRunConfigurationId: 50,
        nodes: [integrated, reader], edges: [reads(30, 3)]
    };
    const plan = planSspExport(document, { name: 'Inner', fmuPorts: portsFrom(fmus) });
    assert.deepEqual(plan.losses.filter((loss) => loss.key === 'sspExport.loss.fmuState'), [{ key: 'sspExport.loss.fmuState', values: { name: 'Integrated.v', reader: 'Reads 30' } }]);
    // Its output read the same way is a connection, not a loss.
    const outputRead = planSspExport({ ...document, edges: [reads(31, 2)] }, { name: 'Inner', fmuPorts: portsFrom(fmus) });
    assert.deepEqual(outputRead.losses.filter((loss) => loss.key === 'sspExport.loss.fmuState'), []);
});

test('Names with a dot are said once each, as written: the system, a component, a system\'s connector; not a component\'s connectors', () => {
    const fmus = new Map([['Plant', describedFmu('Plant', ['u'], ['y.out:m'])]]);
    const plant = fmus.get('Plant');
    const document = (nodeName, parameterName) => ({
        format: 'konjugate', version: 1, metadata: { units: 'SI' },
        runConfigurations: [{ id: 50, name: 'Run', globalTimeStep: 0.01, outputInterval: 0.01, targetTime: 1 }], activeRunConfigurationId: 50,
        sharedParameters: [{ id: 60, name: parameterName, symbol: 'gain', value: 4, mode: 'constant', exposed: true }],
        nodes: [
            {
                id: 1, name: nodeName, position: [0, 0, 0], sourceTerms: [], states: [{ id: 2, name: 'y', symbol: 'y', initialValue: 0, unit: 'm', kind: 'update' }],
                implementation: { kind: 'fmi', fmuId: plant.guid, fmuVersion: plant.version, fmuSha256: plant.ports.about.archiveSha256, outputs: [{ key: 'yOut', stateId: 2 }], bindings: [{ key: 'u', kind: 'state', nodeId: 3, stateId: 4 }] }
            },
            { id: 3, name: 'Drive', position: [-6, 0, 0], sourceTerms: [], states: [{ id: 4, name: 'Level', symbol: 'level', initialValue: 1, unit: '', kind: 'rate' }] }
        ],
        edges: []
    });
    const plan = planSspExport(document('Plant v1.2', 'gain.k'), { name: 'Loop 1.0', fmuPorts: portsFrom(fmus) });
    assert.deepEqual(plan.problems, []);
    assert.deepEqual(plan.dotted, ['Loop 1.0', 'gain.k', 'Plant v1.2'], 'The part Konjugate builds offers Drive.Level and the FMU y.out, FMI\'s structured names, not said.');
    assert.deepEqual(planSspExport(document('Plant', 'gain'), { name: 'Loop', fmuPorts: portsFrom(fmus) }).dotted, [], 'No dot, no line.');
    // A nested system's name and connectors, each name once.
    const system = { kind: 'system', name: 'Top', connectors: [], elements: [
        { kind: 'system', name: 'Sub.a', connectors: [{ name: 'in.1' }, { name: 'out' }], elements: [{ kind: 'component', name: 'Pass.b', connectors: [{ name: 'u.v' }] }] },
        { kind: 'component', name: 'Pass.b', connectors: [] }
    ] };
    assert.deepEqual(dottedNames(system), ['Sub.a', 'in.1', 'Pass.b']);
});

test('A unit Konjugate cannot read is written by name and said', () => {
    const plan = planSspExport(konjugateOnly({ unit: 'widgets' }), { name: 'Body' });
    assert.deepEqual(plan.unitsByName, ['widgets']);
    assert.deepEqual(ssdOf(plan).units, []);
    assert.equal(ssdOf(plan).system.elements[0].connectors[0].type.unit, 'widgets');
});

test('A placeholder comes back an abstract component with its connectors as they were', async (t) => {
    const ssd = parseSsd(`<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" version="2.0" name="Ph">
      <ssd:System name="Ph"><ssd:Elements>
        <ssd:Component name="Box">
          <ssd:Connectors>
            <ssd:Connector name="u" kind="input" description="In"><ssc:Float64 unit="m"/><ssd:ConnectorGeometry x="0" y="0.25"/></ssd:Connector>
            <ssd:Connector name="v" kind="output"><ssc:Float64/><ssc:Dimension size="3"/></ssd:Connector>
            <ssd:Connector name="k" kind="parameter"><ssc:Float64/></ssd:Connector>
          </ssd:Connectors>
          <ssd:ElementGeometry x1="0" y1="0" x2="10" y2="10"/>
        </ssd:Component>
      </ssd:Elements></ssd:System></ssd:SystemStructureDescription>`);
    const { document } = sspProjectDocument({ ssd, fmus: new Map() });
    const plan = planSspExport(document, {});
    const box = ssdOf(plan).system.elements[0];
    assert.equal(box.source, undefined, 'abstract');
    assert.deepEqual(box.connectors.map((connector) => [connector.name, connector.kind, connector.description ?? null, connector.type.unit ?? null, connector.dimensions, connector.geometry]), [
        ['u', 'input', 'In', 'm', [], { x: 0, y: 0.25 }], ['v', 'output', null, null, [{ size: 3 }], null], ['k', 'parameter', null, null, [], null]
    ]);
    assert.deepEqual(box.geometry, { x1: 0, y1: 0, x2: 10, y2: 10 });
    assert.deepEqual(plan.ssp1.needs2.map((item) => item.key).sort(), ['sspExport.needs2.abstract', 'sspExport.needs2.array']);
    if (schemaSkip) return t.skip(schemaSkip);
    await assertPlanValid(plan);
});

test('Names Konjugate changed are written as they were', () => {
    const ssd = parseSsd(`<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" version="2.0" name="Dup">
      <ssd:System name="Dup">
        <ssd:Connectors><ssd:Connector name="Pump" kind="output"><ssc:Float64/></ssd:Connector></ssd:Connectors>
        <ssd:Elements><ssd:Component name="Pump" source="resources/P.fmu"><ssd:Connectors><ssd:Connector name="y" kind="output"><ssc:Float64/></ssd:Connector></ssd:Connectors></ssd:Component></ssd:Elements>
        <ssd:Connections><ssd:Connection startElement="Pump" startConnector="y" endConnector="Pump"/></ssd:Connections>
      </ssd:System></ssd:SystemStructureDescription>`);
    const fmus = new Map([['Pump', describedFmu('P', [], ['y'])]]);
    const { document, report } = sspProjectDocument({ ssd, fmus });
    assert.equal(report.renamed.length, 1, 'One of the two was renamed in the project.');
    const back = ssdOf(planSspExport(document, { fmuPorts: portsFrom(fmus) }));
    assert.deepEqual(back.system.connectors.map((connector) => connector.name), ['Pump']);
    assert.deepEqual(back.system.elements.map((element) => element.name), ['Pump']);
    assert.deepEqual(back.system.connections.map((item) => [item.startElement, item.startConnector, item.endElement, item.endConnector]), [['Pump', 'y', undefined, 'Pump']]);
});

test('Konjugate\'s own annotations are read back: the run\'s step and output interval, a node\'s substeps', () => {
    const fmus = new Map([['Plant', describedFmu('Plant', [], ['y'])]]);
    const plant = fmus.get('Plant');
    const document = {
        format: 'konjugate', version: 1, metadata: { units: 'SI' },
        runConfigurations: [{ id: 50, name: 'Run', globalTimeStep: 0.002, outputInterval: 0.05, targetTime: 3 }], activeRunConfigurationId: 50,
        nodes: [{ id: 1, name: 'Plant', position: [0, 0, 0], numerics: { substepsPerGlobalStep: 5 }, sourceTerms: [], states: [{ id: 2, name: 'y', symbol: 'y', initialValue: 0, unit: '', kind: 'update' }], implementation: { kind: 'fmi', fmuId: plant.guid, fmuVersion: plant.version, outputs: [{ key: 'y', stateId: 2 }], bindings: [] } }],
        edges: []
    };
    const plan = planSspExport(document, { fmuPorts: portsFrom(fmus) });
    const opened = sspProjectDocument({ ssd: ssdOf(plan), fmus }).document;
    assert.deepEqual([opened.runConfigurations[0].globalTimeStep, opened.runConfigurations[0].outputInterval, opened.runConfigurations[0].targetTime], [0.002, 0.05, 3]);
    assert.equal(opened.nodes.find((node) => node.name === 'Plant').numerics.substepsPerGlobalStep, 5);
});

test('The package holds the SSD, the parameter sets, the FMUs and the Readme', () => {
    const plan = planSspExport(konjugateOnly(), { name: 'Body' });
    const bytes = assembleSspPackage(plan, { konjugateFmus: { 'resources/Body.fmu': new Uint8Array([1, 2, 3]) }, readme: sspReadme(plan) });
    const pkg = readSspArchive(bytes, { fileName: 'Body.ssp' });
    assert.ok(pkg.read('SystemStructure.ssd'));
    assert.deepEqual(pkg.names.sort(), ['SystemStructure.ssd', 'documentation/README.txt', 'resources/Body.fmu']);
    assert.deepEqual([...pkg.read('resources/Body.fmu')], [1, 2, 3]);
    assert.throws(() => assembleSspPackage(plan, {}), /not built/);
    assert.deepEqual(assembleSspPackage(plan, { konjugateFmus: { 'resources/Body.fmu': new Uint8Array([1, 2, 3]) } }), assembleSspPackage(plan, { konjugateFmus: { 'resources/Body.fmu': new Uint8Array([1, 2, 3]) } }), 'The same project gives the same bytes.');
});

test('What the import keeps is read back when a project opens; a damaged record is dropped, not guessed at', () => {
    const record = normalizeSspImport({ version: 1, notBroughtIn: [], otherVariants: ['Fast.ssd', 7], extraFiles: 3, foreignAnnotations: 2, kept: { middle: [1, 2], elements: [{ id: 4, name: 'A' }, { id: 'x' }, 5], connectors: 'no' } });
    assert.deepEqual(record.otherVariants, ['Fast.ssd']);
    assert.equal(record.extraFiles, 3);
    assert.equal(record.foreignAnnotations, 2);
    assert.deepEqual(record.kept, { middle: [1, 2], elements: [{ id: 4, name: 'A' }] });
    assert.equal(normalizeSspKept([1, 2]), null);
    assert.equal(normalizeSspKept({ elements: [{ id: 1, name: 'A', big: 'x'.repeat(9 * 1024 * 1024) }] }), null, 'too large');
    // The losses an export lists from it.
    const plan = planSspExport({ ...konjugateOnly(), sspImport: record }, { name: 'Body' });
    assert.deepEqual(plan.losses.map((loss) => loss.key), ['sspExport.loss.variant', 'sspExport.loss.annotations', 'sspExport.loss.extra'], 'a record with only the count, as before the tools were kept');
    // The tools of other tools' annotations, kept by the import: named in the line; what is not a name is dropped, and without a count they go.
    const named = normalizeSspImport({ version: 1, notBroughtIn: [], foreignAnnotations: 3, foreignAnnotationTypes: ['org.openmodelica', 7, 'com.example.tool'] });
    assert.deepEqual(named.foreignAnnotationTypes, ['org.openmodelica', 'com.example.tool']);
    assert.equal(normalizeSspImport({ version: 1, notBroughtIn: [], foreignAnnotationTypes: ['org.openmodelica'] }).foreignAnnotationTypes, undefined);
    const namedPlan = planSspExport({ ...konjugateOnly(), sspImport: named }, { name: 'Body' });
    assert.deepEqual(namedPlan.losses.find((loss) => loss.key === 'sspExport.loss.annotationsOf')?.values, { count: 3, tools: ['org.openmodelica', 'com.example.tool'] });
});

test('Open it and compare: states matched by name, identical said plainly, a difference named by its first state and time', () => {
    const document = {
        nodes: [
            { id: 1, name: 'Room', states: [{ id: 2, name: 'Temperature' }] },
            { id: 3, name: 'Pass', subsystemId: 9, states: [{ id: 4, name: 'y' }] }
        ],
        subsystems: [{ id: 9, name: 'Sub', definitionId: 8 }]
    };
    assert.deepEqual([...sspStateNames(document)], [['Room.Temperature', 2], ['Sub.Pass.y', 4]]);
    // In the opened SSP the part Konjugate built is one FMU node whose states keep the original's names.
    const opened = {
        nodes: [
            { id: 11, name: 'Model', implementation: { kind: 'fmi' }, states: [{ id: 12, name: 'Room.Temperature' }] },
            { id: 13, name: 'Pass', subsystemId: 19, states: [{ id: 14, name: 'y' }] }
        ],
        subsystems: [{ id: 19, name: 'Sub', definitionId: 18 }]
    };
    const samples = (values) => values.map(([time, a, b], index) => ({ time, states: [{ stateId: index >= 0 ? 2 : 0, value: a }, { stateId: 4, value: b }] }));
    const openedSamples = (values) => values.map(([time, a, b]) => ({ time, states: [{ stateId: 12, value: a }, { stateId: 14, value: b }] }));
    const same = compareSspRuns({ original: { document, samples: samples([[0, 1, 2], [1, 3, 4]]) }, opened: { document: opened, samples: openedSamples([[0, 1, 2], [1, 3, 4]]) }, modelName: 'Room' });
    assert.ok(same.identical);
    assert.equal(same.values, 4);
    assert.match(same.title, /Identical/);
    assert.match(same.title, /bit for bit/);
    const lastDigit = compareSspRuns({ original: { document, samples: samples([[0, 21, 2], [1, 21.000412230284370, 4]]) }, opened: { document: opened, samples: openedSamples([[0, 21, 2], [1, 21.000412230284365, 4]]) }, modelName: 'Room' });
    assert.ok(lastDigit.lastBitsOnly && !lastDigit.identical);
    assert.match(lastDigit.title, /^Equal except for rounding in the last bits/);
    // Said plainly to be rounding, with no cause named: the FMU Konjugate builds rounds as its own run does on every platform.
    assert.deepEqual(lastDigit.lines.slice(0, 1), [tr('sspComparison.lastBitsRounding')]);
    assert.ok(lastDigit.largestUlps > 0 && lastDigit.largestUlps <= 4);
    const off = compareSspRuns({ original: { document, samples: samples([[0, 1, 2], [1, 3, 4], [2, 5, 6]]) }, opened: { document: opened, samples: openedSamples([[0, 1, 2], [1, 3.5, 4], [2, 5, 7]]) }, modelName: 'Room' });
    assert.ok(!off.identical && !off.lastBitsOnly);
    assert.deepEqual([off.first.name, off.first.time], ['Room.Temperature', 1]);
    assert.match(off.lines[0], /first difference is in Room\.Temperature at t = 1 s/);
    assert.match(off.title, /bug/);
    // Every pair of the original's run is compared: states x samples.
    assert.equal(off.values, off.compared * 3);

    // A value missing in the opened run, or not a number there, is a difference, never skipped.
    const run = [[0, 1, 2], [1, 3, 4], [2, 5, 6]];
    const missingValue = openedSamples(run);
    missingValue[1].states = missingValue[1].states.filter((state) => state.stateId !== 14);
    const missing = compareSspRuns({ original: { document, samples: samples(run) }, opened: { document: opened, samples: missingValue }, modelName: 'Room' });
    assert.deepEqual([missing.identical, missing.status, missing.mismatches, missing.values], [false, 'missing', 1, 6]);
    assert.match(missing.title, /^Not the same: 1 value of Room's run is missing or not a number in the SSP's run, the first in Sub\.Pass\.y at t = 1 s\.$/);
    const nan = compareSspRuns({ original: { document, samples: samples(run) }, opened: { document: opened, samples: openedSamples([[0, 1, 2], [1, Number.NaN, 4], [2, 5, Infinity]]) }, modelName: 'Room' });
    assert.deepEqual([nan.identical, nan.status, nan.mismatches], [false, 'missing', 2]);
    // NaN against NaN, and the same infinity, are the same value.
    const bothNan = compareSspRuns({ original: { document, samples: samples([[0, Number.NaN, Infinity]]) }, opened: { document: opened, samples: openedSamples([[0, Number.NaN, Infinity]]) }, modelName: 'Room' });
    assert.ok(bothNan.identical);
    // A truncated run, or one at other times (another output interval), is not the same.
    const truncated = compareSspRuns({ original: { document, samples: samples(run) }, opened: { document: opened, samples: openedSamples(run.slice(0, 2)) }, modelName: 'Room' });
    assert.deepEqual([truncated.identical, truncated.status, truncated.timesDiffer], [false, 'timesDiffer', true]);
    const shifted = compareSspRuns({ original: { document, samples: samples(run.slice(0, 2)) }, opened: { document: opened, samples: openedSamples([[0, 1, 2], [1, 3, 4], [0.5, 2, 3]]) }, modelName: 'Room' });
    assert.deepEqual([shifted.identical, shifted.status], [false, 'timesDiffer']);
    // Other run settings are said, and are not Identical, even where the values agree.
    const settings = compareSspRuns({ original: { document, samples: samples(run), settings: { globalTimeStep: 0.1, outputInterval: 1 } }, opened: { document: opened, samples: openedSamples(run), settings: { globalTimeStep: 0.2, outputInterval: 1 } }, modelName: 'Room' });
    assert.deepEqual([settings.identical, settings.status, settings.settingsDiffer], [false, 'settingsDiffer', true]);
    assert.match(settings.title, /step of 0\.2 s/);
    // A state the opened SSP does not show is listed, and the title does not say Identical over it.
    const partialOpened = { ...opened, nodes: opened.nodes.slice(0, 1) };
    const partial = compareSspRuns({ original: { document, samples: samples(run) }, opened: { document: partialOpened, samples: openedSamples(run) }, modelName: 'Room' });
    assert.deepEqual([partial.identical, partial.status, partial.notInExport], [false, 'identicalPartial', ['Sub.Pass.y']]);
    assert.match(partial.title, /^Identical where compared: .* but 1 state could not be compared\.$/);
});

test('The round trip\'s shape compares values exactly, geometry to a millionth, and holds dictionary entries, enumeration items and connector descriptions', async () => {
    // A parameter value round-trips as text: a change in its seventh digit is a difference; geometry goes through the canvas's units.
    assert.equal(shapeDifferences({ values: { 'A.k': { value: 1e-7 } } }, { values: { 'A.k': { value: 2e-7 } } }).length, 1);
    assert.equal(shapeDifferences({ values: { 'A.k': { value: 1000.0000001 } } }, { values: { 'A.k': { value: 1000 } } }).length, 1);
    assert.deepEqual(shapeDifferences({ geometry: { x1: 10 } }, { geometry: { x1: 10 + 1e-9 } }), []);
    const fmus = {
        dahlquist: new Uint8Array(await readFile(join(root, 'examples', 'tutorialFmus', 'Dahlquist.fmu'))),
        feedthrough: new Uint8Array(await readFile(join(root, 'examples', 'tutorialFmus', 'Feedthrough.fmu')))
    };
    const cases = syntheticSspCases(fmus);
    const shapeOf = (files) => sspShape(readSspArchive(writeSspArchive(files), { fileName: 'case.ssp' }));
    const changed = (item, from, to) => {
        assert.ok(item.files['SystemStructure.ssd'].includes(from), `the case has ${from}`);
        return shapeOf({ ...item.files, 'SystemStructure.ssd': item.files['SystemStructure.ssd'].replace(from, to) });
    };
    const dictionary = shapeOf(cases.dictionary.files);
    assert.ok(shapeDifferences(dictionary, changed(cases.dictionary, '<ssb:DictionaryEntry name="val"><ssc:Float64/>', '<ssb:DictionaryEntry name="value"><ssc:Float64/>')).length, 'A renamed dictionary entry is a difference.');
    assert.ok(shapeDifferences(dictionary, changed(cases.dictionary, '<ssb:DictionaryEntry name="val"><ssc:Float64/>', '<ssb:DictionaryEntry name="val"><ssc:Float64 unit="m"/>')).length, 'A dictionary entry\'s unit is part of the shape.');
    const enumeration = shapeOf(cases.enumeration.files);
    assert.ok(shapeDifferences(enumeration, changed(cases.enumeration, '<ssc:Item name="Option 2" value="2"/>', '<ssc:Item name="Option 2" value="3"/>')).length, 'An enumeration item\'s value is part of the shape.');
    const described = shapeOf({ ...cases.enumeration.files, 'SystemStructure.ssd': cases.enumeration.files['SystemStructure.ssd'].replace(/<ssd:Connector name="([^"]+)"/, '<ssd:Connector name="$1" description="A note"') });
    assert.ok(shapeDifferences(enumeration, described).length, 'A connector\'s description is part of the shape.');
});

test('Resource paths differ however a file system compares case, a kept path that climbs out is not used, and a name XML cannot hold is written without what it cannot', async (t) => {
    const fmus = new Map([['Pump', describedFmu('Pump', [], ['y'])], ['pump', describedFmu('pump', [], ['y'])]]);
    const node = (id, name, fmu) => ({
        id, name, position: [id * 4, 0, 0], sourceTerms: [], states: [{ id: id + 1, name: 'y', symbol: 'y', initialValue: 0, unit: '', kind: 'update' }],
        implementation: { kind: 'fmi', fmuId: fmu.guid, fmuVersion: fmu.version, fmuSha256: fmu.ports.about.archiveSha256, outputs: [{ key: 'y', stateId: id + 1 }], bindings: [] }
    });
    const document = {
        format: 'konjugate', version: 1, metadata: { units: 'SI' },
        runConfigurations: [{ id: 50, name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1, targetTime: 1 }], activeRunConfigurationId: 50,
        nodes: [node(1, 'Pump', fmus.get('Pump')), node(3, 'Small\u0001pump', fmus.get('pump'))], edges: [],
        // The SSP it came from named the first FMU's file with a path that climbs out of the package.
        sspImport: { version: 1, file: 'p.ssp', ssd: 'SystemStructure.ssd', sspVersion: '2.0', name: 'P', notBroughtIn: [], kept: { elements: [{ id: 1, name: 'Pump', source: 'resources/../outside/Pump.fmu', sha256: fmus.get('Pump').ports.about.archiveSha256, connectors: [] }] } }
    };
    const plan = planSspExport(document, { name: 'P', fmuPorts: portsFrom(fmus) });
    assert.deepEqual(plan.problems, []);
    assert.deepEqual(plan.fmuFiles.map((file) => file.path), ['resources/Pump.fmu', 'resources/pump 2.fmu']);
    const text = plan.files['SystemStructure.ssd'];
    assert.ok(!text.includes('\u0001') && text.includes('name="Smallpump"'), 'The control character is left out of the name.');
    if (schemaSkip) return t.skip(schemaSkip);
    await assertPlanValid(plan);
});

test('A library FMU with other bytes than the project\'s is refused by name, not packed', async () => {
    const { installOrReuseFmu } = await import('../src/fmuPackage.mjs');
    const { buildSspExport } = await import('../src/sspExportBuild.mjs');
    const { createHash } = await import('node:crypto');
    const directory = await mkdtemp(join(tmpdir(), 'konjugateSspSha-'));
    try {
        const bytes = await readFile(join(root, 'examples', 'fmi', 'ThermalEquilibrium', 'ThermalEquilibrium.fmu'));
        const installed = await installOrReuseFmu(directory, bytes);
        const documentWith = (fmuSha256) => ({
            format: 'konjugate', version: 1, metadata: { units: 'SI' },
            runConfigurations: [{ id: 50, name: 'Run', globalTimeStep: 1, outputInterval: 1, targetTime: 2 }], activeRunConfigurationId: 50,
            nodes: [{ id: 1, name: 'Bodies', position: [0, 0, 0], sourceTerms: [], states: [], implementation: { kind: 'fmi', fmuId: installed.guid, fmuVersion: installed.version, fmuSha256, outputs: [], bindings: [] } }], edges: []
        });
        const right = createHash('sha256').update(bytes).digest('hex');
        const built = await buildSspExport(documentWith(right), { fmuDirectory: directory, name: 'Bodies' });
        assert.ok(built.bytes.length > bytes.length, 'The FMU the project names is packed.');
        await assert.rejects(buildSspExport(documentWith('0'.repeat(64)), { fmuDirectory: directory, name: 'Bodies' }), (error) => {
            assert.deepEqual(error.problems, [{ key: 'sspExport.problem.fmuDiffers', values: { name: 'ThermalEquilibrium' } }]);
            return true;
        });
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

// ---- Stage 5: Components as their own FMUs, and Include the Konjugate project -----------------------------------------------------

test('Components as their own FMUs: one FMU per component, shared by its instances, their values in the parameter set, the cuts counted', async (t) => {
    const { document } = chainedGains();
    const plan = planSspExport(document, { name: 'Chained gains', componentFmus: true });
    assert.deepEqual(plan.problems, []);
    assert.equal(plan.componentFmus, true);
    assert.deepEqual(plan.componentParts.map((part) => [part.path, part.modelName, part.definitionName, part.instances]), [['resources/Gain.fmu', 'Gain', 'Gain', ['GainA', 'GainB']]]);
    const [part] = plan.componentParts;
    assert.deepEqual(part.connectors.map((connector) => `${connector.kind} ${connector.name}`), ['input u', 'output y', 'parameter k']);
    assert.deepEqual(part.fmuInterface.inputs.map((port) => port.name), ['u']);
    assert.deepEqual(part.document.component, undefined, 'The FMU is built from the component\'s document made ready for the engine.');
    // Each instance a component sharing the file; the rest of the model the part Konjugate builds, cut at each port.
    const elements = plan.ssd.system.elements;
    assert.deepEqual(elements.map((element) => [element.name, element.source]), [['ChainedGains', 'resources/ChainedGains.fmu'], ['GainA', 'resources/Gain.fmu'], ['GainB', 'resources/Gain.fmu']]);
    assert.deepEqual(plan.ssd.system.connections.map((connection) => `${connection.startElement}.${connection.startConnector} → ${connection.endElement}.${connection.endConnector}`).sort(), [
        'ChainedGains.GainA.u → GainA.u', 'GainA.y → GainB.u', 'GainB.y → ChainedGains.GainB.y'
    ]);
    assert.equal(plan.componentCuts, 3, 'Ramp to GainA, GainA to GainB, GainB to the sink.');
    const ssv = parseSsv(Object.entries(plan.files).find(([path]) => path.endsWith('.ssv'))[1]);
    assert.deepEqual(ssv.parameters.map((parameter) => [parameter.name, parameter.values[0]]), [['GainA.k', '2'], ['GainB.k', '3']]);
    // The step the components' FMUs take is the project's.
    assert.deepEqual(part.document.runConfigurations.map((item) => item.globalTimeStep), [0.1]);
    // The Readme says the FMUs and the delays.
    const readme = sspReadme(plan);
    assert.match(readme, /resources\/Gain\.fmu: the component Gain, built by Konjugate .* \(GainA, GainB\)/);
    assert.match(readme, /3 connections, each a one-step delay/);
    if (!schemaSkip) {
        await assertPlanValid(plan);
        await assertPlanValid(planSspExport(document, { name: 'Chained gains', componentFmus: true, sspVersion: '1.0' }));
    } else t.diagnostic(schemaSkip);
    // Without the option: one part Konjugate builds, no component's FMU, no cut.
    const plain = planSspExport(document, { name: 'Chained gains' });
    assert.deepEqual([plain.konjugateParts.length, plain.componentParts.length, plain.componentCuts, plain.componentFmus], [1, 0, 0, false]);
    assert.deepEqual(plain.ssd.system.elements.map((element) => element.name), ['ChainedGains']);
});

test('Components as their own FMUs: in ports, an out port read by a relationship, an exposed parameter\'s own value, and a port the component sets refused by name', () => {
    const { document } = replacementHost();
    const plan = planSspExport(document, { name: 'Host', componentFmus: true });
    assert.deepEqual(plan.problems, []);
    assert.deepEqual(plan.componentParts.map((part) => [part.path, part.connectors.map((connector) => `${connector.kind} ${connector.name}`)]), [['resources/PortedController.fmu', ['input setpoint', 'input measurement', 'output command', 'parameter g']]]);
    // The valve's opening integrates the command: a relationship onto a rate state, so the part Konjugate builds reads the command.
    assert.deepEqual(plan.konjugateParts[0].fmuInterface.inputs.map((port) => port.name), ['Ported controller.command']);
    const ssv = parseSsv(Object.entries(plan.files).find(([path]) => path.endsWith('.ssv'))[1]);
    assert.deepEqual(ssv.parameters.map((parameter) => [parameter.name, parameter.values[0]]), [['Ported controller.g', '0.8']]);
    assert.equal(plan.componentCuts, 3);
    // An in port set inside the component (its setpoint a rate a relationship inside changes) cannot be an FMU's input: refused by name.
    const broken = structuredClone(document);
    const setpoint = broken.nodes.find((node) => node.name === 'Setpoint' && node.subsystemId != null);
    setpoint.states[0].kind = 'rate';
    const definition = broken.subsystemDefinitions[0];
    definition.document.nodes.find((node) => node.name === 'Setpoint').states[0].kind = 'rate';
    const refused = planSspExport(broken, { name: 'Host', componentFmus: true });
    assert.deepEqual(refused.problems.map((problem) => problem.key), ['sspExport.problem.componentPart']);
    assert.equal(refused.problems[0].values.name, 'Ported controller');
});

test('A component\'s FMU is named without spaces and apart from the part Konjugate builds', () => {
    const { document } = chainedGains();
    const plan = planSspExport(document, { name: 'Gain', componentFmus: true });
    assert.deepEqual([plan.componentParts[0].modelName, plan.konjugateParts[0].modelName], ['Gain', 'Gain2']);
    assert.deepEqual([plan.componentParts[0].path, plan.konjugateParts[0].path], ['resources/Gain.fmu', 'resources/Gain2.fmu']);
});

test('Include the Konjugate project: the .kjt and its record under extra/com.konjugate/, every file of the system hashed, changes told', () => {
    const plan = planSspExport(konjugateOnly(), { name: 'Body' });
    const kjt = new Uint8Array([7, 7, 7]);
    const bytes = assembleSspPackage(plan, { konjugateFmus: { 'resources/Body.fmu': new Uint8Array([1, 2, 3]) }, readme: sspReadme(plan, { project: true }), project: { kjt, fileName: 'Body.kjt', requires: ['resets'], konjugateVersion: '3.0.0', encrypted: false } });
    const pkg = readSspArchive(bytes, { fileName: 'Body.ssp' });
    assert.deepEqual(pkg.names.sort(), ['SystemStructure.ssd', 'documentation/README.txt', includedProjectPath, includedRecordPath, 'resources/Body.fmu'].sort());
    assert.match(new TextDecoder().decode(pkg.read('documentation/README.txt')), /extra\/com\.konjugate\/: the Konjugate project/);
    const record = JSON.parse(new TextDecoder().decode(pkg.read(includedRecordPath)));
    assert.deepEqual(Object.keys(record.files), ['SystemStructure.ssd', 'resources/Body.fmu'], 'The Readme and extra/ are not the system.');
    assert.deepEqual([record.format, record.version, record.fileName, record.requires, record.konjugateVersion, record.encrypted], ['konjugate-ssp-project', 1, 'Body.kjt', ['resets'], '3.0.0', false]);
    const included = readIncludedProject(pkg);
    assert.deepEqual([included.fileName, included.unknownRequirement, included.newerRecord, included.changed], ['Body.kjt', null, false, []]);
    assert.deepEqual([...included.bytes()], [7, 7, 7]);
    // Another tool's edits: the SSD changed, the FMU gone, a parameter set added; a new Readme is no change of the system.
    const files = Object.fromEntries(pkg.names.map((name) => [name, pkg.read(name)]));
    const edited = { ...files, 'SystemStructure.ssd': new TextEncoder().encode(`${new TextDecoder().decode(files['SystemStructure.ssd'])} `), 'resources/Body.ssv': new Uint8Array([1]), 'documentation/README.txt': new Uint8Array([2]) };
    delete edited['resources/Body.fmu'];
    assert.deepEqual(readIncludedProject(readSspArchive(writeSspArchive(edited), { fileName: 'x.ssp' })).changed, [
        { path: 'SystemStructure.ssd', how: 'changed' }, { path: 'resources/Body.fmu', how: 'missing' }, { path: 'resources/Body.ssv', how: 'added' }
    ]);
    // A project needing what this version does not know, a record of a later version, a damaged record, and no project at all.
    const withRecord = (value) => readIncludedProject(readSspArchive(writeSspArchive({ ...files, [includedRecordPath]: new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value)) }), { fileName: 'x.ssp' }));
    assert.equal(withRecord({ ...record, requires: ['resets', 'somethingLater'] }).unknownRequirement, 'somethingLater');
    assert.equal(withRecord({ ...record, version: 2 }).newerRecord, true);
    assert.equal(withRecord('{ not json'), null);
    assert.equal(withRecord({ ...record, format: 'other' }), null);
    assert.equal(readIncludedProject(readSspArchive(assembleSspPackage(plan, { konjugateFmus: { 'resources/Body.fmu': new Uint8Array([1, 2, 3]) } }), { fileName: 'y.ssp' })), null);
    // The project's FMUs are taken from the package by the SHA-256 its nodes name, not attached to the .kjt a second time.
    const fmu = new Uint8Array([9, 8, 7]);
    const fmuPkg = readSspArchive(writeSspArchive({ ...files, 'resources/Pump.fmu': fmu }), { fileName: 'z.ssp' });
    const node = { implementation: { kind: 'fmi', fmuSha256: createHash('sha256').update(fmu).digest('hex') } };
    assert.deepEqual(packageFmuAttachments(fmuPkg, JSON.stringify({ nodes: [node] })).map((attachment) => attachment.name), ['Pump.fmu']);
    assert.deepEqual(packageFmuAttachments(fmuPkg, { nodes: [{ implementation: { kind: 'fmi', fmuSha256: 'other' } }] }), []);
});

test('Konjugate\'s own files in extra/ are not another tool\'s: an import lists only those as not coming back', async () => {
    const ssd = planSspExport({ format: 'konjugate', version: 1, nodes: [], edges: [], runConfigurations: [{ id: 1, globalTimeStep: 0.1, targetTime: 1 }], activeRunConfigurationId: 1 }, { name: 'Empty' }).files['SystemStructure.ssd'];
    const pkg = readSspArchive(writeSspArchive({ 'SystemStructure.ssd': ssd, [includedProjectPath]: new Uint8Array([1]), [includedRecordPath]: '{}', 'extra/org.other/data.xml': '<x/>' }), { fileName: 'e.ssp' });
    const opened = await importSspSystem(pkg, { prepareFmu: async () => ({ refused: { reason: 'unreadable', detail: '' } }) });
    assert.equal(opened.report.extraFiles, 1);
});

test('Open it and compare with Components as their own FMUs: a port found by its instance and name, the delays said with their number', () => {
    const { document } = chainedGains();
    const portB = instancePorts(document, document.subsystems.find((item) => item.name === 'GainB').id).find((port) => port.name === 'y');
    assert.ok(sspStateAliases(document).get(portB.stateId).includes('GainB.y'));
    const opened = { nodes: [{ id: 50, name: 'GainB', implementation: { kind: 'fmi' }, states: [{ id: 51, name: 'y' }] }], subsystems: [] };
    const original = (values) => values.map(([time, value]) => ({ time, states: [{ stateId: portB.stateId, value }] }));
    const back = (values) => values.map(([time, value]) => ({ time, states: [{ stateId: 51, value }] }));
    const delayed = compareSspRuns({ original: { document, samples: original([[0, 0], [1, 1]]) }, opened: { document: opened, samples: back([[0, 0], [1, 0.5]]) }, modelName: 'Gains', addedDelays: 3 });
    assert.equal(delayed.status, 'delays');
    assert.match(delayed.title, /^As expected, not bit for bit: Components as their own FMUs added 3 one-step delays, and differences of that order are expected\. The largest difference from Gains's run is 0\.500 \(GainB\.Output\.Y at t = 1 s\)\.$/);
    const same = compareSspRuns({ original: { document, samples: original([[0, 0], [1, 1]]) }, opened: { document: opened, samples: back([[0, 0], [1, 1]]) }, modelName: 'Gains', addedDelays: 1 });
    assert.ok(same.lines.includes(tr('sspComparison.delaysNone', { count: 1 })));
    // A state missing is still a difference none expected.
    const missing = compareSspRuns({ original: { document, samples: original([[0, 0], [1, 1]]) }, opened: { document: opened, samples: back([[0, 0], [1, Number.NaN]]) }, modelName: 'Gains', addedDelays: 3 });
    assert.equal(missing.status, 'missing');
    // Without delays, a port is not matched by its instance's name: the default export names a component's states as its nodes.
    assert.equal(compareSspRuns({ original: { document, samples: original([[0, 0]]) }, opened: { document: opened, samples: back([[0, 0]]) }, modelName: 'Gains' }).status, 'notCompared');
});

test('Components as their own FMUs: a node of a component read by the part Konjugate builds is held there without its conditions, which find nothing there', () => {
    // The controller inside the component finds an effort by a condition of its own; the part Konjugate builds reads its command.
    const { document } = replacementHost();
    const controllerId = document.edges.find((edge) => edge.name === 'Drive').source.nodeId;
    const controllerName = document.nodes.find((node) => node.id === controllerId).name;
    const withEffort = (node) => {
        node.states.push({ id: 7777, name: 'Effort', symbol: 'effort', initialValue: 0, unit: '', kind: 'found' });
        node.conditions = [nodeConditionFromFields(node, { id: 7778, parameters: [] }, { name: 'effort law', left: 'effort', right: '2', newId: () => 7779 })];
    };
    withEffort(document.nodes.find((node) => node.id === controllerId));
    withEffort(document.subsystemDefinitions[0].document.nodes.find((node) => node.name === controllerName));
    const plan = planSspExport(document, { name: 'Host', componentFmus: true });
    assert.deepEqual(plan.problems, []);
    // In the component's FMU the condition finds the effort; in the part Konjugate builds the controller only holds the values read, every
    // state an Update set from outside, so a condition there would move nothing (conditionMovesNothing): it is not written.
    const holder = plan.konjugateParts[0].document.nodes.find((node) => node.id === controllerId);
    assert.ok(holder.states.every((state) => state.kind === 'update'));
    assert.equal(holder.conditions, undefined);
    assert.equal(plan.componentParts[0].document.nodes.find((node) => node.name === controllerName).conditions.length, 1);
});
