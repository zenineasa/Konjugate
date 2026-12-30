/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The one place that says how a node or relationship looks in a project document and how it looks while the canvas is
// editing it. Opening a file, saving, pasting a copied graph and placing a library template all go through these four
// functions, so a field is added in one place and works in all of them.
//
// The editor's definition is not the document's shape (`title` for `name`, a state's `label` for its `name`, a colour
// as a number, `appearance` flattened, a relationship's endpoints as plain ids), and the pieces that need the canvas or
// the editor's own normalisation arrive through `context`, so this module has no DOM or three.js dependency and
// `npm test` can round-trip a document through it.
//
// `context`:
//   geometryFromDocument(mesh), serializeGeometry(geometry)  imported-mesh conversion
//   stateValueText(value, unit)                              { text, exact } shown for a state's value
//   transformOf(definition)                                  { position, rotation, scale } read from the canvas object
//   newId()                                                  an id for a state saved without one
//   sourceTermExpressionModel(definition, term), relationshipEquationModel(definition)   the editor's normalisers

import { withProgramVersion } from './providerTemplate.mjs';
import { implementationForFile } from './nodeProgram.mjs';
import { t } from './i18n.mjs';

// A field this module does not know is kept, and written back as it was, so a document from a newer Konjugate loses
// nothing by passing through an older one, and a field added to the schema survives load, undo, paste and save before
// anyone has taught the canvas about it.
const nodeDocumentKeys = new Set([
    'id', 'name', 'shortName', 'type', 'description', 'subsystemId', 'enabled', 'numerics', 'position', 'rotation', 'scale',
    'states', 'sourceTerms', 'resets', 'conditions', 'implementation', 'appearance', 'updates', 'updatesLimit'
]);
const stateDocumentKeys = new Set(['id', 'name', 'symbol', 'initialValue', 'unit', 'tuning', 'kind', 'initialValueFixed', 'numerics', 'source']);
const relationshipDocumentKeys = new Set([
    'id', 'arrayId', 'groupId', 'name', 'description', 'source', 'target', 'directionality', 'enabled', 'equation', 'equationModel',
    'implementation', 'parameters', 'resets', 'conditions', 'appearance'
]);

function unknownFields(document, knownKeys) {
    const fields = Object.fromEntries(Object.entries(document).filter(([key]) => !knownKeys.has(key)));
    return Object.keys(fields).length ? { extraFields: structuredClone(fields) } : {};
}

const colorToNumber = (color, fallback) => Number.parseInt(String(color ?? fallback).replace('#', ''), 16);
const colorToText = (color) => `#${color.toString(16).padStart(6, '0')}`;

