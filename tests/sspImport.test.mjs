/* Copyright © 2026 Zenin Easa Panthakkalakath */

// An SSP system as a project (docs/proposals/ssp.md, stage 1; src/sspImport.mjs): what each part becomes, names kept (and the ones
// changed recorded with the original), parameter values with SSP's priority, and the report listing everything not brought in, by
// name and why: refused, not yet supported (stages 2 and 3), or not kept (drawing only). The tutorial FMUs are installed in a
// temporary library for the systems that use them, as the app installs an SSP's FMUs; other systems get FMU descriptions made here.

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parseSsd } from '../src/sspModel.mjs';
import { unzipSync, zipSync } from 'fflate';
import { readSspArchive, writeSspArchive } from '../src/sspPackage.mjs';
import { importSspSystem, sspFmuComponents, sspProjectDocument } from '../src/sspImport.mjs';
import { rootPorts } from '../src/components.mjs';
import { fixtures, filesUnder, libraryPreparer, omSimulatorPackage, root } from './sspFixtures.mjs';

const cases = join(fixtures, 'cases');
let library;
test.before(async () => { library = await mkdtemp(join(tmpdir(), 'konjugateSspImport-')); });
test.after(async () => { await rm(library, { recursive: true, force: true }); });

// A system's files with the tutorial FMUs put where its components name them.
async function caseWithTutorialFmus(name, fmus) {
    const files = await filesUnder(join(cases, name));
    for (const [path, fmu] of Object.entries(fmus)) files[path] = new Uint8Array(await readFile(join(root, 'examples', 'tutorialFmus', fmu)));
    return readSspArchive(writeSspArchive(files), { fileName: `${name}.ssp` });
}

// An FMU's description as describeInstalledFmuPorts gives it, for a system whose FMUs are not in the repository.
function describedFmu(name, inputs, outputs, extra = {}) {
    const port = (entry, causality) => {
        const [variable, unit] = entry.split(':');
        return { key: variable.replace(/[^A-Za-z0-9]+(.)?/g, (_match, next) => (next ? next.toUpperCase() : '')).replace(/^./, (first) => first.toLowerCase()), name: variable, causality, type: 'Float64', start: 0, ...(unit ? { unit } : {}) };
    };
    return {
        guid: `{${name}}`, version: '1.0.0',
        ports: { name, fmiVersion: '3.0', inputs: inputs.map((entry) => port(entry, 'input')), outputs: outputs.map((entry) => port(entry, 'output')), notExposed: extra.notExposed ?? [], about: { archiveSha256: '0'.repeat(64), archiveBytes: 1000, ...(extra.about ?? {}) } }
    };
}

const reasons = (report, what = null) => report.notBroughtIn.filter((item) => !what || item.what === what).map((item) => `${item.kind} ${item.name}: ${item.reason}`);
const nodeNamed = (document, name) => document.nodes.find((node) => node.name === name);
const binding = (node, key) => node.implementation.bindings.find((item) => item.key === key);

