/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Stages 6 and 7 of docs/proposals/algebraicConstraints.md on the app's side: rings of settling Updates solved at once (numerics.settleRings,
// written only when chosen, with requires solvedSettlingRings, a subsystem's carried to its nodes for the engine, "Solve the ring at once"),
// a Rate state's starts near (initialValueFixed: false, written only when false), conditions kept by differentiating them in time as the
// editor counts them, and the engine's new sentences in English word for word and in another language.

import assert from 'node:assert/strict';
import test from 'node:test';
import { nodeFromDocument, nodeToDocument, subsystemFromDocument, subsystemToDocument } from '../src/modelCodec.mjs';
import { documentRequires } from '../src/nodeProgram.mjs';
import { dropIdleRingSettings, modelSolvesRings, nodeSolvesRings, solveRingInDocument, solvedSettlingRingsRequirement } from '../src/ratesAndUpdates.mjs';
import { executionProjectDocument } from '../src/subsystems.mjs';
import { conditionGroups } from '../src/conditions.mjs';
import { balanceReads } from '../src/algebraicStates.mjs';
import { catalogMessage } from '../src/engineMessages.mjs';
import { describeRunFailure } from '../src/runFailure.mjs';
import { setLanguage, sourceLanguage, useLanguage } from '../src/i18n.mjs';
import { pendulum } from './engine/fixtures/reducedModels.mjs';

const context = {
    geometryFromDocument: (mesh) => ({ mesh }),
    stateValueText: (value) => ({ text: String(value), exact: true }),
    transformOf: (definition) => ({ position: definition.position, rotation: definition.rotation, scale: definition.scale }),
    newId: () => 9999,
    sourceTermExpressionModel: (definition, term) => term.expressionModel ?? { latex: term.expression }
};

// Pump's flow set from Tank's head and Tank's head from Pump's flow, both settling: a ring of Updates. `subsystem` puts both in a settling
// subsystem that says nothing of its rings, and the nodes then say nothing of their Updates.
function ring({ subsystem = false } = {}) {
    const state = (id, name, symbol) => ({ id, name, symbol, initialValue: 0, unit: '', kind: 'update' });
    const node = (id, name, states) => ({ id, name, position: [0, 0, 0], sourceTerms: [], states, numerics: { substepsPerGlobalStep: 1 },
        ...(subsystem ? { subsystemId: 7 } : { updates: 'settle' }) });
    const edge = (id, from, to, readStateId, setStateId, symbol) => ({ id, name: `${from} to ${to}`, source: { nodeId: from }, target: { nodeId: to },
        equationModel: { bindings: [{ symbol, kind: 'state', role: 'source', nodeId: from, stateId: readStateId }], outputs: [{ role: 'target', stateId: setStateId, mathJson: symbol, setsValue: true }] } });
    return {
        nodes: [node(1, 'Pump', [state(11, 'Flow', 'flow')]), node(2, 'Tank', [state(21, 'Head', 'head')])],
        edges: [edge(5, 1, 2, 11, 21, 'flow'), edge(6, 2, 1, 21, 11, 'head')],
        ...(subsystem ? { subsystems: [{ id: 7, name: 'Loop', parentSubsystemId: null, position: [0, 0, 0], updates: 'settle' }] } : {})
    };
}

test('a node\'s and a subsystem\'s settleRings and a state\'s starts near are kept, and written only when said', () => {
    const plain = { id: 1, name: 'Pump', position: [0, 0, 0], numerics: { substepsPerGlobalStep: 1 }, states: [{ id: 2, name: 'Flow', symbol: 'flow', initialValue: 0, unit: '', kind: 'rate' }], sourceTerms: [] };
    const definition = nodeFromDocument(plain, context);
    assert.equal(definition.settleRings, undefined);
    assert.deepEqual(nodeToDocument(definition, context).numerics, { substepsPerGlobalStep: 1 });
    assert.equal('initialValueFixed' in nodeToDocument(definition, context).states[0], false);
    const chosen = { ...plain, numerics: { substepsPerGlobalStep: 1, settleRings: 'solve' }, states: [{ ...plain.states[0], initialValueFixed: false }] };
    const kept = nodeFromDocument(chosen, context);
    assert.equal(kept.settleRings, 'solve');
    assert.equal(kept.states[0].initialValueFixed, false);
    const written = nodeToDocument(kept, context);
    assert.deepEqual(written.numerics, { substepsPerGlobalStep: 1, settleRings: 'solve' });
    assert.equal(written.states[0].initialValueFixed, false);
    assert.equal(written.states[0].extraFields, undefined);
    const subsystem = { id: 7, name: 'Loop', parentSubsystemId: null, position: [0, 0, 0], updates: 'settle', numerics: { settleRings: 'solve' } };
    assert.deepEqual(subsystemToDocument(subsystemFromDocument(subsystem)), subsystem);
    const without = { id: 7, name: 'Loop', parentSubsystemId: null, position: [0, 0, 0], updates: 'settle' };
    assert.deepEqual(subsystemToDocument(subsystemFromDocument(without)), without);
});

