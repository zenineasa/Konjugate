/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// Algebraic states (docs/proposals/algebraicConstraints.md, stage 2): a state with kind "algebraic" is never integrated; it is found at
// every instant so that the sum of its parts is zero, by Newton in the instant system (engine/src/instantSystem.cpp), wherever the model's
// derivatives are evaluated.
//
//   - The diode clamp (fixtures/algebraicModels.mjs): every method against a reference worked out here, independently of the engine (the
//     capacitor's charge by Runge–Kutta 4 at h = 1e-6, the junction by Newton at every stage), and the junction's equation holding at every
//     sample; the run's summary of the constraint.
//   - A kinematic four-bar linkage: the coupler's and rocker's angles against the closed form, the loop closed (rods exact) at every sample.
//   - Robertson's kinetics with c algebraic (1 - a - b - c = 0) against benchmarks/chemistry/robertson/reference.json under Rodas4,
//     Rodas5P and BDF.
//   - A series RLC told by relationships, the junction algebraic, against the exact solution.
//   - Fractions summing to one under Runge–Kutta 4: order 4 with the rest algebraic, order 1 with it an Update (held through the stages).
//   - What the model check finds: an algebraic state with nothing in it, a constraint of index 5 (index 2 now reduced and run), two equations fixing the same thing, an
//     equation of time alone, an Update or a reset onto an algebraic state; a constraint with no solution refused at the start by name.
//   - A run continued from a checkpoint equal to the uninterrupted run to the bit; a session back at a checkpoint with a charge replaced
//     re-solving there, and refusing to replace an algebraic state; a session's state given back (restoreState) running on to the bit, and
//     given back inconsistent found again; a reset of the charge re-solving the junction at the instant.
//   - Serial, thread-pool and partitioned backends giving the same bits.
//   - Tuning gradients (stage 4): exact through the diode clamp, the RLC, a node's and a relationship's conditions, a block within one node
//     under Euler's substeps, the diode clamp in BDF's mass-matrix form and the switched diode across its located events, each against
//     whole-run differences, the objective with sensitivities equal to the one without; under Rodas4 and Rodas5P left to differences
//     (constraintsUnderStiff); a fit round trip recovering R2 by Levenberg–Marquardt with the exact gradient.
//   - The diode clamp's file opened and saved again byte-identical and running to the same bits; five junctions linked by a relationship
//     array held packed, one block as the editor names it (algebraicBlocks).
//   - Conditions after jumps (stage 2 review): a reset putting an algebraic state on another branch of its condition re-solves it there at
//     the instant, so a reset reading it fires in the next round; the same after a live parameter set; a restore replacing an algebraic state
//     refused before anything changes; a consistent state given back on another root kept to the bit; the stiff Jacobian of a part with a
//     condition reading its latches (jacobian "check"); a sliding switch continued from each checkpoint, and a session back at each, to the bit.
//   - The third review's cases (fixtures/constraintReviewCases.mjs): acceptance across a kink and a stiff coupling (Runge–Kutta 4's order
//     4), refused restores changing nothing, the damped search after a jump beside a part with a condition, a later block's part at an
//     earlier block's guess, a reset at an event reading the algebraic state there, a program term onto an algebraic state, the start value
//     choosing a hysteresis's branch and restoreState running on as the first pass, a start guess backtracked out of ln's domain.
//   - The mass-matrix form under Stiff (stage 8): the 500-junction diode ladder taken in it by Rodas4, Rodas5P and BDF, its stage matrix
//     sparse with no dense fallback, against benchmarks/comparisons/references/diodeLadder500.json; constraints.form choosing either form,
//     both agreeing, an unknown form refused, an explicit method reporting the state-space form; the diode clamp forced into it; a ladder
//     rerun, continued from a checkpoint, under the thread pool and partitioned, back at a checkpoint and given back (restoreState) to the bit;
//     a stored schedule's step (its corner inside a global step and on its boundary) under each stiff method, z found again at the corner.
//   - A switch whose two branches' values lie within the solve's accuracy of it (the switched diode with a reset under Rodas4 at
//     constraints.tolerance 1e-10, and under BDF) kept on the event's branch; two branches far apart, each turning the other, refused.
//   - A program's part ahead of equations' in one residual node (the source a program, the junction's first part; a program's part onto
//     one found state before an equation's onto another) equal to the same written as equations.
//   - With OpenModelica and Julia installed (npm run benchmark:setup): the diode clamp at 1e-10 under OpenModelica's IDA and DASSL and
//     Julia's Rodas5P and FBDF with a singular mass matrix, each against the same independent reference as Konjugate's.
//   - Models without algebraic states are covered by exampleDigests.mjs (bit-identical) and the performance gate.
//
//   node tests/engine/algebraicConstraints.mjs

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chmod, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkGradientWithEngine, fitWithEngine, resolveEnginePath, runWithEngine, startEngineRun, validateWithEngine } from '../../src/engineAdapter.mjs';
import { EngineSession } from '../../src/engineSession.mjs';
import { algebraicBlocks } from '../../src/algebraicStates.mjs';
import { requiresWithFittedParts } from '../../src/fittedParts.mjs';
import { lowerFittedParts } from '../../src/fittedLowering.mjs';
import { createModel, difference, negate, parameter, product, state, sum, time } from '../../benchmarks/lib/project.mjs';
import {
    diode, diodeClamp, diodeReference, diodeResidual, fourBar, fractionExact, fractions, linkage, linkageClosedForm, rlcCircuit, rlcExactCharge, robertsonDae
} from './fixtures/algebraicModels.mjs';
import { constraintReviewCases } from './fixtures/constraintReviewCases.mjs';
import { sourceProgram, switchedDiode } from './fixtures/constraintExport/besideConstraints.mjs';

const root = join(import.meta.dirname, '..', '..');
const options = { applicationPath: root, resourcesPath: '', packaged: false };
const lines = [];
const METHODS = ['euler', 'rungeKutta4', 'dormandPrince54', 'tsit5', 'rodas4', 'rodas5p', 'bdf'];

async function run(document, configuration) {
    try {
        const outcome = await runWithEngine(JSON.stringify(document), { pacing: { mode: 'fastest' }, ...configuration }, options);
        if (outcome.error || !outcome.result) return { error: String(outcome.error ?? outcome.diagnostics ?? 'no result') };
        return outcome.result;
    } catch (error) {
        return { error: error.message };
    }
}

async function samplesOf(document, configuration) {
    const result = await run(document, configuration);
    if (result.error) throw new Error(result.error);
    return result;
}

const valueAt = (sample, stateId) => sample.states.find((entry) => entry.stateId === stateId).value;

function configurationFor(method, { step, stop, interval, relative = 1e-10, absolute = 1e-10 }) {
    if (method === 'euler') return { targetTime: stop, globalTimeStep: step, outputInterval: interval };
    if (method === 'rungeKutta4') return { targetTime: stop, globalTimeStep: step, outputInterval: interval, method };
    return { targetTime: stop, globalTimeStep: interval, outputInterval: interval, method, tolerance: { relative, absolute } };
}

function sameBits(label, whole, later) {
    let compared = 0;
    for (const sample of later.samples) {
        const match = whole.samples.find((candidate) => candidate.time === sample.time);
        assert.ok(match, `${label}: the whole run has no sample at t = ${sample.time}.`);
        for (const entry of sample.states) {
            const other = valueAt(match, entry.stateId);
            assert.ok(Object.is(entry.value, other), `${label}: state ${entry.stateId} at t = ${sample.time} is ${entry.value}, ${other} in the run it is compared with.`);
            compared += 1;
        }
    }
    assert.ok(compared > 0, `${label}: nothing compared.`);
    return compared;
}

const exp = (value) => value.toExponential(1);

// ---- The diode clamp, every method ---------------------------------------------------------------------------------------------------
{
    const clamp = diodeClamp();
    const times = [0.01, 0.02, 0.03, 0.04, 0.05, 0.06, 0.07, 0.08, 0.09, 0.1];
    const reference = diodeReference(times);
    // Each method's bound on the capacitor's voltage against the reference: Euler's first order at 1e-6, Runge–Kutta 4 at 1e-5, the
    // error-controlled methods at 1e-10 (the charge's absolute tolerance 1e-16 C, it being near 1e-5 C).
    const bound = { euler: 1e-4, rungeKutta4: 1e-8, dormandPrince54: 1e-8, tsit5: 1e-8, rodas4: 1e-8, rodas5p: 1e-8, bdf: 1e-8 };
    const errors = [];
    for (const method of METHODS) {
        const result = await samplesOf(clamp.document, configurationFor(method, { step: method === 'euler' ? 1e-6 : 1e-5, stop: 0.1, interval: 0.01, absolute: 1e-16 }));
        let worst = 0;
        let residual = 0;
        for (const sample of result.samples) {
            const voltage = valueAt(sample, clamp.voltage);
            const charge = valueAt(sample, clamp.charge);
            // Within each method's own Newton threshold: the residual in amperes, its slope at least 1 / R1 + 1 / R2 = 2e-3 A/V.
            residual = Math.max(residual, Math.abs(diodeResidual(sample.time, voltage, charge)));
            const expected = reference.find((entry) => Math.abs(entry.time - sample.time) < 1e-12);
            if (expected) worst = Math.max(worst, Math.abs(charge - expected.charge) / 1e-5);
        }
        assert.ok(worst <= bound[method], `The diode clamp under ${method}: the capacitor's voltage is ${worst} off the reference.`);
        assert.ok(residual <= 1e-9, `The diode clamp under ${method}: the junction's equation is ${residual} A off at a sample.`);
        const constraints = result.constraints;
        assert.equal(constraints?.states, 1, `${method}: the summary counts the algebraic state (${JSON.stringify(constraints)}).`);
        assert.equal(constraints.blocks, 1);
        assert.deepEqual(constraints.list.map((entry) => [entry.stateIds, entry.unknowns]), [[[clamp.voltage], 1]]);
        assert.ok(constraints.list[0].nodeIds.includes(clamp.junction), `${method}: the summary names the junction (${JSON.stringify(constraints.list)}).`);
        assert.ok(constraints.solves > 0 && constraints.iterations >= constraints.solves, `${method}: ${JSON.stringify(constraints)}`);
        errors.push(`${method} ${exp(worst)}`);
    }
    lines.push(`The diode clamp: the capacitor's voltage against the reference worked out here, every method (${errors.join(', ')}); the junction's equation within 1e-9 A at every sample; the summary names the junction's voltage.`);
}

// ---- The kinematic four-bar ----------------------------------------------------------------------------------------------------------
{
    const bar = fourBar();
    const found = [];
    for (const method of METHODS) {
        const result = await samplesOf(bar.document, configurationFor(method, { step: 0.01, stop: 1, interval: 0.05 }));
        let worst = 0;
        let rods = 0;
        for (const sample of result.samples) {
            const a = valueAt(sample, bar.a);
            const b = valueAt(sample, bar.b);
            const c = valueAt(sample, bar.c);
            const closed = linkageClosedForm(a);
            worst = Math.max(worst, Math.abs(b - closed.coupler), Math.abs(c - closed.rocker));
            // The coupler's length from its two ends, each placed from the angles found.
            const ax = linkage.crank * Math.cos(a);
            const ay = linkage.crank * Math.sin(a);
            const bx = linkage.ground + linkage.rocker * Math.cos(c);
            const by = linkage.rocker * Math.sin(c);
            rods = Math.max(rods, Math.abs(Math.hypot(bx - ax, by - ay) - linkage.coupler));
        }
        assert.ok(worst <= 1e-9, `The four-bar under ${method}: the angles are ${worst} off the closed form.`);
        assert.ok(rods <= 1e-9, `The four-bar under ${method}: the coupler is ${rods} m off its length.`);
        assert.equal(result.constraints.largest, 2, 'The coupler and rocker angles are solved together.');
        // The editor's "solved together with ›" (algebraicBlocks, worked out before a run) names the blocks the engine solved.
        assert.deepEqual(algebraicBlocks(bar.document.nodes, bar.document.edges).map((block) => block.states),
            result.constraints.list.map((entry) => [...entry.stateIds].sort((left, right) => left - right)));
        found.push(`${method} ${exp(worst)}`);
    }
    lines.push(`A kinematic four-bar, its crank turning once: the coupler's and rocker's angles against the closed form (${found.join(', ')}), the coupler's length exact within 1e-9 m at every sample; the two angles solved together.`);
}

// ---- Robertson's kinetics, c algebraic ----------------------------------------------------------------------------------------------
{
    const reference = JSON.parse(await readFile(join(root, 'benchmarks', 'chemistry', 'robertson', 'reference.json'), 'utf8'));
    const { document, ids } = robertsonDae();
    const at = reference.times.indexOf(40);
    const found = [];
    for (const method of ['rodas4', 'rodas5p', 'bdf']) {
        const result = await samplesOf(document, { targetTime: 40, globalTimeStep: 0.4, outputInterval: 0.4, method, tolerance: { relative: 1e-10, absolute: 1e-12 } });
        const last = result.samples.at(-1);
        const worst = Math.max(...ids.map((id, species) => Math.abs(valueAt(last, id) - reference.states[at][species]) / reference.states[at][species]));
        assert.ok(worst <= 1e-7, `Robertson with c algebraic under ${method}: ${worst} off the reference at t = 40.`);
        const sum = ids.reduce((total, id) => total + valueAt(last, id), 0);
        assert.ok(Math.abs(sum - 1) <= 1e-12, `Robertson under ${method}: the species sum to ${sum}.`);
        found.push(`${method} ${exp(worst)}`);
    }
    lines.push(`Robertson's kinetics with c algebraic (1 - a - b - c = 0) at t = 40 against the reference, relative (${found.join(', ')}), the species summing to one.`);
}

// ---- A series RLC told by relationships ---------------------------------------------------------------------------------------------
{
    const circuit = rlcCircuit();
    const bound = { euler: 1e-4, rungeKutta4: 1e-8, dormandPrince54: 1e-9, tsit5: 1e-9, rodas4: 1e-9, rodas5p: 1e-9, bdf: 1e-9 };
    const found = [];
    for (const method of METHODS) {
        const result = await samplesOf(circuit.document, configurationFor(method, { step: method === 'euler' ? 1e-4 : 0.01, stop: 5, interval: 0.25 }));
        let worst = 0;
        for (const sample of result.samples) {
            worst = Math.max(worst, Math.abs(valueAt(sample, circuit.q) - rlcExactCharge(sample.time)));
            // The junction's equation: v = Vs - R i, i = flux / L.
            assert.ok(Math.abs(valueAt(sample, circuit.v) - (1 - valueAt(sample, circuit.flux))) <= 1e-9, `The RLC under ${method}: the junction at t = ${sample.time}.`);
        }
        assert.ok(worst <= bound[method], `The RLC under ${method}: the charge is ${worst} off the exact solution.`);
        assert.deepEqual(algebraicBlocks(circuit.document.nodes, circuit.document.edges).map((block) => block.states),
            result.constraints.list.map((entry) => [...entry.stateIds].sort((left, right) => left - right)), 'The editor names the blocks the engine solved.');
        found.push(`${method} ${exp(worst)}`);
    }
    lines.push(`A series RLC told by relationships, the junction algebraic: the charge against the exact solution (${found.join(', ')}).`);
}

