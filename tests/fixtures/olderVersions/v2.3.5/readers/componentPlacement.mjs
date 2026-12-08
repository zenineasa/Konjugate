/* Copyright © 2026 Zenin Easa Panthakkalakath */

// How the app released as v2.3.5 placed a component (Add › Component from file…, the library, a pasted copy): the code that turns a
// component document into an instance in the project, and the open checks the project is then loaded through, as that release shipped
// them, so that tests can say what a released app does with a component file this version writes (docs/relationshipArrays.md, How a
// released Konjugate refuses it). Copied from the v2.3.5 tag, unchanged:
//   placeComponent, expandInstance, subsystemMembers and their helpers, src/components.mjs lines 27–34, 38–122, 220–295, 421–447
//   remapIds, collectEntityIds, src/graphClipboard.mjs lines 7–13, 15–25, 27–36
//   distinctPartName, src/boxPorts.mjs line 73
//   componentDocumentOf, describeComponentDocument and what they call, src/components.mjs: componentDocumentFormat line 36, extractComponent 126–218, assignKeys 297–305, canonical 309, instancesByDefinition 311–320, syncDefinitions 322–389, migrateLegacySubsystems 393–419, instancePorts 538–575, declarePort 577–598, componentDocumentOf 924–950, describeComponentDocument 952–970
// The renderer's steps around them are placeComponentAsReleased and placeSubsystemOfProjectAsReleased below:
//   openComponentFileForPlacing, src/renderer/renderer.mjs line 24992 (checks only `format` and `nodes`)
//   applyDocumentChange, src/renderer/renderer.mjs line 24859 (runs placeComponent in a try that shows a thrown error and changes nothing)
//   reconcileModel, src/renderer/renderer.mjs line 24731 (hydrateProjectDocument first, before anything on the canvas changes)
//   componentPlacementDocument, renderComponentPlaceDetails, src/renderer/renderer.mjs lines 25032, 25038 (a subsystem of a project file: componentDocumentOf, its
//   description on the card)
// hydrateProjectDocument is ./projectDocument.mjs, the release's own open checks.

import { LocalizedError } from './i18n.mjs';
import { hydrateProjectDocument } from './projectDocument.mjs';
// Stand-in: this version's sayKindsAlike (src/ratesAndUpdates.mjs), which the release's matches for the arrays a placement passes it.
import { programSettlesUpdates, sayKindsAlike } from '../../../../../src/ratesAndUpdates.mjs';
// Stand-in: this version's, the same constant the release's src/nodeProgram.mjs line 212 has.
import { settlingNodeProgramsRequirement } from '../../../../../src/nodeProgram.mjs';

// ---- src/graphClipboard.mjs ---------------------------------------------------------------------------------------------------

// Every entity in a project document carries a positive integer `id` (see the project schema), and everything that refers
// to one does so in a field named `id` or ending in `Id` (`nodeId`, `stateId`, `parameterId`, `sharedParameterId`) or
// `Ids`. Copying a graph gives each copied entity a new id and rewrites each such field that names one; it does not list
// the places a reference can appear, so a new kind of binding, or a new entity with an id, is copied correctly the day it
// is added. A reference to something that was not copied (a state of a node left behind, a shared parameter) is left alone.
const isIdKey = (key) => key === 'id' || key.endsWith('Id');
const isIdListKey = (key) => key.endsWith('Ids');

export function collectEntityIds(value, found = []) {
    if (Array.isArray(value)) {
        value.forEach((item) => collectEntityIds(item, found));
    } else if (value && typeof value === 'object') {
        for (const [key, child] of Object.entries(value)) {
            if (key === 'id' && typeof child === 'number') found.push(child);
            else collectEntityIds(child, found);
        }
    }
    return found;
}

// Exported for components (src/components.mjs), which renumber a whole subsystem by the same rule.
export function remapIds(value, ids) {
    if (Array.isArray(value)) return value.map((item) => remapIds(item, ids));
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).map(([key, child]) => {
        if (isIdKey(key) && typeof child === 'number' && ids.has(child)) return [key, ids.get(child)];
        if (isIdListKey(key) && Array.isArray(child)) return [key, child.map((id) => (ids.has(id) ? ids.get(id) : id))];
        return [key, remapIds(child, ids)];
    }));
}

// ---- src/boxPorts.mjs ---------------------------------------------------------------------------------------------------------

export function distinctPartName(name, takenNames) {
    const taken = new Set(takenNames);
    if (!taken.has(name)) return name;
    for (let number = 2; ; number += 1) if (!taken.has(`${name} ${number}`)) return `${name} ${number}`;
}

// ---- src/components.mjs -------------------------------------------------------------------------------------------------------

const endpointNodeId = (endpoint) => Number(endpoint !== null && typeof endpoint === 'object' ? endpoint.nodeId : endpoint);
const clone = (value) => structuredClone(value);

