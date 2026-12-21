/* Copyright © 2026 Zenin Easa Panthakkalakath */

// An SSP system as a Konjugate project (docs/proposals/ssp.md, stage 1, "Import, the common case"): the model src/sspModel.mjs reads
// from a system structure description becomes a project document, and everything that does not come in is listed in one report,
// by name and why. No DOM and no Node: the main process reads the package and makes each FMU ready (installed, or built here), and
// hands this module what each FMU offers (src/fmiResolver.mjs describeInstalledFmuPorts); the tests call it the same way.
//
// What each part becomes (the proposal's table, the parts of stage 1):
// - An FMU component (Co-Simulation, or `any`) is an FMU node built as Add › FMU… builds one (fmiNodeFromPorts): a state for every
//   output, every input and parameter listed, kept in the project by its archive's SHA-256 (linked from the library above 16 MB).
// - A connection from an FMU's output to another's input or parameter is a binding of that input to the output's state, as
//   Connect to… makes it (fmuInputBinding). A system connector of kind input is an In port, a node holding one Update state as
//   Add › Input port makes it (portNodeDocument), declared a root port; an FMU input it connects to is bound to that state. One of
//   kind output is an Out port, and the output connected to it sets the port's state through a setting relationship
//   (settingRelationship), as dragging an output onto a port's state does. One of kind parameter or calculatedParameter is an exposed
//   shared parameter, and the inputs it connects to are bound to it.
// - Parameter bindings (inline, .ssv, through an .ssm or not) give values with SSP's priority (resolveParameterValues): an FMU
//   input's value is a binding of kind `value`, set when the run starts; a system parameter's is its shared parameter's value; a
//   system input's is its port state's start value. A value in another unit is converted when both units are defined (the SSD's or
//   the parameter set's Units), else not applied and listed.
// - The default experiment's stop time is the run configuration's target time. Konjugate's runs start at 0, so another start
//   time is listed, not kept. The step is the one every FMU's fixed internal step allows (src/fmuSteps.mjs), else the first FMU's
//   default experiment step, else 0.01 s.
// - Element geometry places each node: the centre of its rectangle, 5 mm to a canvas unit. SSP's diagram has y up (2.0.1, 5.3.5:
//   x to the right, y up), and so does the canvas, which draws the model in its x-y plane with y up; no flip is needed. Ports go
//   left (In) and right (Out) of what the FMU nodes take, as Add › Input port puts them.
//
// Names. Konjugate keeps SSP's names: a node is named as its component, a port and a shared parameter as their connector, so an
// export writes the same names back (stage 4). A name Konjugate must change (two parts with one name, a port name over 80
// characters) is changed as the canvas would change it ("Pump 2") and recorded with the original in the document's `sspImport`
// record (docs/projectSchema.md), which also keeps the report. Nothing else in the document is new.
//
// Not in stage 1, and said so in the report as "not yet supported" (stages 2 and 3 put them in where this module lists them):
// transformations and unit conversions on connections, nested systems and SSP or SSD components, abstract and Modelica components,
// signal dictionaries, enumerations' names. Refused for good, by name: Model Exchange or Scheduled Execution asked for, an FMU
// that cannot run here, a source that is absolute or climbs out of the package, a missing file, String, Binary and Clock
// connectors and arrays, two connections into one input.

import { declareRootPort, portNameLimit } from './components.mjs';
import { distinctPartName, fmuInputBinding, settingRelationship } from './boxPorts.mjs';
import { documentRequires, fmiNodeFromPorts, implementationForFile } from './nodeProgram.mjs';
import { portNodeDocument, portSymbolFromName } from './rootPortTerminals.mjs';
import { sayKindsAlike } from './ratesAndUpdates.mjs';
import { fmuStepCheck } from './fmuSteps.mjs';
import { packagePath, readComponentText, readPackageSsd, readPackageText } from './sspPackage.mjs';
import { localizedMessage } from './i18n.mjs';
import {
    fmuComponentType, modelicaComponentType, parameterNumber, resolveParameterValues, sspComponentType, ssdComponentType, unitConversion
} from './sspModel.mjs';

