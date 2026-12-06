/* Copyright © 2026 Zenin Easa Panthakkalakath */

// How the app released as v2.3.5 opened a project document: the checks that refuse a file before anything of it is loaded, as that
// release shipped them, so that tests can say what a released app does with a file this version writes (docs/proposals/largerProjects.md,
// The sentinel). Copied from the v2.3.5 tag, unchanged:
//   hydrateProjectDocument, src/renderer/renderer.mjs line 432
//   hydrateSubsystems, src/subsystems.mjs line 11
//   hydrateEdgeGroups, src/edgeGroups.mjs line 110
//   nodeProviderParameterBindings, src/renderer/renderer.mjs line 12065
//   parameterControlError, src/renderer/renderer.mjs line 5350
//   modelSymbolPattern, src/renderer/renderer.mjs line 206
//   validModelEntityId, src/renderer/renderer.mjs line 368
// The codec calls after the checks use this version's codec (src/modelCodec.mjs) as a stand-in: a file the checks refuse never
// reaches them. The rest is a stand-in for the canvas's state and settings, marked below,
// and LocalizedError says the release's own English for its key.

import { nodeFromDocument, relationshipFromDocument, subsystemFromDocument } from '../../../../../src/modelCodec.mjs';

// ---- Stand-ins -----------------------------------------------------------------------------------------------------------------
let nextModelEntityId = 1;
const allocateModelEntityId = () => nextModelEntityId++;
const normalizeExecutionConfiguration = (execution) => execution ?? {};
const defaultRunConfiguration = () => ({ id: allocateModelEntityId(), name: 'Default', globalTimeStep: 0.01, outputInterval: 0.1, execution: {} });
const modelCodecContext = {
    geometryFromDocument: (mesh) => ({ mesh }),
    serializeGeometry: (geometry) => geometry.mesh,
    stateValueText: (value) => ({ text: String(value), exact: true }),
    transformOf: (definition) => ({ position: definition.position, rotation: definition.rotation, scale: definition.scale }),
    newId: () => allocateModelEntityId(),
    sourceTermExpressionModel: (definition, term) => term.expressionModel ?? { latex: term.expression },
    relationshipEquationModel: (definition) => definition.equationModel
};
const releasedEnglish = {
    "projectFile.document.edgeParameterMode": "Parameter mode in “{name}” must be constant or live.",
    "projectFile.document.edgeParameterSymbols": "Parameter symbols in “{name}” must be unique lower camel case identifiers.",
    "projectFile.document.liveRange": "Live range settings in “{name}” are invalid.",
    "projectFile.document.missingFromState": "The relationship “{name}” references a missing state at its from end.",
    "projectFile.document.missingNode": "The relationship “{name}” references a missing node.",
    "projectFile.document.missingShared": "Parameter “{name}” links to a shared parameter that does not exist.",
    "projectFile.document.missingToState": "The relationship “{name}” references a missing state at its to end.",
    "projectFile.document.noArrays": "The project must contain node and relationship arrays.",
    "projectFile.document.noComponentDocument": "Subsystem definition {name} has no component document.",
    "projectFile.document.notDocument": "This is not a supported Konjugate project document.",
    "projectFile.document.ownMissingState": "An equation of “{name}”s own references a missing state symbol.",
    "projectFile.document.ownParameterMode": "A parameter of a nodes own equation must be constant or live.",
    "projectFile.document.ownParameterSymbols": "Parameter symbols of “{name}”s own equations must be unique lower camel case identifiers.",
    "projectFile.document.sharedMode": "Shared parameter “{name}” mode must be constant or live.",
    "projectFile.document.sharedSymbol": "Shared parameter “{name}” needs a lower camel case symbol.",
    "projectFile.document.stateSymbols": "State symbols in “{name}” must be unique lower camel case identifiers.",
    "projectFile.document.unknownDefinition": "Subsystem “{name}” names a definition the project does not have.",
    "cards.edgeGroup.untitled": "Untitled relationship group",
    "cards.edge.untitled": "Untitled relationship"
};
const t = (key, values = {}) => (releasedEnglish[key] ?? key).replace(/\{(\w+)\}/g, (unused, name) => String(values[name] ?? `{${name}}`));
class LocalizedError extends Error {
    constructor(key, values = {}) {
        super(t(key, values));
        this.key = key;
        this.values = values;
    }
}

// ---- As released ---------------------------------------------------------------------------------------------------------------
const modelSymbolPattern = /^[a-z][A-Za-z0-9]*$/;
const validModelEntityId = (value) => Number.isSafeInteger(value) && value > 0;