// ---- The file round trip, through the engine ------------------------------------------------------------------------------------------
{
    // The diode clamp saved as the app saves (the project file encoder), opened, and saved again: byte for byte the same file, which the
    // engine runs to the same bits as the model it was saved from; the file opened says the requirement and carries the sentinel. With its
    // last algebraic state made a Rate, the requirement and the sentinel go, and the file is the one a model never given them saves.
    const { encodeProjectFile, decodeProjectFile } = await import('../../src/projectFile.mjs');
    const { markAlgebraicStates } = await import('../../src/algebraicStates.mjs');
    const clamp = diodeClamp();
    const saved = await encodeProjectFile(JSON.stringify(clamp.document));
    const opened = JSON.parse(await decodeProjectFile(saved));
    assert.ok(opened.requires.includes('algebraicStates'), 'The file says it needs algebraic states.');
    assert.equal(opened.edges.filter((edge) => edge.sentinel === 'algebraicStates').length, 1, 'The file carries the sentinel.');
    const savedAgain = await encodeProjectFile(JSON.stringify(markAlgebraicStates(opened)));
    assert.ok(Buffer.from(savedAgain).equals(Buffer.from(saved)), 'Opened and saved again, the file is the same, byte for byte.');
    const configuration = configurationFor('rodas5p', { step: 1e-5, stop: 0.02, interval: 0.005, absolute: 1e-16 });
    const fromModel = await samplesOf(clamp.document, configuration);
    const fromFile = await samplesOf(opened, configuration);
    fromModel.samples.forEach((sample, index) => assert.deepEqual(fromFile.samples[index].states, sample.states, `The file opened runs to the same bits at t = ${sample.time}.`));
    const plain = structuredClone(opened);
    plain.nodes.forEach((node) => node.states.forEach((item) => { if (item.kind === 'algebraic') item.kind = 'rate'; }));
    const unmarked = markAlgebraicStates(plain);
    assert.ok(!(unmarked.requires ?? []).includes('algebraicStates') && !unmarked.edges.some((edge) => edge.sentinel !== undefined), 'With no algebraic state left, the requirement and the sentinel go.');
    const never = structuredClone(clamp.document);
    never.nodes.forEach((node) => node.states.forEach((item) => { if (item.kind === 'algebraic') item.kind = 'rate'; }));
    const neverMarked = markAlgebraicStates({ ...never, edges: never.edges.filter((edge) => edge.sentinel === undefined), requires: (never.requires ?? []).filter((entry) => entry !== 'algebraicStates') });
    if (!neverMarked.requires?.length) delete neverMarked.requires;
    assert.ok(Buffer.from(await encodeProjectFile(JSON.stringify(unmarked))).equals(Buffer.from(await encodeProjectFile(JSON.stringify(neverMarked)))), 'It is then the file a model never given them saves.');
    lines.push(`The diode clamp's file opened and saved again is byte-identical (${saved.length} bytes), runs to the same bits under Rodas5P, and loses the requirement and the sentinel with its last algebraic state.`);
}

// ---- Junctions linked by a relationship array -------------------------------------------------------------------------------------------
{
    // Five junctions in a row, the first pulled towards 1 V, the last towards 0 V, through unit conductances (so junction k is at 1 - k/6 V), each linked to the next by one relationship stored as an array and
    // held packed as a file holds it: the engine expands the members and solves the five as one block, which the editor names before a run.
    const model = createModel('Junction row');
    const junctions = [1, 2, 3, 4, 5].map((place) => model.node(`Junction ${place}`, { states: [['v', 'Voltage', 0, 'V', 'algebraic']] }));
    const lamp = model.node('Lamp', { states: [['b', 'Brightness', 0, '', 'rate']] });
    model.sourceTerm(junctions[0], 'v', difference(1, 'v'), { v: state(junctions[0], 'v') });
    model.sourceTerm(junctions[4], 'v', difference(0, 'v'), { v: state(junctions[4], 'v') });
    for (let place = 0; place < 4; ++place) {
        const [from, to] = [junctions[place], junctions[place + 1]];
        model.edge(`Link ${place + 1}–${place + 2}`, from, to, 'v', difference('a', 'b'), { a: state(from, 'v'), b: state(to, 'v') }, { twoWay: true });
    }
    model.edge('Glow', junctions[1], lamp, 'b', 'w', { w: state(junctions[1], 'v') });
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
    const { packRelationshipArrays, storeAsRelationshipArray } = await import('../../src/relationshipArrays.mjs');
    const links = document.edges.filter((edge) => edge.name.startsWith('Link')).map((edge) => edge.id);
    const packed = packRelationshipArrays(storeAsRelationshipArray(document, links, { id: 9000, name: 'Link' }).document);
    assert.deepEqual(packed.edges.filter((edge) => edge.sentinel === undefined).map((edge) => edge.name), ['Glow'], 'The links are held as an array alone.');
    const result = await samplesOf(packed, { targetTime: 1, globalTimeStep: 0.1, outputInterval: 0.5 });
    const voltages = junctions.map((junction) => valueAt(result.samples.at(-1), junction.stateIds.v));
    voltages.forEach((value, place) => assert.ok(Math.abs(value - (1 - (place + 1) / 6)) <= 1e-12, `Junction ${place + 1} is at ${value} V.`));
    const named = algebraicBlocks(packed.nodes, packed.edges, { relationshipArrays: packed.relationshipArrays }).map((block) => block.states);
    assert.deepEqual(named, result.constraints.list.map((entry) => [...entry.stateIds].sort((left, right) => left - right)), 'The editor names the block the engine solved, through the array.');
    assert.deepEqual(named, [junctions.map((junction) => junction.stateIds.v)]);
    lines.push('Five junctions linked by a relationship array held packed: one block of five, as the editor names it, each junction exact.');
}

// ---- Rods held as a relationship array: every member's condition checked and met ---------------------------------------------------
// A relationship array of rods that only hold their length (conditions, no equation, no reset) is compiled member by member, and the model
// check reads every member as the plan does: a flaw in a member past the first is found, as in the same rods kept separately.
{
    const rods = (secondFound) => {
        const model = createModel('Rods in an array');
        const pivots = [0, 1, 2].map((place) => model.node(`Pivot ${place + 1}`, { states: [['x', 'X', place * 10, 'm']] }));
        const beads = [0, 1, 2].map((place) => model.node(`Bead ${place + 1}`, { states: [['x', 'X', place * 10 + 1.5, 'm', place === 1 && !secondFound ? 'rate' : 'found']] }));
        pivots.forEach((pivot, place) => {
            model.sourceTerm(pivot, 'x', 0, {});
            const rod = model.holding(`Rod ${place + 1}`, pivot, beads[place]);
            model.condition(rod, 'length', ['Power', difference('targetX', 'sourceX'), 2], ['Power', 'restLength', 2],
                { targetX: state(beads[place], 'x'), sourceX: state(pivot, 'x'), restLength: parameter('Rod length', 2, 'm') });
        });
        return { document: model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } }), beads };
    };
    const { packRelationshipArrays, storeAsRelationshipArray } = await import('../../src/relationshipArrays.mjs');
    const packedOf = (document) => {
        const ids = document.edges.filter((edge) => edge.name.startsWith('Rod')).map((edge) => edge.id);
        return packRelationshipArrays(storeAsRelationshipArray(document, ids, { id: 9100, name: 'Rods' }).document);
    };
    const good = rods(true);
    const packed = packedOf(good.document);
    assert.ok((packed.relationshipArrays ?? []).length === 1, 'The rods are not held as one array.');
    const result = await samplesOf(packed, { targetTime: 0.2, globalTimeStep: 0.1, outputInterval: 0.1 });
    good.beads.forEach((bead, place) => assert.ok(Math.abs(valueAt(result.samples.at(-1), bead.stateIds.x) - (place * 10 + 2)) <= 1e-6, `Bead ${place + 1} is not held 2 m from its pivot.`));
    // The second bead not found: its rod's condition moves nothing, found through the array as through the rods kept apart.
    const codes = async (document) => (await validateWithEngine(JSON.stringify(document), options)).report.issues.filter((issue) => issue.severity === 'error').map((issue) => issue.code).sort();
    const flawed = rods(false);
    const apart = await codes(flawed.document);
    assert.ok(apart.includes('conditionMovesNothing'), `The rods kept apart: ${apart}.`);
    assert.deepEqual(await codes(packedOf(flawed.document)), apart, 'The array\'s second member is not checked as the rod kept apart is.');
    lines.push('Three rods held as a relationship array: each bead held at its length, and a flaw in the second member found as in the rods kept apart.');
}

// ---- A node's condition's parameter, fitted as any parameter is ------------------------------------------------------------------------
// Bead's x is found by its condition x = k t; k, the condition's own parameter, marked tunable, is fitted to measurements of x = 3t.
{
    const document = {
        format: 'konjugate', version: 1, metadata: { units: 'SI' }, requires: ['algebraicStates'],
        nodes: [{
            id: 1, name: 'Bead', position: [0, 0, 0], sourceTerms: [], appearance: { type: 'primitive', shape: 'box', color: '#888888' },
            states: [{ id: 2, name: 'X', symbol: 'x', initialValue: 0, kind: 'found' }],
            conditions: [{
                id: 3, name: 'path', left: { latex: 'x', mathJson: 'x' }, right: { latex: 'k t', mathJson: ['Multiply', 'k', 't'] },
                bindings: [{ kind: 'state', nodeId: 1, stateId: 2, symbol: 'x' }, { kind: 'parameter', parameterId: 4, symbol: 'k' }, { kind: 'time', symbol: 't' }],
                parameters: [{ id: 4, name: 'Speed', symbol: 'k', value: 1, unit: '', mode: 'constant', tuning: { minimum: 0, maximum: 10 } }]
            }]
        }],
        edges: [],
        runConfigurations: [{ id: 200, name: 'Default', globalTimeStep: 0.1, outputInterval: 0.1 }],
        activeRunConfigurationId: 200
    };
    const csv = ['time,x', ...Array.from({ length: 11 }, (_, row) => `${(row * 0.1).toFixed(1)},${(3 * row * 0.1).toFixed(6)}`)].join('\n');
    const fitted = await fitWithEngine(JSON.stringify(document), csv, { backend: 'nlopt-bobyqa', maxIterations: 200 }, options);
    assert.equal(fitted.available, true, `The fit did not run: ${JSON.stringify(fitted.error ?? fitted.diagnostics ?? '')}`);
    assert.deepEqual(fitted.report.finalParameters.map((parameter) => parameter.id ?? parameter.parameterId), [4], 'The condition\'s parameter is not the one fitted.');
    assert.ok(Math.abs(fitted.report.finalParameters[0].value - 3) < 0.05, `The fit should recover k = 3, got ${fitted.report.finalParameters[0].value}.`);
    lines.push(`A node's condition's parameter fitted as any parameter is: k = ${fitted.report.finalParameters[0].value.toFixed(4)} from measurements of x = 3t.`);
}

// ---- Fractions summing to one: the order study ----------------------------------------------------------------------------------------
{
    const order = async (as) => {
        const { document, p } = fractions(as);
        const errors = [];
        for (const step of [0.1, 0.05, 0.025]) {
            const result = await samplesOf(document, { targetTime: 2, globalTimeStep: step, outputInterval: 0.5, method: 'rungeKutta4' });
            errors.push(Math.abs(valueAt(result.samples.at(-1), p) - fractionExact(2)));
        }
        return errors.slice(1).map((error, index) => Math.log2(errors[index] / error));
    };
    const algebraic = await order('algebraic');
    const update = await order('update');
    for (const measured of algebraic) assert.ok(measured >= 3.9 && measured <= 4.1, `Runge–Kutta 4 with the rest algebraic: order ${algebraic}.`);
    for (const measured of update) assert.ok(measured >= 0.9 && measured <= 1.1, `Runge–Kutta 4 with the rest an Update: order ${update}.`);
    lines.push(`Fractions summing to one under Runge–Kutta 4 (h = 0.1, 0.05, 0.025): order ${algebraic.map((value) => value.toFixed(2)).join(', ')} with the rest algebraic, ${update.map((value) => value.toFixed(2)).join(', ')} with it an Update held through the stages.`);
}

