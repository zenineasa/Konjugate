/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// A project written as an SSP system (docs/proposals/ssp.md, stage 4, "Export"): the inverse of src/sspImport.mjs. Pure apart from
// what the caller hands it, so the main process (File › Export › SSP…) and the tests share it; it imports src/sspModel.mjs, so it is
// not for the window (fast-xml-parser).
//
// The package, as the proposal's table has it:
// - Each enabled FMU node of a system is a component whose `source` is its FMU, as it came, in resources/ (once per FMU, however many
//   nodes use it), its bound values in the system's parameter set.
// - Everything else of a system (states, relationships, programs, components without FMU nodes) is one FMU Konjugate builds with
//   root-port semantics (src/fmuInterface.mjs): its inputs are the values it reads from FMU outputs, nested systems' out ports and the
//   system's in ports; its outputs the states FMU nodes read, what it sets on nested systems' in ports and the system's out ports. It is
//   left out when nothing else is there. With no such cut and no root port, every state is an output, as FMU export has it.
// - A component definition holding FMU nodes is a nested System written from its own document, recursively (never flattened). An
//   `sspOrigin` naming a package is always written inline: its archive is not kept in the project.
// - A placeholder (`sspOrigin.kind` "placeholder") is a component with no source (abstract), its connectors as import kept them.
// - A binding, a setting relationship between two of the above and a port wiring are connections; a binding's `transform` is the
//   connection's transformation (a conversion import worked out from units written back as the units: no transformation; in SSP 1.0
//   as an explicit LinearTransformation with suppressUnitConversion="true", which tools that ignore units still apply).
// - Root ports are system connectors, exposed shared parameters parameter connectors; values go in one .ssv per system, bound by
//   hierarchical name. Units are declared with SI exponents from src/units.mjs (a unit it cannot read is named on the connector only).
// - Run start and stop are the DefaultExperiment; the run's step and output interval, and an FMU node's substeps, are said in a
//   Konjugate annotation (type "com.konjugate"), which Konjugate's import reads and other tools ignore.
// - Node and instance positions are element geometry, the inverse of import's (5 mm a canvas unit, y up both sides).
// What an import kept (`sspImport.kept`, a definition's `sspOrigin.kept`: src/sspImport.mjs) puts back what Konjugate would otherwise
// lose: the names, every connector as it was, each connection's own transformation, the geometry, units, enumerations and signal
// dictionaries.
//
// Numbers. Konjugate couples an FMU node one step late (Jacobi): cutting the model only at FMU nodes and nested systems puts the SSP's
// connections where Konjugate's one-step delays already are, so a master stepping by Jacobi at Konjugate's step (Konjugate itself,
// opening the SSP) gives the original's numbers, bit for bit (tests/engine/sspExport.mjs).
//
// The export's two options (docs/proposals/ssp.md, stage 5, "Entry point and choices"):
// - Components as their own FMUs (`componentFmus`): each component definition without FMU nodes is built as its own FMU,
//   resources/<Component>.fmu, from the component's own document with root-port semantics (its ports the FMU's inputs and outputs, its
//   exposed parameters the FMU's parameters), and each instance is a component sharing that file, its parameter values in the parameter
//   set. Each connection at a component's port is a cut, and so a one-step delay Konjugate's own run of the project does not have: the
//   plan counts them (`componentCuts`), and the dialog, the Readme and Open it and compare say how many.
// - Include the Konjugate project (`project`, src/sspIncludedProject.mjs): the project's .kjt under extra/com.konjugate/, with a record of
//   what the package held when it was written, so Konjugate opening the SSP can offer the editable project and say when the system was
//   changed since.

import { fmuExportInterface } from './fmuInterface.mjs';
import { rootPorts, syncDefinitions, instancePorts, instanceParameters } from './components.mjs';
import { executionProjectDocument } from './subsystems.mjs';
import { stripEdgeGroups } from './edgeGroups.mjs';
import { parseUnit } from './units.mjs';
import { stateKinds } from './ratesAndUpdates.mjs';
import { fmuRunsModelExchange } from './nodeProgram.mjs';
import { ssp1Problems, writeSsd, writeSsv, writeSsb, sspNamespaces } from './sspModel.mjs';
import { packagePath, writeSspArchive } from './sspPackage.mjs';
import { resolveUnitConversion } from './sspImport.mjs';
import { withIncludedProject } from './sspIncludedProject.mjs';
import { algebraicBlocks, balanceReads } from './algebraicStates.mjs';
import { conditionsOf, isFoundState, isInstantState } from './conditions.mjs';

export const sspExportVersions = Object.freeze(['2.0', '1.0']);
// The annotation type of Konjugate's own data in an SSD: the run's step and output interval, an FMU node's substeps.
export const konjugateAnnotationType = 'com.konjugate';
const konjugateNamespace = 'https://konjugate.app/ssp/1';
const millimetresPerCanvasUnit = 5;
// The rectangle an element without kept geometry is given, in millimetres: the size of a node on the canvas.
const elementSize = [20, 12];