// `subsystemId` overrides the document's, for a node that lands somewhere other than where it was saved.
export function nodeFromDocument(node, context, { subsystemId } = {}) {
    const appearance = node.appearance ?? {};
    const importedGeometry = appearance.type === 'mesh' ? context.geometryFromDocument(appearance.mesh) : null;
    return {
        id: node.id,
        title: node.name || t('cards.node.untitled'),
        // The name it goes by in other nodes' equations (y_A), when a person gave it one; derived from its name otherwise.
        ...(typeof node.shortName === 'string' && node.shortName ? { shortName: node.shortName } : {}),
        type: node.type || t('cards.node.defaultType'),
        description: node.description ?? '',
        shape: importedGeometry ? 'imported' : appearance.shape || 'box',
        position: node.position?.length === 3 ? node.position : [0, 0, 0],
        rotation: node.rotation?.length === 3 ? node.rotation : [0, 0, 0],
        scale: node.scale?.length === 3 ? node.scale : [1, 1, 1],
        color: colorToNumber(appearance.color, '#34727a'),
        importedGeometry,
        geometryFileName: appearance.fileName ?? null,
        badgeClass: '',
        subsystemId: subsystemId === undefined ? node.subsystemId ?? null : subsystemId,
        deleted: false,
        enabled: node.enabled !== false,
        substepsPerGlobalStep: Math.max(1, Math.min(10000, Number(node.numerics?.substepsPerGlobalStep) || 1)),
        integration: ['semiImplicit', 'verlet'].includes(node.numerics?.integration) ? node.numerics.integration : 'explicit',
        // A ring of its settling Updates solved at once by Newton (docs/proposals/algebraicConstraints.md, Settled Updates solved by Newton),
        // when the file says it; absent, rings are swept.
        ...(node.numerics?.settleRings !== undefined ? { settleRings: node.numerics.settleRings } : {}),
        // How its Updates are worked out (docs/proposals/ratesAndUpdates.md), as the file says it: absent means once per step
        // in a file that says its states' kinds, and settling in one that does not.
        ...(node.updates !== undefined ? { updates: node.updates } : {}),
        ...(node.updatesLimit !== undefined ? { updatesLimit: node.updatesLimit } : {}),
        sourceTerms: (node.sourceTerms ?? []).map((term) => ({ ...term, parameters: term.parameters ?? [] })),
        // Its resets (docs/proposals/resetAtEvent.md), kept as the file has them; absent from a node with none.
        ...(Array.isArray(node.resets) && node.resets.length ? { resets: structuredClone(node.resets) } : {}),
        // Its conditions (docs/proposals/algebraicConstraints.md, Conditions and found states), kept as the file has them; absent from a node
        // with none.
        ...(Array.isArray(node.conditions) && node.conditions.length ? { conditions: structuredClone(node.conditions) } : {}),
        // The node's own program: a computational-node provider, or an installed FMU's reference (edited under
        // Program in the node editor).
        implementation: node.implementation ? structuredClone(node.implementation) : null,
        // Parts of the node's shape, each a mesh in the frame of a body the node reports the pose of (a robot's
        // links, say): kept and handed to result visualizers, not drawn on the canvas.
        appearanceParts: Array.isArray(appearance.parts) ? structuredClone(appearance.parts) : null,
        states: (node.states ?? []).map((state) => ({
            id: state.id,
            label: state.name,
            symbol: state.symbol,
            initialValue: state.initialValue,
            unit: state.unit ?? '',
            value: context.stateValueText(state.initialValue, state.unit).text,
            exactValue: context.stateValueText(state.initialValue, state.unit).exact,
            className: '',
            ...(state.tuning ? { tuning: structuredClone(state.tuning) } : {}),
            // Rate or Update, when the file says it.
            ...(state.kind !== undefined ? { kind: state.kind } : {}),
            // A Rate state the start may move onto the constraints differentiated in time ("starts near", docs/proposals/algebraicConstraints.md,
            // Consistent initialisation): kept only when the file says false, its value otherwise (absent: fixed).
            ...(state.initialValueFixed !== undefined ? { initialValueFixed: state.initialValueFixed } : {}),
            // Its own numerics (an absolute tolerance for the adaptive method), when the file says any.
            ...(state.numerics !== undefined ? { numerics: structuredClone(state.numerics) } : {}),
            // Where its initial value was taken from (docs/proposals/assistantDocuments.md), shown on its card as a parameter's is.
            ...(state.source !== undefined ? { source: structuredClone(state.source) } : {}),
            // A state's other fields (its `definitionKey` in a component, a field from a newer Konjugate) are kept too.
            ...unknownFields(state, stateDocumentKeys)
        })),
        ...unknownFields(node, nodeDocumentKeys)
    };
}