// ---- What the model check finds ---------------------------------------------------------------------------------------------------------
{
    const small = (name, states, build) => {
        const model = createModel(name);
        const node = model.node('Node', { states });
        build(model, node);
        return model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
    };
    const issuesOf = async (document) => (await validateWithEngine(JSON.stringify(document), options)).report.issues;
    const expectIssue = async (label, document, code, named) => {
        const issues = await issuesOf(document);
        const issue = issues.find((entry) => entry.code === code);
        assert.ok(issue, `${label}: expected ${code}, found ${JSON.stringify(issues.map((entry) => entry.code))}.`);
        assert.equal(issue.severity, 'error');
        for (const name of named) assert.ok(issue.message.includes(name), `${label}: the finding names ${name}: ${issue.message}`);
        const refused = await run(document, { targetTime: 1, globalTimeStep: 0.1, outputInterval: 0.5 });
        assert.match(refused.error ?? '', /MODEL_INVALID/, `${label}: the run is refused.`);
    };
    await expectIssue('An algebraic state with nothing in it', small('Empty', [['x', 'X', 0, ''], ['w', 'W', 0, '', 'algebraic']], (model, node) => {
        model.sourceTerm(node, 'x', negate('x'), { x: state(node, 'x') });
    }), 'algebraicStateEmpty', ["Node's w"]);
    // Index 2 is reduced since stage 7: the equation is differentiated once and w found from cos t - w = 0.
    {
        const document = small('Index two', [['x', 'X', 0, ''], ['w', 'W', 0, '', 'algebraic']], (model, node) => {
            model.sourceTerm(node, 'x', 'w', { w: state(node, 'w') });
            model.sourceTerm(node, 'w', difference(['Sin', 't'], 'x'), { t: time, x: state(node, 'x') });
        });
        const issues = await issuesOf(document);
        assert.deepEqual(issues.filter((entry) => entry.severity === 'error').map((entry) => entry.code), [], 'A constraint of index 2 is no longer an error.');
        const note = issues.find((entry) => entry.code === 'constraintIndexReduced');
        assert.ok(note && note.severity === 'note' && note.message.includes('index 2'), `A constraint of index 2 is noted as reduced: ${JSON.stringify(issues)}`);
        const result = await samplesOf(document, { targetTime: 1, globalTimeStep: 0.1, outputInterval: 0.5, method: 'rodas5p', tolerance: { relative: 1e-10, absolute: 1e-10 } });
        const last = result.samples.at(-1);
        const ids = document.nodes[0].states.map((entry) => entry.id);
        assert.ok(Math.abs(valueAt(last, ids[0]) - Math.sin(1)) < 1e-8 && Math.abs(valueAt(last, ids[1]) - Math.cos(1)) < 1e-8,
            `The reduced index-2 model runs: x = ${valueAt(last, ids[0])}, w = ${valueAt(last, ids[1])}.`);
    }
    // A chain needing a fourth differentiation goes past the reduction's limit and keeps the finding.
    await expectIssue('A constraint of index 5', small('Index five', [['a', 'A', 0, ''], ['b', 'B', 1, ''], ['c', 'C', 0, ''], ['d', 'D', -1, ''], ['w', 'W', 0, '', 'algebraic']], (model, node) => {
        model.sourceTerm(node, 'a', 'b', { b: state(node, 'b') });
        model.sourceTerm(node, 'b', 'c', { c: state(node, 'c') });
        model.sourceTerm(node, 'c', 'd', { d: state(node, 'd') });
        model.sourceTerm(node, 'd', 'w', { w: state(node, 'w') });
        model.sourceTerm(node, 'w', difference(['Sin', 't'], 'a'), { t: time, a: state(node, 'a') });
    }), 'constraintIndexTooHigh', ["Node's w"]);
    await expectIssue('Two equations fixing the same thing', small('Redundant', [['a', 'A', 0, '', 'algebraic'], ['b', 'B', 0, '', 'algebraic']], (model, node) => {
        model.sourceTerm(node, 'a', difference(1, 'b'), { b: state(node, 'b') });
        model.sourceTerm(node, 'b', difference(2, 'b'), { b: state(node, 'b') });
    }), 'constraintRedundant', ["Node's a", "Node's b"]);
    await expectIssue('An equation of time alone', small('Time alone', [['w', 'W', 0, '', 'algebraic']], (model, node) => {
        model.sourceTerm(node, 'w', difference(1, 't'), { t: time });
    }), 'constraintRedundant', ["Node's w"]);
    {
        const document = small('Set', [['x', 'X', 1, ''], ['w', 'W', 0, '', 'algebraic']], (model, node) => {
            model.sourceTerm(node, 'x', negate('x'), { x: state(node, 'x') });
            model.sourceTerm(node, 'w', difference('x', 'w'), { x: state(node, 'x'), w: state(node, 'w') });
            model.sourceTerm(node, 'w', difference(1, 'x'), { x: state(node, 'x') });
        });
        document.nodes[0].sourceTerms[2].setsValue = true;
        await expectIssue('An Update onto an algebraic state', document, 'algebraicStateSet', []);
    }
    await expectIssue('A reset onto an algebraic state', small('Reset', [['x', 'X', 1, ''], ['w', 'W', 0, '', 'algebraic']], (model, node) => {
        model.sourceTerm(node, 'x', negate('x'), { x: state(node, 'x') });
        model.sourceTerm(node, 'w', difference('x', 'w'), { x: state(node, 'x'), w: state(node, 'w') });
        model.reset(node, 'w', ['Greater', 't', 0.5], 0, { t: time });
    }), 'resetOnAlgebraicState', []);
    // w^2 + 1 = 0 has no solution: its slope vanishes at the start's guess, so the start says the constraint stopped deciding it.
    {
        const document = small('No solution', [['w', 'W', 0, '', 'algebraic']], (model, node) => {
            model.sourceTerm(node, 'w', sum(['Power', 'w', 2], 1), { w: state(node, 'w') });
        });
        assert.deepEqual((await issuesOf(document)).map((entry) => entry.code), [], 'A constraint without a solution passes the structural check.');
        const refused = await run(document, { targetTime: 1, globalTimeStep: 0.1, outputInterval: 0.5, method: 'rodas5p', tolerance: { relative: 1e-8, absolute: 1e-8 } });
        assert.match(refused.error ?? '', /Node's w/, `A constraint without a solution is refused naming its state: ${refused.error}`);
    }
    lines.push('The model check finds an algebraic state with nothing in it, a constraint of index 5 (index 2 now reduced and run), two equations fixing the same thing, an equation of time alone, an Update and a reset onto an algebraic state, naming the states; each run is refused; a constraint with no solution is refused at its start by name.');
}

// ---- Checkpoints, sessions and resets --------------------------------------------------------------------------------------------------
{
    const clamp = diodeClamp();
    const compared = [];
    for (const method of ['euler', 'rungeKutta4', 'tsit5', 'rodas5p', 'bdf']) {
        const configuration = { ...configurationFor(method, { step: 1e-5, stop: 0.04, interval: 0.005, absolute: 1e-16 }), checkpointInterval: 0.01 };
        const whole = await samplesOf(clamp.document, configuration);
        const first = await samplesOf(clamp.document, { ...configuration, targetTime: 0.02 });
        const continued = await samplesOf(clamp.document, { ...configuration, startCheckpoint: first.checkpoints.at(-1) });
        compared.push(`${method} ${sameBits(`The diode clamp under ${method}, continued from t = 0.02`, whole, continued)}`);
    }
    lines.push(`A run continued from its checkpoint equals the uninterrupted run to the bit (values compared: ${compared.join(', ')}).`);

    // A session back at a checkpoint with the charge replaced: the junction found again there, consistent with the new charge; replacing
    // the junction's voltage itself is refused.
    const configuration = { globalTimeStep: 1e-4, outputInterval: 0.005, checkpointInterval: 0.01, method: 'rodas5p', tolerance: { relative: 1e-10, absolute: 1e-16 } };
    const session = await EngineSession.start(JSON.stringify(clamp.document), configuration, options);
    try {
        await session.advanceTo(0.03, { takeCheckpoints: true });
        const order = session.stateIds;
        const restored = await session.restoreCheckpoint(0.01, [{ stateId: clamp.charge, value: 2e-5 }]);
        const voltage = restored.values[order.indexOf(clamp.voltage)];
        assert.ok(Math.abs(diodeResidual(0.01, voltage, 2e-5)) <= 1e-12, `Back at t = 0.01 with the charge replaced, the junction is found again (V = ${voltage}).`);
        const after = await session.advanceTo(0.02);
        for (const sample of after.samples) {
            const residual = diodeResidual(sample.time, sample.values[order.indexOf(clamp.voltage)], sample.values[order.indexOf(clamp.charge)]);
            assert.ok(Math.abs(residual) <= 1e-9, `After the replaced charge, the junction at t = ${sample.time}: ${residual} A.`);
        }
        // The session's state round trip (restoreState, as the twin and the live window put a session back where it was): the state read
        // at t = 0.02 and given back gives the same run to the bit; given back with the junction's voltage off, the junction is found again.
        const at = await session.restoreCheckpoint(0.02, []);
        const onward = await session.advanceTo(0.03);
        const back = await session.restoreState(at.time, at.values, at.providerStates);
        assert.deepEqual(back.values, at.values, 'The state given back is the state read.');
        const again = await session.advanceTo(0.03);
        assert.equal(again.samples.length, onward.samples.length);
        again.samples.forEach((sample, index) => assert.deepEqual(sample.values, onward.samples[index].values, `Restored, the run at t = ${sample.time} is the same to the bit.`));
        const off = [...at.values];
        off[order.indexOf(clamp.voltage)] += 0.25;
        const mended = await session.restoreState(at.time, off, at.providerStates);
        assert.ok(Math.abs(mended.values[order.indexOf(clamp.voltage)] - at.values[order.indexOf(clamp.voltage)]) <= 1e-9,
            `Restored with the junction 0.25 V off, it is found again (${mended.values[order.indexOf(clamp.voltage)]} V against ${at.values[order.indexOf(clamp.voltage)]} V).`);
        await assert.rejects(session.restoreCheckpoint(0.01, [{ stateId: clamp.voltage, value: 0.3 }]), /found at every instant|algebraic/i, 'Replacing an algebraic state is refused.');
    } finally {
        await session.close();
    }
    lines.push('A session back at a checkpoint with the charge replaced finds the junction again there and carries on consistent; its state read and given back (restoreState) runs on to the same bits, and given back with the junction off finds it again; replacing the junction\'s voltage at a checkpoint is refused.');

    // A reset of the charge at t = 0.025: the junction re-solved at the instant, its equation holding at every sample, the reset's included.
    {
        const model = diodeClamp();
        const capacitor = model.document.nodes.find((node) => node.id === model.capacitor);
        capacitor.resets = [{ id: 9001, state: 'charge', stateId: model.charge, when: { latex: 't > 0.025', mathJson: ['Greater', 't', 0.025] },
            value: { latex: '0', mathJson: 0 }, bindings: [{ kind: 'time', symbol: 't' }], parameters: [] }];
        model.document.requires = [...new Set([...(model.document.requires ?? []), 'resets'])];
        for (const method of ['euler', 'rungeKutta4', 'tsit5', 'rodas5p']) {
            const configuration = configurationFor(method, { step: 1e-5, stop: 0.05, interval: 0.005, absolute: 1e-16 });
            const result = await samplesOf(model.document, configuration);
            const without = await samplesOf(diodeClamp().document, configuration);
            const after = result.samples.find((sample) => sample.time > 0.025 + 1e-9);
            const before = without.samples.find((sample) => sample.time === after.time);
            assert.ok(valueAt(after, model.charge) - valueAt(before, model.charge) > 1e-6, `${method}: the reset emptied the capacitor (${valueAt(after, model.charge)} against ${valueAt(before, model.charge)} without it).`);
            for (const sample of result.samples) {
                const residual = diodeResidual(sample.time, valueAt(sample, model.voltage), valueAt(sample, model.charge));
                assert.ok(Math.abs(residual) <= 1e-9, `${method}, with the reset: the junction at t = ${sample.time} is ${residual} A off.`);
            }
        }
        lines.push('A reset emptying the capacitor at t = 0.025 re-solves the junction at the instant: its equation holds at every sample (Euler, Runge–Kutta 4, Tsit5, Rodas5P).');
    }
}

// ---- Backends and gradients ---------------------------------------------------------------------------------------------------------------
{
    const circuit = rlcCircuit();
    for (const method of ['euler', 'rungeKutta4', 'tsit5', 'rodas5p', 'bdf']) {
        const configuration = configurationFor(method, { step: 0.01, stop: 2, interval: 0.25 });
        const serial = await samplesOf(circuit.document, { ...configuration, execution: { backend: 'serial' } });
        for (const execution of [{ backend: 'threadPool', workerThreads: 2 }, { backend: 'threadPool', workerThreads: 3 }, { backend: 'partitioned', workerThreads: 2, partitionCount: 2 }]) {
            const other = await samplesOf(circuit.document, { ...configuration, execution });
            sameBits(`The RLC under ${method}, ${JSON.stringify(execution)}`, serial, other);
            assert.equal(other.samples.length, serial.samples.length);
        }
    }
    lines.push('Serial, thread-pool (2 and 3 workers) and partitioned (2 partitions) backends give the same bits with the junction algebraic (Euler, Runge–Kutta 4, Tsit5, Rodas5P, BDF).');
}

// ---- Tuning gradients through algebraic states (stage 4) -------------------------------------------------------------------------------
// The implicit function theorem in the sensitivities: S_z = -g_z^-1 (g_x S_x + g_p) for every block, at every stage. Each tuned parameter's
// gradient checked against whole-run central differences (the engine's gradient check), the objective with sensitivities equal to the one
// without to the bit; under Rosenbrock left to differences with the reason constraintsUnderStiff, as the proposal says.
{
    const accuracy = [];
    // The points as the fit orders its parameters (check.parameterIds), from each point's values by parameter id.
    const ordered = async (project, objective, points) => {
        const { parameterIds } = await checkGradientWithEngine(JSON.stringify(project), '', { objective, points: [] }, options);
        return points.map((point) => parameterIds.map((id) => point[id]));
    };
    // The worst relative disagreement of the exact gradient with the finer central differences over every point, checked within `bound`.
    const checkExact = async (label, document, configuration, objective, points, { bound = 1e-5 } = {}) => {
        const project = { ...document, runConfigurations: [{ id: 900, name: 'Gradient', ...configuration }], activeRunConfigurationId: 900 };
        const check = await checkGradientWithEngine(JSON.stringify(project), '', { objective, points: await ordered(project, objective, points) }, options);
        assert.ok(check.available, 'The engine was not found.');
        assert.equal(check.kind, 'exact', `${label}: the gradient is ${check.kind} (${check.reason}).`);
        let worst = 0;
        for (const point of check.points) {
            assert.ok(Object.is(point.objective, point.plainObjective), `${label}: the objective is ${point.objective} with sensitivities and ${point.plainObjective} without.`);
            const scale = Math.max(...point.finerDifferences.map(Math.abs), 1e-300);
            point.gradient.forEach((value, index) => {
                assert.ok(Number.isFinite(value), `${label}: parameter ${index} has no exact gradient (${point.unavailable}).`);
                worst = Math.max(worst, Math.abs(value - point.finerDifferences[index]) / scale);
            });
        }
        assert.ok(worst <= bound, `${label}: the exact gradient is ${exp(worst)} (relative) from whole-run differences, above ${exp(bound)}. ${JSON.stringify(check.points.map((point) => [point.gradient, point.finerDifferences]))}`);
        accuracy.push(`${label} ${exp(worst)}`);
        return check;
    };
    const refusedUnderStiff = async (label, document, configuration, objective, points) => {
        const project = { ...document, runConfigurations: [{ id: 900, name: 'Gradient', ...configuration }], activeRunConfigurationId: 900 };
        const check = await checkGradientWithEngine(JSON.stringify(project), '', { objective, points: await ordered(project, objective, points) }, options);
        assert.equal(check.reason, 'constraintsUnderStiff', `${label}: the reason is ${check.reason}.`);
        assert.ok(check.exact.every((exact) => !exact), `${label}: ${JSON.stringify(check.exact)}.`);
        for (const point of check.points) assert.ok(Object.is(point.objective, point.plainObjective), `${label}: the objective differs with sensitivities.`);
    };
    const parameterNamed = (document, name) => {
        for (const owner of [...document.nodes.flatMap((node) => [...(node.sourceTerms ?? []), ...(node.conditions ?? [])]), ...document.edges]) {
            const found = owner.parameters?.find((entry) => entry.name === name);
            if (found) return found;
        }
        throw new Error(`No parameter named ${name}.`);
    };

    // The diode clamp: R1 in the junction's own part (g_p), R2 and C in the two-way relationship (both the junction's residual and the charge's
    // rate); the objective reads the charge and the junction's voltage, an algebraic state, at its samples.
    {
        const clamp = diodeClamp();
        const [r1, r2, c] = ['Source resistance', 'Resistance', 'Capacitance'].map((name) => parameterNamed(clamp.document, name));
        r1.tuning = { minimum: 500, maximum: 2000 };
        r2.tuning = { minimum: 500, maximum: 2000 };
        c.tuning = { minimum: 5e-6, maximum: 2e-5 };
        const objective = { expression: 'integral((10000 * q - 0.05)^2 + 0.01 * (v - 0.3)^2)', direction: 'minimise', targetTime: 0.03, timeStep: 0.0005,
            variables: [{ name: 'q', kind: 'state', id: clamp.charge }, { name: 'v', kind: 'state', id: clamp.voltage }] };
        const points = [{ [r1.id]: 1000, [r2.id]: 1000, [c.id]: 1e-5 }, { [r1.id]: 1300, [r2.id]: 800, [c.id]: 1.4e-5 }];
        for (const method of ['euler', 'rungeKutta4', 'dormandPrince54', 'tsit5', 'bdf']) {
            const configuration = method === 'euler' ? { targetTime: 0.03, globalTimeStep: 2e-5, outputInterval: 0.0005 }
                : configurationFor(method, { step: 2e-5, stop: 0.03, interval: 0.0005, ...(method === 'bdf' ? { relative: 1e-10, absolute: 1e-16 } : { relative: 1e-11, absolute: 1e-17 }) });
            // BDF at 1e-10 and 1e-16: tighter, a probe run's Newton stalls on the junction at 1e-19 off (as before this stage).
            await checkExact(`diode clamp, ${method}`, clamp.document, configuration, objective, points);
        }
        // Forced into the mass-matrix form: the algebraic state a state of BDF's, its rows the residual's in the differentiated corrector. (A
        // fit's trials take the run configuration's constraints since stage 4.) At 1e-10 and 1e-16, as the state-space form: the junction
        // measured to the relative tolerance times its size or 1 at least (stage 4 review).
        await checkExact('diode clamp, BDF in the mass-matrix form', clamp.document,
            { ...configurationFor('bdf', { stop: 0.03, interval: 0.0005, relative: 1e-10, absolute: 1e-16 }), constraints: { form: 'massMatrix' } }, objective, points);
        for (const method of ['rodas4', 'rodas5p']) {
            await refusedUnderStiff(`diode clamp, ${method}`, clamp.document, configurationFor(method, { stop: 0.03, interval: 0.0005, absolute: 1e-16 }), objective, points);
        }
    }

    // The RLC told by relationships: the capacitance reaches the junction through the charge.
    {
        const circuit = rlcCircuit();
        const capacitance = circuit.document.edges.find((edge) => edge.name === 'Capacitor voltage against the inductor').parameters[0];
        capacitance.tuning = { minimum: 0.1, maximum: 1 };
        const objective = { expression: 'integral((q - 0.2)^2)', direction: 'minimise', targetTime: 2, timeStep: 0.05, variables: [{ name: 'q', kind: 'state', id: circuit.q }] };
        for (const method of ['euler', 'rungeKutta4', 'tsit5', 'bdf']) {
            const configuration = method === 'euler' ? { targetTime: 2, globalTimeStep: 0.001, outputInterval: 0.05 } : configurationFor(method, { step: 0.01, stop: 2, interval: 0.05, relative: 1e-11, absolute: 1e-12 });
            await checkExact(`RLC, ${method}`, circuit.document, configuration, objective, [{ [capacitance.id]: 0.25 }, { [capacitance.id]: 0.5 }]);
        }
        await checkExact('RLC, BDF in the mass-matrix form', circuit.document, { ...configurationFor('bdf', { stop: 2, interval: 0.05, relative: 1e-11, absolute: 1e-12 }), constraints: { form: 'massMatrix' } },
            objective, [{ [capacitance.id]: 0.25 }, { [capacitance.id]: 0.5 }]);
        await refusedUnderStiff('RLC, rodas5p', circuit.document, configurationFor('rodas5p', { stop: 2, interval: 0.05 }), objective, [{ [capacitance.id]: 0.25 }]);
    }

    // Found states and conditions: a node's condition with a parameter of its own (w + a w^3 = x) and a relationship's condition with the
    // relationship's parameter (v = b x), each found state read by a Rate.
    {
        const model = createModel('Conditions tuned');
        const p = model.node('P', { states: [['x', 'X', 1, ''], ['w', 'W', 0.5, '', 'found']] });
        const q = model.node('Q', { position: [2, 0, 0], states: [['y', 'Y', 0, ''], ['v', 'V', 0, '', 'found']] });
        model.sourceTerm(p, 'x', negate('w'), { w: state(p, 'w') });
        model.sourceTerm(q, 'y', difference('v', 'y'), { v: state(q, 'v'), y: state(q, 'y') });
        model.edge('W into Y', p, q, 'y', 'w', { w: state(p, 'w') });
        model.condition(p, 'cubic', sum('w', product('a', ['Power', 'w', 3])), 'x', { w: state(p, 'w'), x: state(p, 'x'), a: parameter('Stiffness', 0.5, '') });
        const holds = model.holding('Follows', p, q, { sourceState: 'x', targetState: 'v' });
        model.condition(holds, 'proportion', 'v', product('b', 'x'), { v: state(q, 'v'), x: state(p, 'x'), b: parameter('Ratio', 2, '') });
        const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.01, outputInterval: 0.1 } });
        // w is read by a relationship into Q, so it is no node-local block: under Euler it is held through each step.
        const [stiffness, ratio] = ['Stiffness', 'Ratio'].map((name) => parameterNamed(document, name));
        stiffness.tuning = { minimum: 0, maximum: 2 };
        ratio.tuning = { minimum: 0, maximum: 5 };
        const objective = { expression: 'integral((y - 0.3)^2 + (w - 0.2)^2)', direction: 'minimise', targetTime: 2, timeStep: 0.05,
            variables: [{ name: 'y', kind: 'state', id: q.stateIds.y }, { name: 'w', kind: 'state', id: p.stateIds.w }] };
        for (const method of ['euler', 'rungeKutta4', 'dormandPrince54', 'tsit5', 'bdf']) {
            const configuration = method === 'euler' ? { targetTime: 2, globalTimeStep: 0.001, outputInterval: 0.05 } : configurationFor(method, { step: 0.01, stop: 2, interval: 0.05, relative: 1e-11, absolute: 1e-12 });
            await checkExact(`conditions, ${method}`, document, configuration, objective, [{ [stiffness.id]: 0.5, [ratio.id]: 2 }, { [stiffness.id]: 1.2, [ratio.id]: 0.7 }]);
        }
        await checkExact('conditions, BDF in the mass-matrix form', document, { ...configurationFor('bdf', { stop: 2, interval: 0.05, relative: 1e-11, absolute: 1e-12 }), constraints: { form: 'massMatrix' } },
            objective, [{ [stiffness.id]: 0.5, [ratio.id]: 2 }, { [stiffness.id]: 1.2, [ratio.id]: 0.7 }]);
        await refusedUnderStiff('conditions, rodas4', document, configurationFor('rodas4', { stop: 2, interval: 0.05 }), objective, [{ [stiffness.id]: 0.5, [ratio.id]: 2 }]);
    }

    // Euler, node by node, with the block within one node solved at its four substeps: 0 = a x - w, x' = -w.
    {
        const model = createModel('Within one node, tuned');
        const node = model.node('Node', { states: [['x', 'X', 1, ''], ['w', 'W', 0, '', 'algebraic']] });
        model.sourceTerm(node, 'x', negate('w'), { w: state(node, 'w') });
        model.sourceTerm(node, 'w', difference(product('a', 'x'), 'w'), { a: parameter('Gain', 1, ''), x: state(node, 'x'), w: state(node, 'w') });
        const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
        document.nodes[0].numerics = { substepsPerGlobalStep: 4 };
        const gain = parameterNamed(document, 'Gain');
        gain.tuning = { minimum: 0.1, maximum: 3 };
        const objective = { expression: 'integral((x - 0.5)^2)', direction: 'minimise', targetTime: 2, timeStep: 0.1, variables: [{ name: 'x', kind: 'state', id: node.stateIds.x }] };
        await checkExact('a block within one node, Euler with 4 substeps', document, { targetTime: 2, globalTimeStep: 0.1, outputInterval: 0.1 }, objective, [{ [gain.id]: 1 }, { [gain.id]: 1.7 }]);
    }

    // The switched diode, located as an event: its instant moves with R1, and the switch reads the junction's voltage, an algebraic state.
    {
        const switched = diodeClamp();
        const junction = switched.document.nodes.find((node) => node.id === switched.junction);
        const own = junction.sourceTerms[0];
        own.expressionModel.mathJson = ['Add', own.expressionModel.mathJson[1], ['Negate', ['Which', ['Greater', 'voltage', 0.6], ['Divide', ['Add', 'voltage', -0.6], 10], 'True', 0]]];
        const [r1, r2] = ['Source resistance', 'Resistance'].map((name) => parameterNamed(switched.document, name));
        r1.tuning = { minimum: 500, maximum: 2000 };
        r2.tuning = { minimum: 500, maximum: 2000 };
        const objective = { expression: 'integral((10000 * q - 0.05)^2 + 0.01 * (v - 0.3)^2)', direction: 'minimise', targetTime: 0.03, timeStep: 0.0005,
            variables: [{ name: 'q', kind: 'state', id: switched.charge }, { name: 'v', kind: 'state', id: switched.voltage }] };
        for (const method of ['rungeKutta4', 'tsit5']) {
            await checkExact(`switched diode with its events located, ${method}`, switched.document,
                configurationFor(method, { step: 1e-5, stop: 0.03, interval: 0.0005, relative: 1e-11, absolute: 1e-17 }), objective, [{ [r1.id]: 1000, [r2.id]: 1000 }, { [r1.id]: 1300, [r2.id]: 800 }], { bound: 1e-4 });
        }
    }

    // A switch reading a scheduled parameter (stage 4 review): the instant moves with the schedule's rate as with the time, ġ = g_x ẋ + g_t +
    // g_p ṗ. p is a stored schedule rising as the time (linear), k tuned. Written on the Rate state's own condition (x' = 1 once k p + 0.3 x > 1,
    // 0.2 before), and through an algebraic state, 0 = k p + c x - z, the condition on z, with c = 0.3 and c = 0 (z then moves with the
    // schedule alone, so without ṗ the switch would seem to graze). k is 0.55 and 0.85, so no switch falls on a sample, where the sampled
    // objective has a corner (one-sided exact derivatives against central differences).
    {
        const SCHEDULE = 777777;
        const scheduled = (document) => {
            document.sharedParameters = [{ id: SCHEDULE, name: 'P', symbol: 'p', value: 0, unit: '', mode: 'constant', schedule: { interpolation: 'linear', samples: [[0, 0], [4, 4]] } }];
            for (const node of document.nodes) for (const term of node.sourceTerms) for (const entry of term.parameters ?? []) if (entry.symbol === 'p') entry.sharedParameterId = SCHEDULE;
            return document;
        };
        const cases = [];
        for (const c of [0.3, 0]) {
            const model = createModel('Scheduled switch');
            const node = model.node('Node', { states: [['x', 'X', 0, '']] });
            model.sourceTerm(node, 'x', ['Which', ['Greater', sum(product('k', 'p'), product(c, 'x')), 1], 1, 'True', 0.2],
                { k: parameter('Slope', 0.55, ''), p: parameter('P', 0, ''), x: state(node, 'x') });
            cases.push({ label: `a Rate state's condition k p + ${c} x > 1, a scheduled p`, document: scheduled(model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.05, outputInterval: 0.05 } })), x: node.stateIds.x });
        }
        for (const c of [0.3, 0]) {
            const model = createModel('Scheduled switch through z');
            const node = model.node('Node', { states: [['x', 'X', 0, ''], ['z', 'Z', 0, '', 'algebraic']] });
            model.sourceTerm(node, 'x', ['Which', ['Greater', 'z', 1], 1, 'True', 0.2], { z: state(node, 'z') });
            model.sourceTerm(node, 'z', difference(sum(product('k', 'p'), product(c, 'x')), 'z'), { k: parameter('Slope', 0.55, ''), p: parameter('P', 0, ''), x: state(node, 'x'), z: state(node, 'z') });
            cases.push({ label: `the condition on z = k p + ${c} x, a scheduled p`, document: scheduled(model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.05, outputInterval: 0.05 } })), x: node.stateIds.x });
        }
        for (const { label, document, x } of cases) {
            const slope = parameterNamed(document, 'Slope');
            slope.tuning = { minimum: 0.1, maximum: 2 };
            const objective = { expression: 'integral((x - 1)^2)', direction: 'minimise', targetTime: 3, timeStep: 0.05, variables: [{ name: 'x', kind: 'state', id: x }] };
            for (const method of ['rungeKutta4', 'tsit5', 'bdf']) {
                await checkExact(`${label}, ${method}`, document, configurationFor(method, { step: 1e-3, stop: 3, interval: 0.05, relative: 1e-11, absolute: 1e-12 }), objective,
                    [{ [slope.id]: 0.55 }, { [slope.id]: 0.85 }], { bound: 1e-4 });
            }
        }
    }
    // An event's jump where the old branch's equation has many roots (stage 4 review): sin z = 0.5 + 0.01 x until x > 0.5, then
    // z = 3 + 0.01 x. The rates before the jump are taken with z on the old branch, solved from where the step began (z near 0.53): from the
    // new branch's value (near 3), the run's kept point, Newton on the old branch's equation finds the root near 2.61 instead.
    {
        const model = createModel('Branches at a jump');
        const node = model.node('Node', { states: [['x', 'X', 0, ''], ['y', 'Y', 0, ''], ['z', 'Z', 0.5, '', 'algebraic']] });
        model.sourceTerm(node, 'x', 'k', { k: parameter('Speed', 1, '') });
        model.sourceTerm(node, 'y', 'z', { z: state(node, 'z') });
        model.sourceTerm(node, 'z', ['Which', ['Greater', 'x', 0.5], difference(sum(3, product(0.01, 'x')), 'z'),
            'True', difference(['Sin', 'z'], sum(0.5, product(0.01, 'x')))], { x: state(node, 'x'), z: state(node, 'z') });
        const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.05, outputInterval: 0.05 } });
        const speed = parameterNamed(document, 'Speed');
        speed.value = 1.1;
        speed.tuning = { minimum: 0.5, maximum: 3 };
        const objective = { expression: 'integral((y - 0.5)^2)', direction: 'minimise', targetTime: 1, timeStep: 0.05, variables: [{ name: 'y', kind: 'state', id: node.stateIds.y }] };
        for (const method of ['rungeKutta4', 'dormandPrince54', 'tsit5']) {
            await checkExact(`z on its old branch before a jump, ${method}`, document, configurationFor(method, { step: 1e-3, stop: 1, interval: 0.05, relative: 1e-11, absolute: 1e-12 }), objective,
                [{ [speed.id]: 1.1 }, { [speed.id]: 1.7 }], { bound: 1e-4 });
        }
    }

    // The mass-matrix form at a schedule's corner within a rounding of a global step's end (stage 4 review): the run's residuals read the
    // schedule on the step's own side of it there (residualTime), and so do the sensitivities'. z = a p, p holding 1 then 5 from just before
    // 0.7, ten Rate states x_i' = z - x_i (the automatic rule's mass-matrix form), a tuned.
    {
        const model = createModel('Corner at a step end, tuned');
        const hub = model.node('A', { type: 'A', states: [['z', 'Z', 0, '', 'algebraic']] });
        const xs = [];
        for (let index = 0; index < 10; index += 1) {
            const node = model.node(`B${index}`, { type: 'B', position: [3, index, 0], states: [['x', 'X', 0, '']] });
            xs.push(node.stateIds.x);
            model.edge(`L${index}`, hub, node, 'x', difference('sz', 'tx'), { sz: state(hub, 'z'), tx: state(node, 'x') }, { twoWay: true });
        }
        model.sourceTerm(hub, 'z', difference(product('a', 'p'), 'z'), { z: state(hub, 'z'), a: parameter('Amp', 1, ''), p: parameter('P', 1, '') });
        const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
        document.sharedParameters = [{ id: 777777, name: 'P', symbol: 'p', value: 1, unit: '', mode: 'constant', schedule: { interpolation: 'hold', samples: [[0, 1], [0.7 - 1e-13, 5], [1.93, 5]] } }];
        parameterNamed(document, 'P').sharedParameterId = 777777;
        const amp = parameterNamed(document, 'Amp');
        amp.tuning = { minimum: 0.1, maximum: 3 };
        const objective = { expression: `integral((x - 1)^2)`, direction: 'minimise', targetTime: 1.2, timeStep: 0.1, variables: [{ name: 'x', kind: 'state', id: xs[0] }] };
        const configuration = { targetTime: 1.2, globalTimeStep: 0.1, outputInterval: 0.1, method: 'bdf', tolerance: { relative: 1e-10, absolute: 1e-12 } };
        const run = await runWithEngine(JSON.stringify(document), configuration, options);
        assert.equal(run.result?.constraints?.form, 'massMatrix', `The corner model's form: ${run.result?.constraints?.form}.`);
        await checkExact('a schedule\'s corner a rounding before a global step\'s end, BDF in the mass-matrix form', document, configuration, objective, [{ [amp.id]: 1 }, { [amp.id]: 1.5 }]);
    }
    lines.push(`Tuning gradients through algebraic states and conditions exact (worst relative difference from whole-run central differences): ${accuracy.join('; ')}; the objective with sensitivities equal to the one without to the bit; under Rodas4 and Rodas5P left to differences (constraintsUnderStiff).`);

    // A fit round trip: the diode clamp's junction voltage, an algebraic state, measured with R2 = 1000 Ω, fitted from 1600 Ω by the
    // automatic choice, which takes Levenberg–Marquardt with the exact gradient. (The charge, near a microcoulomb, is too small a column.)
    {
        const truth = diodeClamp();
        const configuration = configurationFor('tsit5', { stop: 0.03, interval: 0.001, relative: 1e-11, absolute: 1e-17 });
        const measured = await samplesOf(truth.document, configuration);
        const csv = ['time,voltage', ...measured.samples.map((sample) => `${sample.time},${valueAt(sample, truth.voltage)}`)].join('\n');
        const start = diodeClamp();
        const resistance = parameterNamed(start.document, 'Resistance');
        resistance.value = 1600;
        resistance.tuning = { minimum: 500, maximum: 3000 };
        const project = { ...start.document, runConfigurations: [{ id: 900, name: 'Fit', ...configuration }], activeRunConfigurationId: 900 };
        const fitted = await fitWithEngine(JSON.stringify(project), csv, { backend: 'automatic', maxIterations: 100 }, options);
        assert.equal(fitted.available, true, `The fit did not run: ${JSON.stringify(fitted.error ?? fitted.diagnostics ?? '')}`);
        assert.equal(fitted.report.gradient, 'exact', `The fit's gradient is ${fitted.report.gradient} (${fitted.report.gradientReason ?? ''}).`);
        const value = fitted.report.finalParameters[0].value;
        assert.ok(Math.abs(value / 1000 - 1) < 1e-5, `The fit should recover R2 = 1000 Ω, got ${value}.`);
        lines.push(`A fit round trip through the diode clamp: R2 = ${value.toPrecision(10)} Ω recovered from 1600 Ω by ${fitted.report.backend} with the exact gradient in ${fitted.report.evaluations} simulations.`);
    }

    // The memory a gradient check takes on one large block (stage 4 review), measured as the engine's peak resident size (time's own
    // report, macOS and Linux): what the parameters reach goes through one vertex per block, not an edge from each value read to each of
    // the block's unknowns (an 8,000-unknown ring held 64 million of them); and in the mass-matrix form, where no block is solved, the
    // steps allocate no unit rows of states x integrated (a 6,000-state system's 288 MB a step, mostly untouched pages): the check within
    // 230 MB of the run there.
    {
        const timeTool = '/usr/bin/time';
        const platformFlag = process.platform === 'darwin' ? '-l' : process.platform === 'linux' ? '-v' : null;
        if (!platformFlag || !existsSync(timeTool)) {
            lines.push('The gradient check\'s memory on one large block: not measured here (no time tool with a peak resident size).');
        } else {
            const engine = await resolveEnginePath(options);
            const directory = await mkdtemp(join(tmpdir(), 'konjugate-peak-'));
            const wrapper = join(directory, 'engine.sh');
            // On macOS, MallocSpaceEfficient has malloc give freed pages back as it frees them, so the peak is the memory in use rather than
            // what malloc kept after a free, which moves with the order of allocations alone: the same check measured 753 MB or 883 MB after a
            // change to how the engine reads a project's text (4d539496) and 745 MB or 726 MB with it set. The run and the check both.
            const environment = process.platform === 'darwin' ? 'export MallocSpaceEfficient=1\n' : '';
            await writeFile(wrapper, `#!/bin/sh\n${environment}exec ${timeTool} ${platformFlag} -o "${directory}/time-$$.txt" "${engine}" "$@"\n`);
            await chmod(wrapper, 0o755);
            // The largest peak among the engine processes since the last call, in MB.
            const peak = async () => {
                let largest = 0;
                for (const file of await readdir(directory)) {
                    if (!file.startsWith('time-')) continue;
                    const text = await readFile(join(directory, file), 'utf8');
                    const mac = text.match(/(\d+)\s+maximum resident set size/);
                    const linux = text.match(/Maximum resident set size \(kbytes\):\s*(\d+)/);
                    if (mac) largest = Math.max(largest, Number(mac[1]) / 1048576);
                    if (linux) largest = Math.max(largest, Number(linux[1]) / 1024);
                    await rm(join(directory, file));
                }
                return largest;
            };
            const ringModel = (count, withRates) => {
                const model = createModel('One large block');
                const ring = model.node('Ring', { states: [...Array.from({ length: count }, (_, index) => [`w${index}`, `W${index}`, 0, '', 'algebraic']),
                    ...(withRates ? Array.from({ length: count }, (_, index) => [`x${index}`, `X${index}`, 0, '']) : [])] });
                if (withRates) {
                    for (let index = 0; index < count; index += 1) {
                        model.sourceTerm(ring, `x${index}`, difference(`w${index}`, `x${index}`), { [`w${index}`]: state(ring, `w${index}`), [`x${index}`]: state(ring, `x${index}`) });
                    }
                }
                const rate = model.node('Rate', { position: [3, 0, 0], states: [['x', 'X', 0, '']] });
                for (let index = 0; index < count; index += 1) {
                    const next = `w${(index + 1) % count}`;
                    const uses = { [`w${index}`]: state(ring, `w${index}`), [next]: state(ring, next) };
                    if (index === 0) uses.b = parameter('Gain', 0.5, '');
                    model.sourceTerm(ring, `w${index}`, difference(sum(1, product(index === 0 ? 'b' : 0.5, next)), `w${index}`), uses);
                }
                model.edge('Feed', ring, rate, 'x', difference('w', 'x'), { w: state(ring, 'w0'), x: state(rate, 'x') });
                const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
                document.nodes[0].sourceTerms.flatMap((term) => term.parameters ?? []).find((entry) => entry.name === 'Gain').tuning = { minimum: 0.1, maximum: 0.9 };
                return { document, x: rate.stateIds.x };
            };
            const measured = [];
            const before = process.env.KONJUGATE_ENGINE_PATH;
            process.env.KONJUGATE_ENGINE_PATH = wrapper;
            try {
                for (const { label, count, withRates, configuration, within } of [
                    { label: 'an 8,000-unknown ring under Tsit5', count: 8000, withRates: false, configuration: { method: 'tsit5' },
                        within: (plain, check) => check <= 3 * plain },
                    { label: 'a 3,000-unknown ring and 3,000 Rate states under BDF in the mass-matrix form', count: 3000, withRates: true,
                        configuration: { method: 'bdf', constraints: { form: 'massMatrix' } }, within: (plain, check) => check <= plain + 230 }
                ]) {
                    const { document, x } = ringModel(count, withRates);
                    const run = { targetTime: 1, globalTimeStep: 0.1, outputInterval: 0.1, tolerance: { relative: 1e-8, absolute: 1e-10 }, ...configuration };
                    const result = await samplesOf(document, run);
                    if (configuration.constraints) assert.equal(result.constraints.form, 'massMatrix', `${label}: the mass-matrix form.`);
                    const plain = await peak();
                    const project = { ...document, runConfigurations: [{ id: 9999999, name: 'Check', ...run }], activeRunConfigurationId: 9999999 };
                    const objective = { expression: 'integral((x - 1)^2)', direction: 'minimise', targetTime: 1, timeStep: 0.1, variables: [{ name: 'x', kind: 'state', id: x }] };
                    const check = await checkGradientWithEngine(JSON.stringify(project), '', { objective, points: [] }, options);
                    assert.equal(check.kind, 'exact', `${label}: the gradient check's kind ${check.kind} (${check.reason ?? ''}).`);
                    const checked = await peak();
                    assert.ok(plain > 0 && checked > 0, `${label}: no peak resident size measured.`);
                    assert.ok(within(plain, checked), `${label}: the gradient check's peak ${checked.toFixed(0)} MB against the run's ${plain.toFixed(0)} MB.`);
                    measured.push(`${label} ${checked.toFixed(0)} MB (the run ${plain.toFixed(0)} MB)`);
                }
            } finally {
                if (before === undefined) delete process.env.KONJUGATE_ENGINE_PATH;
                else process.env.KONJUGATE_ENGINE_PATH = before;
                await rm(directory, { recursive: true, force: true });
            }
            lines.push(`The gradient check's peak resident size on one large block: ${measured.join('; ')}.`);
        }
    }
}