test('SSP 1.0 with the tutorial FMUs: FMU nodes, root ports, an exposed parameter, values, the run and the layout', async () => {
    const pkg = await caseWithTutorialFmus('v1Basic', { 'resources/Dahlquist.fmu': 'Dahlquist.fmu', 'resources/Feedthrough.fmu': 'Feedthrough.fmu' });
    const { document, report, name } = await importSspSystem(pkg, { prepareFmu: libraryPreparer(library) });
    assert.equal(name, 'Basic system');
    const source = nodeNamed(document, 'Source');
    const gain = nodeNamed(document, 'Gain');
    assert.equal(source.implementation.kind, 'fmi');
    assert.equal(source.implementation.fmuSha256, 'ef4eaef5bc6380c7febded6fcf6250ca79287dacf688330505a2d9b3032e1bce', 'kept in the project by its archive\'s SHA-256');
    assert.ok(!source.implementation.fmuLink, 'an FMU under 16 MB is kept, not linked');
    // Source.x → Gain's input: the input bound to the output's state, as Connect to… binds it.
    const x = source.implementation.outputs.find((output) => output.key === 'x').stateId;
    assert.deepEqual(binding(gain, 'float64ContinuousInput'), { key: 'float64ContinuousInput', kind: 'state', nodeId: source.id, stateId: x });
    // The system's parameter `rate` is an exposed shared parameter with its value from the system's parameter set, and Source.k,
    // connected to it, is bound to it; Source's own inline k is not applied over the connection.
    const rate = document.sharedParameters.find((shared) => shared.name === 'rate');
    assert.deepEqual({ value: rate.value, unit: rate.unit, exposed: rate.exposed, mode: rate.mode }, { value: 0.5, unit: '1/s', exposed: true, mode: 'constant' });
    assert.deepEqual(binding(source, 'k'), { key: 'k', kind: 'parameter', sharedParameterId: rate.id });
    assert.deepEqual(binding(gain, 'int32Input'), { key: 'int32Input', kind: 'value', value: 3 });
    assert.deepEqual(binding(gain, 'booleanInput'), { key: 'booleanInput', kind: 'value', value: 1 });
    // Root ports: u in, y out, named as the connectors.
    assert.deepEqual(rootPorts(document).map((port) => [port.name, port.direction, port.unit]), [['u', 'in', 'm'], ['y', 'out', 'mm']]);
    // The run: the default experiment's stop time, and a step Dahlquist's fixed internal step allows.
    const run = document.runConfigurations[0];
    assert.equal(run.targetTime, 5);
    assert.equal(document.activeRunConfigurationId, run.id);
    assert.ok(run.globalTimeStep > 0 && run.outputInterval >= run.globalTimeStep);
    // Geometry: rectangle centres (-30, 0) and (30, 0) mm, 5 mm to a canvas unit, y up as in SSP; ports beside them.
    assert.deepEqual(source.position, [-6, 0, 0]);
    assert.deepEqual(gain.position, [6, 0, 0]);
    assert.ok(nodeNamed(document, 'u').position[0] < source.position[0] && nodeNamed(document, 'y').position[0] > gain.position[0]);
    assert.deepEqual(document.requires, ['fmuStartValues', 'fmuAttachments']);
    // The report: every part not brought in, by name and why.
    assert.deepEqual(reasons(report).sort(), [
        'notKept 1: waypoints', 'notKept Decay, then a gain\nin millimetres: note', 'notKept Gain: rotation', 'notKept u: connectorGeometry', 'notKept y: connectorGeometry',
        'notYet Gain.Float64_continuous_output → y: unitConversion', 'notYet Mode: enumerations',
        'refused Gain.String_input: connectorType', 'refused Gain.String_input: value.type', 'refused Source.k: valueBesideConnection'
    ].sort());
    assert.equal(report.notBroughtIn.find((item) => item.reason === 'unitConversion').stage, 2);
    assert.equal(report.sspVersion, '1.0');
    assert.equal(report.file, 'v1Basic.ssp');
    assert.equal(document.sspImport, report, 'the report is kept in the document');
    assert.ok(!report.renamed, 'no name had to change');
});

test('Each kind of component: FMUs come in, the rest is refused or not yet supported, by name', async () => {
    const ssd = parseSsd(await readFile(join(cases, 'v2Components', 'SystemStructure.ssd'), 'utf8'));
    assert.deepEqual(sspFmuComponents(ssd), [{ element: 'Fmu', source: 'resources/Fmu.fmu', path: 'resources/Fmu.fmu' }, { element: 'FmuCs', source: 'resources/Fmu.fmu', path: 'resources/Fmu.fmu' }]);
    const fmu = describedFmu('Plant', ['u'], ['y']);
    const { document, report } = sspProjectDocument({ ssd, fmus: new Map([['Fmu', fmu], ['FmuCs', fmu]]) });
    assert.deepEqual(document.nodes.map((node) => node.name), ['Fmu', 'FmuCs']);
    assert.deepEqual(reasons(report, 'component'), [
        'refused FmuMe: implementation', 'refused FmuSe: implementation', 'notYet Abstract: abstract', 'refused EmptySource: emptySource',
        'notYet Definition: nestedSsp', 'notYet Package: nestedSsp', 'notYet PackageVariant: nestedSsp', 'refused Modelica: modelica', 'refused ModelicaFile: modelica',
        'refused Absolute: sourceAbsolute', 'refused Climbing: sourceClimbs', 'refused Remote: sourceAbsolute', 'refused Other: componentType', 'notYet Bus: signalDictionary'
    ]);
    assert.ok(reasons(report).includes('notYet Signals: signalDictionary'));
    // An FMU the main process could not use is refused with its reason.
    const refused = sspProjectDocument({ ssd, fmus: new Map([['Fmu', { refused: { reason: 'cannotRun', detail: 'no binary for this computer' } }]]) }).report;
    assert.deepEqual(refused.notBroughtIn.find((item) => item.name === 'Fmu'), { kind: 'refused', what: 'component', name: 'Fmu', reason: 'cannotRun', detail: 'no binary for this computer' });
    assert.equal(refused.notBroughtIn.find((item) => item.name === 'FmuCs').reason, 'missingFile');
});

