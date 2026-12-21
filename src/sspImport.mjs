/* Copyright © 2026 Zenin Easa Panthakkalakath */

// An SSP system as a Konjugate project (docs/proposals/ssp.md, stages 1 and 2): the model src/sspModel.mjs reads from a system
// structure description becomes a project document, and everything that does not come in is listed in one report, by name and why.
// No DOM and no Node: the main process reads the package and makes each FMU ready (installed, or built here), and hands this module
// what each FMU offers (src/fmiResolver.mjs describeInstalledFmuPorts); the tests call it the same way.
//
// What each part becomes (the proposal's table, stages 1 and 2):
// - An FMU component (Co-Simulation, or `any`) is an FMU node built as Add › FMU… builds one (fmiNodeFromPorts): a state for every
//   output, every input and parameter listed, kept in the project by its archive's SHA-256 (linked from the library above 16 MB).
// - A nested `System` element, or a component referencing an SSD or SSP package (with optional `#Variant.ssd` fragment), becomes
//   a component definition kept in the project and one instance, recursively (placeComponent). Its connectors become the component's
//   ports and exposed parameters, and `definition.sspOrigin` records where it came from for stage 4 export.
// - A connection from an FMU's output (or a nested system's out port) to an FMU's input or parameter is a binding of that input to
//   the output's state (fmuInputBinding). A system connector of kind input is an In port (portNodeDocument), declared a root port.
//   One of kind output is an Out port, and the output connected to it sets the port's state through a setting relationship
//   (settingRelationship). One of kind parameter or calculatedParameter is an exposed shared parameter.
// - Connection transformations and unit conversions (SSP 2.0.1 §5.3.2): a `LinearTransformation`, a Boolean/Integer/Enumeration
//   mapping, and automatic unit conversion (from SSD/SSV/FMU BaseUnit definitions, falling back to src/units.mjs for known names,
//   unless `suppressUnitConversion`). When both a unit conversion and a linear transformation apply, unit conversion runs first and
//   the linear transformation runs on the converted value: target = lFactor * (uFactor * source + uOffset) + lOffset. On an FMU
//   input binding this is stored as `transform: { factor, offset, from }` or `{ map: [[from, to], …], from: 'map' }`; on a setting
//   edge it is expressed directly in the relationship's equation. Every unit conversion applied is listed in the import report.
// - Parameter bindings (inline, .ssv, through an .ssm or not) give values with SSP's priority (resolveParameterValues): outer
//   levels win over inner, and bindings on a component referencing an SSD/SSP act as top-level bindings of that system, winning over
//   its own bindings.
// - The default experiment's stop time is the run configuration's target time. Konjugate's runs start at 0, so another start
//   time is listed, not kept. The step is the one every FMU's fixed internal step allows (src/fmuSteps.mjs), else the first FMU's
//   default experiment step, else 0.01 s.
// - Element geometry places each node and component instance: the centre of its rectangle, 5 mm to a canvas unit. SSP's diagram
//   has y up (2.0.1, 5.3.5: x to the right, y up), and so does the canvas; no flip is needed.
//
// Names. Konjugate keeps SSP's names: a node or instance is named as its component/system, a port and a shared parameter as their
// connector, so an export writes the same names back (stage 4). A name Konjugate must change (two parts with one name, a port name
// over 80 characters) is changed as the canvas would change it ("Pump 2") and recorded with the original in `sspImport`.
//
// Not in stage 2, and said so in the report as "not yet supported" (stage 3 brings them in): abstract and Modelica components,
// signal dictionaries, enumerations' names (when an enumeration mapping cannot resolve its items to numbers). Refused for good, by
// name: Model Exchange or Scheduled Execution asked for, an FMU that cannot run here, a source that is absolute or climbs out of the
// package, a missing file, a cyclic nested reference, String, Binary and Clock connectors and arrays, two connections into one
// input, an unknown or incompatible unit conversion.

import { declareRootPort, placeComponent, portNameLimit, setInstanceParameter } from './components.mjs';
import { distinctPartName, fmuInputBinding, settingRelationship } from './boxPorts.mjs';
import { documentRequires, fmiNodeFromPorts, implementationForFile } from './nodeProgram.mjs';
import { portNodeDocument, portSymbolFromName } from './rootPortTerminals.mjs';
import { sayKindsAlike } from './ratesAndUpdates.mjs';
import { fmuStepCheck } from './fmuSteps.mjs';
import { packagePath, readComponentText, readPackageSsd, readPackageText, readSspArchive } from './sspPackage.mjs';
import { localizedMessage } from './i18n.mjs';
import { parseUnit, sameDimension, unitConversion as catalogueUnitConversion } from './units.mjs';
import {
    fmuComponentType, modelicaComponentType, parameterNumber, parseSsd, resolveParameterValues, sspComponentType, ssdComponentType,
    unitConversion as sspUnitConversion
} from './sspModel.mjs';

// The canvas units a millimetre of SSP geometry is, and the room between parts laid out where the file gives no geometry.
export const canvasUnitsPerMillimetre = 1 / 5;
const rowStep = 8;
const portStep = 2.6;
const portMargin = 6;

export const sspNestedLimits = Object.freeze({
    maxDepth: 8,
    maxArchives: 64,
    maxExpandedBytes: 512 * 1024 * 1024
});

// SHA-256 hex digest using Web Crypto (works in Node, Electron, and browsers without importing node:crypto).
async function sha256Hex(bytes) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

// Where an item of the report belongs: refused (Konjugate does not run it), notYet (a later stage of the proposal brings it in),
// notKept (drawing only: waypoints, notes, icons).
export const reportKinds = Object.freeze(['refused', 'notYet', 'notKept']);

const unsupportedTypes = new Set(['String', 'Binary', 'Clock']);
const floatTypes = new Set(['Real', 'Float64', 'Float32']);
const connectorUnit = (connector) => (floatTypes.has(connector?.type?.name) ? connector.type.unit : undefined);
const isFmuType = (type) => type === undefined || type === fmuComponentType;
const isNestedType = (type) => type === ssdComponentType || type === sspComponentType;
const round = (value) => Math.round(value * 1000) / 1000;

// The FMU components of the top system the main process must make ready, each { element, source, path } (`path` in the package).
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

// Why a connector cannot carry a value Konjugate passes (null when it can).
function connectorProblem(connector) {
    if (connector.type && unsupportedTypes.has(connector.type.name)) return { reason: 'connectorType', detail: connector.type.name };
    if (connector.dimensions?.length) return { reason: 'connectorArray' };
    if (connector.clocks?.length) return { reason: 'connectorClocked' };
    return null;
}