// ---- Findings, program parts, conditions and Euler's substeps (stage 2, second part) -------------------------------------------------
{
    const issuesOf = async (document) => (await validateWithEngine(JSON.stringify(document), options)).report.issues;
    // A tuned start of an algebraic state: said, the run still taken.
    {
        const model = createModel('Tuned start');
        const node = model.node('Node', { states: [['x', 'X', 1, ''], ['w', 'W', 0.5, '', 'algebraic']] });
        model.sourceTerm(node, 'x', negate('x'), { x: state(node, 'x') });
        model.sourceTerm(node, 'w', difference('x', 'w'), { x: state(node, 'x'), w: state(node, 'w') });
        const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
        document.nodes[0].states[1].tuning = { minimum: 0, maximum: 1 };
        const issue = (await issuesOf(document)).find((entry) => entry.code === 'algebraicStartTuned');
        assert.ok(issue, 'A tuned start of an algebraic state is said.');
        assert.equal(issue.severity, 'warning');
        assert.match(issue.message, /Node's w is found at every instant/);
    }
    // 301 algebraic states in one ring: one block, said as information (a note), which neither stops the run nor counts as a warning.
    {
        const count = 301;
        const model = createModel('Large block');
        const states = Array.from({ length: count }, (_, index) => [`w${index}`, `W${index}`, 0, '', 'algebraic']);
        const node = model.node('Ring', { states });
        for (let index = 0; index < count; index += 1) {
            const next = `w${(index + 1) % count}`;
            model.sourceTerm(node, `w${index}`, difference(sum(1, ['Multiply', 0.5, next]), `w${index}`), { [`w${index}`]: state(node, `w${index}`), [next]: state(node, next) });
        }
        const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
        const issues = await issuesOf(document);
        const issue = issues.find((entry) => entry.code === 'constraintBlockLarge');
        assert.ok(issue, `A block of ${count} is said: ${JSON.stringify(issues.map((entry) => entry.code))}.`);
        assert.equal(issue.severity, 'note');
        assert.match(issue.message, /and 298 others are solved together as one system of 301 equations/);
        const result = await samplesOf(document, { targetTime: 0.2, globalTimeStep: 0.1, outputInterval: 0.1 });
        assert.ok(Math.abs(valueAt(result.samples.at(-1), node.stateIds.w0) - 2) <= 1e-9, 'Every w is 1 + w / 2, so 2.');
    }
    lines.push('A tuned start of an algebraic state is said (a warning); a block of 301 unknowns is said as information and runs.');

    // A version 2 program's output onto the junction: a part of its equation. The diode's current given by a Python program equals it
    // written as an equation, under every method.
    {
        const diodeProgram = `import math
from konjugate.v2 import Input, Node, Output


class Diode(Node):
    voltage = Input("V")
    current = Output("A")

    def evaluate(self, t, x):
        return self.outputs(current=-${diode.saturationCurrent} * (math.exp(x.voltage / ${diode.thermalVoltage}) - 1))
`;
        const programmed = diodeClamp();
        const junction = programmed.document.nodes.find((node) => node.id === programmed.junction);
        // The junction's own part without the diode: (A sin(2 pi f t) - V) / R1.
        const own = junction.sourceTerms[0];
        own.expressionModel.mathJson = own.expressionModel.mathJson[1];
        junction.implementation = {
            kind: 'python', providerApiVersion: 2, source: diodeProgram,
            bindings: [{ key: 'voltage', kind: 'state', nodeId: programmed.junction, stateId: programmed.voltage }],
            outputs: [{ key: 'current', stateId: programmed.voltage }]
        };
        const differences = [];
        for (const method of ['euler', 'rungeKutta4', 'tsit5', 'rodas5p']) {
            const configuration = configurationFor(method, { step: 1e-5, stop: 0.02, interval: 0.005, absolute: 1e-16 });
            const result = await samplesOf(programmed.document, configuration);
            const equations = await samplesOf(diodeClamp().document, configuration);
            let largest = 0;
            for (const sample of result.samples) {
                const other = equations.samples.find((entry) => entry.time === sample.time);
                largest = Math.max(largest, Math.abs(valueAt(sample, programmed.voltage) - valueAt(other, programmed.voltage)));
                const residual = diodeResidual(sample.time, valueAt(sample, programmed.voltage), valueAt(sample, programmed.charge));
                assert.ok(Math.abs(residual) <= 1e-9, `${method}, the diode a program: the junction at t = ${sample.time} is ${residual} A off.`);
            }
            assert.ok(largest <= 1e-6, `${method}: the diode as a program gives the junction ${exp(largest)} V from the equation's.`);
            differences.push(`${method} ${exp(largest)}`);
        }
        lines.push(`A version 2 program's output onto the junction is a part of its equation: the diode as a Python program gives the equation's junction (largest difference in V: ${differences.join(', ')}).`);
        // One setting its value is refused, naming the state.
        const setting = structuredClone(programmed.document);
        const settingProgram = setting.nodes.find((node) => node.id === programmed.junction).implementation;
        settingProgram.outputs[0].setsValue = true;
        settingProgram.bindings = [{ key: 'voltage', kind: 'state', nodeId: programmed.capacitor, stateId: programmed.charge }];
        const issues = await issuesOf(setting);
        assert.ok(issues.some((entry) => entry.code === 'algebraicStateSet'), `A program setting the junction is refused: ${JSON.stringify(issues.map((entry) => entry.code))}.`);
    }

    // A program's part ahead of equations' in one residual: the engine evaluates a node's equations first and its programs after, so each
    // part's value is paired with its part by its number (evaluateResidualNode, constraintRowDerivatives in engine/src/instantSystem.cpp).
    {
        // The source's current a program of the junction's own, its first part, before the diode's and the resistor's equations.
        const differences = [];
        for (const method of ['euler', 'rungeKutta4', 'tsit5', 'rodas5p']) {
            const configuration = configurationFor(method, { step: 1e-5, stop: 0.02, interval: 0.005, absolute: 1e-16 });
            const programmed = sourceProgram('python');
            const result = await samplesOf(programmed.document, configuration);
            const equations = await samplesOf(diodeClamp().document, configuration);
            let largest = 0;
            for (const sample of result.samples) {
                const other = equations.samples.find((entry) => entry.time === sample.time);
                largest = Math.max(largest, Math.abs(valueAt(sample, programmed.voltage) - valueAt(other, programmed.voltage)));
                const residual = diodeResidual(sample.time, valueAt(sample, programmed.voltage), valueAt(sample, programmed.charge));
                assert.ok(Math.abs(residual) <= 1e-9, `${method}, the source a program before the equations: the junction at t = ${sample.time} is ${residual} A off.`);
            }
            assert.ok(largest <= 1e-6, `${method}: the source as the junction's first part, a program, gives the equations' junction within 1e-6 (${exp(largest)} V).`);
            differences.push(`${method} ${exp(largest)}`);
        }
        // Two found states in one node solved together: a program's part onto a first (0 = 1 + x - a - b), an equation's onto b after it
        // (0 = a - b - b^3 / 10), x' = -b; equal to the same with the program's part written as an equation.
        const build = (programmed) => {
            const model = createModel(programmed ? 'Program first' : 'Equations');
            const node = model.node('Node', { states: [['x', 'X', 1, ''], ['a', 'A', 0, '', 'algebraic'], ['b', 'B', 0, '', 'algebraic']] });
            model.sourceTerm(node, 'x', negate('b'), { b: state(node, 'b') });
            model.sourceTerm(node, 'a', difference(sum(1, 'x'), sum('a', 'b')), { x: state(node, 'x'), a: state(node, 'a'), b: state(node, 'b') });
            model.sourceTerm(node, 'b', difference('a', sum('b', product(0.1, 'b', 'b', 'b'))), { a: state(node, 'a'), b: state(node, 'b') });
            const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.01, outputInterval: 0.1 } });
            if (programmed) {
                const term = document.nodes[0].sourceTerms[1];
                delete term.expressionModel;
                delete term.expression;
                term.implementation = { kind: 'python', providerApiVersion: 2,
                    source: 'from konjugate.v2 import Input, Output, Relationship\n\n\nclass Part(Relationship):\n    x = Input()\n    a = Input()\n    b = Input()\n    y = Output()\n\n    def evaluate(self, t, v):\n        return 1 + v.x - v.a - v.b\n',
                    bindings: ['x', 'a', 'b'].map((key) => ({ key, kind: 'state', nodeId: node.id, stateId: node.stateIds[key] })), output: { key: 'y', stateId: node.stateIds.a } };
            }
            return { document, ids: node.stateIds };
        };
        const twoStates = [];
        for (const method of ['euler', 'rungeKutta4', 'tsit5', 'rodas5p']) {
            const configuration = configurationFor(method, { step: 0.01, stop: 1, interval: 0.1, absolute: 1e-14 });
            const programmed = build(true);
            const result = await samplesOf(programmed.document, configuration);
            const equations = await samplesOf(build(false).document, configuration);
            let largest = 0;
            for (const sample of result.samples) {
                const other = equations.samples.find((entry) => entry.time === sample.time);
                for (const key of ['x', 'a', 'b']) largest = Math.max(largest, Math.abs(valueAt(sample, programmed.ids[key]) - valueAt(other, programmed.ids[key])));
                const [x, a, b] = ['x', 'a', 'b'].map((key) => valueAt(sample, programmed.ids[key]));
                assert.ok(Math.abs(1 + x - a - b) <= 1e-9 && Math.abs(a - b - 0.1 * b ** 3) <= 1e-9, `${method}, a program's part first: a and b at t = ${sample.time} hold their equations (${a}, ${b}, x = ${x}).`);
            }
            assert.ok(largest <= 1e-8, `${method}: a program's part onto a before an equation's onto b gives the equations' run within 1e-8 (${exp(largest)}).`);
            twoStates.push(`${method} ${exp(largest)}`);
        }
        lines.push(`A program's part ahead of equations' in one residual is paired with its own part: the source as the junction's first part, a Python program, gives the equations' junction (largest difference in V: ${differences.join(', ')}); a program's part onto one found state before an equation's onto another in the same node gives the equations' run (${twoStates.join(', ')}).`);
    }

    // A part with a condition is latched for event location: a diode modelled as a switch (it conducts above 0.6 V) gives the junction a
    // kink, located to the step's tolerance rather than smeared across the step.
    {
        const switched = diodeClamp();
        const junction = switched.document.nodes.find((node) => node.id === switched.junction);
        const own = junction.sourceTerms[0];
        const source = own.expressionModel.mathJson[1];
        // (A sin - V) / R1 - (V > 0.6 ? (V - 0.6) / 10 : 0)
        own.expressionModel.mathJson = ['Add', source, ['Negate', ['Which', ['Greater', 'voltage', 0.6], ['Divide', ['Add', 'voltage', -0.6], 10], 'True', 0]]];
        const configuration = { ...configurationFor('tsit5', { step: 1e-4, stop: 0.03, interval: 0.001, relative: 1e-8, absolute: 1e-14 }) };
        const result = await samplesOf(switched.document, configuration);
        // The run's summary of event location (an object with switchingConditions and events), wherever it is.
        const located = (value) => {
            if (!value || typeof value !== 'object') return null;
            if (Number.isFinite(value.switchingConditions)) return value;
            for (const child of Object.values(value)) {
                const found = located(child);
                if (found) return found;
            }
            return null;
        };
        const summary = located({ ...result, samples: undefined });
        assert.ok(summary?.switchingConditions >= 1 && summary.events >= 2, `The switch of the junction's part is located as an event: ${JSON.stringify(summary && { switchingConditions: summary.switchingConditions, events: summary.events })}.`);
        const fine = await samplesOf(switched.document, { ...configuration, tolerance: { relative: 1e-11, absolute: 1e-16 } });
        const coarse = await samplesOf(switched.document, { ...configuration, tolerance: { relative: 1e-6, absolute: 1e-12 } });
        let largest = 0;
        for (const sample of coarse.samples) {
            const other = fine.samples.find((entry) => entry.time === sample.time);
            largest = Math.max(largest, Math.abs(valueAt(sample, switched.charge) - valueAt(other, switched.charge)));
        }
        assert.ok(largest <= 1e-9, `The switched junction under a loose tolerance stays with the tight one (charge ${exp(largest)} C apart).`);
        lines.push(`A part with a condition is latched and its switch located: the switched diode at relative 1e-6 is ${exp(largest)} C from relative 1e-11.`);
    }

    // Euler, node by node, with the junction's block in one node and four substeps: the junction is found at each substep, so the node's
    // Rate states read it there (a block in one node, docs/proposals/algebraicConstraints.md, Per method).
    {
        const build = (substeps) => {
            const model = createModel('Within one node');
            const node = model.node('Node', { states: [['x', 'X', 1, ''], ['w', 'W', 0, '', 'algebraic']] });
            // x' = -w, 0 = x - w: x' = -x, so x = e^-t.
            model.sourceTerm(node, 'x', negate('w'), { w: state(node, 'w') });
            model.sourceTerm(node, 'w', difference('x', 'w'), { x: state(node, 'x'), w: state(node, 'w') });
            const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
            document.nodes[0].numerics = { substepsPerGlobalStep: substeps };
            return { document, x: node.stateIds.x };
        };
        const four = build(4);
        const result = await samplesOf(four.document, { targetTime: 1, globalTimeStep: 0.1, outputInterval: 0.1 });
        const expected = (1 - 0.1 / 4) ** 40;
        const at = valueAt(result.samples.at(-1), four.x);
        assert.ok(Math.abs(at - expected) <= 1e-12, `Euler with four substeps and the block solved at each: x(1) = ${at}, Euler at h = 0.025 gives ${expected}.`);
        assert.ok(result.constraints?.atSubsteps > 0, `The summary counts the solves at substeps: ${JSON.stringify(result.constraints)}.`);
        for (const execution of [{ backend: 'threadPool', workerThreads: 2 }, { backend: 'partitioned', workerThreads: 2, partitionCount: 2 }]) {
            sameBits(`Within one node, ${JSON.stringify(execution)}`, result, await samplesOf(four.document, { targetTime: 1, globalTimeStep: 0.1, outputInterval: 0.1, execution }));
        }
        lines.push(`Euler, node by node, solves a block within one node at each of its substeps: x(1) = ${at} with four substeps, Euler at h = 0.025 exactly; the same bits on two workers and two partitions.`);
    }
}