test('Connections: plain ones bound; transformations and unit conversions not yet; two into one input refused', async () => {
    const ssd = parseSsd(await readFile(join(cases, 'v2Transformations', 'SystemStructure.ssd'), 'utf8'));
    const fmus = new Map([
        ['A', describedFmu('A', [], ['x:m', 't:degC', 'on', 'n', 'mode'])],
        ['B', describedFmu('B', ['mm:mm', 'kelvin:K', 'raw:K', 'scaled', 'off', 'm', 'state', 'twice'], [])]
    ]);
    const { document, report } = sspProjectDocument({ ssd, fmus });
    assert.deepEqual(reasons(report, 'connection'), [
        'notYet A.x → B.mm: unitConversion', 'notYet A.t → B.kelvin: unitConversion', 'notYet A.x → B.scaled: transformation', 'notYet A.on → B.off: transformation',
        'notYet A.n → B.m: transformation', 'notYet A.mode → B.state: transformation', 'refused A.x → B.twice: twoIntoOne', 'refused A.t → B.twice: twoIntoOne'
    ]);
    // suppressUnitConversion: the value is passed as it is.
    const a = nodeNamed(document, 'A');
    const t = a.implementation.outputs.find((output) => output.key === 't').stateId;
    assert.deepEqual(binding(nodeNamed(document, 'B'), 'raw'), { key: 'raw', kind: 'state', nodeId: a.id, stateId: t });
    assert.equal(binding(nodeNamed(document, 'B'), 'twice'), undefined);
});

test('Parameter values: SSP\'s priority, mappings, units converted, and what cannot be applied listed', async () => {
    const ssd = parseSsd(await readFile(join(cases, 'v2Bindings', 'SystemStructure.ssd'), 'utf8'));
    const texts = new Map();
    for (const file of ['Second.ssv', 'System.ssv', 'Prefixed.ssv', 'Mapping.ssm']) texts.set(`resources/${file}`, await readFile(join(cases, 'v2Bindings', 'resources', file), 'utf8'));
    const fmus = new Map([['P', describedFmu('P', ['k', 'gain', 'own'], [])], ['Q', describedFmu('Q', ['k', 'length:m', 'on', 'count'], [])]]);
    const { document, report } = sspProjectDocument({ ssd, fmus, readText: (source) => { if (!texts.has(source)) throw new Error(`no ${source}`); return texts.get(source); } });
    const p = nodeNamed(document, 'P');
    const q = nodeNamed(document, 'Q');
    assert.equal(binding(p, 'k').value, 3, 'the system\'s binding wins over the component\'s two');
    assert.equal(binding(p, 'gain').value, 11, 'through the mapping\'s 2·5 + 1');
    assert.equal(binding(q, 'k').value, 6);
    assert.ok(Math.abs(binding(q, 'length').value - 0.25) < 1e-15, '250 mm given to a connector in m');
    assert.equal(binding(q, 'on').value, 1);
    assert.equal(binding(q, 'count').value, 7);
    const speed = document.sharedParameters.find((shared) => shared.name === 'speed');
    assert.equal(speed.value, 36);
    assert.deepEqual(binding(p, 'own'), { key: 'own', kind: 'parameter', sharedParameterId: speed.id });
    assert.deepEqual(reasons(report).filter((line) => !line.includes('enumerations')).sort(), [
        'notYet Q.mode: value.enumeration', 'refused Nobody.k: valueMatchesNothing', 'refused P.own: valueBesideConnection',
        'refused Q.label: value.type', 'refused Q.vector: value.array', 'refused resources/InsideFmu.ssv: parameterFile',
        // The connectors themselves: a String and an array are not passed, and Q's FMU (made here) has no `mode`.
        'refused Q.label: connectorType', 'refused Q.vector: connectorArray', 'refused Q.mode: noSuchVariable'
    ].sort());
});

