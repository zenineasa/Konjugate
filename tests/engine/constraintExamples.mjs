/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The examples of the algebraic constraints' way in (docs/proposals/algebraicConstraints.md, stage 3), run as they open:
//
//   - Diode Clamp (examples/diodeClamp.kjt): under its own run configuration (Stiff, Rodas5P, five cycles), the capacitor's voltage and the
//     junction's against the stage 2 fixture's independent reference (the charge by Runge–Kutta 4 at 1e-6 s, the junction by Newton at every
//     stage), the junction's equation holding at every sample, the clamp's numbers its guide gives. The tutorial's starting model
//     (examples/constraints/diodeClampToSolve.kjt) is the same file with the junction's voltage a Rate, and once made algebraic it is the
//     example.
//   - Four Bar Linkage Rigid (examples/fourBarLinkageRigid.kjt) beside Four Bar Linkage (the spring version), each under its own run
//     configuration for 5 s: the rigid rods' lengths held to the solve's tolerance at every sample, C on the intersection of the circles
//     about B (as it moved) and D, on the upper branch; the spring rods' errors as the guides give them.
//
//   node tests/engine/constraintExamples.mjs

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runWithEngine } from '../../src/engineAdapter.mjs';
import { decodeProjectBundle } from '../../src/projectFile.mjs';
import { markAlgebraicStates } from '../../src/algebraicStates.mjs';
import { diode, diodeReference, diodeResidual } from './fixtures/algebraicModels.mjs';

const root = join(import.meta.dirname, '..', '..');
const options = { applicationPath: root, resourcesPath: '', packaged: false };
const lines = { push: (line) => console.log(`ok - ${line}`) };
const exp = (value) => value.toExponential(1);

async function example(name) {
    return JSON.parse((await decodeProjectBundle(await readFile(join(root, 'examples', name)))).content);
}
async function runOwn(document, overrides = {}) {
    const active = document.runConfigurations.find((run) => run.id === document.activeRunConfigurationId);
    const outcome = await runWithEngine(JSON.stringify(document), { pacing: { mode: 'fastest' }, ...active, ...overrides }, options);
    if (outcome.error || !outcome.result) throw new Error(String(outcome.error ?? outcome.diagnostics ?? 'no result'));
    return outcome.result;
}
const valueAt = (sample, stateId) => sample.states.find((entry) => entry.stateId === stateId).value;

// ---- Diode Clamp ---------------------------------------------------------------------------------------------------------------------
{
    const document = await example('diodeClamp.kjt');
    const junction = document.nodes.find((node) => node.name === 'Junction');
    const capacitor = document.nodes.find((node) => node.name === 'Capacitor');
    const voltage = junction.states[0];
    const charge = capacitor.states[0];
    assert.equal(voltage.kind, 'algebraic');
    assert.deepEqual(document.requires, ['algebraicStates'], 'The example says it needs algebraic states.');
    const result = await runOwn(document);
    const times = result.samples.map((sample) => sample.time).filter((time) => time > 0);
    const reference = diodeReference(times);
    let worst = 0;
    let residual = 0;
    let highest = -Infinity;
    let lowest = Infinity;
    let lowestCapacitor = Infinity;
    for (const sample of result.samples) {
        const v = valueAt(sample, voltage.id);
        const q = valueAt(sample, charge.id);
        residual = Math.max(residual, Math.abs(diodeResidual(sample.time, v, q)));
        const expected = reference.find((entry) => Math.abs(entry.time - sample.time) < 1e-12);
        if (expected) worst = Math.max(worst, Math.abs(q - expected.charge) / diode.capacitance, Math.abs(v - expected.voltage));
        highest = Math.max(highest, v);
        lowest = Math.min(lowest, v);
        lowestCapacitor = Math.min(lowestCapacitor, q / diode.capacitance);
    }
    assert.ok(worst <= 1e-6, `Diode Clamp: ${worst} V off the independent reference.`);
    assert.ok(residual <= 1e-9, `Diode Clamp: the junction's equation is ${residual} A off at a sample.`);
    // What its guide says: clamped near 0.69 V on the positive half-waves, down to about −2.9 V on the negative ones, the capacitor charging
    // negative to about −1.4 V.
    assert.ok(highest > 0.68 && highest < 0.7 && lowest < -2.9 && lowest > -3 && lowestCapacitor < -1.3 && lowestCapacitor > -1.4, `Diode Clamp: ${highest}, ${lowest}, ${lowestCapacitor}`);
    assert.equal(result.constraints?.blocks, 1);
    lines.push(`Diode Clamp under its own run (Rodas5P, ${result.samples.length} samples): ${exp(worst)} V off the independent reference, the junction's equation within ${exp(residual)} A; the junction between ${lowest.toFixed(2)} and ${highest.toFixed(3)} V, the capacitor down to ${lowestCapacitor.toFixed(2)} V; ${(result.constraints.iterations / result.constraints.solves).toFixed(1)} tries a solve.`);

    // The tutorial's starting model: the same, the junction's voltage a Rate (and so no requirement); made algebraic, it is the example.
    const start = await example('constraints/diodeClampToSolve.kjt');
    assert.equal(start.nodes[0].states[0].kind, 'rate');
    assert.equal(start.requires, undefined);
    const solved = structuredClone(start);
    solved.nodes[0].states[0].kind = 'algebraic';
    solved.ownership = document.ownership;
    assert.deepEqual(markAlgebraicStates(solved), document, 'The tutorial\'s model with 0 = chosen is not the example.');
}