test('requires says solvedSettlingRings while a node or a subsystem alone solves its rings, and not otherwise', () => {
    const model = ring();
    assert.deepEqual(documentRequires([solvedSettlingRingsRequirement], model.nodes, () => null, model.edges), []);
    model.nodes[0].numerics.settleRings = 'solve';
    assert.deepEqual(documentRequires([], model.nodes, () => null, model.edges), [solvedSettlingRingsRequirement]);
    // The canvas keeps a node's as settleRings.
    assert.equal(modelSolvesRings([{ id: 1, settleRings: 'solve' }]), true);
    assert.equal(modelSolvesRings([{ id: 1, settleRings: 'solve', deleted: true }]), false);
    const inSubsystem = ring({ subsystem: true });
    assert.deepEqual(documentRequires([], inSubsystem.nodes, () => null, inSubsystem.edges, inSubsystem.subsystems), []);
    inSubsystem.subsystems[0].numerics = { settleRings: 'solve' };
    assert.deepEqual(documentRequires([], inSubsystem.nodes, () => null, inSubsystem.edges, inSubsystem.subsystems), [solvedSettlingRingsRequirement]);
});

test('the engine is given a subsystem\'s settleRings on the nodes its settling reaches, and a model without it as before', () => {
    const before = ring({ subsystem: true });
    const flat = executionProjectDocument(structuredClone(before));
    assert.equal(flat.subsystems, undefined);
    assert.ok(flat.nodes.every((node) => node.numerics.settleRings === undefined && node.updates === 'settle'));
    const solving = ring({ subsystem: true });
    solving.subsystems[0].numerics = { settleRings: 'solve' };
    assert.equal(nodeSolvesRings(solving.nodes[0], solving.subsystems).setBy.id, 7);
    const flatSolving = executionProjectDocument(structuredClone(solving));
    assert.ok(flatSolving.nodes.every((node) => node.numerics.settleRings === 'solve' && node.updates === 'settle'), JSON.stringify(flatSolving.nodes));
    // A subsystem around that says once per step stops the settling, and its rings with it.
    const nested = structuredClone(solving);
    nested.subsystems.push({ id: 8, name: 'Inner', parentSubsystemId: 7, position: [0, 0, 0], updates: 'oncePerStep' });
    nested.nodes[1].subsystemId = 8;
    const flatNested = executionProjectDocument(nested);
    assert.equal(flatNested.nodes[0].numerics.settleRings, 'solve');
    assert.equal(flatNested.nodes[1].numerics.settleRings, undefined);
});

test('Solve the ring at once says settleRings on the ring\'s nodes, or on the subsystem that settles them', () => {
    const own = ring();
    const solved = solveRingInDocument(own, 11);
    assert.deepEqual(solved.nodes, ['Pump', 'Tank']);
    assert.deepEqual(solved.subsystems, []);
    assert.ok(own.nodes.every((node) => node.numerics.settleRings === 'solve' && node.numerics.substepsPerGlobalStep === 1));
    const bySubsystem = ring({ subsystem: true });
    const result = solveRingInDocument(bySubsystem, 21);
    assert.deepEqual(result.subsystems, [7], 'Once: Tank follows the subsystem Pump\'s solving already set.');
    assert.deepEqual(bySubsystem.subsystems[0].numerics, { settleRings: 'solve' });
    assert.ok(bySubsystem.nodes.every((node) => node.numerics.settleRings === undefined));
    assert.equal(solveRingInDocument(ring(), 999), null);
});

