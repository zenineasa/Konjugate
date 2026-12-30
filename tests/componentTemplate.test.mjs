/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { componentTemplateHasCppProgram, validateComponentTemplate } from '../src/componentTemplate.mjs';

const bundle = () => ({
    id: 'loadedMotor', kind: 'bundle', name: 'Loaded motor', domains: ['electrical'],
    endpoints: [{ id: 'supply', label: 'Supply' }, { id: 'motor', label: 'Motor' }],
    sharedParameters: [{ key: 'resistance', name: 'Winding resistance', symbol: 'resistance', value: 2, unit: 'Ω' }],
    edges: [{
        name: 'Drive', from: 'supply', to: 'motor', ports: { source: 'voltage', target: ['current', 'speed'] },
        output: { role: 'target', state: 'current' }, latex: '\\mathrm{sourceVoltage} / \\mathrm{resistance}',
        parameters: [{ name: 'Winding resistance', symbol: 'resistance', shared: 'resistance' }]
    }]
});

test('every bundled component template validates, bundles and assemblies included', async () => {
    const directory = new URL('../assets/componentLibrary/', import.meta.url).pathname;
    const names = (await readdir(directory)).filter((name) => name.endsWith('.json') && name !== 'webManifest.json');
    const kinds = new Set();
    for (const name of names) kinds.add(validateComponentTemplate(JSON.parse(await readFile(join(directory, name), 'utf8'))).kind);
    assert.deepEqual([...kinds].sort(), ['bundle', 'edge', 'fragment', 'node']);
});

test('a well-formed bundle validates and is cloned', () => {
    const template = bundle();
    const validated = validateComponentTemplate(template);
    assert.deepEqual(validated, template);
    assert.notEqual(validated, template);
});

test('a bundle rejects malformed endpoints, edges and shared parameters', () => {
    const rejects = (mutate, pattern) => {
        const template = bundle();
        mutate(template);
        assert.throws(() => validateComponentTemplate(template), pattern);
    };
    rejects((t) => { t.endpoints = [t.endpoints[0]]; }, /at least two endpoints/);
    rejects((t) => { t.endpoints[1].id = 'supply'; }, /duplicated/);
    rejects((t) => { t.edges = []; }, /at least one edge/);
    rejects((t) => { t.edges[0].to = 'nowhere'; }, /between two different declared endpoints/);
    rejects((t) => { t.edges[0].to = 'supply'; }, /between two different declared endpoints/);
    rejects((t) => { delete t.edges[0].latex; }, /needs a latex/);
    rejects((t) => { t.edges[0].output.role = 'middle'; }, /needs an output/);
    rejects((t) => { t.edges[0].parameters[0].shared = 'missing'; }, /undeclared shared parameter/);
    rejects((t) => { t.sharedParameters.push({ ...t.sharedParameters[0] }); }, /unique key/);
    rejects((t) => { t.sharedParameters[0].value = 'two'; }, /finite value/);
    rejects((t) => { t.sharedParameters[0].scope = 'galaxy'; }, /scope/);
    rejects((t) => { t.sharedParameters[0].mode = 'live'; }, /live range/);
});

const nodeWithTerms = () => ({
    id: 'stockpile', kind: 'node', name: 'Stockpile', domains: ['logistics'],
    states: [{ symbol: 'stock', label: 'Stock', initialValue: 10 }, { symbol: 'orderRate', label: 'Order rate', initialValue: 0 }],
    sharedParameters: [
        { key: 'cover', name: 'Cover', symbol: 'coverDays', value: 3, scope: 'project' },
        { key: 'drain', name: 'Drain time', symbol: 'drainDays', value: 2 }
    ],
    sourceTerms: [
        { state: 'stock', expression: '-\\frac{\\mathrm{stock}}{\\mathrm{drainDays}}', parameters: [{ name: 'Drain time', symbol: 'drainDays', shared: 'drain' }] },
        {
            state: 'orderRate', setsValue: true, expression: '\\mathrm{gain} \\cdot (\\mathrm{coverDays} - \\mathrm{stock})',
            parameters: [{ name: 'Gain', symbol: 'gain', value: 0.5 }, { name: 'Cover', symbol: 'coverDays', shared: 'cover' }]
        }
    ]
});

