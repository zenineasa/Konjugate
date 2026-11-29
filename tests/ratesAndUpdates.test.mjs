/* Copyright © 2026 Zenin Easa Panthakkalakath */

import test from 'node:test';
import assert from 'node:assert/strict';
import { cutRingWithPreviousStep, lateReads, nodeProgramUpdates, programSettles, nodeUpdates, ringCuts, updateRings, updatesDecidedBy, sayKinds, sayKindsAlike, saysKinds, settlingSubsystems, stateKinds, termsReachingStates, withoutKinds } from '../src/ratesAndUpdates.mjs';
import { nodeFromDocument, nodeToDocument } from '../src/modelCodec.mjs';

// A tank whose level is a rate (an inflow term, and a bidirectional pipe to a second tank), a level gauge whose reading is set
// from the level (a setsValue source term), and a joint relationship setting the second tank's pressure with its equations.
function model() {
    const term = (id, state, stateId, setsValue, bindings = []) => ({
        id, state, expression: 'e', parameters: [], ...(setsValue ? { setsValue: true } : {}),
        expressionModel: { latex: 'e', mathJson: 1, bindings, output: { stateId } }
    });
    return {
        nodes: [
            { id: 1, name: 'Tank', states: [{ id: 11, name: 'Level', symbol: 'level' }], sourceTerms: [term(12, 'level', 11, false)] },
            { id: 2, name: 'Gauge', states: [{ id: 21, name: 'Reading', symbol: 'reading' }],
              sourceTerms: [term(22, 'reading', 21, true, [{ kind: 'state', nodeId: 1, stateId: 11, symbol: 'level' }])] },
            { id: 3, name: 'Other tank', states: [{ id: 31, name: 'Level', symbol: 'level' }, { id: 32, name: 'Pressure', symbol: 'pressure' }], sourceTerms: [] }
        ],
        edges: [
            { id: 4, name: 'Pipe', directionality: 'bidirectional', source: { nodeId: 1, stateId: 11 }, target: { nodeId: 3, stateId: 31 },
              equationModel: { output: { role: 'target', stateId: 31 }, bindings: [], mathJson: 1 } },
            { id: 5, name: 'Joint', directionality: 'directed', source: { nodeId: 1 }, target: { nodeId: 3 },
              equationModel: { bindings: [], outputs: [{ role: 'target', stateId: 32, mathJson: 1, setsValue: true }] } }
        ]
    };
}

test('every term reaching a state is found, a bidirectional relationship at both ends', () => {
    const { nodes, edges } = model();
    const reaching = termsReachingStates(nodes, edges);
    assert.deepEqual(reaching.get(11).map((term) => [term.type, term.termId ?? term.edgeId, term.reciprocal ?? false]),
        [['sourceTerm', 12, false], ['relationship', 4, true]]);
    assert.deepEqual(reaching.get(31).map((term) => [term.type, term.edgeId, term.role]), [['relationship', 4, 'target']]);
    assert.deepEqual(reaching.get(32).map((term) => [term.type, term.edgeId, term.outputIndex, term.setsValue]), [['relationship', 5, 0, true]]);
    assert.equal(reaching.get(21)[0].setsValue, true);
});

test('a file that says no kind is read as the engine reads it, and every node settles', () => {
    const { nodes, edges } = model();
    assert.equal(saysKinds(nodes), false);
    const kinds = stateKinds(nodes, edges);
    assert.deepEqual([11, 21, 31, 32].map((id) => kinds.get(id).kind), ['rate', 'update', 'rate', 'update']);
    assert.ok([...kinds.values()].every((kind) => !kind.said));
    assert.deepEqual(nodeUpdates(nodes[0], false), { updates: 'settle', limit: 1000, setBy: null, decidedBy: null });
});

test('saying the kinds keeps the numbers, and the file says none again as it was', () => {
    const original = model();
    const { nodes, edges } = model();
    sayKinds(nodes, edges);
    assert.ok(saysKinds(nodes));
    assert.deepEqual(nodes.flatMap((node) => node.states.map((state) => state.kind)), ['rate', 'update', 'rate', 'update']);
    // The nodes holding an Update settle; the gauge's term no longer says setsValue: being an Update's term says it.
    assert.deepEqual(nodes.map((node) => node.updates), [undefined, 'settle', 'settle']);
    assert.equal(nodes[1].sourceTerms[0].setsValue, undefined);
    const kinds = stateKinds(nodes, edges);
    assert.ok([...kinds.values()].every((kind) => kind.said));
    assert.deepEqual(nodeUpdates(nodes[0], true).updates, 'oncePerStep');

    const back = withoutKinds(nodes, edges);
    assert.equal(back.reason, undefined);
    assert.deepEqual(back.nodes, original.nodes, 'Without its kinds, the file is the one it was.');
});