function hydrateProjectDocument(document) {
    if (document?.format !== 'konjugate' || document.version !== 1) {
        throw new LocalizedError('projectFile.document.notDocument');
    }
    if (!Array.isArray(document.nodes) || !Array.isArray(document.edges)) {
        throw new LocalizedError('projectFile.document.noArrays');
    }
    const ids = new Set();
    const nodeIds = new Set();
    const stateIdsByNode = new Map();
    nextModelEntityId = 1;
    const registerId = (id, message) => {
        if (!validModelEntityId(id) || ids.has(id)) throw new Error(message);
        ids.add(id);
        nextModelEntityId = Math.max(nextModelEntityId, id + 1);
    };
    // Project-level shared parameters: one definition that relationship and source-term parameters
    // link to (sharedParameterId), so a single value or live control drives all of them.
    const sharedParameters = (document.sharedParameters ?? []).map((shared) => {
        registerId(shared.id, 'Every shared parameter must have a unique positive integer id.');
        if (!modelSymbolPattern.test(shared.symbol)) throw new LocalizedError('projectFile.document.sharedSymbol', { name: shared.name ?? shared.id });
        if (!['constant', 'live'].includes(shared.mode)) throw new LocalizedError('projectFile.document.sharedMode', { name: shared.name ?? shared.id });
        return { ...structuredClone(shared), value: Number(shared.value) || 0 };
    });
    document.nodes.forEach((node) => {
        registerId(node.id, 'Every node must have a unique positive integer id.');
        nodeIds.add(node.id);
        const stateIds = new Set();
        const stateSymbols = new Set();
        (node.states ?? []).forEach((state) => {
            registerId(state.id, `Every state in “${node.name ?? node.id}” must have a unique positive integer id.`);
            stateIds.add(state.id);
            if (!modelSymbolPattern.test(state.symbol) || stateSymbols.has(state.symbol)) {
                throw new LocalizedError('projectFile.document.stateSymbols', { name: node.name ?? node.id });
            }
            stateSymbols.add(state.symbol);
        });
        (node.sourceTerms ?? []).forEach((term) => {
            registerId(term.id, `Every equation of “${node.name ?? node.id}”'s own must have a unique positive integer id.`);
            if (!stateSymbols.has(term.state)) {
                throw new LocalizedError('projectFile.document.ownMissingState', { name: node.name ?? node.id });
            }
            const parameterSymbols = new Set();
            (term.parameters ?? []).forEach((parameter) => {
                registerId(parameter.id, `Every parameter of “${node.name ?? node.id}”'s own equations must have a unique positive integer id.`);
                if (!modelSymbolPattern.test(parameter.symbol) || parameterSymbols.has(parameter.symbol)) {
                    throw new LocalizedError('projectFile.document.ownParameterSymbols', { name: node.name ?? node.id });
                }
                if (!['constant', 'live'].includes(parameter.mode)) throw new LocalizedError('projectFile.document.ownParameterMode');
                parameterSymbols.add(parameter.symbol);
            });
        });
        stateIdsByNode.set(node.id, stateIds);
    });
    const subsystems = hydrateSubsystems(document, registerId);
    // Component definitions (src/components.mjs): each a sealed document with ids of its own, so only the entry's id is
    // the project's.
    const subsystemDefinitions = (document.subsystemDefinitions ?? []).map((definition) => {
        registerId(definition.id, 'Every subsystem definition must have a unique positive integer id.');
        if (!definition.document || typeof definition.document !== 'object' || !Array.isArray(definition.document.nodes)) {
            throw new LocalizedError('projectFile.document.noComponentDocument', { name: definition.id });
        }
        return structuredClone(definition);
    });
    subsystems.forEach((subsystem) => {
        if (subsystem.definitionId != null && !subsystemDefinitions.some((definition) => definition.id === subsystem.definitionId)) {
            throw new LocalizedError('projectFile.document.unknownDefinition', { name: subsystem.name });
        }
    });
    // Registered before the edges loop below: a group's shared parameters are registered exactly
    // once here, against the group's own definition, so a member edge's own copy of those same
    // parameter ids (see edgeGroups.mjs) is recognized and skipped rather than rejected as a
    // duplicate.
    const edgeGroups = hydrateEdgeGroups(document, registerId);
    document.edges.forEach((edge) => {
        registerId(edge.id, 'Every relationship must have a unique positive integer id.');
        if (!nodeIds.has(edge.source?.nodeId) || !nodeIds.has(edge.target?.nodeId)) {
            throw new LocalizedError('projectFile.document.missingNode', { name: edge.name ?? edge.id });
        }
        if (edge.source.stateId && !stateIdsByNode.get(edge.source.nodeId)?.has(edge.source.stateId)) {
            throw new LocalizedError('projectFile.document.missingFromState', { name: edge.name ?? edge.id });
        }
        if (edge.target.stateId && !stateIdsByNode.get(edge.target.nodeId)?.has(edge.target.stateId)) {
            throw new LocalizedError('projectFile.document.missingToState', { name: edge.name ?? edge.id });
        }
        if (edge.groupId != null) return;
        const parameterSymbols = new Set();
        (edge.parameters ?? []).forEach((parameter) => {
            registerId(parameter.id, `Every parameter in “${edge.name ?? edge.id}” must have a unique positive integer id.`);
            if (!modelSymbolPattern.test(parameter.symbol) || parameterSymbols.has(parameter.symbol)) {
                throw new LocalizedError('projectFile.document.edgeParameterSymbols', { name: edge.name ?? edge.id });
            }
            if (!['constant', 'live'].includes(parameter.mode)) {
                throw new LocalizedError('projectFile.document.edgeParameterMode', { name: edge.name ?? edge.id });
            }
            if (parameter.mode === 'live' && parameter.control && parameterControlError(Number(parameter.value), {
                minimum: Number(parameter.control.minimum),
                maximum: Number(parameter.control.maximum),
                step: Number(parameter.control.step)
            })) {
                throw new LocalizedError('projectFile.document.liveRange', { name: edge.name ?? edge.id });
            }
            parameterSymbols.add(parameter.symbol);
        });
    });
    (document.runConfigurations ?? []).forEach((configuration) => {
        registerId(configuration.id, 'Every run configuration must have a unique positive integer id.');
    });

    const linkedParameters = [
        ...document.edges.flatMap((edge) => edge.parameters ?? []),
        ...document.nodes.flatMap((node) => (node.sourceTerms ?? []).flatMap((term) => term.parameters ?? [])),
        ...document.nodes.flatMap((node) => nodeProviderParameterBindings(node).map((binding) => ({ ...binding, name: binding.key })))
    ].filter((parameter) => parameter.sharedParameterId !== undefined);
    for (const parameter of linkedParameters) {
        if (!sharedParameters.some((shared) => shared.id === parameter.sharedParameterId)) {
            throw new LocalizedError('projectFile.document.missingShared', { name: parameter.name ?? parameter.id });
        }
    }

    const nodes = document.nodes.map((node) => nodeFromDocument(node, modelCodecContext));
    const relationships = document.edges.map((edge) => relationshipFromDocument(edge));
    const runConfigurations = Array.isArray(document.runConfigurations) && document.runConfigurations.length
        ? document.runConfigurations.map((configuration) => ({
            id: configuration.id ?? allocateModelEntityId(),
            name: configuration.name || 'Untitled',
            globalTimeStep: Number(configuration.globalTimeStep) || 0.01,
            outputInterval: Number(configuration.outputInterval) || 0.1,
            execution: normalizeExecutionConfiguration(configuration.execution),
            // The integration method (docs/proposals/integrators.md), kept as the file says it: absent, Euler node by node.
            ...(configuration.method !== undefined ? { method: configuration.method } : {}),
            ...(configuration.stepsPerGlobalStep !== undefined ? { stepsPerGlobalStep: configuration.stepsPerGlobalStep } : {}),
            ...(configuration.tolerance !== undefined ? { tolerance: structuredClone(configuration.tolerance) } : {}),
            ...(configuration.jacobian !== undefined ? { jacobian: configuration.jacobian } : {}),
            // How long the configuration runs, kept as the file says it (the command line's run length, and the Run dialog's
            // "Run until" when the project opens); never written into a configuration that did not have it.
            ...(configuration.targetTime !== undefined ? { targetTime: configuration.targetTime } : {})
        }))
        : [defaultRunConfiguration()];
    return {
        metadata: { units: document.metadata?.units || 'SI' },
        // Features the model needs that change its numbers, which an engine that does not know one refuses by name (see
        // checkRequiredFeatures in engine/src/wholeModelIntegration.cpp). Kept as the file says them; none is written yet.
        requires: Array.isArray(document.requires) ? [...document.requires] : [],
        runConfigurations,
        activeRunConfigurationId: runConfigurations.some((item) => item.id === document.activeRunConfigurationId)
            ? document.activeRunConfigurationId : runConfigurations[0].id,
        sharedParameters,
        nodes,
        relationships,
        subsystems,
        subsystemDefinitions,
        edgeGroups
    };
}

