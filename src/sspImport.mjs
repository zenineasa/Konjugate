/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// An SSP system as a Konjugate project (docs/proposals/ssp.md, stages 1 and 2): the model src/sspModel.mjs reads from a system
// structure description becomes a project document, and everything that does not come in is listed in one report, by name and why.
// No DOM and no Node: the main process reads the package and makes each FMU ready (installed, or built here), and hands this module
// what each FMU offers (src/fmuDescription.mjs describeInstalledFmuPorts); the tests call it the same way.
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
// Not in stage 3, and refused for good by name: FMI 1.0 FMUs, an FMU that cannot run here, a source that is absolute or climbs out of
// the package, a missing file, a missing signal dictionary or entry, an unresolved enumeration type or item name, a cyclic nested
// reference, String, Binary and Clock connectors and arrays, two connections into one input or dictionary entry, an unknown or
// incompatible unit conversion. Abstract components, Modelica components, Scheduled Execution FMUs and a component asking for Model
// Exchange of an FMU that does not offer it become placeholder components with their connectors as ports (out ports held at their start
// value, 0 if none) and Replace with its FMU, and are listed in the report with their reason. A component asking for Model Exchange, or
// whose FMU offers only Model Exchange, is an FMU node Konjugate integrates (docs/proposals/modelExchange.md, stage 3).

import { declareRootPort, placeComponent, portNameLimit, pruneRootPorts, setInstanceParameter } from './components.mjs';
import { distinctPartName, fmuInputBinding, settingRelationship } from './boxPorts.mjs';
import { documentRequires, fmiNodeFromPorts, fmuRunsModelExchange, implementationForFile } from './nodeProgram.mjs';
import { portNodeDocument, portSymbolFromName } from './rootPortTerminals.mjs';
import { sayKindsAlike } from './ratesAndUpdates.mjs';
import { fmuStepCheck } from './fmuSteps.mjs';
import { packagePath, readComponentText, readPackageSsd, readPackageText, readSspArchive } from './sspPackage.mjs';
import { konjugateExtraFolder } from './sspIncludedProject.mjs';
import { localizedMessage } from './i18n.mjs';
import { parseUnit, sameDimension, unitConversion as catalogueUnitConversion } from './units.mjs';
import {
    fmuComponentType, modelicaComponentType, parameterNumber, parseSsb, parseSsd, resolveParameterValues, sspComponentType, ssdComponentType,
    unitConversion as sspUnitConversion
} from './sspModel.mjs';

// The canvas units a millimetre of SSP geometry is, and the room between parts laid out where the file gives no geometry.
export const canvasUnitsPerMillimetre = 1 / 5;
const rowStep = 8;
const portStep = 2.6;
const portMargin = 6;
// An In port's node is drawn with its label to its right, towards what it feeds: kept further off, so the label does not cover
// the box beside it (a placeholder's box inside a nested system was hidden under its In port's label and could not be clicked).
const inPortMargin = 12;
// A box's room on the canvas (footprint): its own size, each port column beside it, a port's row in a column of up to six and in a
// longer (compact) one, and the space kept between boxes and left of them for an In port's label.
const boxCore = 2.5;
const portColumn = 3.5;
const portRow = 0.8;
const compactPortRow = 0.5;
const boxGap = 1.5;
const inPortLabelRoom = 4.5;
const maxCanvasUnitsPerMillimetre = 2;

export const sspNestedLimits = Object.freeze({
    maxDepth: 8,
    maxArchives: 64,
    maxExpandedBytes: 512 * 1024 * 1024
});

// Konjugate's own data in an SSD (src/sspExport.mjs writes it): an `ssc:Annotation` of type "com.konjugate" holding one element
// named `name`, whose attributes are returned (as text), or null. Other tools ignore it; so does Konjugate, apart from these.
export const konjugateAnnotationType = 'com.konjugate';
export function konjugateAnnotation(annotations, name) {
    for (const annotation of annotations ?? []) {
        if (annotation?.attributes?.type !== konjugateAnnotationType) continue;
        const inner = (annotation.children ?? []).find((child) => child?.name === name);
        if (inner) return inner.attributes ?? {};
    }
    return null;
}
const positiveNumber = (text) => { const value = Number(text); return Number.isFinite(value) && value > 0 ? value : null; };

// The annotations in an SSD from other tools: counted, for the export to say they do not come back.
// Other tools' annotations, which export does not write back: how many, and the tools they are for (each one's `type`, as the file names
// it, in the order first met), for the export notice to say which.
function foreignAnnotations(ssd) {
    let count = 0;
    const types = [];
    const add = (annotations) => {
        for (const annotation of annotations ?? []) {
            const type = annotation?.attributes?.type;
            if (type === konjugateAnnotationType) continue;
            count += 1;
            if (typeof type === 'string' && type && !types.includes(type)) types.push(type);
        }
    };
    const visitSystem = (system) => {
        add(system.annotations);
        for (const connector of system.connectors ?? []) add(connector.annotations);
        for (const connection of system.connections ?? []) add(connection.annotations);
        for (const element of system.elements ?? []) {
            if (element.kind === 'system') { visitSystem(element); continue; }
            add(element.annotations);
            for (const connector of element.connectors ?? []) add(connector.annotations);
        }
    };
    add(ssd.annotations);
    add(ssd.defaultExperiment?.annotations);
    for (const unit of ssd.units ?? []) add(unit.annotations);
    for (const enumeration of ssd.enumerations ?? []) add(enumeration.annotations);
    visitSystem(ssd.system);
    return { count, types };
}

// What an import keeps of a connector for export to write it back as it came: everything SSP says of it but other tools' annotations.
function keptConnector(connector) {
    return {
        name: connector.name, kind: connector.kind,
        ...(connector.id !== undefined ? { id: connector.id } : {}), ...(connector.description !== undefined ? { description: connector.description } : {}),
        type: connector.type ? structuredClone(connector.type) : null, dimensions: structuredClone(connector.dimensions ?? []), clocks: [...(connector.clocks ?? [])],
        geometry: connector.geometry ? structuredClone(connector.geometry) : null, annotations: []
    };
}
// An element's rectangle as the file has it, without its icon (which does not come back).
function keptGeometry(geometry) {
    if (!geometry) return null;
    const { iconSource: _source, iconRotation: _rotation, iconFlip: _flip, iconFixedAspectRatio: _ratio, ...rest } = geometry;
    return structuredClone(rest);
}

// SHA-256 hex digest using Web Crypto (works in Node, Electron, and browsers without importing node:crypto).
async function sha256Hex(bytes) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

// Where an item of the report belongs: refused (Konjugate does not run it), notYet (a later stage of the proposal brings it in),
// notKept (drawing only: waypoints, notes, icons).
export const reportKinds = Object.freeze(['refused', 'placeholder', 'notYet', 'notice', 'notKept']);

const unsupportedTypes = new Set(['String', 'Binary', 'Clock']);
const floatTypes = new Set(['Real', 'Float64', 'Float32']);
const signalDictionaryMimeType = 'application/x-ssp-signal-dictionary';
const connectorUnit = (connector) => (floatTypes.has(connector?.type?.name) ? connector.type.unit : undefined);
const connectorEnumeration = (connector) => (connector?.type?.name === 'Enumeration' ? connector.type.enumeration : undefined);
const isFmuType = (type) => type === undefined || type === fmuComponentType;
const isNestedType = (type) => type === ssdComponentType || type === sspComponentType;
const round = (value) => Math.round(value * 1000) / 1000;