// ---- Conditions after jumps, restores and the stiff Jacobian (stage 2 review) ------------------------------------------------------------
{
    // A switch whose two branches' values both lie within the solve's accuracy of it: the switched diode with a reset at 9.47 ms under
    // Rodas4 (constraints.tolerance 1e-10) and under BDF (its own tolerance), where the junction found on the event's branch sits a few
    // 1e-11 V on the other side and the other branch's the same on this one. Kept on the event's branch, as the solve cannot tell them
    // apart, the run goes on and agrees with a tight Tsit5 run; two switches each turning the other are still refused (below).
    {
        const { document } = switchedDiode({ reset: true });
        const base = { targetTime: 0.02, globalTimeStep: 1e-4, outputInterval: 1e-4 };
        const reference = await samplesOf(document, { ...base, method: 'tsit5', tolerance: { relative: 1e-12, absolute: 1e-14 } });
        const gaps = [];
        for (const [method, extra] of [['rodas4', { constraints: { tolerance: 1e-10 } }], ['bdf', {}]]) {
            const result = await samplesOf(document, { ...base, method, tolerance: { relative: 1e-8, absolute: 1e-8 }, ...extra });
            let largest = 0;
            for (const sample of result.samples) {
                const other = reference.samples.find((entry) => entry.time === sample.time);
                for (const entry of sample.states) largest = Math.max(largest, Math.abs(entry.value - valueAt(other, entry.stateId)));
            }
            assert.equal(result.samples.length, reference.samples.length, `${method}: the switched diode with a reset runs to the end.`);
            if (method === 'rodas4') assert.ok(largest <= 1e-9, `Rodas4: the switched diode with a reset within 1e-9 of a tight Tsit5 run (${exp(largest)}).`);
            gaps.push(`${method} ${exp(largest)}`);
        }
        // 0 = (y > 0.5 ? x : 1 - x) - y with x put from 1 to 0.2 at t = 0.1: on its first branch y = 0.2 turns it to the second, where
        // y = 0.8 turns it back. No consistent value, branches 0.6 apart: refused by name under each method.
        const model = createModel('Two branches each turning the other');
        const node = model.node('Node', { states: [['x', 'X', 1, ''], ['y', 'Y', 1, '', 'algebraic']] });
        model.sourceTerm(node, 'x', 0, {});
        model.sourceTerm(node, 'y', difference(['Which', ['Greater', 'y', 0.5], 'x', 'True', difference(1, 'x')], 'y'), { x: state(node, 'x'), y: state(node, 'y') });
        model.reset(node, 'x', ['Greater', 't', 0.1], 0.2, { t: time });
        const turning = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.05, outputInterval: 0.05 } });
        for (const method of ['rungeKutta4', 'tsit5', 'rodas4']) {
            const result = await run(turning, { targetTime: 0.3, globalTimeStep: 0.05, outputInterval: 0.05, method });
            assert.match(result.error ?? '', /did not settle after a jump/, `${method}: two branches each turning the other are refused (${result.error}).`);
        }
        lines.push(`A switch whose branches' values both lie within the solve's accuracy of it is kept on the event's branch: the switched diode with a reset runs under Rodas4 at constraints.tolerance 1e-10 and under BDF (largest difference from a tight Tsit5 run: ${gaps.join(', ')}); two branches 0.6 apart, each turning the other, still refused.`);
    }

    // A part with a condition after a reset: 0 = (x > 0.5 ? 10 : 1) - y, x' = 1, x put back to 0 at 1.1, and z += 1 when y < 5. The reset of
    // x puts y back on its other branch at the instant (not on the branch before the reset), so the next round sees y < 5 and z counts
    // each return: 1 after t = 1.1, 2 after 2.2.
    {
        const model = createModel('Chained resets');
        const node = model.node('Node', { states: [['x', 'X', 0, ''], ['y', 'Y', 0, '', 'algebraic'], ['z', 'Z', 0, '']] });
        model.sourceTerm(node, 'x', 1, {});
        model.sourceTerm(node, 'y', difference(['Which', ['Greater', 'x', 0.5], 10, 'True', 1], 'y'), { x: state(node, 'x'), y: state(node, 'y') });
        model.reset(node, 'x', ['GreaterEqual', 'x', 1.1], 0, { x: state(node, 'x') });
        model.reset(node, 'z', ['Less', 'y', 5], ['Add', 'z', 1], { y: state(node, 'y'), z: state(node, 'z') });
        const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.05, outputInterval: 0.25 } });
        for (const method of ['euler', 'rungeKutta4', 'tsit5', 'rodas5p', 'bdf']) {
            const result = await samplesOf(document, { targetTime: 2.5, globalTimeStep: 0.05, outputInterval: 0.25, ...(method === 'euler' ? {} : { method }) });
            for (const sample of result.samples) {
                const [x, y, z] = ['x', 'y', 'z'].map((symbol) => valueAt(sample, node.stateIds[symbol]));
                assert.equal(y, x > 0.5 ? 10 : 1, `Chained resets under ${method}: y = ${y} at t = ${sample.time} with x = ${x}.`);
                assert.equal(z, sample.time > 2.2 ? 2 : sample.time > 1.1 ? 1 : 0, `Chained resets under ${method}: z = ${z} at t = ${sample.time}.`);
            }
        }
        lines.push('A reset putting an algebraic state back on another branch of its condition re-solves it on that branch at the instant: a second reset reading it fires in the next round (z = 1 after t = 1.1, 2 after 2.2; Euler, Runge–Kutta 4, Tsit5, Rodas5P, BDF).');
    }

    // The same with the condition's threshold a live parameter set during a session: at t = 1 (x = 1 > p = 0.5, y = 10) p is set to 2; y is
    // found again on its other branch before the next step, so the reset z := x when y < 5 fires at t = 1, z = 1.
    {
        const model = createModel('Live threshold');
        const node = model.node('Node', { states: [['x', 'X', 0, ''], ['y', 'Y', 0, '', 'algebraic'], ['z', 'Z', 0, '']] });
        model.sourceTerm(node, 'x', 1, {});
        model.sourceTerm(node, 'y', difference(['Which', ['Greater', 'x', 'p'], 10, 'True', 1], 'y'), { x: state(node, 'x'), y: state(node, 'y'), p: parameter('p', 0.5, '') });
        model.reset(node, 'z', ['Less', 'y', 5], 'x', { y: state(node, 'y'), x: state(node, 'x') });
        const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
        const threshold = document.nodes[0].sourceTerms[1].parameters[0];
        Object.assign(threshold, { mode: 'live', control: { minimum: -10, maximum: 10, step: 0.1 } });
        for (const method of ['rungeKutta4', 'tsit5', 'rodas5p']) {
            const session = await EngineSession.start(JSON.stringify(document), { globalTimeStep: 0.1, outputInterval: 0.1, method }, options);
            try {
                await session.advanceTo(1);
                await session.run([{ type: 'setParameterValue', parameterId: threshold.id, value: 2 }]);
                const after = await session.advanceTo(1.2);
                const [y, z] = [node.stateIds.y, node.stateIds.z].map((id) => session.stateIds.indexOf(id));
                for (const sample of after.samples) {
                    assert.equal(sample.values[y], 1, `With p set to 2 under ${method}, y at t = ${sample.time} is ${sample.values[y]}.`);
                    assert.ok(Math.abs(sample.values[z] - 1) <= 1e-12, `With p set to 2 under ${method}, the reset fired at t = 1: z = ${sample.values[z]} at t = ${sample.time}.`);
                }
            } finally {
                await session.close();
            }
        }
        lines.push('A live parameter moving a condition\'s threshold re-solves the algebraic state on its new branch before the next step, and a reset reading it fires at that instant (Runge–Kutta 4, Tsit5, Rodas5P).');
    }

    // Sessions: 0 = y^2 - x, x' = 1e-4, y = sqrt(x). A restore that replaces an algebraic state is refused before anything changes: the next
    // advance is the one it would have been. A state given back on the other root (y = -sqrt(x), consistent) stays on it, to the bit.
    {
        const model = createModel('Two roots');
        const node = model.node('Node', { states: [['x', 'X', 1, ''], ['y', 'Y', 1, '', 'algebraic']] });
        model.sourceTerm(node, 'x', 0.0001, {});
        model.sourceTerm(node, 'y', difference(['Power', 'y', 2], 'x'), { x: state(node, 'x'), y: state(node, 'y') });
        const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
        const session = await EngineSession.start(JSON.stringify(document), { globalTimeStep: 0.1, outputInterval: 0.1, checkpointInterval: 0.1, method: 'rungeKutta4' }, options);
        try {
            await session.advanceTo(0.4, { takeCheckpoints: true });
            await session.restoreCheckpoint(0.3, []);
            const expected = await session.advanceTo(0.4);
            await session.restoreCheckpoint(0.3, []);
            await assert.rejects(session.restoreCheckpoint(0.1, [{ stateId: node.stateIds.x, value: 4 }, { stateId: node.stateIds.y, value: 9 }]), /found at every instant/, 'Replacing an algebraic state is refused.');
            const advanced = await session.advanceTo(0.4);
            assert.deepEqual(advanced.samples, expected.samples, 'A refused restore changes nothing: the next advance is the one before it.');
            const at = await session.restoreCheckpoint(0.2, []);
            const y = session.stateIds.indexOf(node.stateIds.y);
            const other = [...at.values];
            other[y] = -other[y];
            const back = await session.restoreState(at.time, other, at.providerStates);
            assert.ok(Object.is(back.values[y], other[y]), `A consistent state on the other root stays on it: given ${other[y]}, got ${back.values[y]}.`);
        } finally {
            await session.close();
        }
        lines.push('A restore replacing an algebraic state is refused before anything changes (the next advance is the one it would have been); a consistent state given back on the other root of y^2 = x stays on it to the bit.');
    }

    // The stiff methods' Jacobian of a part with a condition reads its latches, as the stages do: the switched diode under jacobian "check",
    // exact and differenced columns agree just after each switch too (the plain condition's slope there is the other branch's, 1/10 off).
    {
        const switched = diodeClamp();
        const junction = switched.document.nodes.find((node) => node.id === switched.junction);
        const own = junction.sourceTerms[0];
        own.expressionModel.mathJson = ['Add', own.expressionModel.mathJson[1], ['Negate', ['Which', ['Greater', 'voltage', 0.6], ['Divide', ['Add', 'voltage', -0.6], 10], 'True', 0]]];
        const found = [];
        for (const method of ['rodas4', 'rodas5p', 'bdf']) {
            const result = await samplesOf(switched.document, { targetTime: 0.03, globalTimeStep: 0.001, outputInterval: 0.001, method, jacobian: 'check', tolerance: { relative: 1e-8, absolute: 1e-14 } });
            const check = result.integration.jacobianCheck;
            assert.ok(result.integration.events >= 2 && check.checks > 0, `${method}: the switch is located and the Jacobian checked (${JSON.stringify(check)}).`);
            assert.ok(check.largestDifference <= 1e-5, `${method}: the exact Jacobian of the switched junction agrees with differences (largest difference ${check.largestDifference} at t = ${check.time}).`);
            found.push(`${method} ${exp(check.largestDifference)}`);
        }
        lines.push(`The stiff Jacobian of a part with a condition reads its latches: the switched diode's exact and differenced Jacobians agree, switches included (largest relative difference: ${found.join(', ')}).`);
    }

    // A sliding switch (0 = (x > 0 ? -1 - 5x : 1 - x) - y, x' = y): its condition chatters about x = 0, read at each step's start, so at a
    // global step's end its latch may disagree with the condition as it stands. A run continued from each checkpoint, and a session back at
    // each, carries on to the bit: the kept point is kept with the checkpoint's latches.
    {
        const model = createModel('Sliding switch');
        const node = model.node('Node', { states: [['x', 'X', 1, ''], ['y', 'Y', 0, '', 'algebraic']] });
        model.sourceTerm(node, 'x', 'y', { y: state(node, 'y') });
        model.sourceTerm(node, 'y', difference(['Which', ['Greater', 'x', 0], ['Add', -1, ['Multiply', -5, 'x']], 'True', ['Add', 1, ['Negate', 'x']]], 'y'), { x: state(node, 'x'), y: state(node, 'y') });
        const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.05, outputInterval: 0.05 } });
        const compared = [];
        for (const method of ['rungeKutta4', 'tsit5', 'rodas5p']) {
            const configuration = method === 'rungeKutta4' ? { targetTime: 1, globalTimeStep: 1e-3, outputInterval: 0.05, method, checkpointInterval: 0.05 }
                : { targetTime: 1, globalTimeStep: 0.05, outputInterval: 0.05, method, tolerance: { relative: 1e-6, absolute: 1e-9 }, checkpointInterval: 0.05 };
            const execution = await startEngineRun(JSON.stringify(document), { pacing: { mode: 'fastest' }, ...configuration }, options, { checkpoints: 'all' });
            const whole = await execution.completion;
            assert.ok(whole.checkpoints.length > 15, `${method}: a checkpoint every 0.05 s (${whole.checkpoints.length}).`);
            let values = 0;
            for (const checkpoint of whole.checkpoints.slice(1, -1)) {
                const continued = await samplesOf(document, { ...configuration, startCheckpoint: checkpoint });
                values += sameBits(`The sliding switch under ${method}, continued from t = ${checkpoint.time}`, whole, continued);
            }
            const session = await EngineSession.start(JSON.stringify(document), { ...configuration, targetTime: undefined }, options);
            try {
                const reference = await session.advanceTo(1, { takeCheckpoints: true });
                for (let step = 1; step < 19; step += 1) {
                    await session.restoreCheckpoint(step * 0.05, []);
                    const again = await session.advanceTo(1);
                    for (const sample of again.samples) {
                        const match = reference.samples.find((entry) => Math.abs(entry.time - sample.time) < 1e-12);
                        assert.deepEqual(sample.values, match.values, `The sliding switch under ${method}, a session back at t = ${step * 0.05}: t = ${sample.time}.`);
                    }
                }
            } finally {
                await session.close();
            }
            compared.push(`${method} ${values}`);
        }
        lines.push(`A sliding switch, its latch disagreeing with its condition at global steps' ends: runs continued from each checkpoint and a session back at each carry on to the bit (values compared: ${compared.join(', ')}).`);
    }
}

