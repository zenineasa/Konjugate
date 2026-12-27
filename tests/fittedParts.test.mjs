/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Fitted versions of parts in the app (docs/proposals/fittedParts.md, stage 1): a file with a part in use as its fitted version says it
// requires "fittedParts", which this version knows; and the `fitted` object, kept beside the live part, comes back field for field when
// the project is saved, reopened in the app (its model codec) and in the web edition's codec, and saved again.

import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeProjectContent, encodeProjectContent } from '../src/browserProjectCodec.mjs';
import { fittedInUse, fittedPartsRequirement, modelUsesFittedParts, requiresWithFittedParts } from '../src/fittedParts.mjs';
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