// Fields of a nested subsystem record that belong to the document it is written in, not to the project it is expanded
// into: they are left out when expanding and put back from the definition when writing back.
const nestedStructuralKeys = ['definitionId', 'parameterValues', 'link'];
// An instance's settling of its nodes' Updates (docs/proposals/ratesAndUpdates.md), kept in its component's `component` block.
const componentUpdateKeys = ['updates', 'updatesLimit'];

// ---- Membership -------------------------------------------------------------------------------------------------------

// The subsystem and every subsystem nested in it, at any depth.
function subtreeIds(document, subsystemId) {
    const ids = [subsystemId];
    for (let index = 0; index < ids.length; index += 1) {
        (document.subsystems ?? []).forEach((subsystem) => {
            if ((subsystem.parentSubsystemId ?? null) === ids[index] && !ids.includes(subsystem.id)) ids.push(subsystem.id);
        });
    }
    return new Set(ids);
}

// Every sharedParameterId named anywhere in `value`.
function sharedParameterReferences(value, found = new Set()) {
    if (Array.isArray(value)) value.forEach((item) => sharedParameterReferences(item, found));
    else if (value && typeof value === 'object') {
        for (const [key, child] of Object.entries(value)) {
            if (key === 'sharedParameterId' && typeof child === 'number') found.add(child);
            else sharedParameterReferences(child, found);
        }
    }
    return found;
}

// What belongs to a subsystem in a project document: its nested subsystems, its nodes at any depth, the edges and edge
// groups whose every end is inside it, and the shared parameters that are its own (made from its definition) or are used
// only inside it. A shared parameter also used outside stays outside; `outsideParameterIds` lists those used inside.
export function subsystemMembers(document, subsystemId) {
    const subsystems = subtreeIds(document, subsystemId);
    const nodes = (document.nodes ?? []).filter((node) => subsystems.has(node.subsystemId ?? null));
    const nodeIds = new Set(nodes.map((node) => node.id));
    const inside = (edge) => nodeIds.has(endpointNodeId(edge.source)) && nodeIds.has(endpointNodeId(edge.target));
    const edges = (document.edges ?? []).filter(inside);
    const edgeGroups = (document.edgeGroups ?? []).filter((group) => group.memberNodeIds?.length && group.memberNodeIds.every((id) => nodeIds.has(id)));
    const insideRefs = sharedParameterReferences([nodes, edges, edgeGroups]);
    const outsideNodes = (document.nodes ?? []).filter((node) => !nodeIds.has(node.id));
    const outsideEdges = (document.edges ?? []).filter((edge) => !inside(edge));
    const outsideGroups = (document.edgeGroups ?? []).filter((group) => !edgeGroups.includes(group));
    const outsideRefs = sharedParameterReferences([outsideNodes, outsideEdges, outsideGroups]);
    // A parameter of the parent that an instance's exposed parameter is bound to stays the parent's, used here or not.
    const bound = new Set((document.subsystems ?? []).flatMap((subsystem) => (subsystem.parameterValues ?? []).map((value) => value.sharedParameterId)).filter((id) => id != null));
    const sharedParameters = (document.sharedParameters ?? []).filter((shared) => (
        shared.subsystemId != null ? subsystems.has(shared.subsystemId)
            : insideRefs.has(shared.id) && !outsideRefs.has(shared.id) && !bound.has(shared.id)
    ));
    const ownSharedIds = new Set(sharedParameters.map((shared) => shared.id));
    return {
        subsystemIds: subsystems,
        nestedSubsystems: (document.subsystems ?? []).filter((subsystem) => subsystem.id !== subsystemId && subsystems.has(subsystem.id)),
        nodes, edges, edgeGroups, sharedParameters,
        outsideParameterIds: [...insideRefs].filter((id) => !ownSharedIds.has(id))
    };
}

// ---- Walking entities -------------------------------------------------------------------------------------------------

// Every object with a numeric `id` in `value`, depth first, in array order: the order new ids are given in, so the same
// document always expands to the same ids.
function entitiesWithIds(value, found = []) {
    if (Array.isArray(value)) value.forEach((item) => entitiesWithIds(item, found));
    else if (value && typeof value === 'object') {
        if (typeof value.id === 'number') found.push(value);
        for (const [key, child] of Object.entries(value)) {
            if (key === 'document') continue;
            if (child && typeof child === 'object') entitiesWithIds(child, found);
        }
    }
    return found;
}

function maxId(value) {
    return collectEntityIds(value).reduce((max, id) => Math.max(max, id), 0);
}

// The next free id in a project document, counting everything that has one (definitions' documents included, which only
// makes the number larger).
export function nextFreeId(document) {
    return maxId(document) + 1;
}

export function idAllocator(document) {
    let next = nextFreeId(document);
    return () => next++;
}

// ---- Expanding an instance from its definition ------------------------------------------------------------------------