// ---- Four Bar Linkage, rigid beside spring ---------------------------------------------------------------------------------------------
{
    const rodErrors = async (name) => {
        const document = await example(name);
        const node = (title) => document.nodes.find((candidate) => candidate.name === title);
        const id = (title, symbol) => node(title).states.find((state) => state.symbol === symbol).id;
        const result = await runOwn(document, { targetTime: 5 });
        let coupler = 0;
        let rocker = 0;
        let branch = 0;
        for (const sample of result.samples) {
            const at = (title, symbol) => valueAt(sample, id(title, symbol));
            const [bx, by, cx, cy, dx, dy] = [at('Crank pin B', 'x'), at('Crank pin B', 'y'), at('Coupler-rocker pin C', 'x'), at('Coupler-rocker pin C', 'y'), at('Ground pivot D', 'x'), at('Ground pivot D', 'y')];
            coupler = Math.max(coupler, Math.abs(Math.hypot(cx - bx, cy - by) - 3) / 3);
            rocker = Math.max(rocker, Math.abs(Math.hypot(cx - dx, cy - dy) - 2.5) / 2.5);
            // Where the circles about B (radius 3) and D (radius 2.5) meet, on the upper branch.
            const distance = Math.hypot(dx - bx, dy - by);
            const along = (9 - 6.25 + distance * distance) / (2 * distance);
            const across = Math.sqrt(9 - along * along);
            const ex = bx + (along * (dx - bx) - across * (dy - by)) / distance;
            const ey = by + (along * (dy - by) + across * (dx - bx)) / distance;
            branch = Math.max(branch, Math.hypot(cx - ex, cy - ey));
        }
        return { coupler, rocker, branch, samples: result.samples.length, constraints: result.constraints };
    };
    const rigid = await rodErrors('fourBarLinkageRigid.kjt');
    const spring = await rodErrors('fourBarLinkage.kjt');
    assert.ok(rigid.coupler <= 1e-9 && rigid.rocker <= 1e-9, `The rigid rods drift: coupler ${rigid.coupler}, rocker ${rigid.rocker}.`);
    assert.ok(rigid.branch <= 1e-8, `The rigid linkage's C is ${rigid.branch} m off where its circles meet.`);
    assert.deepEqual(rigid.constraints?.list?.map((entry) => entry.unknowns), [2], 'C\'s x and y are one block of two.');
    // The spring version's rods, as its guide and the rigid one's give them (the proposal measured 2.66 % and 2.40 % under Euler).
    assert.ok(spring.coupler > 0.02 && spring.coupler < 0.03 && spring.rocker > 0.02 && spring.rocker < 0.03, `The spring rods: coupler ${spring.coupler}, rocker ${spring.rocker}.`);
    lines.push(`Four Bar Linkage Rigid, 5 s under its own run: the coupler rod within ${exp(rigid.coupler)} and the rocker within ${exp(rigid.rocker)} of their lengths (relative) at every sample, C ${exp(rigid.branch)} m from where the circles meet; the spring version's rods ${(100 * spring.coupler).toFixed(2)} % and ${(100 * spring.rocker).toFixed(2)} %.`);
}