// The canvas units a millimetre of SSP geometry is, and the room between parts laid out where the file gives no geometry.
export const canvasUnitsPerMillimetre = 1 / 5;
const rowStep = 8;
const portStep = 2.6;
const portMargin = 6;

// Where an item of the report belongs: refused (Konjugate does not run it), notYet (a later stage of the proposal brings it in),
// notKept (drawing only: waypoints, notes, icons).
export const reportKinds = Object.freeze(['refused', 'notYet', 'notKept']);

const unsupportedTypes = new Set(['String', 'Binary', 'Clock']);

// The FMU components of the top system the main process must make ready, each { element, source, path } (`path` in the package),
// and the components refused before any file is read, each a report item. A source that names the same file twice is read once.
export function sspFmuComponents(ssd) {
    const components = [];
    for (const element of ssd.system.elements ?? []) {
        if (element.kind !== 'component' || !isFmuType(element.type) || element.source === undefined || element.source === '') continue;
        if (['ModelExchange', 'ScheduledExecution'].includes(element.implementation)) continue;
        const resolved = packagePath(element.source);
        if (resolved.refused || resolved.fragment !== null) continue;
        components.push({ element: element.name, source: element.source, path: resolved.path });
    }
    return components;
}

function isFmuType(type) {
    return type === undefined || type === fmuComponentType;
}

const floatTypes = new Set(['Real', 'Float64', 'Float32']);
const connectorUnit = (connector) => (floatTypes.has(connector?.type?.name) ? connector.type.unit : undefined);

// Why a connector cannot carry a value Konjugate passes (null when it can).
function connectorProblem(connector) {
    if (connector.type && unsupportedTypes.has(connector.type.name)) return { reason: 'connectorType', detail: connector.type.name };
    if (connector.dimensions?.length) return { reason: 'connectorArray' };
    if (connector.clocks?.length) return { reason: 'connectorClocked' };
    return null;
}