// Replaces a subsystem's contents with its definition's, keeping the project id of every entity already made from the
// same definition entity and giving new ones the next free ids in document order. Relationships outside that ended at
// an entity no longer there are removed, and listed. Returns a new project document.
export function expandInstance(document, subsystemId, { allocateId = idAllocator(document) } = {}) {
    const next = clone(document);
    const record = next.subsystems.find((subsystem) => subsystem.id === subsystemId);
    const definition = (next.subsystemDefinitions ?? []).find((item) => item.id === record?.definitionId);
    if (!record || !definition) throw new LocalizedError('components.noDefinition');
    const source = definition.document;
    const members = subsystemMembers(next, subsystemId);
    const keyMap = new Map();
    entitiesWithIds([members.nodes, members.edges, members.edgeGroups, members.sharedParameters, members.nestedSubsystems]).forEach((entity) => {
        if (entity.definitionKey !== undefined && entity.definitionKey !== null) keyMap.set(entity.definitionKey, entity.id);
    });
    const bindings = new Map((record.parameterValues ?? []).filter((value) => value.sharedParameterId != null).map((value) => [value.parameterKey, value.sharedParameterId]));
    const values = new Map((record.parameterValues ?? []).filter((value) => value.value !== undefined).map((value) => [value.parameterKey, value.value]));
    const parts = clone({
        nodes: source.nodes ?? [], edges: source.edges ?? [], edgeGroups: source.edgeGroups ?? [],
        sharedParameters: (source.sharedParameters ?? []).filter((shared) => !bindings.has(shared.id)),
        subsystems: source.subsystems ?? []
    });
    const idMap = new Map(bindings);
    entitiesWithIds([parts.nodes, parts.edges, parts.edgeGroups, parts.sharedParameters, parts.subsystems]).forEach((entity) => {
        idMap.set(entity.id, keyMap.get(entity.id) ?? allocateId());
    });
    const sourceIds = new Map(entitiesWithIds([parts.nodes, parts.edges, parts.edgeGroups, parts.sharedParameters, parts.subsystems]).map((entity) => [entity, entity.id]));
    const keys = [...sourceIds.values()];
    const remapped = remapIds(parts, idMap);
    entitiesWithIds([remapped.nodes, remapped.edges, remapped.edgeGroups, remapped.sharedParameters, remapped.subsystems]).forEach((entity, index) => {
        entity.definitionKey = keys[index];
    });
    remapped.nodes.forEach((node) => { node.subsystemId = node.subsystemId == null ? subsystemId : node.subsystemId; });
    componentUpdateKeys.forEach((key) => { if (source.component?.[key] !== undefined) record[key] = clone(source.component[key]); else delete record[key]; });
    remapped.subsystems.forEach((subsystem) => {
        if (subsystem.parentSubsystemId == null) subsystem.parentSubsystemId = subsystemId;
        nestedStructuralKeys.forEach((key) => delete subsystem[key]);
    });
    // A shared parameter's symbol must be unique in the project (the validator says so), and every instance has its own copy:
    // a copy keeps the symbol it had, and a new one takes the definition's symbol, or the first free one after it
    // ("conductance2"), with the instance's name after its own so the two can be told apart in tables and tuning.
    const kept = new Map(members.sharedParameters.map((shared) => [shared.id, shared]));
    const taken = new Set((next.sharedParameters ?? []).filter((shared) => !kept.has(shared.id)).map((shared) => shared.symbol));
    remapped.sharedParameters.forEach((shared) => {
        shared.subsystemId = subsystemId;
        if (shared.exposed && values.has(shared.definitionKey)) shared.value = values.get(shared.definitionKey);
        const previous = kept.get(shared.id);
        let symbol = previous && !taken.has(previous.symbol) ? previous.symbol : shared.symbol;
        for (let suffix = 2; taken.has(symbol); suffix += 1) symbol = `${shared.symbol}${suffix}`;
        if (symbol !== shared.symbol) shared.name = previous?.name && previous.symbol === symbol ? previous.name : `${shared.name} (${record.name})`;
        shared.symbol = symbol;
        taken.add(symbol);
    });
    // Out with the old contents, in with the new, each list keeping its place in the project's order.
    const drop = (list, old) => {
        const ids = new Set(old.map((entity) => entity.id));
        return (list ?? []).filter((entity) => !ids.has(entity.id));
    };
    next.nodes = [...drop(next.nodes, members.nodes), ...remapped.nodes];
    next.edges = [...drop(next.edges, members.edges), ...remapped.edges];
    next.edgeGroups = [...drop(next.edgeGroups, members.edgeGroups), ...remapped.edgeGroups];
    next.sharedParameters = [...drop(next.sharedParameters, members.sharedParameters), ...remapped.sharedParameters];
    next.subsystems = [...drop(next.subsystems, members.nestedSubsystems), ...remapped.subsystems];
    // A relationship from outside to something the definition no longer has goes with it.
    const nodeIds = new Set(next.nodes.map((node) => node.id));
    const removedEdgeIds = next.edges.filter((edge) => !nodeIds.has(endpointNodeId(edge.source)) || !nodeIds.has(endpointNodeId(edge.target))).map((edge) => edge.id);
    next.edges = next.edges.filter((edge) => !removedEdgeIds.includes(edge.id));
    next.edgeGroups = next.edgeGroups.map((group) => ({ ...group, memberNodeIds: group.memberNodeIds.filter((id) => nodeIds.has(id)) })).filter((group) => group.memberNodeIds.length >= 2);
    // The instance and the rest of the model say their states' kinds alike (docs/proposals/ratesAndUpdates.md), the side that
    // says none made to say them as the engine reads it now, so neither side's numbers change: a component whose file says
    // no kinds, in a model that says them, says them here, while its definition stays as its file has it.
    const instanceNodeIds = new Set(remapped.nodes.map((node) => node.id));
    sayKindsAlike(next.nodes.filter((node) => !instanceNodeIds.has(node.id)), remapped.nodes, next.edges);
    return { document: next, removedEdgeIds };
}

