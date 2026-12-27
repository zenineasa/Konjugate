/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Fitted versions of parts in the app (docs/proposals/fittedParts.md, stage 1): a file with a part in use as its fitted version says it
// requires "fittedParts", which this version knows; and the `fitted` object, kept beside the live part, comes back field for field when
// the project is saved, reopened in the app (its model codec) and in the web edition's codec, and saved again.

import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeProjectContent, encodeProjectContent } from '../src/browserProjectCodec.mjs';
import { fittedChanged, fittedFingerprint, fittedInUse, fittedOutOfDate, fittedPartsRequirement, fittedSource, modelUsesFittedParts, requiresWithFittedParts, usableFitted, withFittedWhereCannotRun } from '../src/fittedParts.mjs';
import { nodeFromDocument, nodeToDocument, relationshipFromDocument, relationshipToDocument } from '../src/modelCodec.mjs';
import { documentRequires } from '../src/nodeProgram.mjs';
import { decodeProjectBundle, encodeProjectFile } from '../src/projectFile.mjs';
import { unknownProjectRequirement } from '../src/projectRequirements.mjs';

const context = {
    geometryFromDocument: (mesh) => ({ mesh }),
    serializeGeometry: (geometry) => geometry.mesh,
    stateValueText: (value) => ({ text: String(value), exact: true }),
    transformOf: (definition) => ({ position: definition.position, rotation: definition.rotation, scale: definition.scale }),
    newId: () => 9999,
    sourceTermExpressionModel: (definition, term) => term.expressionModel ?? { latex: term.expression },
    relationshipEquationModel: (definition) => definition.equationModel
};

// A fitted object with every field the proposal gives one.
const fittedObject = (use) => ({
    use,
    outsideRange: 'stop',
    inputs: [{ key: 'temperature', unit: 'K', minimum: 300, maximum: 1100 }, { key: 'gap', unit: 'mm', value: 0 }],
    outputs: [{
        key: 'reactivity', unit: '',
        equation: { latex: '-0.00147 (T-292) - 8.8\\times10^{-7} (T-292)^2', mathJson: ['Add', ['Multiply', -0.00147, ['Add', 'temperature', -292]], ['Multiply', -8.8e-7, ['Power', ['Add', 'temperature', -292], 2]]] },
        errors: { rms: 0.0021, maximum: 0.0049, folds: 5 },
        candidates: [{ form: 'quadratic', score: 0.0021, coefficients: [-0.00147, -8.8e-7] }, { form: 'linear', score: 0.0063, coefficients: [-0.00178] }]
    }],
    samples: [{ inputs: { temperature: 300, gap: 0 }, outputs: { reactivity: -0.0118 }, standardDeviations: { reactivity: 0.0009 }, settled: true }],
    plan: { method: 'latinHypercube', seed: 7, budget: 12, settle: { rule: 'none' } },
    source: { programSha256: 'ab'.repeat(32), sdkVersion: 2, konjugateVersion: '3.1.0' }
});

const program = (fitted) => ({ kind: 'python', providerApiVersion: 2, source: 'class Core(Node): ...', bindings: [{ key: 'temperature', kind: 'state', nodeId: 1, stateId: 2 }, { key: 'gap', kind: 'value', value: 0 }],
    outputs: [{ key: 'reactivity', stateId: 3 }], fitted });

function project(use) {
    return {
        format: 'konjugate', version: 1, metadata: { units: 'SI' }, requires: requiresWithFittedParts(['resets'], [{ implementation: program(fittedObject(use)) }]),
        nodes: [{
            id: 1, name: 'Core', position: [0, 0, 0], appearance: { type: 'primitive', shape: 'box', color: '#2f6970' },
            states: [{ id: 2, name: 'Fuel', symbol: 'fuel', initialValue: 300, unit: 'K', kind: 'rate' }, { id: 3, name: 'Reactivity', symbol: 'rho', initialValue: 0, unit: '', kind: 'update' }],
            sourceTerms: [{ id: 4, state: 'fuel', expression: '', parameters: [], implementation: { kind: 'cpp', providerApiVersion: 2, source: 'struct Heat {};', bindings: [{ key: 'temperature', kind: 'state', stateId: 2 }],
                output: { key: 'reactivity', stateId: 2 }, fitted: fittedObject('live') } }],
            implementation: program(fittedObject(use))
        }],
        edges: [{ id: 5, name: 'Loop', source: { nodeId: 1, stateId: 2 }, target: { nodeId: 1, stateId: 3 }, parameters: [],
            implementation: { ...program(fittedObject('live')), outputs: undefined, output: { key: 'reactivity', role: 'target', stateId: 3 } } }]
    };
}