// The project document for `ssd` and the report of what it leaves out. `fmus` maps each FMU component's name to what the main
// process made of its file: { guid, version, ports } (ports as describeInstalledFmuPorts gives them), or { refused: { reason,
// detail } }. `readText(source, { base, component })` gives the text of a parameter set or mapping a binding names (base "SSD" or "component"), or throws. `fileName` is the .ssp
// or .ssd opened and `ssdName` the root SSD chosen (a variant). Returns { document, report, name }: `name` the project's name (the
// SSD's `name`), `report` the same object the document keeps as `sspImport`.
export function sspProjectDocument({ ssd, ssdName = 'SystemStructure.ssd', fileName = '', fmus = new Map(), readText = () => { throw new Error('no file'); } }) {
    let nextId = 0;
    const newId = () => { nextId += 1; return nextId; };
    const items = [];
    const report = (kind, what, name, reason, extra = {}) => items.push({ kind, what, name, reason, ...extra });
    const renamed = [];
    const system = ssd.system;
    const systemName = system.name;

    // ---- Components -------------------------------------------------------------------------------------------------------
    const fmuNodes = [];
    const elementNodes = new Map(); // element name → { node, ports, connectors: Map(connector name → { port, role, stateId }) }
    const takenNames = [];
    for (const element of system.elements ?? []) {
        const name = element.name;
        if (element.kind === 'system') { report('notYet', 'component', name, 'nestedSystem', { stage: 2 }); continue; }
        if (element.kind === 'signalDictionaryReference') { report('notYet', 'component', name, 'signalDictionary', { stage: 3 }); continue; }
        if (element.source === undefined) { report('notYet', 'component', name, 'abstract', { stage: 3 }); continue; }
        if (element.source === '') { report('refused', 'component', name, 'emptySource'); continue; }
        const type = element.type;
        if (type === ssdComponentType || type === sspComponentType) { report('notYet', 'component', name, 'nestedSsp', { stage: 2, detail: element.source }); continue; }
        if (type?.startsWith(modelicaComponentType)) { report('refused', 'component', name, 'modelica', { stage: 3, detail: element.source }); continue; }
        if (!isFmuType(type)) { report('refused', 'component', name, 'componentType', { detail: type }); continue; }
        if (['ModelExchange', 'ScheduledExecution'].includes(element.implementation)) { report('refused', 'component', name, 'implementation', { detail: element.implementation }); continue; }
        const resolved = packagePath(element.source);
        if (resolved.refused) { report('refused', 'component', name, resolved.refused === 'climbs' ? 'sourceClimbs' : 'sourceAbsolute', { detail: element.source }); continue; }
        if (resolved.fragment !== null) { report('refused', 'component', name, 'componentType', { detail: element.source }); continue; }
        const fmu = fmus.get(name);
        if (!fmu) { report('refused', 'component', name, 'missingFile', { detail: element.source }); continue; }
        if (fmu.refused) { report('refused', 'component', name, fmu.refused.reason, { detail: fmu.refused.detail }); continue; }

        const id = newId();
        const built = fmiNodeFromPorts({ id, name, states: [] }, { guid: fmu.guid, version: fmu.version, ports: fmu.ports, newId, takenNames: [] });
        const nodeName = distinctPartName(name, takenNames);
        if (nodeName !== name) renamed.push({ kind: 'node', id, original: name, name: nodeName });
        takenNames.push(nodeName);
        const node = {
            id, name: nodeName, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], states: built.states, sourceTerms: [],
            numerics: { substepsPerGlobalStep: 1 }, appearance: { type: 'primitive', shape: 'box', color: '#34727a' }, implementation: built.implementation
        };
        const connectors = new Map();
        const ports = fmu.ports;
        const notExposed = new Map((ports.notExposed ?? []).map((variable) => [variable.name, variable]));
        for (const port of ports.inputs ?? []) connectors.set(port.name, { port, role: 'input' });
        for (const port of ports.outputs ?? []) {
            const output = built.implementation.outputs.find((entry) => entry.key === port.key);
            connectors.set(port.name, { port, role: 'output', stateId: output?.stateId ?? null });
        }
        const refusedConnectors = new Set();
        for (const connector of element.connectors ?? []) {
            const problem = connectorProblem(connector);
            const where = `${name}.${connector.name}`;
            if (problem) { report('refused', 'connector', where, problem.reason, problem.detail ? { detail: problem.detail } : {}); refusedConnectors.add(connector.name); continue; }
            if (connectors.has(connector.name)) continue;
            if (notExposed.has(connector.name)) { report('refused', 'connector', where, 'connectorType', { detail: notExposed.get(connector.name).type ?? '' }); refusedConnectors.add(connector.name); continue; }
            report('refused', 'connector', where, 'noSuchVariable');
            refusedConnectors.add(connector.name);
        }
        const entry = { element, node, ports, connectors, refusedConnectors };
        elementNodes.set(name, entry);
        fmuNodes.push(entry);
        if (element.geometry?.iconSource !== undefined) report('notKept', 'icon', name, 'icon');
        if (element.geometry?.rotation) report('notKept', 'rotation', name, 'rotation');
    }

    // ---- System connectors ------------------------------------------------------------------------------------------------
    const portNodes = [];
    const systemConnectors = new Map(); // connector name → { kind: 'in' | 'out' | 'parameter', node?, stateId?, shared? }
    const sharedParameters = [];
    const sharedSymbols = new Set();
    for (const connector of system.connectors ?? []) {
        const name = connector.name;
        const problem = connectorProblem(connector);
        if (problem) { report('refused', 'connector', name, problem.reason, problem.detail ? { detail: problem.detail } : {}); continue; }
        if (connector.kind === 'input' || connector.kind === 'output') {
            const direction = connector.kind === 'input' ? 'in' : 'out';
            const nodeId = newId();
            const stateId = newId();
            const nodeName = distinctPartName(name, takenNames);
            if (nodeName !== name) renamed.push({ kind: 'node', id: nodeId, original: name, name: nodeName });
            takenNames.push(nodeName);
            const node = portNodeDocument({ name: nodeName, unit: connectorUnit(connector) ?? '', direction, position: [0, 0, 0], ids: { nodeId, stateId } });
            portNodes.push({ node, direction, connector });
            systemConnectors.set(name, { kind: direction, node, stateId });
        } else if (connector.kind === 'parameter' || connector.kind === 'calculatedParameter') {
            const id = newId();
            let symbol = portSymbolFromName(name, 'in');
            for (let suffix = 2; sharedSymbols.has(symbol); suffix += 1) symbol = `${portSymbolFromName(name, 'in')}${suffix}`;
            sharedSymbols.add(symbol);
            const shared = { id, name, symbol, value: 0, mode: 'constant', exposed: true, ...(connectorUnit(connector) ? { unit: connectorUnit(connector) } : {}) };
            sharedParameters.push(shared);
            systemConnectors.set(name, { kind: 'parameter', shared });
        } else {
            report('refused', 'connector', name, 'connectorKind', { detail: connector.kind });
        }
        if (connector.geometry) report('notKept', 'connectorGeometry', name, 'connectorGeometry');
    }

    // ---- Connections -------------------------------------------------------------------------------------------------------
    const edges = [];
    const elementOf = (name) => (name === undefined || name === '' ? null : name);
    const connectorOf = (element, name) => (element === null
        ? (system.connectors ?? []).find((item) => item.name === name)
        : (system.elements ?? []).find((item) => item.name === element)?.connectors?.find((item) => item.name === name));
    const label = (element, connector) => (element === null ? connector : `${element}.${connector}`);
    const connections = (system.connections ?? []).map((connection) => {
        const start = { element: elementOf(connection.startElement), connector: connection.startConnector };
        const end = { element: elementOf(connection.endElement), connector: connection.endConnector };
        return { connection, start, end, name: `${label(start.element, start.connector)} → ${label(end.element, end.connector)}` };
    });
    // Two connections into one input: SSP forbids it (5.3.4), and neither is taken.
    const into = new Map();
    for (const item of connections) {
        const key = `${item.end.element ?? ''}\u0000${item.end.connector}`;
        into.set(key, [...(into.get(key) ?? []), item]);
    }
    const sinks = new Set(); // inputs already bound by a connection, as "node id:key"
    let waypoints = 0;
    for (const item of connections) {
        const { connection, start, end, name } = item;
        if (connection.geometry) waypoints += 1;
        if (into.get(`${end.element ?? ''}\u0000${end.connector}`).length > 1) { report('refused', 'connection', name, 'twoIntoOne', { detail: label(end.element, end.connector) }); continue; }
        const from = endpoint(start);
        const to = endpoint(end);
        if (from.missing || to.missing) { report('refused', 'connection', name, 'endNotBroughtIn', { detail: from.missing ?? to.missing }); continue; }
        if (connection.transformation) { report('notYet', 'connection', name, 'transformation', { stage: 2, detail: connection.transformation.kind }); continue; }
        const fromUnit = connectorUnit(connectorOf(start.element, start.connector)) ?? from.unit;
        const toUnit = connectorUnit(connectorOf(end.element, end.connector)) ?? to.unit;
        if (fromUnit && toUnit && fromUnit !== toUnit && !connection.suppressUnitConversion) {
            const conversion = unitConversion(fromUnit, toUnit, ssd.units);
            if (!conversion || conversion.factor !== 1 || conversion.offset !== 0) { report('notYet', 'connection', name, 'unitConversion', { stage: 2, detail: `${fromUnit} → ${toUnit}` }); continue; }
        }
        if (from.role === 'output' && to.role === 'input') {
            const binding = fmuInputBinding(to.port.key, { nodeId: from.nodeId, stateId: from.stateId }, to.node.id);
            setBinding(to.node, binding);
            sinks.add(`${to.node.id}:${to.port.key}`);
        } else if (from.role === 'parameter' && to.role === 'input') {
            setBinding(to.node, { key: to.port.key, kind: 'parameter', sharedParameterId: from.shared.id });
            sinks.add(`${to.node.id}:${to.port.key}`);
        } else if (from.role === 'output' && to.role === 'portOut') {
            const allNodes = [...fmuNodes.map((entry) => entry.node), ...portNodes.map((entry) => entry.node)];
            edges.push(settingRelationship({ id: newId(), source: { nodeId: from.nodeId, stateId: from.stateId }, target: { nodeId: to.nodeId, stateId: to.stateId }, nodes: allNodes }));
        } else {
            report('refused', 'connection', name, 'connectionKinds');
        }
    }
    if (waypoints) report('notKept', 'waypoints', String(waypoints), 'waypoints', { count: waypoints });

    // One end of a connection: what it is in the project, or { missing } naming the part not brought in.
    function endpoint({ element, connector }) {
        if (element === null) {
            const own = systemConnectors.get(connector);
            if (!own) return { missing: connector };
            if (own.kind === 'in') return { role: 'output', nodeId: own.node.id, stateId: own.stateId, unit: own.node.states[0].unit };
            if (own.kind === 'out') return { role: 'portOut', nodeId: own.node.id, stateId: own.stateId, unit: own.node.states[0].unit };
            return { role: 'parameter', shared: own.shared, unit: own.shared.unit };
        }
        const entry = elementNodes.get(element);
        if (!entry) return { missing: element };
        if (entry.refusedConnectors.has(connector)) return { missing: `${element}.${connector}` };
        const found = entry.connectors.get(connector);
        if (!found) return { missing: `${element}.${connector}` };
        if (found.role === 'output') return { role: 'output', nodeId: entry.node.id, stateId: found.stateId, unit: found.port.unit };
        return { role: 'input', node: entry.node, port: found.port, unit: found.port.unit };
    }

    // ---- Parameter values --------------------------------------------------------------------------------------------------
    const resolved = resolveParameterValues(system, { readFile: (source, where) => readText(source, where) });
    for (const problem of resolved.problems) {
        report('refused', 'parameterFile', problem.origin, 'parameterFile', { detail: problem.error ? localizedMessage(problem.error) : '' });
    }
    for (const [name, entry] of resolved.values) {
        const number = parameterNumber(entry);
        if (number.reason) {
            const notYet = number.reason === 'enumeration';
            report(notYet ? 'notYet' : 'refused', 'parameter', name, `value.${number.reason}`, { ...(notYet ? { stage: 3 } : {}), ...(number.type ? { detail: number.type } : {}), origin: entry.origin });
            continue;
        }
        const target = valueTarget(name);
        if (!target) { report('refused', 'parameter', name, 'valueMatchesNothing', { origin: entry.origin }); continue; }
        const fromUnit = entry.parameter.unit;
        let value = number.value;
        if (fromUnit && target.unit && fromUnit !== target.unit && !entry.suppressUnitConversion) {
            const conversion = unitConversion(fromUnit, target.unit, [...(entry.units ?? []), ...(ssd.units ?? [])]);
            if (!conversion) { report('refused', 'parameter', name, 'valueUnit', { detail: `${fromUnit} → ${target.unit}`, origin: entry.origin }); continue; }
            value = conversion.factor * value + conversion.offset;
        }
        if (target.kind === 'input') {
            if (sinks.has(`${target.node.id}:${target.port.key}`)) { report('refused', 'parameter', name, 'valueBesideConnection', { origin: entry.origin }); continue; }
            setBinding(target.node, { key: target.port.key, kind: 'value', value });
        } else if (target.kind === 'shared') {
            target.shared.value = value;
        } else if (target.kind === 'portState') {
            target.state.initialValue = value;
        }
    }

    function valueTarget(name) {
        const own = systemConnectors.get(name);
        if (own?.kind === 'parameter') return { kind: 'shared', shared: own.shared, unit: own.shared.unit };
        if (own?.kind === 'in') return { kind: 'portState', state: own.node.states[0], unit: own.node.states[0].unit || undefined };
        const dot = name.indexOf('.');
        if (dot < 0) return null;
        const entry = elementNodes.get(name.slice(0, dot));
        const found = entry?.connectors.get(name.slice(dot + 1));
        if (!found || found.role !== 'input' || entry.refusedConnectors.has(name.slice(dot + 1))) return null;
        const connector = entry.element.connectors?.find((item) => item.name === name.slice(dot + 1));
        return { kind: 'input', node: entry.node, port: found.port, unit: connectorUnit(connector) ?? found.port.unit };
    }

    // ---- What else the file holds ------------------------------------------------------------------------------------------
    if ((ssd.enumerations ?? []).length) report('notYet', 'enumerations', ssd.enumerations.map((item) => item.name).join(', '), 'enumerations', { stage: 3 });
    if ((system.signalDictionaries ?? []).length) report('notYet', 'signalDictionary', system.signalDictionaries.map((item) => item.name).join(', '), 'signalDictionary', { stage: 3 });
    for (const note of system.notes ?? []) report('notKept', 'note', note.text, 'note');
    const experiment = ssd.defaultExperiment;
    if (experiment?.startTime && experiment.startTime !== 0) report('notKept', 'experiment', String(experiment.startTime), 'startTime', { detail: String(experiment.startTime) });

    // ---- Layout ------------------------------------------------------------------------------------------------------------
    layOut(fmuNodes, portNodes);

    // ---- The run -----------------------------------------------------------------------------------------------------------
    const runConfiguration = runConfigurationFor(fmuNodes, experiment, newId);

    // ---- The document ------------------------------------------------------------------------------------------------------
    const fmuDocumentNodes = fmuNodes.map((entry) => entry.node);
    const portDocumentNodes = portNodes.map((entry) => entry.node);
    // Port states say they are Updates; the FMU nodes then say their states' kinds too, as the canvas makes them when a port is
    // added to a model (sayKindsAlike), their numbers unchanged.
    sayKindsAlike(portDocumentNodes, fmuDocumentNodes, edges);
    for (const entry of fmuNodes) entry.node.implementation = implementationForFile(entry.node.implementation);
    const projectName = ssd.name || systemName;
    let document = {
        format: 'konjugate', version: 1, metadata: { units: 'SI' },
        nodes: [...fmuDocumentNodes, ...portDocumentNodes], edges,
        ...(sharedParameters.length ? { sharedParameters } : {}),
        runConfigurations: [runConfiguration], activeRunConfigurationId: runConfiguration.id
    };
    for (const { node, direction } of portNodes) {
        const name = node.name;
        const kept = [...name].length > portNameLimit ? [...name].slice(0, portNameLimit).join('').trim() : name;
        if (kept !== name) renamed.push({ kind: 'port', id: node.id, original: name, name: kept });
        document = declareRootPort(document, { stateId: node.states[0].id, name: kept, direction, componentName: projectName }).document;
    }
    const portsOf = new Map(fmuNodes.map((entry) => [entry.node.id, entry.ports]));
    const requires = documentRequires([], document.nodes, (implementation) => portsOf.get(document.nodes.find((node) => node.implementation === implementation)?.id) ?? null, document.edges);
    if (requires.length) document.requires = requires;
    const record = {
        version: 1, file: fileName, ssd: ssdName, sspVersion: ssd.version, name: projectName, system: systemName,
        ...(ssd.generationTool ? { generationTool: ssd.generationTool } : {}),
        ...(renamed.length ? { renamed } : {}),
        notBroughtIn: items
    };
    document.sspImport = record;
    return { document, report: record, name: projectName };

    function setBinding(node, binding) {
        const bindings = node.implementation.bindings;
        const index = bindings.findIndex((item) => item.key === binding.key);
        if (index >= 0) bindings[index] = binding;
        else bindings.push(binding);
    }
}