// ---- Second review (2026-12-30) -------------------------------------------------------------------------------------------------------
{
    // 0 = ln y - x, x' = -1 (y = e^-t): a full Newton correction from the last accepted y after a step h > 1 is y (1 - h) < 0, where ln y
    // gives no number. During a stage's solve that rejects the step, so an adaptive method shortens it and runs on, as the plain ODE would.
    const model = createModel('Logarithm');
    const node = model.node('Node', { states: [['x', 'X', 0, ''], ['y', 'Y', 1, '', 'algebraic']] });
    model.sourceTerm(node, 'x', -1, {});
    model.sourceTerm(node, 'y', difference(['Ln', 'y'], 'x'), { x: state(node, 'x'), y: state(node, 'y') });
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 2, outputInterval: 2 } });
    for (const method of ['tsit5', 'dormandPrince54', 'rodas5p', 'bdf']) {
        const result = await run(document, { targetTime: 10, globalTimeStep: 2, outputInterval: 2, method, tolerance: { relative: 1e-4, absolute: 1e-8 } });
        assert.ok(!result.error, `${method}: an iterate outside ln's domain rejects the step instead of stopping the run (${result.error}).`);
        for (const sample of result.samples) {
            const error = Math.abs(valueAt(sample, node.stateIds.y) / Math.exp(-sample.time) - 1);
            assert.ok(error <= 1e-5, `${method}: y = e^-t at t = ${sample.time} within 1e-5 relative (${error}).`);
        }
    }
    lines.push('An iterate of a stage\'s search outside a part\'s domain (0 = ln y - x, y = e^-t, steps of 2 s asked) rejects the step: Tsit5, Dormand–Prince, Rodas5P and BDF shorten it and run on to e^-t.');
}