// The FMU components of the top system the main process must make ready, each { element, source, path } (`path` in the package).
export function sspFmuComponents(ssd) {
    const components = [];
    for (const element of ssd.system.elements ?? []) {
        if (element.kind !== 'component' || !isFmuType(element.type) || element.source === undefined || element.source === '') continue;
        if (element.implementation === 'ScheduledExecution') continue;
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
function resolveConnectionTransform({ connection, fromConnector, toConnector, fromUnit, toUnit, fromEnumeration, toEnumeration, fromEnumerations = [], toEnumerations = [], units, enumerations, name }) {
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
        // SSP 2.0.1: prefer the SSD connector's declared enumeration over the FMU's; scope FMU enumerations per component.
        const ssdStartEnumName = connectorEnumeration(fromConnector);
        const ssdEndEnumName = connectorEnumeration(toConnector);
        const startEnumName = ssdStartEnumName ?? fromEnumeration;
        const endEnumName = ssdEndEnumName ?? toEnumeration;
        const startScope = ssdStartEnumName
            ? [...(enumerations ?? []), ...(fromEnumerations ?? [])]
            : [...(fromEnumerations ?? []), ...(enumerations ?? [])];
        const endScope = ssdEndEnumName
            ? [...(enumerations ?? []), ...(toEnumerations ?? [])]
            : [...(toEnumerations ?? []), ...(enumerations ?? [])];
        const startEnum = startEnumName ? startScope.find((item) => item.name === startEnumName) : null;
        const endEnum = endEnumName ? endScope.find((item) => item.name === endEnumName) : null;
        if (!startEnum || !endEnum) {
            return { transform: null, appliedConversion: null, refused: { kind: 'refused', reason: 'enumerationUnknown', detail: [startEnumName, endEnumName].filter(Boolean).join(' → ') } };
        }
        const startMap = new Map(startEnum.items.map((item) => [item.name, item.value]));
        const endMap = new Map(endEnum.items.map((item) => [item.name, item.value]));
        const map = [];
        for (const entry of transformation.entries) {
            const rawFrom = startMap.get(entry.source);
            const rawTo = endMap.get(entry.target);
            if (rawFrom === undefined) {
                return { transform: null, appliedConversion: null, refused: { kind: 'refused', reason: 'enumerationUnknown', detail: `${startEnumName}.${entry.source}` } };
            }
            if (rawTo === undefined) {
                return { transform: null, appliedConversion: null, refused: { kind: 'refused', reason: 'enumerationUnknown', detail: `${endEnumName}.${entry.target}` } };
            }
            const from = Number(rawFrom);
            const to = Number(rawTo);
            if (!Number.isSafeInteger(from)) {
                return { transform: null, appliedConversion: null, refused: { kind: 'refused', reason: 'enumerationRange', detail: `${startEnumName}.${entry.source} = ${rawFrom}` } };
            }
            if (!Number.isSafeInteger(to)) {
                return { transform: null, appliedConversion: null, refused: { kind: 'refused', reason: 'enumerationRange', detail: `${endEnumName}.${entry.target} = ${rawTo}` } };
            }
            map.push([from, to]);
        }
        if (map.length) return { transform: { map, from: 'map' }, appliedConversion: null, refused: null };
        return { transform: null, appliedConversion: null, refused: { kind: 'refused', reason: 'enumerationUnknown', detail: [startEnumName, endEnumName].filter(Boolean).join(' → ') } };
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

// Builds a placeholder component document for an abstract, Modelica, or SE-requested component, one asking for Model Exchange its FMU
// does not offer, or one whose FMU offers only Model Exchange where the caller still refuses it (modelExchangeOnly)
// (docs/proposals/ssp.md, stage 3). Its connectors become ports (output ports held at their start value, 0 if none), ready for
// Replace with its FMU (src/fmuReplacement.mjs), with `sspOrigin` keeping what export needs to write it back.
function buildPlaceholderComponent({ element, reason, startValues = {}, counter, report }) {
    const newId = () => { counter.value += 1; return counter.value; };
    const portNodes = [];
    const subSystemConnectors = new Map();
    const sharedParameters = [];
    const sharedSymbols = new Set();
    const takenNames = [];
    const refused = new Set();
    for (const connector of element.connectors ?? []) {
        const cname = connector.name;
        const problem = connectorProblem(connector);
        if (problem) { report('refused', 'connector', `${element.name}.${cname}`, problem.reason, problem.detail ? { detail: problem.detail } : {}); refused.add(cname); continue; }
        if (connector.kind === 'input' || connector.kind === 'output') {
            const direction = connector.kind === 'input' ? 'in' : 'out';
            const nodeId = newId();
            const stateId = newId();
            const nodeName = distinctPartName(cname, takenNames);
            takenNames.push(nodeName);
            const node = portNodeDocument({ name: nodeName, unit: connectorUnit(connector) ?? '', direction, position: [0, 0, 0], ids: { nodeId, stateId } });
            if (direction === 'out' && Number.isFinite(startValues[cname])) {
                node.states[0].initialValue = startValues[cname];
            }
            const enumName = connectorEnumeration(connector);
            if (enumName) node.states[0].sspEnumeration = enumName;
            portNodes.push({ node, direction, connector });
            subSystemConnectors.set(cname, { kind: direction, node, stateId, ...(enumName ? { enumeration: enumName } : {}) });
        } else if (connector.kind === 'parameter' || connector.kind === 'calculatedParameter') {
            const id = newId();
            let symbol = portSymbolFromName(cname, 'in');
            for (let suffix = 2; sharedSymbols.has(symbol); suffix += 1) symbol = `${portSymbolFromName(cname, 'in')}${suffix}`;
            sharedSymbols.add(symbol);
            const enumName = connectorEnumeration(connector);
            const shared = {
                id, name: cname, symbol, value: 0, mode: 'constant', exposed: true,
                ...(connectorUnit(connector) ? { unit: connectorUnit(connector) } : {}),
                ...(enumName ? { sspEnumeration: enumName } : {})
            };
            sharedParameters.push(shared);
            subSystemConnectors.set(cname, { kind: 'parameter', shared, ...(enumName ? { enumeration: enumName } : {}) });
        } else {
            report('refused', 'connector', `${element.name}.${cname}`, 'connectorKind', { detail: connector.kind });
            refused.add(cname);
        }
        if (connector.geometry) report('notKept', 'connectorGeometry', `${element.name}.${cname}`, 'connectorGeometry');
    }
    const left = -4;
    const right = 4;
    for (const direction of ['in', 'out']) {
        portNodes.filter((entry) => entry.direction === direction).forEach((entry, index) => {
            entry.node.position = [direction === 'in' ? left : right, round(-index * portStep), 0];
        });
    }
    let componentDoc = {
        format: 'konjugate', version: 1, metadata: { units: 'SI' },
        nodes: portNodes.map((entry) => entry.node), edges: [],
        ...(sharedParameters.length ? { sharedParameters } : {}),
        runConfigurations: [{ id: newId(), name: 'Default', globalTimeStep: 0.01, outputInterval: 0.01 }],
        activeRunConfigurationId: counter.value
    };
    for (const { node, direction } of portNodes) {
        const kept = [...node.name].length > portNameLimit ? [...node.name].slice(0, portNameLimit).join('').trim() : node.name;
        componentDoc = declareRootPort(componentDoc, { stateId: node.states[0].id, name: kept, direction, componentName: element.name }).document;
    }
    const subParamTargets = new Map();
    for (const [cname, info] of subSystemConnectors) {
        if (info.kind === 'parameter') subParamTargets.set(cname, { kind: 'shared', shared: info.shared, unit: info.shared.unit, enumeration: info.enumeration });
        // A placeholder's output holds a value (0, or a Model Exchange FMU's start value) until it is replaced: a value for it in the
        // file's parameter set is that value (a Konjugate export writes it so).
        else if (info.kind === 'in' || info.kind === 'out') subParamTargets.set(cname, { kind: 'portState', nodeId: info.node.id, stateId: info.stateId, state: info.node.states[0], unit: info.node.states[0].unit || undefined, enumeration: info.enumeration });
    }
    const originConnectors = (element.connectors ?? []).map((connector) => ({
        name: connector.name,
        kind: connector.kind,
        ...(connector.type?.name !== undefined ? { type: connector.type.name } : {}),
        ...(connector.type?.unit !== undefined ? { unit: connector.type.unit } : {}),
        ...(connector.type?.enumeration !== undefined ? { enumeration: connector.type.enumeration } : {}),
        ...(connector.description !== undefined ? { description: connector.description } : {}),
        // The rest of it, for export to write the connector back unchanged: its whole type when it says more than the three above (a
        // clock's or a binary's attributes), array dimensions, clocks and geometry.
        ...(connector.type && Object.keys(connector.type).some((key) => !['name', 'unit', 'enumeration'].includes(key)) ? { typeModel: structuredClone(connector.type) } : {}),
        ...(connector.dimensions?.length ? { dimensions: structuredClone(connector.dimensions) } : {}),
        ...(connector.clocks?.length ? { clocks: [...connector.clocks] } : {}),
        ...(connector.geometry ? { geometry: structuredClone(connector.geometry) } : {})
    }));
    const sspOrigin = {
        kind: 'placeholder', reason,
        ...(element.type !== undefined ? { type: element.type } : {}),
        ...(element.source !== undefined ? { source: element.source } : {}),
        ...(element.implementation !== undefined ? { implementation: element.implementation } : {}),
        ...(originConnectors.length ? { connectors: originConnectors } : {})
    };
    return {
        componentDoc, sspOrigin, subSystemConnectors, subParamTargets, refused,
        subPortsOf: new Map(), subSinks: new Set(), subExternalDictBridges: []
    };
}

// The project document for `ssd` and the report of what it leaves out. `fmus` maps each FMU component's name to what the main
// process made of its file: { guid, version, ports } (ports as describeInstalledFmuPorts gives them), or { refused: { reason,
// detail, starts? } }. `nestedSystems` maps each nested `System` element or SSD/SSP component's name to `{ ssd, fmus, readText,
// nestedSystems, sspOrigin }` (or `{ refused: { reason, detail } }`). `readText(source, { base, component })` gives the text of a
// parameter set, mapping or signal dictionary a binding/dictionary names (base "SSD" or "component"), or throws.
function sspProjectDocumentCore({
    ssd, ssdName = 'SystemStructure.ssd', fileName = '', fmus = new Map(), nestedSystems = new Map(),
    readText = () => { throw new Error('no file'); }, inheritedUnits = [], inheritedEnumerations = [],
    inheritedSignalDictionaries = new Map(), resolveParameters = true, idCounter = null
}) {
    const counter = idCounter ?? { value: 0 };
    const newId = () => { counter.value += 1; return counter.value; };
    const items = [];
    const report = (kind, what, name, reason, extra = {}) => items.push({ kind, what, name, reason, ...extra });
    const unitConversions = [];
    const renamed = [];
    const system = ssd.system;
    const systemName = system.name;

    // ---- Signal dictionaries (owned by this system, inline or external .ssb) -----------------------------------------------
    const localDictionaries = new Map(); // dictName → { name, source?, entries: Map(entryName → { state, stateId, unit, enumeration }), node, isLocal: true }
    const dictNodes = []; // nodes holding dictionary entry states
    const dictUnits = [];
    const dictEnumerations = [];
    const takenNames = [];

    for (const dictRef of system.signalDictionaries ?? []) {
        const dictName = dictRef.name;
        if (dictRef.type && dictRef.type !== signalDictionaryMimeType) {
            report('refused', 'signalDictionary', dictName, 'componentType', { detail: dictRef.type });
            continue;
        }
        let ssb = dictRef.inline ?? null;
        if (!ssb && dictRef.source !== undefined) {
            const resolved = packagePath(dictRef.source);
            if (resolved.refused) {
                report('refused', 'signalDictionary', dictName, resolved.refused === 'climbs' ? 'sourceClimbs' : 'sourceAbsolute', { detail: dictRef.source });
                continue;
            }
            try {
                ssb = parseSsb(readText(dictRef.source, { base: 'SSD' }), dictRef.source);
            } catch (error) {
                report('refused', 'signalDictionary', dictName, 'missingFile', { detail: dictRef.source || localizedMessage(error) });
                continue;
            }
        }
        if (!ssb) {
            report('refused', 'signalDictionary', dictName, 'missingFile', { detail: dictRef.source ?? dictName });
            continue;
        }
        if (ssb.units?.length) dictUnits.push(...ssb.units);
        if (ssb.enumerations?.length) dictEnumerations.push(...ssb.enumerations);
        const nodeId = newId();
        const nodeName = distinctPartName(dictName, takenNames);
        if (nodeName !== dictName) renamed.push({ kind: 'node', id: nodeId, original: dictName, name: nodeName });
        takenNames.push(nodeName);
        const states = [];
        const usedSymbols = new Set();
        const entries = new Map();
        for (const entry of ssb.entries ?? []) {
            const problem = connectorProblem(entry);
            if (problem) {
                report('refused', 'connector', `${dictName}.${entry.name}`, problem.reason, problem.detail ? { detail: problem.detail } : {});
                continue;
            }
            const stateId = newId();
            let symbol = portSymbolFromName(entry.name, 'in');
            for (let suffix = 2; usedSymbols.has(symbol); suffix += 1) symbol = `${portSymbolFromName(entry.name, 'in')}${suffix}`;
            usedSymbols.add(symbol);
            const unit = connectorUnit(entry) ?? '';
            const enumName = connectorEnumeration(entry);
            const state = {
                id: stateId, name: entry.name, symbol, initialValue: 0, unit, kind: 'update',
                sspSignalDictionary: dictName, sspSignalDictionaryEntry: entry.name,
                ...(enumName ? { sspEnumeration: enumName } : {})
            };
            states.push(state);
            entries.set(entry.name, { state, stateId, unit: unit || undefined, enumeration: enumName });
        }
        const node = {
            id: nodeId, name: nodeName, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1],
            states, sourceTerms: [], appearance: { type: 'primitive', shape: 'box', color: '#4d6a7a' }
        };
        if (states.length) dictNodes.push(node);
        localDictionaries.set(dictName, { name: dictName, source: dictRef.source, node, entries, isLocal: true, ssb });
    }

    // Effective dictionary scope for this system and its children (local shadows inherited).
    const effectiveDictionaries = new Map();
    for (const [name, dict] of inheritedSignalDictionaries) effectiveDictionaries.set(name, { ...dict, isLocal: false });
    for (const [name, dict] of localDictionaries) effectiveDictionaries.set(name, dict);
    const childInheritedDictionaries = new Map();
    for (const [name, dict] of effectiveDictionaries) childInheritedDictionaries.set(name, { ...dict, isLocal: false });

    const allUnits = [...(ssd.units ?? []), ...dictUnits, ...inheritedUnits, ...collectFmuUnits(fmus, nestedSystems)];
    const ssdEnumerations = [...(ssd.enumerations ?? []), ...dictEnumerations, ...inheritedEnumerations];

    // ---- Components (FMUs, placeholders, signal dictionary references, and nested systems / SSD / SSP packages) -----------
    const fmuNodes = []; // top-level FMU node entries: { element, node, ports, connectors, refusedConnectors }
    const nestedEntries = []; // nested system and placeholder instances
    const dictRefEntries = []; // signalDictionaryReference entries
    const elementNodes = new Map(); // element name → FMU entry OR nested entry OR dictRef entry
    const nestedDocuments = [];
    const allPortsOf = new Map(); // node.id → ports (including nodes inside nested instances)
    const allSinks = new Set(); // "nodeId:key" of inputs already bound by a connection (including inside nested instances)
    const allStepNodes = []; // for runConfigurationFor (including FMUs inside nested instances)
    const pendingNestedBuilds = [];
    const pendingExternalDictBridges = new Map(); // `${dictName}\0${entryName}` → { dictName, entryName, unit, enumeration, reads, writes }

    for (const element of system.elements ?? []) {
        const name = element.name;
        if (element.kind === 'signalDictionaryReference') {
            const dict = effectiveDictionaries.get(element.dictionary);
            if (!dict) {
                report('refused', 'component', name, 'missingDictionary', { detail: element.dictionary });
                continue;
            }
            const refusedConnectors = new Set();
            const connectors = new Map();
            for (const connector of element.connectors ?? []) {
                const problem = connectorProblem(connector);
                const where = `${name}.${connector.name}`;
                if (problem) { report('refused', 'connector', where, problem.reason, problem.detail ? { detail: problem.detail } : {}); refusedConnectors.add(connector.name); continue; }
                const entry = dict.entries.get(connector.name);
                if (!entry) { report('refused', 'connector', where, 'noSuchDictionaryEntry', { detail: `${element.dictionary}.${connector.name}` }); refusedConnectors.add(connector.name); continue; }
                connectors.set(connector.name, entry);
            }
            if (!dict.isLocal) {
                // Scan connections touching this reference to know whether each entry is read, written, or both.
                for (const connection of system.connections ?? []) {
                    const isStart = connection.startElement === name;
                    const isEnd = connection.endElement === name;
                    if (isStart && connectors.has(connection.startConnector)) {
                        const entry = connectors.get(connection.startConnector);
                        const key = `${dict.name}\u0000${connection.startConnector}`;
                        const existing = pendingExternalDictBridges.get(key) ?? { dictName: dict.name, entryName: connection.startConnector, unit: entry.unit, enumeration: entry.enumeration, reads: false, writes: false };
                        existing.reads = true;
                        pendingExternalDictBridges.set(key, existing);
                    }
                    if (isEnd && connectors.has(connection.endConnector)) {
                        const entry = connectors.get(connection.endConnector);
                        const key = `${dict.name}\u0000${connection.endConnector}`;
                        const existing = pendingExternalDictBridges.get(key) ?? { dictName: dict.name, entryName: connection.endConnector, unit: entry.unit, enumeration: entry.enumeration, reads: false, writes: false };
                        existing.writes = true;
                        pendingExternalDictBridges.set(key, existing);
                    }
                }
            }
            const entry = { kind: 'signalDictionaryReference', element, dictionary: dict, connectors, refusedConnectors };
            dictRefEntries.push(entry);
            elementNodes.set(name, entry);
            if (element.geometry?.iconSource !== undefined) report('notKept', 'icon', name, 'icon');
            if (element.geometry?.rotation) report('notKept', 'rotation', name, 'rotation');
            continue;
        }
        if (element.kind === 'system') {
            const nested = nestedSystems.get(name);
            if (!nested) {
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
        // An empty source in SSP 2.0 is an abstract component too: easySSP writes `source=""` (and `type=""`) for a component it
        // has no implementation for, where the standard leaves the attribute out. SSP 1.0 has no abstract components, and requires one.
        if (element.source === undefined || (ssd.version !== '1.0' && element.source.trim() === '')) {
            // Abstract component (SSP 2.0): placeholder with its connectors as ports, out ports held at 0.
            report('placeholder', 'component', name, 'abstract');
            const built = buildPlaceholderComponent({ element, reason: 'abstract', counter, report });
            const subName = distinctPartName(name, takenNames);
            takenNames.push(subName);
            nestedDocuments.push({ element, name, subName, ...built, isPlaceholder: true });
            if (element.geometry?.iconSource !== undefined) report('notKept', 'icon', name, 'icon');
            if (element.geometry?.rotation) report('notKept', 'rotation', name, 'rotation');
            continue;
        }
        if (element.source.trim() === '') { report('refused', 'component', name, 'emptySource'); continue; }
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
        if (type?.startsWith(modelicaComponentType)) {
            report('placeholder', 'component', name, 'modelica', { detail: element.source });
            const built = buildPlaceholderComponent({ element, reason: 'modelica', counter, report });
            const subName = distinctPartName(name, takenNames);
            takenNames.push(subName);
            nestedDocuments.push({ element, name, subName, ...built, isPlaceholder: true });
            if (element.geometry?.iconSource !== undefined) report('notKept', 'icon', name, 'icon');
            if (element.geometry?.rotation) report('notKept', 'rotation', name, 'rotation');
            continue;
        }
        if (!isFmuType(type)) { report('refused', 'component', name, 'componentType', { detail: type }); continue; }
        // ScheduledExecution is out of scope; Model Exchange runs, integrated by Konjugate (docs/proposals/modelExchange.md, stage 3).
        if (element.implementation === 'ScheduledExecution') {
            report('placeholder', 'component', name, 'implementation', { detail: element.implementation });
            const built = buildPlaceholderComponent({ element, reason: 'implementation', counter, report });
            const subName = distinctPartName(name, takenNames);
            takenNames.push(subName);
            nestedDocuments.push({ element, name, subName, ...built, isPlaceholder: true });
            if (element.geometry?.iconSource !== undefined) report('notKept', 'icon', name, 'icon');
            if (element.geometry?.rotation) report('notKept', 'rotation', name, 'rotation');
            continue;
        }
        const resolved = packagePath(element.source);
        if (resolved.refused) { report('refused', 'component', name, resolved.refused === 'climbs' ? 'sourceClimbs' : 'sourceAbsolute', { detail: element.source }); continue; }
        if (resolved.fragment !== null) { report('refused', 'component', name, 'componentType', { detail: element.source }); continue; }
        const fmu = fmus.get(name);
        if (!fmu) { report('refused', 'component', name, 'missingFile', { detail: element.source }); continue; }
        // Asked for Model Exchange, which its FMU does not offer: a placeholder saying so, to be replaced by an FMU that does.
        if (!fmu.refused && element.implementation === 'ModelExchange' && !(fmu.ports.interfaces ?? []).includes('modelExchange')) {
            report('placeholder', 'component', name, 'noModelExchange', { detail: element.implementation });
            const built = buildPlaceholderComponent({ element, reason: 'noModelExchange', counter, report });
            const subName = distinctPartName(name, takenNames);
            takenNames.push(subName);
            nestedDocuments.push({ element, name, subName, ...built, isPlaceholder: true });
            if (element.geometry?.iconSource !== undefined) report('notKept', 'icon', name, 'icon');
            if (element.geometry?.rotation) report('notKept', 'rotation', name, 'rotation');
            continue;
        }
        if (fmu.refused) {
            // A caller that still makes an FMU offering only Model Exchange a placeholder (as SSP import did before stage 3).
            if (fmu.refused.reason === 'modelExchangeOnly') {
                report('placeholder', 'component', name, 'modelExchangeOnly', fmu.refused.detail ? { detail: fmu.refused.detail } : {});
                const built = buildPlaceholderComponent({ element, reason: 'modelExchangeOnly', startValues: fmu.refused.starts ?? {}, counter, report });
                const subName = distinctPartName(name, takenNames);
                takenNames.push(subName);
                nestedDocuments.push({ element, name, subName, ...built, isPlaceholder: true });
                if (element.geometry?.iconSource !== undefined) report('notKept', 'icon', name, 'icon');
                if (element.geometry?.rotation) report('notKept', 'rotation', name, 'rotation');
                continue;
            }
            report('refused', 'component', name, fmu.refused.reason, { detail: fmu.refused.detail });
            continue;
        }

        const id = newId();
        // The interface the component asks for (Co-Simulation by default for an FMU offering both, as before; Model Exchange for one offering
        // only that), its continuous states Rate states of the node (src/nodeProgram.mjs fmiNodeFromPorts).
        const fmuInterface = element.implementation === 'ModelExchange' ? 'modelExchange' : element.implementation === 'CoSimulation' ? 'coSimulation' : null;
        // Asked for Co-Simulation, an FMU offering only Model Exchange runs in that rather than being a placeholder, said in the report (and an
        // export writes it as ModelExchange).
        if (fmuInterface === 'coSimulation' && !(fmu.ports.interfaces ?? ['coSimulation']).includes('coSimulation')) report('notice', 'component', name, 'coSimulationNotOffered');
        const built = fmiNodeFromPorts({ id, name, states: [] }, { guid: fmu.guid, version: fmu.version, ports: fmu.ports, newId, takenNames: [], fmuInterface });
        const nodeName = distinctPartName(name, takenNames);
        if (nodeName !== name) renamed.push({ kind: 'node', id, original: name, name: nodeName });
        takenNames.push(nodeName);
        const node = {
            id, name: nodeName, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], states: built.states, sourceTerms: [],
            numerics: { substepsPerGlobalStep: 1 }, appearance: { type: 'primitive', shape: 'box', color: '#34727a' }, implementation: built.implementation
        };
        // Its substeps, as a Konjugate export said them.
        const substeps = Number(konjugateAnnotation(element.annotations, 'Node')?.substepsPerGlobalStep);
        if (Number.isSafeInteger(substeps) && substeps > 1 && substeps <= 1e6) node.numerics.substepsPerGlobalStep = substeps;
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
        // A Model Exchange node is integrated by Konjugate: its Co-Simulation step, if it has one, is not the run's.
        if (!fmuRunsModelExchange(node.implementation)) allStepNodes.push({ name: node.name, fmuName: ports.name, substeps: node.numerics.substepsPerGlobalStep, internalStep: ports.about?.coSimulation?.fixedInternalStepSize });
        if (element.geometry?.iconSource !== undefined) report('notKept', 'icon', name, 'icon');
        if (element.geometry?.rotation) report('notKept', 'rotation', name, 'rotation');
    }

    // ---- Build nested system component documents --------------------------------------------------------------------------
    for (const pending of pendingNestedBuilds) {
        const name = pending.element.name;
        const subResult = sspProjectDocumentCore({
            ssd: pending.subSsd, ssdName: pending.sspOrigin.variant ?? 'SystemStructure.ssd', fileName: pending.sspOrigin.source ?? '',
            fmus: pending.fmus, nestedSystems: pending.nestedSystems, readText: pending.readText,
            inheritedUnits: allUnits, inheritedEnumerations: ssdEnumerations,
            inheritedSignalDictionaries: childInheritedDictionaries, resolveParameters: false, idCounter: counter
        });
        const subName = distinctPartName(name, takenNames);
        takenNames.push(subName);
        const { sspImport: subRecord, ...componentDoc } = subResult.document;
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
            element: pending.element, name, subName, componentDoc,
            sspOrigin: { ...pending.sspOrigin, kept: { ...subRecord.kept, ...(subRecord.renamed?.length ? { renamed: subRecord.renamed } : {}) } },
            subPortsOf: subResult.allPortsOf, subSinks: subResult.allSinks,
            subSystemConnectors: subResult.systemConnectors, subParamTargets: subResult.paramTargets,
            subExternalDictBridges: subResult.externalDictBridges ?? []
        });
    }

    // ---- Writers into signal dictionary entries, counted across levels before anything is placed ---------------------------
    // A connection here writing an entry claims it first, then the nested systems in order. A nested system's write into an entry
    // already claimed is refused as twoIntoOne, and its Out bridge port (with the connection inside feeding it) is taken out of its
    // component before it is placed, so the component shows no port nothing outside reads.
    const entryClaims = new Set();
    for (const connection of system.connections ?? []) {
        const endEntry = connection.endElement ? elementNodes.get(connection.endElement) : null;
        if (endEntry?.kind === 'signalDictionaryReference' && !endEntry.refusedConnectors.has(connection.endConnector) && endEntry.connectors.has(connection.endConnector)) {
            entryClaims.add(`${endEntry.dictionary.name}\u0000${connection.endConnector}`);
        }
    }
    for (const nested of nestedDocuments) {
        const refusedBridgeIds = new Set();
        for (const childBridge of nested.subExternalDictBridges ?? []) {
            if (childBridge.direction !== 'out') continue;
            const dkey = `${childBridge.dictName}\u0000${childBridge.entryName}`;
            if (!entryClaims.has(dkey)) { entryClaims.add(dkey); continue; }
            const detail = `${childBridge.dictName}.${childBridge.entryName}`;
            report('refused', 'connection', childBridge.writerNames?.length ? `${nested.name}.${childBridge.writerNames[0]}` : `${nested.name}.${detail}`, 'twoIntoOne', { detail });
            refusedBridgeIds.add(childBridge.nodeId);
        }
        if (!refusedBridgeIds.size) continue;
        nested.subExternalDictBridges = nested.subExternalDictBridges.filter((childBridge) => !refusedBridgeIds.has(childBridge.nodeId));
        const doc = nested.componentDoc;
        doc.nodes = (doc.nodes ?? []).filter((node) => !refusedBridgeIds.has(node.id));
        doc.edges = (doc.edges ?? []).filter((edge) => !refusedBridgeIds.has(edge.source?.nodeId) && !refusedBridgeIds.has(edge.target?.nodeId));
        nested.componentDoc = pruneRootPorts(doc);
    }

    // ---- System connectors (+ bridge ports for inherited signal dictionaries referenced here) -----------------------------
    const portNodes = [];
    const systemConnectors = new Map(); // connector name → { kind: 'in' | 'out' | 'parameter', node?, stateId?, shared?, enumeration? }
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
            const enumName = connectorEnumeration(connector);
            if (enumName) node.states[0].sspEnumeration = enumName;
            portNodes.push({ node, direction, connector });
            systemConnectors.set(name, { kind: direction, node, stateId, ...(enumName ? { enumeration: enumName } : {}) });
        } else if (connector.kind === 'parameter' || connector.kind === 'calculatedParameter') {
            const id = newId();
            let symbol = portSymbolFromName(name, 'in');
            for (let suffix = 2; sharedSymbols.has(symbol); suffix += 1) symbol = `${portSymbolFromName(name, 'in')}${suffix}`;
            sharedSymbols.add(symbol);
            const enumName = connectorEnumeration(connector);
            const shared = {
                id, name, symbol, value: 0, mode: 'constant', exposed: true,
                ...(connectorUnit(connector) ? { unit: connectorUnit(connector) } : {}),
                ...(enumName ? { sspEnumeration: enumName } : {})
            };
            sharedParameters.push(shared);
            systemConnectors.set(name, { kind: 'parameter', shared, ...(enumName ? { enumeration: enumName } : {}) });
        } else {
            report('refused', 'connector', name, 'connectorKind', { detail: connector.kind });
        }
        if (connector.geometry) report('notKept', 'connectorGeometry', name, 'connectorGeometry');
    }

    // Create bridge ports for inherited signal dictionaries used by this system or its children.
    for (const nested of nestedDocuments) {
        for (const childBridge of nested.subExternalDictBridges ?? []) {
            const owner = effectiveDictionaries.get(childBridge.dictName);
            if (owner && owner.isLocal) continue;
            const key = `${childBridge.dictName}\u0000${childBridge.entryName}`;
            const existing = pendingExternalDictBridges.get(key) ?? {
                dictName: childBridge.dictName, entryName: childBridge.entryName,
                unit: childBridge.unit, enumeration: childBridge.enumeration, reads: false, writes: false
            };
            if (childBridge.direction === 'in' || childBridge.direction === 'both') existing.reads = true;
            if (childBridge.direction === 'out' || childBridge.direction === 'both') existing.writes = true;
            pendingExternalDictBridges.set(key, existing);
        }
    }
    const externalDictBridges = []; // [{ dictName, entryName, nodeId, stateId, direction: 'in' | 'out', unit, enumeration, writerNames? }]
    const externalDictBridgeByKey = new Map(); // dictKey → { in?: bridge, out?: bridge }
    const makeBridgePort = (info, direction) => {
        const nodeId = newId();
        const stateId = newId();
        const bridgeName = `${info.dictName}.${info.entryName}`;
        const nodeName = distinctPartName(bridgeName, takenNames);
        takenNames.push(nodeName);
        const node = portNodeDocument({ name: nodeName, unit: info.unit ?? '', direction, position: [0, 0, 0], ids: { nodeId, stateId } });
        node.states[0].sspSignalDictionary = info.dictName;
        node.states[0].sspSignalDictionaryEntry = info.entryName;
        if (info.enumeration) node.states[0].sspEnumeration = info.enumeration;
        portNodes.push({ node, direction, isBridge: true });
        const bridge = { dictName: info.dictName, entryName: info.entryName, nodeId, stateId, direction, unit: info.unit, enumeration: info.enumeration, writerNames: [] };
        externalDictBridges.push(bridge);
        return bridge;
    };
    for (const [key, info] of pendingExternalDictBridges) {
        const pair = {};
        if (info.reads) pair.in = makeBridgePort(info, 'in');
        if (info.writes) pair.out = makeBridgePort(info, 'out');
        externalDictBridgeByKey.set(key, pair);
    }

    // ---- Assemble initial document and place nested system instances ------------------------------------------------------
    const fmuDocumentNodes = fmuNodes.map((entry) => entry.node);
    const portDocumentNodes = portNodes.map((entry) => entry.node);
    // Port and dictionary states say they are Updates; the FMU nodes then say their states' kinds too, as the canvas makes them when a port is
    // added to a model (sayKindsAlike), their numbers unchanged.
    const edges = [];
    sayKindsAlike([...portDocumentNodes, ...dictNodes], fmuDocumentNodes, edges);
    for (const entry of fmuNodes) entry.node.implementation = implementationForFile(entry.node.implementation);
    const projectName = ssd.name || systemName;
    let document = {
        format: 'konjugate', version: 1, metadata: { units: 'SI' },
        nodes: [...fmuDocumentNodes, ...dictNodes, ...portDocumentNodes], edges,
        ...(sharedParameters.length ? { sharedParameters } : {}),
        runConfigurations: [{ id: newId(), name: 'Default', globalTimeStep: 0.01, outputInterval: 0.01 }],
        activeRunConfigurationId: counter.value
    };
    for (const entry of portNodes) {
        const { node, direction } = entry;
        const name = node.name;
        const kept = [...name].length > portNameLimit ? [...name].slice(0, portNameLimit).join('').trim() : name;
        if (!entry.isBridge && kept !== name) renamed.push({ kind: 'port', id: node.id, original: name, name: kept });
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
                        unit: info.node.states[0].unit || undefined,
                        enumeration: info.enumeration ?? info.node.states[0].sspEnumeration
                    });
                }
            } else if (info.kind === 'parameter') {
                const projShared = defSharedIdToProj.get(info.shared.id);
                if (projShared) {
                    connectors.set(connName, {
                        role: 'nestedParameter', shared: projShared, subsystemId: placed.subsystemId,
                        parameterKey: projShared.definitionKey, unit: projShared.unit,
                        enumeration: info.enumeration ?? projShared.sspEnumeration
                    });
                }
            }
        }
        // Collect child external dictionary bridges to wire (in bridges immediately; out bridges after counting writers across levels).
        const pendingChildOutBridges = [];
        for (const childBridge of nested.subExternalDictBridges ?? []) {
            const projNodeId = defNodeIdToProj.get(childBridge.nodeId);
            const projStateId = defStateIdToProj.get(childBridge.stateId);
            if (projNodeId == null || projStateId == null) continue;
            const owner = effectiveDictionaries.get(childBridge.dictName);
            const parentBridgePair = owner?.isLocal ? null : externalDictBridgeByKey.get(`${childBridge.dictName}\u0000${childBridge.entryName}`);
            const target = owner?.isLocal
                ? owner.entries.get(childBridge.entryName)
                : (childBridge.direction === 'out' ? parentBridgePair?.out : parentBridgePair?.in);
            const targetNodeId = owner?.isLocal ? owner.node.id : target?.nodeId;
            const targetStateId = target?.stateId;
            if (targetNodeId == null || targetStateId == null) continue;
            if (childBridge.direction === 'out') {
                pendingChildOutBridges.push({
                    childBridge, nestedName: nested.name, isLocal: Boolean(owner?.isLocal),
                    projNodeId, projStateId, targetNodeId, targetStateId, targetBridge: owner?.isLocal ? null : target
                });
            } else {
                document.edges.push(settingRelationship({ id: newId(), source: { nodeId: targetNodeId, stateId: targetStateId }, target: { nodeId: projNodeId, stateId: projStateId }, nodes: document.nodes }));
            }
        }
        nested.pendingChildOutBridges = pendingChildOutBridges;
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
            position: [0, 0, 0], connectors, refusedConnectors: nested.refused ?? refusedConnectors, remappedTargets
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
    // Two connections into one input (or two writers into the same signal dictionary entry): SSP forbids it (5.3.4), and neither is taken.
    const into = new Map();
    const dictWriters = new Map();
    const claimedLocalDictWriters = new Set();
    const claimedExternalDictWriters = new Set();
    for (const item of connections) {
        const key = `${item.end.element ?? ''}\u0000${item.end.connector}`;
        into.set(key, [...(into.get(key) ?? []), item]);
        const endEntry = item.end.element ? elementNodes.get(item.end.element) : null;
        if (endEntry?.kind === 'signalDictionaryReference' && !endEntry.refusedConnectors.has(item.end.connector) && endEntry.connectors.has(item.end.connector)) {
            const dkey = `${endEntry.dictionary.name}\u0000${item.end.connector}`;
            dictWriters.set(dkey, [...(dictWriters.get(dkey) ?? []), item]);
        }
    }
    let waypoints = 0;
    for (const item of connections) {
        const { connection, start, end, name } = item;
        if (connection.geometry) waypoints += 1;
        if (into.get(`${end.element ?? ''}\u0000${end.connector}`).length > 1) { report('refused', 'connection', name, 'twoIntoOne', { detail: label(end.element, end.connector) }); continue; }
        const endEntry = end.element ? elementNodes.get(end.element) : null;
        let dictWriteTarget = null;
        if (endEntry?.kind === 'signalDictionaryReference' && !endEntry.refusedConnectors.has(end.connector) && endEntry.connectors.has(end.connector)) {
            const dkey = `${endEntry.dictionary.name}\u0000${end.connector}`;
            if ((dictWriters.get(dkey)?.length ?? 0) > 1) { report('refused', 'connection', name, 'twoIntoOne', { detail: `${endEntry.dictionary.name}.${end.connector}` }); continue; }
            dictWriteTarget = { dkey, isLocal: endEntry.dictionary.isLocal, detail: `${endEntry.dictionary.name}.${end.connector}` };
        }
        const from = endpoint(start, 'start');
        const to = endpoint(end, 'end');
        if (from.missing || to.missing) { report('refused', 'connection', name, 'endNotBroughtIn', { detail: from.missing ?? to.missing }); continue; }
        const fromConnector = connectorOf(start.element, start.connector);
        const toConnector = connectorOf(end.element, end.connector);
        const fromUnit = connectorUnit(fromConnector) ?? from.unit;
        const toUnit = connectorUnit(toConnector) ?? to.unit;
        const { transform, appliedConversion, refused } = resolveConnectionTransform({
            connection, fromConnector, toConnector, fromUnit, toUnit,
            fromEnumeration: from.enumeration, toEnumeration: to.enumeration,
            fromEnumerations: from.enumerations, toEnumerations: to.enumerations,
            units: allUnits, enumerations: ssdEnumerations, name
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
            if (dictWriteTarget) {
                if (dictWriteTarget.isLocal) {
                    claimedLocalDictWriters.add(dictWriteTarget.dkey);
                } else {
                    claimedExternalDictWriters.add(dictWriteTarget.dkey);
                    const bridge = externalDictBridgeByKey.get(dictWriteTarget.dkey)?.out;
                    if (bridge) bridge.writerNames.push(name);
                }
            }
        } else if (from.role === 'parameter' && to.role === 'nestedParameter' && !transform) {
            document = setInstanceParameter(document, to.subsystemId, to.parameterKey, { sharedParameterId: from.shared.id }, { allocateId: newId });
        } else {
            report('refused', 'connection', name, 'connectionKinds');
        }
    }
    // Wire child signal dictionary out bridges now, counting writers across levels and refusing any extra writer as twoIntoOne.
    for (const nested of nestedDocuments) {
        for (const pending of nested.pendingChildOutBridges ?? []) {
            const { childBridge, nestedName, isLocal, projNodeId, projStateId, targetNodeId, targetStateId, targetBridge } = pending;
            const dkey = `${childBridge.dictName}\u0000${childBridge.entryName}`;
            const detail = `${childBridge.dictName}.${childBridge.entryName}`;
            const writerLabel = childBridge.writerNames?.length
                ? `${nestedName}.${childBridge.writerNames[0]}`
                : `${nestedName}.${detail}`;
            if (isLocal) {
                if ((dictWriters.get(dkey)?.length ?? 0) > 1 || claimedLocalDictWriters.has(dkey)) {
                    report('refused', 'connection', writerLabel, 'twoIntoOne', { detail });
                    continue;
                }
                document.edges.push(settingRelationship({ id: newId(), source: { nodeId: projNodeId, stateId: projStateId }, target: { nodeId: targetNodeId, stateId: targetStateId }, nodes: document.nodes }));
                claimedLocalDictWriters.add(dkey);
            } else {
                if ((dictWriters.get(dkey)?.length ?? 0) > 1 || claimedExternalDictWriters.has(dkey)) {
                    report('refused', 'connection', writerLabel, 'twoIntoOne', { detail });
                    continue;
                }
                document.edges.push(settingRelationship({ id: newId(), source: { nodeId: projNodeId, stateId: projStateId }, target: { nodeId: targetNodeId, stateId: targetStateId }, nodes: document.nodes }));
                claimedExternalDictWriters.add(dkey);
                if (targetBridge) targetBridge.writerNames.push(writerLabel);
            }
        }
    }
    // An Out bridge port is made before its writers are counted; one left with no writer (each refused as twoIntoOne, or none) is taken
    // away again with its root port, so the component shows no port nothing feeds.
    const unwrittenBridges = new Set(externalDictBridges.filter((bridge) => bridge.direction === 'out' && !bridge.writerNames.length).map((bridge) => bridge.nodeId));
    if (unwrittenBridges.size) {
        document.nodes = document.nodes.filter((node) => !unwrittenBridges.has(node.id));
        document.edges = document.edges.filter((edge) => !unwrittenBridges.has(edge.source?.nodeId) && !unwrittenBridges.has(edge.target?.nodeId));
        document = pruneRootPorts(document);
        for (let index = portNodes.length - 1; index >= 0; index -= 1) if (unwrittenBridges.has(portNodes[index].node.id)) portNodes.splice(index, 1);
    }
    // Report any local signal dictionary entry nobody writes (it stays at its start value, 0).
    for (const [dictName, dict] of localDictionaries) {
        for (const entryName of dict.entries.keys()) {
            if (!claimedLocalDictWriters.has(`${dictName}\u0000${entryName}`)) {
                report('notice', 'signalDictionaryEntry', `${dictName}.${entryName}`, 'dictionaryEntryNoWriter');
            }
        }
    }
    if (waypoints) report('notKept', 'waypoints', String(waypoints), 'waypoints', { count: waypoints });

    // One end of a connection: what it is in the project, or { missing } naming the part not brought in.
    function endpoint({ element, connector }, side = 'start') {
        if (element === null) {
            const own = systemConnectors.get(connector);
            if (!own) return { missing: connector };
            if (own.kind === 'in') return { role: 'output', nodeId: own.node.id, stateId: own.stateId, unit: own.node.states[0].unit || undefined, enumeration: own.enumeration };
            if (own.kind === 'out') return { role: 'portOut', nodeId: own.node.id, stateId: own.stateId, unit: own.node.states[0].unit || undefined, enumeration: own.enumeration };
            return { role: 'parameter', shared: own.shared, unit: own.shared.unit, enumeration: own.enumeration };
        }
        const entry = elementNodes.get(element);
        if (!entry) return { missing: element };
        if (entry.refusedConnectors.has(connector)) return { missing: `${element}.${connector}` };
        const found = entry.connectors.get(connector);
        if (!found) return { missing: `${element}.${connector}` };
        if (entry.kind === 'signalDictionaryReference') {
            const dict = entry.dictionary;
            if (dict.isLocal) {
                return { role: side === 'end' ? 'portOut' : 'output', nodeId: dict.node.id, stateId: found.stateId, unit: found.unit, enumeration: found.enumeration };
            }
            const pair = externalDictBridgeByKey.get(`${dict.name}\u0000${connector}`);
            const bridge = side === 'end' ? pair?.out : pair?.in;
            if (!bridge) return { missing: `${element}.${connector}` };
            return { role: side === 'end' ? 'portOut' : 'output', nodeId: bridge.nodeId, stateId: bridge.stateId, unit: bridge.unit, enumeration: bridge.enumeration };
        }
        if (entry.kind === 'nested') return found;
        const fmuEnumerations = entry.ports?.enumerations ?? [];
        if (found.role === 'output') return { role: 'output', nodeId: entry.node.id, stateId: found.stateId, unit: found.port.unit, enumeration: found.port.enumeration, enumerations: fmuEnumerations };
        return { role: 'input', node: entry.node, port: found.port, unit: found.port.unit, enumeration: found.port.enumeration, enumerations: fmuEnumerations };
    }

    // Flat map of every parameter target in this system (for hierarchical resolution when placed inside a parent system).
    const paramTargets = new Map();
    for (const [connName, info] of systemConnectors) {
        if (info.kind === 'parameter') paramTargets.set(connName, { kind: 'shared', shared: info.shared, unit: info.shared.unit, enumeration: info.enumeration });
        else if (info.kind === 'in') paramTargets.set(connName, { kind: 'portState', nodeId: info.node.id, stateId: info.stateId, state: info.node.states[0], unit: info.node.states[0].unit || undefined, enumeration: info.enumeration });
    }
    for (const entry of fmuNodes) {
        for (const [connName, found] of entry.connectors) {
            if (found.role !== 'input' || entry.refusedConnectors.has(connName)) continue;
            const connector = entry.element.connectors?.find((item) => item.name === connName);
            const ssdEnum = connectorEnumeration(connector) ?? null;
            paramTargets.set(`${entry.element.name}.${connName}`, {
                kind: 'input', node: entry.node, port: found.port,
                unit: connectorUnit(connector) ?? found.port.unit,
                enumeration: ssdEnum ?? found.port.enumeration,
                connectorEnumeration: ssdEnum,
                enumerations: entry.ports?.enumerations ?? []
            });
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
                if (nested?.ssd) return { system: nested.ssd.system, readFile: nested.readText ?? readText, units: nested.ssd.units ?? [], enumerations: nested.ssd.enumerations ?? [] };
                return { system: component, readFile: readText, units: ssd.units ?? [], enumerations: ssd.enumerations ?? [] };
            }
            if (isNestedType(component.type)) {
                const nested = nestedSystems.get(component.name);
                if (nested?.ssd) return { system: nested.ssd.system, readFile: nested.readText ?? readText, units: nested.ssd.units ?? [], enumerations: nested.ssd.enumerations ?? [] };
            }
            return null;
        };
        const resolved = resolveParameterValues(system, { readFile: (source, where) => readText(source, where), resolveSystem, units: allUnits, enumerations: ssdEnumerations });
        for (const problem of resolved.problems) {
            report('refused', 'parameterFile', problem.origin, 'parameterFile', { detail: problem.error ? localizedMessage(problem.error) : '' });
        }
        for (const [name, entry] of resolved.values) {
            const target = paramTargets.get(name) ?? null;
            const convertUnit = (from, to, entryUnits) => resolveUnitConversion(from, to, [...entryUnits, ...allUnits]);
            const targetFmuEnums = target?.enumerations ?? [];
            const targetEnumerations = target?.connectorEnumeration
                ? [...ssdEnumerations, ...targetFmuEnums]
                : [...targetFmuEnums, ...ssdEnumerations];
            // SSP 2.0.1 §5.3.2: unit conversion runs before any linear transformation inside parameterNumber.
            const number = parameterNumber(entry, { targetUnit: target?.unit ?? null, convertUnit, targetEnumeration: target?.enumeration ?? null, enumerations: ssdEnumerations, targetEnumerations });
            if (number.reason && number.reason !== 'unitConversion') {
                const detail = number.detail ?? number.type;
                report('refused', 'parameter', name, `value.${number.reason}`, { ...(detail ? { detail } : {}), origin: entry.origin });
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
    for (const note of system.notes ?? []) report('notKept', 'note', note.text, 'note');
    const experiment = ssd.defaultExperiment;
    if (experiment?.startTime && experiment.startTime !== 0) report('notKept', 'experiment', String(experiment.startTime), 'startTime', { detail: String(experiment.startTime) });

    // ---- Layout ------------------------------------------------------------------------------------------------------------
    const { middle, millimetresPerCanvasUnit } = layOut(fmuNodes, nestedEntries, portNodes.filter((entry) => !entry.isBridge), dictNodes, document);

    // ---- What export needs to write this system back as it came (docs/proposals/ssp.md, The round trip) --------------------
    const positionOf = (entry) => {
        if (entry.kind === 'fmu') return document.nodes.find((node) => node.id === entry.node.id)?.position ?? entry.node.position;
        return (document.subsystems ?? []).find((subsystem) => subsystem.id === entry.subsystemId)?.position ?? entry.position;
    };
    const keptElements = [];
    const dictionaryReferences = [];
    for (const element of system.elements ?? []) {
        const entry = elementNodes.get(element.name);
        if (!entry) continue;
        if (entry.kind === 'signalDictionaryReference') {
            dictionaryReferences.push({ name: element.name, dictionary: element.dictionary, connectors: (element.connectors ?? []).map(keptConnector), geometry: keptGeometry(element.geometry) });
            continue;
        }
        const position = positionOf(entry);
        keptElements.push({
            id: entry.kind === 'fmu' ? entry.node.id : entry.subsystemId, name: element.name,
            position: [Number(position?.[0] ?? 0), Number(position?.[1] ?? 0)], geometry: keptGeometry(element.geometry),
            ...(entry.kind === 'fmu' ? {
                connectors: (element.connectors ?? []).filter((connector) => !entry.refusedConnectors.has(connector.name)).map(keptConnector),
                source: element.source, sha256: entry.node.implementation.fmuSha256 ?? entry.ports.about?.archiveSha256 ?? null,
                ...(element.type !== undefined ? { type: element.type } : {}), ...(element.implementation !== undefined ? { implementation: element.implementation } : {}),
                ...(konjugateAnnotation(element.annotations, 'KonjugatePart') ? { konjugate: true } : {})
            } : {}),
            ...(element.description !== undefined ? { description: element.description } : {})
        });
    }
    const keptConnections = (system.connections ?? []).map((connection) => {
        const startReference = connection.startElement ? elementNodes.get(connection.startElement) : null;
        const endReference = connection.endElement ? elementNodes.get(connection.endElement) : null;
        const reference = startReference?.kind === 'signalDictionaryReference' ? { entry: startReference, side: 'start' } : endReference?.kind === 'signalDictionaryReference' ? { entry: endReference, side: 'end' } : null;
        return {
            ...(connection.startElement !== undefined ? { startElement: connection.startElement } : {}), startConnector: connection.startConnector,
            ...(connection.endElement !== undefined ? { endElement: connection.endElement } : {}), endConnector: connection.endConnector,
            ...(connection.transformation ? { transformation: structuredClone(connection.transformation) } : {}),
            ...(connection.suppressUnitConversion ? { suppressUnitConversion: true } : {}),
            ...(connection.description !== undefined ? { description: connection.description } : {}),
            ...(reference ? {
                dictionaryReference: reference.entry.element.name, dictionary: reference.entry.dictionary.name,
                entry: reference.side === 'start' ? connection.startConnector : connection.endConnector,
                ...(reference.side === 'start' ? (connection.endElement !== undefined ? { otherElement: connection.endElement } : {}) : (connection.startElement !== undefined ? { otherElement: connection.startElement } : {})),
                otherConnector: reference.side === 'start' ? connection.endConnector : connection.startConnector
            } : {})
        };
    });
    const kept = {
        middle: [Number(middle[0]), Number(middle[1])],
        // Written only where the layout widened the file's scale, so a file whose boxes fit keeps the record it always had.
        ...(Math.abs(millimetresPerCanvasUnit - 1 / canvasUnitsPerMillimetre) > 1e-12 ? { millimetresPerCanvasUnit } : {}),
        ...(system.systemGeometry ? { systemGeometry: structuredClone(system.systemGeometry) } : {}),
        elements: keptElements,
        connectors: (system.connectors ?? []).map(keptConnector),
        connections: keptConnections,
        ...(dictionaryReferences.length ? { dictionaryReferences } : {}),
        ...([...localDictionaries.values()].some((dictionary) => dictionary.ssb) ? {
            signalDictionaries: [...localDictionaries.values()].filter((dictionary) => dictionary.ssb).map((dictionary) => ({ name: dictionary.name, ...(dictionary.source !== undefined ? { source: dictionary.source } : {}), ssb: structuredClone(dictionary.ssb) }))
        } : {}),
        ...(resolveParameters && ssd.units?.length ? { units: structuredClone(ssd.units).map((unit) => ({ ...unit, annotations: [] })) } : {}),
        ...(resolveParameters && ssd.enumerations?.length ? { enumerations: structuredClone(ssd.enumerations).map((enumeration) => ({ ...enumeration, annotations: [] })) } : {})
    };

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
    const foreign = resolveParameters ? foreignAnnotations(ssd) : { count: 0, types: [] };
    const record = {
        version: 1, file: fileName, ssd: ssdName, sspVersion: ssd.version, name: projectName, system: systemName,
        ...(ssd.generationTool ? { generationTool: ssd.generationTool } : {}),
        ...(renamed.length ? { renamed } : {}),
        ...(unitConversions.length ? { unitConversions } : {}),
        notBroughtIn: items,
        kept,
        ...(foreign.count ? { foreignAnnotations: foreign.count, ...(foreign.types.length ? { foreignAnnotationTypes: foreign.types } : {}) } : {})
    };
    document.sspImport = record;
    return {
        document, report: record, name: projectName,
        allPortsOf, allSinks, allStepNodes, elementNodes, systemConnectors, paramTargets,
        externalDictBridges: externalDictBridges.filter((bridge) => bridge.direction === 'in' || bridge.writerNames.length > 0)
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
        if (!isFmuType(element.type) || element.implementation === 'ScheduledExecution') continue;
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
    const result = sspProjectDocument({ ssd, ssdName, fileName: pkg.fileName, fmus, nestedSystems, readText: packageTextReader(pkg) });
    // What of the package does not come back from an export (docs/proposals/ssp.md, The round trip): its other variants and other tools'
    // files in extra/ (Konjugate's own, an included project, is not lost: src/sspIncludedProject.mjs).
    const otherVariants = (pkg.ssds ?? []).filter((name) => name !== ssdName);
    const extraFiles = (pkg.names ?? []).filter((name) => name.startsWith('extra/') && !name.startsWith(konjugateExtraFolder) && !name.endsWith('/')).length;
    if (otherVariants.length) result.report.otherVariants = otherVariants;
    if (extraFiles) result.report.extraFiles = extraFiles;
    return result;
}

// Places the nodes, nested component instances and dictionary nodes: by their element geometry where the file gives it (centre of the
// rectangle, centred on the origin), in a grid below for the rest; In ports stacked left of everything and Out ports right of it.
// Each box is given the room the canvas draws it in (`footprint`): its In and Out port columns beside it, as many rows as it has ports.
// The file's millimetres are taken at `canvasUnitsPerMillimetre`, or wider where two boxes would then overlap: tools draw their
// boxes small and close together, where Konjugate's boxes carry their ports' names. Returns { middle, millimetresPerCanvasUnit }, which
// export takes to write a moved box's geometry back on the file's own scale.
function layOut(fmuNodes, nestedEntries, portNodes, dictNodes, document) {
    const items = [
        ...fmuNodes.map((entry) => ({ kind: 'fmu', element: entry.element, target: entry.node, ports: entry.ports })),
        ...nestedEntries.map((entry) => ({ kind: 'nested', element: entry.element, entry })),
        ...dictNodes.map((node) => ({ kind: 'dict', element: {}, target: node }))
    ];
    // An FMU node shows every input and output its FMU has; a nested system its connectors.
    const counts = (item) => (item.ports
        ? { inputs: item.ports.inputs?.length ?? 0, outputs: item.ports.outputs?.length ?? 0 }
        : connectorCounts(item.element.connectors));
    for (const item of items) item.size = footprint(counts(item));
    const placed = items.filter((item) => item.element.geometry);
    const centre = (geometry) => [(geometry.x1 + geometry.x2) / 2, (geometry.y1 + geometry.y2) / 2];
    let middle = [0, 0];
    if (placed.length) {
        const xs = placed.map((item) => centre(item.element.geometry)[0]);
        const ys = placed.map((item) => centre(item.element.geometry)[1]);
        middle = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
    }
    const scale = layoutScale(placed.map((item) => ({ centre: centre(item.element.geometry), size: item.size })));
    const setItemPosition = (item, position) => {
        if (item.kind === 'fmu' || item.kind === 'dict') {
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
    const itemPosition = (item) => (item.kind === 'fmu' || item.kind === 'dict' ? item.target.position : item.entry.position);
    for (const item of placed) {
        const [x, y] = centre(item.element.geometry);
        setItemPosition(item, [round((x - middle[0]) * scale), round((y - middle[1]) * scale), 0]);
    }
    // The rest in a grid as near square as their number allows, each cell as large as the largest box, below what the file placed.
    const unplaced = items.filter((item) => !item.element.geometry);
    if (unplaced.length) {
        const columns = Math.ceil(Math.sqrt(unplaced.length));
        const rows = Math.ceil(unplaced.length / columns);
        const cell = [Math.max(rowStep, ...unplaced.map((item) => item.size[0] + boxGap)), Math.max(...unplaced.map((item) => item.size[1] + boxGap))];
        const top = placed.length ? Math.min(...placed.map((item) => itemPosition(item)[1] - item.size[1] / 2)) - boxGap - cell[1] / 2 : (rows - 1) * cell[1] / 2;
        unplaced.forEach((item, index) => {
            const row = Math.floor(index / columns);
            const inRow = Math.min(columns, unplaced.length - row * columns);
            setItemPosition(item, [round((index % columns - (inRow - 1) / 2) * cell[0]), round(top - row * cell[1]), 0]);
        });
    }
    const lefts = items.map((item) => itemPosition(item)[0] - item.size[0] / 2);
    const rights = items.map((item) => itemPosition(item)[0] + item.size[0] / 2);
    const centres = items.map((item) => itemPosition(item)[0]);
    const tops = items.map((item) => itemPosition(item)[1] + item.size[1] / 2);
    // An In port's label is drawn to its right, towards what it feeds; an Out port's to its right, away from it.
    const left = items.length ? Math.min(Math.min(...centres) - inPortMargin, Math.min(...lefts) - inPortLabelRoom) : -inPortMargin;
    const right = items.length ? Math.max(Math.max(...centres) + portMargin, Math.max(...rights) + boxGap) : portMargin;
    const top = items.length ? Math.max(...tops) - portStep / 2 : 0;
    for (const direction of ['in', 'out']) {
        portNodes.filter((entry) => entry.direction === direction).forEach((entry, index) => {
            const position = [round(direction === 'in' ? left : right), round(top - index * portStep), 0];
            const live = document.nodes.find((candidate) => candidate.id === entry.node.id);
            if (live) live.position = position;
            entry.node.position = position;
        });
    }
    return { middle, millimetresPerCanvasUnit: 1 / scale };
}

// The room a box takes on the canvas, [width, height] in canvas units: the box itself, and beside it the column of its In ports'
// names on the left and of its Out ports' on the right (the canvas frames 3.5 units for each, src/renderer/renderer.mjs fitting the
// view), one row a port, closer rows past six (the canvas's compact column). `inputs`, `outputs`: how many ports it shows on each side.
export function footprint({ inputs = 0, outputs = 0 } = {}) {
    const rows = Math.max(inputs, outputs);
    const width = boxCore + (inputs ? portColumn : 0) + (outputs ? portColumn : 0);
    const height = Math.max(boxCore, rows * (rows > 6 ? compactPortRow : portRow) + 1);
    return [width, height];
}

const connectorCounts = (connectors = []) => ({
    inputs: connectors.filter((connector) => connector.kind === 'input' || connector.kind === 'inout').length,
    outputs: connectors.filter((connector) => connector.kind === 'output' || connector.kind === 'calculatedParameter').length
});

// The canvas units a millimetre of the file is: `canvasUnitsPerMillimetre`, or more where two boxes `{ centre, size }` (centre in the
// file's millimetres, size in canvas units) would overlap at it, so far that each pair stands apart along x or along y; not past
// `maxCanvasUnitsPerMillimetre`, for boxes the file puts (nearly) on top of each other.
export function layoutScale(boxes) {
    let scale = canvasUnitsPerMillimetre;
    for (let a = 0; a < boxes.length; a += 1) {
        for (let b = a + 1; b < boxes.length; b += 1) {
            const dx = Math.abs(boxes[a].centre[0] - boxes[b].centre[0]);
            const dy = Math.abs(boxes[a].centre[1] - boxes[b].centre[1]);
            if (!dx && !dy) continue;
            const needX = dx ? ((boxes[a].size[0] + boxes[b].size[0]) / 2 + boxGap) / dx : Infinity;
            const needY = dy ? ((boxes[a].size[1] + boxes[b].size[1]) / 2 + boxGap) / dy : Infinity;
            scale = Math.max(scale, Math.min(needX, needY));
        }
    }
    return Math.min(scale, maxCanvasUnitsPerMillimetre);
}

// The run: the default experiment's stop time, a step every FMU's fixed internal step allows (or the first FMU's own default step,
// else 0.01 s), results at most about 2000 times.
function runConfigurationFor(stepNodes, experiment, newId) {
    const start = experiment?.startTime ?? 0;
    const stopTime = Number.isFinite(experiment?.stopTime) && experiment.stopTime > start ? experiment.stopTime - start : null;
    // A Konjugate export says the run's step and output interval: taken as they are, so the opened system runs as the project did.
    const own = konjugateAnnotation(experiment?.annotations, 'Run');
    const ownGlobal = positiveNumber(own?.globalTimeStep);
    if (ownGlobal) {
        const ownOutput = positiveNumber(own.outputInterval) ?? ownGlobal;
        return { id: newId(), name: 'Default', globalTimeStep: ownGlobal, outputInterval: ownOutput, ...(stopTime ? { targetTime: stopTime } : {}) };
    }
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