// A package's system as a project: the root SSD `ssdName` (SystemStructure.ssd, or a variant) read, each FMU it names made ready by
// `prepareFmu(bytes, { element, path })` (the main process's: inspect, build where it must, install; returns { guid, version, ports }
// or { refused: { reason, detail } }), each file read once, and the document built (sspProjectDocument).
export async function importSspSystem(pkg, { ssdName = pkg.ssds[0], prepareFmu }) {
    const ssd = readPackageSsd(pkg, ssdName);
    const prepared = new Map();
    const fmus = new Map();
    for (const { element, path } of sspFmuComponents(ssd)) {
        if (!prepared.has(path)) {
            const bytes = pkg.read(path);
            prepared.set(path, bytes ? await prepareFmu(bytes, { element, path }) : { refused: { reason: 'missingFile', detail: path } });
        }
        fmus.set(element, prepared.get(path));
    }
    return sspProjectDocument({ ssd, ssdName, fileName: pkg.fileName, fmus, readText: packageTextReader(pkg) });
}

// A package's `readText(source, { base, component })`: a file relative to the SSD, or with sourceBase="component" relative to the
// component's own source (inside its FMU; readComponentText).
export function packageTextReader(pkg) {
    return (source, { base = 'SSD', component = null } = {}) => (base === 'component' && component
        ? readComponentText(pkg, source, component.source)
        : readPackageText(pkg, source));
}