test('a node template can give its source terms parameters, shared parameters and algebraic outputs', () => {
    const template = nodeWithTerms();
    assert.deepEqual(validateComponentTemplate(template), template);
});

test('a node template rejects malformed source-term parameters and shared parameters', () => {
    const rejects = (mutate, pattern) => {
        const template = nodeWithTerms();
        mutate(template);
        assert.throws(() => validateComponentTemplate(template), pattern);
    };
    rejects((t) => { t.sourceTerms[0].parameters[0].shared = 'missing'; }, /undeclared shared parameter/);
    rejects((t) => { t.sourceTerms[1].parameters[0].value = 'half'; }, /finite value/);
    rejects((t) => { t.sourceTerms[1].parameters.push({ name: 'Gain again', symbol: 'gain', value: 1 }); }, /reuses the symbol "gain"/);
    rejects((t) => { t.sourceTerms[1].parameters[0].symbol = 'stock'; }, /reuses the symbol "stock"/);
    rejects((t) => { delete t.sourceTerms[1].parameters[0].name; }, /without a name and symbol/);
    rejects((t) => { t.sourceTerms[1].setsValue = 'yes'; }, /not a boolean/);
    rejects((t) => { t.sharedParameters[1].key = 'cover'; }, /node template shared parameter needs a unique key/);
    rejects((t) => { t.sharedParameters[0].scope = 'galaxy'; }, /node template shared parameter scope/);
});

// A fragment template: a node with its own C++ program, reading the two shared parameters it carries.
const fragmentTemplate = () => ({
    id: 'limitedGain', kind: 'fragment', name: 'Limited gain', domains: ['control'], description: 'Scales an input and clamps it.',
    fragment: {
        format: 'konjugateGraphFragment', version: 1,
        nodes: [{
            id: 1, name: 'Limited gain', description: 'Holds the clamped output.', position: [0, 0, 0],
            states: [{ id: 2, name: 'Output', symbol: 'output', initialValue: 0, unit: '' }], sourceTerms: [],
            implementation: {
                kind: 'cpp', providerApiVersion: 1, source: 'struct Gain {};',
                bindings: [{ key: 'gain', kind: 'parameter', sharedParameterId: 3 }, { key: 'limit', kind: 'parameter', sharedParameterId: 4 }],
                outputs: [{ key: 'output', stateId: 2, setsValue: true }]
            }
        }],
        edges: [],
        sharedParameters: [
            { id: 3, name: 'Gain', symbol: 'gain', value: 2, unit: '', mode: 'live', control: { minimum: 0, maximum: 10, step: 0.1 } },
            { id: 4, name: 'Limit', symbol: 'limit', value: 5, unit: '', scope: 'instance' }
        ]
    }
});

test('a well-formed fragment template validates and is cloned', () => {
    const template = fragmentTemplate();
    const validated = validateComponentTemplate(template);
    assert.deepEqual(validated, template);
    assert.notEqual(validated.fragment, template.fragment);
});

test('a fragment template that links to a shared parameter it does not carry is refused', () => {
    const template = fragmentTemplate();
    template.fragment.sharedParameters.pop();
    assert.throws(() => validateComponentTemplate(template), /does not carry/);
});

test('a fragment template\'s live shared parameter needs a usable live range', () => {
    const template = fragmentTemplate();
    template.fragment.sharedParameters[0].control.maximum = -1;
    assert.throws(() => validateComponentTemplate(template), /live range/);
});

test('a fragment template may carry only inline programs', () => {
    for (const implementation of [{ kind: 'fmi', fmuId: 'x', bindings: [], outputs: [] }, { kind: 'plugin', pluginId: 'p' }, { kind: 'cpp', source: '   ', bindings: [] }]) {
        const template = fragmentTemplate();
        template.fragment.nodes[0].implementation = implementation;
        assert.throws(() => validateComponentTemplate(template), /inline cpp or python source/, JSON.stringify(implementation));
    }
});