{
    // A program's fitted version onto an algebraic state, in use: its output is a part of the residual, given in its parts' unit as a live
    // program's residual output is, not converted into the state's unit per second (V into V/s would be refused). 0 = 2x - y, x' = -x.
    const model = createModel('Fitted residual');
    const node = model.node('Node', { states: [['x', 'X', 1, 'V'], ['y', 'Y', 0, 'V', 'algebraic']] });
    model.sourceTerm(node, 'x', negate('x'), { x: state(node, 'x') });
    model.sourceTerm(node, 'y', negate('y'), { y: state(node, 'y') });
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
    const implementation = {
        kind: 'python', providerApiVersion: 2, source: 'from konjugate.v2 import Node\nclass Fitted(Node):\n    pass\n',
        bindings: [{ key: 'v', kind: 'state', nodeId: node.id, stateId: node.stateIds.x }], outputs: [{ key: 'r', stateId: node.stateIds.y }],
        fitted: { use: 'fitted', outsideRange: 'warn', inputs: [{ key: 'v', unit: 'V' }], outputs: [{ key: 'r', unit: 'V', equation: { latex: '2v', mathJson: ['Multiply', 2, 'v'] } }] }
    };
    document.nodes[0].implementation = implementation;
    document.requires = requiresWithFittedParts(document.requires ?? [], [{ implementation }]);
    const configuration = { targetTime: 1, globalTimeStep: 0.1, outputInterval: 0.5, method: 'rungeKutta4' };
    const engine = await samplesOf(document, configuration);
    const page = await samplesOf(lowerFittedParts(document).document, configuration);
    for (const sample of engine.samples) {
        assert.ok(Math.abs(valueAt(sample, node.stateIds.y) - 2 * valueAt(sample, node.stateIds.x)) <= 1e-12, `The fitted residual part: y = 2x at t = ${sample.time}.`);
    }
    sameBits('The fitted residual part lowered by the page', engine, page);
    lines.push('A program\'s fitted version onto an algebraic state is a part of its residual, in its parts\' unit: the engine and the page lower it alike (0 = 2x - y), not converted as a rate.');
}

{
    // A hysteresis, 0 = (z + x > 0 ? 1 : -1) - z, x' = 1 from x = -2: z = -1 until x reaches 1, then z = 1. Back at t = 2 with x set to 0.5,
    // both branches hold (z = -1: -0.5 < 0; z = 1: 1.5 > 0), and the one the checkpoint at t = 2 was on is kept, whether the session had
    // gone on to t = 4 (where its latches said z = 1) or not: the latches are those of the point restored, not the session's last.
    const model = createModel('Hysteresis');
    const node = model.node('Node', { states: [['x', 'X', -2, ''], ['z', 'Z', -1, '', 'algebraic']] });
    model.sourceTerm(node, 'x', 1, {});
    model.sourceTerm(node, 'z', difference(['Which', ['Greater', ['Add', 'z', 'x'], 0], 1, 'True', -1], 'z'), { x: state(node, 'x'), z: state(node, 'z') });
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
    for (const method of ['rungeKutta4', 'tsit5', 'rodas5p']) {
        const configuration = { globalTimeStep: 0.1, outputInterval: 0.1, checkpointInterval: 0.1, method, tolerance: { relative: 1e-8, absolute: 1e-10 } };
        const backAtTwo = async (until) => {
            const session = await EngineSession.start(JSON.stringify(document), configuration, options);
            try {
                await session.advanceTo(until, { takeCheckpoints: true });
                await session.restoreCheckpoint(2, [{ stateId: node.stateIds.x, value: 0.5 }]);
                const z = session.stateIds.indexOf(node.stateIds.z);
                return (await session.advanceTo(2.4)).samples.map((sample) => sample.values[z]);
            } finally {
                await session.close();
            }
        };
        const early = await backAtTwo(2);
        const late = await backAtTwo(4);
        assert.ok(early.length > 0 && early.every((z) => z === -1), `${method}: back at t = 2 with x = 0.5, z stays on the checkpoint's branch, -1 (${early}).`);
        assert.deepEqual(late, early, `${method}: back at t = 2 after going on to t = 4, z is what it is back at t = 2 straight away.`);
    }
    lines.push('A session back at a checkpoint with a state changed relatches from the point restored: a hysteresis keeps the branch it held there, whether the session had gone past its switch or not (Runge–Kutta 4, Tsit5, Rodas5P).');
}

