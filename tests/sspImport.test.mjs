/* Copyright © 2026 Zenin Easa Panthakkalakath */

// An SSP system as a project (docs/proposals/ssp.md, stage 1; src/sspImport.mjs): what each part becomes, names kept (and the ones
// changed recorded with the original), parameter values with SSP's priority, and the report listing everything not brought in, by
// name and why: refused, not yet supported (stages 2 and 3), or not kept (drawing only). The tutorial FMUs are installed in a
// temporary library for the systems that use them, as the app installs an SSP's FMUs; other systems get FMU descriptions made here.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parseSsd } from '../src/sspModel.mjs';
import { unzipSync, zipSync } from 'fflate';
import { readSspArchive, writeSspArchive } from '../src/sspPackage.mjs';
import { footprint, importSspSystem, layoutScale, sspFmuComponents, sspProjectDocument } from '../src/sspImport.mjs';
import { readLatex } from '../src/latexReader.mjs';
import { rootPorts } from '../src/components.mjs';
import { normalizeSspImport } from '../src/sspImportRecord.mjs';
import { replaceInstanceWithFmu } from '../src/fmuReplacement.mjs';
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
        ports: {
            name, fmiVersion: '3.0', inputs: inputs.map((entry) => port(entry, 'input')), outputs: outputs.map((entry) => port(entry, 'output')), notExposed: extra.notExposed ?? [], about: { archiveSha256: '0'.repeat(64), archiveBytes: 1000, ...(extra.about ?? {}) },
            ...(extra.interfaces ? { interfaces: extra.interfaces } : {}), ...(extra.modelExchange ? { modelExchange: extra.modelExchange } : {})
        }
    };
}

const reasons = (report, what = null) => report.notBroughtIn.filter((item) => !what || item.what === what).map((item) => `${item.kind} ${item.name}: ${item.reason}`);
const nodeNamed = (document, name) => document.nodes.find((node) => node.name === name);
const binding = (node, key) => node.implementation.bindings.find((item) => item.key === key);
// A definition's origin without what the import kept for export (src/sspImport.mjs `kept`, tested on its own below).
const withoutKept = (origin) => { const { kept: _kept, ...rest } = origin ?? {}; return rest; };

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
    // An In port's label is drawn to its right: it stands well off, so it does not cover the box it feeds.
    assert.ok(source.position[0] - nodeNamed(document, 'u').position[0] >= 12, `In port u at ${nodeNamed(document, 'u').position}`);
    assert.deepEqual(document.requires, ['fmuStartValues', 'fmuAttachments']);
    // The report: every part not brought in, by name and why; unit conversion Gain.Float64_continuous_output → y applied on the setting edge.
    assert.deepEqual(reasons(report).sort(), [
        'notKept 1: waypoints', 'notKept Decay, then a gain\nin millimetres: note', 'notKept Gain: rotation', 'notKept u: connectorGeometry', 'notKept y: connectorGeometry',
        'refused Gain.String_input: connectorType', 'refused Gain.String_input: value.type', 'refused Source.k: valueBesideConnection'
    ].sort());
    assert.deepEqual(report.unitConversions, [{ name: 'Gain.Float64_continuous_output → y', from: 'm', to: 'mm', factor: 1000, offset: 0 }]);
    const yEdge = document.edges.find((edge) => edge.target.nodeId === nodeNamed(document, 'y').id);
    assert.deepEqual(yEdge.equationModel.mathJson, ['Multiply', 1000, 'sourceFloat64ContinuousOutput']);
    assert.equal(report.sspVersion, '1.0');
    assert.equal(report.file, 'v1Basic.ssp');
    assert.equal(document.sspImport, report, 'the report is kept in the document');
    assert.ok(!report.renamed, 'no name had to change');
});

test('Each kind of component: FMUs come in, the rest is refused or not yet supported, by name', async () => {
    const ssd = parseSsd(await readFile(join(cases, 'v2Components', 'SystemStructure.ssd'), 'utf8'));
    // A component asking for Model Exchange is an FMU the main process makes ready, as the others (docs/proposals/modelExchange.md, stage 3).
    assert.deepEqual(sspFmuComponents(ssd), [{ element: 'Fmu', source: 'resources/Fmu.fmu', path: 'resources/Fmu.fmu' }, { element: 'FmuCs', source: 'resources/Fmu.fmu', path: 'resources/Fmu.fmu' }, { element: 'FmuMe', source: 'resources/Fmu.fmu', path: 'resources/Fmu.fmu' }]);
    const fmu = describedFmu('Plant', ['u'], ['y']);
    const { document, report } = sspProjectDocument({ ssd, fmus: new Map([['Fmu', fmu], ['FmuCs', fmu], ['FmuMe', fmu]]) });
    assert.deepEqual(document.nodes.map((node) => node.name).sort(), ['Fmu', 'FmuCs', 'Signals', 'u'].sort());
    assert.deepEqual(reasons(report, 'component'), [
        'placeholder FmuMe: noModelExchange', 'placeholder FmuSe: implementation', 'placeholder Abstract: abstract', 'placeholder EmptySource: abstract',
        'refused Definition: missingFile', 'refused Package: missingFile', 'refused PackageVariant: missingFile', 'placeholder Modelica: modelica', 'placeholder ModelicaFile: modelica',
        'refused Absolute: sourceAbsolute', 'refused Climbing: sourceClimbs', 'refused Remote: sourceAbsolute', 'refused Other: componentType'
    ]);
    assert.ok(!report.notBroughtIn.some((item) => item.kind === 'notYet'), 'no stage-3 items remain in notYet');
    // easySSP writes `source=""` for a component without an implementation: abstract, as one without a source is.
    assert.deepEqual(document.subsystems.map((sub) => sub.name).sort(), ['Abstract', 'EmptySource', 'FmuMe', 'FmuSe', 'Modelica', 'ModelicaFile'].sort());
    const originOf = (subName) => document.subsystemDefinitions.find((def) => def.id === document.subsystems.find((sub) => sub.name === subName).definitionId).sspOrigin;
    assert.deepEqual(originOf('Abstract'), { kind: 'placeholder', reason: 'abstract', connectors: [{ name: 'u', kind: 'input', type: 'Float64' }] });
    assert.deepEqual(originOf('Modelica'), { kind: 'placeholder', reason: 'modelica', type: 'text/x-modelica', source: 'Modelica.Blocks.Continuous.PID' });
    assert.deepEqual(originOf('ModelicaFile'), { kind: 'placeholder', reason: 'modelica', type: 'text/x-modelica', source: 'resources/Pid.mo?path=Pid' });
    // Its FMU (Plant) offers Co-Simulation only: a placeholder saying so.
    assert.deepEqual(originOf('FmuMe'), { kind: 'placeholder', reason: 'noModelExchange', source: 'resources/Fmu.fmu', implementation: 'ModelExchange' });
    assert.deepEqual(originOf('FmuSe'), { kind: 'placeholder', reason: 'implementation', source: 'resources/Fmu.fmu', implementation: 'ScheduledExecution' });
    assert.equal(nodeNamed(document, 'Signals').states[0].sspSignalDictionary, 'Signals');
    assert.equal(nodeNamed(document, 'Signals').states[0].sspSignalDictionaryEntry, 'speed');
    // An FMU the main process could not use is refused with its reason.
    const refused = sspProjectDocument({ ssd, fmus: new Map([['Fmu', { refused: { reason: 'cannotRun', detail: 'no binary for this computer' } }]]) }).report;
    assert.deepEqual(refused.notBroughtIn.find((item) => item.name === 'Fmu'), { kind: 'refused', what: 'component', name: 'Fmu', reason: 'cannotRun', detail: 'no binary for this computer' });
    assert.equal(refused.notBroughtIn.find((item) => item.name === 'FmuCs').reason, 'missingFile');
});

test('An empty source: abstract in SSP 2.0 (as easySSP writes a component without an implementation), refused in SSP 1.0, which has no abstract components', () => {
    const ssdOf = (version) => parseSsd(`<?xml version="1.0" encoding="UTF-8"?>
<ssd:SystemStructureDescription version="${version}" name="S" xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon">
  <ssd:System name="S"><ssd:Elements>
    <ssd:Component type="" source="" implementation="any" name="mycomponent" description="">
      <ssd:Connectors><ssd:Connector name="myinput" kind="input"><ssc:Real/></ssd:Connector><ssd:Connector name="myoutput" kind="output"><ssc:Real/></ssd:Connector></ssd:Connectors>
    </ssd:Component>
  </ssd:Elements></ssd:System>
</ssd:SystemStructureDescription>`);
    const two = sspProjectDocument({ ssd: ssdOf('2.0'), fmus: new Map() });
    assert.deepEqual(reasons(two.report, 'component'), ['placeholder mycomponent: abstract']);
    assert.deepEqual(two.document.subsystems.map((sub) => sub.name), ['mycomponent']);
    assert.deepEqual(reasons(sspProjectDocument({ ssd: ssdOf('1.0'), fmus: new Map() }).report, 'component'), ['refused mycomponent: emptySource']);
});