// A copy of a project document as a component placed into another project: `component` (a component document, from a
// file, the library or another instance) is placed as a new instance under `parentSubsystemId`, with a new local
// definition. Returns `{ document, subsystemId }`.
export function placeComponent(document, componentDocument, { parentSubsystemId = null, position = [0, 0, 0], name = null, link = null, parameterValues = null } = {}) {
    const next = clone(document);
    const allocate = idAllocator(next);
    const definitionId = allocate();
    const subsystemId = allocate();
    const sealed = clone(componentDocument);
    // Placed beside an instance of the same name (the same component placed twice), it is numbered: "Heater supply 2".
    const siblingNames = (next.subsystems ?? []).filter((subsystem) => !subsystem.deleted && (subsystem.parentSubsystemId ?? null) === (parentSubsystemId ?? null)).map((subsystem) => subsystem.name);
    next.subsystemDefinitions = [...(next.subsystemDefinitions ?? []), { id: definitionId, document: sealed, ...(link ? { link: clone(link) } : {}) }];
    next.subsystems = [...(next.subsystems ?? []), {
        id: subsystemId, name: distinctPartName(name ?? sealed.component?.name ?? 'Component', siblingNames), parentSubsystemId, position: [...position], definitionId,
        ...(usableParameterValues(next, sealed, parameterValues).length ? { parameterValues: usableParameterValues(next, sealed, parameterValues) } : {})
    }];
    const { document: expanded } = expandInstance(next, subsystemId, { allocateId: allocate });
    return { document: expanded, subsystemId, definitionId };
}

// An instance's own parameter values that still mean something where it is placed: values for parameters the component
// exposes, and bindings to shared parameters the project has.
function usableParameterValues(document, componentDocument, parameterValues) {
    const exposed = new Set((componentDocument.sharedParameters ?? []).filter((shared) => shared.exposed).map((shared) => shared.id));
    const shared = new Set((document.sharedParameters ?? []).map((item) => item.id));
    return clone(parameterValues ?? []).filter((value) => exposed.has(value.parameterKey) && (value.sharedParameterId == null || shared.has(value.sharedParameterId)));
}

// ---- The renderer's steps ----------------------------------------------------------------------------------------------------

// Places `componentDocument` in `projectDocument` as the released app did: placeComponent (a throw there is said in the status bar and
// nothing changes), then the result loaded through the release's open checks before the canvas takes any of it (reconcileModel). Returns
// the placed project document and the model loaded from it; throws what the release would have thrown, the project then unchanged.
export function placeComponentAsReleased(projectDocument, componentDocument, { name = null } = {}) {
    if (componentDocument?.format !== 'konjugate' || !Array.isArray(componentDocument.nodes)) throw new Error('Not a Konjugate project.'); // i18n-ignore: a stand-in for the release's own message
    const { document } = placeComponent(structuredClone(projectDocument), componentDocument, { name: name ?? componentDocument.component?.name ?? null });
    return { document, model: hydrateProjectDocument(structuredClone(document)) };
}

// ---- src/components.mjs: a component document out of a project (Add › Component from file… on a project, Save as component) ---------

export const componentDocumentFormat = 'konjugate';