const clone = (value) => structuredClone(value);
const endpointNodeId = (endpoint) => Number(endpoint !== null && typeof endpoint === 'object' ? endpoint.nodeId : endpoint);
const endpointStateId = (endpoint) => (endpoint !== null && typeof endpoint === 'object' ? endpoint.stateId ?? null : null);
const floatTypes = new Set(['Real', 'Float64', 'Float32']);
// The name of a part Konjugate builds, as its component, its FMU's file and its modelIdentifier: the project's (or nested system's)
// name as one word of letters and digits, each word capitalized ("Heated room PID" → HeatedRoomPid; a word already in capitals as one
// capitalized word, one with capitals inside kept as it is), accents dropped, and not starting with a digit. Some tools cannot run a
// component whose name has a space (OMSimulator 3.0: tests/fixtures/ssp/omsimulator/README.md). Unique against `taken` by a number.
export function partNameOf(name, taken = new Set()) {
    const words = String(name ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').split(/[^A-Za-z0-9]+/).filter(Boolean);
    const word = (text) => (/^[A-Z0-9]+$/.test(text) && /[A-Z]/.test(text) && text.length > 1 ? text[0] + text.slice(1).toLowerCase() : text[0].toUpperCase() + text.slice(1));
    let base = words.map(word).join('').slice(0, 64) || 'Model';
    if (/^[0-9]/.test(base)) base = `Model${base}`;
    let candidate = base;
    for (let suffix = 2; taken.has(candidate); suffix += 1) candidate = `${base}${suffix}`;
    return candidate;
}

const fileSafe = (name) => String(name || 'Model').replace(/[\\/:*?"<>|#\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Model';
// The package's paths, told apart as a case-insensitive file system tells them (macOS's and Windows's, where "Pump.fmu" and
// "pump.fmu" are one file).
const pathSet = () => {
    const taken = new Set();
    return { has: (path) => taken.has(path.toLowerCase()), add: (path) => taken.add(path.toLowerCase()) };
};
// A path kept from the SSP the project was opened from, if it is a plain file of the package's resources/ folder (never one that
// climbs out, an absolute one or a variant fragment), else null: the export then names the file itself.
const safeKeptPath = (source) => {
    if (typeof source !== 'string') return null;
    const plain = source.replace(/^\.\//, '');
    const resolved = packagePath(plain);
    return !resolved.refused && !resolved.fragment && resolved.path === plain && /^resources\/[^/]/.test(plain) ? plain : null;
};
const sameNumber = (a, b) => Math.abs(Number(a) - Number(b)) <= 1e-9 * Math.max(1, Math.abs(Number(a)), Math.abs(Number(b)));

// ---- Transforms back -------------------------------------------------------------------------------------------------------

// A setting relationship as src/boxPorts.mjs settingRelationship makes it: one state of the source set on the target, plain or through
// a transform. { transform } (null for a plain copy) when it is one, else null.
export function settingTransformOf(edge) {
    const model = edge?.equationModel;
    if (!model || edge.directionality !== 'directed' || (edge.parameters ?? []).length) return null;
    if (model.output?.role !== 'target' || Number(model.output.stateId) !== Number(endpointStateId(edge.target))) return null;
    // The editor offers time (t) to every equation; the forms below read only the source's state, so an unused time binding is no reason.
    const bindings = (model.bindings ?? []).filter((binding) => binding.kind !== 'time');
    if (bindings.length !== 1 || bindings[0].kind !== 'state' || bindings[0].role !== 'source' || Number(bindings[0].stateId) !== Number(endpointStateId(edge.source))) return null;
    if ((edge.resets ?? []).length || edge.groupId != null) return null;
    const symbol = bindings[0].symbol;
    const math = model.mathJson;
    if (math === symbol) return { transform: null };
    const scaled = (value) => {
        if (value === symbol) return 1;
        if (Array.isArray(value) && value[0] === 'Multiply' && value.length === 3 && typeof value[1] === 'number' && value[2] === symbol) return value[1];
        return null;
    };
    if (Array.isArray(math) && math[0] === 'Multiply') {
        const factor = scaled(math);
        if (factor !== null) return { transform: { factor, offset: 0 } };
    }
    if (Array.isArray(math) && math[0] === 'Add' && math.length === 3 && typeof math[2] === 'number') {
        const factor = scaled(math[1]);
        if (factor !== null) return { transform: { factor, offset: math[2] } };
    }
    if (Array.isArray(math) && math[0] === 'Which' && math.length >= 5) {
        const map = [];
        const rounded = JSON.stringify(['Floor', ['Add', symbol, 0.5]]);
        for (let index = 1; index < math.length - 2; index += 2) {
            const condition = math[index];
            if (!Array.isArray(condition) || condition[0] !== 'Equal' || JSON.stringify(condition[1]) !== rounded || typeof condition[2] !== 'number' || typeof math[index + 1] !== 'number') return null;
            map.push([condition[2], math[index + 1]]);
        }
        if (math.at(-2) !== 'True') return null;
        return { transform: { map } };
    }
    return null;
}

const isIdentity = (transform) => !transform || (!transform.map && (transform.factor ?? 1) === 1 && (transform.offset ?? 0) === 0 && transform.from !== 'linear');

// The transformation an SSP connection carries for a Konjugate transform between connectors of `fromUnit` and `toUnit`: none for a
// conversion the units give (SSP converts them itself), the linear part left when a unit conversion is folded in, a mapping as Boolean,
// Enumeration (by item name) or Integer mapping by the connectors' types. `kept` is the connection's own transformation an import kept,
// used when the transform is the one import made of it. `explicitUnits` (SSP 1.0) writes a conversion the units give as the whole
// LinearTransformation with suppressUnitConversion="true" instead: SSP only says a tool "can" convert units, and tools that read
// SSP 1.0 (OMSimulator, FMPy) do not, where every tool applies an explicit transformation.
export function transformationFor(transform, { fromUnit, toUnit, units = [], fromType = null, toType = null, enumerations = [], fromEnumeration = null, toEnumeration = null, kept = null, keptSuppress = false, explicitUnits = false }) {
    if (!transform) return kept?.kind === 'linear' && keptSuppress ? { transformation: kept, suppressUnitConversion: true } : { transformation: null };
    if (transform.map) {
        if (kept && ['boolean', 'integer', 'enumeration'].includes(kept.kind)) return { transformation: kept };
        const bothBoolean = fromType === 'Boolean' && toType === 'Boolean';
        const fromEnum = fromEnumeration ? enumerations.find((item) => item.name === fromEnumeration) : null;
        const toEnum = toEnumeration ? enumerations.find((item) => item.name === toEnumeration) : null;
        if (bothBoolean) return { transformation: { kind: 'boolean', entries: transform.map.map(([from, to]) => ({ source: Boolean(from), target: Boolean(to) })) } };
        if (fromEnum && toEnum) {
            const nameOf = (enumeration, value) => enumeration.items.find((item) => Number(item.value) === value)?.name;
            const entries = transform.map.map(([from, to]) => ({ source: nameOf(fromEnum, from), target: nameOf(toEnum, to) }));
            if (entries.every((entry) => entry.source !== undefined && entry.target !== undefined)) return { transformation: { kind: 'enumeration', entries } };
        }
        return { transformation: { kind: 'integer', entries: transform.map.map(([from, to]) => ({ source: String(Math.round(from)), target: String(Math.round(to)) })) } };
    }
    const factor = transform.factor ?? 1;
    const offset = transform.offset ?? 0;
    const conversion = fromUnit && toUnit && fromUnit !== toUnit ? resolveUnitConversion(fromUnit, toUnit, units) : null;
    const converts = conversion && (conversion.factor !== 1 || conversion.offset !== 0);
    if (converts && explicitUnits) {
        if (kept?.kind === 'linear' && keptSuppress && (kept.factor ?? 1) === factor && (kept.offset ?? 0) === offset) return { transformation: kept, suppressUnitConversion: true };
        return { transformation: { kind: 'linear', factor, offset }, suppressUnitConversion: true };
    }
    // Import composes the units' conversion first and the linear transformation after it (SSP 2.0.1 §5.3.2); the kept one is used when
    // composing it again gives this transform exactly, so the file says what its author said.
    if (kept?.kind === 'linear') {
        const lf = kept.factor ?? 1;
        const lo = kept.offset ?? 0;
        const uf = converts && !keptSuppress ? conversion.factor : 1;
        const uo = converts && !keptSuppress ? conversion.offset : 0;
        if (lf * uf === factor && lf * uo + lo === offset) return { transformation: kept, ...(keptSuppress ? { suppressUnitConversion: true } : {}) };
    }
    if (converts) {
        if (conversion.factor === factor && conversion.offset === offset && transform.from !== 'linear') return { transformation: null };
        const lf = factor / conversion.factor;
        const lo = offset - lf * conversion.offset;
        return { transformation: { kind: 'linear', factor: lf, offset: lo } };
    }
    if (fromUnit && toUnit && fromUnit !== toUnit) {
        // Units SSP cannot convert between (Konjugate's catalogue does not know one): the transform is written as it is, conversion off.
        return { transformation: { kind: 'linear', factor, offset }, suppressUnitConversion: true };
    }
    if (isIdentity(transform)) return { transformation: null };
    return { transformation: { kind: 'linear', factor, offset } };
}

// ---- Units -----------------------------------------------------------------------------------------------------------------
const exponentOrder = ['m', 'kg', 's', 'A', 'K', 'mol', 'cd', 'rad'];
// A Konjugate unit as an ssc:Unit: its SI exponents, factor and offset from src/units.mjs, or null when it cannot be read.
export function sspUnitOf(name) {
    // "1/K" (as Modelica tools write it) is read as K^-1, which the unit parser knows.
    const reciprocal = /^1\/([A-Za-zµ°Ω]+)$/.exec(name ?? '');
    const parsed = parseUnit(reciprocal ? `${reciprocal[1]}^-1` : name);
    if (!parsed || !name) return null;
    const baseUnit = {};
    for (const exponent of ['kg', 'm', 's', 'A', 'K', 'mol', 'cd', 'rad']) {
        const value = parsed.dimensions[exponentOrder.indexOf(exponent)];
        if (value) {
            if (!Number.isInteger(value)) return null;
            baseUnit[exponent] = value;
        }
    }
    if (parsed.scale !== 1) baseUnit.factor = parsed.scale;
    if (parsed.offset) baseUnit.offset = parsed.offset;
    return { name, baseUnit, annotations: [] };
}

// ---- Membership --------------------------------------------------------------------------------------------------------------

// The FMU nodes a document runs: enabled, of kind "fmi"; inside its definitions too.
export function documentHasFmuNodes(document) {
    if ((document?.nodes ?? []).some((node) => !node.deleted && node.enabled !== false && node.implementation?.kind === 'fmi')) return true;
    return (document?.subsystemDefinitions ?? []).some((definition) => documentHasFmuNodes(definition.document));
}

// The instance a node or subsystem belongs to at this level: its nearest enclosing subsystem with a definition, or null.
function ownerInstance(subsystemsById, subsystemId) {
    let current = subsystemsById.get(subsystemId ?? null) ?? null;
    while (current) {
        if (current.definitionId != null) return current;
        current = subsystemsById.get(current.parentSubsystemId ?? null) ?? null;
    }
    return null;
}

// ---- Kept import data --------------------------------------------------------------------------------------------------------
function keptFor(kept) {
    const elements = new Map();
    for (const element of kept?.elements ?? []) if (element && Number.isSafeInteger(element.id)) elements.set(element.id, element);
    return { kept: kept ?? null, elements };
}

// Where an element goes on the SSP diagram: its kept rectangle while it stands where import put it, else a rectangle of the kept size
// (or a node's) around its position.
function geometryFor(position, keptElement, middle, scale = millimetresPerCanvasUnit) {
    const [x, y] = [Number(position?.[0] ?? 0), Number(position?.[1] ?? 0)];
    const imported = keptElement?.position;
    if (keptElement && imported && sameNumber(imported[0], x) && sameNumber(imported[1], y)) return keptElement.geometry ? clone(keptElement.geometry) : null;
    const size = keptElement?.geometry ? [Math.abs(keptElement.geometry.x2 - keptElement.geometry.x1), Math.abs(keptElement.geometry.y2 - keptElement.geometry.y1)] : elementSize;
    const centre = [x * scale + (middle?.[0] ?? 0), y * scale + (middle?.[1] ?? 0)];
    const round = (value) => Math.round(value * 1e6) / 1e6;
    return { x1: round(centre[0] - size[0] / 2), y1: round(centre[1] - size[1] / 2), x2: round(centre[0] + size[0] / 2), y2: round(centre[1] + size[1] / 2) };
}

const konjugateAnnotation = (name, attributes) => ({
    uri: sspNamespaces.ssc, name: 'Annotation', prefix: 'ssc', attributes: { type: konjugateAnnotationType },
    children: [{ uri: konjugateNamespace, name, prefix: 'kj', attributes: Object.fromEntries(Object.entries(attributes).map(([key, value]) => [key, String(value)])), children: [] }]
});

// ---- The plan ------------------------------------------------------------------------------------------------------------------

// The package for `document` (a project document as the window serializes it: components, root ports, definitions), without building
// anything: { ssd, files, konjugateParts, fmuFiles, problems, unitsByName, losses, ssp1 }.
// - `fmuPorts(implementation)` gives what an FMU node's FMU offers (src/fmuDescription.mjs describeInstalledFmuPorts), or null.
// - `konjugateParts`: [{ path, modelName, document, fmuInterface, element }] for the caller to build with FMU export (generateFmuPackage)
//   at `fmiVersion`; `fmuFiles`: [{ path, fmuId, fmuVersion, sha256 }] to copy from the library, byte for byte.
// - `files`: { path: text } of the SSD, parameter sets and signal dictionaries.
// - `problems`: what keeps it from being exported, each { key, values } (said by the window).
// - `unitsByName`: units Konjugate cannot give SI exponents for, written by name only; `losses`: what an import of it will not have.
// - `ssp1`: { fits, needs2: [{ key, values }] }: whether Save as SSP 1.0 is offered, and what needs 2.0.
// - `dotted`: the names of systems, components and systems' connectors it writes with a dot, each once, as written (a warning, not a
//   problem: some tools, OMSimulator for one, cannot run a system with such a name).
// - `modelExchange`: the components written implementation="ModelExchange" (FMU nodes Konjugate integrates), by their path in the system,
//   which another tool integrates with its own solver: the "same numbers" promise, which rests on Jacobi coupling, does not cover them.
// - `modelExchangeLoops`: [[path, ...]], each a ring of those components whose outputs depend instantly on each other (modelExchangeRings),
//   which a tool running the system must solve as a loop, as Konjugate does (docs/proposals/algebraicConstraints.md, stage 1).
// - `componentFmus` (the option Components as their own FMUs): `componentParts`, [{ path, modelName, document, fmuInterface, instances,
//   systemPath }], each component definition's FMU for the caller to build as it builds `konjugateParts`, and `componentCuts`, the number
//   of connections at their ports (each a one-step delay Konjugate's own run does not have).
export function planSspExport(document, { name = 'Model', sspVersion = '2.0', fmiVersion = '2.0', fmuPorts = () => null, stopTime = null, ownership = null, componentFmus = false } = {}) { // i18n-ignore: names and a description written into the SSP file, not shown on screen
    const ctx = {
        // SSP 1.0 builds the part Konjugate runs as FMI 2.0 (docs/proposals/ssp.md, Which SSP version).
        name: fileSafe(name), projectName: name, sspVersion, fmiVersion: sspVersion === '1.0' ? '2.0' : fmiVersion, fmuPorts, ownership,
        konjugateParts: [], fmuFiles: new Map(), files: {}, problems: [], unitsUsed: new Map(), unitsByName: new Set(), losses: [],
        needs2: [], keptUnits: [], keptEnumerations: [], enumerations: [], usedEnumerations: new Set(), usedPaths: pathSet(), dictionaryFiles: [],
        componentFmus: componentFmus === true, componentParts: [], componentModelNames: new Set(), componentCuts: 0, modelExchange: [], modelExchangeLoops: []
    };
    const record = document.sspImport ?? null;
    const top = clone(document);
    delete top.sspImport;
    syncDefinitions(top);
    const runConfiguration = (top.runConfigurations ?? []).find((item) => item.id === top.activeRunConfigurationId) ?? top.runConfigurations?.[0] ?? null;
    // A component's FMU steps as the project does: the project's run settings, not the ones its own document was saved with.
    ctx.runConfigurations = clone(top.runConfigurations ?? []);
    ctx.activeRunConfigurationId = top.activeRunConfigurationId;
    ctx.metadata = { ...(top.metadata ?? {}) };
    const projectName = record?.name && record.kept ? record.name : name;
    ctx.keptUnits = record?.kept?.units ?? [];
    ctx.keptEnumerations = record?.kept?.enumerations ?? [];
    const system = exportSystem(top, ctx, { path: [], systemName: record?.kept ? (record.system ?? projectName) : projectName, kept: record?.kept ?? null, renamed: record?.renamed ?? [], isTop: true });
    // Units: the ones an import kept, then each unit a connector names that Konjugate gives exponents for.
    const units = clone(ctx.keptUnits);
    for (const unit of ctx.unitsUsed.keys()) {
        if (units.some((item) => item.name === unit)) continue;
        const sspUnit = sspUnitOf(unit);
        if (sspUnit) units.push(sspUnit);
        else ctx.unitsByName.add(unit);
    }
    // Enumerations: the ones an import kept, then each FMU's a connector or value of this file names.
    const usedEnumerations = new Set(ctx.usedEnumerations);
    const visitTypes = (item) => {
        for (const connector of item.connectors ?? []) if (connector.type?.enumeration) usedEnumerations.add(connector.type.enumeration);
        for (const child of item.elements ?? []) visitTypes(child);
        for (const dictionary of item.signalDictionaries ?? []) for (const entry of dictionary.inline?.entries ?? []) if (entry.type?.enumeration) usedEnumerations.add(entry.type.enumeration);
    };
    visitTypes(system);
    const enumerations = clone(ctx.keptEnumerations);
    for (const enumeration of ctx.enumerations) if (usedEnumerations.has(enumeration.name) && !enumerations.some((item) => item.name === enumeration.name)) enumerations.push(enumeration);
    const target = Number.isFinite(stopTime) && stopTime > 0 ? stopTime : Number(runConfiguration?.targetTime);
    const experimentAnnotation = runConfiguration ? konjugateAnnotation('Run', {
        globalTimeStep: runConfiguration.globalTimeStep, outputInterval: runConfiguration.outputInterval ?? runConfiguration.globalTimeStep
    }) : null;
    const ssd = {
        version: sspVersion, name: projectName, generationTool: 'Konjugate',
        system: { kind: 'system', ...system },
        enumerations, units,
        defaultExperiment: { startTime: 0, ...(Number.isFinite(target) && target > 0 ? { stopTime: target } : {}), annotations: experimentAnnotation ? [experimentAnnotation] : [] },
        metaData: [], signatures: [], annotations: []
    };
    // What needs SSP 2.0 (docs/proposals/ssp.md, Which SSP version): FMI 3.0 FMUs, and what the SSD has that 1.0 does not.
    const needs2 = [...ctx.needs2];
    for (const problem of ssp1Problems(ssd)) {
        if (problem.what === 'abstract') needs2.push({ key: 'sspExport.needs2.abstract', values: { name: problem.name } });
        else if (problem.what === 'array') needs2.push({ key: 'sspExport.needs2.array', values: { name: problem.name } });
        else if (problem.what === 'type') needs2.push({ key: 'sspExport.needs2.type', values: { name: problem.name, type: problem.type } });
        else needs2.push({ key: 'sspExport.needs2.other', values: { name: problem.name } });
    }
    const seen = new Set();
    const ssp1 = { fits: !needs2.length, needs2: needs2.filter((item) => { const key = JSON.stringify(item); if (seen.has(key)) return false; seen.add(key); return true; }) };
    if (sspVersion === '1.0' && !ssp1.fits) ctx.problems.push({ key: 'sspExport.problem.needs2', values: { names: ssp1.needs2.map((item) => item.values.name).join(', ') } });
    if (!ctx.problems.length) ctx.files['SystemStructure.ssd'] = writeSsd(ssd, { version: sspVersion });
    // What an import of this package will not have: the import's own losses kept with the project, then this project's.
    const losses = [];
    for (const item of record?.notBroughtIn ?? []) {
        if (item.kind === 'refused') losses.push({ key: 'sspExport.loss.refused', values: { name: item.name, reason: item.reason, detail: item.detail ?? '' }, reason: item.reason });
        // Rotation and connector geometry are kept with the project and written back; waypoints, notes and icons are not.
        else if (item.kind === 'notKept' && !['rotation', 'connectorGeometry'].includes(item.what)) losses.push({ key: `sspExport.loss.${item.what === 'waypoints' ? 'waypoints' : item.what === 'note' ? 'note' : item.what === 'icon' ? 'icon' : 'notKept'}`, values: { name: item.name, count: item.count ?? 0 } });
    }
    for (const variant of record?.otherVariants ?? []) losses.push({ key: 'sspExport.loss.variant', values: { name: variant } });
    // Which tools, when the import kept them (an older project's record has only the count).
    if (record?.foreignAnnotations) {
        losses.push(record.foreignAnnotationTypes?.length
            ? { key: 'sspExport.loss.annotationsOf', values: { count: record.foreignAnnotations, tools: record.foreignAnnotationTypes } }
            : { key: 'sspExport.loss.annotations', values: { count: record.foreignAnnotations } });
    }
    if (record?.extraFiles) losses.push({ key: 'sspExport.loss.extra', values: { count: record.extraFiles } });
    losses.push(...ctx.losses);
    return {
        ssd, files: ctx.files, konjugateParts: ctx.konjugateParts, componentParts: ctx.componentParts, componentFmus: ctx.componentFmus, componentCuts: ctx.componentCuts,
        modelExchange: ctx.modelExchange, modelExchangeLoops: ctx.modelExchangeLoops,
        fmuFiles: [...ctx.fmuFiles.values()], problems: ctx.problems,
        unitsByName: [...ctx.unitsByName].sort(), losses, ssp1, dotted: dottedNames(ssd.system), sspVersion, fmiVersion: ctx.fmiVersion, name: projectName, fileName: ctx.name,
        runConfiguration: runConfiguration ? { globalTimeStep: runConfiguration.globalTimeStep, outputInterval: runConfiguration.outputInterval ?? runConfiguration.globalTimeStep, ...(Number.isFinite(target) && target > 0 ? { targetTime: target } : {}) } : null
    };
}

// The names with a dot in `system` and the systems inside it: each system's name and connectors, each component's name. A
// component's connectors are its FMU's variable names, where FMI's structured names have dots ("Body.Temperature") and tools run
// them; OMSimulator cannot run a system whose name has a dot (tests/fixtures/ssp/omsimulator/README.md, "Names with a space or a dot").
export function dottedNames(system) {
    const names = new Set();
    const visit = (item) => {
        if (item.name?.includes('.')) names.add(item.name);
        if (item.kind !== 'system') return;
        for (const connector of item.connectors ?? []) if (connector.name?.includes('.')) names.add(connector.name);
        for (const element of item.elements ?? []) visit(element);
    };
    visit(system);
    return [...names];
}

// The .ssp for a plan: its files, each Konjugate part's and component's FMU (`konjugateFmus`, { path: bytes }), each FMU node's FMU
// (`fmuBytes`, { path: bytes }), the Readme, and with Include the Konjugate project the project's .kjt (`project`, as
// src/sspIncludedProject.mjs withIncludedProject takes it). Deterministic, FMUs stored (src/sspPackage.mjs writeSspArchive).
export function assembleSspPackage(plan, { konjugateFmus = {}, fmuBytes = {}, readme = null, project = null } = {}) {
    const encode = (text) => new TextEncoder().encode(text);
    const entries = {};
    for (const [path, text] of Object.entries(plan.files)) entries[path] = encode(text);
    for (const part of [...plan.konjugateParts, ...(plan.componentParts ?? [])]) {
        const bytes = konjugateFmus[part.path];
        if (!bytes) throw new Error(`The FMU of ${part.modelName} was not built.`); // i18n-ignore: the caller builds every part first: a bug if a person ever meets it
        entries[part.path] = bytes;
    }
    for (const file of plan.fmuFiles) {
        const bytes = fmuBytes[file.path];
        if (!bytes) throw new Error(`${file.path} is missing.`); // i18n-ignore: the caller copies every FMU first: a bug if a person ever meets it
        entries[file.path] = bytes;
    }
    if (readme) entries['documentation/README.txt'] = encode(readme);
    return writeSspArchive(project ? withIncludedProject(entries, project) : entries);
}

// The export's Readme: what the package holds and the step its Konjugate FMUs carry (docs/proposals/ssp.md, Same numbers as Konjugate).
export function sspReadme(plan, { project = false } = {}) {
    const step = plan.runConfiguration?.globalTimeStep;
    const cuts = plan.componentCuts ?? 0;
    const lines = [
        `${plan.name}: a system written by Konjugate (https://github.com/zenineasa/Konjugate) as SSP ${plan.sspVersion === '1.0' ? '1.0' : '2.0 (to the 2.0.1 specification)'}.`,
        '',
        'SystemStructure.ssd is the system; resources/ holds its FMUs and parameter sets.',
        ...plan.konjugateParts.map((part) => `- ${part.path}: the part of the model Konjugate runs itself, built by Konjugate as an FMI ${plan.fmiVersion} Co-Simulation FMU.`),
        ...(plan.componentParts ?? []).map((part) => `- ${part.path}: the component ${part.definitionName}, built by Konjugate as an FMI ${plan.fmiVersion} Co-Simulation FMU (${part.instances.join(', ')}).`),
        ...plan.fmuFiles.map((file) => `- ${file.path}: an FMU of the model, as it came.`),
        ...(project ? ['- extra/com.konjugate/: the Konjugate project the system was exported from, which Konjugate offers to open instead of the FMUs.'] : []),
        ...(plan.componentFmus && (plan.componentParts ?? []).length ? [
            '',
            'Components as their own FMUs',
            '',
            `Each component above is an FMU of its own, so each connection at one of its ports is a cut: ${cuts === 1 ? 'one connection, a one-step delay' : `${cuts} connections, each a one-step delay`}`,
            'that Konjugate\'s own run of the project does not have. Results differ from Konjugate\'s by differences of that order.'
        ] : []),
        ...((plan.modelExchange ?? []).length ? [
            '',
            'Model Exchange',
            '',
            ...plan.modelExchange.map((name) => `${name} is a Model Exchange component: the tool running this system integrates it with its own solver, so its numbers there are close to Konjugate's, not the same. Konjugate opening this package integrates it again and gives its own numbers.`),
            ...(plan.modelExchangeLoops ?? []).map((names) => `The outputs of ${quotedList(names)} depend instantly on each other: a tool running this system must solve that loop (OMSimulator does).`),
            'What follows about the step holds for the Co-Simulation components.'
        ] : []),
        '',
        'The step',
        '',
        'SSP does not say how a master steps. Konjugate couples FMUs by Jacobi: every FMU reads the values its inputs had at the start',
        'of a communication step, so an FMU\'s output reaches its reader one step later. Step every FMU here that way, at a communication',
        step ? `step of ${step} s, and the results are Konjugate's own.` : 'step of the model\'s step, and the results are Konjugate\'s own.',
        plan.fmiVersion === '3.0'
            ? 'The FMUs Konjugate built say their step as fixedInternalStepSize (FMI 3.0); a communication step must be a whole number of it.'
            : 'The FMUs Konjugate built say their step in a Konjugate vendor annotation (FMI 2.0 has no attribute for it); a communication step must be a whole number of it.',
        ''
    ];
    return lines.join('\n'); // i18n-ignore: a file inside the SSP, for whoever opens it, in English as the FMUs' Readmes are
}

// Names in quotation marks, joined with commas and "and", for the Readme (in English, as the FMUs' Readmes are).
const quotedList = (names) => {
    const quoted = names.map((name) => `'${name}'`);
    return quoted.length <= 2 ? quoted.join(' and ') : `${quoted.slice(0, -1).join(', ')} and ${quoted.at(-1)}`;
};

// Rings of Model Exchange FMU nodes whose outputs depend instantly on each other (docs/proposals/algebraicConstraints.md, stage 1): an
// output reads, at the same instant, the inputs its FMU declares it depends on (ports.modelExchange.instantInputs), and an input bound to
// another such output reads that output. Each ring (a cycle among those outputs, one output reading itself included) as its nodes, in the
// order of `nodes`; `portsOf(node)` gives a node's ports (describeInstalledFmuPorts).
export function modelExchangeRings(nodes, portsOf) {
    const outputAt = new Map(); // stateId → vertex of an output worked out at the instant
    const vertices = [];
    for (const node of nodes) {
        const instant = portsOf(node)?.modelExchange?.instantInputs ?? {};
        for (const output of node.implementation?.outputs ?? []) {
            if (!Object.hasOwn(instant, output.key)) continue;
            const vertex = { node, inputs: instant[output.key], index: vertices.length, next: [] };
            vertices.push(vertex);
            outputAt.set(Number(output.stateId), vertex);
        }
    }
    // An edge from an output to each output of the node reading it through an input that output depends on.
    for (const vertex of vertices) {
        for (const binding of vertex.node.implementation?.bindings ?? []) {
            if (binding.kind !== 'state' || !vertex.inputs.includes(binding.key)) continue;
            const source = outputAt.get(Number(binding.stateId));
            if (source) source.next.push(vertex);
        }
    }
    // Tarjan's strongly connected components, iteratively.
    const order = new Array(vertices.length).fill(-1);
    const low = new Array(vertices.length).fill(0);
    const onStack = new Array(vertices.length).fill(false);
    const stack = [];
    const rings = [];
    let counter = 0;
    for (const root of vertices) {
        if (order[root.index] >= 0) continue;
        const work = [[root, 0]];
        order[root.index] = low[root.index] = counter++;
        stack.push(root);
        onStack[root.index] = true;
        while (work.length) {
            const frame = work.at(-1);
            const [vertex, at] = frame;
            if (at < vertex.next.length) {
                frame[1] += 1;
                const next = vertex.next[at];
                if (order[next.index] < 0) {
                    order[next.index] = low[next.index] = counter++;
                    stack.push(next);
                    onStack[next.index] = true;
                    work.push([next, 0]);
                } else if (onStack[next.index]) low[vertex.index] = Math.min(low[vertex.index], order[next.index]);
                continue;
            }
            work.pop();
            if (work.length) low[work.at(-1)[0].index] = Math.min(low[work.at(-1)[0].index], low[vertex.index]);
            if (low[vertex.index] !== order[vertex.index]) continue;
            const component = [];
            let member;
            do {
                member = stack.pop();
                onStack[member.index] = false;
                component.push(member);
            } while (member !== vertex);
            if (component.length > 1 || vertex.next.includes(vertex)) {
                const inRing = new Set(component.map((entry) => entry.node));
                rings.push(nodes.filter((node) => inRing.has(node)));
            }
        }
    }
    return rings;
}

// ---- One system ------------------------------------------------------------------------------------------------------------

function connectorType(unit, ctx, type = 'Real') { // i18n-ignore: names and a description written into the SSP file, not shown on screen
    const name = ctx.sspVersion === '1.0' ? 'Real' : (type === 'Real' ? 'Float64' : type);
    if (unit) ctx.unitsUsed.set(unit, true);
    return floatTypes.has(name) || name === 'Real' ? { name, ...(unit ? { unit } : {}) } : { name };
}

// The symbols a MathJSON expression names (its leaves that are not numbers).
function mathJsonNames(expression, into = new Set()) {
    if (Array.isArray(expression)) expression.slice(1).forEach((argument) => mathJsonNames(argument, into));
    else if (typeof expression === 'string' && !['True', 'False'].includes(expression) && !Number.isFinite(Number(expression))) into.add(expression);
    return into;
}

// The equations index reduction differentiates (docs/proposals/algebraicConstraints.md, Higher index: refuse first, then reduce), as code
// export finds them (src/constraintExport.mjs): a condition reading no found or algebraic state, and an algebraic state's balance whose parts
// read none; each with the nodes of every state it and its derivatives read (each Rate state read, then what its rate reads, three times at
// most, to the first found or algebraic state), and its label.
function reducedEquations(nodes, edges) {
    const live = (nodes ?? []).filter((node) => node && node.enabled !== false && !node.deleted);
    const stateOwner = new Map();
    const instant = new Set();
    const label = new Map();
    for (const node of live) {
        for (const state of node.states ?? []) {
            stateOwner.set(Number(state.id), node.id);
            label.set(Number(state.id), `${node.name}'s ${state.symbol ?? state.name}`);
            if (isInstantState(state)) instant.add(Number(state.id));
        }
    }
    if (!instant.size) return [];
    const reads = balanceReads(live, edges ?? [], { used: true });
    // Every state the levels read, from the states the equation reads.
    const reached = (start) => {
        const all = new Set(start);
        let frontier = start.filter((stateId) => !instant.has(stateId));
        for (let order = 0; order < 3 && frontier.length; order += 1) {
            const next = [];
            for (const stateId of frontier) {
                for (const read of reads(stateId)) {
                    if (all.has(read)) continue;
                    all.add(read);
                    if (!instant.has(read)) next.push(read);
                }
            }
            frontier = next;
        }
        return [...all];
    };
    const found = [];
    const add = (start, text) => {
        if (!start.length || start.some((stateId) => instant.has(stateId))) return;
        found.push({ label: text, nodeIds: [...new Set(reached(start).map((stateId) => stateOwner.get(stateId)).filter((nodeId) => nodeId !== undefined))] });
    };
    for (const owner of [...live, ...(edges ?? []).filter((edge) => edge && edge.enabled !== false && !edge.deleted)]) {
        for (const condition of conditionsOf(owner)) {
            const used = new Set([...mathJsonNames(condition.left?.mathJson), ...mathJsonNames(condition.right?.mathJson)]);
            const start = (condition.bindings ?? []).filter((binding) => binding?.kind === 'state' && used.has(binding.symbol)).map((binding) => Number(binding.stateId));
            add([...new Set(start)], `${owner.name}'s ${condition.name ? `${condition.name} ` : ''}condition`);
        }
    }
    for (const node of live) {
        for (const state of node.states ?? []) {
            if (!isInstantState(state) || isFoundState(state)) continue;
            add(reads(state.id), label.get(Number(state.id)));
        }
    }
    return found;
}

function exportSystem(doc, ctx, { path, systemName, kept, renamed = [], isTop = false, extraPorts = [], origin = [0, 0] }) {
    const work = stripEdgeGroups(doc);
    const keptData = keptFor(kept);
    const middle = kept?.middle ?? [0, 0];
    // The file's millimetres a canvas unit was when it was opened (src/sspImport.mjs layOut widens the scale where boxes would overlap).
    const scale = kept?.millimetresPerCanvasUnit ?? millimetresPerCanvasUnit;
    // Positions on this system's diagram: a component's parts stand where its instance stands, so they are taken from there.
    const local = (position) => [Number(position?.[0] ?? 0) - Number(origin[0] ?? 0), Number(position?.[1] ?? 0) - Number(origin[1] ?? 0)];
    const renamedNode = new Map(renamed.filter((item) => item.kind === 'node').map((item) => [item.id, item.original]));
    const renamedPort = new Map(renamed.filter((item) => item.kind === 'port').map((item) => [item.id, item.original]));
    const renamedSubsystem = new Map(renamed.filter((item) => item.kind === 'subsystem').map((item) => [item.id, item.original]));
    const subsystemsById = new Map((work.subsystems ?? []).map((subsystem) => [subsystem.id, subsystem]));
    const nodesById = new Map((work.nodes ?? []).map((node) => [node.id, node]));
    const stateOwner = new Map();
    for (const node of work.nodes ?? []) for (const state of node.states ?? []) stateOwner.set(Number(state.id), node);
    const where = (suffix) => [...path, suffix].filter(Boolean).join('.');

    // ---- What this level holds ---------------------------------------------------------------------------------------------
    const levelInstances = (work.subsystems ?? []).filter((subsystem) => subsystem.definitionId != null && !subsystem.deleted && !ownerInstance(subsystemsById, subsystem.parentSubsystemId));
    const definitionOf = (instance) => (work.subsystemDefinitions ?? []).find((definition) => definition.id === instance.definitionId);
    const instanceKind = new Map();
    for (const instance of levelInstances) {
        const definition = definitionOf(instance);
        const placeholder = definition?.sspOrigin?.kind === 'placeholder' && !documentHasFmuNodes(definition.document);
        // With Components as their own FMUs, a component without FMU nodes is its own FMU ('component'), not part of Konjugate's.
        instanceKind.set(instance.id, placeholder ? 'placeholder' : definition && documentHasFmuNodes(definition.document) ? 'system' : ctx.componentFmus && definition ? 'component' : 'konjugate');
    }
    const ownerOf = (node) => ownerInstance(subsystemsById, node.subsystemId);
    const nodeOwnerKind = (node) => { const owner = ownerOf(node); return owner ? instanceKind.get(owner.id) : null; };
    const fmuNodes = (work.nodes ?? []).filter((node) => !node.deleted && !ownerOf(node) && node.enabled !== false && node.implementation?.kind === 'fmi');
    const fmuNodeIds = new Set(fmuNodes.map((node) => node.id));
    const structuralInstances = levelInstances.filter((instance) => instanceKind.get(instance.id) !== 'konjugate');

    // The level's own ports: root ports (a project), or a definition's declared and derived ports (extraPorts).
    const levelPorts = [...rootPorts(work), ...extraPorts.map((port) => ({ ...port, stateId: port.stateId }))];
    const levelPortByState = new Map(levelPorts.map((port) => [Number(port.stateId), port]));
    const instancePortsById = new Map(structuralInstances.map((instance) => [instance.id, instanceKind.get(instance.id) === 'component'
        ? componentInstancePorts(work, instance, { fmuNodes, levelPorts, ownerOf })
        : instancePorts(work, instance.id)]));
    // A port node is a node holding only its port (as import and the canvas's port parts make one): it is a system connector, not part of
    // the Konjugate FMU. A state of a fuller node declared a port stays in the Konjugate FMU, which offers it.
    const purePortNode = (node) => node && !ownerOf(node) && !fmuNodeIds.has(node.id) && (node.states ?? []).length === 1 && !(node.sourceTerms ?? []).length
        && !node.implementation && levelPortByState.has(Number(node.states[0].id));
    // Signal dictionary nodes: every state an entry (src/sspImport.mjs), owned by this system.
    const dictionaryNode = (node) => node && !ownerOf(node) && !fmuNodeIds.has(node.id) && (node.states ?? []).length > 0 && !(node.sourceTerms ?? []).length && !node.implementation
        && node.states.every((state) => state.sspSignalDictionary && state.sspSignalDictionaryEntry) && !levelPortByState.has(Number(node.states[0].id));

    // A port's name as the file had it: the port's own when it was shortened, its node's when that was renamed to be unique.
    const portNameOf = (port) => renamedPort.get(port.nodeId) ?? (purePortNode(nodesById.get(Number(port.nodeId))) ? renamedNode.get(port.nodeId) : undefined) ?? port.name;
    const elementNameOfNode = (node) => renamedNode.get(node.id) ?? node.name;
    const elementNameOfInstance = (instance) => renamedSubsystem.get(instance.id) ?? instance.name;

    // ---- Endpoints: what a state is in the SSP ------------------------------------------------------------------------------
    // { kind: 'fmuOut', element, connector, node } | { kind: 'childPort', element, connector, instance, port, direction }
    // | { kind: 'levelPort', connector, port, direction } | { kind: 'dictEntry', dictionary, entry, node } | { kind: 'inner' } | { kind: 'K', node, state }
    const fmuOutputName = new Map();
    const fmuPortsByNode = new Map();
    for (const node of fmuNodes) {
        const ports = ctx.fmuPorts(node.implementation);
        if (!ports) { ctx.problems.push({ key: 'sspExport.problem.fmuMissing', values: { name: where(node.name) } }); continue; }
        fmuPortsByNode.set(node.id, ports);
        for (const output of node.implementation.outputs ?? []) {
            const port = (ports.outputs ?? []).find((item) => item.key === output.key);
            if (port) fmuOutputName.set(Number(output.stateId), { node, name: port.name, port });
        }
    }
    const lostFmuState = (end, reader) => {
        if (end.fmuState) ctx.losses.push({ key: 'sspExport.loss.fmuState', values: { name: where(`${end.fmuState.node.name}.${end.fmuState.state.name}`), reader } });
    };
    const endpointOf = (nodeId, stateId) => {
        const node = nodesById.get(Number(nodeId));
        if (!node) return { kind: 'missing' };
        const state = (node.states ?? []).find((item) => Number(item.id) === Number(stateId));
        if (fmuNodeIds.has(node.id)) {
            const output = fmuOutputName.get(Number(stateId));
            // A state of the node no output of its FMU sets (a Model Exchange node's continuous state that is not an output): the FMU offers
            // no connector for it, so what reads it is said among the losses (lostFmuState), not written.
            return output ? { kind: 'fmuOut', element: elementNameOfNode(node), connector: output.name, node, state, unit: output.port.unit ?? state?.unit ?? '', type: output.port.type } : { kind: 'missing', fmuState: state ? { node, state } : null };
        }
        const owner = ownerOf(node);
        if (owner && instanceKind.get(owner.id) !== 'konjugate') {
            const port = (instancePortsById.get(owner.id) ?? []).find((item) => Number(item.stateId) === Number(stateId));
            if (!port) return { kind: 'inner', instance: owner };
            // A nested system's bridge to a dictionary here is its own reference element there: no connector between them.
            if (state?.sspSignalDictionary && instanceKind.get(owner.id) === 'system') return { kind: 'bridge', instance: owner };
            return { kind: 'childPort', element: elementNameOfInstance(owner), connector: port.name, instance: owner, port, direction: port.direction, node, state, unit: port.unit ?? '' };
        }
        // A bridge to a signal dictionary of an outer system (src/sspImport.mjs): its entry, read or written through a reference element.
        if (purePortNode(node) && !isTop && state?.sspSignalDictionary && state.sspSignalDictionaryEntry) {
            return { kind: 'dictEntry', dictionary: state.sspSignalDictionary, entry: state.sspSignalDictionaryEntry, node, state, unit: state.unit ?? '', bridge: true };
        }
        if (purePortNode(node)) {
            const port = levelPortByState.get(Number(stateId));
            return { kind: 'levelPort', connector: portNameOf(port), port, direction: port.direction, node, state, unit: state?.unit ?? '' };
        }
        if (dictionaryNode(node) && state) return { kind: 'dictEntry', dictionary: state.sspSignalDictionary, entry: state.sspSignalDictionaryEntry, node, state, unit: state.unit ?? '' };
        return { kind: 'K', node, state, unit: state?.unit ?? '' };
    };
    // Whether an endpoint gives a value on its own side of the SSP (a source) or takes one (a sink).
    const isSourceEnd = (end) => end.kind === 'fmuOut' || (end.kind === 'childPort' && end.direction !== 'in') || (end.kind === 'levelPort' && end.direction === 'in') || end.kind === 'dictEntry';
    const isSinkEnd = (end) => (end.kind === 'childPort' && end.direction === 'in') || (end.kind === 'levelPort' && end.direction !== 'in') || end.kind === 'dictEntry';

    // ---- Connections, the Konjugate part's cuts and values ------------------------------------------------------------------
    const connections = []; // { start: { element, connector }, end: { element, connector }, transform, fromEnd, toEnd }
    const values = []; // { name, value, unit?, type?, enumeration? }
    const kEdgeIds = new Set();
    const kInputs = new Map(); // `${nodeId}:${stateId}` → { end, name }
    const kOutputs = new Map(); // stateId → { name, sinks: [] }
    const kWrittenPorts = new Map(); // stateId of a child in port / level out port / dictionary entry the Konjugate part sets → end
    const portEdge = new Map(); // stateId of a sink → the edge setting it
    for (const edge of work.edges ?? []) {
        if (edge.deleted) continue;
        portEdge.set(Number(endpointStateId(edge.target)), edge);
    }
    const kName = { inputs: new Set(), outputs: new Set() };
    // Rates and Updates as the engine has them: a plain copy onto a rate state is that state's rate, not its value.
    const stateKindsHere = stateKinds(work.nodes ?? [], work.edges ?? []);
    const endKey = (end) => (end.kind === 'levelPort' ? { element: undefined, connector: end.connector } : end.kind === 'dictEntry' ? { dictionary: end.dictionary, connector: end.entry } : { element: end.element, connector: end.connector });
    const kComponent = { element: null, name: null };

    // The one relationship or source term setting a state of the Konjugate part, when a relationship is the only thing setting it.
    const kSetBy = (end) => {
        const setters = (work.edges ?? []).filter((edge) => !edge.deleted && Number(endpointStateId(edge.target)) === Number(end.state.id));
        const terms = (end.node.sourceTerms ?? []).some((term) => term.state === end.state.symbol || Number(term.expressionModel?.output?.stateId) === Number(end.state.id));
        return setters.length === 1 && !terms && !end.node.implementation ? setters[0] : null;
    };
    // A value read across the cut by the Konjugate part: its input, named after where it comes from (or, `own`, a state of the part an
    // outside value sets, named as the part's states are).
    const kInputFor = (end, { own = false } = {}) => {
        const key = `${end.node.id}:${end.state.id}`;
        if (!kInputs.has(key)) {
            const base = own ? `${end.node.name}.${end.state.name ?? end.state.symbol}` : end.kind === 'levelPort' ? end.connector : end.kind === 'dictEntry' ? `${end.dictionary}.${end.entry}` : `${end.element}.${end.connector}`;
            let name = base;
            for (let suffix = 2; kName.inputs.has(name) || kName.outputs.has(name); suffix += 1) name = `${base} ${suffix}`;
            kName.inputs.add(name);
            kInputs.set(key, { end, name });
        }
        return kInputs.get(key);
    };
    const kOutputFor = (node, state, preferred = null) => {
        const id = Number(state.id);
        if (!kOutputs.has(id)) {
            const base = preferred ?? `${node.name}.${state.name ?? state.symbol}`;
            let name = base;
            for (let suffix = 2; kName.inputs.has(name) || kName.outputs.has(name); suffix += 1) name = `${base} ${suffix}`;
            kName.outputs.add(name);
            kOutputs.set(id, { node, state, name });
        }
        return kOutputs.get(id);
    };

    // Where the value an end takes comes from, when it is set by a plain setting relationship from another source end (a child's in port
    // read from outside, say): { end, transform } or null.
    const drivenBy = (end, seen = new Set()) => {
        const edge = portEdge.get(Number(end.state?.id));
        if (!edge || seen.has(edge.id)) return null;
        const setting = settingTransformOf(edge);
        if (!setting) return null;
        const from = endpointOf(endpointNodeId(edge.source), endpointStateId(edge.source));
        if (isSourceEnd(from) && from.kind !== 'dictEntry') return { end: from, transform: setting.transform };
        return null;
    };

    // The source an FMU input or the Konjugate part reads, as an SSP connection's start: { start, transform? } with `start` an end, or
    // the Konjugate part's output.
    const sourceFor = (end, transform = null) => {
        if (end.kind === 'K') return { kOutput: kOutputFor(end.node, end.state, levelPortByState.has(Number(end.state.id)) && levelPortByState.get(Number(end.state.id)).direction !== 'in' ? portNameOf(levelPortByState.get(Number(end.state.id))) : null), transform };
        if (isSourceEnd(end)) return { end, transform };
        // A sink read: what sets it (a plain setting from a source end), or the Konjugate part when it sets it.
        const driver = drivenBy(end);
        if (driver) {
            if (driver.transform && transform) return { problem: true };
            return { end: driver.end, transform: driver.transform ?? transform };
        }
        return { written: end, transform };
    };

    // FMU nodes: their bindings.
    for (const node of fmuNodes) {
        const ports = fmuPortsByNode.get(node.id);
        if (!ports) continue;
        const element = elementNameOfNode(node);
        for (const binding of node.implementation.bindings ?? []) {
            const port = (ports.inputs ?? []).find((item) => item.key === binding.key);
            if (!port) continue;
            const sink = { element, connector: port.name, unit: port.unit ?? '', type: port.type, enumeration: port.enumeration, fmuPort: port };
            if (binding.kind === 'value') {
                values.push({ name: `${element}.${port.name}`, value: Number(binding.value), unit: port.unit, type: port.type, enumeration: port.enumeration, enumerations: ports.enumerations });
            } else if (binding.kind === 'parameter') {
                const shared = (work.sharedParameters ?? []).find((item) => item.id === binding.sharedParameterId);
                if (!shared) continue;
                if (shared.schedule) { ctx.problems.push({ key: 'sspExport.problem.scheduledBinding', values: { name: `${where(element)}.${port.name}`, parameter: shared.name ?? shared.symbol } }); continue; }
                if (shared.exposed && shared.subsystemId == null) {
                    connections.push({ start: { connector: sharedConnectorName(shared) }, end: sink, transform: binding.transform ?? null, fromUnit: shared.unit ?? '' });
                } else {
                    values.push({ name: `${element}.${port.name}`, value: Number(shared.value ?? 0), unit: port.unit, type: port.type, enumeration: port.enumeration, enumerations: ports.enumerations });
                }
            } else if (binding.kind === 'state') {
                const end = endpointOf(binding.nodeId ?? node.id, binding.stateId);
                if (end.kind === 'missing') lostFmuState(end, `${where(element)}.${port.name}`);
                if (end.kind === 'missing' || end.kind === 'inner') continue;
                const source = sourceFor(end, binding.transform ?? null);
                if (source.problem) { ctx.problems.push({ key: 'sspExport.problem.twoTransforms', values: { name: `${where(element)}.${port.name}` } }); continue; }
                if (source.kOutput) connections.push({ kOutput: source.kOutput, end: sink, transform: source.transform });
                else if (source.written) {
                    // A port the Konjugate part sets, read by this FMU: the Konjugate part offers it.
                    const written = writtenPort(source.written);
                    connections.push({ kOutput: written, end: sink, transform: source.transform });
                } else connections.push({ start: source.end, end: sink, transform: source.transform });
            }
        }
    }

    // A sink the Konjugate part sets: its node joins the part, its state an output named after the sink.
    function writtenPort(end) {
        const id = Number(end.state.id);
        if (!kWrittenPorts.has(id)) {
            const name = end.kind === 'levelPort' ? end.connector : end.kind === 'dictEntry' ? `${end.dictionary}.${end.entry}` : `${end.element}.${end.connector}`;
            kWrittenPorts.set(id, end);
            const output = kOutputFor(end.node, end.state, name);
            connections.push({ kOutput: output, end: end.kind === 'levelPort' ? { connector: end.connector, unit: end.unit } : end.kind === 'dictEntry' ? { dictionary: end.dictionary, connector: end.entry, unit: end.unit } : { element: end.element, connector: end.connector, unit: end.unit }, transform: null, written: true });
        }
        return kOutputs.get(id);
    }

    // Relationships: a plain setting between two ends of the SSP is a connection; any other one is the Konjugate part's, and each end of it
    // outside the part is a cut.
    for (const edge of work.edges ?? []) {
        if (edge.deleted) continue;
        const from = endpointOf(endpointNodeId(edge.source), endpointStateId(edge.source));
        const to = endpointOf(endpointNodeId(edge.target), endpointStateId(edge.target));
        if (from.kind === 'missing') lostFmuState(from, where(edge.name ?? ''));
        if (from.kind === 'missing' || to.kind === 'missing' || from.kind === 'bridge' || to.kind === 'bridge') continue;
        // Inside one nested system (or placeholder): its own.
        if (from.kind === 'inner' || to.kind === 'inner') {
            const a = from.instance ?? (from.kind === 'childPort' ? from.instance : null);
            const b = to.instance ?? (to.kind === 'childPort' ? to.instance : null);
            if (a && b && a.id === b.id) continue;
            if (from.kind === 'inner' && to.kind === 'inner') continue;
        }
        if ((from.kind === 'childPort' && to.kind === 'childPort' && from.instance.id === to.instance.id)) continue;
        if (to.kind === 'fmuOut') continue;
        const setting = settingTransformOf(edge);
        if (setting && isSinkEnd(to) && isSourceEnd(from)) {
            connections.push({ start: from, end: to, transform: setting.transform, edge });
            continue;
        }
        // A state of the Konjugate part an FMU output (or another source across the cut) sets: the state is the part's input, and the
        // relationship the connection. Konjugate works such an Update out after the FMU has stepped, in the same step; the part, as an
        // FMU, takes it as an input held over its step, which gives the same numbers.
        if (setting && isSourceEnd(from) && to.kind === 'K' && kSetBy(to) === edge && stateKindsHere.get(Number(to.state?.id))?.kind === 'update') {
            const input = kInputFor(to, { own: true });
            input.from = from;
            input.transform = setting.transform;
            continue;
        }
        // The Konjugate part's relationship.
        kEdgeIds.add(edge.id);
        for (const [end, side] of [[from, 'source'], [to, 'target']]) {
            if (end.kind === 'K') continue;
            if (side === 'target') {
                if (isSinkEnd(end)) writtenPort(end);
                continue;
            }
            const source = sourceFor(end);
            if (source.problem) { ctx.problems.push({ key: 'sspExport.problem.twoTransforms', values: { name: edge.name ?? String(edge.id) } }); continue; }
            if (source.written) continue; // the part sets it itself
            const input = kInputFor(end);
            if (source.end && source.end !== end) {
                // Reading a port set from elsewhere: the input comes from what sets it.
                input.from = source.end;
                input.transform = source.transform;
            }
        }
    }

    // The level's ports that are states of the Konjugate part (a fuller node's state declared a port).
    for (const port of levelPorts) {
        const node = stateOwner.get(Number(port.stateId));
        if (!node || purePortNode(node) || fmuNodeIds.has(node.id) || ownerOf(node)) continue;
        const state = node.states.find((item) => Number(item.id) === Number(port.stateId));
        if (port.direction === 'in') {
            const input = kInputFor({ kind: 'levelPort', connector: portNameOf(port), port, direction: 'in', node, state, unit: state.unit ?? '' });
            input.levelPortState = true;
        } else {
            const output = kOutputFor(node, state, portNameOf(port));
            connections.push({ kOutput: output, end: { connector: portNameOf(port), unit: state.unit ?? '' }, transform: null });
        }
    }

    // ---- Components as their own FMUs ----------------------------------------------------------------------------------------
    // One FMU per component definition, its interface every port any instance of this level has (an in port where any instance sets it
    // from outside), so instances sharing the file share its connectors; an instance leaves unconnected what it does not use.
    const componentInstances = structuralInstances.filter((instance) => instanceKind.get(instance.id) === 'component');
    const componentPartOf = new Map(); // instance id → part
    if (componentInstances.length) {
        const keyOfState = new Map();
        for (const node of work.nodes ?? []) for (const state of node.states ?? []) if (state.definitionKey != null) keyOfState.set(Number(state.id), state.definitionKey);
        const byDefinition = new Map();
        for (const instance of componentInstances) {
            const definition = definitionOf(instance);
            const entry = byDefinition.get(definition.id) ?? { definition, instances: [], ports: new Map() };
            entry.instances.push(instance);
            for (const port of instancePortsById.get(instance.id) ?? []) {
                const key = keyOfState.get(Number(port.stateId));
                if (key == null) continue;
                const spec = entry.ports.get(Number(key));
                if (!spec) entry.ports.set(Number(key), { name: port.name, direction: port.direction, unit: port.unit ?? '' });
                else if (port.direction === 'in') spec.direction = 'in';
            }
            byDefinition.set(definition.id, entry);
        }
        for (const entry of byDefinition.values()) {
            const part = componentFmuPart(entry, ctx, { path });
            for (const instance of entry.instances) componentPartOf.set(instance.id, part);
        }
        // Root ports on states inside a component: the system's connector and the component's, connected.
        for (const instance of componentInstances) {
            for (const port of instancePortsById.get(instance.id) ?? []) {
                if (!port.rootPort) continue;
                const connector = portNameOf(port.rootPort);
                const element = elementNameOfInstance(instance);
                if (port.rootPort.direction === 'in' && port.direction === 'in') connections.push({ start: { connector, unit: port.unit ?? '' }, end: { element, connector: port.name, unit: port.unit ?? '' }, transform: null });
                else if (port.rootPort.direction !== 'in' && port.direction !== 'in') connections.push({ start: { element, connector: port.name, unit: port.unit ?? '' }, end: { connector, unit: port.unit ?? '' }, transform: null });
            }
        }
    }

    // ---- The Konjugate part ----------------------------------------------------------------------------------------------------
    const kNodeIds = new Set();
    for (const node of work.nodes ?? []) {
        if (node.deleted) continue;
        if (fmuNodeIds.has(node.id)) continue;
        const ownerKind = nodeOwnerKind(node);
        if (ownerKind && ownerKind !== 'konjugate') continue;
        if (purePortNode(node) || dictionaryNode(node)) continue;
        kNodeIds.add(node.id);
    }
    for (const edge of work.edges ?? []) {
        if (edge.deleted) continue;
        const a = endpointNodeId(edge.source);
        const b = endpointNodeId(edge.target);
        if (kNodeIds.has(a) && kNodeIds.has(b)) kEdgeIds.add(edge.id);
    }
    const hasK = kNodeIds.size > 0 || kWrittenPorts.size > 0;
    let kElementName = null;
    if (hasK) {
        const holderNodes = new Map(); // node id → clone holding read values
        const kNodes = [];
        for (const node of work.nodes ?? []) if (kNodeIds.has(node.id)) kNodes.push(clone(node));
        for (const { end } of kInputs.values()) {
            if (kNodeIds.has(end.node.id)) continue;
            if (!holderNodes.has(end.node.id)) {
                const holder = clone(end.node);
                delete holder.implementation;
                holder.sourceTerms = [];
                delete holder.subsystemId;
                delete holder.definitionKey;
                holder.enabled = true;
                holder.states = holder.states.map((state) => ({ ...state, kind: 'update' }));
                // Every state set from outside, none found: a condition of its own would move nothing here (conditionMovesNothing), and is
                // kept where the node is, in its own part.
                delete holder.conditions;
                holderNodes.set(end.node.id, holder);
                kNodes.push(holder);
            }
        }
        for (const end of kWrittenPorts.values()) {
            if (kNodeIds.has(end.node.id) || holderNodes.has(end.node.id)) continue;
            const holder = clone(end.node);
            delete holder.subsystemId;
            delete holder.definitionKey;
            holderNodes.set(end.node.id, holder);
            kNodes.push(holder);
        }
        // A state of the part set from outside is an Update nothing inside sets: the input holds it (src/fmuInterface.mjs).
        for (const { end } of kInputs.values()) {
            if (!kNodeIds.has(end.node.id)) continue;
            const state = kNodes.find((node) => node.id === end.node.id)?.states?.find((item) => Number(item.id) === Number(end.state.id));
            if (state) state.kind = 'update';
        }
        const kNodeIdSet = new Set(kNodes.map((node) => node.id));
        const kEdges = (work.edges ?? []).filter((edge) => kEdgeIds.has(edge.id) && kNodeIdSet.has(endpointNodeId(edge.source)) && kNodeIdSet.has(endpointNodeId(edge.target))).map(clone);
        // Its subsystems: the plain groups at this level and the Konjugate instances, so settling Updates stays as it was.
        const keepSubsystem = (subsystem) => {
            const owner = ownerInstance(subsystemsById, subsystem.id);
            return !owner || instanceKind.get(owner.id) === 'konjugate';
        };
        const kSubsystems = (work.subsystems ?? []).filter(keepSubsystem).map(clone);
        const kSubsystemIds = new Set(kSubsystems.map((subsystem) => subsystem.id));
        for (const node of kNodes) if (node.subsystemId != null && !kSubsystemIds.has(node.subsystemId)) delete node.subsystemId;
        // A project without root ports shows every state of the part, as FMU export does for a project without ports, so the
        // exported system can be run and compared state by state; with root ports the part shows only what crosses the cut.
        if (isTop && !levelPorts.length) {
            for (const node of kNodes) {
                if (!kNodeIds.has(node.id) || node.enabled === false) continue;
                for (const state of node.states ?? []) {
                    if (kInputs.has(`${node.id}:${state.id}`) || kOutputs.has(Number(state.id))) continue;
                    kOutputFor(node, state);
                }
            }
        }
        const ports = [];
        let key = 0;
        const declare = (stateId, name, direction) => { key += 1; ports.push({ key, stateId, name: name.slice(0, 80), direction }); };
        for (const input of kInputs.values()) declare(input.end.state.id, input.name, 'in');
        for (const output of kOutputs.values()) declare(output.state.id, output.name, 'out');
        // Unique among the components beside it, and (with Components as their own FMUs) among the components' FMUs, whose
        // modelIdentifiers a tool loads side by side.
        kElementName = partNameOf(isTop ? ctx.projectName : systemName, new Set([...fmuNodes.map(elementNameOfNode), ...structuralInstances.map(elementNameOfInstance), ...ctx.componentModelNames]));
        if (ctx.componentFmus) ctx.componentModelNames.add(kElementName);
        // The exposed parameters the part uses: its FMU offers them, and the system's parameter connectors feed them. One only FMU nodes
        // use is theirs, not the part's.
        const kUses = new Set([...JSON.stringify({ kNodes, kEdges, kSubsystems }).matchAll(/"sharedParameterId":(\d+)/g)].map((match) => Number(match[1])));
        const kDocument = {
            format: 'konjugate', version: 1, metadata: { ...(work.metadata ?? {}) },
            ...(work.requires ? { requires: work.requires.filter((entry) => !['fmuAttachments', 'fmuStartValues', 'bindingTransforms'].includes(entry)) } : {}),
            runConfigurations: clone(work.runConfigurations ?? []), activeRunConfigurationId: work.activeRunConfigurationId,
            ...(work.sharedParameters?.length ? { sharedParameters: clone(work.sharedParameters.filter((shared) => (shared.subsystemId == null || kSubsystemIds.has(shared.subsystemId)) && (!shared.exposed || kUses.has(Number(shared.id))))) } : {}),
            nodes: kNodes, edges: kEdges,
            ...(kSubsystems.length ? { subsystems: kSubsystems } : {}),
            ...(work.subsystemDefinitions?.length ? { subsystemDefinitions: clone(work.subsystemDefinitions.filter((definition) => kSubsystems.some((subsystem) => subsystem.definitionId === definition.id))) } : {}),
            ...(ports.length ? { component: { name: kElementName, ports } } : {}),
            ...(work.ownership ? { ownership: clone(work.ownership) } : {})
        };
        if (!kDocument.requires?.length) delete kDocument.requires;
        const fmuInterface = ports.length ? fmuExportInterface(kDocument) : null;
        for (const problem of fmuInterface?.problems ?? []) ctx.problems.push({ key: 'sspExport.problem.konjugatePart', values: { problem } });
        const flat = stripEdgeGroups(executionProjectDocument(kDocument), { keepArrayIds: true });
        if (ctx.ownership) flat.ownership = ctx.ownership;
        let pathName = `resources/${kElementName}.fmu`;
        for (let suffix = 2; ctx.usedPaths.has(pathName); suffix += 1) pathName = `resources/${kElementName}${suffix}.fmu`;
        ctx.usedPaths.add(pathName);
        ctx.konjugateParts.push({ path: pathName, modelName: kElementName, document: flat, fmuInterface, systemPath: [...path] });
        kComponent.element = kElementName;
        kComponent.path = pathName;
        kComponent.inputs = [...kInputs.values()];
        kComponent.outputs = [...kOutputs.values()];
        kComponent.parameters = fmuInterface?.parameters ?? [];
        kComponent.document = kDocument;
        kComponent.noInterface = !fmuInterface;
        // The Konjugate part's own inputs, read from across the cut.
        for (const input of kInputs.values()) {
            const from = input.from ?? input.end;
            const start = from.kind === 'levelPort' ? { connector: from.connector, unit: from.unit } : from.kind === 'dictEntry' ? { dictionary: from.dictionary, connector: from.entry, unit: from.unit } : { element: from.element, connector: from.connector, unit: from.unit, type: from.type };
            connections.push({ start, kInput: input, transform: input.transform ?? null });
        }
        // Its exposed parameters, fed by the system's parameter connectors.
        for (const parameter of kComponent.parameters) {
            const shared = (work.sharedParameters ?? []).find((item) => item.id === parameter.sharedParameterId);
            if (shared) connections.push({ start: { connector: sharedConnectorName(shared) }, kParameter: parameter, transform: null, fromUnit: shared.unit ?? '' });
        }
    }

    // ---- Elements -------------------------------------------------------------------------------------------------------------
    const elements = [];
    if (hasK) {
        const kConnectors = kComponent.noInterface
            ? konjugateOutputsWithoutInterface(kComponent.document, ctx)
            : [
                ...kComponent.inputs.map((input) => ({ name: input.name, kind: 'input', type: connectorType(input.end.state.unit ?? '', ctx), dimensions: [], clocks: [], geometry: null, annotations: [] })),
                ...kComponent.outputs.map((output) => ({ name: output.name, kind: 'output', type: connectorType(output.state.unit ?? '', ctx), dimensions: [], clocks: [], geometry: null, annotations: [] })),
                ...kComponent.parameters.map((parameter) => ({ name: parameter.symbol, kind: 'parameter', type: connectorType(parameter.unit ?? '', ctx), dimensions: [], clocks: [], geometry: null, annotations: [] }))
            ];
        const keptK = (kept?.elements ?? []).find((element) => element.konjugate);
        elements.push({
            kind: 'component', name: kComponent.element, type: 'application/x-fmu-sharedlibrary', source: kComponent.path, implementation: 'CoSimulation',
            connectors: kConnectors, geometry: keptK?.geometry ?? null, parameterBindings: [], metaData: [], signatures: [],
            annotations: [konjugateAnnotation('KonjugatePart', { description: 'The part of the model Konjugate runs itself' })] // i18n-ignore: names and a description written into the SSP file, not shown on screen
        });
    }
    for (const node of fmuNodes) {
        const ports = fmuPortsByNode.get(node.id);
        if (!ports) continue;
        const keptElement = keptData.elements.get(node.id);
        const name = elementNameOfNode(node);
        const sha256 = node.implementation.fmuSha256 ?? null;
        const fileKey = sha256 ?? `${node.implementation.fmuId}\u0000${node.implementation.fmuVersion}`;
        let file = ctx.fmuFiles.get(fileKey);
        if (!file) {
            const keptSource = keptElement?.sha256 === sha256 ? safeKeptPath(keptElement.source) : null;
            let target = keptSource && !ctx.usedPaths.has(keptSource) ? keptSource : `resources/${fileSafe(ports.name || name)}.fmu`;
            for (let suffix = 2; ctx.usedPaths.has(target); suffix += 1) target = `resources/${fileSafe(ports.name || name)} ${suffix}.fmu`;
            ctx.usedPaths.add(target);
            file = { path: target, fmuId: node.implementation.fmuId, fmuVersion: node.implementation.fmuVersion, sha256, name: ports.name || name };
            ctx.fmuFiles.set(fileKey, file);
        }
        if (ports.fmiVersion === '3.0') ctx.needs2.push({ key: 'sspExport.needs2.fmi3', values: { name: file.path.replace(/^resources\//, '') } });
        if (ports.enumerations?.length) for (const enumeration of ports.enumerations) if (!ctx.enumerations.some((item) => item.name === enumeration.name)) ctx.enumerations.push({ name: enumeration.name, items: enumeration.items.map((item) => ({ name: item.name, value: String(item.value) })), annotations: [] });
        const connectors = keptElement?.connectors?.length ? clone(keptElement.connectors) : fmuConnectors(ports, ctx);
        for (const connector of connectors) if (connector.type?.unit) ctx.unitsUsed.set(connector.type.unit, true);
        const substeps = Number(node.numerics?.substepsPerGlobalStep ?? 1);
        // A node integrated by Konjugate is a Model Exchange component (docs/proposals/modelExchange.md, open question 3): the system says
        // what the model does, and the export says its "same numbers" do not cover it. Otherwise as the import kept it, or Co-Simulation;
        // one the import brought in as Model Exchange and taken back to Co-Simulation on its card is Co-Simulation.
        const exchange = fmuRunsModelExchange(node.implementation);
        if (exchange) ctx.modelExchange.push(where(name));
        const implementation = exchange ? 'ModelExchange' : keptElement ? (keptElement.implementation === 'ModelExchange' ? 'CoSimulation' : keptElement.implementation) : 'CoSimulation';
        elements.push({
            kind: 'component', name, type: keptElement?.type ?? 'application/x-fmu-sharedlibrary', source: file.path, implementation,
            ...(keptElement?.description ? { description: keptElement.description } : {}),
            connectors, geometry: geometryFor(local(node.position), keptElement, middle, scale), parameterBindings: [], metaData: [], signatures: [],
            annotations: substeps !== 1 ? [konjugateAnnotation('Node', { substepsPerGlobalStep: substeps })] : []
        });
    }
    for (const ring of modelExchangeRings(fmuNodes.filter((node) => fmuPortsByNode.has(node.id) && fmuRunsModelExchange(node.implementation)), (node) => fmuPortsByNode.get(node.id))) {
        ctx.modelExchangeLoops.push(ring.map((node) => where(elementNameOfNode(node))));
    }
    // Algebraic and found states (docs/proposals/algebraicConstraints.md, Code export, FMU export and SSP export): a block lying within one
    // component of this system is solved inside that component's FMU; one spanning components (the Konjugate part, a component written as
    // its own FMU, a nested system, an FMU node) would leave a loop between FMUs for the tool running the system: refused by name, the block
    // by its first states and the components by their names. A ring of Model Exchange FMU outputs alone is no such block (above).
    const pieceOf = (node) => {
        if (fmuNodeIds.has(node.id)) return where(elementNameOfNode(node));
        const owner = ownerOf(node);
        if (owner && instanceKind.get(owner.id) !== 'konjugate') return where(elementNameOfInstance(owner));
        return where(kElementName ?? (isTop ? ctx.projectName : systemName));
    };
    for (const block of algebraicBlocks(work.nodes ?? [], work.edges ?? [], { relationshipArrays: work.relationshipArrays ?? null })) {
        const pieces = [...new Set(block.nodeIds.map((nodeId) => nodesById.get(nodeId)).filter(Boolean).map(pieceOf))];
        if (pieces.length < 2) continue;
        const names = block.states.map((stateId) => {
            const node = stateOwner.get(stateId);
            const state = (node?.states ?? []).find((item) => Number(item.id) === stateId);
            return node && state ? `${node.name}.${state.name ?? state.symbol}` : String(stateId);
        });
        ctx.problems.push({ key: 'sspExport.constraintAcrossComponents', values: { block: names.length <= 3 ? names.join(', ') : `${names.slice(0, 3).join(', ')} …`, components: pieces.join(', ') } });
    }
    // Index reduction (stage 7): an equation on Rate states alone, differentiated until it reaches a found state, keeps every state it and its
    // derivatives read on its derived conditions, which the run projects them onto together; across components that would be a projection
    // between FMUs, which no FMU can make: refused by name, the equation and the components.
    for (const reduced of reducedEquations(work.nodes ?? [], work.edges ?? [])) {
        const pieces = [...new Set(reduced.nodeIds.map((nodeId) => nodesById.get(nodeId)).filter(Boolean).map(pieceOf))];
        if (pieces.length < 2) continue;
        ctx.problems.push({ key: 'sspExport.reducedAcrossComponents', values: { equation: reduced.label, components: pieces.join(', ') } });
    }
    for (const instance of structuralInstances) {
        const definition = definitionOf(instance);
        const keptElement = keptData.elements.get(instance.id);
        const name = elementNameOfInstance(instance);
        const ports = instancePortsById.get(instance.id) ?? [];
        const parameters = instanceParameters(work, instance.id);
        if (instanceKind.get(instance.id) === 'component') {
            const part = componentPartOf.get(instance.id);
            const offered = new Set(part.connectors.filter((connector) => connector.kind === 'parameter').map((connector) => connector.name));
            // Each of its parameters' values in the parameter set, by the FMU's name for it (the parameter's symbol): the instance's
            // own, or the value of the parameter of this level it is bound to, or that parameter's connector when it is the system's.
            for (const parameter of parameters) {
                if (!offered.has(parameter.symbol)) continue;
                const element = { element: name, connector: parameter.symbol, unit: parameter.unit };
                if (parameter.boundTo != null) {
                    const shared = (work.sharedParameters ?? []).find((item) => item.id === parameter.boundTo);
                    if (shared?.schedule) ctx.problems.push({ key: 'sspExport.problem.scheduledBinding', values: { name: `${where(name)}.${parameter.symbol}`, parameter: shared.name ?? shared.symbol } });
                    else if (shared?.exposed && shared.subsystemId == null) connections.push({ start: { connector: sharedConnectorName(shared) }, end: element, transform: null, parameterLink: true });
                    else if (shared) values.push({ name: `${name}.${parameter.symbol}`, value: Number(shared.value ?? 0), unit: parameter.unit });
                } else values.push({ name: `${name}.${parameter.symbol}`, value: Number(parameter.value), unit: parameter.unit });
            }
            elements.push({
                kind: 'component', name, type: 'application/x-fmu-sharedlibrary', source: part.path, implementation: 'CoSimulation',
                connectors: part.connectors.map((connector) => ({ ...clone(connector), type: connectorType(connector.unit, ctx) })).map(({ unit: _unit, ...connector }) => connector),
                geometry: geometryFor(local(instance.position), keptElement, middle, scale), parameterBindings: [], metaData: [], signatures: [], annotations: []
            });
            continue;
        }
        // Its parameters' values here: the instance's own (an import's outer values), or a parameter of this level it is bound to.
        for (const parameter of parameters) {
            const own = (instance.parameterValues ?? []).find((item) => item.parameterKey === parameter.key);
            if (!own) continue;
            const connectorName = parameter.name ?? parameter.symbol;
            if (own.sharedParameterId != null) {
                const shared = (work.sharedParameters ?? []).find((item) => item.id === own.sharedParameterId);
                if (shared?.exposed && shared.subsystemId == null) connections.push({ start: { connector: sharedConnectorName(shared) }, end: { element: name, connector: connectorName, unit: parameter.unit }, transform: null });
                else if (shared) values.push({ name: `${name}.${connectorName}`, value: Number(shared.value ?? 0), unit: parameter.unit });
            } else values.push({ name: `${name}.${connectorName}`, value: Number(own.value), unit: parameter.unit });
        }
        if (instanceKind.get(instance.id) === 'placeholder') {
            const origin = definition.sspOrigin;
            const connectors = origin.connectors?.length ? origin.connectors.map((connector) => placeholderConnector(connector, ctx)) : interfaceConnectors(ports, parameters, ctx);
            // Its ports' start values: an in port's from the file's values, an out port's the value it holds (a Model Exchange FMU's
            // start value), both in the parameter set, where an import of the abstract component takes them from.
            for (const port of ports) {
                const state = stateOwner.get(Number(port.stateId))?.states?.find((item) => Number(item.id) === Number(port.stateId));
                if (state && Number(state.initialValue ?? 0) !== 0 && !connections.some((item) => item.end?.element === name && item.end.connector === port.name)) values.push({ name: `${name}.${port.name}`, value: Number(state.initialValue), unit: state.unit });
            }
            if (origin.source !== undefined) ctx.losses.push({ key: 'sspExport.loss.placeholderSource', values: { name: where(name), source: origin.source } });
            elements.push({
                kind: 'component', name, connectors, geometry: geometryFor(local(instance.position), keptElement, middle, scale), parameterBindings: [], metaData: [], signatures: [], annotations: []
            });
            continue;
        }
        // A nested system, written from its definition's document.
        const definitionDocument = clone(definition.document);
        syncDefinitions(definitionDocument);
        const keyOfState = new Map();
        for (const node of work.nodes ?? []) for (const state of node.states ?? []) if (state.definitionKey != null) keyOfState.set(Number(state.id), state.definitionKey);
        const declaredStates = new Set((definitionDocument.component?.ports ?? []).map((port) => Number(port.stateId)));
        const derived = ports.filter((port) => !port.declared).map((port) => {
            const stateKey = keyOfState.get(Number(port.stateId));
            const node = (definitionDocument.nodes ?? []).find((item) => (item.states ?? []).some((state) => Number(state.id) === Number(stateKey)));
            return stateKey == null || declaredStates.has(Number(stateKey)) ? null : { stateId: stateKey, nodeId: node?.id, name: port.name, direction: outsideDirection(port, work, instance), unit: port.unit ?? '' };
        }).filter(Boolean);
        // A both-ways port written from outside is an input of the nested system; otherwise an output.
        for (const port of definitionDocument.component?.ports ?? []) {
            if (port.direction) continue;
            const outer = ports.find((item) => item.declared && item.key === port.key);
            if (outer && outsideDirection(outer, work, instance) === 'in') port.direction = 'in';
        }
        const nested = exportSystem(definitionDocument, ctx, {
            path: [...path, name], systemName: name, kept: definition.sspOrigin?.kept ?? null, renamed: definition.sspOrigin?.kept?.renamed ?? [], extraPorts: derived,
            origin: [Number(instance.position?.[0] ?? 0), Number(instance.position?.[1] ?? 0)]
        });
        elements.push({ kind: 'system', ...nested, name, geometry: geometryFor(local(instance.position), keptElement, middle, scale) });
        if (definition.sspOrigin && ['ssd', 'ssp'].includes(definition.sspOrigin.kind)) ctx.losses.push({ key: 'sspExport.loss.inlined', values: { name: where(name), source: definition.sspOrigin.source ?? definition.sspOrigin.fileName ?? '' } });
    }

    // Signal dictionaries owned here, and their references.
    const dictionaries = new Map();
    for (const node of work.nodes ?? []) {
        if (!dictionaryNode(node)) continue;
        for (const state of node.states) {
            const entry = dictionaries.get(state.sspSignalDictionary) ?? { name: state.sspSignalDictionary, node, entries: [] };
            entry.entries.push(state);
            dictionaries.set(state.sspSignalDictionary, entry);
        }
    }
    const keptDictionaries = kept?.signalDictionaries ?? [];
    const signalDictionaries = [];
    for (const dictionary of dictionaries.values()) {
        const keptDictionary = keptDictionaries.find((item) => item.name === dictionary.name);
        const dictionaryFile = keptDictionary?.ssb ? safeKeptPath(keptDictionary.source) : null;
        if (dictionaryFile && !ctx.usedPaths.has(dictionaryFile)) {
            ctx.usedPaths.add(dictionaryFile);
            signalDictionaries.push({ name: dictionary.name, type: 'application/x-ssp-signal-dictionary', source: dictionaryFile, inline: null });
            ctx.files[dictionaryFile] = writeSsb({ ...keptDictionary.ssb, version: ctx.sspVersion }, { version: ctx.sspVersion });
        } else if (keptDictionary?.ssb) {
            signalDictionaries.push({ name: dictionary.name, inline: { ...keptDictionary.ssb, version: ctx.sspVersion } });
        } else {
            signalDictionaries.push({
                name: dictionary.name, inline: {
                    version: ctx.sspVersion, entries: dictionary.entries.map((state) => ({ name: state.sspSignalDictionaryEntry, type: state.sspEnumeration ? { name: 'Enumeration', enumeration: state.sspEnumeration } : connectorType(state.unit ?? '', ctx), dimensions: [], annotations: [] })),
                    enumerations: [], units: [], metaData: [], signatures: [], annotations: []
                }
            });
        }
    }
    // The reference elements: as an import kept them, else one per dictionary.
    const referenceElements = new Map(); // dictionary → [{ name, connectors: Set }]
    const referenceFor = (dictionary, entry, otherEnd) => {
        const keptConnection = (kept?.connections ?? []).find((item) => item.dictionaryReference && item.dictionary === dictionary && item.entry === entry
            && ((otherEnd.element ?? '') === (item.otherElement ?? '')) && otherEnd.connector === item.otherConnector);
        const name = keptConnection?.dictionaryReference ?? (kept?.dictionaryReferences ?? []).find((item) => item.dictionary === dictionary)?.name ?? `${dictionary} reference`;
        const list = referenceElements.get(dictionary) ?? [];
        let element = list.find((item) => item.name === name);
        if (!element) { element = { name, connectors: new Map() }; list.push(element); referenceElements.set(dictionary, list); }
        return element;
    };

    // ---- Connections as SSP --------------------------------------------------------------------------------------------------
    const sspConnections = [];
    const componentElementNames = new Set(componentInstances.map(elementNameOfInstance));
    const fmuElementNames = new Set(fmuNodes.map(elementNameOfNode));
    const keptConnections = kept?.connections ?? [];
    const connectorUnitOf = (end) => end?.unit || undefined;
    // The unit each connector is written with (an import's kept connector says the file's, which can differ from what Konjugate has:
    // an FMU without units read through connectors that declare them), so a connection's conversion is worked out as SSP will.
    const writtenUnits = new Map();
    for (const element of elements) for (const connector of element.connectors ?? []) writtenUnits.set(`${element.name}\u0000${connector.name}`, connector.type ? connector.type.unit ?? '' : undefined);
    for (const connector of kept?.connectors ?? []) writtenUnits.set(`\u0000${connector.name}`, connector.type ? connector.type.unit ?? '' : undefined);
    const writtenUnit = (item, fallback) => {
        const unit = writtenUnits.get(`${item.element ?? ''}\u0000${item.connector}`);
        return unit === undefined ? fallback : unit;
    };
    for (const connection of connections) {
        let start;
        let end;
        let fromUnit;
        let toUnit;
        let fromType = null;
        let toType = null;
        let fromEnumeration = null;
        let toEnumeration = null;
        if (connection.kOutput) { start = { element: kElementName, connector: connection.kOutput.name }; fromUnit = connection.kOutput.state.unit ?? ''; }
        else if (connection.start) {
            const s = connection.start.kind ? endKey(connection.start) : connection.start;
            start = s;
            fromUnit = connection.start.unit ?? connection.fromUnit ?? '';
            fromType = connection.start.type ?? null;
            fromEnumeration = connection.start.state?.sspEnumeration ?? null;
        }
        if (connection.kInput) { end = { element: kElementName, connector: connection.kInput.name }; toUnit = connection.kInput.end.state.unit ?? ''; }
        else if (connection.kParameter) { end = { element: kElementName, connector: connection.kParameter.symbol }; toUnit = connection.kParameter.unit ?? ''; }
        else {
            const e = connection.end.kind ? endKey(connection.end) : connection.end;
            end = e;
            toUnit = connection.end.unit ?? '';
            toType = connection.end.type ?? connection.end.fmuPort?.type ?? null;
            toEnumeration = connection.end.enumeration ?? connection.end.state?.sspEnumeration ?? null;
        }
        if (!start || !end) continue;
        // Dictionary ends go through a reference element.
        for (const side of ['start', 'end']) {
            const item = side === 'start' ? start : end;
            if (item.dictionary === undefined) continue;
            const other = side === 'start' ? end : start;
            const reference = referenceFor(item.dictionary, item.connector, other);
            const endpoint = side === 'start' ? connection.start : connection.end;
            const entryState = dictionaries.get(item.dictionary)?.entries.find((state) => state.sspSignalDictionaryEntry === item.connector) ?? endpoint?.state;
            reference.connectors.set(item.connector, entryState);
            const replaced = { element: reference.name, connector: item.connector };
            if (side === 'start') start = replaced; else end = replaced;
        }
        const keptConnection = keptConnections.find((item) => (item.startElement ?? '') === (start.element ?? '') && item.startConnector === start.connector
            && (item.endElement ?? '') === (end.element ?? '') && item.endConnector === end.connector);
        fromUnit = writtenUnit(start, fromUnit);
        toUnit = writtenUnit(end, toUnit);
        const { transformation, suppressUnitConversion } = transformationFor(connection.transform, {
            fromUnit: connectorUnitOf({ unit: fromUnit }), toUnit: connectorUnitOf({ unit: toUnit }), units: [...ctx.keptUnits],
            fromType, toType, enumerations: [...ctx.keptEnumerations, ...ctx.enumerations], fromEnumeration, toEnumeration,
            kept: keptConnection?.transformation ?? null, keptSuppress: Boolean(keptConnection?.suppressUnitConversion), explicitUnits: ctx.sspVersion === '1.0'
        });
        // A cut Konjugate's own run does not have: a connection at a component's port (Components as their own FMUs), unless its other
        // end is an FMU node, which Konjugate couples one step late already. A parameter's value is no cut.
        if (componentElementNames.size && !connection.parameterLink) {
            const atComponent = componentElementNames.has(start.element) || componentElementNames.has(end.element);
            const atFmuNode = fmuElementNames.has(start.element) || fmuElementNames.has(end.element);
            if (atComponent && !atFmuNode) ctx.componentCuts += 1;
        }
        sspConnections.push({
            ...(start.element !== undefined && start.element !== null ? { startElement: start.element } : { startElement: '' }), startConnector: start.connector,
            ...(end.element !== undefined && end.element !== null ? { endElement: end.element } : { endElement: '' }), endConnector: end.connector,
            ...(suppressUnitConversion ? { suppressUnitConversion: true } : keptConnection?.suppressUnitConversion && !connection.transform ? { suppressUnitConversion: true } : {}),
            transformation: transformation ?? null, geometry: null, annotations: []
        });
    }
    // OMSimulator and others write a system connector's connection with startElement=""; SSP allows leaving it out. Kept as an import found it.
    for (const connection of sspConnections) {
        const keptConnection = keptConnections.find((item) => (item.startElement ?? '') === (connection.startElement ?? '') && item.startConnector === connection.startConnector
            && (item.endElement ?? '') === (connection.endElement ?? '') && item.endConnector === connection.endConnector);
        if (keptConnection) {
            if (keptConnection.startElement === undefined && connection.startElement === '') delete connection.startElement;
            if (keptConnection.endElement === undefined && connection.endElement === '') delete connection.endElement;
            if (keptConnection.description) connection.description = keptConnection.description;
        } else {
            if (connection.startElement === '') delete connection.startElement;
            if (connection.endElement === '') delete connection.endElement;
        }
    }
    // Reference elements, after the others.
    for (const [dictionary, list] of referenceElements) {
        for (const reference of list) {
            const keptElement = (kept?.dictionaryReferences ?? []).find((item) => item.name === reference.name);
            const keptConnectors = keptElement?.connectors ?? [];
            const connectors = keptConnectors.length ? clone(keptConnectors) : [...reference.connectors.entries()].map(([entry, state]) => ({
                name: entry, kind: 'inout', type: state?.sspEnumeration ? { name: 'Enumeration', enumeration: state.sspEnumeration } : connectorType(state?.unit ?? '', ctx), dimensions: [], clocks: [], geometry: null, annotations: []
            }));
            elements.push({ kind: 'signalDictionaryReference', name: reference.name, dictionary, connectors, geometry: keptElement?.geometry ?? null, parameterBindings: [], metaData: [], signatures: [], annotations: [] });
        }
    }

    // ---- System connectors ---------------------------------------------------------------------------------------------------
    const systemConnectors = [];
    const keptConnectors = new Map((kept?.connectors ?? []).map((connector) => [connector.name, connector]));
    for (const port of levelPorts) {
        const node = stateOwner.get(Number(port.stateId));
        if (!node) continue;
        const state = node.states.find((item) => Number(item.id) === Number(port.stateId));
        if (state?.sspSignalDictionary && !isTop) {
            // A bridge to a dictionary of an outer system: a reference element inside, not a connector.
            continue;
        }
        const name = portNameOf(port);
        const keptConnector = keptConnectors.get(name);
        const kind = port.direction === 'in' ? 'input' : 'output';
        systemConnectors.push(keptConnector && keptConnector.kind === kind ? clone(keptConnector) : {
            name, kind, type: state?.sspEnumeration ? { name: 'Enumeration', enumeration: state.sspEnumeration } : connectorType(state?.unit ?? port.unit ?? '', ctx), dimensions: [], clocks: [], geometry: null, annotations: []
        });
        if (port.direction === 'in' && state && Number(state.initialValue ?? 0) !== 0) values.push({ name, value: Number(state.initialValue), unit: state.unit });
    }
    const exposed = (work.sharedParameters ?? []).filter((shared) => shared.exposed && shared.subsystemId == null && !shared.schedule);
    for (const shared of exposed) {
        const name = sharedConnectorName(shared);
        const keptConnector = keptConnectors.get(name);
        systemConnectors.push(keptConnector && ['parameter', 'calculatedParameter'].includes(keptConnector.kind) ? clone(keptConnector) : {
            name, kind: 'parameter', type: shared.sspEnumeration ? { name: 'Enumeration', enumeration: shared.sspEnumeration } : connectorType(shared.unit ?? '', ctx), dimensions: [], clocks: [], geometry: null, annotations: []
        });
        values.push({ name, value: Number(shared.value ?? 0), unit: shared.unit, ...(shared.sspEnumeration ? { enumeration: shared.sspEnumeration } : {}) });
    }
    // Kept system connectors no port stands for any longer are left out; their order kept where they are.
    const keptOrder = (kept?.connectors ?? []).map((connector) => connector.name);
    systemConnectors.sort((a, b) => {
        const ia = keptOrder.indexOf(a.name);
        const ib = keptOrder.indexOf(b.name);
        return (ia < 0 ? Infinity : ia) - (ib < 0 ? Infinity : ib);
    });
    for (const connector of systemConnectors) if (connector.type?.unit) ctx.unitsUsed.set(connector.type.unit, true);

    // Elements in the order an import kept, then the rest.
    const keptElementOrder = (kept?.elements ?? []).map((element) => element.name);
    const ordered = elements.map((element, index) => ({ element, index, at: keptElementOrder.indexOf(element.name) }));
    ordered.sort((a, b) => (a.at < 0 ? Infinity : a.at) - (b.at < 0 ? Infinity : b.at) || a.index - b.index);

    // ---- Values: one parameter set for this system ---------------------------------------------------------------------------
    const parameterBindings = [];
    if (values.length) {
        let ssvPath = `resources/${path.length ? `${ctx.name}.${path.map(fileSafe).join('.')}` : ctx.name}.ssv`;
        for (let suffix = 2; ctx.usedPaths.has(ssvPath); suffix += 1) ssvPath = ssvPath.replace(/( \d+)?\.ssv$/, ` ${suffix}.ssv`);
        ctx.usedPaths.add(ssvPath);
        const set = {
            version: ctx.sspVersion, name: path.length ? path.join('.') : systemName,
            parameters: values.map((value) => parameterEntry(value, ctx)),
            enumerations: [], units: [], metaData: [], signatures: [], annotations: []
        };
        ctx.files[ssvPath] = writeSsv(set, { version: ctx.sspVersion });
        parameterBindings.push({ type: 'application/x-ssp-parameter-set', source: ssvPath, values: null, mapping: null, metaData: [], signatures: [], annotations: [] });
    }
    return {
        name: systemName, connectors: systemConnectors, geometry: null, parameterBindings, metaData: [], signatures: [],
        elements: ordered.map((item) => item.element), connections: sspConnections, signalDictionaries,
        systemGeometry: kept?.systemGeometry ?? null, notes: [], annotations: []
    };
}

// The name of the system connector an exposed shared parameter is: its name, as import gave it (the connector's), else its symbol.
function sharedConnectorName(shared) {
    return shared.name ?? shared.symbol;
}

// A component definition built as its own FMU (Components as their own FMUs), from its own document: its ports `ports` (Map of the
// definition's state id → { name, direction, unit }, every port its instances of one level have) declared as that document's root ports,
// so FMU export (src/fmuInterface.mjs) makes them its inputs and outputs and its exposed parameters its parameters, stepping with the
// project's run settings. Named as the part Konjugate builds is (partNameOf), unique among the package's built FMUs. Added to
// `ctx.componentParts` and returned, with the connectors an instance of it has.
function componentFmuPart({ definition, instances, ports }, ctx, { path }) {
    const document = clone(definition.document);
    syncDefinitions(document);
    const definitionName = document.component?.name || instances[0].name;
    const declared = document.component?.ports ?? [];
    let key = declared.reduce((largest, port) => Math.max(largest, Number(port.key) || 0), 0);
    const written = [];
    for (const [stateId, spec] of ports) {
        const existing = declared.find((port) => Number(port.stateId) === stateId);
        const { signal: _signal, ...kept } = existing ? clone(existing) : { key: ++key };
        written.push({ ...kept, stateId, name: [...spec.name].slice(0, 80).join(''), direction: spec.direction === 'in' ? 'in' : 'out' });
    }
    document.component = { ...(document.component ?? {}), name: '', ports: written };
    document.runConfigurations = clone(ctx.runConfigurations);
    document.activeRunConfigurationId = ctx.activeRunConfigurationId;
    document.metadata = { ...ctx.metadata };
    if (document.requires) {
        document.requires = document.requires.filter((entry) => !['fmuAttachments', 'fmuStartValues', 'bindingTransforms', 'rootPortSignals'].includes(entry));
        if (!document.requires.length) delete document.requires;
    }
    delete document.ownership;
    // The same component placed twice from one file is two definitions with one document: one FMU, its instances sharing the file.
    const sameAs = JSON.stringify(document);
    const same = ctx.componentParts.find((part) => part.sameAs === sameAs && part.systemPath.join('\u0000') === path.join('\u0000'));
    if (same) {
        same.instances.push(...instances.map((instance) => instance.name));
        return same;
    }
    const base = partNameOf(definitionName);
    let modelName = base;
    for (let suffix = 2; ctx.componentModelNames.has(modelName) || ctx.usedPaths.has(`resources/${modelName}.fmu`); suffix += 1) modelName = `${base}${suffix}`;
    const fmuPath = `resources/${modelName}.fmu`;
    ctx.componentModelNames.add(modelName);
    ctx.usedPaths.add(fmuPath);
    document.component.name = modelName;
    const fmuInterface = fmuExportInterface(document);
    for (const problem of fmuInterface?.problems ?? []) ctx.problems.push({ key: 'sspExport.problem.componentPart', values: { name: [...path, definitionName].join('.'), problem } });
    const flat = stripEdgeGroups(executionProjectDocument(document), { keepArrayIds: true });
    if (ctx.ownership) flat.ownership = ctx.ownership;
    // Its connectors, as FMU export names its variables: inputs and outputs the ports' names, parameters their symbols; without any port,
    // every state an output named after its node and state.
    const connector = (name, kind, unit) => ({ name, kind, unit: unit ?? '', dimensions: [], clocks: [], geometry: null, annotations: [] });
    const connectors = fmuInterface ? [
        ...fmuInterface.inputs.map((port) => connector(port.name, 'input', port.unit)),
        ...fmuInterface.outputs.map((port) => connector(port.name, 'output', port.unit)),
        ...fmuInterface.parameters.map((parameter) => connector(parameter.symbol, 'parameter', parameter.unit))
    ] : executionProjectDocument(document).nodes.filter((node) => node.enabled !== false).flatMap((node) => (node.states ?? []).map((state) => connector(`${node.name}.${state.name}`, 'output', state.unit)));
    const part = { path: fmuPath, modelName, definitionName, document: flat, fmuInterface, instances: instances.map((instance) => instance.name), systemPath: [...path], connectors, sameAs };
    ctx.componentParts.push(part);
    return part;
}

// The ports of a component instance written as its own FMU (Components as their own FMUs), each with the way it goes seen from outside
// ('in' when something outside sets it, else 'out'): its declared and derived ports (src/components.mjs instancePorts), then the states
// inside it an FMU node of this level reads or a root port of this level names, which are its outputs (or, for an in root port, its
// inputs) too, so nothing that crossed into it is lost when it is cut out. `rootPort` marks the latter.
function componentInstancePorts(work, instance, { fmuNodes, levelPorts, ownerOf }) {
    const ports = instancePorts(work, instance.id).map((port) => ({ ...port, direction: outsideDirection(port, work, instance) }));
    const has = new Set(ports.map((port) => Number(port.stateId)));
    const nodes = new Map();
    for (const node of work.nodes ?? []) for (const state of node.states ?? []) nodes.set(Number(state.id), { node, state });
    const inside = (stateId) => {
        const owner = nodes.get(Number(stateId));
        return owner && ownerOf(owner.node)?.id === instance.id ? owner : null;
    };
    const add = (stateId, extra) => {
        const owner = inside(stateId);
        if (!owner || has.has(Number(stateId))) return null;
        has.add(Number(stateId));
        const port = {
            stateId: owner.state.id, nodeId: owner.node.id, symbol: owner.state.symbol, unit: owner.state.unit ?? '',
            name: `${owner.node.name} · ${owner.state.name ?? owner.state.symbol}`, named: false, declared: false, connected: true, ...extra
        };
        ports.push(port);
        return port;
    };
    for (const node of fmuNodes) for (const binding of node.implementation.bindings ?? []) if (binding.kind === 'state') add(binding.stateId, { direction: 'out' });
    for (const port of levelPorts) {
        const added = add(port.stateId, { direction: port.direction === 'in' ? 'in' : 'out', rootPort: port });
        if (!added) {
            const existing = ports.find((item) => Number(item.stateId) === Number(port.stateId));
            if (existing && inside(port.stateId)) existing.rootPort = port;
        }
    }
    return ports;
}

// Which way a nested system's port goes, seen from outside: in when something outside sets it.
function outsideDirection(port, work, instance) {
    if (port.direction === 'in' || port.direction === 'out') return port.direction;
    const insideIds = new Set((work.nodes ?? []).filter((node) => {
        let current = (work.subsystems ?? []).find((subsystem) => subsystem.id === node.subsystemId);
        while (current) { if (current.id === instance.id) return true; current = (work.subsystems ?? []).find((subsystem) => subsystem.id === current.parentSubsystemId); }
        return false;
    }).map((node) => node.id));
    const setFromOutside = (work.edges ?? []).some((edge) => Number(endpointStateId(edge.target)) === Number(port.stateId) && !insideIds.has(endpointNodeId(edge.source)));
    return setFromOutside ? 'in' : 'out';
}

// An FMU node's connectors when no import kept them: every input, parameter and output its FMU offers Konjugate, typed as the FMU has them.
function fmuConnectors(ports, ctx) {
    const typeOf = (port) => {
        const type = port.type ?? 'Real';
        if (type === 'Enumeration' && port.enumeration) return { name: 'Enumeration', enumeration: port.enumeration };
        if (type === 'Real' || type === 'Float64' || type === 'Float32') return connectorType(port.unit ?? '', ctx, ctx.sspVersion === '1.0' ? 'Real' : type === 'Float32' ? 'Float32' : 'Real');
        if (ctx.sspVersion === '1.0' && /^U?Int\d+$/.test(type)) return { name: 'Integer' };
        return { name: type };
    };
    return [
        ...(ports.inputs ?? []).map((port) => ({ name: port.name, kind: port.causality === 'parameter' ? 'parameter' : 'input', type: typeOf(port), ...(port.description ? { description: port.description } : {}), dimensions: [], clocks: [], geometry: null, annotations: [] })),
        ...(ports.outputs ?? []).map((port) => ({ name: port.name, kind: 'output', type: typeOf(port), ...(port.description ? { description: port.description } : {}), dimensions: [], clocks: [], geometry: null, annotations: [] }))
    ];
}

// A placeholder's connector as import kept it (src/sspImport.mjs buildPlaceholderComponent).
function placeholderConnector(connector, ctx) {
    const type = connector.typeModel ? clone(connector.typeModel) : connector.type ? {
        name: connector.type, ...(connector.unit !== undefined ? { unit: connector.unit } : {}), ...(connector.enumeration !== undefined ? { enumeration: connector.enumeration } : {})
    } : null;
    if (type?.unit) ctx.unitsUsed.set(type.unit, true);
    return {
        name: connector.name, kind: connector.kind, ...(connector.description !== undefined ? { description: connector.description } : {}),
        type, dimensions: clone(connector.dimensions ?? []), clocks: clone(connector.clocks ?? []), geometry: connector.geometry ? clone(connector.geometry) : null, annotations: []
    };
}

// A component's connectors from its ports and exposed parameters (a placeholder made in Konjugate, with nothing kept).
function interfaceConnectors(ports, parameters, ctx) {
    return [
        ...ports.map((port) => ({ name: port.name, kind: port.direction === 'in' ? 'input' : 'output', type: connectorType(port.unit ?? '', ctx), dimensions: [], clocks: [], geometry: null, annotations: [] })),
        ...parameters.map((parameter) => ({ name: parameter.name ?? parameter.symbol, kind: 'parameter', type: connectorType(parameter.unit ?? '', ctx), dimensions: [], clocks: [], geometry: null, annotations: [] }))
    ];
}

// The Konjugate part's connectors when it has no cut and no root port: every state an output, as FMU export names them.
function konjugateOutputsWithoutInterface(document, ctx) {
    const flat = executionProjectDocument(document);
    const connectors = [];
    for (const node of flat.nodes ?? []) {
        if (node.enabled === false) continue;
        for (const state of node.states ?? []) connectors.push({ name: `${node.name}.${state.name}`, kind: 'output', type: connectorType(state.unit ?? '', ctx), dimensions: [], clocks: [], geometry: null, annotations: [] });
    }
    return connectors;
}

// A value of the parameter set, typed as its connector is.
function parameterEntry(value, ctx) {
    const type = value.type ?? 'Real';
    const base = { name: value.name, dimensions: [], annotations: [] };
    if (type === 'Boolean') return { ...base, type: 'Boolean', values: [value.value ? 'true' : 'false'] };
    if (type === 'Enumeration' && value.enumeration) {
        const list = [...(value.enumerations ?? []), ...ctx.keptEnumerations, ...ctx.enumerations].find((item) => item.name === value.enumeration);
        const item = list?.items.find((candidate) => Number(candidate.value) === Number(value.value));
        if (item) { ctx.usedEnumerations.add(value.enumeration); return { ...base, type: 'Enumeration', values: [item.name], enumeration: value.enumeration }; }
        return { ...base, type: 'Integer', values: [String(Math.round(value.value))] };
    }
    if (type === 'Integer' || /^U?Int\d+$/.test(type)) return { ...base, type: ctx.sspVersion === '1.0' ? 'Integer' : type === 'Integer' ? 'Integer' : type, values: [String(Math.round(value.value))] };
    if (value.unit) ctx.unitsUsed.set(value.unit, true);
    return { ...base, type: ctx.sspVersion === '1.0' ? 'Real' : 'Float64', values: [String(value.value)], ...(value.unit ? { unit: value.unit } : {}) };
}