test('Connections: unit conversions and every transformation kind become binding transforms; two into one input refused', async () => {
    const ssd = parseSsd(await readFile(join(cases, 'v2Transformations', 'SystemStructure.ssd'), 'utf8'));
    const fmus = new Map([
        ['A', describedFmu('A', [], ['x:m', 't:degC', 'on', 'n', 'mode'])],
        ['B', describedFmu('B', ['mm:mm', 'kelvin:K', 'raw:K', 'scaled', 'off', 'm', 'state', 'twice'], [])]
    ]);
    const { document, report } = sspProjectDocument({ ssd, fmus });
    assert.deepEqual(reasons(report, 'connection'), [
        'refused A.x → B.twice: twoIntoOne', 'refused A.t → B.twice: twoIntoOne'
    ]);
    const a = nodeNamed(document, 'A');
    const b = nodeNamed(document, 'B');
    const t = a.implementation.outputs.find((output) => output.key === 't').stateId;
    assert.deepEqual(binding(b, 'mm').transform, { factor: 1000, offset: 0, from: 'units' });
    assert.deepEqual(binding(b, 'kelvin').transform, { factor: 1, offset: 273.15, from: 'units' });
    // suppressUnitConversion: the value is passed as it is.
    assert.deepEqual(binding(b, 'raw'), { key: 'raw', kind: 'state', nodeId: a.id, stateId: t });
    assert.deepEqual(binding(b, 'scaled').transform, { factor: 2, offset: -1, from: 'linear' });
    assert.deepEqual(binding(b, 'off').transform, { map: [[1, 0], [0, 1]], from: 'map' });
    assert.deepEqual(binding(b, 'm').transform, { map: [[1, 10], [2, 20]], from: 'map' });
    assert.deepEqual(binding(b, 'state').transform, { map: [[0, 1]], from: 'map' });
    assert.equal(binding(b, 'twice'), undefined);
    assert.ok(document.requires.includes('bindingTransforms'));
    assert.deepEqual(report.unitConversions, [
        { name: 'A.x → B.mm', from: 'm', to: 'mm', factor: 1000, offset: 0 },
        { name: 'A.t → B.kelvin', from: 'degC', to: 'K', factor: 1, offset: 273.15 }
    ]);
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
    assert.deepEqual(reasons(report).sort(), [
        'refused Nobody.k: valueMatchesNothing', 'refused P.own: valueBesideConnection',
        'refused Q.label: connectorType', 'refused Q.label: value.type',
        'refused Q.mode: noSuchVariable', 'refused Q.mode: value.enumerationUnknown',
        'refused Q.vector: connectorArray', 'refused Q.vector: value.array',
        'refused resources/InsideFmu.ssv: parameterFile'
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

test('Layout: boxes drawn small and close together in the file stand apart with their ports, and the scale used is kept', () => {
    // As tools draw them: 30 mm boxes 50 mm apart. At 5 mm a canvas unit, Driver's sixteen port names would cover Stage beside it.
    const many = Array.from({ length: 16 }, (_item, index) => `p${index}`);
    const ssd = parseSsd(`<?xml version="1.0"?>
<ssd:SystemStructureDescription xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" version="2.0" name="Crowded">
  <ssd:System name="Crowded">
    <ssd:Connectors><ssd:Connector name="u" kind="input"><ssc:Float64/></ssd:Connector><ssd:Connector name="y" kind="output"><ssc:Float64/></ssd:Connector></ssd:Connectors>
    <ssd:Elements>
      <ssd:Component name="Driver" source="resources/Driver.fmu"><ssd:ElementGeometry x1="-65" y1="-10" x2="-35" y2="10"/></ssd:Component>
      <ssd:Component name="Stage" source="resources/Stage.fmu"><ssd:ElementGeometry x1="-15" y1="-10" x2="15" y2="10"/></ssd:Component>
      <ssd:Component name="Last" source="resources/Last.fmu"><ssd:ElementGeometry x1="35" y1="-10" x2="65" y2="10"/></ssd:Component>
      <ssd:Component name="Loose" source="resources/Last.fmu"/>
    </ssd:Elements>
    <ssd:Connections>
      <ssd:Connection startConnector="u" endElement="Driver" endConnector="in0"/>
      <ssd:Connection startElement="Driver" startConnector="p0" endElement="Stage" endConnector="in"/>
      <ssd:Connection startElement="Last" startConnector="out" endConnector="y"/>
    </ssd:Connections>
  </ssd:System>
</ssd:SystemStructureDescription>`);
    const fmus = new Map([
        ['Driver', describedFmu('Driver', many.map((name) => name.replace('p', 'in')), many)],
        ['Stage', describedFmu('Stage', ['in'], ['out'])], ['Last', describedFmu('Last', ['in'], ['out'])], ['Loose', describedFmu('Last', ['in'], ['out'])]
    ]);
    const { document } = sspProjectDocument({ ssd, fmus });
    const box = (name) => {
        const node = nodeNamed(document, name);
        const [width, height] = footprint({ inputs: node.name === 'Driver' ? 16 : 1, outputs: node.name === 'Driver' ? 16 : 1 });
        return { name, left: node.position[0] - width / 2, right: node.position[0] + width / 2, bottom: node.position[1] - height / 2, top: node.position[1] + height / 2 };
    };
    const boxes = ['Driver', 'Stage', 'Last', 'Loose'].map(box);
    for (const [index, a] of boxes.entries()) {
        for (const b of boxes.slice(index + 1)) {
            const apart = a.right <= b.left || b.right <= a.left || a.top <= b.bottom || b.top <= a.bottom;
            assert.ok(apart, `${a.name} and ${b.name} overlap: ${JSON.stringify([a, b])}`);
        }
    }
    // The file's order is kept: left to right as it drew them, the one it did not place below them.
    assert.ok(boxes[0].right <= boxes[1].left && boxes[1].right <= boxes[2].left);
    assert.ok(boxes[3].top <= Math.min(boxes[0].bottom, boxes[1].bottom, boxes[2].bottom));
    // The In port stands left of every box with room for its label, the Out port right of every box.
    assert.ok(nodeNamed(document, 'u').position[0] <= Math.min(...boxes.map((item) => item.left)) - 4.5);
    assert.ok(nodeNamed(document, 'y').position[0] >= Math.max(...boxes.map((item) => item.right)));
    // The scale used is kept, so export writes a moved box's geometry on the file's own scale.
    const scale = document.sspImport.kept.millimetresPerCanvasUnit;
    assert.ok(scale > 0 && scale < 5, `scale ${scale}`);
    assert.ok(Math.abs((nodeNamed(document, 'Last').position[0] - nodeNamed(document, 'Driver').position[0]) * scale - 100) < 1e-2, 'Driver and Last stay 100 mm apart on the file\'s scale.');
    // Boxes the file already keeps apart are left at 5 mm a canvas unit, and nothing new is recorded.
    assert.equal(layoutScale([{ centre: [-100, 0], size: [6, 3] }, { centre: [100, 0], size: [6, 3] }]), 0.2);
    assert.equal(layoutScale([{ centre: [0, 0], size: [6, 3] }, { centre: [0, 0], size: [6, 3] }]), 0.2, 'Boxes on the same spot cannot be parted by a scale.');
    assert.equal(layoutScale([{ centre: [0, 0], size: [6, 3] }, { centre: [0.01, 0], size: [6, 3] }]), 2, 'Nearly on top of each other: the scale stops at its largest.');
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

test('OMSimulator\'s systems: two FMUs and a parameter set come in; a nested system becomes a component with m→mm converted', async () => {
    const two = await importSspSystem(readSspArchive((await omSimulatorPackage('TwoFmus')).bytes, { fileName: 'omsTwoFmus.ssp' }), { prepareFmu: libraryPreparer(library) });
    const pass = nodeNamed(two.document, 'Pass');
    const source = nodeNamed(two.document, 'Source');
    assert.equal(binding(source, 'k').value, 0.5);
    assert.equal(binding(pass, 'float64FixedParameter').value, 3);
    assert.equal(binding(pass, 'float64ContinuousInput').nodeId, source.id);
    assert.deepEqual(rootPorts(two.document).map((port) => port.name), ['y']);
    assert.equal(two.document.runConfigurations[0].targetTime, 3);
    assert.equal(two.document.runConfigurations[0].globalTimeStep, 0.1, 'Dahlquist\'s fixed internal step');
    assert.deepEqual(reasons(two.report).sort(), ['refused Pass.Binary_input: connectorType', 'refused Pass.Binary_output: connectorType', 'refused Pass.String_input: connectorType', 'refused Pass.String_output: connectorType']);
    assert.equal(two.report.generationTool, 'OMSimulator v3.0.0.post198-gf14b85b-mac');
    // OMSimulator's own annotation is not written back on export: counted, and named by its tool for the export notice.
    assert.equal(two.report.foreignAnnotations, 1);
    assert.deepEqual(two.report.foreignAnnotationTypes, ['org.openmodelica']);
    assert.ok(!two.document.requires.includes('bindingTransforms'), 'no transform when units match');

    const nested = await importSspSystem(readSspArchive((await omSimulatorPackage('Nested')).bytes, { fileName: 'omsNested.ssp' }), { prepareFmu: libraryPreparer(library) });
    assert.deepEqual(reasons(nested.report), [
        'refused Sub.Pass.String_input: connectorType', 'refused Sub.Pass.String_output: connectorType',
        'refused Sub.Pass.Binary_input: connectorType', 'refused Sub.Pass.Binary_output: connectorType'
    ]);
    assert.equal(binding(nodeNamed(nested.document, 'Source'), 'k').value, 2);
    assert.equal(nested.document.subsystems.length, 1);
    assert.equal(nested.document.subsystems[0].name, 'Sub');
    assert.deepEqual(withoutKept(nested.document.subsystemDefinitions[0].sspOrigin), { kind: 'system' });
    assert.deepEqual(nested.report.unitConversions, [{ name: 'Source.x → Sub.u', from: 'm', to: 'mm', factor: 1000, offset: 0 }]);
    const convertEdge = nested.document.edges.find((edge) => edge.name === 'u.u = Source.x');
    assert.deepEqual(convertEdge.equationModel.mathJson, ['Multiply', 1000, 'sourceX']);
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

test('Unit conversion + LinearTransformation compose per SSP 2.0.1 §5.3.2 (units first, then linear); suppress skips units', () => {
    const ssd = parseSsd(`<?xml version="1.0"?>
<ssd:SystemStructureDescription xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" version="2.0" name="Compose">
  <ssd:System name="S">
    <ssd:Elements>
      <ssd:Component name="A" source="resources/A.fmu">
        <ssd:Connectors>
          <ssd:Connector name="x" kind="output"><ssc:Float64 unit="m"/></ssd:Connector>
          <ssd:Connector name="t" kind="output"><ssc:Float64 unit="degC"/></ssd:Connector>
        </ssd:Connectors>
      </ssd:Component>
      <ssd:Component name="B" source="resources/B.fmu">
        <ssd:Connectors>
          <ssd:Connector name="both" kind="input"><ssc:Float64 unit="mm"/></ssd:Connector>
          <ssd:Connector name="suppressed" kind="input"><ssc:Float64 unit="mm"/></ssd:Connector>
          <ssd:Connector name="temp" kind="input"><ssc:Float64 unit="K"/></ssd:Connector>
          <ssd:Connector name="offsetOnly" kind="input"><ssc:Float64/></ssd:Connector>
          <ssd:Connector name="factorOnly" kind="input"><ssc:Float64/></ssd:Connector>
          <ssd:Connector name="badUnit" kind="input"><ssc:Float64 unit="kg"/></ssd:Connector>
          <ssd:Connector name="unknownUnit" kind="input"><ssc:Float64 unit="blorg"/></ssd:Connector>
        </ssd:Connectors>
      </ssd:Component>
    </ssd:Elements>
    <ssd:Connections>
      <ssd:Connection startElement="A" startConnector="x" endElement="B" endConnector="both">
        <ssc:LinearTransformation factor="0.5" offset="10"/>
      </ssd:Connection>
      <ssd:Connection startElement="A" startConnector="x" endElement="B" endConnector="suppressed" suppressUnitConversion="true">
        <ssc:LinearTransformation factor="0.5" offset="10"/>
      </ssd:Connection>
      <ssd:Connection startElement="A" startConnector="t" endElement="B" endConnector="temp">
        <ssc:LinearTransformation factor="2" offset="5"/>
      </ssd:Connection>
      <ssd:Connection startElement="A" startConnector="x" endElement="B" endConnector="offsetOnly">
        <ssc:LinearTransformation offset="3"/>
      </ssd:Connection>
      <ssd:Connection startElement="A" startConnector="x" endElement="B" endConnector="factorOnly">
        <ssc:LinearTransformation factor="4"/>
      </ssd:Connection>
      <ssd:Connection startElement="A" startConnector="x" endElement="B" endConnector="badUnit"/>
      <ssd:Connection startElement="A" startConnector="x" endElement="B" endConnector="unknownUnit"/>
    </ssd:Connections>
  </ssd:System>
</ssd:SystemStructureDescription>`);
    // No <ssd:Units>: m↔mm and degC↔K fall back to src/units.mjs catalogue!
    const fmus = new Map([
        ['A', describedFmu('A', [], ['x:m', 't:degC'])],
        ['B', describedFmu('B', ['both:mm', 'suppressed:mm', 'temp:K', 'offsetOnly', 'factorOnly', 'badUnit:kg', 'unknownUnit:blorg'], [])]
    ]);
    const { document, report } = sspProjectDocument({ ssd, fmus });
    const b = nodeNamed(document, 'B');
    // Unit conversion first: 1 m → 1000 mm, then 0.5 * 1000 + 10 = 510.
    assert.deepEqual(binding(b, 'both').transform, { factor: 500, offset: 10, from: 'linear' });
    // Suppressed: raw 1 m → 0.5 * 1 + 10 = 10.5.
    assert.deepEqual(binding(b, 'suppressed').transform, { factor: 0.5, offset: 10, from: 'linear' });
    // degC→K (factor 1, offset 273.15), then linear (factor 2, offset 5): 2*(x + 273.15) + 5 = 2*x + 551.3.
    assert.deepEqual(binding(b, 'temp').transform, { factor: 2, offset: 2 * 273.15 + 5, from: 'linear' });
    // Linear defaults: factor 1, offset 0.
    assert.deepEqual(binding(b, 'offsetOnly').transform, { factor: 1, offset: 3, from: 'linear' });
    assert.deepEqual(binding(b, 'factorOnly').transform, { factor: 4, offset: 0, from: 'linear' });
    // Unknown / incompatible unit conversions refused by name.
    assert.deepEqual(reasons(report, 'connection'), [
        'refused A.x → B.badUnit: unitConversionUnknown',
        'refused A.x → B.unknownUnit: unitConversionUnknown'
    ]);
    assert.ok(document.requires.includes('bindingTransforms'));
});

test('FMU modelDescription UnitDefinitions supply BaseUnit exponents when the SSD defines none', () => {
    const ssd = parseSsd(`<?xml version="1.0"?>
<ssd:SystemStructureDescription xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" version="2.0" name="FmuUnits">
  <ssd:System name="S">
    <ssd:Elements>
      <ssd:Component name="A" source="resources/A.fmu"><ssd:Connectors><ssd:Connector name="x" kind="output"><ssc:Float64 unit="widget"/></ssd:Connector></ssd:Connectors></ssd:Component>
      <ssd:Component name="B" source="resources/B.fmu"><ssd:Connectors><ssd:Connector name="u" kind="input"><ssc:Float64 unit="milliwidget"/></ssd:Connector></ssd:Connectors></ssd:Component>
    </ssd:Elements>
    <ssd:Connections><ssd:Connection startElement="A" startConnector="x" endElement="B" endConnector="u"/></ssd:Connections>
  </ssd:System>
</ssd:SystemStructureDescription>`);
    const fmuA = describedFmu('A', [], ['x:widget']);
    fmuA.ports.units = [{ name: 'widget', baseUnit: { m: 1, factor: 2, offset: 1 } }];
    const fmuB = describedFmu('B', ['u:milliwidget'], []);
    fmuB.ports.units = [{ name: 'milliwidget', baseUnit: { m: 1, factor: 0.002, offset: 0 } }];
    const { document, report } = sspProjectDocument({ ssd, fmus: new Map([['A', fmuA], ['B', fmuB]]) });
    // widget→SI: 2*x + 1; SI→milliwidget: (si - 0)/0.002 = 1000*x + 500.
    assert.deepEqual(binding(nodeNamed(document, 'B'), 'u').transform, { factor: 1000, offset: 500, from: 'units' });
    assert.deepEqual(report.unitConversions, [{ name: 'A.x → B.u', from: 'widget', to: 'milliwidget', factor: 1000, offset: 500 }]);
});

test('Nested SSP package with #Variant.ssd, parameter priority across levels (referencing component beats referenced system), and cycle refusal', async () => {
    const fmuBytes = new Uint8Array(await readFile(join(root, 'examples', 'tutorialFmus', 'Feedthrough.fmu')));
    const dahlquistBytes = new Uint8Array(await readFile(join(root, 'examples', 'tutorialFmus', 'Dahlquist.fmu')));
    const ssv = (name, val) => `<?xml version="1.0"?><ssv:ParameterSet xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" version="2.0" name="p"><ssv:Parameters><ssv:Parameter name="${name}"><ssv:Float64 value="${val}"/></ssv:Parameter></ssv:Parameters></ssv:ParameterSet>`;
    const subSsdMain = `<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" version="2.0" name="SubMain"><ssd:System name="Sub"><ssd:Connectors><ssd:Connector name="u" kind="input"><ssc:Float64/></ssd:Connector><ssd:Connector name="y" kind="output"><ssc:Float64/></ssd:Connector></ssd:Connectors><ssd:ParameterBindings><ssd:ParameterBinding><ssd:ParameterValues>${ssv('Pass.Float64_fixed_parameter', 10)}</ssd:ParameterValues></ssd:ParameterBinding><ssd:ParameterBinding><ssd:ParameterValues>${ssv('Pass.Float64_tunable_parameter', 20)}</ssd:ParameterValues></ssd:ParameterBinding></ssd:ParameterBindings><ssd:Elements><ssd:Component name="Pass" source="resources/Feedthrough.fmu"><ssd:Connectors><ssd:Connector name="Float64_continuous_input" kind="input"><ssc:Float64/></ssd:Connector><ssd:Connector name="Float64_continuous_output" kind="output"><ssc:Float64/></ssd:Connector><ssd:Connector name="Float64_fixed_parameter" kind="parameter"><ssc:Float64/></ssd:Connector><ssd:Connector name="Float64_tunable_parameter" kind="parameter"><ssc:Float64/></ssd:Connector></ssd:Connectors></ssd:Component></ssd:Elements><ssd:Connections><ssd:Connection startConnector="u" endElement="Pass" endConnector="Float64_continuous_input"/><ssd:Connection startElement="Pass" startConnector="Float64_continuous_output" endConnector="y"/></ssd:Connections></ssd:System></ssd:SystemStructureDescription>`;
    const subSsdFast = subSsdMain.replace('name="SubMain"', 'name="SubFast"').replace('value="10"', 'value="11"');
    const subPkgBytes = writeSspArchive({
        'SystemStructure.ssd': subSsdMain,
        'Fast.ssd': subSsdFast,
        'resources/Feedthrough.fmu': fmuBytes,
        'resources/fromComp.ssv': ssv('Pass.Float64_tunable_parameter', 30)
    });
    const outerSsd = `<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" version="2.0" name="Outer">
  <ssd:System name="Outer">
    <ssd:Connectors><ssd:Connector name="y" kind="output"><ssc:Float64/></ssd:Connector></ssd:Connectors>
    <ssd:ParameterBindings>
      <ssd:ParameterBinding><ssd:ParameterValues>${ssv('Sub.Pass.Float64_fixed_parameter', 40)}</ssd:ParameterValues></ssd:ParameterBinding>
    </ssd:ParameterBindings>
    <ssd:Elements>
      <ssd:Component name="Source" source="resources/Dahlquist.fmu"><ssd:Connectors><ssd:Connector name="x" kind="output"><ssc:Float64/></ssd:Connector></ssd:Connectors></ssd:Component>
      <ssd:Component name="Sub" type="application/x-ssp-package" source="resources/Sub.ssp#Fast.ssd">
        <ssd:Connectors><ssd:Connector name="u" kind="input"><ssc:Float64/></ssd:Connector><ssd:Connector name="y" kind="output"><ssc:Float64/></ssd:Connector></ssd:Connectors>
        <ssd:ParameterBindings>
          <ssd:ParameterBinding source="resources/fromComp.ssv" sourceBase="component"/>
          <ssd:ParameterBinding><ssd:ParameterValues>${ssv('Pass.Float64_fixed_parameter', 25)}</ssd:ParameterValues></ssd:ParameterBinding>
        </ssd:ParameterBindings>
      </ssd:Component>
      <ssd:Component name="MissingVar" type="application/x-ssp-package" source="resources/Sub.ssp#Nope.ssd"/>
    </ssd:Elements>
    <ssd:Connections>
      <ssd:Connection startElement="Source" startConnector="x" endElement="Sub" endConnector="u"/>
      <ssd:Connection startElement="Sub" startConnector="y" endConnector="y"/>
    </ssd:Connections>
  </ssd:System>
</ssd:SystemStructureDescription>`;
    const outerPkg = readSspArchive(writeSspArchive({
        'SystemStructure.ssd': outerSsd,
        'resources/Dahlquist.fmu': dahlquistBytes,
        'resources/Sub.ssp': subPkgBytes
    }), { fileName: 'outer.ssp' });
    const { document, report } = await importSspSystem(outerPkg, { prepareFmu: libraryPreparer(library) });
    assert.equal(document.subsystems.length, 1);
    assert.equal(document.subsystems[0].name, 'Sub');
    const expectedSubSha = createHash('sha256').update(subPkgBytes).digest('hex');
    assert.deepEqual(withoutKept(document.subsystemDefinitions[0].sspOrigin), { kind: 'ssp', source: 'resources/Sub.ssp#Fast.ssd', fileName: 'Sub.ssp', sha256: expectedSubSha, variant: 'Fast.ssd' });
    const passNode = document.nodes.find((node) => node.name === 'Pass');
    // Outer system binding (40) beats referencing component binding (25) beats referenced system's own (11).
    assert.equal(binding(passNode, 'float64FixedParameter').value, 40);
    // Referencing component sourceBase="component" binding (30) beats referenced system's own (20).
    assert.equal(binding(passNode, 'float64TunableParameter').value, 30);
    assert.deepEqual(reasons(report, 'component'), ['refused MissingVar: noVariant']);
});

test('Referencing component binding beats referenced system binding when outer system says nothing', () => {
    const ssv = (name, val) => `<?xml version="1.0"?><ssv:ParameterSet xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" version="2.0" name="p"><ssv:Parameters><ssv:Parameter name="${name}"><ssv:Float64 value="${val}"/></ssv:Parameter></ssv:Parameters></ssv:ParameterSet>`;
    const refSsd = parseSsd(`<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" version="2.0" name="Ref"><ssd:System name="Ref"><ssd:ParameterBindings><ssd:ParameterBinding><ssd:ParameterValues>${ssv('P.k', 2)}</ssd:ParameterValues></ssd:ParameterBinding></ssd:ParameterBindings><ssd:Elements><ssd:Component name="P" source="resources/P.fmu"><ssd:Connectors><ssd:Connector name="k" kind="parameter"><ssc:Float64/></ssd:Connector></ssd:Connectors><ssd:ParameterBindings><ssd:ParameterBinding><ssd:ParameterValues>${ssv('k', 1)}</ssd:ParameterValues></ssd:ParameterBinding></ssd:ParameterBindings></ssd:Component></ssd:Elements></ssd:System></ssd:SystemStructureDescription>`);
    const outerSsd = parseSsd(`<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" version="2.0" name="Outer"><ssd:System name="Outer"><ssd:Elements><ssd:Component name="Sub" type="application/x-ssp-definition" source="resources/Ref.ssd"><ssd:ParameterBindings><ssd:ParameterBinding><ssd:ParameterValues>${ssv('P.k', 3)}</ssd:ParameterValues></ssd:ParameterBinding></ssd:ParameterBindings></ssd:Component></ssd:Elements></ssd:System></ssd:SystemStructureDescription>`);
    const nestedSystems = new Map([['Sub', { ssd: refSsd, fmus: new Map([['P', describedFmu('P', ['k'], [])]]), readText: () => { throw new Error('no'); }, nestedSystems: new Map(), sspOrigin: { kind: 'ssd', source: 'resources/Ref.ssd' } }]]);
    const { document } = sspProjectDocument({ ssd: outerSsd, nestedSystems });
    assert.deepEqual(withoutKept(document.subsystemDefinitions[0].sspOrigin), { kind: 'ssd', source: 'resources/Ref.ssd' });
    assert.equal(binding(nodeNamed(document, 'P'), 'k').value, 3, 'referencing component binding wins over referenced system own binding (2) and inner component (1)');
});

test('Self-referencing nested SSD is refused as nestedCycle', async () => {
    const loopSsd = `<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" version="2.0" name="Loop"><ssd:System name="Loop"><ssd:Elements><ssd:Component name="Again" type="application/x-ssp-definition" source="SystemStructure.ssd"/></ssd:Elements></ssd:System></ssd:SystemStructureDescription>`;
    const pkg = readSspArchive(writeSspArchive({ 'SystemStructure.ssd': loopSsd }), { fileName: 'loop.ssp' });
    const { report } = await importSspSystem(pkg, { prepareFmu: () => assert.fail('no FMU') });
    assert.equal(report.notBroughtIn.length, 1);
    assert.equal(report.notBroughtIn[0].kind, 'refused');
    assert.equal(report.notBroughtIn[0].name, 'Again');
    assert.equal(report.notBroughtIn[0].reason, 'nestedCycle');
});

test('Self-referencing nested .ssp (#SystemStructure.ssd) and A → B → A cycles are refused as nestedCycle', async () => {
    const selfSsp = `<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" version="2.0" name="Self"><ssd:System name="Self"><ssd:Elements><ssd:Component name="Me" type="application/x-ssp-package" source="#SystemStructure.ssd"/></ssd:Elements></ssd:System></ssd:SystemStructureDescription>`;
    const selfPkg = readSspArchive(writeSspArchive({ 'SystemStructure.ssd': selfSsp }), { fileName: 'self.ssp' });
    const selfRes = await importSspSystem(selfPkg, { prepareFmu: () => assert.fail('no FMU') });
    assert.deepEqual(reasons(selfRes.report, 'component'), ['refused Me: nestedCycle']);

    const ssdA = `<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" version="2.0" name="A"><ssd:System name="A"><ssd:Elements><ssd:Component name="ToB" type="application/x-ssp-definition" source="resources/B.ssd"/></ssd:Elements></ssd:System></ssd:SystemStructureDescription>`;
    const ssdB = `<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" version="2.0" name="B"><ssd:System name="B"><ssd:Elements><ssd:Component name="ToA" type="application/x-ssp-definition" source="A.ssd"/></ssd:Elements></ssd:System></ssd:SystemStructureDescription>`;
    // ToB references resources/B.ssd; inside resources/, B.ssd references A.ssd (sibling) OR in root A.ssd → B.ssd → A.ssd:
    const rootA = ssdA.replace('resources/B.ssd', 'B.ssd');
    const abPkg = readSspArchive(writeSspArchive({ 'SystemStructure.ssd': rootA, 'B.ssd': ssdB, 'A.ssd': rootA }), { fileName: 'ab.ssp' });
    const abRes = await importSspSystem(abPkg, { prepareFmu: () => assert.fail('no FMU') });
    assert.deepEqual(reasons(abRes.report, 'component'), ['refused ToB.ToA.ToB: nestedCycle']);
});

test('Parameter binding with .ssm LinearTransformation and unit difference converts units FIRST, then linear (§5.3.2)', () => {
    const ssm = `<?xml version="1.0"?><ssm:ParameterMapping xmlns:ssm="http://ssp-standard.org/SSP1/SystemStructureParameterMapping" xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" version="2.0"><ssm:MappingEntry source="dist" target="P.length"><ssc:LinearTransformation factor="0.5" offset="10"/></ssm:MappingEntry></ssm:ParameterMapping>`;
    const ssv = `<?xml version="1.0"?><ssv:ParameterSet xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" version="2.0" name="p"><ssv:Parameters><ssv:Parameter name="dist"><ssv:Float64 value="2" unit="m"/></ssv:Parameter></ssv:Parameters></ssv:ParameterSet>`;
    const ssd = parseSsd(`<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" version="2.0" name="ParamOrder">
      <ssd:System name="ParamOrder">
        <ssd:ParameterBindings><ssd:ParameterBinding source="resources/p.ssv"><ssd:ParameterMapping source="resources/m.ssm"/></ssd:ParameterBinding></ssd:ParameterBindings>
        <ssd:Elements><ssd:Component name="P" source="resources/P.fmu"><ssd:Connectors><ssd:Connector name="length" kind="parameter"><ssc:Float64 unit="mm"/></ssd:Connector></ssd:Connectors></ssd:Component></ssd:Elements>
      </ssd:System>
      <ssd:Units><ssc:Unit name="m"><ssc:BaseUnit m="1"/></ssc:Unit><ssc:Unit name="mm"><ssc:BaseUnit m="1" factor="0.001"/></ssc:Unit></ssd:Units>
    </ssd:SystemStructureDescription>`);
    const files = { 'resources/p.ssv': ssv, 'resources/m.ssm': ssm };
    const { document } = sspProjectDocument({ ssd, fmus: new Map([['P', describedFmu('P', ['length'], [])]]), readText: (src) => files[src] });
    // §5.3.2: 2 m → 2000 mm FIRST, then 0.5 * 2000 + 10 = 1010 (NOT (0.5 * 2 + 10) * 1000 = 11000).
    assert.equal(binding(nodeNamed(document, 'P'), 'length').value, 1010);
});

test('FMU Unit without BaseUnit does not convert 1:1 to an unrelated unit; explicit empty BaseUnit stays dimensionless', () => {
    const ssd = parseSsd(`<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" version="2.0" name="NoBase">
      <ssd:System name="NoBase">
        <ssd:Elements>
          <ssd:Component name="A" source="resources/A.fmu"><ssd:Connectors><ssd:Connector name="x" kind="output"><ssc:Float64 unit="foo"/></ssd:Connector></ssd:Connectors></ssd:Component>
          <ssd:Component name="B" source="resources/B.fmu"><ssd:Connectors><ssd:Connector name="u" kind="input"><ssc:Float64 unit="bar"/></ssd:Connector></ssd:Connectors></ssd:Component>
        </ssd:Elements>
        <ssd:Connections><ssd:Connection startElement="A" startConnector="x" endElement="B" endConnector="u"/></ssd:Connections>
      </ssd:System>
    </ssd:SystemStructureDescription>`);
    const fmuA = describedFmu('A', [], ['x']);
    fmuA.ports.units = [{ name: 'foo' }];
    const fmuB = describedFmu('B', ['u'], []);
    fmuB.ports.units = [{ name: 'bar' }];
    const refused = sspProjectDocument({ ssd, fmus: new Map([['A', fmuA], ['B', fmuB]]) });
    assert.deepEqual(reasons(refused.report, 'connection'), ['refused A.x → B.u: unitConversionUnknown']);

    // Explicit dimensionless BaseUnit {} still converts 1:1.
    fmuA.ports.units = [{ name: 'foo', baseUnit: {} }];
    fmuB.ports.units = [{ name: 'bar', baseUnit: {} }];
    const ok = sspProjectDocument({ ssd, fmus: new Map([['A', fmuA], ['B', fmuB]]) });
    assert.deepEqual(ok.report.notBroughtIn, []);
});

test('Identity-netting LinearTransformation after unit conversion still records transform.from = linear for export', () => {
    const ssd = parseSsd(`<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" version="2.0" name="Cancel">
      <ssd:System name="Cancel">
        <ssd:Elements>
          <ssd:Component name="A" source="resources/A.fmu"><ssd:Connectors><ssd:Connector name="x" kind="output"><ssc:Float64 unit="m"/></ssd:Connector></ssd:Connectors></ssd:Component>
          <ssd:Component name="B" source="resources/B.fmu"><ssd:Connectors><ssd:Connector name="u" kind="input"><ssc:Float64 unit="mm"/></ssd:Connector></ssd:Connectors></ssd:Component>
        </ssd:Elements>
        <ssd:Connections>
          <ssd:Connection startElement="A" startConnector="x" endElement="B" endConnector="u">
            <ssc:LinearTransformation factor="0.001" offset="0"/>
          </ssd:Connection>
        </ssd:Connections>
      </ssd:System>
      <ssd:Units><ssc:Unit name="m"><ssc:BaseUnit m="1"/></ssc:Unit><ssc:Unit name="mm"><ssc:BaseUnit m="1" factor="0.001"/></ssc:Unit></ssd:Units>
    </ssd:SystemStructureDescription>`);
    const { document } = sspProjectDocument({ ssd, fmus: new Map([['A', describedFmu('A', [], ['x'])], ['B', describedFmu('B', ['u'], [])]]) });
    assert.deepEqual(binding(nodeNamed(document, 'B'), 'u').transform, { factor: 1, offset: 0, from: 'linear' });
});

test('Nested packages enforce maxDepth (8), cumulative archive/bytes budgets, and cache repeated .ssp references', async () => {
    // 1. Depth > 8 refused as nestedDepth.
    let inner = '<ssd:System name="L9"/>';
    for (let i = 8; i >= 1; i -= 1) inner = `<ssd:System name="L${i}"><ssd:Elements>${inner}</ssd:Elements></ssd:System>`;
    const deepSsd = `<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" version="2.0" name="Deep"><ssd:System name="Root"><ssd:Elements>${inner}</ssd:Elements></ssd:System></ssd:SystemStructureDescription>`;
    const deepPkg = readSspArchive(writeSspArchive({ 'SystemStructure.ssd': deepSsd }), { fileName: 'deep.ssp' });
    const deepRes = await importSspSystem(deepPkg, { prepareFmu: () => assert.fail('no FMU') });
    assert.deepEqual(reasons(deepRes.report, 'component'), ['refused L1.L2.L3.L4.L5.L6.L7.L8.L9: nestedDepth']);

    // 2. Repeated sibling references to one nested .ssp read its bytes once (cached) and count once against archive budget.
    const leafSsd = `<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" version="2.0" name="Leaf"><ssd:System name="Leaf"/></ssd:SystemStructureDescription>`;
    const leafBytes = writeSspArchive({ 'SystemStructure.ssd': leafSsd });
    const outerSsd = `<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" version="2.0" name="Cache">
      <ssd:System name="Cache"><ssd:Elements>
        <ssd:Component name="S1" type="application/x-ssp-package" source="resources/Leaf.ssp"/>
        <ssd:Component name="S2" type="application/x-ssp-package" source="resources/Leaf.ssp"/>
      </ssd:Elements></ssd:System></ssd:SystemStructureDescription>`;
    const basePkg = readSspArchive(writeSspArchive({ 'SystemStructure.ssd': outerSsd, 'resources/Leaf.ssp': leafBytes }), { fileName: 'cache.ssp' });
    let leafReads = 0;
    const countingPkg = { ...basePkg, read: (p) => { if (p === 'resources/Leaf.ssp') leafReads += 1; return basePkg.read(p); } };
    const cachedRes = await importSspSystem(countingPkg, { prepareFmu: () => assert.fail('no FMU'), limits: { maxArchives: 1 } });
    assert.equal(leafReads, 1, 'repeated nested .ssp read/unzipped only once');
    assert.equal(cachedRes.document.subsystems.length, 2);
    assert.deepEqual(cachedRes.report.notBroughtIn, []);

    // 3. Second distinct nested archive exceeding maxArchives is refused as nestedLimit.
    const twoSsd = outerSsd.replace('name="S2" type="application/x-ssp-package" source="resources/Leaf.ssp"', 'name="S2" type="application/x-ssp-package" source="resources/Other.ssp"');
    const twoPkg = readSspArchive(writeSspArchive({ 'SystemStructure.ssd': twoSsd, 'resources/Leaf.ssp': leafBytes, 'resources/Other.ssp': leafBytes }), { fileName: 'two.ssp' });
    const overArchive = await importSspSystem(twoPkg, { prepareFmu: () => assert.fail('no FMU'), limits: { maxArchives: 1 } });
    assert.deepEqual(reasons(overArchive.report, 'component'), ['refused S2: nestedLimit']);

    // 4. Expanded bytes exceeding maxExpandedBytes is refused as nestedLimit.
    const overBytes = await importSspSystem(twoPkg, { prepareFmu: () => assert.fail('no FMU'), limits: { maxExpandedBytes: 10 } });
    assert.deepEqual(reasons(overBytes.report, 'component'), ['refused S1: nestedLimit', 'refused S2: nestedLimit']);
});

test('Setting edge integer mapping rounds via Floor(x + 0.5) and writes 0/0 on miss, readable by readLatex', () => {
    const ssd = parseSsd(`<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" version="2.0" name="SetMap">
      <ssd:System name="SetMap">
        <ssd:Connectors><ssd:Connector name="y" kind="output"><ssc:Float64/></ssd:Connector></ssd:Connectors>
        <ssd:Elements><ssd:Component name="A" source="resources/A.fmu"><ssd:Connectors><ssd:Connector name="x" kind="output"><ssc:Float64/></ssd:Connector></ssd:Connectors></ssd:Component></ssd:Elements>
        <ssd:Connections><ssd:Connection startElement="A" startConnector="x" endConnector="y"><ssc:IntegerMappingTransformation><ssc:MapEntry source="1" target="10"/></ssc:IntegerMappingTransformation></ssd:Connection></ssd:Connections>
      </ssd:System>
    </ssd:SystemStructureDescription>`);
    const { document } = sspProjectDocument({ ssd, fmus: new Map([['A', describedFmu('A', [], ['x'])]]) });
    const edge = document.edges[0];
    assert.deepEqual(edge.equationModel.mathJson, ['Which', ['Equal', ['Floor', ['Add', 'sourceX', 0.5]], 1], 10, 'True', ['Divide', 0, 0]]);
    const reparsed = readLatex(edge.equation, edge.equationModel.bindings);
    assert.equal(reparsed.error ?? null, null, `readLatex failed on generated setting edge equation: ${edge.equation}`);
});

test('Nested systems recurse cleanly across 3 levels (Outer → Mid → Inner → Pass)', async () => {
    const ssd = parseSsd(`<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" version="2.0" name="Three">
  <ssd:System name="Outer">
    <ssd:ParameterBindings><ssd:ParameterBinding><ssd:ParameterValues><ssv:ParameterSet version="2.0" name="p"><ssv:Parameters><ssv:Parameter name="Mid.Inner.Pass.k"><ssv:Float64 value="99"/></ssv:Parameter></ssv:Parameters></ssv:ParameterSet></ssd:ParameterValues></ssd:ParameterBinding></ssd:ParameterBindings>
    <ssd:Elements>
      <ssd:System name="Mid">
        <ssd:Elements>
          <ssd:System name="Inner">
            <ssd:Connectors><ssd:Connector name="y" kind="output"><ssc:Float64/></ssd:Connector></ssd:Connectors>
            <ssd:Elements>
              <ssd:Component name="Pass" source="resources/Pass.fmu"><ssd:Connectors><ssd:Connector name="k" kind="parameter"><ssc:Float64/></ssd:Connector><ssd:Connector name="y" kind="output"><ssc:Float64/></ssd:Connector></ssd:Connectors></ssd:Component>
            </ssd:Elements>
            <ssd:Connections><ssd:Connection startElement="Pass" startConnector="y" endConnector="y"/></ssd:Connections>
          </ssd:System>
        </ssd:Elements>
      </ssd:System>
    </ssd:Elements>
  </ssd:System>
</ssd:SystemStructureDescription>`);
    const passFmu = describedFmu('Pass', ['k'], ['y']);
    const innerSys = ssd.system.elements[0].elements[0];
    const midSys = ssd.system.elements[0];
    const nestedSystems = new Map([['Mid', {
        ssd: { version: '2.0', name: 'Mid', system: midSys, units: [], enumerations: [] },
        fmus: new Map(), readText: () => '', sspOrigin: { kind: 'system' },
        nestedSystems: new Map([['Inner', {
            ssd: { version: '2.0', name: 'Inner', system: innerSys, units: [], enumerations: [] },
            fmus: new Map([['Pass', passFmu]]), readText: () => '', sspOrigin: { kind: 'system' }, nestedSystems: new Map()
        }]])
    }]]);
    const { document } = sspProjectDocument({ ssd, nestedSystems });
    assert.equal(binding(nodeNamed(document, 'Pass'), 'k').value, 99, 'outer parameter override reaches 3 levels deep');
});

test('Placeholders: ME-only FMU holds start value, and Replace with its FMU keeps matching connections', async () => {
    const { replaceInstanceWithFmu } = await import('../src/fmuReplacement.mjs');
    const ssd = parseSsd(`<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" version="2.0" name="Ph">
      <ssd:System name="Ph">
        <ssd:Connectors><ssd:Connector name="y" kind="output"><ssc:Float64/></ssd:Connector></ssd:Connectors>
        <ssd:Elements>
          <ssd:Component name="Src" source="resources/Src.fmu"><ssd:Connectors><ssd:Connector name="out" kind="output"><ssc:Float64/></ssd:Connector></ssd:Connectors></ssd:Component>
          <ssd:Component name="Mid" source="resources/Mid.fmu">
            <ssd:Connectors>
              <ssd:Connector name="u" kind="input"><ssc:Float64/></ssd:Connector>
              <ssd:Connector name="out" kind="output"><ssc:Float64/></ssd:Connector>
            </ssd:Connectors>
          </ssd:Component>
        </ssd:Elements>
        <ssd:Connections>
          <ssd:Connection startElement="Src" startConnector="out" endElement="Mid" endConnector="u"/>
          <ssd:Connection startElement="Mid" startConnector="out" endConnector="y"/>
        </ssd:Connections>
      </ssd:System>
    </ssd:SystemStructureDescription>`);
    const srcFmu = describedFmu('Src', [], ['out']);
    const meRefused = { refused: { reason: 'modelExchangeOnly', detail: 'ME only', starts: { out: 7.5 } } };
    const { document, report } = sspProjectDocument({ ssd, fmus: new Map([['Src', srcFmu], ['Mid', meRefused]]) });
    const midSub = document.subsystems.find((sub) => sub.name === 'Mid');
    assert.ok(midSub);
    const midDef = document.subsystemDefinitions.find((def) => def.id === midSub.definitionId);
    assert.deepEqual(midDef.sspOrigin, {
        kind: 'placeholder', reason: 'modelExchangeOnly', source: 'resources/Mid.fmu',
        connectors: [{ name: 'u', kind: 'input', type: 'Float64' }, { name: 'out', kind: 'output', type: 'Float64' }]
    });
    const midOutNode = document.nodes.find((node) => node.subsystemId === midSub.id && node.name === 'out');
    assert.equal(midOutNode.states[0].initialValue, 7.5, 'placeholder output holds ME FMU start value');
    const midReport = report.notBroughtIn.find((item) => item.name === 'Mid');
    assert.equal(midReport.kind, 'placeholder');
    assert.equal(midReport.reason, 'modelExchangeOnly');

    const realMid = describedFmu('Mid', ['u'], ['out']);
    const { document: replaced, nodeId } = replaceInstanceWithFmu(document, midSub.id, { fmuPorts: realMid.ports, guid: realMid.guid, version: realMid.version });
    assert.equal(replaced.subsystems.length, 0);
    const midNode = replaced.nodes.find((node) => node.id === nodeId);
    assert.equal(midNode.name, 'Mid');
    assert.equal(midNode.implementation.kind, 'fmi');
    assert.equal(midNode.implementation.bindings[0].nodeId, nodeNamed(replaced, 'Src').id, 'upstream connection kept');
    const yEdge = replaced.edges.find((edge) => edge.target.nodeId === nodeNamed(replaced, 'y').id);
    assert.equal(yEdge.source.nodeId, nodeId, 'downstream connection kept');
});

test('Signal dictionaries: inline, external .ssb, nested-system references, and refusals', async () => {
    const ssd = parseSsd(await readFile(join(cases, 'v2SignalDictionaries', 'SystemStructure.ssd'), 'utf8'));
    const ssbText = await readFile(join(cases, 'v2SignalDictionaries', 'resources', 'Bus.ssb'), 'utf8');
    const { document, report } = sspProjectDocument({
        ssd,
        fmus: new Map([
            ['Sensor', describedFmu('Sensor', [], ['v:m/s'])]
        ]),
        readText: (source) => {
            if (source === 'resources/Bus.ssb') return ssbText;
            throw new Error(`missing ${source}`);
        }
    });
    const busNode = nodeNamed(document, 'Bus');
    assert.ok(busNode, 'owning system gets a node for Bus');
    const speedState = busNode.states.find((state) => state.name === 'speed');
    assert.equal(speedState.sspSignalDictionary, 'Bus');
    assert.equal(speedState.sspSignalDictionaryEntry, 'speed');
    assert.equal(speedState.unit, 'm/s');
    const edgeIntoBus = document.edges.find((edge) => edge.target.nodeId === busNode.id && edge.target.stateId === speedState.id);
    assert.ok(edgeIntoBus && edgeIntoBus.source.nodeId === nodeNamed(document, 'Sensor').id);
    const inlineNode = nodeNamed(document, 'Inline');
    assert.ok(inlineNode && inlineNode.states[0].sspSignalDictionary === 'Inline' && inlineNode.states[0].sspSignalDictionaryEntry === 'flag');
    assert.ok(!report.notBroughtIn.some((item) => item.kind === 'notYet'), 'signal dictionaries moved out of notYet');

    // Nested-system reference + duplicate writer refusal + missing dictionary / entry refusals.
    const nestedDictSsd = parseSsd(`<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssb="http://ssp-standard.org/SSP1/SystemStructureSignalDictionary" version="2.0" name="NestedDict">
      <ssd:System name="Root">
        <ssd:Elements>
          <ssd:Component name="A" source="resources/A.fmu"><ssd:Connectors><ssd:Connector name="y" kind="output"><ssc:Float64/></ssd:Connector></ssd:Connectors></ssd:Component>
          <ssd:SignalDictionaryReference name="Writer" dictionary="Bus"><ssd:Connectors><ssd:Connector name="sig" kind="input"><ssc:Float64/></ssd:Connector></ssd:Connectors></ssd:SignalDictionaryReference>
          <ssd:SignalDictionaryReference name="Writer2" dictionary="Bus"><ssd:Connectors><ssd:Connector name="sig" kind="input"><ssc:Float64/></ssd:Connector></ssd:Connectors></ssd:SignalDictionaryReference>
          <ssd:SignalDictionaryReference name="NoDict" dictionary="Missing"><ssd:Connectors><ssd:Connector name="sig" kind="input"><ssc:Float64/></ssd:Connector></ssd:Connectors></ssd:SignalDictionaryReference>
          <ssd:SignalDictionaryReference name="BadEntry" dictionary="Bus"><ssd:Connectors><ssd:Connector name="nope" kind="input"><ssc:Float64/></ssd:Connector></ssd:Connectors></ssd:SignalDictionaryReference>
          <ssd:System name="Sub">
            <ssd:Elements>
              <ssd:SignalDictionaryReference name="SubReader" dictionary="Bus"><ssd:Connectors><ssd:Connector name="sig" kind="output"><ssc:Float64/></ssd:Connector></ssd:Connectors></ssd:SignalDictionaryReference>
              <ssd:Component name="B" source="resources/B.fmu"><ssd:Connectors><ssd:Connector name="u" kind="input"><ssc:Float64/></ssd:Connector></ssd:Connectors></ssd:Component>
            </ssd:Elements>
            <ssd:Connections>
              <ssd:Connection startElement="SubReader" startConnector="sig" endElement="B" endConnector="u"/>
            </ssd:Connections>
          </ssd:System>
        </ssd:Elements>
        <ssd:Connections>
          <ssd:Connection startElement="A" startConnector="y" endElement="Writer" endConnector="sig"/>
          <ssd:Connection startElement="A" startConnector="y" endElement="Writer2" endConnector="sig"/>
        </ssd:Connections>
        <ssd:SignalDictionaries>
          <ssd:SignalDictionary name="Bus">
            <ssb:SignalDictionary version="2.0"><ssb:DictionaryEntry name="sig"><ssc:Float64/></ssb:DictionaryEntry></ssb:SignalDictionary>
          </ssd:SignalDictionary>
        </ssd:SignalDictionaries>
      </ssd:System>
    </ssd:SystemStructureDescription>`);
    const res = sspProjectDocument({
        ssd: nestedDictSsd,
        fmus: new Map([['A', describedFmu('A', [], ['y'])]]),
        nestedSystems: new Map([['Sub', {
            ssd: { version: '2.0', name: 'Sub', system: nestedDictSsd.system.elements.find((e) => e.name === 'Sub'), units: [], enumerations: [] },
            fmus: new Map([['B', describedFmu('B', ['u'], [])]]), readText: () => '', nestedSystems: new Map(), sspOrigin: { kind: 'system' }
        }]])
    });
    const bus = nodeNamed(res.document, 'Bus');
    const sig = bus.states.find((s) => s.name === 'sig');
    assert.ok(res.document.edges.some((edge) => edge.source.nodeId === bus.id && edge.source.stateId === sig.id), 'Root dictionary feeds nested system bridge port');
    assert.ok(reasons(res.report).includes('refused NoDict: missingDictionary'));
    assert.ok(reasons(res.report).includes('refused BadEntry.nope: noSuchDictionaryEntry'));
    assert.equal(reasons(res.report, 'connection').filter((line) => line.includes('twoIntoOne')).length, 2, 'two writers to same dictionary entry across refs both refused');
});

test('Enumerations: FMU and SSD enumerations resolve EnumerationMappingTransformation and parameter bindings by item name', () => {
    const ssd = parseSsd(`<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" version="2.0" name="EnumSys">
      <ssd:System name="EnumSys">
        <ssd:Elements>
          <ssd:Component name="A" source="resources/A.fmu">
            <ssd:Connectors>
              <ssd:Connector name="mode" kind="output"><ssc:Enumeration name="FmuMode"/></ssd:Connector>
            </ssd:Connectors>
          </ssd:Component>
          <ssd:Component name="B" source="resources/B.fmu">
            <ssd:Connectors>
              <ssd:Connector name="mode" kind="input"><ssc:Enumeration name="SsdMode"/></ssd:Connector>
              <ssd:Connector name="initMode" kind="parameter"><ssc:Enumeration name="SsdMode"/></ssd:Connector>
              <ssd:Connector name="badMode" kind="input"><ssc:Enumeration name="SsdMode"/></ssd:Connector>
            </ssd:Connectors>
            <ssd:ParameterBindings>
              <ssd:ParameterBinding><ssd:ParameterValues>
                <ssv:ParameterSet version="2.0" name="p">
                  <ssv:Parameters>
                    <ssv:Parameter name="initMode"><ssv:Enumeration value="Active"/></ssv:Parameter>
                  </ssv:Parameters>
                </ssv:ParameterSet>
              </ssd:ParameterValues></ssd:ParameterBinding>
            </ssd:ParameterBindings>
          </ssd:Component>
        </ssd:Elements>
        <ssd:Connections>
          <ssd:Connection startElement="A" startConnector="mode" endElement="B" endConnector="mode">
            <ssc:EnumerationMappingTransformation>
              <ssc:MapEntry source="Idle" target="Stopped"/>
              <ssc:MapEntry source="Run" target="Active"/>
            </ssc:EnumerationMappingTransformation>
          </ssd:Connection>
          <ssd:Connection startElement="A" startConnector="mode" endElement="B" endConnector="badMode">
            <ssc:EnumerationMappingTransformation>
              <ssc:MapEntry source="NoSuchItem" target="Active"/>
            </ssc:EnumerationMappingTransformation>
          </ssd:Connection>
        </ssd:Connections>
      </ssd:System>
      <ssd:Enumerations>
        <ssc:Enumeration name="SsdMode">
          <ssc:Item name="Stopped" value="10"/>
          <ssc:Item name="Active" value="20"/>
        </ssc:Enumeration>
      </ssd:Enumerations>
    </ssd:SystemStructureDescription>`);
    const fmuA = describedFmu('A', [], ['mode']);
    fmuA.ports.outputs[0].enumeration = 'FmuMode';
    fmuA.ports.enumerations = [{ name: 'FmuMode', items: [{ name: 'Idle', value: '0' }, { name: 'Run', value: '1' }] }];
    const fmuB = describedFmu('B', ['mode', 'initMode', 'badMode'], []);
    const { document, report } = sspProjectDocument({ ssd, fmus: new Map([['A', fmuA], ['B', fmuB]]) });
    assert.deepEqual(binding(nodeNamed(document, 'B'), 'mode').transform, { map: [[0, 10], [1, 20]], from: 'map' });
    assert.equal(binding(nodeNamed(document, 'B'), 'initMode').value, 20);
    assert.ok(reasons(report, 'connection').includes('refused A.mode → B.badMode: enumerationUnknown'));
    assert.ok(!report.notBroughtIn.some((item) => item.kind === 'notYet'), 'enumerations moved out of notYet');
});

test('Model Exchange components come in as FMU nodes Konjugate integrates: asked for, or an FMU offering only it (docs/proposals/modelExchange.md, stage 3)', async () => {
    const ssd = parseSsd(`<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" version="2.0" name="Exchange">
      <ssd:System name="Exchange">
        <ssd:Connectors><ssd:Connector name="y" kind="output"><ssc:Float64/></ssd:Connector></ssd:Connectors>
        <ssd:Elements>
          <ssd:Component name="Asked" source="resources/Both.fmu" implementation="ModelExchange">
            <ssd:Connectors><ssd:Connector name="x" kind="output"><ssc:Float64/></ssd:Connector></ssd:Connectors>
          </ssd:Component>
          <ssd:Component name="Only" source="resources/Only.fmu">
            <ssd:Connectors><ssd:Connector name="u" kind="input"><ssc:Float64/></ssd:Connector><ssd:Connector name="x" kind="output"><ssc:Float64/></ssd:Connector></ssd:Connectors>
          </ssd:Component>
          <ssd:Component name="Stepped" source="resources/Both.fmu" implementation="CoSimulation"/>
          <ssd:Component name="Plain" source="resources/Both.fmu"/>
          <ssd:Component name="Insisted" source="resources/Only.fmu" implementation="CoSimulation"/>
          <ssd:Component name="Scheduled" source="resources/Both.fmu" implementation="ScheduledExecution"/>
        </ssd:Elements>
        <ssd:Connections>
          <ssd:Connection startElement="Asked" startConnector="x" endElement="Only" endConnector="u"/>
          <ssd:Connection startElement="Only" startConnector="x" endConnector="y"/>
        </ssd:Connections>
      </ssd:System>
    </ssd:SystemStructureDescription>`);
    assert.deepEqual(sspFmuComponents(ssd).map((entry) => entry.element), ['Asked', 'Only', 'Stepped', 'Plain', 'Insisted'], 'ScheduledExecution stays out of scope.');
    const exchange = { continuousStates: [{ key: 'x', name: 'x', start: 1, outputKey: 'x' }], numberOfEventIndicators: 0 };
    const both = describedFmu('Both', [], ['x'], { interfaces: ['coSimulation', 'modelExchange'], modelExchange: exchange, about: { coSimulation: { fixedInternalStepSize: 0.25 } } });
    const only = describedFmu('Only', ['u'], ['x'], { interfaces: ['modelExchange'], modelExchange: exchange });
    const { document, report } = sspProjectDocument({ ssd, fmus: new Map([['Asked', both], ['Only', only], ['Stepped', both], ['Plain', both], ['Insisted', only]]) });
    const interfaceOf = (name) => nodeNamed(document, name).implementation.interface ?? 'coSimulation';
    assert.deepEqual(['Asked', 'Only', 'Stepped', 'Plain', 'Insisted'].map(interfaceOf), ['modelExchange', 'modelExchange', 'coSimulation', 'coSimulation', 'modelExchange'],
        'Model Exchange when asked for or the only one offered; Co-Simulation when asked for, and by default for an FMU offering both, as before; asked for Co-Simulation an FMU offering only Model Exchange runs in that.');
    const asked = nodeNamed(document, 'Asked');
    const askedX = asked.implementation.outputs.find((output) => output.key === 'x').stateId;
    assert.deepEqual(asked.implementation.states, [{ key: 'x', stateId: askedX }], 'Its continuous state is its output x\'s state, integrated by Konjugate.');
    assert.equal(asked.implementation.outputs.find((output) => output.key === 'x').setsValue, undefined);
    assert.deepEqual(binding(nodeNamed(document, 'Only'), 'u'), { key: 'u', kind: 'state', nodeId: asked.id, stateId: askedX }, 'Connections bind as for Co-Simulation.');
    assert.ok(document.requires.includes('fmiModelExchange'), 'The project says it needs Model Exchange.');
    // Said in the report: it asked for Co-Simulation, its FMU offers only Model Exchange, so it runs in that, and an export writes that.
    assert.deepEqual(reasons(report, 'component'), ['notice Insisted: coSimulationNotOffered', 'placeholder Scheduled: implementation']);
    // The step: a Model Exchange node's fixed internal step (Co-Simulation's) is not the run's; Stepped's 0.25 s is.
    assert.equal(document.runConfigurations[0].globalTimeStep, 0.25);
    // The kept record writes each back as it came.
    const kept = new Map(document.sspImport.kept.elements.map((element) => [element.name, element.implementation]));
    assert.deepEqual(['Asked', 'Only', 'Stepped', 'Plain'].map((name) => kept.get(name)), ['ModelExchange', undefined, 'CoSimulation', undefined]);
    // Only Model Exchange nodes: no fixed internal step to take, the default step.
    const alone = sspProjectDocument({ ssd: { ...ssd, system: { ...ssd.system, elements: ssd.system.elements.filter((element) => element.name === 'Asked'), connections: [] } }, fmus: new Map([['Asked', both]]) }).document;
    assert.equal(alone.runConfigurations[0].globalTimeStep, 0.01);
});

test('A placeholder for a Model Exchange component in a project from before is replaced by its FMU, which then runs in Model Exchange', () => {
    const ssd = parseSsd(`<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" version="2.0" name="Old">
      <ssd:System name="Old">
        <ssd:Elements>
          <ssd:Component name="Pump" source="resources/Pump.fmu" implementation="ScheduledExecution">
            <ssd:Connectors><ssd:Connector name="x" kind="output"><ssc:Float64/></ssd:Connector></ssd:Connectors>
          </ssd:Component>
        </ssd:Elements>
      </ssd:System>
    </ssd:SystemStructureDescription>`);
    const exchange = { continuousStates: [{ key: 'x', name: 'x', start: 1, outputKey: 'x' }], numberOfEventIndicators: 0 };
    const both = describedFmu('Pump', [], ['x'], { interfaces: ['coSimulation', 'modelExchange'], modelExchange: exchange });
    // A placeholder as a Konjugate from before made it for implementation="ModelExchange" (its origin as it was saved).
    const old = (implementation, reason) => {
        const { document } = sspProjectDocument({ ssd, fmus: new Map() });
        const definition = document.subsystemDefinitions[0];
        definition.sspOrigin = { ...definition.sspOrigin, reason, ...(implementation ? { implementation } : { implementation: undefined }) };
        if (!implementation) delete definition.sspOrigin.implementation;
        return document;
    };
    const asked = old('ModelExchange', 'implementation');
    const replaced = replaceInstanceWithFmu(asked, asked.subsystems[0].id, { fmuPorts: both.ports, guid: both.guid, version: both.version });
    assert.equal(replaced.document.nodes.find((node) => node.id === replaced.nodeId).implementation.interface, 'modelExchange', 'It asked for Model Exchange: its FMU runs so.');
    const onlyOld = old(null, 'modelExchangeOnly');
    const only = describedFmu('Pump', [], ['x'], { interfaces: ['modelExchange'], modelExchange: exchange });
    const fromOnly = replaceInstanceWithFmu(onlyOld, onlyOld.subsystems[0].id, { fmuPorts: only.ports, guid: only.guid, version: only.version });
    assert.equal(fromOnly.document.nodes.find((node) => node.id === fromOnly.nodeId).implementation.interface, 'modelExchange');
    // A placeholder of another kind, replaced by an FMU offering both, runs it in Co-Simulation, as before.
    const scheduled = old('ScheduledExecution', 'implementation');
    const fromScheduled = replaceInstanceWithFmu(scheduled, scheduled.subsystems[0].id, { fmuPorts: both.ports, guid: both.guid, version: both.version });
    assert.equal(fromScheduled.document.nodes.find((node) => node.id === fromScheduled.nodeId).implementation.interface, undefined);
});

test('Placeholder sspOrigin preserves full connector details in order and reports kind placeholder', () => {
    const ssd = parseSsd(`<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" version="2.0" name="PhMeta">
      <ssd:System name="PhMeta">
        <ssd:Elements>
          <ssd:Component name="AbstractBox">
            <ssd:Connectors>
              <ssd:Connector name="count" kind="input" description="Step count"><ssc:Integer/></ssd:Connector>
              <ssd:Connector name="flag" kind="output" description="Enabled flag"><ssc:Boolean/></ssd:Connector>
              <ssd:Connector name="gain" kind="parameter" description="Tunable gain"><ssc:Float32 unit="m/s"/></ssd:Connector>
              <ssd:Connector name="derived" kind="calculatedParameter" description="Computed value"><ssc:Float64 unit="s"/></ssd:Connector>
              <ssd:Connector name="mode" kind="input" description="Operating mode"><ssc:Enumeration name="OpMode"/></ssd:Connector>
            </ssd:Connectors>
          </ssd:Component>
          <ssd:Component name="ModComp" type="text/x-modelica" source="Modelica://Pkg.Mod"/>
          <ssd:Component name="MeReq" source="resources/Pump.fmu" implementation="ScheduledExecution"/>
        </ssd:Elements>
      </ssd:System>
    </ssd:SystemStructureDescription>`);
    const { document, report } = sspProjectDocument({ ssd, fmus: new Map() });
    const absSub = document.subsystems.find((sub) => sub.name === 'AbstractBox');
    const absDef = document.subsystemDefinitions.find((def) => def.id === absSub.definitionId);
    assert.deepEqual(absDef.sspOrigin, {
        kind: 'placeholder',
        reason: 'abstract',
        connectors: [
            { name: 'count', kind: 'input', type: 'Integer', description: 'Step count' },
            { name: 'flag', kind: 'output', type: 'Boolean', description: 'Enabled flag' },
            { name: 'gain', kind: 'parameter', type: 'Float32', unit: 'm/s', description: 'Tunable gain' },
            { name: 'derived', kind: 'calculatedParameter', type: 'Float64', unit: 's', description: 'Computed value' },
            { name: 'mode', kind: 'input', type: 'Enumeration', enumeration: 'OpMode', description: 'Operating mode' }
        ]
    });
    assert.deepEqual(reasons(report, 'component'), [
        'placeholder AbstractBox: abstract',
        'placeholder ModComp: modelica',
        'placeholder MeReq: implementation'
    ]);
    // The record kept with the project keeps placeholders and notices as their own kinds when it is opened again.
    const kept = normalizeSspImport({ version: 1, notBroughtIn: [...report.notBroughtIn, { kind: 'notice', what: 'signalDictionaryEntry', name: 'Bus.unused', reason: 'dictionaryEntryNoWriter' }] });
    assert.deepEqual(kept.notBroughtIn.map((item) => `${item.kind} ${item.name}`).filter((line) => !line.startsWith('notKept')), ['placeholder AbstractBox', 'placeholder ModComp', 'placeholder MeReq', 'notice Bus.unused']);
});

test('Enumerations: SSD connector name wins over FMU, and two FMUs sharing type name Mode stay scoped (also against an SSD Mode)', () => {
    const ssd = parseSsd(`<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" version="2.0" name="EnumScope">
      <ssd:System name="EnumScope">
        <ssd:Elements>
          <ssd:Component name="A" source="resources/A.fmu">
            <ssd:Connectors>
              <ssd:Connector name="out" kind="output"><ssc:Enumeration name="SsdOverride"/></ssd:Connector>
              <ssd:Connector name="sharedOut" kind="output"><ssc:Enumeration/></ssd:Connector>
            </ssd:Connectors>
          </ssd:Component>
          <ssd:Component name="B" source="resources/B.fmu">
            <ssd:Connectors>
              <ssd:Connector name="in1" kind="input"><ssc:Enumeration/></ssd:Connector>
              <ssd:Connector name="in2" kind="input"><ssc:Enumeration/></ssd:Connector>
              <ssd:Connector name="p" kind="parameter"><ssc:Enumeration/></ssd:Connector>
            </ssd:Connectors>
            <ssd:ParameterBindings>
              <ssd:ParameterBinding><ssd:ParameterValues>
                <ssv:ParameterSet version="2.0" name="p">
                  <ssv:Parameters>
                    <ssv:Parameter name="p"><ssv:Enumeration value="Run"/></ssv:Parameter>
                  </ssv:Parameters>
                </ssv:ParameterSet>
              </ssd:ParameterValues></ssd:ParameterBinding>
            </ssd:ParameterBindings>
          </ssd:Component>
        </ssd:Elements>
        <ssd:Connections>
          <ssd:Connection startElement="A" startConnector="out" endElement="B" endConnector="in1">
            <ssc:EnumerationMappingTransformation>
              <ssc:MapEntry source="SsdA" target="Run"/>
            </ssc:EnumerationMappingTransformation>
          </ssd:Connection>
          <ssd:Connection startElement="A" startConnector="sharedOut" endElement="B" endConnector="in2">
            <ssc:EnumerationMappingTransformation>
              <ssc:MapEntry source="Run" target="Run"/>
            </ssc:EnumerationMappingTransformation>
          </ssd:Connection>
        </ssd:Connections>
      </ssd:System>
      <ssd:Enumerations>
        <ssc:Enumeration name="SsdOverride">
          <ssc:Item name="SsdA" value="77"/>
        </ssc:Enumeration>
        <ssc:Enumeration name="Mode">
          <ssc:Item name="Run" value="999"/>
        </ssc:Enumeration>
      </ssd:Enumerations>
    </ssd:SystemStructureDescription>`);
    const fmuA = describedFmu('A', [], ['out', 'sharedOut']);
    fmuA.ports.outputs[0].enumeration = 'FmuOther';
    fmuA.ports.outputs[1].enumeration = 'Mode';
    fmuA.ports.enumerations = [
        { name: 'FmuOther', items: [{ name: 'FmuItem', value: '1' }] },
        { name: 'Mode', items: [{ name: 'Run', value: '5' }] }
    ];
    const fmuB = describedFmu('B', ['in1', 'in2', 'p'], []);
    fmuB.ports.inputs.forEach((port) => { port.enumeration = 'Mode'; });
    fmuB.ports.enumerations = [
        { name: 'Mode', items: [{ name: 'Run', value: '50' }] }
    ];
    const { document, report } = sspProjectDocument({ ssd, fmus: new Map([['A', fmuA], ['B', fmuB]]) });
    assert.deepEqual(binding(nodeNamed(document, 'B'), 'in1').transform, { map: [[77, 50]], from: 'map' }, 'SSD connector enum SsdOverride wins over FMU FmuOther');
    assert.deepEqual(binding(nodeNamed(document, 'B'), 'in2').transform, { map: [[5, 50]], from: 'map' }, 'each FMU resolves its own Mode definition (5 vs 50), not the SSD\'s Mode (999)');
    assert.equal(binding(nodeNamed(document, 'B'), 'p').value, 50, 'B parameter resolves B own Mode (50), not A (5)');
    assert.equal(report.notBroughtIn.filter((item) => item.kind === 'refused').length, 0);
});

test('Signal dictionaries: inout nested bridge wires both ways, cross-level duplicate writer refused, unwritten entry noticed', () => {
    const ssd = parseSsd(`<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssb="http://ssp-standard.org/SSP1/SystemStructureSignalDictionary" version="2.0" name="CrossDict">
      <ssd:System name="Root">
        <ssd:Elements>
          <ssd:Component name="RootSrc" source="resources/Src.fmu"><ssd:Connectors><ssd:Connector name="y" kind="output"><ssc:Float64/></ssd:Connector></ssd:Connectors></ssd:Component>
          <ssd:SignalDictionaryReference name="RootWriter" dictionary="Bus"><ssd:Connectors><ssd:Connector name="clash" kind="input"><ssc:Float64/></ssd:Connector></ssd:Connectors></ssd:SignalDictionaryReference>
          <ssd:System name="Sub">
            <ssd:Elements>
              <ssd:SignalDictionaryReference name="SubBus" dictionary="Bus">
                <ssd:Connectors>
                  <ssd:Connector name="sig" kind="inout"><ssc:Float64/></ssd:Connector>
                  <ssd:Connector name="clash" kind="input"><ssc:Float64/></ssd:Connector>
                </ssd:Connectors>
              </ssd:SignalDictionaryReference>
              <ssd:Component name="Inner" source="resources/Inner.fmu">
                <ssd:Connectors>
                  <ssd:Connector name="u" kind="input"><ssc:Float64/></ssd:Connector>
                  <ssd:Connector name="y" kind="output"><ssc:Float64/></ssd:Connector>
                </ssd:Connectors>
              </ssd:Component>
            </ssd:Elements>
            <ssd:Connections>
              <ssd:Connection startElement="Inner" startConnector="y" endElement="SubBus" endConnector="sig"/>
              <ssd:Connection startElement="SubBus" startConnector="sig" endElement="Inner" endConnector="u"/>
              <ssd:Connection startElement="Inner" startConnector="y" endElement="SubBus" endConnector="clash"/>
            </ssd:Connections>
          </ssd:System>
        </ssd:Elements>
        <ssd:Connections>
          <ssd:Connection startElement="RootSrc" startConnector="y" endElement="RootWriter" endConnector="clash"/>
        </ssd:Connections>
        <ssd:SignalDictionaries>
          <ssd:SignalDictionary name="Bus">
            <ssb:SignalDictionary version="2.0">
              <ssb:DictionaryEntry name="sig"><ssc:Float64/></ssb:DictionaryEntry>
              <ssb:DictionaryEntry name="clash"><ssc:Float64/></ssb:DictionaryEntry>
              <ssb:DictionaryEntry name="unused"><ssc:Float64/></ssb:DictionaryEntry>
            </ssb:SignalDictionary>
          </ssd:SignalDictionary>
        </ssd:SignalDictionaries>
      </ssd:System>
    </ssd:SystemStructureDescription>`);
    const { document, report } = sspProjectDocument({
        ssd,
        fmus: new Map([['RootSrc', describedFmu('Src', [], ['y'])]]),
        nestedSystems: new Map([['Sub', {
            ssd: { version: '2.0', name: 'Sub', system: ssd.system.elements.find((e) => e.name === 'Sub'), units: [], enumerations: [] },
            fmus: new Map([['Inner', describedFmu('Inner', ['u'], ['y'])]]), readText: () => '', nestedSystems: new Map(), sspOrigin: { kind: 'system' }
        }]])
    });
    const bus = nodeNamed(document, 'Bus');
    const sigState = bus.states.find((s) => s.name === 'sig');
    const clashState = bus.states.find((s) => s.name === 'clash');
    assert.ok(document.edges.some((edge) => edge.target.nodeId === bus.id && edge.target.stateId === sigState.id), 'inout child writes into parent Bus.sig');
    assert.ok(document.edges.some((edge) => edge.source.nodeId === bus.id && edge.source.stateId === sigState.id), 'inout child ALSO reads back from parent Bus.sig');
    assert.equal(document.edges.filter((edge) => edge.target.nodeId === bus.id && edge.target.stateId === clashState.id).length, 1, 'cross-level extra writer is dropped (only one writer edge kept)');
    assert.ok(reasons(report, 'connection').some((line) => line.includes('clash') && line.includes('twoIntoOne')), 'cross-level duplicate writer refused as twoIntoOne');
    assert.ok(reasons(report, 'signalDictionaryEntry').includes('notice Bus.unused: dictionaryEntryNoWriter'), 'unwritten dictionary entry reported');
    // Sub's refused write leaves no Out port behind, in its component or in the instance; its inout entry keeps both ports.
    const subDef = document.subsystemDefinitions.find((def) => def.id === document.subsystems.find((sub) => sub.name === 'Sub').definitionId);
    assert.equal(subDef.document.nodes.some((node) => node.name.startsWith('Bus.clash')), false, 'no Bus.clash bridge node in Sub\'s component');
    assert.equal(document.nodes.some((node) => node.name.startsWith('Bus.clash')), false, 'no Bus.clash bridge node in the instance');
    assert.equal(rootPorts(subDef.document).filter((port) => port.name.startsWith('Bus.sig')).length, 2, 'Bus.sig In and Out ports kept');
    assert.equal(rootPorts(subDef.document).some((port) => port.name.startsWith('Bus.clash')), false);
});

test('Signal dictionaries: two sibling nested systems writing one entry, the second is refused and keeps no Out port', () => {
    const sibling = (name) => `
          <ssd:System name="${name}">
            <ssd:Elements>
              <ssd:SignalDictionaryReference name="Ref" dictionary="Bus"><ssd:Connectors><ssd:Connector name="e" kind="input"><ssc:Float64/></ssd:Connector></ssd:Connectors></ssd:SignalDictionaryReference>
              <ssd:Component name="W" source="resources/W.fmu"><ssd:Connectors><ssd:Connector name="y" kind="output"><ssc:Float64/></ssd:Connector></ssd:Connectors></ssd:Component>
            </ssd:Elements>
            <ssd:Connections><ssd:Connection startElement="W" startConnector="y" endElement="Ref" endConnector="e"/></ssd:Connections>
          </ssd:System>`;
    const ssd = parseSsd(`<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssb="http://ssp-standard.org/SSP1/SystemStructureSignalDictionary" version="2.0" name="Siblings">
      <ssd:System name="Root">
        <ssd:Elements>${sibling('SubA')}${sibling('SubB')}
        </ssd:Elements>
        <ssd:SignalDictionaries>
          <ssd:SignalDictionary name="Bus"><ssb:SignalDictionary version="2.0"><ssb:DictionaryEntry name="e"><ssc:Float64/></ssb:DictionaryEntry></ssb:SignalDictionary></ssd:SignalDictionary>
        </ssd:SignalDictionaries>
      </ssd:System>
    </ssd:SystemStructureDescription>`);
    const nestedOf = (name) => [name, {
        ssd: { version: '2.0', name, system: ssd.system.elements.find((e) => e.name === name), units: [], enumerations: [] },
        fmus: new Map([['W', describedFmu('W', [], ['y'])]]), readText: () => '', nestedSystems: new Map(), sspOrigin: { kind: 'system' }
    }];
    const { document, report } = sspProjectDocument({ ssd, nestedSystems: new Map([nestedOf('SubA'), nestedOf('SubB')]) });
    const bus = nodeNamed(document, 'Bus');
    const eState = bus.states.find((state) => state.name === 'e');
    const writers = document.edges.filter((edge) => edge.target.nodeId === bus.id && edge.target.stateId === eState.id);
    assert.equal(writers.length, 1, 'one writer into Bus.e');
    const instance = (name) => document.subsystems.find((sub) => sub.name === name);
    const inside = (name) => new Set(document.nodes.filter((node) => node.subsystemId === instance(name).id).map((node) => node.id));
    assert.ok(inside('SubA').has(writers[0].source.nodeId), 'SubA, placed first, writes it');
    assert.deepEqual(reasons(report, 'connection').filter((line) => line.includes('twoIntoOne')), ['refused SubB.W.y → Ref.e: twoIntoOne']);
    const definitionOf = (name) => document.subsystemDefinitions.find((def) => def.id === instance(name).definitionId).document;
    assert.equal(rootPorts(definitionOf('SubA')).some((port) => port.name.startsWith('Bus.e')), true, 'SubA keeps its Out port');
    assert.equal(rootPorts(definitionOf('SubB')).some((port) => port.name.startsWith('Bus.e')), false, 'SubB keeps no Out port');
    assert.equal(document.nodes.some((node) => inside('SubB').has(node.id) && node.name.startsWith('Bus.e')), false, 'no Bus.e node in SubB');
    assert.equal(reasons(report, 'signalDictionaryEntry').length, 0, 'Bus.e is written');
});

test('Enumeration parameter with EnumerationMappingTransformation and no matching MapEntry is refused', () => {
    const ssd = parseSsd(`<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" xmlns:ssm="http://ssp-standard.org/SSP1/SystemStructureParameterMapping" version="2.0" name="EnumParamMiss">
      <ssd:System name="EnumParamMiss">
        <ssd:Elements>
          <ssd:Component name="A" source="resources/A.fmu">
            <ssd:Connectors><ssd:Connector name="mode" kind="parameter"><ssc:Enumeration name="Dst"/></ssd:Connector></ssd:Connectors>
            <ssd:ParameterBindings>
              <ssd:ParameterBinding>
                <ssd:ParameterValues>
                  <ssv:ParameterSet version="2.0" name="p">
                    <ssv:Parameters><ssv:Parameter name="mode"><ssv:Enumeration value="Unmapped" name="Src"/></ssv:Parameter></ssv:Parameters>
                  </ssv:ParameterSet>
                </ssd:ParameterValues>
                <ssd:ParameterMapping>
                  <ssm:ParameterMapping version="2.0">
                    <ssm:MappingEntry source="mode" target="mode">
                      <ssc:EnumerationMappingTransformation><ssc:MapEntry source="Known" target="Target"/></ssc:EnumerationMappingTransformation>
                    </ssm:MappingEntry>
                  </ssm:ParameterMapping>
                </ssd:ParameterMapping>
              </ssd:ParameterBinding>
            </ssd:ParameterBindings>
          </ssd:Component>
        </ssd:Elements>
      </ssd:System>
      <ssd:Enumerations>
        <ssc:Enumeration name="Src"><ssc:Item name="Known" value="1"/><ssc:Item name="Unmapped" value="2"/></ssc:Enumeration>
        <ssc:Enumeration name="Dst"><ssc:Item name="Target" value="10"/></ssc:Enumeration>
      </ssd:Enumerations>
    </ssd:SystemStructureDescription>`);
    const { report } = sspProjectDocument({ ssd, fmus: new Map([['A', describedFmu('A', ['mode'], [])]]) });
    assert.ok(reasons(report, 'parameter').includes('refused A.mode: value.enumerationUnknown'));
});