test('a part in use as its fitted version makes the file require fittedParts, which this version knows', () => {
    const fitted = project('fitted');
    assert.ok(fittedInUse(fitted.nodes[0].implementation));
    assert.ok(!fittedInUse(fitted.nodes[0].sourceTerms[0].implementation));
    assert.deepEqual(fitted.requires, ['resets', fittedPartsRequirement]);
    assert.equal(unknownProjectRequirement(fitted), null);
    // Saved from the canvas: added while a part (a node program, an own part or a relationship) is fitted, taken off when none is.
    assert.deepEqual(documentRequires([], fitted.nodes, () => null, fitted.edges), [fittedPartsRequirement]);
    assert.deepEqual(documentRequires([fittedPartsRequirement], project('live').nodes, () => null, project('live').edges), []);
    const ownPart = project('live');
    ownPart.nodes[0].sourceTerms[0].implementation.fitted.use = 'fitted';
    assert.ok(modelUsesFittedParts(ownPart.nodes, ownPart.edges));
    const relationship = project('live');
    relationship.edges[0].implementation.fitted.use = 'fitted';
    assert.ok(modelUsesFittedParts(relationship.nodes, relationship.edges));
    assert.ok(!modelUsesFittedParts([{ ...fitted.nodes[0], deleted: true }], []), 'A deleted node is not saved.');
});

test('the fitted object comes back field for field through the app\'s model codec', () => {
    for (const use of ['live', 'fitted']) {
        const document = project(use);
        const [node] = document.nodes;
        const again = nodeToDocument(nodeFromDocument(node, context), context);
        assert.deepEqual(again.implementation.fitted, node.implementation.fitted, `${use}: node program`);
        assert.deepEqual(again.sourceTerms[0].implementation.fitted, node.sourceTerms[0].implementation.fitted, `${use}: own part`);
        const [edge] = document.edges;
        assert.deepEqual(relationshipToDocument(relationshipFromDocument(edge), context).implementation.fitted, edge.implementation.fitted, `${use}: relationship`);
    }
});

test('the file layer and the web edition\'s codec keep it: saved, reopened and saved again, the same text', async () => {
    const text = `${JSON.stringify(project('fitted'), null, 4)}\n`;
    const bytes = await encodeProjectFile(text);
    const { content } = await decodeProjectBundle(bytes);
    assert.equal(content, text);
    const browserBytes = Buffer.from(await encodeProjectContent(text));
    const { content: browserContent } = await decodeProjectContent(browserBytes);
    assert.equal(browserContent, text);
    assert.equal((await decodeProjectContent(bytes)).content, text, 'The web edition reads what the desktop wrote.');
    assert.equal((await decodeProjectBundle(browserBytes)).content, text, 'The desktop reads what the web edition wrote.');
    assert.deepEqual(JSON.parse(browserContent).nodes[0].implementation.fitted, fittedObject('fitted'));
});