test('a state placed into a file that says its kinds, saying none, is what its terms make it', () => {
    const { nodes, edges } = model();
    nodes[0].states[0].kind = 'rate';
    const kinds = stateKinds(nodes, edges);
    assert.deepEqual(kinds.get(11), { kind: 'rate', said: true });
    assert.deepEqual(kinds.get(21), { kind: 'update', said: false }, 'A setsValue term still makes its state an Update.');
    assert.deepEqual(kinds.get(31), { kind: 'rate', said: false });
});

test('a disabled node or relationship keeps its states\' kinds when the file is made to say them', () => {
    const { nodes, edges } = model();
    nodes[1].enabled = false;
    edges[1].enabled = false;
    // Off, they reach nothing in the run...
    assert.equal(termsReachingStates(nodes, edges).get(21), undefined);
    // ...but the gauge's reading is still set by its term and the pressure by the joint, as they are once switched back on.
    assert.deepEqual([21, 32].map((id) => stateKinds(nodes, edges).get(id).kind), ['update', 'update']);
    sayKinds(nodes, edges);
    assert.equal(nodes[1].states[0].kind, 'update', 'A disabled node\'s value set directly stays an Update.');
    assert.equal(nodes[1].updates, 'settle', 'And its node settles, as it did.');
    assert.equal(nodes[2].states[1].kind, 'update', 'A state a disabled relationship\'s equations set stays an Update.');
});

test('content put into a model says its kinds as the model does, whichever side said none being made to say them', () => {
    // A model that says none, and a node pasted into it that says its kind: the model is made to say them, as it is read now.
    const existing = model();
    const pasted = [{ id: 40, name: 'Pasted', states: [{ id: 41, name: 'Q', symbol: 'q', kind: 'rate' }], sourceTerms: [] }];
    assert.equal(sayKindsAlike(existing.nodes, pasted, existing.edges), 'existing');
    assert.deepEqual(existing.nodes.flatMap((node) => node.states.map((state) => state.kind)), ['rate', 'update', 'rate', 'update']);
    assert.deepEqual(existing.nodes.map((node) => node.updates), [undefined, 'settle', 'settle'], 'Its nodes holding an Update still settle.');
    assert.equal(pasted[0].states[0].kind, 'rate', 'What is pasted is left as it says.');

    // A model that says its kinds, and content that says none placed into it: the content is made to say them.
    const target = model();
    sayKinds(target.nodes, target.edges);
    const placed = model();
    assert.equal(sayKindsAlike(target.nodes, placed.nodes, [...target.edges, ...placed.edges]), 'incoming');
    assert.deepEqual(placed.nodes.flatMap((node) => node.states.map((state) => state.kind)), ['rate', 'update', 'rate', 'update']);
    assert.deepEqual(placed.nodes.map((node) => node.updates), [undefined, 'settle', 'settle']);

    // Alike already, or nothing there yet: nothing changes.
    const legacy = model();
    const before = structuredClone(legacy);
    assert.equal(sayKindsAlike(legacy.nodes, model().nodes, legacy.edges), null);
    assert.deepEqual(legacy, before);
    assert.equal(sayKindsAlike([], pasted, []), null);
});

test('a file that means something a file without kinds cannot say is refused, saying why', () => {
    const once = model();
    sayKinds(once.nodes, once.edges);
    delete once.nodes[1].updates;
    assert.match(withoutKinds(once.nodes, once.edges).reason, /Node "Gauge" works its updates out once per step/);

    const single = model();
    sayKinds(single.nodes, single.edges);
    single.nodes[2].states[0].kind = 'update';
    assert.match(withoutKinds(single.nodes, single.edges).reason, /Relationship "Pipe" sets the value of "Other tank · Level" with a single equation/);

    const itself = model();
    sayKinds(itself.nodes, itself.edges);
    itself.nodes[1].sourceTerms[0].expressionModel.bindings.push({ kind: 'state', nodeId: 2, stateId: 21, symbol: 'reading' });
    assert.match(withoutKinds(itself.nodes, itself.edges).reason, /State "Gauge · Reading" reads itself/);
});