test('a fragment template needs a graph that is valid as the canvas copies it', () => {
    const empty = fragmentTemplate();
    empty.fragment.nodes = [];
    assert.throws(() => validateComponentTemplate(empty), /valid graph fragment/);
    const repeated = fragmentTemplate();
    repeated.fragment.sharedParameters[1].id = 2;
    assert.throws(() => validateComponentTemplate(repeated), /valid graph fragment/);
    const unnamed = fragmentTemplate();
    unnamed.fragment.nodes[0].name = '';
    assert.throws(() => validateComponentTemplate(unnamed), /needs a name/);
});

test('a template that puts a C++ program in the model is recognised wherever the program sits', () => {
    assert.equal(componentTemplateHasCppProgram(fragmentTemplate()), true);
    const onSourceTerm = fragmentTemplate();
    const program = onSourceTerm.fragment.nodes[0].implementation;
    delete onSourceTerm.fragment.nodes[0].implementation;
    onSourceTerm.fragment.nodes[0].sourceTerms = [{ id: 9, state: 'output', expression: '', implementation: program }];
    assert.equal(componentTemplateHasCppProgram(onSourceTerm), true);
    const python = fragmentTemplate();
    python.fragment.nodes[0].implementation.kind = 'python';
    assert.equal(componentTemplateHasCppProgram(python), false);
    assert.equal(componentTemplateHasCppProgram(validateComponentTemplate(bundle())), false);
});

test('the bundled PID assemblies carry a C++ program, so the web library leaves them out', async () => {
    const directory = new URL('../assets/componentLibrary/', import.meta.url).pathname;
    for (const id of ['pidParallel', 'pidIsa']) {
        assert.equal(componentTemplateHasCppProgram(validateComponentTemplate(JSON.parse(await readFile(join(directory, `${id}.json`), 'utf8')))), true, id);
    }
});

test('a template may name the section it is filed in, and a bad section is refused', () => {
    const template = fragmentTemplate();
    template.section = ['Pumps', 'Centrifugal'];
    assert.deepEqual(validateComponentTemplate(template).section, ['Pumps', 'Centrifugal']);
    template.section = ['a/b'];
    assert.throws(() => validateComponentTemplate(template), /cannot contain/);
    template.section = 'Pumps';
    assert.throws(() => validateComponentTemplate(template), /list of names/);
});

test('a fragment template that refers to something outside itself is refused', () => {
    const template = fragmentTemplate();
    template.fragment.nodes[0].implementation.bindings.push({ key: 'other', kind: 'state', nodeId: 77, stateId: 78 });
    assert.throws(() => validateComponentTemplate(template), /refers to node 77, which is not in the template/);
});

// A library template's description is what a person reads to learn what each part of it is, and it travels onto the node or
// edge placed from it. So every state, parameter and edge of a bundled template has to be named in its description: add a
// parameter without explaining it and this fails.
test('every bundled template explains each of its states, parameters and edges in its description', async () => {
    const directory = new URL('../assets/componentLibrary/', import.meta.url).pathname;
    const words = (text) => text.toLowerCase().match(/[a-z0-9²]+/g) ?? [];
    const mentions = (description, name) => {
        const available = new Set(words(description));
        return words(name).every((word) => available.has(word));
    };
    const names = (await readdir(directory)).filter((name) => name.endsWith('.json') && name !== 'webManifest.json');
    assert.ok(names.length >= 24);
    for (const file of names) {
        const template = validateComponentTemplate(JSON.parse(await readFile(join(directory, file), 'utf8')));
        const description = template.kind === 'fragment' ? template.fragment.nodes.map((node) => node.description ?? '').join(' ') : template.description ?? '';
        assert.ok(description.trim().length > 60, `${template.id} has no real description.`);
        const parts = {
            node: () => template.states.map((state) => state.label),
            edge: () => (template.parameters ?? []).map((parameter) => parameter.name),
            bundle: () => template.edges.map((edge) => edge.name),
            fragment: () => template.fragment.nodes.flatMap((node) => node.states.map((state) => state.name))
        }[template.kind]();
        for (const part of parts) assert.ok(mentions(description, part), `${template.id}'s description never mentions "${part}".`);
        if (template.kind === 'bundle') {
            for (const edge of template.edges) assert.ok((edge.description ?? '').trim().length > 30, `${template.id}'s edge "${edge.name}" has no description of its own.`);
        }
    }
});