// Unit conversion from `fromUnit` to `toUnit`: first SSP/FMI BaseUnit definitions (`units`), then src/units.mjs's catalogue for
// names alone (strictly matching SI dimensions so no cycle/angle assumption is applied silently). Returns `{ factor, offset }` or null.
export function resolveUnitConversion(fromUnit, toUnit, units = []) {
    const byBase = sspUnitConversion(fromUnit, toUnit, units);
    if (byBase) return byBase;
    const parsedFrom = parseUnit(fromUnit);
    const parsedTo = parseUnit(toUnit);
    if (parsedFrom && parsedTo && sameDimension(parsedFrom, parsedTo)) {
        const converted = catalogueUnitConversion(parsedFrom, parsedTo);
        if (!converted.error) return { factor: converted.scale, offset: converted.offset };
    }
    return null;
}

// A connection's transform from its unit conversion (unless suppressed) and explicit transformation element.
// SSP 2.0.1 §5.3.2 (and SystemStructureCommon.xsd): automatic unit conversions run *prior* to a LinearTransformation, so the
// source value is already converted to the target unit before `factor * value + offset` is applied:
//   target = lFactor * (uFactor * source + uOffset) + lOffset
//          = (lFactor * uFactor) * source + (lFactor * uOffset + lOffset)
function resolveConnectionTransform({ connection, fromConnector, toConnector, fromUnit, toUnit, units, enumerations, name }) {
    let appliedConversion = null;
    if (fromUnit && toUnit && fromUnit !== toUnit && !connection.suppressUnitConversion) {
        const conversion = resolveUnitConversion(fromUnit, toUnit, units);
        if (!conversion) {
            return { transform: null, appliedConversion: null, refused: { kind: 'refused', reason: 'unitConversionUnknown', detail: `${fromUnit} → ${toUnit}` } };
        }
        if (conversion.factor !== 1 || conversion.offset !== 0) {
            appliedConversion = { name, from: fromUnit, to: toUnit, factor: conversion.factor, offset: conversion.offset };
        }
    }
    const transformation = connection.transformation;
    if (!transformation) {
        if (!appliedConversion) return { transform: null, appliedConversion: null, refused: null };
        return { transform: { factor: appliedConversion.factor, offset: appliedConversion.offset, from: 'units' }, appliedConversion, refused: null };
    }
    if (transformation.kind === 'linear') {
        const lFactor = transformation.factor ?? 1;
        const lOffset = transformation.offset ?? 0;
        const uFactor = appliedConversion?.factor ?? 1;
        const uOffset = appliedConversion?.offset ?? 0;
        const factor = lFactor * uFactor;
        const offset = lFactor * uOffset + lOffset;
        return { transform: { factor, offset, from: 'linear' }, appliedConversion, refused: null };
    }
    if (transformation.kind === 'boolean') {
        const map = transformation.entries.map((entry) => [entry.source ? 1 : 0, entry.target ? 1 : 0]);
        return { transform: { map, from: 'map' }, appliedConversion: null, refused: null };
    }
    if (transformation.kind === 'integer') {
        const map = transformation.entries.map((entry) => [Number(entry.source), Number(entry.target)]);
        return { transform: { map, from: 'map' }, appliedConversion: null, refused: null };
    }
    if (transformation.kind === 'enumeration') {
        const startEnumName = fromConnector?.type?.enumeration;
        const endEnumName = toConnector?.type?.enumeration;
        const startEnum = (enumerations ?? []).find((item) => item.name === startEnumName);
        const endEnum = (enumerations ?? []).find((item) => item.name === endEnumName);
        if (startEnum && endEnum) {
            const startMap = new Map(startEnum.items.map((item) => [item.name, Number(item.value)]));
            const endMap = new Map(endEnum.items.map((item) => [item.name, Number(item.value)]));
            const map = [];
            let allFound = true;
            for (const entry of transformation.entries) {
                const from = startMap.get(entry.source);
                const to = endMap.get(entry.target);
                if (!Number.isFinite(from) || !Number.isFinite(to)) { allFound = false; break; }
                map.push([from, to]);
            }
            if (allFound && map.length) return { transform: { map, from: 'map' }, appliedConversion: null, refused: null };
        }
        return { transform: null, appliedConversion: null, refused: { kind: 'notYet', reason: 'enumerations', stage: 3, detail: [startEnumName, endEnumName].filter(Boolean).join(' → ') } };
    }
    return { transform: null, appliedConversion: null, refused: { kind: 'refused', reason: 'transformation', detail: String(transformation.kind ?? '') } };
}

// Translates a node/subsystem subtree inside an expanded component instance by `offset`.
function shiftInstanceSubtree(document, subsystemId, offset) {
    const [dx, dy, dz] = offset;
    if (!dx && !dy && !dz) return;
    const inside = new Set([subsystemId]);
    let grew = true;
    while (grew) {
        grew = false;
        for (const subsystem of document.subsystems ?? []) {
            if (!inside.has(subsystem.id) && inside.has(subsystem.parentSubsystemId)) {
                inside.add(subsystem.id);
                grew = true;
            }
        }
    }
    for (const node of document.nodes ?? []) {
        if (inside.has(node.subsystemId)) {
            node.position = [round((node.position?.[0] ?? 0) + dx), round((node.position?.[1] ?? 0) + dy), round((node.position?.[2] ?? 0) + dz)];
        }
    }
    for (const subsystem of document.subsystems ?? []) {
        if (inside.has(subsystem.id) && subsystem.id !== subsystemId) {
            subsystem.position = [round((subsystem.position?.[0] ?? 0) + dx), round((subsystem.position?.[1] ?? 0) + dy), round((subsystem.position?.[2] ?? 0) + dz)];
        }
    }
}

// Collects all FMU units from `fmus` and any `nestedSystems` so BaseUnit conversions see definitions from FMU modelDescriptions.
function collectFmuUnits(fmus, nestedSystems) {
    const collected = [];
    for (const fmu of (fmus ?? new Map()).values()) {
        if (fmu?.ports?.units?.length) collected.push(...fmu.ports.units);
    }
    for (const nested of (nestedSystems ?? new Map()).values()) {
        if (nested?.fmus) collected.push(...collectFmuUnits(nested.fmus, nested.nestedSystems));
    }
    return collected;
}

