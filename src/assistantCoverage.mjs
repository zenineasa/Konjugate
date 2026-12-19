/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The assistant's coverage (docs/proposals/assistantDriftCheck.md): every field a project can hold, labelled for the model
// assistant and the MCP server as one it makes, one it reads, or one it leaves alone. tests/assistantCoverage.test.mjs holds the
// list against the shipped examples and benchmarks, docs/projectSchema.md, the operation schema, the model context, what the
// model is told and the evaluation cases, so a feature cannot ship without the assistant's part being decided.
//
// Each entry names fields by their path in the project document, `[]` standing for any item of an array: `fields` each name one
// field alone, and `paths` each name a field and everything beneath it, for what is one thing however it is spelled inside (an
// equation's model, an imported shape, the twin's setup). The entry with the longest path that covers a field is the one that
// answers for it, so a part of a feature the assistant treats differently is an entry of its own. An entry the assistant makes or
// reads lists its fields one by one, beneath an entity such as a node or a state, so a field added to it later has no entry
// until someone decides, and the test fails. An entry gives:
// - label: 'makes' (an operation creates or changes it), 'reads' (it is in the model context, but changed only in the app) or
//   'leaves' (neither);
// - operations: for makes, the operations that create, change or remove it;
// - context: where summarizeDocumentForAssistant puts it, a path in the model context; a field made but not read has none;
// - rule: for makes and reads, what the model is told about it: a passage the assembled instructions hold, or 'schema' when the
//   operation schema's own fields say all there is;
// - why: for leaves, one line;
// - where: for reads and leaves a person changes, where in the app they do it.
// In English: it is told to a model, which reads English.

// i18n-ignore-start: told to the model, which reads English

// A parameter's own fields, wherever the parameter is (its live range, fitting bounds and typeset symbol are entries of their own).
const parameterFields = (parameters) => [parameters, ...['id', 'name', 'symbol', 'value', 'unit', 'mode', 'sharedParameterId'].map((field) => `${parameters}[].${field}`)];
// A reset's own fields (docs/projectSchema.md, Resets at events), and what is one thing however it is spelled inside: its condition,
// its value and what they read.
const resetFields = (resets) => [resets, ...['id', 'state', 'stateId', 'fires'].map((field) => `${resets}[].${field}`)];
const resetPaths = (resets) => ['when', 'value', 'bindings'].map((field) => `${resets}[].${field}`);
const ruleOfResets = 'A reset gives a Rate state a new value at the instant a condition becomes true';
const ruleOfEdges = 'A relationship equation (setEdgeEquation) may only reference';
const ruleOfTerms = 'A local source-term equation (addSourceTerm) may only reference';