// docs/proposals/integrators.md, decision 1: the library's mechanical and electrical parts place nodes integrated with semi-implicit
// Euler, saying so in the template; nothing else does, and a template may say only explicit or semiImplicit.
test('the bundled mechanical and electrical node templates say semi-implicit Euler, and only a known integration is accepted', async () => {
    const directory = new URL('../assets/componentLibrary/', import.meta.url);
    for (const name of await readdir(directory)) {
        const template = JSON.parse(await readFile(new URL(name, directory), 'utf8'));
        if (template.kind !== 'node') continue;
        const physical = template.domains.some((domain) => domain === 'mechanical' || domain === 'electrical');
        assert.equal(template.numerics?.integration ?? 'explicit', physical ? 'semiImplicit' : 'explicit', template.id);
        validateComponentTemplate(template);
    }
    const node = { id: 'swing', kind: 'node', name: 'Swing', domains: ['mechanical'], states: [{ symbol: 'x', label: 'X' }] };
    assert.throws(() => validateComponentTemplate({ ...node, numerics: { integration: 'implicit' } }), /must be "explicit" or "semiImplicit"/);
    assert.equal(validateComponentTemplate({ ...node, numerics: { integration: 'explicit' } }).numerics.integration, 'explicit');
});

// docs/proposals/algebraicConstraints.md, Entry points: a bundle may place a node of its own between its endpoints (an acausal element
// between two junctions), and a node template's states may be algebraic (found at every instant).
test('a bundle may place a node of its own between its endpoints, and a state may be algebraic', () => {
    const element = () => ({
        id: 'twoTerminal', kind: 'bundle', name: 'Element', domains: ['electrical'],
        endpoints: [{ id: 'p', label: 'Junction at pin p' }, { id: 'n', label: 'Junction at pin n' }],
        node: { id: 'element', name: 'Element', states: [{ symbol: 'current', label: 'Current', kind: 'algebraic' }], sourceTerms: [{ state: 'current', expression: '-\\mathrm{current}' }] },
        edges: [
            { name: 'Pin p voltage', from: 'p', to: 'element', ports: { source: 'voltage', target: 'current' }, output: { role: 'target', state: 'current' }, latex: '\\mathrm{sourceVoltage}' },
            { name: 'Pin n current', from: 'element', to: 'n', ports: { source: 'current', target: 'voltage' }, output: { role: 'target', state: 'voltage' }, latex: '\\mathrm{sourceCurrent}' }
        ]
    });
    assert.deepEqual(validateComponentTemplate(element()), element());
    const rejects = (mutate, pattern) => {
        const template = element();
        mutate(template);
        assert.throws(() => validateComponentTemplate(template), pattern);
    };
    rejects((template) => { template.node.id = 'p'; }, /id that none of its endpoints has/);
    rejects((template) => { delete template.node.name; }, /id that none of its endpoints has/);
    rejects((template) => { template.node.states = []; }, /at least one state/);
    rejects((template) => { template.node.states[0].kind = 'implicit'; }, /"rate", "update", "found" or "algebraic"/);
    rejects((template) => { template.edges[0].to = 'nowhere'; }, /two different declared endpoints/);
    assert.equal(validateComponentTemplate({ id: 'junction', kind: 'node', name: 'Junction', domains: ['electrical'], states: [{ symbol: 'voltage', label: 'Voltage', kind: 'algebraic' }] }).states[0].kind, 'algebraic');
});