export function nodeToDocument(definition, context) {
    const { position, rotation, scale } = context.transformOf(definition);
    return {
        ...structuredClone(definition.extraFields ?? {}),
        id: definition.id,
        name: definition.title,
        ...(definition.shortName ? { shortName: definition.shortName } : {}),
        type: definition.type,
        ...(definition.description ? { description: definition.description } : {}),
        ...(definition.subsystemId === null ? {} : { subsystemId: definition.subsystemId }),
        enabled: definition.enabled !== false,
        // integration is written only when it is not the default, so other models save exactly as before.
        // settleRings likewise, only when chosen (docs/proposals/algebraicConstraints.md, Settled Updates solved by Newton).
        numerics: {
            substepsPerGlobalStep: definition.substepsPerGlobalStep,
            ...(['semiImplicit', 'verlet'].includes(definition.integration) ? { integration: definition.integration } : {}),
            ...(definition.settleRings !== undefined ? { settleRings: definition.settleRings } : {})
        },
        position,
        // Omitted when at the identity value, like subsystemId above -- keeps a node that was never rotated or scaled
        // serializing exactly as it did before these fields existed, rather than growing every node's JSON with inert
        // zeros and ones.
        ...(rotation.every((angle) => angle === 0) ? {} : { rotation }),
        ...(scale.every((factor) => factor === 1) ? {} : { scale }),
        ...(definition.updates !== undefined ? { updates: definition.updates } : {}),
        ...(definition.updatesLimit !== undefined ? { updatesLimit: definition.updatesLimit } : {}),
        states: definition.states.map((state) => ({
            ...structuredClone(state.extraFields ?? {}),
            // First, where it was written when it was kept among the other fields, so a project saves as it did.
            ...(state.source !== undefined ? { source: structuredClone(state.source) } : {}),
            id: state.id ?? context.newId(),
            name: state.label,
            symbol: state.symbol,
            initialValue: (state.initialValue ?? Number.parseFloat(state.value)) || 0,
            unit: state.unit ?? '',
            // A tunable initial value: a fitting target with bounds, as for a parameter.
            ...(state.tuning ? { tuning: structuredClone(state.tuning) } : {}),
            ...(state.kind !== undefined ? { kind: state.kind } : {}),
            // Written only when false: absent means fixed (stage 7's starts near).
            ...(state.initialValueFixed !== undefined ? { initialValueFixed: state.initialValueFixed } : {}),
            // Written only while it holds something (docs/proposals/integrators.md: a state's absolute tolerance, only when set).
            ...(state.numerics && Object.keys(state.numerics).length ? { numerics: structuredClone(state.numerics) } : {})
        })),
        sourceTerms: (definition.sourceTerms ?? []).map((term) => ({
            ...term,
            // A program's providerApiVersion follows its source (docs/proposals/programSdkV2.md, Versioning).
            ...(term.implementation ? { implementation: withProgramVersion(term.implementation) } : {}),
            parameters: term.parameters ?? [],
            ...(!term.implementation ? { expressionModel: context.sourceTermExpressionModel(definition, term) } : {})
        })),
        // Written only when the node has a reset, so every other node saves exactly as before.
        ...(definition.resets?.length ? { resets: structuredClone(definition.resets) } : {}),
        // Written only when the node has a condition, so every other node saves exactly as before.
        ...(definition.conditions?.length ? { conditions: structuredClone(definition.conditions) } : {}),
        ...(definition.implementation ? { implementation: structuredClone(implementationForFile(withProgramVersion(definition.implementation))) } : {}),
        appearance: {
            ...(definition.importedGeometry
                ? {
                    type: 'mesh',
                    fileName: definition.geometryFileName,
                    color: colorToText(definition.color),
                    mesh: context.serializeGeometry(definition.importedGeometry)
                }
                : {
                    type: 'primitive',
                    shape: definition.shape,
                    color: colorToText(definition.color)
                }),
            ...(definition.appearanceParts ? { parts: structuredClone(definition.appearanceParts) } : {})
        }
    };
}

