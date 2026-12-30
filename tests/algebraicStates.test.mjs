/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Algebraic states in the app's modules (docs/proposals/algebraicConstraints.md, stage 2): what the file holds for them (src/algebraicStates.mjs)
// and how each writer keeps it, and every export writing a model with one (stage 5; an SSP refusing a block across components by name). The engine's runs of them are
// tests/engine/algebraicConstraints.mjs.

import assert from 'node:assert/strict';
import test from 'node:test';
import { algebraicBlocks, algebraicStatesRequirement, algebraicStatesSentinelName, firstAlgebraicState, hasAlgebraicStates, markAlgebraicStates } from '../src/algebraicStates.mjs';
import { generateStandaloneProgram } from '../src/codeExport.mjs';
import { generateFmiModel } from '../src/fmiCodeGen.mjs';
import { generateFmiModelExchangeModel } from '../src/fmiModelExchangeCodeGen.mjs';
import { englishText } from '../src/i18n.mjs';
import { heldRelationshipArrays, fileFormOfHeld } from '../src/relationshipArrays.mjs';
import { planSspExport } from '../src/sspExport.mjs';
import { diodeClamp } from './engine/fixtures/algebraicModels.mjs';
import { chainedGains } from './sspExportCases.mjs';
import { instancePorts } from '../src/components.mjs';

const refusal = (run) => {
    try {
        run();
    } catch (error) {
        return { key: error.key, values: error.values };
    }
    return null;
};