// The component document of a subsystem as it is in the project now. With `base` (the definition it was expanded from),
// entities keep the keys they were expanded with and new ones are numbered after the base's; without, the document's ids
// are the entities' project ids (as when a subsystem first becomes a component, so nothing is renumbered). Returns the
// document, the instance's exposed-parameter values, and the map from project id to document id.
export function extractComponent(document, subsystemId, { base = null, name = null } = {}) {
    const record = (document.subsystems ?? []).find((subsystem) => subsystem.id === subsystemId);
    if (!record) throw new LocalizedError('components.noSubsystem', { id: String(subsystemId) });
    const members = subsystemMembers(document, subsystemId);
    const baseEntities = new Map(base ? entitiesWithIds([base.nodes, base.edges, base.edgeGroups, base.sharedParameters, base.subsystems]).map((entity) => [entity.id, entity]) : []);
    let fresh = base ? maxId(base) + 1 : 0;
    const idMap = new Map();
    const parts = clone({ nodes: members.nodes, edges: members.edges, edgeGroups: members.edgeGroups, sharedParameters: members.sharedParameters, subsystems: members.nestedSubsystems });
    const keyed = (entity) => (base ? entity.definitionKey ?? null : null);
    entitiesWithIds([parts.nodes, parts.edges, parts.edgeGroups, parts.sharedParameters, parts.subsystems]).forEach((entity) => {
        const key = keyed(entity);
        idMap.set(entity.id, key !== null && key !== undefined ? key : base ? fresh++ : entity.id);
    });
    // A definition of the project placed inside (a subsystem moved into this one) goes into the document with it.
    const carried = [];
    parts.subsystems.forEach((subsystem) => {
        if (subsystem.definitionId == null) return;
        const definition = (document.subsystemDefinitions ?? []).find((item) => item.id === subsystem.definitionId);
        if (!definition || carried.some((item) => item.projectId === definition.id)) return;
        const newId = base ? fresh++ : definition.id;
        idMap.set(definition.id, newId);
        carried.push({ projectId: definition.id, definition: { ...clone(definition), id: newId } });
    });
    // A shared parameter of the parent used inside becomes an exposed parameter of the component, bound to it here.
    const parameterValues = [];
    const exposedFromOutside = members.outsideParameterIds.map((outsideId) => {
        const outside = (document.sharedParameters ?? []).find((shared) => shared.id === outsideId);
        if (!outside) return null;
        const existing = base?.sharedParameters?.find((shared) => shared.exposed && (record.parameterValues ?? []).some((value) => value.parameterKey === shared.id && value.sharedParameterId === outsideId));
        const key = existing ? existing.id : base ? fresh++ : outsideId;
        idMap.set(outsideId, key);
        parameterValues.push({ parameterKey: key, sharedParameterId: outsideId });
        const { subsystemId: unusedOwner, definitionKey: unusedKey, ...rest } = clone(outside);
        return { ...rest, id: key, exposed: true };
    }).filter(Boolean);
    // Which nodes and nested subsystems sit directly in the instance, decided before renumbering (a new id may equal it).
    const rootNodes = new Set(parts.nodes.map((node, index) => ((node.subsystemId ?? null) === subsystemId ? index : -1)).filter((index) => index >= 0));
    const rootSubsystems = new Set(parts.subsystems.map((subsystem, index) => ((subsystem.parentSubsystemId ?? null) === subsystemId ? index : -1)).filter((index) => index >= 0));
    const remapped = remapIds(parts, idMap);
    const restore = (entity) => {
        // Keys and records that belong to definitions inside this one come back from the base, not from the project.
        const original = baseEntities.get(entity.id);
        delete entity.definitionKey;
        if (original?.definitionKey !== undefined) entity.definitionKey = original.definitionKey;
    };
    entitiesWithIds([remapped.nodes, remapped.edges, remapped.edgeGroups, remapped.sharedParameters]).forEach(restore);
    remapped.nodes.forEach((node, index) => { if (rootNodes.has(index)) delete node.subsystemId; });
    remapped.subsystems.forEach((subsystem, index) => {
        const original = baseEntities.get(subsystem.id);
        if (rootSubsystems.has(index)) subsystem.parentSubsystemId = null;
        delete subsystem.definitionKey;
        if (original) {
            nestedStructuralKeys.forEach((key) => { if (original[key] !== undefined && subsystem[key] === undefined) subsystem[key] = clone(original[key]); });
            if (original.definitionKey !== undefined) subsystem.definitionKey = original.definitionKey;
        }
    });
    remapped.sharedParameters.forEach((shared) => {
        delete shared.subsystemId;
        // An exposed parameter's value in the project is this instance's; the component keeps its default.
        const original = baseEntities.get(shared.id);
        // So are its symbol and name, when the project needed them changed to keep them unique; the component keeps its own.
        if (original) { shared.symbol = original.symbol; shared.name = original.name; }
        if (shared.exposed && original && Number(original.value) !== Number(shared.value)) {
            parameterValues.push({ parameterKey: shared.id, value: shared.value });
            shared.value = original.value;
        }
    });
    const definitions = [...clone(base?.subsystemDefinitions ?? []), ...carried.map((item) => item.definition)];
    const component = clone(base?.component ?? { name: name ?? record.name ?? 'Component', ports: [] });
    if (name) component.name = name;
    // Whether the component settles its nodes' Updates is the component's, set on any of its instances.
    componentUpdateKeys.forEach((key) => { if (record[key] !== undefined) component[key] = clone(record[key]); else delete component[key]; });
    const result = {
        format: componentDocumentFormat,
        version: 1,
        metadata: clone(base?.metadata ?? document.metadata ?? { units: 'SI' }),
        runConfigurations: clone(base?.runConfigurations ?? []),
        sharedParameters: [...remapped.sharedParameters, ...exposedFromOutside],
        nodes: remapped.nodes,
        edges: remapped.edges,
        subsystems: remapped.subsystems,
        edgeGroups: remapped.edgeGroups,
        subsystemDefinitions: definitions,
        component
    };
    // Instances nested inside keep their definitions in step, by the same rule as the project's.
    syncDefinitions(result);
    return { document: result, parameterValues, idMap };
}

