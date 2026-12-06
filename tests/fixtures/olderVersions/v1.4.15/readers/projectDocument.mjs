/* Copyright © 2026 Zenin Easa Panthakkalakath */

// How the app released as v1.4.15 opened a project document: the checks that refuse a file before anything of it is loaded, as that
// release shipped them, so that tests can say what a released app does with a file this version writes (docs/proposals/largerProjects.md,
// The sentinel). Copied from the v1.4.15 tag, unchanged:
//   hydrateProjectDocument, src/renderer/renderer.mjs line 341
//   hydrateSubsystems, src/subsystems.mjs line 9
//   hydrateEdgeGroups, src/edgeGroups.mjs line 109
//   nodeProviderParameterBindings, src/renderer/renderer.mjs line 8501
//   parameterControlError, src/renderer/renderer.mjs line 3338
//   modelSymbolPattern, src/renderer/renderer.mjs line 155
//   validModelEntityId, src/renderer/renderer.mjs line 280
// The codec is the one the release shipped (./modelCodec.mjs). The rest is a stand-in for the canvas's state and settings, marked below.

import { nodeFromDocument, relationshipFromDocument, subsystemFromDocument } from './modelCodec.mjs';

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

// ---- As released ---------------------------------------------------------------------------------------------------------------
const modelSymbolPattern = /^[a-z][A-Za-z0-9]*$/;
const validModelEntityId = (value) => Number.isSafeInteger(value) && value > 0;

function hydrateProjectDocument(document) {
    if (document?.format !== 'konjugate' || document.version !== 1) {
        throw new Error('This is not a supported Konjugate project document.');
    }
    if (!Array.isArray(document.nodes) || !Array.isArray(document.edges)) {
        throw new Error('The project must contain node and edge arrays.');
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
        if (!modelSymbolPattern.test(shared.symbol)) throw new Error(`Shared parameter “${shared.name ?? shared.id}” needs a lower camel case symbol.`);
        if (!['constant', 'live'].includes(shared.mode)) throw new Error(`Shared parameter “${shared.name ?? shared.id}” mode must be constant or live.`);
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
                throw new Error(`State symbols in “${node.name ?? node.id}” must be unique lower camel case identifiers.`);
            }
            stateSymbols.add(state.symbol);
        });
        (node.sourceTerms ?? []).forEach((term) => {
            registerId(term.id, `Every source term in “${node.name ?? node.id}” must have a unique positive integer id.`);
            if (!stateSymbols.has(term.state)) {
                throw new Error(`A source term in “${node.name ?? node.id}” references a missing state symbol.`);
            }
            const parameterSymbols = new Set();
            (term.parameters ?? []).forEach((parameter) => {
                registerId(parameter.id, `Every source-term parameter in “${node.name ?? node.id}” must have a unique positive integer id.`);
                if (!modelSymbolPattern.test(parameter.symbol) || parameterSymbols.has(parameter.symbol)) {
                    throw new Error(`Source-term parameter symbols in “${node.name ?? node.id}” must be unique lower camel case identifiers.`);
                }
                if (!['constant', 'live'].includes(parameter.mode)) throw new Error('Source-term parameter mode must be constant or live.');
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
            throw new Error(`Subsystem definition ${definition.id} has no component document.`);
        }
        return structuredClone(definition);
    });
    subsystems.forEach((subsystem) => {
        if (subsystem.definitionId != null && !subsystemDefinitions.some((definition) => definition.id === subsystem.definitionId)) {
            throw new Error(`Subsystem “${subsystem.name}” names a definition the project does not have.`);
        }
    });
    // Registered before the edges loop below: a group's shared parameters are registered exactly
    // once here, against the group's own definition, so a member edge's own copy of those same
    // parameter ids (see edgeGroups.mjs) is recognized and skipped rather than rejected as a
    // duplicate.
    const edgeGroups = hydrateEdgeGroups(document, registerId);
    document.edges.forEach((edge) => {
        registerId(edge.id, 'Every edge must have a unique positive integer id.');
        if (!nodeIds.has(edge.source?.nodeId) || !nodeIds.has(edge.target?.nodeId)) {
            throw new Error(`Edge “${edge.name ?? edge.id}” references a missing node.`);
        }
        if (edge.source.stateId && !stateIdsByNode.get(edge.source.nodeId)?.has(edge.source.stateId)) {
            throw new Error(`Edge “${edge.name ?? edge.id}” references a missing source state.`);
        }
        if (edge.target.stateId && !stateIdsByNode.get(edge.target.nodeId)?.has(edge.target.stateId)) {
            throw new Error(`Edge “${edge.name ?? edge.id}” references a missing target state.`);
        }
        if (edge.groupId != null) return;
        const parameterSymbols = new Set();
        (edge.parameters ?? []).forEach((parameter) => {
            registerId(parameter.id, `Every parameter in “${edge.name ?? edge.id}” must have a unique positive integer id.`);
            if (!modelSymbolPattern.test(parameter.symbol) || parameterSymbols.has(parameter.symbol)) {
                throw new Error(`Parameter symbols in “${edge.name ?? edge.id}” must be unique lower camel case identifiers.`);
            }
            if (!['constant', 'live'].includes(parameter.mode)) {
                throw new Error(`Parameter mode in “${edge.name ?? edge.id}” must be constant or live.`);
            }
            if (parameter.mode === 'live' && parameter.control && parameterControlError(Number(parameter.value), {
                minimum: Number(parameter.control.minimum),
                maximum: Number(parameter.control.maximum),
                step: Number(parameter.control.step)
            })) {
                throw new Error(`Live range settings in “${edge.name ?? edge.id}” are invalid.`);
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
            throw new Error(`Parameter “${parameter.name ?? parameter.id}” links to a shared parameter that does not exist.`);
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
            execution: normalizeExecutionConfiguration(configuration.execution)
        }))
        : [defaultRunConfiguration()];
    return {
        metadata: { units: document.metadata?.units || 'SI' },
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
            throw new Error(`Subsystem “${subsystem.name}” references a missing parent subsystem.`);
        }
    });
    document.nodes.forEach((node) => {
        if (node.subsystemId !== undefined && node.subsystemId !== null && !subsystemIds.has(node.subsystemId)) {
            throw new Error(`Node “${node.name ?? node.id}” references a missing subsystem.`);
        }
    });
    return subsystems;
}

