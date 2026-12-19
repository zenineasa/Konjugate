/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The drift check (docs/proposals/assistantDriftCheck.md): src/assistantCoverage.mjs held against the shipped projects, the project
// document's description, the operation schema, the model context, what the model is told, the evaluation cases and the MCP
// server. None of it calls a model.

import assert from 'node:assert/strict';
import { globSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { assistantCoverage, assistantCoverageGaps, assistantRules, assistantRulesFor, assistantRulesText, assistantRuleText, coverageEntryOf } from '../src/assistantCoverage.mjs';
import { applyAssistantProposal, summarizeDocumentForAssistant } from '../src/assistantOperations.mjs';
import { assistantInstructions } from '../src/aiRemoteProviders.mjs';
import { createTools } from '../src/mcpServer/tools.mjs';
import { decodeProjectBundle } from '../src/projectFile.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const schemaPath = join(root, 'schemas', 'assistantOperations.schema.json');
const schema = JSON.parse(await readFile(schemaPath, 'utf8'));

// Every project shipped with the app, as the codec opens it.
const corpus = [];
for (const file of [...globSync('examples/**/*.kjt', { cwd: root }), ...globSync('benchmarks/**/*.kjt', { cwd: root })].sort()) {
    const { content } = await decodeProjectBundle(await readFile(join(root, file)));
    corpus.push({ file, document: typeof content === 'string' ? JSON.parse(content) : content });
}

// Each field of a document as [path, value], `[]` for any item of an array; an array is a field too (its length), so taking
// an item away shows.
function fields(value, path = '', out = []) {
    if (Array.isArray(value)) {
        if (path) out.push([path, `length ${value.length}`]);
        for (const item of value) fields(item, `${path}[]`, out);
    } else if (value && typeof value === 'object') {
        if (path) out.push([path, '{}']);
        for (const [key, child] of Object.entries(value)) fields(child, path ? `${path}.${key}` : key, out);
    } else if (path) {
        out.push([path, value]);
    }
    return out;
}
// An object holding fields is not a field itself: its fields are.
const pathsOf = (document) => new Set(fields(document).filter(([path, value]) => value !== '{}' && !path.endsWith('[]')).map(([path]) => path));

// Every value at a path of the model context, `[]` reaching into each item of an array.
function valuesAt(value, path) {
    const [head, ...rest] = path.split('.');
    const many = head.endsWith('[]');
    const key = many ? head.slice(0, -2) : head;
    const next = value?.[key];
    if (next === undefined || next === null) return [];
    const items = many ? (Array.isArray(next) ? next : []) : [next];
    return rest.length ? items.flatMap((item) => valuesAt(item, rest.join('.'))) : items;
}

// The entry of a path, worked out once: a large project repeats the same few paths many times.
const entries = new Map();
const entryOf = (path) => entries.get(path) ?? entries.set(path, coverageEntryOf(path)).get(path);

const byId = new Map(assistantCoverage.map((entry) => [entry.id, entry]));
const told = (entry) => entry.label === 'makes' || entry.label === 'reads';

test('the list is well formed: one label each, what each label needs, no path twice', () => {
    const seen = new Map();
    for (const entry of assistantCoverage) {
        assert.ok(['makes', 'reads', 'leaves'].includes(entry.label), `${entry.id}: label ${entry.label}`);
        assert.equal(byId.get(entry.id), entry, `${entry.id} is used twice`);
        if (entry.label === 'makes') assert.ok(entry.operations?.length, `${entry.id} makes, with no operation`);
        else assert.equal(entry.operations, undefined, `${entry.id} names operations but does not make`);
        if (entry.label === 'reads') assert.ok(entry.context && entry.topic, `${entry.id} reads: it needs context and a topic, which says where the app changes it`);
        if (entry.label === 'leaves') assert.ok(entry.why && !entry.context && !entry.rule, `${entry.id} leaves: it needs why, and no context or rule`);
        for (const operation of entry.operations ?? []) assert.ok(schema.$defs[operation]?.properties?.kind, `${entry.id}: no operation ${operation} in the schema`);
        assert.ok((entry.fields ?? []).length + (entry.paths ?? []).length > 0, `${entry.id} names no field`);
        for (const path of [...(entry.fields ?? []), ...(entry.paths ?? [])]) {
            assert.ok(!seen.has(path), `${path} is in ${seen.get(path)} and ${entry.id}`);
            seen.set(path, entry.id);
        }
    }
});

test('a field added later to an entity the assistant makes or reads has no entry until someone decides', () => {
    for (const path of ['nodes[].later', 'nodes[].states[].later', 'nodes[].sourceTerms[].later', 'nodes[].sourceTerms[].parameters[].later', 'edges[].later',
        'edges[].parameters[].later', 'sharedParameters[].later', 'relationshipArrays[].later', 'relationshipArrays[].definition.parameters[].later', 'later']) {
        assert.equal(coverageEntryOf(path), null, `${path} is answered for by ${coverageEntryOf(path)?.id}`);
    }
});

test('check 1: every field of every shipped project has an entry', () => {
    const missing = new Map();
    for (const { file, document } of corpus) {
        for (const path of pathsOf(document)) if (!entryOf(path) && !missing.has(path)) missing.set(path, file);
    }
    assert.ok(corpus.length > 50, `only ${corpus.length} projects were read`);
    assert.deepEqual([...missing].map(([path, file]) => `${path} (${file})`), [], 'Give each field an entry in src/assistantCoverage.mjs: makes, reads or leaves.');
});

test('check 2: every field docs/projectSchema.md defines has an entry', async () => {
    const text = await readFile(join(root, 'docs', 'projectSchema.md'), 'utf8');
    const names = (passage) => [...passage.matchAll(/`([A-Za-z][A-Za-z0-9_]*)`/g)].map((match) => match[1]);
    // The top-level fields: the list at the top, and the paragraphs that each describe one.
    const topLevel = new Set([
        ...[...text.matchAll(/^- `([A-Za-z][A-Za-z0-9_.]*)`:/gm)].map((match) => match[1]).filter((name) => text.indexOf(`- \`${name}\`:`) < text.indexOf('\n\n', text.indexOf('- `format`'))),
        ...[...text.matchAll(/^`([A-Za-z]+)` \(optional top-level/gm)].map((match) => match[1])
    ]);
    const paragraph = (start) => text.slice(text.indexOf(start), text.indexOf('\n', text.indexOf(start)));
    // A node's, a relationship's and a parameter's own fields, as their paragraphs list them (the sentences naming them, not
    // the examples). The counts below are what the description held when this was written: a reading that finds fewer has
    // lost some, and one that finds more is fine.
    const nodeFields = names(paragraph('A node contains').split(' A node\'s `appearance`')[0]);
    const edgeFields = names(paragraph('An edge contains'));
    const parameterFields = names(paragraph('Each entry in an edge\'s `parameters`').split(' Two further fields')[0]).filter((name) => name !== 'angularVelocity' && name !== 'parameters');
    const wanted = [...topLevel, ...nodeFields.map((name) => `nodes[].${name}`), ...edgeFields.map((name) => `edges[].${name}`), ...parameterFields.map((name) => `edges[].parameters[].${name}`)];
    assert.ok(topLevel.size >= 21 && nodeFields.length >= 13 && edgeFields.length >= 5 && parameterFields.length >= 9, 'the description of the project document has changed shape: update how this check reads it');
    assert.deepEqual(wanted.filter((path) => !coverageEntryOf(path)), [], 'Give each field an entry in src/assistantCoverage.mjs: makes, reads or leaves.');
});

// One operation at a time, each applied to the model the ones before it made, recording which entries' fields it changed.
const changedBy = new Map();
const snapshots = [];
function record(kind, before, after) {
    const print = (document) => {
        const out = new Map();
        for (const [path, value] of fields(document)) {
            const entry = entryOf(path);
            if (entry) out.set(entry.id, `${out.get(entry.id) ?? ''}|${path}=${JSON.stringify(value)}`);
        }
        return out;
    };
    const [was, is] = [print(before), print(after)];
    for (const id of new Set([...was.keys(), ...is.keys()])) {
        if (was.get(id) !== is.get(id)) changedBy.set(`${id} ${kind}`, true);
    }
}
let nextId = 1;
let model = { format: 'konjugate', version: 1, metadata: { units: 'SI' }, runConfigurations: [], nodes: [], edges: [] };
const apply = (operation, options = { idFactory: () => nextId++ }) => {
    const { document } = applyAssistantProposal(model, { proposalVersion: 1, operations: [operation] }, options);
    record(operation.kind, model, document);
    model = document;
};
const node = (name) => model.nodes.find((item) => item.name === name);
const state = (nodeName, symbol) => node(nodeName).states.find((item) => item.symbol === symbol);
const edge = (name) => model.edges.find((item) => item.name === name);
const parameter = (owner, symbol) => owner.parameters.find((item) => item.symbol === symbol);
apply({ kind: 'addNode', ref: 'tank', name: 'Tank', type: 'Vessel', shape: 'cylinder', color: '#336699', position: [0, 0, 0] });
apply({ kind: 'addState', ref: 'level', nodeRef: node('Tank').id, name: 'Level', symbol: 'level', initialValue: 2, unit: 'm' });
apply({ kind: 'addState', ref: 'count', nodeRef: node('Tank').id, name: 'Count', symbol: 'count', initialValue: 0, stateKind: 'update' });
apply({ kind: 'addNode', ref: 'pipe', name: 'Pipe' });
apply({ kind: 'addState', ref: 'flow', nodeRef: node('Pipe').id, name: 'Flow', symbol: 'flow', initialValue: 0, unit: 'm3/s' });
apply({ kind: 'addSourceTerm', ref: 'drain', nodeRef: node('Tank').id, outputStateRef: state('Tank', 'level').id, latex: '-\\mathrm{k}\\cdot\\mathrm{level}', parameters: [{ name: 'Drain rate', symbol: 'k', value: 0.1, unit: '1/s' }] });
apply({ kind: 'addSharedParameter', ref: 'gravity', name: 'Gravity', symbol: 'g', value: 9.81, unit: 'm/s^2' });
apply({ kind: 'addSharedParameter', ref: 'spareShared', name: 'Spare', symbol: 'spare', value: 1 });
apply({ kind: 'addEdge', ref: 'outflow', name: 'Outflow', sourceNodeRef: node('Tank').id, targetNodeRef: node('Pipe').id, directionality: 'directed' });
apply({ kind: 'addParameter', ref: 'c', edgeRef: edge('Outflow').id, name: 'Coefficient', symbol: 'c', value: 0.5 });
apply({ kind: 'addParameter', ref: 'spareParameter', edgeRef: edge('Outflow').id, name: 'Spare', symbol: 'spare', value: 1 });
apply({ kind: 'setEdgeEquation', edgeRef: edge('Outflow').id, outputStateRef: state('Pipe', 'flow').id, latex: '\\mathrm{c}\\cdot\\mathrm{sourceLevel}' });
apply({ kind: 'updateNode', nodeRef: node('Tank').id, name: 'Main tank', type: 'Tank', shape: 'box', color: '#993366', substepsPerGlobalStep: 2, updates: 'settle', updatesLimit: 50, enabled: true });
apply({ kind: 'updateState', stateRef: state('Main tank', 'level').id, name: 'Water level', initialValue: 3, unit: 'cm' });
apply({ kind: 'updateEdge', edgeRef: edge('Outflow').id, name: 'Drain', directionality: 'bidirectional', enabled: false });
apply({ kind: 'updateParameter', parameterRef: parameter(edge('Drain'), 'c').id, value: 0.7 });
apply({ kind: 'updateParameter', parameterRef: parameter(node('Main tank').sourceTerms[0], 'k').id, value: 0.2 });
apply({ kind: 'updateParameter', parameterRef: model.sharedParameters.find((item) => item.symbol === 'g').id, value: 9.8 });
// Running: a node's integration, a state's own tolerance, a schedule, and the run settings.
apply({ kind: 'updateNode', nodeRef: node('Main tank').id, integration: 'semiImplicit' });
apply({ kind: 'updateState', stateRef: state('Main tank', 'level').id, absoluteTolerance: 1e-6 });
apply({ kind: 'addSharedParameter', ref: 'inflow', name: 'Inflow', symbol: 'inflow', value: 0, unit: 'm3/s', schedule: { interpolation: 'hold', samples: [[0, 0], [60, 0.2]] } });
apply({ kind: 'updateParameter', parameterRef: model.sharedParameters.find((item) => item.symbol === 'g').id, schedule: { interpolation: 'linear', samples: [[0, 9.8], [10, 9.7]] } });
apply({ kind: 'updateRun', globalTimeStep: 0.05, outputInterval: 0.5, method: 'rodas4', tolerance: { relative: 1e-7 }, jacobian: 'check', targetTime: 120 });
snapshots.push(structuredClone(model));
apply({ kind: 'updateParameter', parameterRef: model.sharedParameters.find((item) => item.symbol === 'g').id, schedule: null });
apply({ kind: 'addReset', ref: 'refill', stateRef: state('Main tank', 'level').id, when: '\\mathrm{level} < 1', value: '\\mathrm{level} + \\mathrm{topUp}', parameters: [{ name: 'Top-up', symbol: 'topUp', value: 5, unit: 'cm' }] });
apply({ kind: 'addReset', ref: 'stop', edgeRef: edge('Drain').id, stateRef: state('Pipe', 'flow').id, when: '\\mathrm{sourceLevel} \\searrow 0.5', value: '0' });
apply({ kind: 'updateReset', resetRef: node('Main tank').resets[0].id, when: '\\mathrm{level} < 1.5' });
apply({ kind: 'updateReset', resetRef: edge('Drain').resets[0].id, value: '\\mathrm{targetFlow} \\cdot 0.5' });
apply({ kind: 'updateParameter', parameterRef: node('Main tank').resets[0].parameters[0].id, value: 6 });
snapshots.push(structuredClone(model));
apply({ kind: 'removeEntity', entityRef: node('Main tank').resets[0].parameters[0].id });
apply({ kind: 'removeEntity', entityRef: node('Main tank').resets[0].id });
apply({ kind: 'removeEntity', entityRef: edge('Drain').resets[0].id });
apply({ kind: 'updateState', stateRef: state('Main tank', 'count').id, stateKind: 'rate' });
apply({ kind: 'removeEntity', entityRef: node('Main tank').sourceTerms[0].id });
apply({ kind: 'removeEntity', entityRef: parameter(edge('Drain'), 'spare').id });
apply({ kind: 'removeEntity', entityRef: model.sharedParameters.find((item) => item.symbol === 'spare').id });
apply({ kind: 'removeEntity', entityRef: state('Main tank', 'count').id });
apply({ kind: 'removeEntity', entityRef: edge('Drain').id });
apply({ kind: 'removeEntity', entityRef: node('Pipe').id });
// Subsystems and components, with the proposal's own ids from here (a placed component brings the ids of its definition's document).
{
    const own = {};
    apply({ kind: 'addNode', ref: 'pump', name: 'Pump' }, own);
    apply({ kind: 'addState', ref: 'pressure', nodeRef: node('Pump').id, name: 'Pressure', symbol: 'p', initialValue: 1 }, own);
    apply({ kind: 'addSourceTerm', ref: 'leak', nodeRef: node('Pump').id, outputStateRef: state('Pump', 'p').id, latex: '-\\mathrm{k}\\cdot\\mathrm{p}', parameters: [{ name: 'Leak', symbol: 'k', value: 0.1 }] }, own);
    apply({ kind: 'addSubsystem', ref: 'plant', name: 'Plant', nodeRefs: [node('Pump').id] }, own);
    const plant = () => model.subsystems.find((item) => item.name === 'Plant A' || item.name === 'Plant');
    apply({ kind: 'updateSubsystem', subsystemRef: plant().id, name: 'Plant A' }, own);
    apply({ kind: 'updateNode', nodeRef: node('Main tank').id, subsystemRef: plant().id }, own);
    apply({ kind: 'placeComponent', ref: 'second', instanceOf: plant().id, name: 'Plant B' }, own);
    apply({ kind: 'exposeParameter', subsystemRef: plant().id, parameterRef: node('Pump').sourceTerms[0].parameters[0].id }, own);
    const second = () => model.subsystems.find((item) => item.name === 'Plant B');
    const [{ key }] = summarizeDocumentForAssistant(model).subsystems.find((item) => item.name === 'Plant B').parameters;
    apply({ kind: 'updateSubsystem', subsystemRef: second().id, parameters: [{ key, value: 0.4 }] }, own);
    apply({ kind: 'updateSubsystem', subsystemRef: second().id, updates: 'settle', updatesLimit: 20 }, own);
    // The model's own ports: an input on an Update nothing reaches, with a test signal, and an output.
    apply({ kind: 'addNode', ref: 'setpoint', name: 'Setpoint' }, own);
    apply({ kind: 'addState', ref: 'target', nodeRef: node('Setpoint').id, name: 'Target', symbol: 'target', initialValue: 20, stateKind: 'update' }, own);
    apply({ kind: 'setPort', stateRef: state('Setpoint', 'target').id, name: 'Setpoint', direction: 'in' }, own);
    apply({ kind: 'setPort', stateRef: state('Setpoint', 'target').id, signal: { kind: 'constant', value: 25 } }, own);
    apply({ kind: 'setPort', stateRef: state('Pump', 'p').id, direction: 'out' }, own);
    snapshots.push(structuredClone(model));
    apply({ kind: 'removePort', stateRef: state('Pump', 'p').id }, own);
    const library = structuredClone(model.subsystemDefinitions[0].document);
    library.component = { ...library.component, name: 'Library plant' };
    const components = new Map([['library:plant', { name: 'Library plant', document: library, link: { kind: 'library', templateId: 'plant', templateName: 'Library plant', sha256: null, savedAt: null } }]]);
    apply({ kind: 'placeComponent', ref: 'linked', component: 'library:plant' }, { components });
    snapshots.push(structuredClone(model));
    apply({ kind: 'updateSubsystem', subsystemRef: model.subsystems.find((item) => item.name === 'Library plant').id, separate: true }, own);
    apply({ kind: 'updateSubsystem', subsystemRef: second().id, separate: true }, own);
    apply({ kind: 'removeEntity', entityRef: model.subsystems.find((item) => item.name === 'Library plant').id }, own);
    apply({ kind: 'removeEntity', entityRef: second().id, keepContents: true }, own);
}
// A relationship array's parameter, in the shipped project that has one.
{
    const holding = corpus.find(({ document }) => document.relationshipArrays?.some((array) => array.definition.parameters?.length));
    const array = holding.document.relationshipArrays.find((item) => item.definition.parameters?.length);
    const [first] = array.definition.parameters;
    const { document } = applyAssistantProposal(holding.document, { proposalVersion: 1, operations: [{ kind: 'updateArrayParameter', arrayRef: array.id, symbol: first.symbol, value: 0.25 }] });
    record('updateArrayParameter', holding.document, document);
}
// Relationship arrays made and stored back, programs and an FMU node, with the proposal's own ids.
{
    const own = {};
    for (const name of ['Cell A', 'Cell B', 'Cell C']) {
        apply({ kind: 'addNode', ref: `cell${name.at(-1)}`, name }, own);
        apply({ kind: 'addState', ref: `voltage${name.at(-1)}`, nodeRef: node(name).id, name: 'Voltage', symbol: 'v', initialValue: 1 }, own);
    }
    apply({ kind: 'addEdge', ref: 'coupling', name: 'Coupling', sourceNodeRef: node('Cell A').id, targetNodeRef: node('Cell B').id }, own);
    apply({ kind: 'addParameter', ref: 'gain', edgeRef: edge('Coupling').id, name: 'Gain', symbol: 'g', value: 0.5 }, own);
    apply({ kind: 'setEdgeEquation', edgeRef: edge('Coupling').id, outputStateRef: state('Cell B', 'v').id, latex: '\\mathrm{g}\\cdot\\mathrm{sourceV}' }, own);
    apply({ kind: 'storeAsArray', ref: 'couplings', edgeRef: edge('Coupling').id, nodeRefs: ['Cell A', 'Cell B', 'Cell C'].map((name) => node(name).id) }, own);
    snapshots.push(structuredClone(model));
    apply({ kind: 'separateArray', arrayRef: model.relationshipArrays.at(-1).id }, own);
    apply({ kind: 'storeAsArray', edgeRef: model.edges.find((item) => item.name.startsWith('Coupling')).id }, own);
    apply({ kind: 'addNode', ref: 'heater', name: 'Heater' }, own);
    apply({ kind: 'addState', ref: 'heat', nodeRef: node('Heater').id, name: 'Heat', symbol: 'heat', initialValue: 0, unit: 'J' }, own);
    apply({ kind: 'addSourceTerm', ref: 'loss', nodeRef: node('Heater').id, outputStateRef: state('Heater', 'heat').id, latex: '-\\mathrm{heat}' }, own);
    const nodeSource = 'from konjugate.v2 import Input, Node, Output\n\n\nclass Heater(Node):\n    heat = Input("J")\n    power = Output("J/s")\n\n    def evaluate(self, t, x):\n        return self.outputs(power=1.0 - 0.1 * x.heat)\n';
    apply({ kind: 'writeProgram', nodeRef: node('Heater').id, language: 'python', source: nodeSource, inputs: [{ key: 'heat', stateRef: state('Heater', 'heat').id }], outputs: [{ key: 'power', stateRef: state('Heater', 'heat').id }] }, own);
    const termSource = 'from konjugate.v2 import Input, Output, Relationship\n\n\nclass Loss(Relationship):\n    heat = Input("J")\n    loss = Output("J/s")\n\n    def evaluate(self, t, x):\n        return -0.2 * x.heat\n';
    apply({ kind: 'writeProgram', termRef: node('Heater').sourceTerms[0].id, language: 'python', source: termSource, inputs: [{ key: 'heat', stateRef: state('Heater', 'heat').id }] }, own);
    apply({ kind: 'bindPort', nodeRef: node('Heater').id, key: 'heat', stateRef: state('Cell A', 'v').id }, own);
    apply({ kind: 'addEdge', ref: 'warmth', name: 'Warmth', sourceNodeRef: node('Heater').id, targetNodeRef: node('Cell A').id }, own);
    const edgeSource = termSource.replace('class Loss', 'class Warmth');
    apply({ kind: 'writeProgram', edgeRef: edge('Warmth').id, language: 'python', source: edgeSource, inputs: [{ key: 'heat', stateRef: state('Heater', 'heat').id }], outputStateRef: state('Cell A', 'v').id }, own);
    apply({ kind: 'bindPort', edgeRef: edge('Warmth').id, key: 'heat', stateRef: state('Cell A', 'v').id }, own);
    apply({ kind: 'addState', ref: 'reserve', nodeRef: node('Heater').id, name: 'Reserve', symbol: 'reserve', initialValue: 1, unit: 'J' }, own);
    apply({ kind: 'bindPort', termRef: node('Heater').sourceTerms[0].id, key: 'heat', stateRef: state('Heater', 'reserve').id }, own);
    const fmus = new Map([['{guid}@1.0.0', { guid: '{guid}', version: '1.0.0', ports: { name: 'Valve', inputs: [{ key: 'opening', name: 'opening', causality: 'input', type: 'Real', start: 0 }], outputs: [{ key: 'flow', name: 'flow', type: 'Real', start: 0 }] } }]]);
    apply({ kind: 'addFmuNode', ref: 'valve', fmu: '{guid}@1.0.0', inputs: [{ key: 'opening', stateRef: state('Heater', 'heat').id }] }, { fmus });
    apply({ kind: 'bindPort', nodeRef: node('Valve').id, key: 'opening', value: 0.5 }, { fmus });
    snapshots.push(structuredClone(model));
}

// Values taken from a document the project points to (docs/proposals/assistantDocuments.md): each sourced operation checked against its text.
{
    model = { ...model, documents: [{ id: 1, name: 'pump-datasheet.pdf', link: { path: '/documents/pump-datasheet.pdf', relativePath: 'pump-datasheet.pdf' }, sha256: 'a'.repeat(64), size: 1000, pages: 2, sendTo: 'local' }] };
    const datasheet = { pages: ['Pump P-101', 'Rated flow 2.5 m3/s\nTank level at start 3 m\nDrain coefficient 0.2 1/s\nGravity 9.81 m/s^2\nLoss 0.7\nStart flow 0.5 m3/s\nSpare 4'] };
    const sourced = { documents: model.documents, documentText: new Map([[1, datasheet]]) };
    const quote = (text) => ({ document: 1, page: 2, quote: text });
    apply({ kind: 'addNode', ref: 'pumpP101', name: 'Pump P-101' }, sourced);
    apply({ kind: 'addState', ref: 'start', nodeRef: node('Pump P-101').id, name: 'Start flow', symbol: 'startFlow', initialValue: 0.5, unit: 'm3/s', source: quote('Start flow 0.5 m3/s') }, sourced);
    apply({ kind: 'addState', ref: 'pumpLevel', nodeRef: node('Pump P-101').id, name: 'Level', symbol: 'level', initialValue: 1, unit: 'm' }, sourced);
    apply({ kind: 'updateState', stateRef: state('Pump P-101', 'level').id, initialValue: 3, source: quote('Tank level at start 3 m') }, sourced);
    apply({ kind: 'addNode', ref: 'sump', name: 'Sump' }, sourced);
    apply({ kind: 'addEdge', ref: 'suction', name: 'Suction', sourceNodeRef: node('Sump').id, targetNodeRef: node('Pump P-101').id }, sourced);
    apply({ kind: 'addParameter', ref: 'loss', edgeRef: edge('Suction').id, name: 'Loss', symbol: 'loss', value: 0.7, source: quote('Loss 0.7') }, sourced);
    apply({ kind: 'addParameter', ref: 'drainC', edgeRef: edge('Suction').id, name: 'Drain', symbol: 'c', value: 1, unit: '1/s' }, sourced);
    apply({ kind: 'updateParameter', parameterRef: parameter(edge('Suction'), 'c').id, value: 0.2, source: quote('Drain coefficient 0.2 1/s') }, sourced);
    apply({ kind: 'addSharedParameter', ref: 'spareSourced', name: 'Spare sourced', symbol: 'spareSourced', value: 4, source: quote('Spare 4') }, sourced);
    snapshots.push(structuredClone(model));
    // A folder of documents pointed to, one document found in it.
    snapshots.push({ ...structuredClone(model), documentFolders: [{ id: 2, name: 'cell-supplier', link: { path: '/documents/cell-supplier', relativePath: 'cell-supplier' }, sendTo: 'local' }],
        documents: [...structuredClone(model.documents), { id: 3, name: 'BC-3.pdf', link: { path: '/documents/cell-supplier/BC-3.pdf', relativePath: 'cell-supplier/BC-3.pdf' }, sha256: 'b'.repeat(64), size: 900, pages: 1, sendTo: 'local', folder: 2, inFolder: 'BC-3.pdf' }] });
}
test('check 3: makes means made: each operation an entry names changes its fields', () => {
    const unmade = assistantCoverage.filter((entry) => entry.label === 'makes')
        .flatMap((entry) => entry.operations.filter((operation) => !changedBy.has(`${entry.id} ${operation}`)).map((operation) => `${entry.id}: ${operation}`));
    assert.deepEqual(unmade, [], 'An operation named in src/assistantCoverage.mjs does not change that entry\'s fields (or this test does not try it).');
});

// What no shipped project holds yet: a relationship given by a program, and a member taken out of a relationship array.
{
    const programmed = structuredClone(snapshots[0]);
    programmed.edges[0].implementation = { kind: 'cpp', providerApiVersion: 2, source: '', bindings: [] };
    snapshots.push(programmed);
    const holding = corpus.find(({ document }) => document.relationshipArrays?.length).document;
    const detached = structuredClone(holding);
    detached.relationshipArrays[0].detached = [detached.relationshipArrays[0].memberIds.first];
    snapshots.push(detached);
}

// A scenario tried in a live twin's sandbox, which no shipped project keeps.
{
    const tried = structuredClone(snapshots[0]);
    tried.scenarios = [{ id: 900, name: 'Cold snap', createdAt: '2026-12-19T10:00:00.000Z', logFileName: 'log.csv', startedAt: 3600, ranFor: 7200,
        settings: { window: 600, stride: 60, horizon: 3600 }, tried: [{ time: 3700, signal: 'outdoor', value: -5 }], modelFingerprint: '' }];
    snapshots.push(tried);
}

// Every project the checks read, which entries each holds, and its model context, each worked out once.
const documents = () => [...corpus.map(({ document }) => document), ...snapshots];
const heldEntries = new Map();
const held = (document) => heldEntries.get(document) ?? heldEntries.set(document, new Set([...pathsOf(document)].map((path) => entryOf(path)?.id))).get(document);
const summaries = new Map();
const summary = (document) => summaries.get(document) ?? summaries.set(document, summarizeDocumentForAssistant(document)).get(document);

test('check 4: reads means read: the model context holds each field where its entry says', () => {
    const unread = [];
    for (const entry of assistantCoverage.filter((item) => item.context)) {
        const holding = documents().filter((document) => held(document).has(entry.id));
        if (!holding.length) {
            unread.push(`${entry.id}: no shipped project holds it, to read`);
            continue;
        }
        if (!holding.some((document) => valuesAt(summary(document), entry.context).some((value) => value !== undefined && value !== ''))) {
            unread.push(`${entry.id}: not at ${entry.context}`);
        }
    }
    assert.deepEqual(unread, []);
});

test('check 5: told means told: each entry it makes or reads has a rule the instructions hold, and a local model is given it', () => {
    const instructions = assistantInstructions(schema);
    const blocks = new Map(assistantRules.map((rule) => [rule.id, rule]));
    const untold = assistantCoverage.filter(told).filter((entry) => {
        if (entry.rule === 'schema') return !entry.operations?.length;
        const block = blocks.get(entry.rule);
        return !block?.panel || !instructions.includes(block.text);
    }).map((entry) => entry.id);
    assert.deepEqual(untold, [...assistantCoverageGaps.told], 'The entries the model is not told about differ from assistantCoverageGaps.told: write the rule, or name the gap.');
    // A local model is given a rule only when the model context holds what it is about or the request asks for it: a project
    // holding the entry gives it, with no request at all.
    const unselected = assistantCoverage.filter(told).filter((entry) => blocks.get(entry.rule)?.panel && !blocks.get(entry.rule).always).filter((entry) => {
        const holding = documents().filter((document) => held(document).has(entry.id));
        return holding.length && !holding.some((document) => assistantRulesFor({ local: true, context: summary(document) }).some((rule) => rule.id === entry.rule));
    }).map((entry) => entry.id);
    assert.deepEqual(unselected, [], 'A local model holding these entries in its context is not given their rule: widen the rule\'s holds.');
});

test('check 6: made means tried: each operation a makes entry names is in a recorded evaluation answer', async () => {
    const reference = JSON.parse(await readFile(join(root, 'evals', 'assistant', 'reference.json'), 'utf8'));
    const answered = new Set(Object.values(reference.responses).flat().flatMap((response) => (response.operations ?? []).map((operation) => operation.kind)));
    const named = [...new Set(assistantCoverage.flatMap((entry) => entry.operations ?? []))];
    assert.deepEqual(named.filter((operation) => !answered.has(operation)), [...assistantCoverageGaps.tried], 'The operations no evaluation case tries differ from assistantCoverageGaps.tried.');
});

test('check 7: the MCP server serves the same schema and rules', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'konjugate-coverage-'));
    try {
        const { resources, close } = createTools({ workspace });
        after(close);
        const read = async (uri) => resources.find((resource) => resource.uri === uri).read();
        assert.equal(await read('konjugate://schema/operations'), await readFile(schemaPath, 'utf8'));
        const rules = await read('konjugate://rules/equations');
        assert.ok(rules.endsWith(assistantRulesText({ audience: 'mcp' })));
        for (const rule of assistantRules.filter((block) => block.mcp)) assert.ok(rules.includes(rule.text), rule.id);
        const unserved = assistantCoverage.filter(told).filter((entry) => entry.rule && entry.rule !== 'schema' && !rules.includes(assistantRuleText(entry.rule))).map((entry) => entry.id);
        assert.deepEqual(unserved, [...assistantCoverageGaps.served], 'The rules the MCP server does not serve differ from assistantCoverageGaps.served.');
    } finally {
        await rm(workspace, { recursive: true, force: true });
    }
});