// Conditions and found states: a node template's state may be found, and the template may carry conditions, each a name and two sides, with
// parameters of its own that neither repeat a symbol nor reuse a state's.
test('a node template may have found states and conditions, each with a name, both sides and parameters of its own', () => {
    const resistor = () => ({
        id: 'twoTerminal', kind: 'bundle', name: 'Element', domains: ['electrical'],
        endpoints: [{ id: 'p', label: 'Junction at pin p' }, { id: 'n', label: 'Junction at pin n' }],
        node: {
            id: 'element', name: 'Element',
            states: [{ symbol: 'current', label: 'Current', kind: 'found' }, { symbol: 'voltageAcross', label: 'Voltage across', kind: 'algebraic' }],
            sourceTerms: [{ state: 'voltageAcross', expression: '-\\mathrm{voltageAcross}' }],
            conditions: [{ name: "Ohm's law", left: '\\mathrm{resistance}\\cdot \\mathrm{current}', right: '\\mathrm{voltageAcross}', parameters: [{ name: 'Resistance', symbol: 'resistance', value: 100 }] }]
        },
        edges: [{ name: 'Pin p voltage', from: 'p', to: 'element', ports: { source: 'voltage', target: 'voltageAcross' }, output: { role: 'target', state: 'voltageAcross' }, latex: '\\mathrm{sourceVoltage}' }]
    });
    assert.deepEqual(validateComponentTemplate(resistor()), resistor());
    const rejects = (mutate, pattern) => {
        const template = resistor();
        mutate(template);
        assert.throws(() => validateComponentTemplate(template), pattern);
    };
    rejects((template) => { delete template.node.conditions[0].name; }, /needs a name and both its sides/);
    rejects((template) => { template.node.conditions[0].right = ' '; }, /needs a name and both its sides/);
    rejects((template) => { template.node.conditions[0].parameters[0].symbol = 'current'; }, /condition "Ohm's law" has a parameter "current"/);
    rejects((template) => { template.node.conditions[0].parameters[0].value = Number.NaN; }, /condition "Ohm's law" has a parameter "resistance"/);
    rejects((template) => { template.node.conditions[0].parameters.push({ name: 'Again', symbol: 'resistance', value: 1 }); }, /parameter "resistance"/);
});

test('the library has the acausal electrical and hydraulic network sections the proposal names', async () => {
    const directory = new URL('../assets/componentLibrary/', import.meta.url).pathname;
    const names = (await readdir(directory)).filter((name) => name.endsWith('.json') && name !== 'webManifest.json');
    const templates = await Promise.all(names.map(async (name) => validateComponentTemplate(JSON.parse(await readFile(join(directory, name), 'utf8')))));
    const inSection = (section) => templates.filter((template) => template.section?.[0] === section).map((template) => template.name).sort();
    assert.deepEqual(inSection('Acausal electrical'), ['Capacitor', 'Current source', 'Diode', 'Ground', 'Inductor', 'Junction', 'Resistor', 'Voltage source']);
    assert.deepEqual(inSection('Hydraulic network'), ['Junction', 'Pump curve', 'Resistive pipe', 'Tank']);
    // Every two-terminal element is placed between two junctions, its own node and pins in one step; the junctions are drawn as dots.
    for (const template of templates.filter((candidate) => candidate.section && candidate.kind === 'bundle')) {
        assert.equal(template.endpoints.length, 2, template.id);
        assert.ok(template.node, `${template.id} places its own node.`);
        assert.ok(template.edges.every((edge) => edge.from === template.node.id || edge.to === template.node.id), `${template.id}'s pins all reach its node.`);
    }
    for (const template of templates.filter((candidate) => candidate.section && candidate.name === 'Junction')) assert.equal(template.shape, 'dot');
    // Every equation that is not a balance is a condition on its owner (Conditions and found states): a found state has no own part, a
    // balance's own part is only minus itself or what it balances, and every part with a found state comes with a condition.
    for (const template of templates.filter((candidate) => candidate.section)) {
        const node = template.node ?? template;
        const found = new Set(node.states.filter((state) => state.kind === 'found').map((state) => state.symbol));
        assert.ok(!(node.sourceTerms ?? []).some((term) => found.has(term.state)), `${template.id}: nothing adds to a found state.`);
        assert.equal(found.size > 0, (node.conditions ?? []).length > 0, `${template.id}: found states come with conditions.`);
        assert.ok(!(template.edges ?? []).some((edge) => found.has(edge.output.state) && edge.to === node.id), `${template.id}: no pin adds to a found state.`);
    }
});