export const assistantCoverage = Object.freeze([
    // The file itself.
    { id: 'format', paths: ['format', 'version'], label: 'leaves', why: 'what the file is, written by the app' },
    { id: 'copyright', paths: ['copyright'], label: 'leaves', why: 'a legacy notice, read only as ownership' },
    { id: 'units', paths: ['metadata.units'], label: 'reads', context: 'units', where: 'nowhere: Konjugate works in SI' },
    { id: 'projectName', paths: ['metadata.projectName'], label: 'leaves', why: 'the file\'s own name', where: 'the name the file is saved under' },
    { id: 'requires', paths: ['requires'], label: 'leaves', why: 'written by the app from the features the model uses' },
    { id: 'ownership', paths: ['ownership'], label: 'leaves', why: 'a person\'s own notice about who made the project', where: 'Owner, copyright and license' },
    { id: 'intendedGrowth', paths: ['intendedGrowth'], label: 'leaves', why: 'a person\'s judgement that growth in a run is meant', where: 'the growth warning › Mark as intended' },
    { id: 'addonData', paths: ['addonData'], label: 'leaves', why: 'an add-on\'s own data' },
    { id: 'python', paths: ['python'], label: 'leaves', why: 'the packages a program imports, found by the app', where: 'Settings › Python packages' },
    { id: 'layout', paths: ['layout'], label: 'leaves', why: 'how the app\'s panels were arranged' },
    { id: 'resultComponents', paths: ['resultComponents'], label: 'leaves', why: 'written with saved results' },

    // Nodes.
    {
        id: 'nodes', fields: ['nodes', 'nodes[].id', 'nodes[].name', 'nodes[].type', 'nodes[].enabled'], label: 'makes',
        operations: ['addNode', 'updateNode', 'removeEntity'], context: 'nodes[].name', rule: 'schema'
    },
    { id: 'nodeDescription', paths: ['nodes[].description'], label: 'leaves', why: 'a person\'s note about the node', where: 'the node\'s card › Details › Description' },
    { id: 'shortName', paths: ['nodes[].shortName'], label: 'leaves', why: 'not yet decided', where: 'the node\'s card › Details' },
    { id: 'nodeShape', paths: ['nodes[].appearance'], label: 'makes', operations: ['addNode', 'updateNode'], rule: 'schema' },
    {
        id: 'importedShape', paths: ['nodes[].appearance.mesh', 'nodes[].appearance.parts', 'nodes[].appearance.fileName'], label: 'leaves',
        why: 'an imported 3-D shape, too large to send', where: 'the node\'s card › shape › Shape library'
    },
    { id: 'nodePosition', paths: ['nodes[].position'], label: 'makes', operations: ['addNode'] },
    { id: 'nodeTurn', paths: ['nodes[].rotation', 'nodes[].scale'], label: 'leaves', why: 'how the node is drawn on the canvas', where: 'the canvas' },
    { id: 'nodeSubsteps', fields: ['nodes[].numerics', 'nodes[].numerics.substepsPerGlobalStep'], label: 'makes', operations: ['updateNode'], rule: 'schema' },
    { id: 'nodeIntegration', paths: ['nodes[].numerics.integration'], label: 'leaves', why: 'not yet: stage 4 of the drift check', where: 'the node\'s card › Numerics › Integration' },
    {
        id: 'states', fields: ['nodes[].states', 'nodes[].states[].id', 'nodes[].states[].name', 'nodes[].states[].symbol', 'nodes[].states[].initialValue', 'nodes[].states[].unit'], label: 'makes', operations: ['addState', 'updateState', 'removeEntity'], context: 'nodes[].states[].symbol',
        rule: 'Declare every state and every edge parameter an equation will use before the operation that writes the equation'
    },
    { id: 'stateKind', fields: ['nodes[].states[].kind'], label: 'makes', operations: ['addState', 'updateState'], context: 'nodes[].states[].kind', rule: 'To make an Update: addState with "stateKind": "update"' },
    { id: 'displaySymbol', paths: ['nodes[].states[].displaySymbol'], label: 'leaves', why: 'how a symbol is typeset; equations use the symbol', where: 'the state\'s card › display symbol' },
    { id: 'stateTolerance', paths: ['nodes[].states[].numerics'], label: 'leaves', why: 'not yet: stage 4 of the drift check', where: 'the node\'s card › Numerics › Absolute tolerance' },
    { id: 'nodeUpdates', fields: ['nodes[].updates', 'nodes[].updatesLimit'], label: 'makes', operations: ['updateNode'], context: 'nodes[].updates', rule: 'updateNode with "updates": "settle" works the node\'s Updates out in order within the step' },
    {
        id: 'sourceTerms', fields: ['nodes[].sourceTerms', 'nodes[].sourceTerms[].id', 'nodes[].sourceTerms[].state', 'nodes[].sourceTerms[].expression', 'nodes[].sourceTerms[].setsValue'],
        paths: ['nodes[].sourceTerms[].expressionModel'], label: 'makes', operations: ['addSourceTerm', 'removeEntity'], context: 'nodes[].sourceTerms[].equation',
        rule: ruleOfTerms
    },
    { id: 'termParameters', fields: parameterFields('nodes[].sourceTerms[].parameters'), label: 'makes', operations: ['addSourceTerm', 'updateParameter', 'removeEntity'], context: 'nodes[].sourceTerms[].parameters[].value', rule: ruleOfTerms },
    { id: 'termProgram', paths: ['nodes[].sourceTerms[].implementation'], label: 'reads', context: 'nodes[].sourceTerms[].program', where: 'the source term\'s card › Edit program' },
    { id: 'nodeProgram', paths: ['nodes[].implementation'], label: 'leaves', why: 'not yet: stage 5 of the drift check', where: 'the node\'s card › Edit program, or Add › FMU…' },
    {
        id: 'nodeResets', fields: resetFields('nodes[].resets'), paths: resetPaths('nodes[].resets'), label: 'makes', operations: ['addReset', 'updateReset', 'removeEntity'],
        context: 'nodes[].resets[].when', rule: ruleOfResets
    },
    {
        id: 'nodeResetParameters', fields: parameterFields('nodes[].resets[].parameters').filter((field) => !field.endsWith('sharedParameterId')), label: 'makes',
        operations: ['addReset', 'updateParameter', 'removeEntity'], context: 'nodes[].resets[].parameters[].value', rule: ruleOfResets
    },
    { id: 'subsystemOfNode', paths: ['nodes[].subsystemId'], label: 'leaves', why: 'not yet: stage 3 of the drift check', where: 'Create subsystem' },

    // Relationships.
    {
        id: 'edges', fields: ['edges', 'edges[].id', 'edges[].name', 'edges[].directionality', 'edges[].enabled'], paths: ['edges[].source', 'edges[].target'], label: 'makes',
        operations: ['addEdge', 'updateEdge', 'removeEntity'], context: 'edges[].sourceNodeId',
        rule: 'MODEL CONTEXT gives each relationship\'s equation, the state it writes (outputStateId) and its parameters'
    },
    { id: 'edgeDescription', paths: ['edges[].description'], label: 'leaves', why: 'a person\'s note about the relationship', where: 'the relationship\'s card › Details › Description' },
    { id: 'edgeLook', paths: ['edges[].appearance', 'edges[].color'], label: 'leaves', why: 'how the relationship is drawn on the canvas', where: 'the relationship\'s card' },
    { id: 'arraySentinel', paths: ['edges[].sentinel'], label: 'leaves', why: 'marks the place of a relationship array\'s members, written by the app' },
    { id: 'edgeEquation', paths: ['edges[].equation', 'edges[].equationModel'], label: 'makes', operations: ['setEdgeEquation'], context: 'edges[].equation', rule: ruleOfEdges },
    {
        id: 'edgeEquations', paths: ['edges[].equationModel.outputs', 'edges[].equationModel.definitions'], label: 'reads', context: 'edges[].equations',
        rule: 'A relationship with equations (in place of one equation) sets several states', where: 'the relationship\'s card › Add an equation'
    },
    { id: 'edgeParameters', fields: parameterFields('edges[].parameters'), label: 'makes', operations: ['addParameter', 'updateParameter', 'removeEntity'], context: 'edges[].parameters[].value', rule: 'change a value with updateParameter on that parameter\'s id' },
    { id: 'edgeProgram', paths: ['edges[].implementation', 'edges[].equationModel.implementation'], label: 'reads', context: 'edges[].program', where: 'the relationship\'s card › Edit program' },
    {
        id: 'edgeResets', fields: [...resetFields('edges[].resets'), 'edges[].resets[].role'], paths: resetPaths('edges[].resets'), label: 'makes',
        operations: ['addReset', 'updateReset', 'removeEntity'], context: 'edges[].resets[].when', rule: ruleOfResets
    },

    // A parameter's live range and fitting bounds, wherever the parameter is.
    ...['edges[].parameters[]', 'nodes[].sourceTerms[].parameters[]', 'sharedParameters[]', 'nodes[].resets[].parameters[]', 'edges[].resets[].parameters[]', 'relationshipArrays[].definition.parameters[]']
        .flatMap((parameter) => [
            { id: `${parameter}control`, paths: [`${parameter}.control`], label: 'leaves', why: 'the live range a person moves it in', where: 'the parameter\'s card › Live minimum and maximum' },
            { id: `${parameter}tuning`, paths: [`${parameter}.tuning`], label: 'leaves', why: 'the bounds a person fits it within', where: 'Parameter tuning' },
            { id: `${parameter}displaySymbol`, paths: [`${parameter}.displaySymbol`], label: 'leaves', why: 'how a symbol is typeset; equations use the symbol', where: 'the parameter\'s card › display symbol' }
        ]),

    // Shared parameters.
    {
        id: 'sharedParameters', fields: parameterFields('sharedParameters').filter((field) => !field.endsWith('sharedParameterId')), label: 'makes', operations: ['addSharedParameter', 'updateParameter', 'removeEntity'], context: 'sharedParameters[].value',
        rule: 'One value used by several equations is a shared parameter'
    },
    { id: 'schedule', paths: ['sharedParameters[].schedule'], label: 'leaves', why: 'not yet: stage 4 of the drift check', where: 'the shared parameter\'s card › Schedule' },

    // Relationship arrays (docs/relationshipArrays.md).
    {
        id: 'relationshipArrays', fields: ['relationshipArrays', 'relationshipArrays[].id', 'relationshipArrays[].name', 'relationshipArrays[].definition',
            'relationshipArrays[].definition.directionality', 'relationshipArrays[].definition.enabled', 'relationshipArrays[].definition.equation'],
        paths: ['relationshipArrays[].memberIds', 'relationshipArrays[].members', 'relationshipArrays[].definition.equationModel', 'relationshipArrays[].definition.source', 'relationshipArrays[].definition.target'], label: 'reads', context: 'relationshipArrays[].memberIds',
        rule: 'MODEL CONTEXT\'s relationshipArrays are each one relationship written once for many pairs of nodes', where: 'a relationship\'s right-click menu › Store as one array'
    },
    {
        id: 'arrayParameters', fields: parameterFields('relationshipArrays[].definition.parameters').filter((field) => !field.endsWith('sharedParameterId')), paths: ['relationshipArrays[].perMember'], label: 'makes', operations: ['updateArrayParameter'],
        context: 'relationshipArrays[].parameters', rule: 'change a parameter for every member with updateArrayParameter'
    },
    { id: 'arrayLook', paths: ['relationshipArrays[].definition.appearance'], label: 'leaves', why: 'how the array\'s relationships are drawn on the canvas', where: 'the array\'s card' },
    { id: 'arrayResets', paths: ['relationshipArrays[].definition.resets'], label: 'reads', context: 'relationshipArrays[].resets', rule: ruleOfResets, where: 'the array\'s card › Resets' },
    { id: 'arrayDetached', paths: ['relationshipArrays[].detached'], label: 'reads', context: 'relationshipArrays[].detached', where: 'the member\'s card', rule: 'MODEL CONTEXT\'s relationshipArrays are each one relationship written once for many pairs of nodes' },
    { id: 'edgeGroups', paths: ['edgeGroups'], label: 'leaves', why: 'not yet decided', where: 'the edge group\'s card' },

    // Subsystems and components (docs/subsystems.md).
    { id: 'subsystems', paths: ['subsystems', 'subsystemDefinitions', 'component'], label: 'leaves', why: 'not yet: stage 3 of the drift check', where: 'Component library, or Create subsystem' },

    // Running.
    { id: 'runConfigurations', paths: ['runConfigurations', 'activeRunConfigurationId'], label: 'leaves', why: 'not yet: stage 4 of the drift check', where: 'Run settings' },
    { id: 'tuningSetup', paths: ['tuningSetup'], label: 'leaves', why: 'what Parameter tuning was last run with', where: 'Parameter tuning' },

    // The live twin.
    { id: 'twin', paths: ['twin'], label: 'leaves', why: 'the twin\'s connection to a device or file', where: 'Live twin' },
    { id: 'scenarios', paths: ['scenarios'], label: 'leaves', why: 'not yet: stage 4 of the drift check', where: 'Live twin › Scenarios' }
]);

// What the checks still find, named so that each is cleared by the stage that closes it and cannot quietly return: an entry
// labelled makes or reads that the model is not told about, an operation no evaluation case tries, and a rule the MCP server
// does not serve.
export const assistantCoverageGaps = Object.freeze({
    told: Object.freeze(['units', 'nodePosition', 'termProgram', 'edgeProgram']),
    tried: Object.freeze(['updateArrayParameter']),
    served: Object.freeze(['edges', 'edgeEquations', 'edgeParameters', 'relationshipArrays', 'arrayParameters', 'arrayDetached'])
});
// i18n-ignore-end

// The entry that answers for a field: the one that names it, or whose path covering it is longest.
export function coverageEntryOf(path, entries = assistantCoverage) {
    let found = null;
    let length = -1;
    for (const entry of entries) {
        for (const field of entry.fields ?? []) {
            if (path === field && field.length > length) {
                found = entry;
                length = field.length;
            }
        }
        for (const prefix of entry.paths ?? []) {
            if ((path === prefix || path.startsWith(`${prefix}.`) || path.startsWith(`${prefix}[]`)) && prefix.length > length) {
                found = entry;
                length = prefix.length;
            }
        }
    }
    return found;
}