test('a state\'s kind and a node\'s updates pass through the canvas unchanged', () => {
    const context = {
        geometryFromDocument: () => null, serializeGeometry: () => null, stateValueText: (value) => ({ text: String(value), exact: true }),
        transformOf: () => ({ position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }), newId: () => 99,
        sourceTermExpressionModel: (definition, term) => term.expressionModel
    };
    const document = {
        id: 1, name: 'Tank', updates: 'settle', updatesLimit: 50, position: [0, 0, 0],
        states: [{ id: 11, name: 'Level', symbol: 'level', initialValue: 0, unit: '', kind: 'update' }], sourceTerms: []
    };
    const definition = nodeFromDocument(document, context);
    assert.equal(definition.states[0].kind, 'update');
    assert.equal(definition.updates, 'settle');
    assert.equal(definition.states[0].extraFields, undefined, 'A kind is a field the canvas knows, not one it only carries.');
    const written = nodeToDocument(definition, context);
    assert.equal(written.states[0].kind, 'update');
    assert.equal(written.updates, 'settle');
    assert.equal(written.updatesLimit, 50);
    const unsaid = nodeToDocument(nodeFromDocument({ ...document, updates: undefined, updatesLimit: undefined, states: [{ ...document.states[0], kind: undefined }] }, context), context);
    assert.ok(!('kind' in unsaid.states[0]) && !('updates' in unsaid), 'A file that says nothing is written saying nothing.');
});

test('a node in a subsystem that settles settles, with the largest limit given, and says which subsystem sets it', () => {
    const subsystems = [
        { id: 7, name: 'Outer', parentSubsystemId: null, updates: 'settle', updatesLimit: 50 },
        { id: 8, name: 'Middle', parentSubsystemId: 7 },
        { id: 9, name: 'Inner', parentSubsystemId: 8, updates: 'settle' }
    ];
    assert.deepEqual(settlingSubsystems({ subsystemId: 9 }, subsystems).map((item) => item.name), ['Inner', 'Outer']);
    const inner = nodeUpdates({ subsystemId: 9 }, true, subsystems);
    assert.deepEqual([inner.updates, inner.limit, inner.setBy?.name], ['settle', 50, 'Inner']);
    assert.equal(nodeUpdates({ subsystemId: 9, updates: 'settle', updatesLimit: 80 }, true, subsystems).limit, 80);
    assert.equal(nodeUpdates({ subsystemId: 9, updates: 'settle' }, true, subsystems).setBy, null, 'A node that says it settles is not set by its subsystem.');
    assert.deepEqual(nodeUpdates({ subsystemId: null }, true, subsystems), { updates: 'oncePerStep', limit: 1000, setBy: null, decidedBy: null });
    assert.deepEqual(nodeUpdates({ subsystemId: 8 }, true, [{ ...subsystems[0], updates: undefined }, subsystems[1]]).updates, 'oncePerStep');
});

test('an Update nothing reaches is written as a state nothing changes, however its node works its updates out', () => {
    const nodes = [{ id: 1, name: 'Setpoint', states: [{ id: 2, name: 'Setpoint', symbol: 'setpoint', initialValue: 20, kind: 'update' }], sourceTerms: [] }];
    const back = withoutKinds(nodes, []);
    assert.equal(back.reason, undefined, 'An input held by a host is not refused.');
    assert.deepEqual(back.nodes[0].states, [{ id: 2, name: 'Setpoint', symbol: 'setpoint', initialValue: 20 }]);
});

test('a node program\'s outputs into Updates are found, which settling does not cover', () => {
    const node = {
        id: 1, name: 'Heater', sourceTerms: [],
        states: [{ id: 11, name: 'Temperature', symbol: 'temperature', kind: 'rate' }, { id: 12, name: 'Power', symbol: 'power', kind: 'update' }],
        implementation: { kind: 'python', providerApiVersion: 2, outputs: [{ key: 'heating', stateId: 11 }, { key: 'power', stateId: 12 }] }
    };
    assert.deepEqual(nodeProgramUpdates(node, stateKinds([node], [])), [12], 'An output into an Update state, by its kind.');
    const older = { ...node, states: node.states.map(({ kind, ...state }) => state),
        implementation: { ...node.implementation, providerApiVersion: 1, outputs: [{ key: 'heating', stateId: 11 }, { key: 'power', stateId: 12, setsValue: true }] } };
    assert.deepEqual(nodeProgramUpdates(older, stateKinds([older], [])), [12], 'In a file that says no kinds, by its setsValue.');
    const ratesOnly = { ...node, implementation: { ...node.implementation, outputs: [{ key: 'heating', stateId: 11 }] } };
    assert.deepEqual(nodeProgramUpdates(ratesOnly, stateKinds([ratesOnly], [])), [], 'A program giving only rates sets no Update.');
    assert.deepEqual(nodeProgramUpdates({ id: 2, states: [] }, new Map()), [], 'A node with no program.');
});