function hydrateEdgeGroups(document, registerId) {
    const nodeIds = new Set(document.nodes.map((node) => node.id));
    const groupIds = new Set();
    const groups = (document.edgeGroups ?? []).map((group) => {
        registerId(group.id, 'Every edge group must have a unique positive integer id.');
        groupIds.add(group.id);
        const memberNodeIds = Array.isArray(group.memberNodeIds) ? group.memberNodeIds.map(Number) : [];
        memberNodeIds.forEach((nodeId) => {
            if (!nodeIds.has(nodeId)) {
                throw new Error(`Edge group “${group.name ?? group.id}” references a missing node.`);
            }
        });
        const parameters = Array.isArray(group.definition?.parameters)
            ? group.definition.parameters.map((parameter) => ({ ...parameter })) : [];
        parameters.forEach((parameter) => {
            registerId(parameter.id, `Every parameter in edge group “${group.name ?? group.id}” must have a unique positive integer id.`);
        });
        // Fields this module does not know (a component's `definitionKey` and `subsystemId`, or a newer Konjugate's) are kept.
        const { id: unusedId, name: unusedName, memberNodeIds: unusedMembers, color: unusedColor, definition: unusedDefinition, ...extraFields } = group;
        return {
            ...(Object.keys(extraFields).length ? { extraFields: structuredClone(extraFields) } : {}),
            id: group.id,
            name: group.name || 'Untitled edge group',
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
            throw new Error(`Edge “${edge.name ?? edge.id}” references a missing edge group.`);
        }
    });
    return groups;
}

function nodeProviderParameterBindings(node) {
    return (node.implementation?.bindings ?? []).filter((binding) => binding.kind === 'parameter' && binding.sharedParameterId !== undefined);
}

function parameterControlError(value, control) {
    if (![value, control.minimum, control.maximum, control.step].every(Number.isFinite)) return 'Value and live range settings must be finite numbers.';
    if (!(control.minimum < control.maximum)) return 'Minimum must be less than maximum.';
    if (!(control.step > 0)) return 'Step must be greater than zero.';
    if (value < control.minimum || value > control.maximum) return 'The initial value must be within the live range.';
    return '';
}

export { hydrateProjectDocument };