// ---- Relationship arrays beside algebraic states ------------------------------------------------------------------------------------
// The held model (array records with their members as relationships) given to the engine as the app gives it (engineDocument): the
// algebraic states' sentinel added first must not make it read as packed already, or the engine would make the members again on top of
// them. A node "Follower" whose x is found so that 0 = Body 1's temperature − x (a relationship's part and its own); run, it equals the
// same model with its array expanded, and the file it saves opens as the same model.
{
    const { diffusionArray } = await import('../fixtures/relationshipArrayModels.mjs');
    const { engineDocument } = await import('../../src/edgeGroups.mjs');
    const { expandRelationshipArrays, fileFormOfHeld, heldRelationshipArrays } = await import('../../src/relationshipArrays.mjs');
    const { validateWithEngine } = await import('../../src/engineAdapter.mjs');
    const held = structuredClone(diffusionArray().arrayed);
    const follower = {
        id: 700, name: 'Follower', type: 'Follower', enabled: true, numerics: { substepsPerGlobalStep: 1 }, position: [0, 12, 0],
        states: [{ id: 701, name: 'Value', symbol: 'x', initialValue: 0, unit: 'K', kind: 'algebraic' }],
        sourceTerms: [{ id: 702, state: 'x', expression: '-x', expressionModel: { latex: '-x', bindings: [{ kind: 'state', nodeId: 700, stateId: 701, symbol: 'x' }], output: { stateId: 701 }, mathJson: ['Negate', 'x'] }, parameters: [] }]
    };
    held.nodes.push(follower);
    held.edges.push({
        id: 710, name: 'Follows Body 1', source: { nodeId: 300, stateId: 301 }, target: { nodeId: 700, stateId: 701 }, directionality: 'directed', enabled: true, equation: '\\mathrm{sourceTemperature}',
        equationModel: { latex: '\\mathrm{sourceTemperature}', output: { role: 'target', stateId: 701 }, bindings: [{ kind: 'state', role: 'source', nodeId: 300, stateId: 301, symbol: 'sourceTemperature' }], mathJson: 'sourceTemperature' },
        parameters: [], appearance: { color: '#888888', offset: 0 }
    });
    const given = engineDocument(held);
    const ids = given.edges.map((edge) => edge.id);
    assert.equal(new Set(ids).size, ids.length, `The engine is given relationships twice: ${ids.join(', ')}.`);
    const validation = await validateWithEngine(JSON.stringify(given), options);
    assert.deepEqual(validation.report.issues.filter((issue) => issue.severity === 'error').map((issue) => issue.code), [], 'The engine refuses the model with an array and an algebraic state.');
    const configuration = held.runConfigurations[0];
    const run = async (document) => {
        const outcome = await runWithEngine(JSON.stringify(document), { pacing: { mode: 'fastest' }, ...configuration }, options);
        if (outcome.error || !outcome.result) throw new Error(String(outcome.error ?? outcome.diagnostics ?? 'no result'));
        return outcome.result;
    };
    const arrayed = await run(given);
    const expanded = await run(engineDocument(expandRelationshipArrays(held)));
    let difference = 0;
    let following = 0;
    arrayed.samples.forEach((sample, index) => {
        for (const entry of sample.states) difference = Math.max(difference, Math.abs(entry.value - valueAt(expanded.samples[index], entry.stateId)));
        following = Math.max(following, Math.abs(valueAt(sample, 701) - valueAt(sample, 301)));
    });
    assert.equal(arrayed.samples.length, expanded.samples.length);
    assert.ok(difference === 0, `The arrayed run differs from the expanded one by ${difference}.`);
    assert.ok(following <= 1e-12, `The follower is ${following} K off Body 1.`);
    // The file as Save writes it (markAlgebraicStates(fileFormOfHeld)), opened as the app opens it (heldRelationshipArrays) and saved again:
    // the same bytes, its array packed, both requirements and both sentinels kept.
    const { packRelationshipArrays } = await import('../../src/relationshipArrays.mjs');
    const save = (document) => JSON.stringify(markAlgebraicStates(fileFormOfHeld(document)));
    const first = save(heldRelationshipArrays(markAlgebraicStates(packRelationshipArrays(held))));
    const reopened = heldRelationshipArrays(JSON.parse(first));
    assert.equal(save(reopened), first, 'The saved file does not open and save again as itself.');
    const file = JSON.parse(first);
    assert.deepEqual([...file.requires].sort(), ['algebraicStates', 'relationshipArrays']);
    assert.deepEqual(file.edges.filter((edge) => edge.sentinel !== undefined).map((edge) => edge.sentinel).sort(), ['algebraicStates', 'relationshipArrays']);
    assert.equal(file.relationshipArrays.length, 1);
    assert.equal(reopened.nodes.find((node) => node.id === 700).states[0].kind, 'algebraic');
    // Reopened, it runs as before, to the bit.
    const again = await run(engineDocument(reopened));
    assert.deepEqual(again.samples, arrayed.samples, 'Reopened, it does not run as before.');
    lines.push(`A held model with a relationship array and an algebraic state: given to the engine with its array packed and no relationship twice, its run the expanded model's to the bit (${arrayed.samples.length} samples), the follower within ${exp(following)} K, its file saved, opened and saved again the same.`);
}