test('the nearest that says decides: a node or a subsystem saying once per step inside one that settles stays once per step', () => {
    const subsystems = [
        { id: 7, name: 'Outer', parentSubsystemId: null, updates: 'settle', updatesLimit: 50 },
        { id: 8, name: 'Quiet', parentSubsystemId: 7, updates: 'oncePerStep' },
        { id: 9, name: 'Inner', parentSubsystemId: 8, updates: 'settle', updatesLimit: 20 },
        { id: 10, name: 'Plain', parentSubsystemId: 7 }
    ];
    const read = (node) => { const { updates, limit, setBy, decidedBy } = nodeUpdates(node, true, subsystems); return [updates, limit, setBy?.name ?? null, decidedBy?.name ?? null]; };
    assert.deepEqual(read({ subsystemId: 10 }), ['settle', 50, 'Outer', 'Outer'], 'Saying nothing, a node follows the nearest that says.');
    assert.deepEqual(read({ subsystemId: 10, updates: 'oncePerStep' }), ['oncePerStep', 50, null, null], 'A node saying once per step opts out of its subsystem\'s settling.');
    assert.deepEqual(read({ subsystemId: 8 }), ['oncePerStep', 1000, null, 'Quiet'], 'A subsystem saying once per step makes its contents once per step inside one that settles.');
    assert.deepEqual(read({ subsystemId: 9 }), ['settle', 20, 'Inner', 'Inner'], 'Inside that, one that settles settles again, its settling only reaching it.');
    assert.deepEqual(read({ subsystemId: 8, updates: 'settle' }), ['settle', 1000, null, null], 'A node saying settle settles wherever it is.');
    assert.equal(updatesDecidedBy({ subsystemId: null }, subsystems), null);
    assert.deepEqual(nodeUpdates({ subsystemId: 8, updates: 'oncePerStep' }, false, subsystems).updates, 'settle', 'A file that says no kind settles every node, as before.');
});

// Pump's flow = head / 2 + 1 and Tank's head = flow, relationships setting Updates, both nodes settling unless `settle` says not.
function pumpTank({ settle = true, kinds = true } = {}) {
    const update = (id, name, symbol) => ({ id, name, symbol, initialValue: 0.5, unit: 'm', ...(kinds ? { kind: 'update' } : {}) });
    const edge = (id, name, [from, readId, symbol], [to, setId], mathJson) => ({ id, name, directionality: 'directed', source: { nodeId: from, stateId: readId }, target: { nodeId: to, stateId: setId },
        parameters: [], equationModel: { bindings: [{ symbol, kind: 'state', role: 'source', nodeId: from, stateId: readId }], outputs: [{ role: 'target', stateId: setId, mathJson, setsValue: true }] } });
    return {
        format: 'konjugate', version: 1,
        nodes: [
            { id: 1, name: 'Pump', position: [0, 0, 0], states: [update(11, 'Flow', 'flow')], sourceTerms: [], ...(kinds && settle ? { updates: 'settle' } : {}) },
            { id: 2, name: 'Tank', position: [4, 2, 0], states: [update(21, 'Head', 'head')], sourceTerms: [], ...(kinds && settle ? { updates: 'settle' } : {}) }
        ],
        edges: [edge(5, 'Fill', [1, 11, 'flow'], [2, 21], 'flow'), edge(6, 'Back pressure', [2, 21, 'head'], [1, 11], ['Add', ['Divide', 'head', 2], 1])]
    };
}