// `pasted` is a relationship that lands in a different place from where it was saved: it is not in the edge group it
// was copied from, and its waypoints (absolute points on the canvas) would no longer lie along it.
export function relationshipFromDocument(edge, { pasted = false } = {}) {
    return {
        id: edge.id,
        groupId: pasted ? null : edge.groupId ?? null,
        // A member of a relationship array (src/relationshipArrays.mjs), as the app holds one unpacked; a copy pasted is a relationship of its own.
        ...(!pasted && edge.arrayId != null ? { arrayId: edge.arrayId } : {}),
        title: edge.name || t('cards.edge.untitled'),
        description: edge.description ?? '',
        source: edge.source.nodeId,
        sourceStateId: edge.source.stateId ?? null,
        target: edge.target.nodeId,
        targetStateId: edge.target.stateId ?? null,
        directionality: edge.directionality ?? 'directed',
        equation: edge.equation ?? '',
        equationModel: edge.equationModel ?? {
            latex: edge.equation ?? '',
            output: { role: 'target', stateId: edge.target.stateId ?? null },
            bindings: [],
            mathJson: null
        },
        implementation: edge.implementation ?? null,
        parameters: edge.parameters ?? [],
        // Its resets (docs/proposals/resetAtEvent.md, stage 3), kept as the file has them; absent from a relationship with none.
        ...(Array.isArray(edge.resets) && edge.resets.length ? { resets: structuredClone(edge.resets) } : {}),
        // Its conditions (docs/proposals/algebraicConstraints.md), kept as the file has them; absent from a relationship with none.
        ...(Array.isArray(edge.conditions) && edge.conditions.length ? { conditions: structuredClone(edge.conditions) } : {}),
        color: colorToNumber(edge.appearance?.color, '#9c83c4'),
        offset: Number(edge.appearance?.offset) || 0,
        waypoints: !pasted && Array.isArray(edge.appearance?.waypoints) ? edge.appearance.waypoints.map((point) => point.map(Number)) : [],
        deleted: false,
        enabled: edge.enabled !== false,
        ...unknownFields(edge, relationshipDocumentKeys)
    };
}

// A relationship that only holds (conditions and no equation, program or several equations, as a rigid rod) writes no equation model: it
// adds nothing, and the file says so by leaving it out (src/conditions.mjs, relationshipHoldsOnly).
const holdsOnly = (definition) => Array.isArray(definition.conditions) && definition.conditions.length > 0
    && !definition.implementation && !Array.isArray(definition.equationModel?.outputs)
    && !String(definition.equationModel?.latex ?? '').trim() && !String(definition.equation ?? '').trim();

export function relationshipToDocument(definition, context) {
    return {
        ...structuredClone(definition.extraFields ?? {}),
        id: definition.id,
        ...(definition.arrayId == null ? {} : { arrayId: definition.arrayId }),
        ...(definition.groupId == null ? {} : { groupId: definition.groupId }),
        name: definition.title,
        ...(definition.description ? { description: definition.description } : {}),
        source: { nodeId: definition.source, stateId: definition.sourceStateId ?? '' },
        target: { nodeId: definition.target, stateId: definition.targetStateId ?? '' },
        directionality: definition.directionality,
        enabled: definition.enabled !== false,
        equation: definition.equationModel?.latex ?? definition.equation ?? '',
        ...(holdsOnly(definition) ? {} : { equationModel: context.relationshipEquationModel(definition) }),
        ...(definition.implementation ? { implementation: withProgramVersion(definition.implementation) } : {}),
        parameters: definition.parameters ?? [],
        // Written only when the relationship has a reset, so every other relationship saves exactly as before.
        ...(definition.resets?.length ? { resets: structuredClone(definition.resets) } : {}),
        // Written only when the relationship has a condition.
        ...(definition.conditions?.length ? { conditions: structuredClone(definition.conditions) } : {}),
        appearance: {
            color: colorToText(definition.color),
            offset: definition.offset,
            waypoints: definition.waypoints ?? []
        }
    };
}