test('the editor counts a condition on Rate states alone as kept by differentiating it, as the engine reduces it', () => {
    // The fixture binds every state in every part; what counts is what each part's MathJSON uses, as the engine differentiates it.
    const nodes = pendulum().nodes;
    const plain = conditionGroups(nodes, [], balanceReads(nodes, []));
    assert.ok(plain.some((group) => !group.matched), 'Without differentiation the rod finds nothing, as code export counts it.');
    const byBindings = conditionGroups(nodes, [], balanceReads(nodes, []), { differentiate: true });
    assert.equal(byBindings[0].conditions[0].differentiated, 1, 'Read by its bindings alone, a speed\'s part seems to read the tension already.');
    const groups = conditionGroups(nodes, [], balanceReads(nodes, []), { differentiate: true, differentiatedReads: balanceReads(nodes, [], { used: true }) });
    assert.equal(groups.length, 1);
    const [group] = groups;
    assert.equal(group.matched, true);
    assert.deepEqual(group.found, [15]);
    assert.equal(group.conditions[0].differentiated, 2, 'Twice: positions, then speeds, then the tension (index 3).');
    assert.deepEqual(group.conditions[0].finds, [15]);
});

const inLanguage = async (code, body) => {
    await useLanguage(code, { unreviewed: true });
    try { await body(); } finally { setLanguage(sourceLanguage); }
};

// The engine's English for constraintNotDifferentiable (engine/src/indexReduction.cpp), put together as it does, for the variants the
// recorded sentences (tests/fixtures/engineSentences.json) do not hold.
const notDifferentiable = (equation, why) => `${equation} holds only values that change through their rates, so it must be differentiated in time to be kept, but ${why}`;
const variants = {
    schedule: [[], 'it reads a parameter that follows a schedule, whose rate is not known. Give the parameter a constant value.'],
    expression: [[], 'part of it cannot be differentiated. Write it without that function.'],
    fmu: [[{ name: 'state', text: 'Bob\'s x' }, { name: 'owner', text: 'Bob' }], 'Bob\'s x is moved by an FMU (\'Bob\'), whose rate cannot be differentiated. Write that part as an equation, or let the constraint find a value directly.'],
    programPart: [[], 'a program reaches it, which cannot be differentiated. Write that part as an equation, or let the constraint find a value directly.']
};

test('constraintNotDifferentiable is said word for word as the engine says it, in every variant, and in German', async () => {
    for (const [variant, [extra, why]] of Object.entries(variants)) {
        const list = [...extra, { name: 'equation', text: 'Bob\'s rod condition' }, { name: 'variant', text: variant }];
        assert.equal(catalogMessage('issue', 'constraintNotDifferentiable', list), notDifferentiable('Bob\'s rod condition', why), variant);
    }
    await inLanguage('de', () => {
        const list = [{ name: 'state', text: 'Bob\'s x' }, { name: 'owner', text: 'Bob' }, { name: 'equation', text: 'Bob\'s rod condition' }, { name: 'variant', text: 'fmu' }];
        const said = catalogMessage('issue', 'constraintNotDifferentiable', list);
        // The engine gives the state and the equation as text, put in as it wrote them.
        assert.ok(said && said.includes('Bob\'s x') && said.includes('FMU') && !said.includes('is moved by'), said);
    });
});

test('a constraint\'s run failures name the nodes of the states they name, in the person\'s language', async () => {
    const document = { nodes: [{ id: 1, name: 'Bob', states: [{ id: 11, name: 'X position', symbol: 'x' }] }, { id: 2, name: 'Angle', states: [] }], edges: [] };
    const failure = {
        code: 'constraintStartInconsistent',
        message: 'The start values of Bob\'s x do not meet Bob\'s rod condition and what follows from it in time (its rate and, for a position, its speed), and none of them is marked starts near, so none may be moved. Change the start values, or mark the states that may move as starts near.',
        arguments: [{ name: 'states', text: 'Bob\'s x', entityKind: 'state', entityId: '11' }, { name: 'statesCount', number: 1 }, { name: 'equations', text: 'Bob\'s rod condition' }, { name: 'startsNear', text: 'false' }]
    };
    const english = describeRunFailure(`ENGINE_FAILURE: ${failure.message}`, document, {}, failure);
    assert.equal(english.title, `The run stopped: ${failure.message}`);
    assert.deepEqual(english.nodeIds, [1]);
    const projection = { code: 'constraintProjectionFailed', message: '', arguments: [{ name: 'equations', text: 'Bob\'s rod condition' }, { name: 'time', number: 1.5 }, { name: 'variant', text: 'unsettled' }] };
    assert.equal(catalogMessage('failure', projection.code, projection.arguments), 'At t = 1.5, the states could not be moved back onto Bob\'s rod condition: moving them the least distance did not settle. Check the start values and the constraints\' lengths.');
    await inLanguage('fr', () => {
        const said = describeRunFailure(failure.message, document, {}, failure).title;
        assert.notEqual(said, english.title);
        assert.doesNotMatch(said, /\{[A-Za-z]+\}/);
    });
});