// Gives the entities of an instance the keys they have in its definition, after the definition was written from them.
function assignKeys(document, subsystemId, idMap) {
    const members = subsystemMembers(document, subsystemId);
    entitiesWithIds([members.nodes, members.edges, members.edgeGroups, members.sharedParameters, members.nestedSubsystems]).forEach((entity) => {
        if (idMap.has(entity.id)) entity.definitionKey = idMap.get(entity.id);
    });
    members.sharedParameters.forEach((shared) => { if (shared.subsystemId == null) shared.subsystemId = subsystemId; });
    members.nestedSubsystems.forEach((subsystem) => nestedStructuralKeys.forEach((key) => delete subsystem[key]));
}

const canonical = (value) => JSON.stringify(value);

// The instances of a project (subsystems with a definition), by definition.
function instancesByDefinition(document) {
    const groups = new Map();
    (document.subsystems ?? []).forEach((subsystem) => {
        if (subsystem.definitionId == null) return;
        if (!groups.has(subsystem.definitionId)) groups.set(subsystem.definitionId, []);
        groups.get(subsystem.definitionId).push(subsystem.id);
    });
    return groups;
}

// After an edit inside an instance, the definition is written from that instance and every other instance of it is
// expanded again; after undo, the same runs and puts them back. The instance that changed is the one whose contents no
// longer match its definition; when several do (or none can be told), `preferredSubsystemId` (the instance being edited)
// wins. Linked definitions are not written to: an instance of one that was changed is expanded again from it, which
// undoes the change (`reverted` lists them). A definition no instance uses any longer is dropped. Mutates `document` and
// returns what it did: `{ changed, reverted, removedEdgeIds }`.
export function syncDefinitions(document, { preferredSubsystemId = null, allocateId = null } = {}) {
    const report = { changed: false, reverted: [], removedEdgeIds: [] };
    const allocate = allocateId ?? idAllocator(document);
    for (const [definitionId, instanceIds] of instancesByDefinition(document)) {
        const definition = (document.subsystemDefinitions ?? []).find((item) => item.id === definitionId);
        if (!definition) continue;
        const extracts = instanceIds.map((id) => ({ id, ...extractComponent(document, id, { base: definition.document }) }));
        const baseText = canonical(definition.document);
        // A linked instance is as its definition has it when it is what expanding the definition again gives: its file's
        // own form, or that form saying its kinds as the model does (expandInstance).
        const asExpanded = (extract) => {
            const { document: expanded } = expandInstance(document, extract.id, { allocateId: idAllocator(document) });
            return canonical(extractComponent(expanded, extract.id, { base: definition.document }).document) === canonical(extract.document);
        };
        const differing = extracts.filter((extract) => canonical(extract.document) !== baseText && !(definition.link && !definition.link.editing && asExpanded(extract)));
        const valuesOf = (extract) => extract.parameterValues;
        // Parameter values are the instance's own: they never count as a change to the definition.
        extracts.forEach((extract) => {
            const record = document.subsystems.find((subsystem) => subsystem.id === extract.id);
            const next = valuesOf(extract);
            if (canonical(record.parameterValues ?? []) !== canonical(next)) {
                if (next.length) record.parameterValues = next; else delete record.parameterValues;
                report.changed = true;
            }
        });
        if (!differing.length) continue;
        // A linked component is changed where it lives (its file, or the library), unless it is being edited here (a library
        // component's Edit), when it is written back as a local one is until it is saved or discarded.
        if (definition.link && !definition.link.editing) {
            for (const extract of differing) {
                const { document: expanded, removedEdgeIds } = expandInstance(document, extract.id, { allocateId: allocate });
                Object.assign(document, expanded);
                report.reverted.push(extract.id);
                report.removedEdgeIds.push(...removedEdgeIds);
            }
            report.changed = true;
            continue;
        }
        // When every instance agrees, the definition is only being brought to the form the canvas writes.
        const allAgree = extracts.every((extract) => canonical(extract.document) === canonical(extracts[0].document));
        const source = allAgree ? extracts[0]
            : differing.find((extract) => extract.id === preferredSubsystemId) ?? differing[0];
        definition.document = source.document;
        assignKeys(document, source.id, source.idMap);
        report.changed = true;
        if (allAgree) {
            extracts.forEach((extract) => assignKeys(document, extract.id, extract.idMap));
            continue;
        }
        for (const extract of extracts) {
            if (extract.id === source.id) continue;
            const { document: expanded, removedEdgeIds } = expandInstance(document, extract.id, { allocateId: allocate });
            Object.assign(document, expanded);
            report.removedEdgeIds.push(...removedEdgeIds);
        }
    }
    const used = new Set((document.subsystems ?? []).map((subsystem) => subsystem.definitionId).filter((id) => id != null));
    const before = (document.subsystemDefinitions ?? []).length;
    if (document.subsystemDefinitions) document.subsystemDefinitions = document.subsystemDefinitions.filter((definition) => used.has(definition.id));
    if ((document.subsystemDefinitions ?? []).length !== before) report.changed = true;
    return report;
}