test('a local model is given a rule when the context holds it or the request asks for it, and only then', () => {
    const ids = (options) => assistantRulesFor({ local: true, ...options }).map((rule) => rule.id);
    const bare = ids({ context: { nodes: [{ id: 1, states: [{ kind: 'rate' }] }], edges: [] }, request: 'make the tank bigger' });
    assert.deepEqual(bare, assistantRules.filter((rule) => rule.panel && rule.always).map((rule) => rule.id));
    assert.ok(ids({ context: { nodes: [{ id: 1, resets: [{ id: 2 }] }], edges: [] } }).includes('resets'));
    assert.ok(ids({ context: { nodes: [], edges: [{ id: 3, resets: [{ id: 4 }] }] } }).includes('resets'));
    assert.ok(ids({ context: { nodes: [], edges: [] }, request: 'Make the ball bounce off the floor' }).includes('resets'));
    assert.ok(ids({ context: { nodes: [{ id: 1, states: [{ kind: 'update' }] }], edges: [] } }).includes('ratesAndUpdates'));
    assert.ok(ids({ context: { nodes: [], edges: [] }, request: 'count the arrivals each step' }).includes('ratesAndUpdates'));
    assert.ok(ids({ context: { nodes: [], edges: [] }, request: 'keep a running total of the rainfall' }).includes('ratesAndUpdates'));
    assert.ok(!ids({ context: { nodes: [], edges: [] }, request: 'write it in C++' }).includes('writeInCpp'));
    assert.ok(ids({ context: { writeInCpp: { programRef: 'x' } } }).includes('writeInCpp'));
    assert.ok(!ids({ context: {} }).includes('placement'));
});

test('a hosted model is given every rule of the panel, and the MCP server every rule of its own', () => {
    const instructions = assistantInstructions(schema);
    for (const rule of assistantRules) assert.equal(instructions.includes(rule.text), Boolean(rule.panel), rule.id);
    const mcp = assistantRulesText({ audience: 'mcp' });
    for (const rule of assistantRules) assert.equal(mcp.includes(rule.text), Boolean(rule.mcp), rule.id);
    assert.ok(assistantRulesText({ local: true, context: { nodes: [], edges: [] } }).length < assistantRulesText().length / 2);
});