test('Names: SSP\'s names kept; a name Konjugate must change is changed as the canvas would, and recorded with the original', () => {
    const long = 'A very long output name that goes on and on well past the eighty characters a port name may have';
    const ssd = parseSsd(`<?xml version="1.0"?>
<ssd:SystemStructureDescription xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" version="2.0" name="Plant room">
  <ssd:System name="Room">
    <ssd:Connectors>
      <ssd:Connector name="Pump" kind="output"><ssc:Float64/></ssd:Connector>
      <ssd:Connector name="${long}" kind="output"><ssc:Float64/></ssd:Connector>
      <ssd:Connector name="Heat gain" kind="parameter"><ssc:Float64 unit="W"/></ssd:Connector>
    </ssd:Connectors>
    <ssd:Elements><ssd:Component name="Pump" source="resources/Pump.fmu"/></ssd:Elements>
    <ssd:Connections><ssd:Connection startElement="Pump" startConnector="flow" endConnector="Pump"/></ssd:Connections>
  </ssd:System>
</ssd:SystemStructureDescription>`);
    const { document, report } = sspProjectDocument({ ssd, fmus: new Map([['Pump', describedFmu('Pump', [], ['flow'])]]) });
    assert.deepEqual(document.nodes.map((node) => node.name), ['Pump', 'Pump 2', long]);
    const portNode = nodeNamed(document, 'Pump 2');
    assert.deepEqual(report.renamed, [
        { kind: 'node', id: portNode.id, original: 'Pump', name: 'Pump 2' },
        { kind: 'port', id: nodeNamed(document, long).id, original: long, name: [...long].slice(0, 80).join('').trim() }
    ]);
    assert.deepEqual(document.component.ports.map((port) => port.name), ['Pump 2', [...long].slice(0, 80).join('').trim()]);
    assert.equal(document.sharedParameters[0].name, 'Heat gain');
    assert.equal(document.sharedParameters[0].symbol, 'heatGain');
    // Pump.flow → the system's Pump output: a setting relationship onto the port's state, which is an Update.
    assert.equal(document.edges.length, 1);
    assert.equal(document.edges[0].target.nodeId, portNode.id);
    assert.equal(portNode.states[0].kind, 'update');
    assert.equal(document.component.name, 'Plant room');
});

test('FMPy\'s controlled drivetrain: two FMUs in a loop between an In and an Out port', async () => {
    const ssd = parseSsd(await readFile(join(fixtures, 'fmpy', 'ControlledDrivetrain.ssd'), 'utf8'));
    const fmus = new Map([['controller', describedFmu('PID', ['u_s', 'u_m'], ['y'])], ['drivetrain', describedFmu('Drivetrain', ['tau'], ['w'])]]);
    const { document, report } = sspProjectDocument({ ssd, fmus, fileName: 'ControlledDrivetrain.ssp' });
    const controller = nodeNamed(document, 'controller');
    const drivetrain = nodeNamed(document, 'drivetrain');
    const reference = nodeNamed(document, 'w_ref');
    const stateOf = (node, key) => node.implementation.outputs.find((output) => output.key === key).stateId;
    assert.deepEqual(binding(controller, 'uS'), { key: 'uS', kind: 'state', nodeId: reference.id, stateId: reference.states[0].id });
    assert.deepEqual(binding(controller, 'uM'), { key: 'uM', kind: 'state', nodeId: drivetrain.id, stateId: stateOf(drivetrain, 'w') });
    assert.deepEqual(binding(drivetrain, 'tau'), { key: 'tau', kind: 'state', nodeId: controller.id, stateId: stateOf(controller, 'y') });
    assert.deepEqual(document.edges.map((edge) => edge.name), ['w.w = drivetrain.w']);
    assert.deepEqual(rootPorts(document).map((port) => [port.name, port.direction]), [['w_ref', 'in'], ['w', 'out']]);
    assert.equal(document.runConfigurations[0].targetTime, 4);
    assert.deepEqual(report.notBroughtIn, [], 'everything in it comes in');
    assert.equal(report.sspVersion, '1.0');
});