// Places the nodes: by their element geometry where the file gives it (centre of the rectangle, in canvas units, centred on the
// origin), in a row below for the rest; In ports stacked left of everything and Out ports right of it.
function layOut(fmuNodes, portNodes) {
    const placed = fmuNodes.filter((entry) => entry.element.geometry);
    const centre = (geometry) => [(geometry.x1 + geometry.x2) / 2, (geometry.y1 + geometry.y2) / 2];
    let middle = [0, 0];
    if (placed.length) {
        const xs = placed.map((entry) => centre(entry.element.geometry)[0]);
        const ys = placed.map((entry) => centre(entry.element.geometry)[1]);
        middle = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
    }
    for (const entry of placed) {
        const [x, y] = centre(entry.element.geometry);
        entry.node.position = [round((x - middle[0]) * canvasUnitsPerMillimetre), round((y - middle[1]) * canvasUnitsPerMillimetre), 0];
    }
    const unplaced = fmuNodes.filter((entry) => !entry.element.geometry);
    const lowest = placed.length ? Math.min(...placed.map((entry) => entry.node.position[1])) - rowStep : 0;
    unplaced.forEach((entry, index) => { entry.node.position = [round((index - (unplaced.length - 1) / 2) * rowStep), lowest, 0]; });
    const xs = fmuNodes.map((entry) => entry.node.position[0]);
    const ys = fmuNodes.map((entry) => entry.node.position[1]);
    const left = (xs.length ? Math.min(...xs) : 0) - portMargin;
    const right = (xs.length ? Math.max(...xs) : 0) + portMargin;
    const top = ys.length ? Math.max(...ys) : 0;
    for (const direction of ['in', 'out']) {
        portNodes.filter((entry) => entry.direction === direction).forEach((entry, index) => {
            entry.node.position = [direction === 'in' ? left : right, round(top - index * portStep), 0];
        });
    }
}