// Turns every plain subsystem at the top of a project (one that is neither an instance nor inside one) into an instance
// of its own local definition, keeping every id: the definition's document uses the entities' project ids, so expanding
// it gives back exactly the same flat graph. Subsystems nested in it stay plain subsystems inside its document (they are
// part of it). This is how a project from before components opens, and what a new subsystem becomes. Mutates and returns
// the document.
export function migrateLegacySubsystems(document, { allocateId = null } = {}) {
    const allocate = allocateId ?? idAllocator(document);
    const subsystems = document.subsystems ?? [];
    const insideInstance = (subsystem) => {
        for (let current = subsystem; current; current = subsystems.find((item) => item.id === current.parentSubsystemId)) {
            if (current !== subsystem && (current.definitionId != null || current.definitionKey != null)) return true;
        }
        return false;
    };
    const plain = subsystems.filter((subsystem) => subsystem.definitionId == null && subsystem.definitionKey == null && !insideInstance(subsystem));
    // Outermost first: a plain subsystem inside another plain one is made part of the outer one's document.
    const outermost = plain.filter((subsystem) => !plain.some((other) => other !== subsystem && subtreeIds(document, other.id).has(subsystem.id)));
    for (const subsystem of outermost) {
        const { document: componentDocument, parameterValues, idMap } = extractComponent(document, subsystem.id, { name: subsystem.name });
        const definitionId = allocate();
        document.subsystemDefinitions = [...(document.subsystemDefinitions ?? []), { id: definitionId, document: componentDocument }];
        subsystem.definitionId = definitionId;
        if (parameterValues.length) subsystem.parameterValues = parameterValues;
        assignKeys(document, subsystem.id, idMap);
    }
    return document;
}

// A component's ports, as states inside the instance. Declared ports are the component's (in its block); derived ports,
// for a local definition, are the inside states that relationships from outside bind to now. Each is
// `{ key?, stateId, nodeId, name, symbol, unit, direction, declared, connected }`, ids in the project's space.
export function instancePorts(document, subsystemId) {
    const record = (document.subsystems ?? []).find((subsystem) => subsystem.id === subsystemId);
    const definition = (document.subsystemDefinitions ?? []).find((item) => item.id === record?.definitionId);
    const members = subsystemMembers(document, subsystemId);
    const insideNodeIds = new Set(members.nodes.map((node) => node.id));
    const stateOwner = new Map();
    members.nodes.forEach((node) => (node.states ?? []).forEach((state) => stateOwner.set(state.id, { node, state })));
    const byKey = new Map();
    members.nodes.forEach((node) => (node.states ?? []).forEach((state) => { if (state.definitionKey != null) byKey.set(state.definitionKey, state.id); }));
    const connectedStates = new Set();
    (document.edges ?? []).forEach((edge) => {
        const sourceInside = insideNodeIds.has(endpointNodeId(edge.source));
        const targetInside = insideNodeIds.has(endpointNodeId(edge.target));
        if (sourceInside === targetInside) return;
        const end = sourceInside ? edge.source : edge.target;
        if (end?.stateId != null && end.stateId !== '') connectedStates.add(end.stateId);
    });
    const describe = (stateId, extra) => {
        const owner = stateOwner.get(stateId);
        if (!owner) return null;
        // `named` says the port has a name of its own; otherwise `name` is its node's and state's.
        return {
            ...extra, stateId, nodeId: owner.node.id, symbol: owner.state.symbol, unit: owner.state.unit ?? '',
            name: extra.name || `${owner.node.name} · ${owner.state.name ?? owner.state.symbol}`, named: Boolean(extra.name),
            direction: extra.direction ?? 'both', connected: connectedStates.has(stateId)
        };
    };
    const declared = (definition?.document.component?.ports ?? [])
        .map((port) => (byKey.has(port.stateId) ? describe(byKey.get(port.stateId), { key: port.key, name: port.name, direction: port.direction, declared: true }) : null))
        .filter(Boolean);
    const declaredStates = new Set(declared.map((port) => port.stateId));
    const derived = definition?.link ? [] : [...connectedStates].filter((stateId) => !declaredStates.has(stateId))
        .map((stateId) => describe(stateId, { declared: false })).filter(Boolean);
    return [...declared, ...derived];
}