test('where a part cannot run live, its usable fitted version runs, and the parts switched are named; nothing else changes', () => {
    const document = project('live');
    // Python cannot run here, in this test: the node program and the relationship switch; the own part, a C++ program, runs live.
    const fmu = (implementation) => implementation?.kind === 'python';
    const { document: switched, parts } = withFittedWhereCannotRun(document, fmu);
    assert.notEqual(switched, document);
    assert.equal(document.nodes[0].implementation.fitted.use, 'live', 'The model itself is not changed.');
    assert.equal(switched.nodes[0].implementation.fitted.use, 'fitted');
    assert.equal(switched.edges[0].implementation.fitted.use, 'fitted');
    assert.equal(switched.nodes[0].sourceTerms[0].implementation.fitted.use, 'live');
    assert.deepEqual(parts.map((part) => part.kind).sort(), ['node', 'relationship']);
    assert.ok(switched.requires.includes(fittedPartsRequirement));
    assert.equal(withFittedWhereCannotRun(document, () => false).document, document, 'Nothing to switch: the same object.');
    // An FMU node run as its fitted version needs nothing of the host for its FMU: the run's copy does not ask the engine for it.
    const withFmu = { ...structuredClone(document), requires: ['fmuAttachments', 'fmuStartValues', 'bindingTransforms'] };
    withFmu.nodes[0].implementation = { ...withFmu.nodes[0].implementation, kind: 'fmi', fmuId: '{x}', fmuVersion: '1', fmuSha256: 'ab'.repeat(32) };
    const fmuRun = withFittedWhereCannotRun(withFmu, (implementation) => implementation?.kind === 'fmi').document;
    assert.deepEqual(fmuRun.requires, [fittedPartsRequirement]);
    assert.deepEqual(withFmu.requires, ['fmuAttachments', 'fmuStartValues', 'bindingTransforms'], 'The model itself keeps them.');
    assert.deepEqual(withFittedWhereCannotRun(withFmu, () => false).document.requires, withFmu.requires, 'A live FMU still needs them.');
    const noEquation = project('live');
    noEquation.nodes[0].implementation.fitted.outputs[0].equation = undefined;
    assert.ok(!withFittedWhereCannotRun(noEquation, fmu).parts.some((part) => part.kind === 'node'), 'A fit with no equation cannot stand in.');
});

test('a fit records what the part was; a changed part is out of date until fitted again or dismissed for that version', () => {
    const implementation = { kind: 'cpp', providerApiVersion: 2, source: 'int a; // °C', bindings: [{ key: 'x', kind: 'state', stateId: 1 }], fitted: fittedObject('fitted') };
    const fingerprint = fittedFingerprint(implementation);
    assert.match(fingerprint, /^fnv1a64:[0-9a-f]{16}$/);
    assert.equal(fittedFingerprint({ ...implementation, bindings: [] }), fingerprint, 'Wiring is not in it.');
    assert.notEqual(fittedFingerprint({ ...implementation, providerApiVersion: 1 }), fingerprint, 'The program format is.');
    assert.notEqual(fittedFingerprint({ ...implementation, fmuSha256: 'ab' }), fingerprint, 'An FMU\'s SHA-256 is.');
    assert.deepEqual(fittedSource(implementation, '2.4.0'), { fingerprint, kind: 'cpp', providerApiVersion: 2, konjugateVersion: '2.4.0' });
    assert.equal(fittedChanged(implementation), false, 'With no fingerprint recorded, a fit is not called out of date.');
    implementation.fitted.source = fittedSource(implementation);
    assert.equal(fittedOutOfDate(implementation), false);
    implementation.source = 'int b;';
    assert.equal(fittedOutOfDate(implementation), true);
    implementation.fitted.dismissed = { fingerprint: fittedFingerprint(implementation), reason: 'renamed only' };
    assert.equal(fittedChanged(implementation), true);
    assert.equal(fittedOutOfDate(implementation), false);
    implementation.source = 'int c;';
    assert.equal(fittedOutOfDate(implementation), true, 'A dismissal is for the version it was given for.');
});

test('a fit weighted by another output, its standard deviation, is usable without an equation for that output', () => {
    const equation = { latex: 'u', mathJson: 'u' };
    assert.equal(usableFitted({ fitted: { outputs: [{ key: 'y', equation, standardDeviation: 'ySd' }] } }), true);
    assert.equal(usableFitted({ fitted: { outputs: [{ key: 'y', equation, standardDeviation: 'ySd' }, { key: 'ySd' }] } }), true, 'Listed without an equation, it is still only a deviation.');
    assert.equal(usableFitted({ fitted: { outputs: [{ key: 'y', equation }, { key: 'z' }] } }), false, 'Another output without an equation is not.');
    assert.equal(usableFitted({ fitted: { outputs: [] } }), false);
});