{
    // A flip-flop, 0 = (z > x ? -1 : 1) - z: once a reset puts x at 0 (t > 0.5), neither branch holds (z = 1 > 0 asks for -1; z = -1 < 0
    // asks for 1). The run stops saying so, by the state's name, not as a reset firing too often nor silently on the eighth try's branch.
    const model = createModel('Flip-flop');
    const node = model.node('Node', { states: [['x', 'X', 10, ''], ['z', 'Z', 1, '', 'algebraic']] });
    model.sourceTerm(node, 'x', 0, {});
    model.sourceTerm(node, 'z', difference(['Which', ['Greater', 'z', 'x'], -1, 'True', 1], 'z'), { x: state(node, 'x'), z: state(node, 'z') });
    model.reset(node, 'x', ['And', ['Greater', 't', 0.5], ['Greater', 'x', 5]], 0, { t: time, x: state(node, 'x') });
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
    for (const method of ['rungeKutta4', 'tsit5', 'rodas5p']) {
        const result = await run(document, { targetTime: 1, globalTimeStep: 0.1, outputInterval: 0.2, method, tolerance: { relative: 1e-8, absolute: 1e-10 } });
        assert.match(result.error ?? '', /t = 0\.5 s[^]*Node's z[^]*did not settle/, `${method}: conditions that never settle after a jump stop the run by name (${result.error}).`);
    }
    lines.push('Conditions that never settle after a jump (a flip-flop with neither branch holding) stop the run saying so, by the state\'s name, under Runge–Kutta 4, Tsit5 and Rodas5P.');
}

// ---- Third review (2026-12-30): the cases in fixtures/constraintReviewCases.mjs -----------------------------------------------------
for (const [, check] of constraintReviewCases) lines.push(await check());

// ---- The mass-matrix form under Stiff (stage 8) ---------------------------------------------------------------------------------------
{
    const { buildLadder } = await import('../../benchmarks/electrical/algebraicCircuits/ladder.mjs');
    const { comparisonProblems } = await import('../../benchmarks/comparisons/problems.mjs');
    const { errorMetrics } = await import('../../benchmarks/lib/metrics.mjs');
    const STIFF = ['rodas4', 'rodas5p', 'bdf'];
    // Each state's absolute tolerance at the tolerance times its scale, as the comparisons give every tool (charges ~1e-6 C, junctions ~1 V).
    const scaled = (document, stateIds, scales, tolerance) => {
        const copy = structuredClone(document);
        const scaleOf = new Map(stateIds.map((id, index) => [id, scales[index]]));
        for (const node of copy.nodes) for (const item of node.states) if (scaleOf.has(item.id)) item.numerics = { absoluteTolerance: tolerance * scaleOf.get(item.id) };
        return copy;
    };
    const ladderOf = (size) => {
        const { document, charges, voltages } = buildLadder(size);
        const stateIds = [...charges, ...voltages];
        return { stateIds, document: (tolerance) => scaled(document, stateIds, [...charges.map(() => 1e-6), ...voltages.map(() => 1)], tolerance) };
    };
    const ladderRun = (method, tolerance, extra = {}) => ({ targetTime: 0.04, globalTimeStep: 0.001, outputInterval: 0.001, method, tolerance: { relative: tolerance, absolute: tolerance }, ...extra });

    // The 500-junction ladder: Rodas4, Rodas5P and BDF take it as M y' = F(y, t), M zero on the junctions' rows, so the stage matrix holds the
    // charges and the junctions together, 1,000 unknowns as sparse as the circuit (no dense fallback), and the junctions are solved only
    // where the run reads them (accepted points, global steps' ends), not at every evaluation; each method within its bound of Julia's
    // Radau IIA reference at relative tolerance 1e-6.
    const problem = comparisonProblems().find(({ id }) => id === 'diodeLadder500');
    const bounds = { rodas4: 1e-4, rodas5p: 1e-4, bdf: 1e-3 };
    const found = [];
    for (const method of STIFF) {
        const document = scaled(problem.document, problem.stateIds, problem.absoluteScale, 1e-6);
        const result = await samplesOf(document, ladderRun(method, 1e-6));
        assert.equal(result.constraints.form, 'massMatrix', `The ladder under ${method} is taken in the mass-matrix form: ${JSON.stringify(result.constraints.form)}.`);
        assert.equal(result.integration.linearSystemSize, 1000, `The ladder under ${method}: the stage matrix holds charges and junctions (${result.integration.linearSystemSize}).`);
        assert.equal(result.integration.sparse, true);
        assert.equal(result.integration.denseFallbacks ?? 0, 0, `The ladder under ${method}: no dense fallback (${result.integration.denseFallbacks}).`);
        // One solve at the start, one at each accepted step, two at each of the 40 global steps' ends (before and after the Updates): none at
        // the evaluations, which give the residuals.
        assert.ok(result.constraints.solves <= 1 + result.integration.steps + 2 * 40,
            `The ladder under ${method}: ${result.constraints.solves} solves of the junctions for ${result.integration.steps} steps and ${result.integration.evaluations} evaluations.`);
        const error = errorMetrics(result.samples.map((sample) => problem.stateIds.map((id) => valueAt(sample, id))), problem.reference.samples).relativeError;
        assert.ok(error <= bounds[method], `The ladder under ${method} at 1e-6: ${error} from the reference.`);
        found.push(`${method} ${exp(error)}`);
    }
    lines.push(`The 500-junction diode ladder under Rodas4, Rodas5P and BDF in the mass-matrix form: one sparse stage matrix of 1,000 unknowns, no dense fallback, the junctions solved only where the run reads them; against Julia's Radau IIA reference at 1e-6: ${found.join(', ')}.`);

    // The form asked for: constraints.form "stateSpace" keeps the reduced Jacobian (the matrix the charges alone), "massMatrix" asks for the
    // mass-matrix form, anything else is refused; both forms agree on a small ladder within the tolerance.
    {
        const small = ladderOf(30);
        const document = small.document(1e-9);
        const forms = {};
        for (const form of ['stateSpace', 'massMatrix']) {
            const result = await samplesOf(document, ladderRun('rodas5p', 1e-9, { constraints: { form } }));
            assert.equal(result.constraints.form, form, `constraints.form ${form}: ${result.constraints.form}.`);
            assert.equal(result.integration.linearSystemSize, form === 'massMatrix' ? 60 : 30, `${form}: the stage matrix of ${result.integration.linearSystemSize}.`);
            forms[form] = result.samples.map((sample) => small.stateIds.map((id) => valueAt(sample, id)));
        }
        const apart = errorMetrics(forms.massMatrix, forms.stateSpace).relativeError;
        assert.ok(apart <= 1e-6, `A 30-junction ladder in either form: ${apart} apart at 1e-9.`);
        const refused = await run(document, ladderRun('rodas5p', 1e-6, { constraints: { form: 'sideways' } }));
        assert.match(refused.error ?? '', /constraints\.form must be/, `An unknown form is refused: ${refused.error}.`);
        const explicit = await samplesOf(document, ladderRun('tsit5', 1e-6, { targetTime: 0.002 }));
        assert.equal(explicit.constraints.form, 'stateSpace', 'An explicit method keeps the state-space form.');
        lines.push(`constraints.form chooses the form (stateSpace: the charges alone, massMatrix: charges and junctions) and refuses another; both agree on a 30-junction ladder within ${exp(apart)} at 1e-9; explicit methods keep the state-space form.`);
    }

    // The diode clamp in the mass-matrix form, asked for, under every stiff method: against the independent reference, its junction's
    // equation holding at every sample, as in the state-space form. The junction's error is measured too in this form (as Rodas and DASSL
    // measure every component), so its absolute tolerance is its own, 1e-10 V, beside the charge's 1e-16 C.
    {
        const clamp = diodeClamp();
        const document = structuredClone(clamp.document);
        for (const node of document.nodes) for (const item of node.states) if (item.id === clamp.voltage) item.numerics = { absoluteTolerance: 1e-10 };
        const times = [0.01, 0.02, 0.03, 0.04, 0.05, 0.06, 0.07, 0.08, 0.09, 0.1];
        const reference = diodeReference(times);
        for (const method of STIFF) {
            const result = await samplesOf(document, { ...configurationFor(method, { step: 1e-5, stop: 0.1, interval: 0.01, absolute: 1e-16 }), constraints: { form: 'massMatrix' } });
            assert.equal(result.constraints.form, 'massMatrix');
            let worst = 0;
            let residual = 0;
            for (const sample of result.samples) {
                const voltage = valueAt(sample, clamp.voltage);
                const charge = valueAt(sample, clamp.charge);
                residual = Math.max(residual, Math.abs(diodeResidual(sample.time, voltage, charge)));
                const expected = reference.find((entry) => Math.abs(entry.time - sample.time) < 1e-12);
                if (expected) worst = Math.max(worst, Math.abs(charge - expected.charge) / 1e-5);
            }
            assert.ok(worst <= 1e-8, `The diode clamp in the mass-matrix form under ${method}: ${worst} off the reference.`);
            assert.ok(residual <= 1e-9, `The diode clamp in the mass-matrix form under ${method}: the junction's equation ${residual} A off at a sample.`);
        }
        lines.push('The diode clamp in the mass-matrix form under Rodas4, Rodas5P and BDF: within 1e-8 of the independent reference, the junction\'s equation holding at every sample.');
    }

    // Determinism in the mass-matrix form, on a ladder large enough for the sparse LU (210 junctions, 420 unknowns): the same run twice, a
    // run continued from its checkpoint, the serial, thread-pool and partitioned backends, all to the bit.
    {
        const medium = ladderOf(210);
        const document = medium.document(1e-6);
        const compared = [];
        for (const method of STIFF) {
            const configuration = { ...ladderRun(method, 1e-6, { targetTime: 0.01 }), checkpointInterval: 0.002 };
            const whole = await samplesOf(document, configuration);
            assert.equal(whole.constraints.form, 'massMatrix');
            assert.equal(whole.integration.sparse, true);
            const again = await samplesOf(document, configuration);
            let values = sameBits(`The 210-junction ladder under ${method}, run again`, whole, again);
            const first = await samplesOf(document, { ...configuration, targetTime: 0.006 });
            const continued = await samplesOf(document, { ...configuration, startCheckpoint: first.checkpoints.at(-1) });
            values += sameBits(`The 210-junction ladder under ${method}, continued from t = ${first.checkpoints.at(-1).time}`, whole, continued);
            for (const execution of [{ backend: 'threadPool', workerThreads: 2 }, { backend: 'partitioned', workerThreads: 2, partitionCount: 2 }]) {
                const other = await samplesOf(document, { ...configuration, execution });
                values += sameBits(`The 210-junction ladder under ${method}, ${JSON.stringify(execution)}`, whole, other);
            }
            compared.push(`${method} ${values}`);
        }
        lines.push(`The mass-matrix form to the bit: a 210-junction ladder run again, continued from a checkpoint, and on the thread-pool and partitioned backends (values compared: ${compared.join(', ')}).`);
    }

    // A session in the mass-matrix form: back at a checkpoint with a charge replaced, the junction found again there; the state read and
    // given back runs on to the bit.
    {
        const clamp = diodeClamp();
        const document = structuredClone(clamp.document);
        for (const node of document.nodes) for (const item of node.states) if (item.id === clamp.voltage) item.numerics = { absoluteTolerance: 1e-10 };
        for (const method of STIFF) {
            const configuration = { globalTimeStep: 1e-4, outputInterval: 0.005, checkpointInterval: 0.01, method, tolerance: { relative: 1e-10, absolute: 1e-16 }, constraints: { form: 'massMatrix' } };
            const session = await EngineSession.start(JSON.stringify(document), configuration, options);
            try {
                await session.advanceTo(0.03, { takeCheckpoints: true });
                const order = session.stateIds;
                const restored = await session.restoreCheckpoint(0.01, [{ stateId: clamp.charge, value: 2e-5 }]);
                assert.ok(Math.abs(diodeResidual(0.01, restored.values[order.indexOf(clamp.voltage)], 2e-5)) <= 1e-12, `${method}: back at t = 0.01 with the charge replaced, the junction is found again.`);
                const after = await session.advanceTo(0.02);
                for (const sample of after.samples) {
                    const residual = diodeResidual(sample.time, sample.values[order.indexOf(clamp.voltage)], sample.values[order.indexOf(clamp.charge)]);
                    assert.ok(Math.abs(residual) <= 1e-9, `${method}: after the replaced charge, the junction at t = ${sample.time} is ${residual} A off.`);
                }
                // Back at the same checkpoint twice, the same run to the bit; the state read and given back (restoreState), the same run to
                // the bit under Rodas5P. (restoreState gives back no method's memory, Rodas4's controller or BDF's table, so under those two
                // it starts them afresh, in either form, as it did before this form existed.)
                const at = await session.restoreCheckpoint(0.02, []);
                const onward = await session.advanceTo(0.03);
                await session.restoreCheckpoint(0.02, []);
                const twice = await session.advanceTo(0.03);
                twice.samples.forEach((sample, index) => assert.deepEqual(sample.values, onward.samples[index].values, `${method}: back at the checkpoint again, the run at t = ${sample.time} is the same to the bit.`));
                if (method === 'rodas5p') {
                    await session.restoreState(at.time, at.values, at.providerStates);
                    const again = await session.advanceTo(0.03);
                    again.samples.forEach((sample, index) => assert.deepEqual(sample.values, onward.samples[index].values, `${method}: restored, the run at t = ${sample.time} is the same to the bit.`));
                }
            } finally {
                await session.close();
            }
        }
        lines.push('A session in the mass-matrix form (Rodas4, Rodas5P, BDF): back at a checkpoint with the charge replaced, the junction is found again and holds at every sample after; back at a checkpoint twice, the same bits; the state given back runs on to the bit (Rodas5P).');
    }

    // The diode clamp forced into the mass-matrix form under BDF, the run's absolute tolerance the charges' (stage 4 review): the junction's
    // voltage is measured to the relative tolerance times its size or 1 at least, as the state-space form's solve measures it -- the run's
    // absolute tolerance, near 1e-16, asked it for less than its residual's rounding near the zero crossings (0.0103, 0.0206, 0.0300 s),
    // and the step became too small there. Every tolerance from 1e-6 to 1e-10, R2 = 1000 Ω and 1600 Ω, each within its tolerance's bound of
    // the state-space form; then a fit from 1600 Ω in this form.
    {
        const resistanceOf = (document) => document.edges.flatMap((edge) => edge.parameters ?? []).find((entry) => entry.name === 'Resistance');
        const withResistance = (resistance) => {
            const clamp = diodeClamp();
            resistanceOf(clamp.document).value = resistance;
            return clamp;
        };
        let worst = 0;
        for (const resistance of [1000, 1600]) {
            const clamp = withResistance(resistance);
            for (const relative of [1e-6, 1e-7, 1e-8, 1e-9, 1e-10]) {
                for (const ratio of [1e-5, 1e-6, 1e-7]) {
                    const configuration = { targetTime: 0.03, globalTimeStep: 0.001, outputInterval: 0.001, method: 'bdf', tolerance: { relative, absolute: relative * ratio } };
                    const label = `R2 = ${resistance} Ω, ${relative} and ${relative * ratio}`;
                    const mass = await samplesOf(clamp.document, { ...configuration, constraints: { form: 'massMatrix' } });
                    assert.equal(mass.constraints.form, 'massMatrix', `${label}: the mass-matrix form.`);
                    const space = await samplesOf(clamp.document, { ...configuration, constraints: { form: 'stateSpace' } });
                    const difference = Math.max(...mass.samples.map((sample, index) => Math.abs(valueAt(sample, clamp.voltage) - valueAt(space.samples[index], clamp.voltage))));
                    assert.ok(difference < 10 * relative, `${label}: the junction's voltage ${difference} V from the state-space form's.`);
                    worst = Math.max(worst, difference / relative);
                }
            }
        }
        const configuration = { targetTime: 0.03, globalTimeStep: 0.0005, outputInterval: 0.0005, method: 'bdf', tolerance: { relative: 1e-9, absolute: 1e-15 }, constraints: { form: 'massMatrix' } };
        const truth = diodeClamp();
        const measured = await samplesOf(truth.document, configuration);
        const csv = ['time,voltage', ...measured.samples.map((sample) => `${sample.time},${valueAt(sample, truth.voltage)}`)].join('\n');
        const start = withResistance(1600);
        resistanceOf(start.document).tuning = { minimum: 500, maximum: 3000 };
        const project = { ...start.document, runConfigurations: [{ id: 900, name: 'Fit', ...configuration }], activeRunConfigurationId: 900 };
        const fitted = await fitWithEngine(JSON.stringify(project), csv, { backend: 'automatic', maxIterations: 100 }, options);
        assert.equal(fitted.available, true, `The mass-matrix fit did not run: ${JSON.stringify(fitted.error ?? fitted.diagnostics ?? '')}`);
        assert.equal(fitted.report.gradient, 'exact', `The mass-matrix fit's gradient is ${fitted.report.gradient} (${fitted.report.gradientReason ?? ''}).`);
        const value = fitted.report.finalParameters[0].value;
        assert.ok(Math.abs(value / 1000 - 1) < 1e-6, `The mass-matrix fit should recover R2 = 1000 Ω, got ${value}.`);
        lines.push(`The diode clamp forced into the mass-matrix form under BDF at every tolerance from 1e-6 to 1e-10 (absolute 1e-5 to 1e-7 of it), R2 = 1000 Ω and 1600 Ω: the junction within ${worst.toPrecision(2)} times the tolerance of the state-space form's; fitted from 1600 Ω in this form, R2 = ${value.toPrecision(10)} Ω in ${fitted.report.evaluations} simulations.`);
    }
}

// ---- The mass-matrix form at a schedule's corner (stage 8 review) ------------------------------------------------------------------------
{
    // Ten Rate states x_i' = z - x_i, each on a two-way relationship to one algebraic z, whose own part is z - p or z + 0.1 z^3 - p: a
    // block of one algebraic state reaching ten Rate states, which the automatic rule takes in the mass-matrix form. p is a stored schedule
    // holding 1, then 5 from its corner on: at 0.73, inside a global step, or at 0.7, on one's boundary. At the corner z jumps with p, so the
    // method's own z is stale there: it is found again at the corner and the method restarts from it, as it does at an event; every method
    // then runs to the end (in a minute at most) and agrees with the state-space form, which solves z at every evaluation.
    const cornerModel = (cubic, corner) => {
        const model = createModel('corner');
        const hub = model.node('A', { type: 'A', states: [['z', 'Z', 0, '', 'algebraic']] });
        const xs = [];
        for (let index = 0; index < 10; index += 1) {
            const node = model.node(`B${index}`, { type: 'B', position: [3, index, 0], states: [['x', 'X', 0, '']] });
            xs.push(node.stateIds.x);
            model.edge(`L${index}`, hub, node, 'x', difference('sz', 'tx'), { sz: state(hub, 'z'), tx: state(node, 'x') }, { twoWay: true });
        }
        const own = cubic ? sum('z', product(0.1, 'z', 'z', 'z')) : 'z';
        model.sourceTerm(hub, 'z', difference(own, 'p'), { z: state(hub, 'z'), p: parameter('P', 1, '') });
        const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
        document.sharedParameters = [{ id: 900, name: 'P', symbol: 'p', value: 1, unit: '', mode: 'constant', schedule: { interpolation: 'hold', samples: [[0, 1], [corner, 5], [1.93, 5]] } }];
        document.nodes[0].sourceTerms[0].parameters.find((item) => item.symbol === 'p').sharedParameterId = 900;
        return { document, z: hub.stateIds.z, xs };
    };
    // A run stopped after `limit` milliseconds, as an error: a run alternating accepted and refused steps without end would hold the suite.
    const runLimited = async (document, configuration, limit = 60000) => {
        const execution = await startEngineRun(JSON.stringify(document), { pacing: { mode: 'fastest' }, ...configuration }, options);
        let stopped = false;
        const timer = setTimeout(() => { stopped = true; try { process.kill(execution.pid, 'SIGKILL'); } catch { /* gone */ } }, limit);
        try {
            const result = await execution.completion;
            return stopped ? { error: `still running after ${limit / 1000} s` } : result;
        } catch (error) {
            return { error: stopped ? `still running after ${limit / 1000} s` : error.message };
        } finally {
            clearTimeout(timer);
        }
    };
    const value = (sample, id) => sample.states.find((entry) => entry.stateId === id).value;
    const found = [];
    for (const cubic of [false, true]) {
        for (const corner of [0.73, 0.7]) {
            const { document, z, xs } = cornerModel(cubic, corner);
            for (const method of ['rodas4', 'rodas5p', 'bdf']) {
                const configuration = (form) => ({ targetTime: 1.2, globalTimeStep: 0.1, outputInterval: 0.1, method, tolerance: { relative: 1e-6, absolute: 1e-8 }, constraints: { form } });
                const label = `${cubic ? 'cubic' : 'linear'} z, p's corner at ${corner}, ${method}`;
                const space = await runLimited(document, configuration('stateSpace'));
                assert.ok(!space.error, `${label}, state-space form: ${space.error}`);
                const mass = await runLimited(document, configuration('automatic'));
                assert.ok(!mass.error, `${label}, mass-matrix form: ${mass.error}`);
                assert.equal(mass.constraints.form, 'massMatrix', `${label}: the automatic rule takes the mass-matrix form.`);
                assert.equal(mass.samples.length, space.samples.length, `${label}: the same samples in both forms.`);
                let worst = 0;
                mass.samples.forEach((sample, index) => {
                    for (const id of [z, ...xs]) worst = Math.max(worst, Math.abs(value(sample, id) - value(space.samples[index], id)) / 5);
                });
                assert.ok(worst <= 1e-5, `${label}: the mass-matrix form is ${worst} (relative to p's 5) from the state-space form's.`);
                found.push(worst);
            }
        }
    }
    lines.push(`A step of a schedule under the mass-matrix form (linear and cubic z, the corner inside a global step and on its boundary, Rodas4, Rodas5P, BDF): z found again at the corner, every run to the end, within ${Math.max(...found).toExponential(1)} of the state-space form.`);
}

// ---- Against OpenModelica and Julia (env-gated) ----------------------------------------------------------------------------------------
{
    // The diode clamp against OpenModelica 1.28 (the constraint torn and solved inside each evaluation, IDA and DASSL at 1e-10) and Julia
    // (Rodas5P and FBDF given the singular mass matrix, at 1e-10), each against the same independent reference as Konjugate's own run
    // (benchmarks/comparisons/problems.mjs, diodeClamp: Runge–Kutta 4 at h = 1e-6, the junction by Newton at every stage), so the three
    // tools agree with one another within their errors: the state-space form and the mass-matrix form give the same numbers. Each runs when
    // its tool is installed where npm run benchmark:setup puts it (KONJUGATE_BENCHMARK_TOOLS), or OpenModelica where
    // KONJUGATE_OPENMODELICA_HOME says; skipped, and said, otherwise.
    const { existsSync } = await import('node:fs');
    const { mkdtemp, rm, writeFile } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { comparisonProblems, toolSpecification } = await import('../../benchmarks/comparisons/problems.mjs');
    const tools = await import('../../benchmarks/comparisons/tools.mjs');
    const { errorMetrics } = await import('../../benchmarks/lib/metrics.mjs');
    const problem = comparisonProblems().find(({ id }) => id === 'diodeClamp');
    const reference = problem.reference.samples;
    const tolerance = 1e-10;
    const bound = 1e-8;
    const document = structuredClone(problem.document);
    const scales = new Map(problem.stateIds.map((id, index) => [id, problem.absoluteScale[index]]));
    for (const node of document.nodes) for (const item of node.states) if (scales.has(item.id)) item.numerics = { absoluteTolerance: tolerance * scales.get(item.id) };
    const found = [];
    for (const method of ['rodas5p', 'bdf']) {
        const result = await samplesOf(document, { targetTime: problem.run.targetTime, globalTimeStep: problem.run.outputInterval, outputInterval: problem.run.outputInterval, method, tolerance: { relative: tolerance, absolute: tolerance } });
        const error = errorMetrics(result.samples.map((sample) => problem.stateIds.map((id) => valueAt(sample, id))), reference).relativeError;
        assert.ok(error <= bound, `Konjugate ${method} at ${tolerance}: ${error} from the reference.`);
        found.push(`Konjugate ${method} ${exp(error)}`);
    }
    const work = await mkdtemp(join(tmpdir(), 'konjugateAlgebraicTools-'));
    try {
        const omc = process.env.KONJUGATE_OPENMODELICA_HOME ? join(process.env.KONJUGATE_OPENMODELICA_HOME, 'bin', 'omc') : tools.omcExecutable;
        if (existsSync(omc) && omc === tools.omcExecutable) {
            const { createOpenModelica } = await import('../../benchmarks/comparisons/openmodelica/openmodelica.mjs');
            const openModelica = createOpenModelica(work);
            await openModelica.start();
            await openModelica.build(problem);
            for (const solver of ['ida', 'dassl']) {
                const { relativeError } = await openModelica.run(problem, solver, tolerance, reference);
                assert.ok(relativeError <= bound, `OpenModelica ${solver} at ${tolerance}: ${relativeError} from the reference.`);
                found.push(`OpenModelica ${solver} ${exp(relativeError)}`);
            }
        } else {
            found.push(existsSync(omc) ? `OpenModelica skipped (${omc} is not the pinned build at ${tools.omcExecutable})` : 'OpenModelica skipped (not installed: npm run benchmark:setup)');
        }
        if (existsSync(tools.juliaExecutable)) {
            const { startServer } = await import('../../benchmarks/comparisons/runnerServer.mjs');
            const specPath = join(work, 'diodeClamp-spec.json');
            await writeFile(specPath, JSON.stringify(toolSpecification(problem, { samples: reference })));
            const here = join(root, 'benchmarks', 'comparisons', 'julia');
            const julia = await startServer(tools.juliaLauncher(), tools.juliaArguments(`--project=${here}`, '--startup-file=no', join(here, 'juliaRunner.jl')), { env: tools.juliaEnvironment() });
            try {
                for (const method of ['Rodas5P', 'FBDF']) {
                    const { records } = await julia.ask({ spec: specPath, method, skip: problem.methods ? [1e-3, 1e-4, 1e-5, 1e-6, 1e-7, 1e-8, 1e-9] : [] });
                    const record = records.find((entry) => entry.tolerance === tolerance);
                    assert.ok(record?.ok, `Julia ${method} at ${tolerance}: ${record?.error}`);
                    assert.ok(record.relativeError <= bound, `Julia ${method} at ${tolerance}: ${record.relativeError} from the reference.`);
                    found.push(`Julia ${method} ${exp(record.relativeError)}`);
                }
            } finally {
                julia.stop();
            }
        } else {
            found.push('Julia skipped (not installed: npm run benchmark:setup)');
        }
    } finally {
        await rm(work, { recursive: true, force: true });
    }
    lines.push(`The diode clamp at relative tolerance 1e-10 against one independent reference (largest error relative to each state's range): ${found.join(', ')}.`);
}

for (const line of lines) console.log(`  ${line}`);