// A subsystem record (docs/subsystems.md). `terminalPositions` is where the person has put the terminal of each boundary
// crossing inside the subsystem, as `{ edgeId, position }` entries: a list naming the edge in an `...Id` field, so that
// copying renumbers it as it does any reference (docs/designPrinciples.md). A subsystem without it lays its terminals out
// itself. `ports`, written by earlier versions, is read past and not kept: the boundary is derived (subsystemBoundaryCrossings).
const subsystemDocumentKeys = new Set(['id', 'name', 'parentSubsystemId', 'position', 'terminalPositions', 'ports', 'definitionId', 'parameterValues', 'definitionKey', 'updates', 'updatesLimit', 'numerics']);

const isPoint = (value) => Array.isArray(value) && value.length === 3 && value.every((item) => Number.isFinite(Number(item)));

export function subsystemFromDocument(subsystem) {
    const terminalPositions = (Array.isArray(subsystem.terminalPositions) ? subsystem.terminalPositions : [])
        .filter((entry) => Number.isSafeInteger(entry?.edgeId) && entry.edgeId > 0 && isPoint(entry.position))
        .map((entry) => ({ edgeId: entry.edgeId, position: entry.position.map(Number) }));
    return {
        id: subsystem.id,
        name: subsystem.name || t('cards.subsystem.untitled'),
        parentSubsystemId: subsystem.parentSubsystemId ?? null,
        position: isPoint(subsystem.position) ? subsystem.position.map(Number) : [0, 0, 0],
        terminalPositions,
        // A component instance (src/components.mjs): its definition and its exposed-parameter values; or, inside one,
        // the key of the subsystem it was made from.
        ...(subsystem.definitionId != null ? { definitionId: subsystem.definitionId } : {}),
        ...(Array.isArray(subsystem.parameterValues) && subsystem.parameterValues.length ? { parameterValues: structuredClone(subsystem.parameterValues) } : {}),
        ...(subsystem.definitionKey != null ? { definitionKey: subsystem.definitionKey } : {}),
        // Its nodes' Updates settled within the step (docs/proposals/ratesAndUpdates.md, over a subsystem), as a node's are.
        ...(subsystem.updates !== undefined ? { updates: subsystem.updates } : {}),
        ...(subsystem.updatesLimit !== undefined ? { updatesLimit: subsystem.updatesLimit } : {}),
        // Its numerics: `settleRings: "solve"`, its settling nodes' rings solved at once (docs/proposals/algebraicConstraints.md, Settled Updates
        // solved by Newton), written only when chosen.
        ...(subsystem.numerics !== undefined ? { numerics: structuredClone(subsystem.numerics) } : {}),
        deleted: false,
        ...unknownFields(subsystem, subsystemDocumentKeys)
    };
}

// `position` is where the box stands on the canvas now; `crossingEdgeIds`, when given, are the edges crossing the boundary
// now, and a terminal position for any other edge is dropped, since its edge no longer ends at a terminal.
export function subsystemToDocument(definition, { position = definition.position, crossingEdgeIds = null } = {}) {
    const terminalPositions = (definition.terminalPositions ?? [])
        .filter((entry) => !crossingEdgeIds || crossingEdgeIds.has(entry.edgeId))
        .map((entry) => ({ edgeId: entry.edgeId, position: [...entry.position] }));
    return {
        ...structuredClone(definition.extraFields ?? {}),
        id: definition.id,
        name: definition.name,
        parentSubsystemId: definition.parentSubsystemId ?? null,
        position: [...position],
        ...(terminalPositions.length ? { terminalPositions } : {}),
        ...(definition.definitionId != null ? { definitionId: definition.definitionId } : {}),
        ...(definition.parameterValues?.length ? { parameterValues: structuredClone(definition.parameterValues) } : {}),
        ...(definition.definitionKey != null ? { definitionKey: definition.definitionKey } : {}),
        ...(definition.updates !== undefined ? { updates: definition.updates } : {}),
        ...(definition.updatesLimit !== undefined ? { updatesLimit: definition.updatesLimit } : {}),
        ...(definition.numerics && Object.keys(definition.numerics).length ? { numerics: structuredClone(definition.numerics) } : {})
    };
}