test('a ring of settling Updates is found with its links, and a Previous step put on one cuts it there alone', () => {
    const [ring, ...others] = updateRings(pumpTank());
    assert.equal(others.length, 0);
    assert.deepEqual(ring, { states: [11, 21], links: [{ edgeId: 5, readStateId: 11, writeStateId: 21 }, { edgeId: 6, readStateId: 21, writeStateId: 11 }] });
    assert.deepEqual(updateRings(pumpTank({ settle: false })), [], 'Once per step, the ring goes round once a step and is not swept.');
    assert.equal(updateRings(pumpTank({ kinds: false })).length, 1, 'A file that says no kinds settles every node, so its ring is found.');
    const cuts = ringCuts(pumpTank(), ring);
    assert.deepEqual(cuts.map((cut) => cut.label), ['Fill: Pump · Flow → Tank · Head', 'Back pressure: Tank · Head → Pump · Flow']);

    let next = 100;
    const cut = cutRingWithPreviousStep(pumpTank(), cuts[1], () => next++);
    const previous = cut.nodes.find((node) => node.id === 100);
    assert.deepEqual([previous.name, previous.updates, previous.position, previous.states], ['Previous step', 'oncePerStep', [2, 1, 0],
        [{ id: 101, name: 'Previous', symbol: 'previous', initialValue: 0.5, unit: 'm', kind: 'update' }]], 'It starts where Tank\'s head starts, in its unit, once per step.');
    const copy = cut.edges.find((edge) => edge.id === 102);
    assert.deepEqual([copy.source, copy.target, copy.equationModel.mathJson, copy.equationModel.output], [{ nodeId: 2, stateId: 21 }, { nodeId: 100, stateId: 101 }, 'head', { role: 'target', stateId: 101 }]);
    const link = cut.edges.find((edge) => edge.id === 6);
    assert.deepEqual([link.source, link.equationModel.bindings, link.equationModel.outputs[0].mathJson], [{ nodeId: 100, stateId: 101 },
        [{ symbol: 'head', kind: 'state', role: 'source', nodeId: 100, stateId: 101 }], ['Add', ['Divide', 'head', 2], 1]], 'The link reads the Previous step, its equation as written.');
    assert.deepEqual(updateRings(cut), [], 'Cut, the ring is gone.');
    // In a subsystem that settles, the Previous step stays once per step, and in the subsystem of the node it copies.
    const inLoop = pumpTank();
    inLoop.nodes.forEach((node) => { delete node.updates; node.subsystemId = 8; });
    inLoop.subsystems = [{ id: 8, name: 'Loop', parentSubsystemId: null, updates: 'settle' }];
    const [loopRing] = updateRings(inLoop);
    const loopCut = cutRingWithPreviousStep(inLoop, ringCuts(inLoop, loopRing)[0], () => next++);
    assert.equal(loopCut.nodes.at(-1).subsystemId, 8);
    assert.deepEqual(updateRings(loopCut), [], 'Inside a settling subsystem the Previous step still cuts the ring.');
});

test('a link a Previous step cannot be put on alone is not offered, and a node program closes no ring', () => {
    const both = pumpTank();
    both.edges[1].directionality = 'bidirectional';
    const grouped = pumpTank();
    grouped.edges[1].groupId = 40;
    const readsTwo = pumpTank();
    readsTwo.nodes[1].states.push({ id: 22, name: 'Level', symbol: 'level', initialValue: 0, unit: 'm', kind: 'rate' });
    readsTwo.edges[1].equationModel.bindings.push({ symbol: 'level', kind: 'state', role: 'source', nodeId: 2, stateId: 22 });
    for (const [document, why] of [[both, 'a two-way relationship'], [grouped, 'a relationship in a group'], [readsTwo, 'a link reading another state at its source']]) {
        const [ring] = updateRings(document);
        assert.deepEqual(ringCuts(document, ring).map((cut) => cut.edgeId), [5], `Only Fill is offered beside ${why}.`);
    }
    const program = pumpTank();
    program.edges.splice(0, 1);
    program.nodes[1].implementation = { kind: 'python', providerApiVersion: 2, source: '', bindings: [{ key: 'flow', kind: 'state', nodeId: 1, stateId: 11 }], outputs: [{ key: 'head', stateId: 21 }] };
    assert.deepEqual(updateRings(program), [], 'A node program\'s values do not settle, so they close no ring.');
});