// The project document for `ssd` and the report of what it leaves out. `fmus` maps each FMU component's name to what the main
// process made of its file: { guid, version, ports } (ports as describeInstalledFmuPorts gives them), or { refused: { reason,
// detail } }. `nestedSystems` maps each nested `System` element or SSD/SSP component's name to `{ ssd, fmus, readText,
// nestedSystems, sspOrigin }` (or `{ refused: { reason, detail } }`). `readText(source, { base, component })` gives the text of a
// parameter set or mapping a binding names (base "SSD" or "component"), or throws.
function sspProjectDocumentCore({
    ssd, ssdName = 'SystemStructure.ssd', fileName = '', fmus = new Map(), nestedSystems = new Map(),
    readText = () => { throw new Error('no file'); }, inheritedUnits = [], inheritedEnumerations = [], resolveParameters = true,
    idCounter = null
}) {
    const counter = idCounter ?? { value: 0 };
    const newId = () => { counter.value += 1; return counter.value; };
    const items = [];
    const report = (kind, what, name, reason, extra = {}) => items.push({ kind, what, name, reason, ...extra });
    const unitConversions = [];
    const renamed = [];
    const system = ssd.system;
    const systemName = system.name;
    const allUnits = [...(ssd.units ?? []), ...inheritedUnits, ...collectFmuUnits(fmus, nestedSystems)];
    const allEnumerations = [...(ssd.enumerations ?? []), ...inheritedEnumerations];

    // ---- Components (FMUs and nested systems / SSD / SSP packages) --------------------------------------------------------
    const fmuNodes = []; // top-level FMU node entries: { element, node, ports, connectors, refusedConnectors }
    const nestedEntries = []; // nested system instances: { element, subsystemId, definitionId, name, portsOfMap, ... }
    const elementNodes = new Map(); // element name → FMU entry OR nested entry
    const takenNames = [];
    const nestedDocuments = []; // [{ name, subsystemId, definitionId, doc, sspOrigin, nestedPortsOf, nestedSinks, childElementMap, childSystemConnectors }]
    const allPortsOf = new Map(); // node.implementation → ports (including nodes inside nested instances)
    const allSinks = new Set(); // "nodeId:key" of inputs already bound by a connection (including inside nested instances)
    const allStepNodes = []; // for runConfigurationFor (including FMUs inside nested instances)
    const pendingNestedBuilds = [];

    for (const element of system.elements ?? []) {
        const name = element.name;
        if (element.kind === 'signalDictionaryReference') { report('notYet', 'component', name, 'signalDictionary', { stage: 3 }); continue; }
        if (element.kind === 'system') {
            const nested = nestedSystems.get(name);
            if (!nested) {
                // Direct caller of sspProjectDocument without pre-built nestedSystems map: treat the inline System directly.
                const subSsd = {
                    version: ssd.version, name, system: element, units: [], enumerations: [],
                    defaultExperiment: ssd.defaultExperiment, ...(ssd.generationTool ? { generationTool: ssd.generationTool } : {})
                };
                pendingNestedBuilds.push({ element, subSsd, fmus: new Map(), readText, nestedSystems: new Map(), sspOrigin: { kind: 'system' } });
            } else if (nested.refused) {
                report('refused', 'component', name, nested.refused.reason, nested.refused.detail ? { detail: nested.refused.detail } : {});
            } else {
                pendingNestedBuilds.push({ element, subSsd: nested.ssd, fmus: nested.fmus, readText: nested.readText ?? readText, nestedSystems: nested.nestedSystems ?? new Map(), sspOrigin: nested.sspOrigin ?? { kind: 'system' } });
            }
            if (element.geometry?.iconSource !== undefined) report('notKept', 'icon', name, 'icon');
            if (element.geometry?.rotation) report('notKept', 'rotation', name, 'rotation');
            continue;
        }
        if (element.source === undefined) { report('notYet', 'component', name, 'abstract', { stage: 3 }); continue; }
        if (element.source === '') { report('refused', 'component', name, 'emptySource'); continue; }
        const type = element.type;
        if (isNestedType(type)) {
            const resolved = packagePath(element.source);
            if (resolved.refused) { report('refused', 'component', name, resolved.refused === 'climbs' ? 'sourceClimbs' : 'sourceAbsolute', { detail: element.source }); continue; }
            const nested = nestedSystems.get(name);
            if (!nested) { report('refused', 'component', name, 'missingFile', { detail: element.source }); continue; }
            if (nested.refused) { report('refused', 'component', name, nested.refused.reason, nested.refused.detail ? { detail: nested.refused.detail } : {}); continue; }
            pendingNestedBuilds.push({
                element, subSsd: nested.ssd, fmus: nested.fmus, readText: nested.readText ?? readText, nestedSystems: nested.nestedSystems ?? new Map(),
                sspOrigin: nested.sspOrigin ?? { kind: type === sspComponentType ? 'ssp' : 'ssd', source: element.source, ...(resolved.fragment ? { variant: resolved.fragment } : {}) }
            });
            if (element.geometry?.iconSource !== undefined) report('notKept', 'icon', name, 'icon');
            if (element.geometry?.rotation) report('notKept', 'rotation', name, 'rotation');
            continue;
        }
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
        const entry = { kind: 'fmu', element, node, ports, connectors, refusedConnectors };
        elementNodes.set(name, entry);
        fmuNodes.push(entry);
        allPortsOf.set(node.id, ports);
        allStepNodes.push({ name: node.name, fmuName: ports.name, substeps: 1, internalStep: ports.about?.coSimulation?.fixedInternalStepSize });
        if (element.geometry?.iconSource !== undefined) report('notKept', 'icon', name, 'icon');
        if (element.geometry?.rotation) report('notKept', 'rotation', name, 'rotation');
    }

    // ---- Build nested system component documents --------------------------------------------------------------------------
    for (const pending of pendingNestedBuilds) {
        const name = pending.element.name;
        const subResult = sspProjectDocumentCore({
            ssd: pending.subSsd, ssdName: pending.sspOrigin.variant ?? 'SystemStructure.ssd', fileName: pending.sspOrigin.source ?? '',
            fmus: pending.fmus, nestedSystems: pending.nestedSystems, readText: pending.readText,
            inheritedUnits: allUnits, inheritedEnumerations: allEnumerations, resolveParameters: false, idCounter: counter
        });
        const subName = distinctPartName(name, takenNames);
        takenNames.push(subName);
        const { sspImport: _subRecord, ...componentDoc } = subResult.document;
        // Merge child report items, conversions and renamings with their hierarchical prefix.
        for (const item of subResult.report.notBroughtIn) {
            if (item.what === 'waypoints') items.push(item);
            else items.push({ ...item, name: `${name}.${item.name}` });
        }
        for (const conversion of subResult.report.unitConversions ?? []) {
            unitConversions.push({ ...conversion, name: `${name}.${conversion.name}` });
        }
        for (const stepNode of subResult.allStepNodes) allStepNodes.push(stepNode);
        nestedDocuments.push({
            element: pending.element, name, subName, componentDoc, sspOrigin: pending.sspOrigin,
            subPortsOf: subResult.allPortsOf, subSinks: subResult.allSinks,
            subSystemConnectors: subResult.systemConnectors, subParamTargets: subResult.paramTargets
        });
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

    // ---- Assemble initial document and place nested system instances ------------------------------------------------------
    const fmuDocumentNodes = fmuNodes.map((entry) => entry.node);
    const portDocumentNodes = portNodes.map((entry) => entry.node);
    // Port states say they are Updates; the FMU nodes then say their states' kinds too, as the canvas makes them when a port is
    // added to a model (sayKindsAlike), their numbers unchanged.
    const edges = [];
    sayKindsAlike(portDocumentNodes, fmuDocumentNodes, edges);
    for (const entry of fmuNodes) entry.node.implementation = implementationForFile(entry.node.implementation);
    const projectName = ssd.name || systemName;
    let document = {
        format: 'konjugate', version: 1, metadata: { units: 'SI' },
        nodes: [...fmuDocumentNodes, ...portDocumentNodes], edges,
        ...(sharedParameters.length ? { sharedParameters } : {}),
        runConfigurations: [{ id: newId(), name: 'Default', globalTimeStep: 0.01, outputInterval: 0.01 }],
        activeRunConfigurationId: counter.value
    };
    for (const { node, direction } of portNodes) {
        const name = node.name;
        const kept = [...name].length > portNameLimit ? [...name].slice(0, portNameLimit).join('').trim() : name;
        if (kept !== name) renamed.push({ kind: 'port', id: node.id, original: name, name: kept });
        document = declareRootPort(document, { stateId: node.states[0].id, name: kept, direction, componentName: projectName }).document;
    }

    // Place each nested system component document as a component definition + one instance.
    for (const nested of nestedDocuments) {
        const placed = placeComponent(document, nested.componentDoc, { name: nested.subName, position: [0, 0, 0], allocateId: newId });
        document = placed.document;
        const definition = document.subsystemDefinitions.find((item) => item.id === placed.definitionId);
        if (definition) definition.sspOrigin = nested.sspOrigin;
        if (nested.subName !== nested.name) renamed.push({ kind: 'subsystem', id: placed.subsystemId, original: nested.name, name: nested.subName });

        // Map old ids inside nested.componentDoc (including deeper nested subsystems for 3+ levels) to expanded entities in `document`.
        const defNodeIdToProj = new Map();
        const defStateIdToProj = new Map();
        const defSharedIdToProj = new Map();
        const defSubIdToProj = new Map();
        const deepNodesByDefKey = new Map();
        const insideSub = new Set([placed.subsystemId]);
        let grew = true;
        while (grew) {
            grew = false;
            for (const sub of document.subsystems ?? []) {
                if (!insideSub.has(sub.id) && insideSub.has(sub.parentSubsystemId)) { insideSub.add(sub.id); grew = true; }
            }
        }
        for (const sub of document.subsystems ?? []) {
            if (insideSub.has(sub.id) && sub.definitionKey != null) defSubIdToProj.set(sub.definitionKey, sub.id);
        }
        for (const node of document.nodes ?? []) {
            if (!insideSub.has(node.subsystemId) || node.definitionKey == null) continue;
            deepNodesByDefKey.set(node.definitionKey, node);
            if (node.subsystemId === placed.subsystemId) defNodeIdToProj.set(node.definitionKey, node.id);
            if (nested.subPortsOf.has(node.definitionKey)) allPortsOf.set(node.id, nested.subPortsOf.get(node.definitionKey));
            for (const state of node.states ?? []) {
                if (state.definitionKey != null) defStateIdToProj.set(state.definitionKey, state.id);
            }
        }
        for (const shared of document.sharedParameters ?? []) {
            if (insideSub.has(shared.subsystemId) && shared.definitionKey != null) {
                defSharedIdToProj.set(shared.definitionKey, shared);
            }
        }
        for (const sink of nested.subSinks) {
            const colon = sink.indexOf(':');
            const oldNodeId = Number(sink.slice(0, colon));
            const key = sink.slice(colon + 1);
            const mappedNode = deepNodesByDefKey.get(oldNodeId);
            if (mappedNode) allSinks.add(`${mappedNode.id}:${key}`);
        }

        const connectors = new Map();
        const refusedConnectors = new Set();
        const subRef = nested.element.connectors ?? [];
        for (const [connName, info] of nested.subSystemConnectors) {
            if (info.kind === 'in' || info.kind === 'out') {
                const projNodeId = defNodeIdToProj.get(info.node.id);
                const projStateId = defStateIdToProj.get(info.stateId);
                if (projNodeId != null && projStateId != null) {
                    connectors.set(connName, {
                        role: info.kind === 'in' ? 'portOut' : 'output',
                        nodeId: projNodeId, stateId: projStateId,
                        unit: info.node.states[0].unit || undefined
                    });
                }
            } else if (info.kind === 'parameter') {
                const projShared = defSharedIdToProj.get(info.shared.id);
                if (projShared) {
                    connectors.set(connName, {
                        role: 'nestedParameter', shared: projShared, subsystemId: placed.subsystemId,
                        parameterKey: projShared.definitionKey, unit: projShared.unit
                    });
                }
            }
        }
        for (const connector of subRef) {
            const problem = connectorProblem(connector);
            const where = `${nested.name}.${connector.name}`;
            if (problem) { report('refused', 'connector', where, problem.reason, problem.detail ? { detail: problem.detail } : {}); refusedConnectors.add(connector.name); continue; }
            if (connectors.has(connector.name)) continue;
            report('refused', 'connector', where, 'noSuchVariable');
            refusedConnectors.add(connector.name);
        }

        // Compose the child's flat parameter-target map into outer IDs (works to any nesting depth).
        const remappedTargets = new Map();
        for (const [relPath, target] of nested.subParamTargets) {
            const fullPath = `${nested.name}.${relPath}`;
            if (target.kind === 'input') {
                const projNode = deepNodesByDefKey.get(target.node.id);
                if (projNode) remappedTargets.set(fullPath, { ...target, node: projNode });
            } else if (target.kind === 'portState') {
                const projNode = deepNodesByDefKey.get(target.nodeId);
                const projStateId = defStateIdToProj.get(target.stateId);
                const projState = projNode?.states?.find((state) => state.id === projStateId);
                if (projState) remappedTargets.set(fullPath, { kind: 'portState', nodeId: projNode.id, stateId: projState.id, state: projState, unit: target.unit });
            } else if (target.kind === 'shared') {
                const projShared = defSharedIdToProj.get(target.shared.id);
                if (projShared) {
                    remappedTargets.set(fullPath, {
                        kind: 'nestedParameter', subsystemId: placed.subsystemId,
                        parameterKey: projShared.definitionKey, shared: projShared, unit: target.unit
                    });
                }
            } else if (target.kind === 'nestedParameter') {
                const projShared = defSharedIdToProj.get(target.shared.id);
                const projSubId = defSubIdToProj.get(target.subsystemId) ?? placed.subsystemId;
                if (projShared) {
                    remappedTargets.set(fullPath, {
                        kind: 'nestedParameter', subsystemId: projSubId,
                        parameterKey: projShared.definitionKey, shared: projShared, unit: target.unit
                    });
                }
            }
        }

        const entry = {
            kind: 'nested', element: nested.element, name: nested.subName, subsystemId: placed.subsystemId, definitionId: placed.definitionId,
            position: [0, 0, 0], connectors, refusedConnectors, remappedTargets
        };
        nestedEntries.push(entry);
        elementNodes.set(nested.name, entry);
    }

    // ---- Connections -------------------------------------------------------------------------------------------------------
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
    let waypoints = 0;
    for (const item of connections) {
        const { connection, start, end, name } = item;
        if (connection.geometry) waypoints += 1;
        if (into.get(`${end.element ?? ''}\u0000${end.connector}`).length > 1) { report('refused', 'connection', name, 'twoIntoOne', { detail: label(end.element, end.connector) }); continue; }
        const from = endpoint(start);
        const to = endpoint(end);
        if (from.missing || to.missing) { report('refused', 'connection', name, 'endNotBroughtIn', { detail: from.missing ?? to.missing }); continue; }
        const fromConnector = connectorOf(start.element, start.connector);
        const toConnector = connectorOf(end.element, end.connector);
        const fromUnit = connectorUnit(fromConnector) ?? from.unit;
        const toUnit = connectorUnit(toConnector) ?? to.unit;
        const { transform, appliedConversion, refused } = resolveConnectionTransform({
            connection, fromConnector, toConnector, fromUnit, toUnit, units: allUnits, enumerations: allEnumerations, name
        });
        if (refused) { report(refused.kind, 'connection', name, refused.reason, { ...(refused.stage ? { stage: refused.stage } : {}), ...(refused.detail ? { detail: refused.detail } : {}) }); continue; }
        if (from.role === 'output' && to.role === 'input') {
            const liveNode = document.nodes.find((candidate) => candidate.id === to.node.id);
            const binding = fmuInputBinding(to.port.key, { nodeId: from.nodeId, stateId: from.stateId }, liveNode.id);
            if (transform) binding.transform = transform;
            setBinding(liveNode, binding);
            allSinks.add(`${liveNode.id}:${to.port.key}`);
            if (appliedConversion) unitConversions.push(appliedConversion);
        } else if (from.role === 'parameter' && to.role === 'input') {
            const liveNode = document.nodes.find((candidate) => candidate.id === to.node.id);
            const binding = { key: to.port.key, kind: 'parameter', sharedParameterId: from.shared.id };
            if (transform) binding.transform = transform;
            setBinding(liveNode, binding);
            allSinks.add(`${liveNode.id}:${to.port.key}`);
            if (appliedConversion) unitConversions.push(appliedConversion);
        } else if (from.role === 'output' && to.role === 'portOut') {
            document.edges.push(settingRelationship({ id: newId(), source: { nodeId: from.nodeId, stateId: from.stateId }, target: { nodeId: to.nodeId, stateId: to.stateId }, nodes: document.nodes, transform }));
            if (appliedConversion) unitConversions.push(appliedConversion);
        } else if (from.role === 'parameter' && to.role === 'nestedParameter' && !transform) {
            document = setInstanceParameter(document, to.subsystemId, to.parameterKey, { sharedParameterId: from.shared.id }, { allocateId: newId });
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
            if (own.kind === 'in') return { role: 'output', nodeId: own.node.id, stateId: own.stateId, unit: own.node.states[0].unit || undefined };
            if (own.kind === 'out') return { role: 'portOut', nodeId: own.node.id, stateId: own.stateId, unit: own.node.states[0].unit || undefined };
            return { role: 'parameter', shared: own.shared, unit: own.shared.unit };
        }
        const entry = elementNodes.get(element);
        if (!entry) return { missing: element };
        if (entry.refusedConnectors.has(connector)) return { missing: `${element}.${connector}` };
        const found = entry.connectors.get(connector);
        if (!found) return { missing: `${element}.${connector}` };
        if (entry.kind === 'nested') return found;
        if (found.role === 'output') return { role: 'output', nodeId: entry.node.id, stateId: found.stateId, unit: found.port.unit };
        return { role: 'input', node: entry.node, port: found.port, unit: found.port.unit };
    }

    // Flat map of every parameter target in this system (for hierarchical resolution when placed inside a parent system).
    const paramTargets = new Map();
    for (const [connName, info] of systemConnectors) {
        if (info.kind === 'parameter') paramTargets.set(connName, { kind: 'shared', shared: info.shared, unit: info.shared.unit });
        else if (info.kind === 'in') paramTargets.set(connName, { kind: 'portState', nodeId: info.node.id, stateId: info.stateId, state: info.node.states[0], unit: info.node.states[0].unit || undefined });
    }
    for (const entry of fmuNodes) {
        for (const [connName, found] of entry.connectors) {
            if (found.role !== 'input' || entry.refusedConnectors.has(connName)) continue;
            const connector = entry.element.connectors?.find((item) => item.name === connName);
            paramTargets.set(`${entry.element.name}.${connName}`, { kind: 'input', node: entry.node, port: found.port, unit: connectorUnit(connector) ?? found.port.unit });
        }
    }
    for (const entry of nestedEntries) {
        for (const [fullPath, target] of entry.remappedTargets) paramTargets.set(fullPath, target);
    }

    // ---- Parameter values (resolved once at the top level with full SSP 2.0.1 §5.2.3 priority) ----------------------------
    if (resolveParameters) {
        const resolveSystem = (component) => {
            if (component.kind === 'system') {
                const nested = nestedSystems.get(component.name);
                if (nested?.ssd) return { system: nested.ssd.system, readFile: nested.readText ?? readText, units: nested.ssd.units ?? [] };
                return { system: component, readFile: readText, units: ssd.units ?? [] };
            }
            if (isNestedType(component.type)) {
                const nested = nestedSystems.get(component.name);
                if (nested?.ssd) return { system: nested.ssd.system, readFile: nested.readText ?? readText, units: nested.ssd.units ?? [] };
            }
            return null;
        };
        const resolved = resolveParameterValues(system, { readFile: (source, where) => readText(source, where), resolveSystem, units: allUnits });
        for (const problem of resolved.problems) {
            report('refused', 'parameterFile', problem.origin, 'parameterFile', { detail: problem.error ? localizedMessage(problem.error) : '' });
        }
        for (const [name, entry] of resolved.values) {
            const target = paramTargets.get(name) ?? null;
            const convertUnit = (from, to, entryUnits) => resolveUnitConversion(from, to, [...entryUnits, ...allUnits]);
            // SSP 2.0.1 §5.3.2: unit conversion runs before any linear transformation inside parameterNumber.
            const number = parameterNumber(entry, { targetUnit: target?.unit ?? null, convertUnit });
            if (number.reason && number.reason !== 'unitConversion') {
                const notYet = number.reason === 'enumeration';
                report(notYet ? 'notYet' : 'refused', 'parameter', name, `value.${number.reason}`, { ...(notYet ? { stage: 3 } : {}), ...(number.type ? { detail: number.type } : {}), origin: entry.origin });
                continue;
            }
            if (!target) { report('refused', 'parameter', name, 'valueMatchesNothing', { origin: entry.origin }); continue; }
            if (number.reason === 'unitConversion') {
                report('refused', 'parameter', name, 'valueUnit', { detail: `${number.fromUnit} → ${number.toUnit}`, origin: entry.origin });
                continue;
            }
            const value = number.value;
            if (target.kind === 'input') {
                const liveNode = document.nodes.find((candidate) => candidate.id === target.node.id);
                if (!liveNode) continue;
                if (allSinks.has(`${liveNode.id}:${target.port.key}`)) { report('refused', 'parameter', name, 'valueBesideConnection', { origin: entry.origin }); continue; }
                setBinding(liveNode, { key: target.port.key, kind: 'value', value });
            } else if (target.kind === 'shared') {
                const liveShared = (document.sharedParameters ?? []).find((candidate) => candidate.id === target.shared.id);
                if (liveShared) liveShared.value = value;
            } else if (target.kind === 'nestedParameter') {
                document = setInstanceParameter(document, target.subsystemId, target.parameterKey, value, { allocateId: newId });
            } else if (target.kind === 'portState') {
                const liveNode = document.nodes.find((candidate) => candidate.id === target.nodeId);
                const liveState = liveNode?.states?.find((candidate) => candidate.id === target.stateId);
                if (liveState) liveState.initialValue = value;
            }
        }
    }

    // ---- What else the file holds ------------------------------------------------------------------------------------------
    if ((ssd.enumerations ?? []).length) report('notYet', 'enumerations', ssd.enumerations.map((item) => item.name).join(', '), 'enumerations', { stage: 3 });
    if ((system.signalDictionaries ?? []).length) report('notYet', 'signalDictionary', system.signalDictionaries.map((item) => item.name).join(', '), 'signalDictionary', { stage: 3 });
    for (const note of system.notes ?? []) report('notKept', 'note', note.text, 'note');
    const experiment = ssd.defaultExperiment;
    if (experiment?.startTime && experiment.startTime !== 0) report('notKept', 'experiment', String(experiment.startTime), 'startTime', { detail: String(experiment.startTime) });

    // ---- Layout ------------------------------------------------------------------------------------------------------------
    layOut(fmuNodes, nestedEntries, portNodes, document);

    // ---- The run -----------------------------------------------------------------------------------------------------------
    const runConfiguration = runConfigurationFor(allStepNodes, experiment, newId);
    document.runConfigurations = [runConfiguration];
    document.activeRunConfigurationId = runConfiguration.id;

    // ---- Requirements & report ---------------------------------------------------------------------------------------------
    const requires = documentRequires([], document.nodes, (implementation) => {
        const node = document.nodes.find((candidate) => candidate.implementation === implementation);
        return node ? allPortsOf.get(node.id) ?? null : null;
    }, document.edges);
    if (requires.length) document.requires = requires;
    const record = {
        version: 1, file: fileName, ssd: ssdName, sspVersion: ssd.version, name: projectName, system: systemName,
        ...(ssd.generationTool ? { generationTool: ssd.generationTool } : {}),
        ...(renamed.length ? { renamed } : {}),
        ...(unitConversions.length ? { unitConversions } : {}),
        notBroughtIn: items
    };
    document.sspImport = record;
    return {
        document, report: record, name: projectName,
        allPortsOf, allSinks, allStepNodes, elementNodes, systemConnectors, paramTargets
    };

    function setBinding(node, binding) {
        const bindings = node.implementation.bindings;
        const index = bindings.findIndex((item) => item.key === binding.key);
        if (index >= 0) bindings[index] = binding;
        else bindings.push(binding);
    }
}

// Public function: same options and return shape `{ document, report, name }`.
export function sspProjectDocument(options) {
    const { document, report, name } = sspProjectDocumentCore(options);
    return { document, report, name };
}

// A package's `readText(source, { base, component })`: a file relative to the SSD, or with sourceBase="component" relative to the
// component's own source (inside its FMU or nested .ssp; readComponentText).
export function packageTextReader(pkg) {
    return (source, { base = 'SSD', component = null } = {}) => (base === 'component' && component
        ? readComponentText(pkg, source, component.source)
        : readPackageText(pkg, source));
}

// A sub-package view rooted at the directory containing `ssdPath` inside `parentPkg`.
function subPackageForSsd(parentPkg, ssdPath) {
    const folder = ssdPath.includes('/') ? ssdPath.slice(0, ssdPath.lastIndexOf('/') + 1) : '';
    const fileName = ssdPath.includes('/') ? ssdPath.slice(ssdPath.lastIndexOf('/') + 1) : ssdPath;
    const resolveInParent = (relPath) => {
        const resolved = packagePath(relPath);
        if (resolved.refused) return null;
        const joined = `${folder}${resolved.path}`;
        const checked = packagePath(joined);
        return checked.refused ? null : checked.path;
    };
    return {
        kind: 'ssd', fileName, ssds: [fileName],
        archiveId: parentPkg.archiveId ?? parentPkg.fileName ?? 'root',
        resolvePath: resolveInParent,
        read: (relPath) => {
            if (relPath === fileName) return parentPkg.read(ssdPath);
            const target = resolveInParent(relPath);
            return target ? parentPkg.read(target) : null;
        }
    };
}

// Total uncompressed bytes held by an unzipped SSP package.
function packageExpandedBytes(pkg) {
    let total = 0;
    for (const name of pkg.names ?? []) total += pkg.read(name)?.length ?? 0;
    return total;
}

// Prepares all FMUs and nested systems (inline System elements and SSD/SSP components) recursively, enforcing nesting depth,
// cumulative archive count and expanded-byte budgets, and caching unzipped nested archives by canonical archiveId.
async function prepareSystemContents(pkg, ssd, { prepareFmu, pkgKey, visited, preparedCache, budget, depth }) {
    const fmus = new Map();
    const nestedSystems = new Map();
    const archiveId = pkg.archiveId ?? pkg.fileName ?? 'root';
    for (const element of ssd.system.elements ?? []) {
        if (element.kind === 'system') {
            if (depth + 1 > budget.maxDepth) {
                nestedSystems.set(element.name, { refused: { reason: 'nestedDepth', detail: element.name } });
                continue;
            }
            const subSsd = {
                version: ssd.version, name: element.name, system: element, units: [], enumerations: [],
                defaultExperiment: ssd.defaultExperiment, ...(ssd.generationTool ? { generationTool: ssd.generationTool } : {})
            };
            const contents = await prepareSystemContents(pkg, subSsd, { prepareFmu, pkgKey, visited, preparedCache, budget, depth: depth + 1 });
            nestedSystems.set(element.name, { ssd: subSsd, fmus: contents.fmus, nestedSystems: contents.nestedSystems, readText: packageTextReader(pkg), sspOrigin: { kind: 'system' } });
            continue;
        }
        if (element.kind !== 'component' || element.source === undefined || element.source === '') continue;
        if (isNestedType(element.type)) {
            const resolved = packagePath(element.source);
            if (resolved.refused) continue;
            if (depth + 1 > budget.maxDepth) {
                nestedSystems.set(element.name, { refused: { reason: 'nestedDepth', detail: element.source } });
                continue;
            }
            if (element.type === sspComponentType) {
                const sameArchive = !resolved.path;
                const subArchiveId = sameArchive ? archiveId : `${archiveId}!${resolved.path}`;
                const subSsdRef = resolved.fragment || (sameArchive ? pkg.ssds[0] : 'SystemStructure.ssd');
                const key = `ssp:${subArchiveId}#${subSsdRef}`;
                if (visited.has(key)) { nestedSystems.set(element.name, { refused: { reason: 'nestedCycle', detail: element.source } }); continue; }
                let cached = sameArchive ? { subPkg: pkg, sha256: pkg.sha256 ?? null } : budget.archiveCache.get(subArchiveId) ?? null;
                if (!cached) {
                    const bytes = pkg.read(resolved.path);
                    if (!bytes) { nestedSystems.set(element.name, { refused: { reason: 'missingFile', detail: element.source } }); continue; }
                    if (budget.archiveCount + 1 > budget.maxArchives) {
                        nestedSystems.set(element.name, { refused: { reason: 'nestedLimit', detail: element.source } });
                        continue;
                    }
                    try {
                        const fileName = resolved.path.split('/').pop();
                        const subPkg = readSspArchive(bytes, { fileName });
                        const expanded = packageExpandedBytes(subPkg);
                        if (budget.expandedBytes + expanded > budget.maxExpandedBytes) {
                            nestedSystems.set(element.name, { refused: { reason: 'nestedLimit', detail: element.source } });
                            continue;
                        }
                        budget.archiveCount += 1;
                        budget.expandedBytes += expanded;
                        const sha256 = await sha256Hex(bytes);
                        subPkg.archiveId = subArchiveId;
                        subPkg.sha256 = sha256;
                        cached = { subPkg, sha256, fileName };
                        budget.archiveCache.set(subArchiveId, cached);
                    } catch (error) {
                        nestedSystems.set(element.name, { refused: { reason: 'nestedUnreadable', detail: localizedMessage(error) } });
                        continue;
                    }
                }
                const { subPkg, sha256 } = cached;
                const subSsdName = resolved.fragment || subPkg.ssds[0];
                if (!subPkg.ssds.includes(subSsdName)) { nestedSystems.set(element.name, { refused: { reason: 'noVariant', detail: element.source } }); continue; }
                const hashKey = sha256 ? `ssp-hash:${sha256}#${subSsdName}` : null;
                if (visited.has(`ssp:${subArchiveId}#${subSsdName}`) || (hashKey && visited.has(hashKey))) {
                    nestedSystems.set(element.name, { refused: { reason: 'nestedCycle', detail: element.source } });
                    continue;
                }
                try {
                    const subSsd = readPackageSsd(subPkg, subSsdName);
                    const nextVisited = new Set([...visited, `ssp:${subArchiveId}#${subSsdName}`, ...(hashKey ? [hashKey] : [])]);
                    const contents = await prepareSystemContents(subPkg, subSsd, { prepareFmu, pkgKey: `ssp:${subArchiveId}#${subSsdName}`, visited: nextVisited, preparedCache, budget, depth: depth + 1 });
                    const fileName = sameArchive ? pkg.fileName : resolved.path.split('/').pop();
                    nestedSystems.set(element.name, {
                        ssd: subSsd, fmus: contents.fmus, nestedSystems: contents.nestedSystems, readText: packageTextReader(subPkg),
                        sspOrigin: { kind: 'ssp', source: element.source, fileName, ...(sha256 ? { sha256 } : {}), ...(resolved.fragment ? { variant: resolved.fragment } : {}) }
                    });
                } catch (error) {
                    nestedSystems.set(element.name, { refused: { reason: 'nestedUnreadable', detail: localizedMessage(error) } });
                }
            } else {
                if (resolved.fragment !== null) { nestedSystems.set(element.name, { refused: { reason: 'componentType', detail: element.source } }); continue; }
                const canonicalPath = pkg.resolvePath ? pkg.resolvePath(resolved.path) : resolved.path;
                const key = `ssd:${archiveId}#${canonicalPath ?? resolved.path}`;
                if (visited.has(key)) { nestedSystems.set(element.name, { refused: { reason: 'nestedCycle', detail: element.source } }); continue; }
                const bytes = pkg.read(resolved.path);
                if (!bytes) { nestedSystems.set(element.name, { refused: { reason: 'missingFile', detail: element.source } }); continue; }
                try {
                    const sha256 = await sha256Hex(bytes);
                    const fileName = resolved.path.split('/').pop();
                    const subSsd = parseSsd(new TextDecoder().decode(bytes), resolved.path);
                    const subPkg = subPackageForSsd(pkg, canonicalPath ?? resolved.path);
                    const nextVisited = new Set([...visited, key]);
                    const contents = await prepareSystemContents(subPkg, subSsd, { prepareFmu, pkgKey: key, visited: nextVisited, preparedCache, budget, depth: depth + 1 });
                    nestedSystems.set(element.name, {
                        ssd: subSsd, fmus: contents.fmus, nestedSystems: contents.nestedSystems, readText: packageTextReader(subPkg),
                        sspOrigin: { kind: 'ssd', source: element.source, fileName, sha256 }
                    });
                } catch (error) {
                    nestedSystems.set(element.name, { refused: { reason: 'nestedUnreadable', detail: localizedMessage(error) } });
                }
            }
            continue;
        }
        if (!isFmuType(element.type) || ['ModelExchange', 'ScheduledExecution'].includes(element.implementation)) continue;
        const resolved = packagePath(element.source);
        if (resolved.refused || resolved.fragment !== null) continue;
        const cacheKey = `${pkgKey}\0${resolved.path}`;
        if (!preparedCache.has(cacheKey)) {
            const bytes = pkg.read(resolved.path);
            preparedCache.set(cacheKey, bytes ? await prepareFmu(bytes, { element: element.name, path: resolved.path }) : { refused: { reason: 'missingFile', detail: resolved.path } });
        }
        fmus.set(element.name, preparedCache.get(cacheKey));
    }
    return { fmus, nestedSystems };
}

// A package's system as a project: the root SSD `ssdName` (SystemStructure.ssd, or a variant) read, each FMU it names (including
// inside nested systems and packages) made ready by `prepareFmu(bytes, { element, path })`, each file read once per package, and
// the document built (sspProjectDocument).
export async function importSspSystem(pkg, { ssdName = pkg.ssds[0], prepareFmu, limits = {} }) {
    const ssd = readPackageSsd(pkg, ssdName);
    const archiveId = pkg.archiveId ?? pkg.fileName ?? 'root';
    const rootKey = `ssd:${archiveId}#${ssdName}`;
    const visited = new Set([rootKey, `ssp:${archiveId}#${ssdName}`, ...(pkg.sha256 ? [`ssp-hash:${pkg.sha256}#${ssdName}`] : [])]);
    const preparedCache = new Map();
    const budget = {
        maxDepth: limits.maxDepth ?? sspNestedLimits.maxDepth,
        maxArchives: limits.maxArchives ?? sspNestedLimits.maxArchives,
        maxExpandedBytes: limits.maxExpandedBytes ?? sspNestedLimits.maxExpandedBytes,
        archiveCount: 0,
        expandedBytes: 0,
        archiveCache: new Map()
    };
    const { fmus, nestedSystems } = await prepareSystemContents(pkg, ssd, { prepareFmu, pkgKey: rootKey, visited, preparedCache, budget, depth: 0 });
    return sspProjectDocument({ ssd, ssdName, fileName: pkg.fileName, fmus, nestedSystems, readText: packageTextReader(pkg) });
}

// Places the nodes and nested component instances: by their element geometry where the file gives it (centre of the rectangle, in
// canvas units, centred on the origin), in a row below for the rest; In ports stacked left of everything and Out ports right of it.
function layOut(fmuNodes, nestedEntries, portNodes, document) {
    const items = [
        ...fmuNodes.map((entry) => ({ kind: 'fmu', element: entry.element, target: entry.node })),
        ...nestedEntries.map((entry) => ({ kind: 'nested', element: entry.element, entry }))
    ];
    const placed = items.filter((item) => item.element.geometry);
    const centre = (geometry) => [(geometry.x1 + geometry.x2) / 2, (geometry.y1 + geometry.y2) / 2];
    let middle = [0, 0];
    if (placed.length) {
        const xs = placed.map((item) => centre(item.element.geometry)[0]);
        const ys = placed.map((item) => centre(item.element.geometry)[1]);
        middle = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
    }
    const setItemPosition = (item, position) => {
        if (item.kind === 'fmu') {
            const live = document.nodes.find((candidate) => candidate.id === item.target.id);
            if (live) live.position = position;
            item.target.position = position;
        } else {
            const subsystem = (document.subsystems ?? []).find((candidate) => candidate.id === item.entry.subsystemId);
            if (subsystem) subsystem.position = position;
            item.entry.position = position;
            shiftInstanceSubtree(document, item.entry.subsystemId, position);
        }
    };
    const itemPosition = (item) => (item.kind === 'fmu' ? item.target.position : item.entry.position);
    for (const item of placed) {
        const [x, y] = centre(item.element.geometry);
        setItemPosition(item, [round((x - middle[0]) * canvasUnitsPerMillimetre), round((y - middle[1]) * canvasUnitsPerMillimetre), 0]);
    }
    const unplaced = items.filter((item) => !item.element.geometry);
    const lowest = placed.length ? Math.min(...placed.map((item) => itemPosition(item)[1])) - rowStep : 0;
    unplaced.forEach((item, index) => { setItemPosition(item, [round((index - (unplaced.length - 1) / 2) * rowStep), lowest, 0]); });
    const xs = items.map((item) => itemPosition(item)[0]);
    const ys = items.map((item) => itemPosition(item)[1]);
    const left = (xs.length ? Math.min(...xs) : 0) - portMargin;
    const right = (xs.length ? Math.max(...xs) : 0) + portMargin;
    const top = ys.length ? Math.max(...ys) : 0;
    for (const direction of ['in', 'out']) {
        portNodes.filter((entry) => entry.direction === direction).forEach((entry, index) => {
            const position = [direction === 'in' ? left : right, round(top - index * portStep), 0];
            const live = document.nodes.find((candidate) => candidate.id === entry.node.id);
            if (live) live.position = position;
            entry.node.position = position;
        });
    }
}

// The run: the default experiment's stop time, a step every FMU's fixed internal step allows (or the first FMU's own default step,
// else 0.01 s), results at most about 2000 times.
function runConfigurationFor(stepNodes, experiment, newId) {
    const start = experiment?.startTime ?? 0;
    const stopTime = Number.isFinite(experiment?.stopTime) && experiment.stopTime > start ? experiment.stopTime - start : null;
    const ownStep = stepNodes.map((node) => node.internalStep).find((step) => Number.isFinite(step) && step > 0);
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