function hydrateSubsystems(document, registerId) {
    const subsystemIds = new Set();
    const subsystems = (document.subsystems ?? []).map((subsystem) => {
        registerId(subsystem.id, 'Every subsystem must have a unique positive integer id.');
        subsystemIds.add(subsystem.id);
        return subsystemFromDocument(subsystem);
    });
    subsystems.forEach((subsystem) => {
        if (subsystem.parentSubsystemId !== null && !subsystemIds.has(subsystem.parentSubsystemId)) {
            throw new Error(`Subsystem “${subsystem.name}” references a missing parent subsystem.`); // i18n-ignore: the model passed validation before this: a bug if a person ever meets it
        }
    });
    document.nodes.forEach((node) => {
        if (node.subsystemId !== undefined && node.subsystemId !== null && !subsystemIds.has(node.subsystemId)) {
            throw new Error(`Node “${node.name ?? node.id}” references a missing subsystem.`); // i18n-ignore: the model passed validation before this: a bug if a person ever meets it
        }
    });
    return subsystems;
}

function hydrateEdgeGroups(document, registerId) {
    const nodeIds = new Set(document.nodes.map((node) => node.id));
    const groupIds = new Set();
    const groups = (document.edgeGroups ?? []).map((group) => {
        registerId(group.id, 'Every relationship group must have a unique positive integer id.');
        groupIds.add(group.id);
        const memberNodeIds = Array.isArray(group.memberNodeIds) ? group.memberNodeIds.map(Number) : [];
        memberNodeIds.forEach((nodeId) => {
            if (!nodeIds.has(nodeId)) {
                throw new Error(`The relationship group “${group.name ?? group.id}” references a missing node.`); // i18n-ignore: the model passed validation before this: a bug if a person ever meets it
            }
        });
        const parameters = Array.isArray(group.definition?.parameters)
            ? group.definition.parameters.map((parameter) => ({ ...parameter })) : [];
        parameters.forEach((parameter) => {
            registerId(parameter.id, `Every parameter in the relationship group “${group.name ?? group.id}” must have a unique positive integer id.`);
        });
        // Fields this module does not know (a component's `definitionKey` and `subsystemId`, or a newer Konjugate's) are kept.
        const { id: unusedId, name: unusedName, memberNodeIds: unusedMembers, color: unusedColor, definition: unusedDefinition, ...extraFields } = group;
        return {
            ...(Object.keys(extraFields).length ? { extraFields: structuredClone(extraFields) } : {}),
            id: group.id,
            name: group.name || t('cards.edgeGroup.untitled'),
            memberNodeIds,
            // Stored as a parsed integer, matching node/edge `color` fields (see
            // serializeProjectDocument's `#${color.toString(16)...}` round trip) -- not the hex
            // string the document itself uses.
            color: Number.parseInt(String(group.color ?? '#2fb8a4').replace('#', ''), 16),
            deleted: false,
            definition: {
                parameters,
                output: { symbol: group.definition?.output?.symbol ?? '' },
                equation: group.definition?.implementation ? '' : (group.definition?.equation ?? ''),
                implementation: group.definition?.implementation ? { ...group.definition.implementation } : null
            }
        };
    });
    document.edges.forEach((edge) => {
        if (edge.groupId != null && !groupIds.has(edge.groupId)) {
            throw new Error(`The relationship “${edge.name ?? edge.id}” references a missing relationship group.`); // i18n-ignore: the model passed validation before this: a bug if a person ever meets it
        }
    });
    return groups;
}

function nodeProviderParameterBindings(node) {
    return (node.implementation?.bindings ?? []).filter((binding) => binding.kind === 'parameter' && binding.sharedParameterId !== undefined);
}

function parameterControlError(value, control) {
    if (![value, control.minimum, control.maximum, control.step].every(Number.isFinite)) return t('cards.parameter.error.liveFinite');
    if (!(control.minimum < control.maximum)) return t('cards.parameter.error.minimumBelowMaximum');
    if (!(control.step > 0)) return t('cards.parameter.error.stepPositive');
    if (value < control.minimum || value > control.maximum) return t('cards.parameter.error.withinLive');
    return '';
}

export { hydrateProjectDocument };