// One reader of each kind reading one state of each kind, as the proposal's table of what each read sees: Source (1) holds a
// Rate r, a once-per-step Update o, a settling Update s (Source settles; o is on its own node, 2) and a node program's value p
// (node 3); readers are once per step (4), settling (5) and a node program (6).
function readTable() {
    const update = (id, symbol) => ({ id, name: symbol.toUpperCase(), symbol, initialValue: 0, unit: '', kind: 'update' });
    const program = (bindings, outputs) => ({ kind: 'python', providerApiVersion: 2, source: '', bindings, outputs });
    const reads = [[11, 'r', 1], [21, 'o', 2], [12, 's', 1], [31, 'p', 3]];
    const nodes = [
        { id: 1, name: 'Source', updates: 'settle', states: [{ id: 11, name: 'R', symbol: 'r', initialValue: 0, unit: '', kind: 'rate' }, update(12, 's')], sourceTerms: [] },
        { id: 2, name: 'Once', states: [update(21, 'o')], sourceTerms: [] },
        { id: 3, name: 'Program', states: [update(31, 'p')], sourceTerms: [], implementation: program([], [{ key: 'p', stateId: 31 }]) },
        { id: 4, name: 'Once reader', states: reads.map(([id]) => update(400 + id, `w${id}`)), sourceTerms: [] },
        { id: 5, name: 'Settling reader', updates: 'settle', states: reads.map(([id]) => update(500 + id, `w${id}`)), sourceTerms: [] },
        { id: 6, name: 'Program reader', states: [update(61, 'q')], sourceTerms: [],
            implementation: program(reads.map(([id, symbol, nodeId]) => ({ key: symbol, kind: 'state', nodeId, stateId: id })), [{ key: 'q', stateId: 61 }]) }
    ];
    const edges = [];
    for (const reader of [4, 5]) {
        for (const [id, symbol, nodeId] of reads) {
            edges.push({ id: reader * 1000 + id, name: `${symbol} into ${reader}`, directionality: 'directed', source: { nodeId, stateId: id }, target: { nodeId: reader, stateId: reader * 100 + id }, parameters: [],
                equationModel: { latex: symbol, output: { role: 'target', stateId: reader * 100 + id }, mathJson: symbol, bindings: [{ kind: 'state', role: 'source', nodeId, stateId: id, symbol }] } });
        }
    }
    return { format: 'konjugate', version: 1, nodes, edges };
}