// A model of `ring` as a project holding it in subsystem 7 (with a definition), and a subsystem 8 around it when `outer`.
async function ringProject({ subsystem = true, outer = false } = {}) {
    const { migrateLegacySubsystems } = await import('../src/components.mjs');
    const model = ring({ subsystem });
    const project = { format: 'konjugate', version: 1, metadata: { units: 'SI' }, runConfigurations: [], ...model };
    if (!subsystem) {
        project.subsystems = [{ id: 7, name: 'Loop', parentSubsystemId: null, position: [0, 0, 0] }];
        project.nodes.forEach((node) => { node.subsystemId = 7; });
    }
    if (outer) {
        project.subsystems.push({ id: 8, name: 'Plant', parentSubsystemId: null, position: [0, 0, 0] });
        project.subsystems[0].parentSubsystemId = 8;
    }
    return migrateLegacySubsystems(project);
}

test('a subsystem saved or copied as a component says solvedSettlingRings while a node, the subsystem or one inside solves its rings', async () => {
    const { componentCopyOf, componentDocumentOf } = await import('../src/components.mjs');
    const says = (document, id) => [componentDocumentOf(document, id), componentCopyOf(document, id).document]
        .map((file) => (file.requires ?? []).includes(solvedSettlingRingsRequirement));
    // Nothing solves its rings: not said.
    assert.deepEqual(says(await ringProject(), 7), [false, false]);
    // A node inside says it (its own Updates settling).
    const byNode = await ringProject({ subsystem: false });
    byNode.nodes[0].numerics.settleRings = 'solve';
    assert.deepEqual(says(byNode, 7), [true, true], 'A node solving its rings.');
    // The subsystem itself says it: its component block carries it.
    const bySubsystem = await ringProject();
    bySubsystem.subsystems[0].numerics = { settleRings: 'solve' };
    const file = componentDocumentOf(bySubsystem, 7);
    assert.equal(file.component.numerics?.settleRings, 'solve');
    assert.deepEqual(says(bySubsystem, 7), [true, true], 'The subsystem solving its rings.');
    // A subsystem inside the one saved says it.
    const nested = await ringProject({ outer: true });
    nested.subsystems.find((item) => item.id === 7).numerics = { settleRings: 'solve' };
    assert.deepEqual(says(nested, 8), [true, true], 'A subsystem inside solving its rings.');
    // And a file that said it once, no longer solving, says it no more.
    const stale = await ringProject();
    stale.requires = [solvedSettlingRingsRequirement];
    stale.subsystemDefinitions.forEach((definition) => { definition.document.requires = [solvedSettlingRingsRequirement]; });
    assert.deepEqual(says(stale, 7), [false, false]);
});

test('a node whose subsystem stops settling stops saying settleRings, and the file\'s requires with it', () => {
    // Pump and Tank settle because their subsystem does, and Pump says it solves its rings.
    const model = ring({ subsystem: true });
    model.nodes[0].numerics.settleRings = 'solve';
    const saysKind = (document) => document.nodes.flatMap((node) => node.states).some((state) => state.kind !== undefined);
    assert.ok(saysKind(model));
    // Still settling: kept.
    dropIdleRingSettings(model);
    assert.equal(model.nodes[0].numerics.settleRings, 'solve');
    // The subsystem stops settling (as its card does it): Pump's Updates are once per step, and its setting means nothing.
    delete model.subsystems[0].updates;
    dropIdleRingSettings(model);
    assert.deepEqual(model.nodes[0].numerics, { substepsPerGlobalStep: 1 });
    assert.deepEqual(documentRequires([solvedSettlingRingsRequirement], model.nodes, () => null, model.edges, model.subsystems), []);
    // A node saying settle itself keeps it whatever its subsystem says, and numerics with nothing else left go.
    const own = ring({ subsystem: true });
    own.subsystems[0].updates = 'oncePerStep';
    own.nodes[0].updates = 'settle';
    own.nodes[0].numerics = { settleRings: 'solve' };
    own.nodes[1].numerics = { settleRings: 'solve' };
    dropIdleRingSettings(own);
    assert.deepEqual(own.nodes[0].numerics, { settleRings: 'solve' });
    assert.equal('numerics' in own.nodes[1], false);
});