test('every export writes a model with an algebraic state (stage 5): the code solves it, the FMUs hold it, the SSP keeps it in one FMU', () => {
    const { document } = diodeClamp();
    const named = { node: 'Junction', state: 'Voltage' };
    assert.deepEqual(firstAlgebraicState(document), named);
    // The Newton header pasted, the block's residual written, the junction's voltage solved at the start (the engine's numbers are
    // tests/engine/constraintExport.mjs's).
    const cpp = generateStandaloneProgram(document, 'cpp');
    assert.match(cpp, /void solveInstantBlock\(Block& block/);
    assert.match(cpp, /instantAccept\(konjugate::integrators::InstantSolve::start, 0\.0, globalState, true\);/);
    const python = generateStandaloneProgram(document, 'python');
    assert.match(python, /def solve_instant_block\(/);
    assert.match(python, /instant_accept\(INSTANT_START, 0\.0, global_state, True\)/);
    assert.match(generateFmiModel(document).source, /instantAccept\(/);
    assert.match(generateFmiModelExchangeModel(document).source, /refreshInstant\(\)/);
    const plan = planSspExport(document, { name: 'Diode clamp' });
    assert.deepEqual(plan.problems, [], 'A block inside the part Konjugate builds is solved in its FMU.');
    for (const key of ['codeExport.constraints', 'fmiExport.constraints', 'sspExport.constraints']) assert.equal(englishText(key, named), key, `${key} is gone.`);
});

test('an SSP with Components as their own FMUs refuses a block across components by name, and offers the forms that keep it in one FMU', () => {
    const { document, instances } = chainedGains();
    const y = instancePorts(document, instances.GainB).find((port) => port.declared && port.name === 'y');
    // GainB's output and the sink found together: the sink's balance reads the output, the output's reads the sink.
    for (const definition of document.subsystemDefinitions) for (const node of definition.document.nodes) for (const state of node.states) if (state.symbol === 'y') state.kind = 'algebraic';
    for (const node of document.nodes) for (const state of node.states) if (node.subsystemId != null && state.symbol === 'y') state.kind = 'algebraic';
    document.nodes.find((node) => node.id === 1005).states[0].kind = 'algebraic';
    document.edges.push({
        id: 2004, name: 'Back', source: { nodeId: 1005, stateId: 1006 }, target: { nodeId: y.nodeId, stateId: y.stateId }, directionality: 'directed', equation: '-w',
        equationModel: { latex: '-w', output: { role: 'target', stateId: y.stateId }, bindings: [{ kind: 'state', role: 'source', nodeId: 1005, stateId: 1006, symbol: 'w' }], mathJson: ['Negate', 'w'] }, parameters: []
    });
    const across = planSspExport(structuredClone(document), { name: 'Chained gains', componentFmus: true }).problems.filter((problem) => problem.key === 'sspExport.constraintAcrossComponents');
    assert.deepEqual(across.map((problem) => problem.values), [{ block: 'Output.Y', components: 'ChainedGains, GainB' }, { block: 'Sink.Z', components: 'ChainedGains, GainB' }]);
    assert.match(englishText(across[0].key, across[0].values), /Output\.Y.*ChainedGains, GainB.*Components as their own FMUs.*Konjugate project/);
    // Without the option the whole of it is the one FMU Konjugate builds, which solves the block.
    assert.deepEqual(planSspExport(structuredClone(document), { name: 'Chained gains' }).problems.filter((problem) => problem.key === 'sspExport.constraintAcrossComponents'), []);
    // GainA's output, found alone inside GainA, is no block across components.
    assert.equal(across.some((problem) => problem.values.components.includes('GainA')), false);
});

test('"algebraic" means one thing: the cycle of values set at once is said in Updates', () => {
    const text = englishText('codeExport.algebraicCycle', { node: 'Tank' });
    assert.match(text, /Update/);
    assert.doesNotMatch(text, /[Aa]lgebraic/);
});

test('the file form: the sentinel comes back after the app\'s held form drops it, and goes with the last algebraic state', () => {
    const { document } = diodeClamp();
    assert.equal(document.edges[0].sentinel, algebraicStatesRequirement);
    assert.equal(document.edges[0].name, algebraicStatesSentinelName);
    assert.ok(document.requires.includes(algebraicStatesRequirement));
    // As the app holds it (relationship arrays' held form takes every sentinel out), then as Save writes it: byte for byte the file.
    const held = heldRelationshipArrays(document);
    assert.equal(held.edges.some((edge) => edge.sentinel !== undefined), false);
    const saved = markAlgebraicStates(fileFormOfHeld(held));
    assert.equal(JSON.stringify(saved), JSON.stringify(document));
    // Its last algebraic state made a Rate: no requirement and no sentinel.
    const rate = structuredClone(held);
    rate.nodes[0].states[0].kind = 'rate';
    const plain = markAlgebraicStates(fileFormOfHeld(rate));
    assert.equal(hasAlgebraicStates(plain), false);
    assert.equal(plain.requires, undefined);
    assert.equal(plain.edges.some((edge) => edge.sentinel !== undefined), false);
});

test('a definition held in the file that has an algebraic state needs the requirement too', () => {
    const { document } = diodeClamp();
    const held = heldRelationshipArrays(document);
    const outer = { format: 'konjugate', version: 1, metadata: { units: 'SI' }, runConfigurations: [], nodes: [], edges: [], subsystemDefinitions: [{ id: 900, document: held }] };
    assert.equal(hasAlgebraicStates(outer), true);
    assert.deepEqual(firstAlgebraicState(outer), { node: 'Junction', state: 'Voltage' });
});

test('released v1.4.15 and v2.3.5 refuse a component holding an algebraic state by name, placed or opened; this version places it and saves it again byte for byte', async () => {
    const { componentDocumentOf, componentCopyOf, migrateLegacySubsystems, placeComponent } = await import('../src/components.mjs');
    const { placeComponentAsReleased: placeInV1 } = await import('./fixtures/olderVersions/v1.4.15/readers/componentPlacement.mjs');
    const { placeComponentAsReleased: placeInV2 } = await import('./fixtures/olderVersions/v2.3.5/readers/componentPlacement.mjs');
    const { hydrateProjectDocument: openInV1 } = await import('./fixtures/olderVersions/v1.4.15/readers/projectDocument.mjs');
    const { hydrateProjectDocument: openInV2 } = await import('./fixtures/olderVersions/v2.3.5/readers/projectDocument.mjs');
    const held = heldRelationshipArrays(diodeClamp().document);
    const project = structuredClone(held);
    project.subsystems = [{ id: 9000, name: 'Clamp', parentSubsystemId: null, position: [0, 0, 0] }];
    project.nodes.forEach((node) => { node.subsystemId = 9000; });
    const document = migrateLegacySubsystems(project);
    const file = JSON.parse(JSON.stringify(componentDocumentOf(document, 9000)));
    assert.ok(file.requires.includes(algebraicStatesRequirement));
    const sentinel = file.edges[0];
    assert.equal(sentinel.sentinel, algebraicStatesRequirement);
    assert.ok(file.nodes.some((node) => node.id === sentinel.source.nodeId), 'The sentinel is at a node of the component, which a released placement keeps.');
    const empty = () => ({ format: 'konjugate', version: 1, metadata: { units: 'SI' }, runConfigurations: [], nodes: [], edges: [] });
    const copied = componentCopyOf(document, 9000).document;
    for (const [what, component] of [['file', file], ['copied subsystem', copied]]) {
        for (const [place, open, message] of [
            [placeInV1, openInV1, `Edge “${algebraicStatesSentinelName}” references a missing source state.`],
            [placeInV2, openInV2, `The relationship “${algebraicStatesSentinelName}” references a missing state at its from end.`]
        ]) {
            assert.throws(() => place(empty(), structuredClone(component)), { message }, `${what} placed`);
            assert.throws(() => open(structuredClone(component)), { message }, `${what} opened`);
        }
    }
    // This version places it (the sentinel left out of the definition it holds) and writes it again as it was.
    const placed = placeComponent(empty(), structuredClone(file));
    const definition = placed.document.subsystemDefinitions[0].document;
    assert.equal(definition.edges.some((edge) => edge.sentinel !== undefined), false);
    assert.equal(JSON.stringify(componentDocumentOf(placed.document, placed.subsystemId).edges[0]), JSON.stringify(sentinel));
    // The project file holding it: the requirement and a sentinel at the top, and one in the definition it holds.
    const saved = markAlgebraicStates(fileFormOfHeld(placed.document));
    assert.deepEqual(saved.requires, [algebraicStatesRequirement]);
    assert.equal(saved.edges[0].sentinel, algebraicStatesRequirement);
    assert.equal(saved.subsystemDefinitions[0].document.edges[0].sentinel, algebraicStatesRequirement);
    assert.equal(JSON.stringify(markAlgebraicStates(fileFormOfHeld(heldRelationshipArrays(JSON.parse(JSON.stringify(saved)))))), JSON.stringify(saved));
});

test('constraintUnitsDiffer: parts of one algebraic state\'s equation in different units are said, parts in one unit are not', async () => {
    const { constraintUnitIssues, expressionDimensions } = await import('../src/constraintUnits.mjs');
    const { parseUnit } = await import('../src/units.mjs');
    const units = { v: parseUnit('V').dimensions, r: parseUnit('Ω').dimensions, i: parseUnit('A').dimensions, t: parseUnit('s').dimensions };
    const of = (symbol) => units[symbol] ?? null;
    assert.deepEqual(expressionDimensions(['Divide', 'v', 'r'], of), units.i);
    assert.deepEqual(expressionDimensions(['Add', ['Divide', 'v', 'r'], ['Negate', 'i'], 3], of), units.i);
    assert.equal(expressionDimensions(['Add', 'v', 'i'], of), null, 'A sum of a voltage and a current has no dimensions.');
    assert.equal(expressionDimensions(['Multiply', 2, 3], of), 'any');
    // The diode clamp's junction: every part in amperes.
    const { document } = diodeClamp();
    assert.deepEqual(constraintUnitIssues(document), []);
    // A part in volts beside the others in amperes.
    const broken = structuredClone(document);
    const junction = broken.nodes.find((node) => node.name === 'Junction');
    const voltage = junction.states[0];
    junction.sourceTerms.push({
        id: 990, state: voltage.symbol, expression: 'voltage - 1',
        expressionModel: { latex: 'voltage - 1', output: { stateId: voltage.id }, mathJson: ['Add', 'voltage', -1], bindings: [{ kind: 'state', nodeId: junction.id, stateId: voltage.id, symbol: 'voltage' }] }
    });
    const issues = constraintUnitIssues(broken);
    assert.equal(issues.length, 1);
    assert.equal(issues[0].code, 'constraintUnitsDiffer');
    assert.equal(issues[0].severity, 'warning');
    assert.equal(issues[0].message, "Junction's Voltage is found so that its parts sum to zero, but its equation adds a current (Junction's own part) to a voltage (Junction's own part). Give every part the unit of the balance.");
});

test('algebraicBlocks: the states solved together, as the editor\'s "solved together with ›" names them', async () => {
    const { algebraicBlocks } = await import('../src/algebraicStates.mjs');
    const { createModel, difference, parameter, state } = await import('../benchmarks/lib/project.mjs');
    const { fourBar, rlcCircuit, robertsonDae } = await import('./engine/fixtures/algebraicModels.mjs');
    const blocksOf = (document) => algebraicBlocks(document.nodes, document.edges);
    // A block of one: the diode clamp's junction, Robertson's third species, the RLC's junction.
    const clamp = diodeClamp();
    assert.deepEqual(blocksOf(clamp.document).map((block) => block.states), [[clamp.voltage]]);
    const robertson = robertsonDae();
    assert.deepEqual(blocksOf(robertson.document).map((block) => block.states), [[robertson.ids[2]]]);
    assert.deepEqual(blocksOf(rlcCircuit().document).map((block) => block.states.length), [1]);
    // The four-bar's two angles: each residual reads both, one block of two, in one node.
    const linkage = fourBar();
    const [together] = blocksOf(linkage.document);
    assert.deepEqual(together.states, [linkage.b, linkage.c].sort((a, b) => a - b));
    assert.deepEqual(together.nodeIds, [linkage.document.nodes[0].id]);
    // Two junctions coupled by a two-way relationship: one block across two nodes, the relationship among its links; a third junction
    // that only reads them is a block of its own after them.
    const model = createModel('Two junctions');
    const first = model.node('First', { states: [['v', 'Voltage', 0, 'V', 'algebraic']] });
    const second = model.node('Second', { states: [['v', 'Voltage', 0, 'V', 'algebraic']] });
    const third = model.node('Third', { states: [['v', 'Voltage', 0, 'V', 'algebraic']] });
    model.sourceTerm(first, 'v', difference(1, 'v'), { v: state(first, 'v') });
    model.sourceTerm(second, 'v', difference(0, 'v'), { v: state(second, 'v') });
    model.edge('Link', first, second, 'v', difference('a', 'b'), { a: state(first, 'v'), b: state(second, 'v'), g: parameter('G', 1, 'S') }, { twoWay: true });
    model.sourceTerm(third, 'v', difference('w', 'v'), { w: state(second, 'v'), v: state(third, 'v') });
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
    const blocks = blocksOf(document);
    assert.equal(blocks.length, 2);
    const pair = blocks.find((block) => block.states.length === 2);
    assert.deepEqual(pair.states, [first.stateIds.v, second.stateIds.v]);
    assert.deepEqual(pair.nodeIds, [first.id, second.id]);
    assert.deepEqual(pair.links.map((link) => link.edgeId), [document.edges.find((edge) => edge.name === 'Link').id]);
    assert.deepEqual(blocks.find((block) => block.states.length === 1).states, [third.stateIds.v]);
    // Nothing algebraic: no blocks.
    const plain = structuredClone(linkage.document);
    plain.nodes[0].states.forEach((item) => { item.kind = 'rate'; });
    assert.deepEqual(blocksOf(plain), []);
});

// Three junctions in a row, each linked to the next by the same two-way relationship: the first driven to 1, the last to 0. One block of
// three, however the links are held.
async function junctionRow() {
    const { createModel, difference, state } = await import('../benchmarks/lib/project.mjs');
    const model = createModel('Junction row');
    const junctions = [1, 2, 3].map((place) => model.node(`Junction ${place}`, { states: [['v', 'Voltage', 0, 'V', 'algebraic']] }));
    model.sourceTerm(junctions[0], 'v', difference(1, 'v'), { v: state(junctions[0], 'v') });
    model.sourceTerm(junctions[2], 'v', difference(0, 'v'), { v: state(junctions[2], 'v') });
    for (let place = 0; place < 2; ++place) {
        const [from, to] = [junctions[place], junctions[place + 1]];
        model.edge(`Link ${place + 1}–${place + 2}`, from, to, 'v', difference('a', 'b'), { a: state(from, 'v'), b: state(to, 'v') }, { twoWay: true });
    }
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
    return { document, states: junctions.map((junction) => junction.stateIds.v) };
}

test('algebraicBlocks: an array\'s members between algebraic states join their block, as the engine solves it', async () => {
    const { packRelationshipArrays, storeAsRelationshipArray } = await import('../src/relationshipArrays.mjs');
    const { document, states } = await junctionRow();
    assert.deepEqual(algebraicBlocks(document.nodes, document.edges).map((block) => block.states), [states]);
    // The links stored as one array, held packed as a file holds it: its members are no relationships of the document, yet they link the
    // three junctions just the same.
    const { document: unpacked, record } = storeAsRelationshipArray(document, document.edges.filter((edge) => edge.sentinel === undefined).map((edge) => edge.id), { id: 5000, name: 'Link' });
    const packed = packRelationshipArrays(unpacked);
    assert.equal(packed.edges.filter((edge) => edge.sentinel === undefined).length, 0);
    const blocks = algebraicBlocks(packed.nodes, packed.edges, { relationshipArrays: packed.relationshipArrays });
    assert.deepEqual(blocks.map((block) => block.states), [states]);
    assert.deepEqual(blocks[0].links.map((link) => link.edgeId), unpacked.edges.filter((edge) => edge.arrayId === record.id).map((edge) => edge.id).sort((a, b) => a - b));
    // As the editor reads them: a member or two among its relationships, the others given by the node they touch.
    const held = unpacked.edges.filter((edge) => edge.arrayId === record.id);
    const membersTouching = (nodeId) => held.filter((edge) => edge.source.nodeId === nodeId || edge.target.nodeId === nodeId);
    assert.deepEqual(algebraicBlocks(packed.nodes, [held[0]], { membersTouching }).map((block) => block.states), [states]);
});

test('algebraicBlocks: an FMU\'s output between algebraic states joins their block, as the engine solves it', () => {
    // Junction A balances 1 - a against the FMU's output y; the FMU reads junction B for its input u; junction B balances a - b. The FMU's
    // output depends on its input at the same instant (no dependencies declared), so a, y and b are one block, y's state among its states.
    const fmu = { id: 1, name: 'Gain FMU', states: [{ id: 11, name: 'y', symbol: 'y', initialValue: 0, kind: 'rate' }], sourceTerms: [],
        implementation: { kind: 'fmi', interface: 'modelExchange', outputs: [{ key: 'y', stateId: 11 }], bindings: [{ key: 'u', kind: 'state', stateId: 31 }] } };
    const a = { id: 2, name: 'A', states: [{ id: 21, name: 'a', symbol: 'a', initialValue: 0, kind: 'algebraic' }],
        sourceTerms: [{ id: 22, state: 'a', expressionModel: { output: { stateId: 21 }, bindings: [{ kind: 'state', nodeId: 2, stateId: 21, symbol: 'a' }, { kind: 'state', nodeId: 1, stateId: 11, symbol: 'y' }] } }] };
    const b = { id: 3, name: 'B', states: [{ id: 31, name: 'b', symbol: 'b', initialValue: 0, kind: 'algebraic' }],
        sourceTerms: [{ id: 32, state: 'b', expressionModel: { output: { stateId: 31 }, bindings: [{ kind: 'state', nodeId: 2, stateId: 21, symbol: 'a' }, { kind: 'state', nodeId: 3, stateId: 31, symbol: 'b' }] } }] };
    const blocks = algebraicBlocks([fmu, a, b], []);
    assert.deepEqual(blocks.map((block) => block.states), [[11, 21, 31]]);
    assert.deepEqual(blocks[0].nodeIds, [1, 2, 3]);
    // Read only by A (its input not bound to B): the FMU's output is worked out first, and A and B are each a block of their own, A's first.
    const unbound = structuredClone(fmu);
    unbound.implementation.bindings = [];
    assert.deepEqual(algebraicBlocks([unbound, a, b], []).map((block) => block.states), [[21], [31]]);
    // A ring of FMU outputs alone is no algebraic state's block.
    const ring = structuredClone(fmu);
    ring.implementation.bindings = [{ key: 'u', kind: 'state', stateId: 11 }];
    assert.deepEqual(algebraicBlocks([ring, { ...a, sourceTerms: [] }], []).map((block) => block.states), []);
});

// The diode clamp in a top-level subsystem "Clamp", with a lamp (no algebraic state) in "Lamp" and a second junction in "Second", as the app
// holds the project.
async function clampInSubsystems() {
    const { migrateLegacySubsystems } = await import('../src/components.mjs');
    const held = heldRelationshipArrays(diodeClamp().document);
    const project = structuredClone(held);
    const junction = project.nodes.find((node) => node.name === 'Junction');
    const lamp = { id: 7001, name: 'Lamp', position: [0, 4, 0], states: [{ id: 7002, name: 'Brightness', symbol: 'b', initialValue: 0, unit: '', kind: 'rate' }], sourceTerms: [] };
    const second = structuredClone(junction);
    second.id = 7003;
    second.name = 'Second junction';
    second.states[0].id = 7004;
    second.sourceTerms = [{ id: 7005, state: 'voltage', expression: '1 - voltage', expressionModel: { latex: '1 - voltage', output: { stateId: 7004 }, mathJson: ['Add', 1, ['Negate', 'voltage']], bindings: [{ kind: 'state', nodeId: 7003, stateId: 7004, symbol: 'voltage' }] } }];
    delete second.parameters;
    project.nodes.push(lamp, second);
    project.subsystems = [{ id: 9000, name: 'Clamp', parentSubsystemId: null, position: [0, 0, 0] }, { id: 9001, name: 'Lamp', parentSubsystemId: null, position: [0, 4, 0] }, { id: 9002, name: 'Second', parentSubsystemId: null, position: [0, 8, 0] }];
    project.nodes.forEach((node) => { node.subsystemId = node.id === 7001 ? 9001 : node.id === 7003 ? 9002 : 9000; });
    return migrateLegacySubsystems(project);
}

test('released v1.4.15 and v2.3.5 refuse a subsystem holding an algebraic state placed out of a project file, saying why on the card, and place one without as before', async () => {
    const { placeSubsystemOfProjectAsReleased: placeSubsystemInV1, describeComponentDocument: describeInV1 } = await import('./fixtures/olderVersions/v1.4.15/readers/componentPlacement.mjs');
    const { placeSubsystemOfProjectAsReleased: placeSubsystemInV2 } = await import('./fixtures/olderVersions/v2.3.5/readers/componentPlacement.mjs');
    const { algebraicStatesNotice } = await import('../src/algebraicStates.mjs');
    const document = await clampInSubsystems();
    const fileText = JSON.stringify(markAlgebraicStates(fileFormOfHeld(document)));
    const file = JSON.parse(fileText);
    // A sentinel for the project, at its first algebraic state's node, and one more in each other top-level subsystem holding one.
    const sentinels = file.edges.filter((edge) => edge.sentinel === algebraicStatesRequirement);
    assert.deepEqual(sentinels.map((edge) => edge.source.nodeId), [file.nodes.find((node) => node.name === 'Junction').id, 7003]);
    assert.equal(new Set(sentinels.map((edge) => edge.id)).size, 2);
    // Opened and saved again, byte for byte.
    assert.equal(JSON.stringify(markAlgebraicStates(fileFormOfHeld(heldRelationshipArrays(JSON.parse(fileText))))), fileText);
    const empty = { format: 'konjugate', version: 1, metadata: { units: 'SI' }, runConfigurations: [], nodes: [], edges: [] };
    const offered = describeInV1(file).subsystems;
    assert.deepEqual(offered.map((item) => item.name), ['Clamp', 'Lamp', 'Second']);
    for (const [place, message] of [
        [placeSubsystemInV1, `Edge “${algebraicStatesSentinelName}” references a missing source state.`],
        [placeSubsystemInV2, `The relationship “${algebraicStatesSentinelName}” references a missing state at its from end.`]
    ]) {
        for (const subsystem of offered.filter((item) => item.name !== 'Lamp')) {
            assert.throws(() => place(structuredClone(empty), JSON.parse(fileText), subsystem.id), (error) => {
                assert.equal(error.message, message, subsystem.name);
                assert.ok(error.card.startsWith(algebraicStatesNotice), `${subsystem.name}: the card says why (${error.card})`);
                return true;
            });
        }
        // The lamp, with no algebraic state, is placed as before, and its card says nothing new.
        const placed = place(structuredClone(empty), JSON.parse(fileText), offered.find((item) => item.name === 'Lamp').id);
        assert.equal(placed.document.nodes.length, 1);
        assert.equal(placed.card.includes(algebraicStatesNotice), false);
    }
});

test('a component file with an algebraic state starts its description with the notice released versions show on the card, which this version never shows', async () => {
    const { componentDocumentOf, describeComponentDocument, placeComponent } = await import('../src/components.mjs');
    const { describeComponentDocument: describeInV1 } = await import('./fixtures/olderVersions/v1.4.15/readers/componentPlacement.mjs');
    const { describeComponentDocument: describeInV2 } = await import('./fixtures/olderVersions/v2.3.5/readers/componentPlacement.mjs');
    const { heldComponentBlock } = await import('../src/relationshipArrays.mjs');
    const { buildUserComponentTemplate } = await import('../src/userLibrary.mjs');
    const { algebraicStatesNotice } = await import('../src/algebraicStates.mjs');
    const empty = { format: 'konjugate', version: 1, metadata: { units: 'SI' }, runConfigurations: [], nodes: [], edges: [] };
    const described = await clampInSubsystems();
    const clampDefinition = described.subsystemDefinitions.find((definition) => definition.id === described.subsystems[0].definitionId);
    clampDefinition.document.component = { ...clampDefinition.document.component, description: 'Clamps a signal.' };
    const file = JSON.parse(JSON.stringify(componentDocumentOf(described, 9000)));
    const template = buildUserComponentTemplate({ componentDocument: file, name: 'Clamp', description: 'Typed in the library.', takenIds: [] }).document;
    const bare = JSON.parse(JSON.stringify(componentDocumentOf(await clampInSubsystems(), 9000)));
    for (const [what, componentDocument, shown] of [['file', file, 'Clamps a signal.'], ['library template', template, 'Typed in the library.'], ['no description', bare, '']]) {
        for (const describe of [describeInV1, describeInV2]) {
            assert.equal(describe(componentDocument).description, shown ? `${algebraicStatesNotice} ${shown}` : algebraicStatesNotice, what);
        }
        assert.equal(describeComponentDocument(componentDocument).description, shown, what);
        const kept = heldRelationshipArrays(structuredClone(componentDocument)).component;
        assert.equal(kept.description, shown || undefined, what);
        assert.equal(canonical(heldComponentBlock(componentDocument)), canonical(kept), `${what} opened as a project`);
        assert.equal(JSON.stringify(markAlgebraicStates(fileFormOfHeld(heldRelationshipArrays(structuredClone(componentDocument))))), JSON.stringify(componentDocument), `${what} saved again`);
        const placed = placeComponent(structuredClone(empty), structuredClone(componentDocument));
        assert.equal(JSON.stringify(componentDocumentOf(placed.document, placed.subsystemId).component.description), JSON.stringify(componentDocument.component.description), `${what} placed`);
    }
    // Without an algebraic state, the description is as it always was.
    const plain = await clampInSubsystems();
    plain.nodes.forEach((node) => node.states.forEach((item) => { item.kind = 'rate'; }));
    plain.subsystemDefinitions.forEach((definition) => definition.document.nodes.forEach((node) => node.states.forEach((item) => { item.kind = 'rate'; })));
    plain.subsystemDefinitions.find((definition) => definition.id === plain.subsystems[0].definitionId).document.component.description = 'Plain.';
    assert.equal(componentDocumentOf(plain, 9000).component.description, 'Plain.');
});

const canonical = (value) => JSON.stringify(value, (key, item) => (item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item));

test('pasting algebraic states into a model that says no kinds: one change makes it say them, and the file gains the requirement and the sentinel; taking the paste back gives the file as it was, byte for byte', async () => {
    const { createGraphFragment, remapGraphFragment } = await import('../src/graphClipboard.mjs');
    const { sayKindsAlike, saysKinds } = await import('../src/ratesAndUpdates.mjs');
    // A model from before kinds: a tank whose level is set each step (an Update by setsValue), and a drain integrating it.
    const legacy = {
        format: 'konjugate', version: 1, metadata: { units: 'SI' }, runConfigurations: [{ id: 1, name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 }], activeRunConfigurationId: 1,
        nodes: [{ id: 10, name: 'Tank', position: [0, 0, 0], states: [{ id: 11, name: 'Level', symbol: 'h', initialValue: 1, unit: 'm' }, { id: 12, name: 'Drained', symbol: 'd', initialValue: 0, unit: 'm' }],
            sourceTerms: [
                { id: 13, state: 'h', setsValue: true, expression: '0.5', expressionModel: { latex: '0.5', output: { stateId: 11 }, mathJson: 0.5, bindings: [] } },
                { id: 14, state: 'd', expression: 'h', expressionModel: { latex: 'h', output: { stateId: 12 }, mathJson: 'h', bindings: [{ kind: 'state', nodeId: 10, stateId: 11, symbol: 'h' }] } }
            ] }],
        edges: []
    };
    const before = JSON.stringify(markAlgebraicStates(legacy));
    assert.equal(before, JSON.stringify(legacy), 'A model without algebraic states is written as it is.');
    // Copy the clamp's two nodes and the relationship between them, and paste them as the canvas does (insertGraphFragment).
    const clamp = heldRelationshipArrays(diodeClamp().document);
    const fragment = createGraphFragment(clamp, clamp.nodes.map((node) => node.id));
    const remapped = remapGraphFragment(JSON.parse(JSON.stringify(fragment)), 100, [0, 5, 0]);
    const pasted = structuredClone(legacy);
    assert.equal(sayKindsAlike(pasted.nodes, remapped.nodes, [...pasted.edges, ...remapped.edges]), 'existing');
    pasted.nodes.push(...remapped.nodes);
    pasted.edges.push(...remapped.edges);
    assert.ok(saysKinds(legacy.nodes) === false && pasted.nodes[0].states.map((item) => item.kind).join() === 'update,rate', 'The tank says the kinds it was read with.');
    assert.equal(pasted.nodes[0].updates, 'settle', 'and settles, as every node of a file without kinds did.');
    const file = markAlgebraicStates(pasted);
    assert.deepEqual(file.requires, [algebraicStatesRequirement]);
    assert.equal(file.edges[0].sentinel, algebraicStatesRequirement);
    assert.equal(file.edges[0].source.nodeId, remapped.nodes.find((node) => node.states.some((item) => item.kind === 'algebraic')).id);
    assert.deepEqual(algebraicBlocksOf(file), [[remapped.nodes[0].states[0].id]]);
    // Saved, opened and saved again: byte for byte.
    const text = JSON.stringify(file);
    assert.equal(JSON.stringify(markAlgebraicStates(fileFormOfHeld(heldRelationshipArrays(JSON.parse(text))))), text);
    // Undone (the model as it was before the paste, kinds and all), the file is the one before, byte for byte.
    assert.equal(JSON.stringify(markAlgebraicStates(fileFormOfHeld(heldRelationshipArrays(structuredClone(legacy))))), before);
    // Pasted into a model that says kinds already, nothing else changes: the clamp keeps its kinds and the model its own.
    const explicit = structuredClone(pasted);
    const again = remapGraphFragment(JSON.parse(JSON.stringify(fragment)), 200, [0, 10, 0]);
    assert.equal(sayKindsAlike(explicit.nodes, again.nodes, [...explicit.edges, ...again.edges]), null);
});

const algebraicBlocksOf = (document) => algebraicBlocks(document.nodes, document.edges).map((block) => block.states);

test('coulomb is a charge, A·s, and the diode clamp\'s parts are each worked out in amperes and checked, none left out', async () => {
    const { constraintUnitIssues, expressionDimensions } = await import('../src/constraintUnits.mjs');
    const { parseUnit, sameDimension } = await import('../src/units.mjs');
    const coulomb = parseUnit('coulomb');
    assert.ok(coulomb, 'coulomb is not in the unit catalogue.');
    assert.equal(coulomb.kind, 'charge');
    assert.ok(sameDimension(coulomb, parseUnit('A·s')) && sameDimension(coulomb, parseUnit('A*s')));
    assert.equal(coulomb.scale, 1);
    // A bare C stays degrees Celsius, as instrument tags write it.
    assert.equal(parseUnit('C').kind, 'temperature');
    // The clamp's capacitor holds its charge in coulombs: the Resistor's part (V - q / C) / R is a current, as the junction's own part is.
    const { document } = diodeClamp();
    assert.equal(document.nodes.find((node) => node.name === 'Capacitor').states[0].unit, 'coulomb');
    const resistor = document.edges.find((edge) => edge.name === 'Resistor');
    const units = new Map([...resistor.equationModel.bindings.map((binding) => [binding.symbol, binding.kind === 'state'
        ? parseUnit(document.nodes.flatMap((node) => node.states).find((item) => item.id === binding.stateId).unit).dimensions
        : parseUnit(resistor.parameters.find((parameter) => parameter.id === binding.parameterId).unit).dimensions])]);
    assert.deepEqual(expressionDimensions(resistor.equationModel.mathJson, (symbol) => units.get(symbol) ?? null), parseUnit('A').dimensions);
    assert.deepEqual(constraintUnitIssues(document), []);
    // The Resistor's resistance given in volts: its part is no longer a current, and is said.
    const wrong = structuredClone(document);
    wrong.edges.find((edge) => edge.name === 'Resistor').parameters.find((parameter) => parameter.name === 'Resistance').unit = 'V';
    assert.equal(constraintUnitIssues(wrong).length, 1);
});

test('constraintUnitsDiffer: a charge written as a bare C, read as degrees Celsius, is said to differ, so the unit gets fixed to coulomb', async () => {
    const { constraintUnitIssues } = await import('../src/constraintUnits.mjs');
    const { createModel, quotient, difference, parameter, state } = await import('../benchmarks/lib/project.mjs');
    const model = createModel('Junction draining a capacitor');
    const junction = model.node('Junction', { states: [['v', 'Voltage', 0, 'V', 'algebraic']] });
    const capacitor = model.node('Capacitor', { states: [['q', 'Charge', 1e-6, 'coulomb']] });
    model.sourceTerm(junction, 'v', quotient(difference(1, 'v'), 'r'), { v: state(junction, 'v'), r: parameter('Resistance', 1000, 'Ω') });
    // The capacitor's discharge into the junction, q / tau: amperes, with the charge in coulombs.
    model.edge('Discharge', capacitor, junction, 'v', quotient('q', 'tau'), { q: state(capacitor, 'q'), tau: parameter('Time constant', 0.01, 's') });
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.001, outputInterval: 0.001 } });
    assert.deepEqual(constraintUnitIssues(document), []);
    const celsius = structuredClone(document);
    celsius.nodes[1].states[0].unit = 'C';
    assert.equal(constraintUnitIssues(celsius).length, 1);
});