test('what each read sees: a step late or not, as the proposal\'s table and the engine say', () => {
    const { reads } = lateReads(readTable());
    const steps = (stateId, readStateId) => reads.find((read) => read.stateId === stateId && read.readStateId === readStateId)?.steps;
    // Reading a Rate, a once-per-step Update, a settling Update, a node program's value.
    assert.deepEqual([11, 21, 12, 31].map((id) => steps(400 + id, id)), [0, 1, 1, 1], 'A once-per-step Update: only a Rate is read as at the end of the step.');
    assert.deepEqual([11, 21, 12, 31].map((id) => steps(500 + id, id)), [0, 0, 0, 1], 'A settling Update: only a node program\'s value is a step late.');
    assert.deepEqual([11, 21, 12, 31].map((id) => steps(61, id)), [0, 1, 1, 1], 'A node program: only a Rate is read as at the end of the step.');
    assert.match(reads.find((read) => read.stateId === 421).why, /Once reader works its updates out once per step/);
    assert.match(reads.find((read) => read.stateId === 531).why, /Program's program sets its values after the step/);
    assert.match(reads.find((read) => read.stateId === 61 && read.readStateId === 21).why, /Program reader's program reads the updates as they were at the start of the step/);
});

test('how far an Update is behind: the longest chain of late reads, and a ring that goes round once a step', () => {
    // The node programs table's third row: a = t, a node program p copying a, and a settling b reading p: b is 2 steps behind a.
    const update = (id, name, symbol) => ({ id, name, symbol, initialValue: 0, unit: '', kind: 'update' });
    const copy = (id, nodeId, read) => ({ id, name: `Copy ${id}`, directionality: 'directed', source: { nodeId, stateId: read }, target: { nodeId: Math.floor(id / 10), stateId: id }, parameters: [],
        equationModel: { latex: 'v', output: { role: 'target', stateId: id }, mathJson: 'v', bindings: [{ kind: 'state', role: 'source', nodeId, stateId: read, symbol: 'v' }] } });
    const chain = {
        nodes: [
            { id: 1, name: 'Clock', updates: 'settle', states: [update(11, 'A', 'a')], sourceTerms: [] },
            { id: 2, name: 'Middle', updates: 'settle', states: [update(21, 'P', 'p')], sourceTerms: [], implementation: { kind: 'python', providerApiVersion: 2, source: '', bindings: [{ key: 'v', kind: 'state', nodeId: 1, stateId: 11 }], outputs: [{ key: 'v', stateId: 21 }] } },
            { id: 3, name: 'Reader', updates: 'settle', states: [update(31, 'B', 'b')], sourceTerms: [] }
        ],
        edges: [copy(31, 2, 21)]
    };
    const { behind, stateName } = lateReads(chain);
    assert.deepEqual(behind.get(21), { steps: 1, from: 11 });
    assert.deepEqual(behind.get(31), { steps: 2, from: 11 });
    assert.equal(stateName(11), 'Clock · A');
    assert.equal(behind.has(11), false, 'A state behind by nothing is left out.');
    // A ring of once-per-step Updates goes round once a step.
    const ring = { nodes: [{ id: 1, name: 'Pump', states: [update(11, 'Flow', 'flow')], sourceTerms: [] }, { id: 2, name: 'Tank', states: [update(21, 'Head', 'head')], sourceTerms: [] }], edges: [copy(21, 1, 11), copy(11, 2, 21)] };
    assert.deepEqual([...lateReads(ring).behind.entries()], [[21, { ring: true }], [11, { ring: true }]].sort((a, b) => b[0] - a[0]));
    ring.nodes.forEach((node) => { node.updates = 'settle'; });
    assert.equal(lateReads(ring).behind.size, 0, 'A settling ring is swept within the step: nothing in it is behind.');
});

test('a node program in the older format, or an FMU, reads everything a step late: Updates, Rates and the time alike', () => {
    // a = t settling; Older's p is its older-format program's copy of a, and settling b reads p; Older's q reads the Rate r.
    const update = (id, name, symbol) => ({ id, name, symbol, initialValue: 0, unit: '', kind: 'update' });
    for (const implementation of [
        { kind: 'python', providerApiVersion: 1, source: '' },
        { kind: 'fmi', fmuId: 'copy', fmuVersion: '1' }
    ]) {
        const document = {
            nodes: [
                { id: 1, name: 'Clock', updates: 'settle', states: [update(11, 'A', 'a'), { id: 12, name: 'R', symbol: 'r', initialValue: 0, unit: '', kind: 'rate' }], sourceTerms: [] },
                { id: 2, name: 'Older', updates: 'settle', states: [update(21, 'P', 'p'), update(22, 'Q', 'q')], sourceTerms: [],
                    implementation: { ...implementation, bindings: [{ key: 'a', kind: 'state', nodeId: 1, stateId: 11 }, { key: 'r', kind: 'state', nodeId: 1, stateId: 12 }, { key: 't', kind: 'time' }],
                        outputs: [{ key: 'p', stateId: 21, setsValue: true }, { key: 'q', stateId: 22, setsValue: true }] } },
                { id: 3, name: 'Reader', updates: 'settle', states: [update(31, 'B', 'b')], sourceTerms: [] }
            ],
            edges: [{ id: 5, name: 'Read p', directionality: 'directed', source: { nodeId: 2, stateId: 21 }, target: { nodeId: 3, stateId: 31 }, parameters: [],
                equationModel: { latex: 'v', output: { role: 'target', stateId: 31 }, mathJson: 'v', bindings: [{ kind: 'state', role: 'source', nodeId: 2, stateId: 21, symbol: 'v' }] } }]
        };
        const { reads, behind, stateName } = lateReads(document);
        const steps = (stateId, readStateId) => reads.find((read) => read.stateId === stateId && read.readStateId === readStateId && !read.rate)?.steps;
        assert.equal(steps(21, 11), 1, `${implementation.kind}: it reads a settling Update a step late.`);
        assert.equal(steps(21, 12), 1, `${implementation.kind}: it reads a Rate a step late, as at the start of the step.`);
        assert.equal(steps(21, null), 1, `${implementation.kind}: it reads the time a step late.`);
        assert.equal(steps(31, 21), 0, `${implementation.kind}: its value is read as at the end of the step.`);
        assert.deepEqual(behind.get(31), { steps: 1, from: 11 }, `${implementation.kind}: b, through it, is a step behind a.`);
        assert.deepEqual(behind.get(22), { steps: 1, from: 11 }, `${implementation.kind}: q is a step behind.`);
        assert.match(reads.find((read) => read.stateId === 21 && read.readStateId === 12).why, /advances over the step from what it read at its start/);
        assert.equal(stateName(null), 'the time');
    }
});

// A large model: 4,000 nodes and 16,000 relationships between their Updates, half the nodes settling. Finding its rings and what it
// reads late each take one walk over the model, not one for each relationship (which took about 3 s each at this size).
test('rings and late reads of a model of 4,000 nodes and 16,000 relationships are found in well under a second and a half', () => {
    const count = 4000;
    const nodes = Array.from({ length: count }, (_, index) => ({ id: index + 1, name: `N${index + 1}`, ...(index % 2 ? { updates: 'settle' } : {}), sourceTerms: [],
        states: [{ id: (index + 1) * 10, name: 'X', symbol: 'x', initialValue: 0, unit: '', kind: 'update' }] }));
    const edges = [];
    for (let index = 0; index < count; ++index) {
        for (let link = 1; link <= 4; ++link) {
            const from = index + 1;
            const to = ((index + link * 7) % count) + 1;
            edges.push({ id: 1e7 + index * 4 + link, name: `Link ${from}-${to}`, directionality: 'directed', source: { nodeId: from, stateId: from * 10 }, target: { nodeId: to, stateId: to * 10 }, parameters: [],
                equationModel: { latex: 'v', output: { role: 'target', stateId: to * 10 }, mathJson: ['Multiply', 0.1, 'v'], bindings: [{ kind: 'state', role: 'source', nodeId: from, stateId: from * 10, symbol: 'v' }] } });
        }
    }
    for (const [name, find] of [['lateReads', () => lateReads({ nodes, edges })], ['updateRings', () => updateRings({ nodes, edges })]]) {
        const started = performance.now();
        find();
        const elapsed = performance.now() - started;
        assert.ok(elapsed < 1500, `${name} took ${Math.round(elapsed)} ms.`);
    }
});

test('a node program that settles (change 1) reads and is read as a settling Update, closes rings, and needs no hint', () => {
    // The node programs table's settling row: a = t, a program copying a that settles on a node worked out once per step, b reading it.
    const update = (id, name, symbol) => ({ id, name, symbol, initialValue: 0, unit: '', kind: 'update' });
    const settling = { kind: 'python', providerApiVersion: 2, source: '', updates: 'settle', bindings: [{ key: 'v', kind: 'state', nodeId: 1, stateId: 11 }], outputs: [{ key: 'v', stateId: 21 }] };
    const chain = {
        nodes: [
            { id: 1, name: 'Clock', updates: 'settle', states: [update(11, 'A', 'a')], sourceTerms: [] },
            { id: 2, name: 'Middle', states: [update(21, 'P', 'p')], sourceTerms: [], implementation: settling },
            { id: 3, name: 'Reader', updates: 'settle', states: [update(31, 'B', 'b')], sourceTerms: [] }
        ],
        edges: [{ id: 5, name: 'Read p', directionality: 'directed', source: { nodeId: 2, stateId: 21 }, target: { nodeId: 3, stateId: 31 }, parameters: [],
            equationModel: { latex: 'v', output: { role: 'target', stateId: 31 }, mathJson: 'v', bindings: [{ kind: 'state', role: 'source', nodeId: 2, stateId: 21, symbol: 'v' }] } }]
    };
    const { reads, behind } = lateReads(chain);
    assert.deepEqual(reads.filter((read) => read.steps > 0), [], 'Settling, nothing in the chain is a step late.');
    assert.equal(behind.size, 0);
    assert.equal(programSettles(chain.nodes[1]), true);
    assert.deepEqual(nodeProgramUpdates(chain.nodes[1], stateKinds(chain.nodes, chain.edges)), [], 'Settling covers it, so no hint says otherwise.');
    assert.equal(programSettles({ implementation: { ...settling, providerApiVersion: 1 } }), false, 'Only a program in the current format settles.');
    // Closing a ring: Clock's a = b (a relationship), so a -> program -> p -> b -> a is a ring of settling Updates.
    const ring = structuredClone(chain);
    ring.edges.push({ id: 6, name: 'Back', directionality: 'directed', source: { nodeId: 3, stateId: 31 }, target: { nodeId: 1, stateId: 11 }, parameters: [],
        equationModel: { latex: 'v', output: { role: 'target', stateId: 11 }, mathJson: 'v', bindings: [{ kind: 'state', role: 'source', nodeId: 3, stateId: 31, symbol: 'v' }] } });
    assert.deepEqual(updateRings(ring).map((found) => found.states), [[11, 21, 31]], 'A ring through a settling program is a ring of settling Updates.');
    delete ring.nodes[1].implementation.updates;
    assert.deepEqual(updateRings(ring), [], 'A program that does not settle closes no such ring.');
});