test('OMSimulator\'s systems: two FMUs and a parameter set come in; a nested system is not yet supported, by name', async () => {
    const two = await importSspSystem(readSspArchive((await omSimulatorPackage('TwoFmus')).bytes, { fileName: 'omsTwoFmus.ssp' }), { prepareFmu: libraryPreparer(library) });
    const pass = nodeNamed(two.document, 'Pass');
    const source = nodeNamed(two.document, 'Source');
    assert.equal(binding(source, 'k').value, 0.5);
    assert.equal(binding(pass, 'float64FixedParameter').value, 3);
    assert.equal(binding(pass, 'float64ContinuousInput').nodeId, source.id);
    assert.deepEqual(rootPorts(two.document).map((port) => port.name), ['y']);
    assert.equal(two.document.runConfigurations[0].targetTime, 3);
    assert.equal(two.document.runConfigurations[0].globalTimeStep, 0.1, 'Dahlquist\'s fixed internal step');
    assert.deepEqual(reasons(two.report).sort(), ['notYet Option: enumerations', 'refused Pass.Binary_input: connectorType', 'refused Pass.Binary_output: connectorType', 'refused Pass.String_input: connectorType', 'refused Pass.String_output: connectorType']);
    assert.equal(two.report.generationTool, 'OMSimulator v3.0.0.post198-gf14b85b-mac');

    const nested = await importSspSystem(readSspArchive((await omSimulatorPackage('Nested')).bytes, { fileName: 'omsNested.ssp' }), { prepareFmu: libraryPreparer(library) });
    assert.deepEqual(reasons(nested.report), ['notYet Sub: nestedSystem', 'refused Source.x → Sub.u: endNotBroughtIn', 'refused Sub.y → y: endNotBroughtIn', 'notYet Option: enumerations']);
    assert.equal(binding(nodeNamed(nested.document, 'Source'), 'k').value, 2);
});

test('A variant is opened by its own SSD', async () => {
    const pkg = readSspArchive(writeSspArchive(await filesUnder(join(cases, 'variants'))), { fileName: 'variants.ssp' });
    assert.deepEqual(pkg.ssds, ['SystemStructure.ssd', 'Fast.ssd']);
    const fast = await importSspSystem(pkg, { ssdName: 'Fast.ssd', prepareFmu: () => assert.fail('no FMU') });
    assert.equal(fast.name, 'Fast variant');
    assert.equal(fast.report.ssd, 'Fast.ssd');
    assert.equal(fast.document.runConfigurations[0].targetTime, 1);
});

test('A sourceBase="component" parameter set is read from inside the component\'s FMU, not beside the SSD; a missing one is listed in words', async () => {
    const set = (value) => `<?xml version="1.0"?><ssv:ParameterSet xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" version="2.0" name="p"><ssv:Parameters><ssv:Parameter name="Int32_input"><ssv:Integer value="${value}"/></ssv:Parameter></ssv:Parameters></ssv:ParameterSet>`;
    const fmu = unzipSync(new Uint8Array(await readFile(join(root, 'examples', 'tutorialFmus', 'Feedthrough.fmu'))));
    fmu['resources/p.ssv'] = new TextEncoder().encode(set(7));
    const component = (name, source) => `<ssd:Component name="${name}" source="resources/Feedthrough.fmu"><ssd:Connectors><ssd:Connector name="Int32_input" kind="input"><ssc:Integer/></ssd:Connector></ssd:Connectors><ssd:ParameterBindings><ssd:ParameterBinding source="${source}" sourceBase="component"/></ssd:ParameterBindings></ssd:Component>`;
    const ssd = `<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" version="2.0" name="Component base"><ssd:System name="S"><ssd:Elements>${component('Inside', 'resources/p.ssv')}${component('Missing', 'resources/missing.ssv')}</ssd:Elements></ssd:System></ssd:SystemStructureDescription>`;
    const pkg = readSspArchive(writeSspArchive({ 'SystemStructure.ssd': ssd, 'resources/p.ssv': set(99), 'resources/Feedthrough.fmu': zipSync(fmu) }), { fileName: 'componentBase.ssp' });
    const { document, report } = await importSspSystem(pkg, { prepareFmu: libraryPreparer(library) });
    assert.deepEqual(binding(nodeNamed(document, 'Inside'), 'int32Input'), { key: 'int32Input', kind: 'value', value: 7 }, 'the set inside the FMU, not the one beside the SSD');
    const missing = report.notBroughtIn.find((item) => item.what === 'parameterFile');
    assert.equal(missing.name, 'resources/missing.ssv');
    assert.match(missing.detail, /resources\/Feedthrough\.fmu\/resources\/missing\.ssv/);
    assert.doesNotMatch(missing.detail, /^ssp\./, 'the detail is the message in words, not its key');
});