const round = (value) => Math.round(value * 1000) / 1000;

// The run: the default experiment's stop time, a step every FMU's fixed internal step allows (or the first FMU's own default step,
// else 0.01 s), results at most about 2000 times.
function runConfigurationFor(fmuNodes, experiment, newId) {
    const start = experiment?.startTime ?? 0;
    const stopTime = Number.isFinite(experiment?.stopTime) && experiment.stopTime > start ? experiment.stopTime - start : null;
    const stepNodes = fmuNodes.map((entry) => ({ name: entry.node.name, fmuName: entry.ports.name, substeps: 1, internalStep: entry.ports.about?.coSimulation?.fixedInternalStepSize }));
    const ownStep = fmuNodes.map((entry) => entry.ports.about?.defaultExperiment?.stepSize).find((step) => Number.isFinite(step) && step > 0);
    let globalTimeStep = ownStep ?? 0.01;
    const check = fmuStepCheck({ globalTimeStep, outputInterval: globalTimeStep }, stepNodes);
    if (check.problems.length && check.fix) globalTimeStep = check.fix.globalTimeStep;
    const steps = stopTime ? stopTime / globalTimeStep : 1000;
    const outputInterval = globalTimeStep * Math.max(1, Math.ceil(steps / 2000));
    return {
        id: newId(), name: 'Default', globalTimeStep, outputInterval: Number(outputInterval.toPrecision(12)),
        ...(stopTime ? { targetTime: stopTime } : {})
    };
}