// Declares a port of a local definition (a derived one kept, or a state named as one), or renames a declared one.
// `stateId` is in the project's space; returns a new document.
export function declarePort(document, subsystemId, { stateId, name = null, direction = null }) {
    const next = clone(document);
    syncDefinitions(next);
    const record = next.subsystems.find((subsystem) => subsystem.id === subsystemId);
    const definition = (next.subsystemDefinitions ?? []).find((item) => item.id === record?.definitionId);
    if (!definition || definition.link) throw new LocalizedError('components.portsLocal');
    const members = subsystemMembers(next, subsystemId);
    const state = members.nodes.flatMap((node) => node.states ?? []).find((candidate) => candidate.id === stateId);
    if (!state || state.definitionKey == null) throw new LocalizedError('components.portInside');
    const component = definition.document.component ?? (definition.document.component = { name: record.name, ports: [] });
    component.ports = component.ports ?? [];
    let port = component.ports.find((item) => item.stateId === state.definitionKey);
    if (!port) {
        port = { key: component.ports.reduce((max, item) => Math.max(max, item.key), 0) + 1, stateId: state.definitionKey };
        component.ports.push(port);
    }
    if (name !== null) { if (name.trim()) port.name = name.trim(); else delete port.name; }
    if (direction !== null) { if (direction && direction !== 'both') port.direction = direction; else delete port.direction; }
    return next;
}

// The component document of a subsystem, ready to be written to a file or the library: every port it has now declared
// (a file has no outside to derive ports from), its layout centred on its own middle, and its name.
export function componentDocumentOf(document, subsystemId) {
    const working = clone(document);
    if ((working.subsystems ?? []).find((subsystem) => subsystem.id === subsystemId)?.definitionId == null) migrateLegacySubsystems(working);
    syncDefinitions(working);
    let next = working;
    for (const port of instancePorts(next, subsystemId).filter((item) => !item.declared)) next = declarePort(next, subsystemId, { stateId: port.stateId });
    const record = next.subsystems.find((subsystem) => subsystem.id === subsystemId);
    const definition = next.subsystemDefinitions.find((item) => item.id === record.definitionId);
    const result = clone(definition.document);
    result.component = { ...result.component, name: record.name };
    const points = (result.nodes ?? []).map((node) => node.position ?? [0, 0, 0]);
    if (points.length) {
        const middle = [0, 1, 2].map((axis) => points.reduce((sum, point) => sum + Number(point[axis] ?? 0), 0) / points.length);
        result.nodes.forEach((node) => { node.position = (node.position ?? [0, 0, 0]).map((value, axis) => Number(value) - middle[axis]); });
        (result.subsystems ?? []).forEach((subsystem) => { subsystem.position = (subsystem.position ?? [0, 0, 0]).map((value, axis) => Number(value) - middle[axis]); });
    }
    delete result.ownership;
    // The file says what it needs of the Konjugate that opens it, as a project does when saved: one from before node programs settled
    // would run it with other numbers.
    const others = (result.requires ?? []).filter((entry) => entry !== settlingNodeProgramsRequirement);
    const requires = (result.nodes ?? []).some((node) => programSettlesUpdates(node)) ? [...others, settlingNodeProgramsRequirement] : others;
    if (requires.length) result.requires = requires;
    else delete result.requires;
    return result;
}

// What a component document offers, for the review card before it is placed: its name, description, ports (with the
// state each names) and exposed parameters with their defaults. A project without a component block offers its
// subsystems instead (`subsystems`), any of which can be placed as a component.
export function describeComponentDocument(componentDocument) {
    const states = new Map();
    (componentDocument.nodes ?? []).forEach((node) => (node.states ?? []).forEach((state) => states.set(state.id, { node, state })));
    const block = componentDocument.component ?? null;
    return {
        isComponent: Boolean(block),
        name: block?.name ?? null,
        description: block?.description ?? '',
        ports: (block?.ports ?? []).map((port) => {
            const owner = states.get(port.stateId);
            return { key: port.key, name: port.name || (owner ? `${owner.node.name} · ${owner.state.name ?? owner.state.symbol}` : `Port ${port.key}`), symbol: owner?.state.symbol ?? '', unit: owner?.state.unit ?? '', direction: port.direction ?? 'both' };
        }),
        parameters: (componentDocument.sharedParameters ?? []).filter((shared) => shared.exposed).map((shared) => ({ key: shared.id, name: shared.name, symbol: shared.symbol, unit: shared.unit ?? '', value: Number(shared.value) })),
        subsystems: (componentDocument.subsystems ?? []).filter((subsystem) => (subsystem.parentSubsystemId ?? null) === null).map((subsystem) => ({ id: subsystem.id, name: subsystem.name }))
    };
}

// ---- The renderer's steps for a subsystem out of a project file ---------------------------------------------------------------

// Places subsystem `subsystemId` (one of the top-level subsystems the card offers, describeComponentDocument(projectFile).subsystems) of the
// project file `projectFile` in `projectDocument` as the released app did: the card shows the description of componentDocumentOf's result
// (`card`), and Place runs placeComponentAsReleased on it. Returns { card, document, model }, or throws what the release would have
// thrown, with `card` on the error.
export function placeSubsystemOfProjectAsReleased(projectDocument, projectFile, subsystemId) {
    const componentDocument = componentDocumentOf(structuredClone(projectFile), subsystemId);
    const card = describeComponentDocument(componentDocument).description;
    try {
        return { card, ...placeComponentAsReleased(projectDocument, componentDocument) };
    } catch (error) {
        error.card = card;
        throw error;
    }
}
