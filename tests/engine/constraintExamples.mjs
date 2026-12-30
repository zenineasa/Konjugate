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
//
// And the examples of index reduction (stage 7: Higher index, refuse first, then reduce), each under its own run configuration, with the
// checks its guide states:
//
//   - Pump Suction Incompressible (examples/pumpSuctionIncompressible.kjt) beside its artificial-compressibility version: the same tank,
//     pipes and readouts; continuity held at every sample (the flows equal, and equal to the pump's demand); every flow, pressure and NPSH
//     readout against SciPy Radau on the index-1 form (benchmarks/fluid/pumpSuction/reference.json); the settled margin its guide gives.
//   - Ideal Gear Drive Train (examples/idealGearDriveTrain.kjt): MSL Rotational First with its gear rigid, against the exact solution and the
//     Modelica Association's published result (benchmarks/modelica/standardLibrary), the ratio held to rounding with no projection needed.
//   - Cartesian Pendulum (examples/cartesianPendulum.kjt): the rod's length and the speed along it held, the bob on the angle pendulum beside
//     it and on the exact elliptic motion, the rod's force m g (3 cos θ − 2 cos θ0); a start off the tangent moved onto it.
//   - Slider Crank (examples/sliderCrank.kjt): the rods and the guide held, the motion against the same mechanism written in its crank angle
//     (one equation of motion, Runge–Kutta 4 here at 1e-5 s), the connecting rod's force against what that motion needs.
//   - Andrews Squeezer (examples/andrewsSqueezer.kjt): the seven angles at 0.03 s against the IVP Test Set's reference, the loop closures at
//     every sample.
//   - The Rigid rod and Revolute joint templates (assets/componentLibrary): two bobs, one on a rigid rod from a fixed pivot, the other held
//     to it by a revolute joint, swing as one pendulum of their summed mass.
//
//   node tests/engine/constraintExamples.mjs

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runWithEngine } from '../../src/engineAdapter.mjs';
import { decodeProjectBundle } from '../../src/projectFile.mjs';
import { markAlgebraicStates } from '../../src/algebraicStates.mjs';
import { diode, diodeReference, diodeResidual } from './fixtures/algebraicModels.mjs';
import { pendulumMotion } from '../../benchmarks/lib/elliptic.mjs';
import { exact as mslExact } from '../../benchmarks/modelica/standardLibrary/problem.mjs';
import { createExample, parameter as exampleParameter, state as exampleState } from '../../scripts/indexReductionExampleParts.mjs';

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

// ---- Index reduction: Pump Suction Incompressible -------------------------------------------------------------------------------------
{
    const document = await example('pumpSuctionIncompressible.kjt');
    const compressible = await example('pumpSuctionHydraulics.kjt');
    // A faithful counterpart: the same nodes in the same places, the same relationships between them.
    assert.deepEqual(document.nodes.map((node) => [node.id, node.name, node.position]), compressible.nodes.map((node) => [node.id, node.name, node.position]));
    assert.deepEqual(document.edges.filter((edge) => edge.sentinel === undefined).map((edge) => [edge.id, edge.source.nodeId, edge.target.nodeId]), compressible.edges.map((edge) => [edge.id, edge.source.nodeId, edge.target.nodeId]));
    const id = (name, symbol) => document.nodes.find((node) => node.name === name).states.find((entry) => entry.symbol === symbol).id;
    for (const name of ['Suction Manifold Junction', 'Branch Junction', 'Pump']) assert.equal(document.nodes.find((node) => node.name === name).states[0].kind, 'algebraic');
    const result = await runOwn(document);
    const radau = JSON.parse(await readFile(join(root, 'benchmarks', 'fluid', 'pumpSuction', 'reference.json'), 'utf8')).cases.radau;
    const ids = [id('Suction Line 1', 'flowRate'), id('Suction Line 2', 'flowRate'), id('Suction Line 3', 'flowRate'), id('Suction Manifold Junction', 'pressure'), id('Branch Junction', 'pressure'),
        id('Pump', 'pressure'), id('Tank', 'pressure'), id('Pump', 'npshHead'), id('Pump', 'pressureAveraged'), id('Pump', 'npshDesign')];
    const demand = (t) => 0.00003753866734722222 * Math.PI * Math.min(1, t) * Math.max(0, Math.sin(2 * Math.PI * 1.65 * t));
    assert.equal(result.samples.length, radau.times.length);
    const worst = ids.map(() => 0);
    const range = ids.map((_id, column) => Math.max(...radau.states.map((row) => Math.abs(row[column]))));
    let apart = 0;
    let offDemand = 0;
    const settled = { head: [], pressure: [] };
    result.samples.forEach((sample, k) => {
        const values = ids.map((stateId) => valueAt(sample, stateId));
        values.forEach((value, column) => { worst[column] = Math.max(worst[column], Math.abs(value - radau.states[k][column]) / range[column]); });
        apart = Math.max(apart, Math.abs(values[0] - values[1]), Math.abs(values[1] - values[2]));
        offDemand = Math.max(offDemand, Math.abs(values[2] - demand(sample.time)));
        if (sample.time >= 16 - 1e-9) { settled.head.push(values[7]); settled.pressure.push(values[5]); }
    });
    const flowScale = Math.max(...radau.states.map((row) => row[2]));
    assert.ok(apart <= 1e-12 * flowScale && offDemand <= 1e-10 * flowScale, `Pump Suction Incompressible: the flows ${apart} apart, ${offDemand} off the demand.`);
    assert.ok(Math.max(...worst) <= 5e-9, `Pump Suction Incompressible: ${Math.max(...worst)} off SciPy Radau (relative to range), by column ${worst.map(exp).join(', ')}.`);
    assert.equal(result.constraints?.reduced?.index, 2);
    assert.equal(result.constraints.reduced.equations, 3);
    // What its guide says, settled (16–20 s): npshHead between 4.10 and 6.60 m, its mean 5.35 m; the pump's pressure down to 77.6 kPa.
    const mean = settled.head.reduce((total, value) => total + value, 0) / settled.head.length;
    const [lowest, highest] = [Math.min(...settled.head), Math.max(...settled.head)];
    const lowestPressure = Math.min(...settled.pressure);
    assert.ok(Math.abs(lowest - 4.10) < 0.005 && Math.abs(highest - 6.60) < 0.005 && Math.abs(mean - 5.35) < 0.005 && Math.abs(lowestPressure - 77618) < 50, `Pump Suction Incompressible: ${lowest}, ${highest}, ${mean}, ${lowestPressure}`);
    lines.push(`Pump Suction Incompressible under its own run (Adaptive, 20 s): continuity held, the flows ${exp(apart / flowScale)} apart and ${exp(offDemand / flowScale)} off the demand (relative); every flow, pressure and readout within ${exp(Math.max(...worst))} of SciPy Radau (relative to range); index ${result.constraints.reduced.index}, ${result.constraints.reduced.projections} projections; settled npshHead ${lowest.toFixed(2)}–${highest.toFixed(2)} m, mean ${mean.toFixed(2)} m, the pump down to ${(lowestPressure / 1000).toFixed(1)} kPa.`);
}

// ---- Index reduction: Ideal Gear Drive Train --------------------------------------------------------------------------------------------
{
    const document = await example('idealGearDriveTrain.kjt');
    const id = (name, symbol) => document.nodes.find((node) => node.name === name).states.find((entry) => entry.symbol === symbol).id;
    const result = await runOwn(document);
    const times = result.samples.map((sample) => sample.time);
    const exactSamples = mslExact.first(times);
    const published = JSON.parse(await readFile(join(root, 'benchmarks', 'modelica', 'standardLibrary', 'reference.json'), 'utf8')).examples.first;
    assert.equal(published.times.length, times.length);
    const signals = (sample) => [-valueAt(sample, id('Inertia 2', 'phi')), -valueAt(sample, id('Inertia 2', 'w')), valueAt(sample, id('Load inertia', 'phi')), valueAt(sample, id('Load inertia', 'w'))];
    const ranges = [0, 1, 2, 3].map((column) => Math.max(...exactSamples.map((row) => row[column])) - Math.min(...exactSamples.map((row) => row[column])));
    let offExact = 0;
    let offPublished = 0;
    let ratio = 0;
    let angles = 0;
    let torque = 0;
    result.samples.forEach((sample, k) => {
        signals(sample).forEach((value, column) => {
            offExact = Math.max(offExact, Math.abs(value - exactSamples[k][column]) / ranges[column]);
            offPublished = Math.max(offPublished, Math.abs(value - published.values[k][column]) / ranges[column]);
        });
        ratio = Math.max(ratio, Math.abs(valueAt(sample, id('Motor inertia', 'w')) - 10 * valueAt(sample, id('Inertia 2', 'w'))));
        angles = Math.max(angles, Math.abs(valueAt(sample, id('Motor inertia', 'phi')) - 10 * valueAt(sample, id('Inertia 2', 'phi'))));
        torque = Math.max(torque, Math.abs(valueAt(sample, id('Ideal gear', 'torque'))));
    });
    assert.ok(offExact <= 3e-8, `Ideal Gear Drive Train: ${offExact} off the exact solution.`);
    assert.ok(offPublished <= 4e-4, `Ideal Gear Drive Train: ${offPublished} off the published result.`);
    assert.ok(ratio <= 1e-12 && angles <= 1e-12, `Ideal Gear Drive Train: the ratio ${ratio}, the angles ${angles} off.`);
    assert.equal(result.constraints?.reduced?.index, 2);
    assert.equal(result.constraints.reduced.projections, 0, 'A linear constraint needs no projection.');
    // What its guide says: the gear passes up to about 37.7 N m.
    assert.ok(Math.abs(torque - 37.69) < 0.01, `Ideal Gear Drive Train: the gear's torque peaks at ${torque} N m.`);
    lines.push(`Ideal Gear Drive Train under its own run (Adaptive, 1 s): ${exp(offExact)} off the exact solution and ${exp(offPublished)} off the published result (relative to range); ω_motor − 10 ω₂ within ${exp(ratio)} rad/s and the angles within ${exp(angles)} rad, index 2, no projection needed; the gear's torque up to ${torque.toFixed(1)} N m.`);
}

// ---- Index reduction: Cartesian Pendulum -----------------------------------------------------------------------------------------------
{
    const document = await example('cartesianPendulum.kjt');
    const bob = document.nodes.find((node) => node.name === 'Bob');
    const id = (symbol) => [...bob.states, ...document.nodes[1].states].find((entry) => entry.symbol === symbol).id;
    const result = await runOwn(document);
    const motion = pendulumMotion({ gravity: 9.81, length: 1, initialAngle: 2 }, result.samples.map((sample) => sample.time));
    let rod = 0;
    let along = 0;
    let offAngle = 0;
    let offExact = 0;
    let force = 0;
    let highest = 0;
    result.samples.forEach((sample, k) => {
        const [x, y, vx, vy, tension, theta] = ['x', 'y', 'vx', 'vy', 'tension', 'theta'].map((symbol) => valueAt(sample, id(symbol)));
        rod = Math.max(rod, Math.abs(Math.hypot(x, y) - 1));
        along = Math.max(along, Math.abs(x * vx + y * vy));
        offAngle = Math.max(offAngle, Math.abs(x - Math.sin(theta)), Math.abs(y + Math.cos(theta)));
        offExact = Math.max(offExact, Math.abs(x - Math.sin(motion[k][0])), Math.abs(y + Math.cos(motion[k][0])));
        force = Math.max(force, Math.abs(tension - 9.81 * (3 * -y - 2 * Math.cos(2))));
        highest = Math.max(highest, tension);
    });
    assert.ok(rod <= 1e-10 && along <= 1e-9, `Cartesian Pendulum: the rod ${rod} off, ${along} along it.`);
    assert.ok(offAngle <= 1e-7 && offExact <= 1e-7, `Cartesian Pendulum: ${offAngle} m off the angle's pendulum, ${offExact} m off the exact motion.`);
    assert.ok(force <= 1e-6, `Cartesian Pendulum: the rod's force ${force} N off m g (3 cos θ − 2 cos θ0).`);
    assert.equal(result.constraints?.reduced?.index, 3);
    // What its guide says: the rod pushes with 4.08 N at the start and pulls with 37.6 N at the bottom.
    assert.ok(Math.abs(valueAt(result.samples[0], id('tension')) + 4.08) < 0.005 && Math.abs(highest - 37.59) < 0.01, `Cartesian Pendulum: ${valueAt(result.samples[0], id('tension'))}, ${highest}`);
    // Its speeds start near: a push along the rod is taken off at the start, the least distance onto the circle's tangent.
    const pushed = structuredClone(document);
    pushed.nodes[0].states.find((entry) => entry.symbol === 'vx').initialValue = 1;
    const moved = await runOwn(pushed, { targetTime: 0.1 });
    const [x0, y0, vx0, vy0] = ['x', 'y', 'vx', 'vy'].map((symbol) => valueAt(moved.samples[0], id(symbol)));
    assert.ok(Math.abs(x0 * vx0 + y0 * vy0) <= 1e-9 && moved.constraints?.startAdjusted?.length >= 1, `Cartesian Pendulum: a push along the rod stayed: ${vx0}, ${vy0}.`);
    lines.push(`Cartesian Pendulum under its own run (Adaptive, 10 s): the rod within ${exp(rod)} m of 1 m and the speed along it within ${exp(along)}, ${exp(offAngle)} m off the angle's pendulum and ${exp(offExact)} m off the exact motion, the rod's force within ${exp(force)} N of m g (3 cos θ − 2 cos θ0), up to ${highest.toFixed(2)} N; index 3, ${result.constraints.reduced.projections} projections; a push along the rod moved onto the tangent at the start (${vx0.toFixed(3)}, ${vy0.toFixed(3)}) m/s.`);
}

// ---- Index reduction: Slider Crank ----------------------------------------------------------------------------------------------------
{
    const document = await example('sliderCrank.kjt');
    const id = (name, symbol) => document.nodes.find((node) => node.name === name).states.find((entry) => entry.symbol === symbol).id;
    const result = await runOwn(document);
    // The same mechanism in its crank angle θ: J(θ) θ'' + ½ J'(θ) θ'² = τ − b s(θ)² θ', J = m_B r² + m_C s², s = dx_C/dθ.
    const [r, l, pinMass, sliderMass, torque, damping] = [0.1, 0.3, 0.5, 1, 1, 5];
    const geometry = (theta) => {
        const [sin, cos] = [Math.sin(theta), Math.cos(theta)];
        const root2 = Math.sqrt(l * l - r * r * sin * sin);
        return { s: -r * sin - r * r * sin * cos / root2, slope: -r * cos - r * r * (Math.cos(2 * theta) / root2 + r * r * sin * sin * cos * cos / root2 ** 3), xC: r * cos + root2 };
    };
    const rates = ([theta, omega]) => {
        const { s, slope } = geometry(theta);
        return [omega, (torque - damping * s * s * omega - sliderMass * s * slope * omega * omega) / (pinMass * r * r + sliderMass * s * s)];
    };
    const step = 1e-5;
    const perSample = Math.round(0.002 / step);
    let y = [Math.PI / 2, 0];
    const reference = [y];
    for (let k = 1; k < result.samples.length; k += 1) {
        for (let n = 0; n < perSample; n += 1) {
            const k1 = rates(y);
            const k2 = rates(y.map((value, i) => value + step / 2 * k1[i]));
            const k3 = rates(y.map((value, i) => value + step / 2 * k2[i]));
            const k4 = rates(y.map((value, i) => value + step * k3[i]));
            y = y.map((value, i) => value + step / 6 * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]));
        }
        reference.push(y);
    }
    let held = 0;
    let offAngle = 0;
    let offSlider = 0;
    let offForce = 0;
    let previous = Math.PI / 2;
    result.samples.forEach((sample, k) => {
        const [xB, yB, xC, yC] = [valueAt(sample, id('Crank pin B', 'x')), valueAt(sample, id('Crank pin B', 'y')), valueAt(sample, id('Slider C', 'x')), valueAt(sample, id('Slider C', 'y'))];
        held = Math.max(held, Math.abs(Math.hypot(xB, yB) - r), Math.abs(Math.hypot(xC - xB, yC - yB) - l), Math.abs(yC));
        let angle = Math.atan2(yB, xB);
        while (angle - previous > Math.PI) angle -= 2 * Math.PI;
        while (previous - angle > Math.PI) angle += 2 * Math.PI;
        previous = angle;
        const [theta, omega] = reference[k];
        const { s, slope, xC: expectedX } = geometry(theta);
        offAngle = Math.max(offAngle, Math.abs(angle - theta));
        offSlider = Math.max(offSlider, Math.abs(xC - expectedX));
        const acceleration = s * rates(reference[k])[1] + slope * omega * omega;
        const rodForce = -(sliderMass * acceleration + damping * s * omega) * l / (expectedX - r * Math.cos(theta));
        offForce = Math.max(offForce, Math.abs(valueAt(sample, id('Slider C', 'rodForce')) - rodForce));
    });
    const [finalTheta, finalOmega] = reference.at(-1);
    assert.ok(held <= 1e-10, `Slider Crank: a rod or the guide is ${held} m off.`);
    assert.ok(offAngle <= 1e-6 && offSlider <= 1e-7, `Slider Crank: ${offAngle} rad off the crank-angle motion, the slider ${offSlider} m off.`);
    assert.ok(offForce <= 1e-3, `Slider Crank: the connecting rod's force is ${offForce} N off what the motion needs.`);
    assert.equal(result.constraints?.reduced?.index, 3);
    assert.equal(result.constraints.reduced.equations, 3);
    // What its guide says: after 5 s the crank turns at about 39.5 rad/s (377 rpm), having made about 32 turns.
    assert.ok(Math.abs(finalOmega - 39.52) < 0.01 && Math.abs((finalTheta - Math.PI / 2) / (2 * Math.PI) - 32.06) < 0.01, `Slider Crank: ${finalOmega} rad/s, ${(finalTheta - Math.PI / 2) / (2 * Math.PI)} turns.`);
    lines.push(`Slider Crank under its own run (Adaptive, 5 s): the rods and the guide within ${exp(held)} m, ${exp(offAngle)} rad off the same mechanism in its crank angle and the slider ${exp(offSlider)} m off, the connecting rod's force within ${exp(offForce)} N of what that motion needs; index 3, ${result.constraints.reduced.projections} projections; ${finalOmega.toFixed(2)} rad/s after 5 s.`);
}

// ---- Index reduction: Andrews Squeezer -----------------------------------------------------------------------------------------------
{
    const document = await example('andrewsSqueezer.kjt');
    const squeezer = document.nodes[0];
    const names = ['beta', 'theta', 'gamma', 'phi', 'delta', 'omega', 'epsilon'];
    const ids = names.map((name) => squeezer.states.find((entry) => entry.symbol === name).id);
    const result = await runOwn(document);
    // The IVP Test Set's reference at t = 0.03 (andrews.f, solut: PSIDE at 1e-14).
    const reference = [15.81077119629904, -15.75637105984298, 0.04082224013073101, -0.5347301163226948, 0.5244099658805304, 0.5347301163226948, 1.048080741042263];
    const last = result.samples.at(-1);
    assert.ok(Math.abs(last.time - 0.03) < 1e-12);
    const relative = Math.max(...ids.map((stateId, index) => Math.abs(valueAt(last, stateId) - reference[index]) / Math.abs(reference[index])));
    const closure = (q) => {
        const [beta, theta, gamma, phi, delta, omega, epsilon] = q;
        const crankX = 7e-3 * Math.cos(beta) - 28e-3 * Math.cos(beta + theta);
        const crankY = 7e-3 * Math.sin(beta) - 28e-3 * Math.sin(beta + theta);
        return Math.max(Math.abs(crankX - 35e-3 * Math.sin(gamma) + 0.03635), Math.abs(crankY + 35e-3 * Math.cos(gamma) - 0.03273),
            Math.abs(crankX - 2e-2 * Math.sin(phi + delta) - 4e-2 * Math.cos(delta) + 0.06934), Math.abs(crankY + 2e-2 * Math.cos(phi + delta) - 4e-2 * Math.sin(delta) + 0.00227),
            Math.abs(crankX - 2e-2 * Math.cos(omega + epsilon) - 4e-2 * Math.sin(epsilon) + 0.06934), Math.abs(crankY - 2e-2 * Math.sin(omega + epsilon) + 4e-2 * Math.cos(epsilon) + 0.00227));
    };
    const closed = Math.max(...result.samples.map((sample) => closure(ids.map((stateId) => valueAt(sample, stateId)))));
    assert.ok(relative <= 6e-10, `Andrews Squeezer: ${relative} off the test set's reference (relative).`);
    assert.ok(closed <= 1e-12, `Andrews Squeezer: a loop closure is ${closed} m off.`);
    assert.equal(result.constraints?.reduced?.index, 3);
    assert.equal(result.constraints.reduced.equations, 6);
    assert.deepEqual(result.constraints.list.map((entry) => entry.unknowns), [13], 'The seven accelerations and six multipliers are one block.');
    lines.push(`Andrews Squeezer under its own run (Adaptive, 0.03 s): the seven angles within ${exp(relative)} of the IVP Test Set's reference (${(-Math.log10(relative)).toFixed(1)} significant digits), the six loop closures within ${exp(closed)} m at every sample; index 3, one block of 13, ${result.constraints.reduced.projections} projections.`);
}

// ---- The Rigid rod and Revolute joint templates, moved by forces --------------------------------------------------------------------
// Bob A on a Rigid rod from a fixed pivot, its rod's force found on it; bob B held to A by a Revolute joint, the joint's force found on B
// and given back to A. The conditions are the templates' own, as the library places them. Together they swing as one pendulum of mass
// m_A + m_B: A on the motion of a pendulum written in its angle, B where A is, the rod's force (m_A + m_B) g (3 cos θ − 2 cos θ0).
{
    const template = async (name) => JSON.parse(await readFile(join(root, 'assets', 'componentLibrary', `${name}.json`), 'utf8'));
    const rigidRod = await template('rigidRod');
    const revoluteJoint = await template('revoluteJoint');
    assert.equal(revoluteJoint.kind, 'edge');
    assert.deepEqual(revoluteJoint.conditions.map((condition) => [condition.left, condition.right]), [['\\mathrm{targetX}', '\\mathrm{sourceX}'], ['\\mathrm{targetY}', '\\mathrm{sourceY}']]);
    const [massA, massB, g, angle] = [1, 0.5, 9.81, 2];
    const model = createExample('Templates');
    const pivot = model.node('Pivot', { states: [{ symbol: 'x', name: 'X', initialValue: 0, unit: 'm', kind: 'update' }, { symbol: 'y', name: 'Y', initialValue: 0, unit: 'm', kind: 'update' }] });
    const body = (name, mass, extra) => {
        const node = model.node(name, { states: [
            { symbol: 'x', name: 'X', initialValue: Math.sin(angle), unit: 'm' }, { symbol: 'y', name: 'Y', initialValue: -Math.cos(angle), unit: 'm' },
            { symbol: 'vx', name: 'VX', initialValue: 0, unit: 'm/s' }, { symbol: 'vy', name: 'VY', initialValue: 0, unit: 'm/s' }, ...extra] });
        model.term(node, 'x', '\\mathrm{vx}', { vx: exampleState(node, 'vx') });
        model.term(node, 'y', '\\mathrm{vy}', { vy: exampleState(node, 'vy') });
        model.term(node, 'vy', '-g', { g: exampleParameter('Gravity', g, 'm/s^2') });
        return node;
    };
    const a = body('Bob A', massA, [{ symbol: 'rodForce', name: 'Rod force', initialValue: 0, unit: 'N', kind: 'found' }]);
    const b = body('Bob B', massB, [{ symbol: 'jointX', name: 'Joint force X', initialValue: 0, unit: 'N', kind: 'found' }, { symbol: 'jointY', name: 'Joint force Y', initialValue: 0, unit: 'N', kind: 'found' }]);
    const ends = (from, to) => ({ sourceX: exampleState(from, 'x'), targetX: exampleState(to, 'x'), sourceY: exampleState(from, 'y'), targetY: exampleState(to, 'y') });
    const rod = model.edge('Rigid rod', pivot, a, { sourceState: 'x', state: 'x' });
    const [rodCondition] = rigidRod.conditions;
    model.condition(rod, rodCondition.name, rodCondition.left, rodCondition.right, { ...ends(pivot, a), restLength: exampleParameter('Rest length', 1, 'm') });
    const joint = model.edge('Revolute joint', a, b, { sourceState: 'x', state: 'x' });
    for (const condition of revoluteJoint.conditions) model.condition(joint, condition.name, condition.left, condition.right, ends(a, b));
    for (const axis of ['x', 'y']) {
        model.edge(`Rod force (${axis})`, pivot, a, { state: `v${axis}`, latex: `-\\frac{\\mathrm{targetRodForce}\\cdot \\left(\\mathrm{target${axis.toUpperCase()}}-\\mathrm{source${axis.toUpperCase()}}\\right)}{m}`,
            uses: { targetRodForce: exampleState(a, 'rodForce'), [`target${axis.toUpperCase()}`]: exampleState(a, axis), [`source${axis.toUpperCase()}`]: exampleState(pivot, axis), m: exampleParameter('Mass', massA, 'kg') } });
        const force = `joint${axis.toUpperCase()}`;
        model.edge(`Joint force on B (${axis})`, a, b, { state: `v${axis}`, latex: `\\frac{\\mathrm{target${axis.toUpperCase()}Force}}{m}`, uses: { [`target${axis.toUpperCase()}Force`]: exampleState(b, force), m: exampleParameter('Mass', massB, 'kg') } });
        model.edge(`Joint force on A (${axis})`, b, a, { state: `v${axis}`, latex: `-\\frac{\\mathrm{source${axis.toUpperCase()}Force}}{m}`, uses: { [`source${axis.toUpperCase()}Force`]: exampleState(b, force), m: exampleParameter('Mass', massA, 'kg') } });
    }
    const document = model.document({ runConfigurations: [{ name: 'Run', globalTimeStep: 0.01, outputInterval: 0.05, targetTime: 3, method: 'dormandPrince54', tolerance: { relative: 1e-10, absolute: 1e-12 } }] });
    const result = await runOwn(document);
    const motion = pendulumMotion({ gravity: g, length: 1, initialAngle: angle }, result.samples.map((sample) => sample.time));
    let apart = 0;
    let offMotion = 0;
    let offForce = 0;
    result.samples.forEach((sample, k) => {
        const at = (node, symbol) => valueAt(sample, node.stateId(symbol));
        apart = Math.max(apart, Math.abs(at(a, 'x') - at(b, 'x')), Math.abs(at(a, 'y') - at(b, 'y')));
        offMotion = Math.max(offMotion, Math.abs(at(a, 'x') - Math.sin(motion[k][0])), Math.abs(at(a, 'y') + Math.cos(motion[k][0])));
        offForce = Math.max(offForce, Math.abs(at(a, 'rodForce') - (massA + massB) * g * (3 * Math.cos(motion[k][0]) - 2 * Math.cos(angle))));
    });
    assert.ok(apart <= 1e-10, `Templates: the revolute joint lets its points ${apart} m apart.`);
    assert.ok(offMotion <= 1e-7 && offForce <= 1e-5, `Templates: ${offMotion} m off one pendulum's motion, the rod's force ${offForce} N off (m_A + m_B) g (3 cos θ − 2 cos θ0).`);
    assert.equal(result.constraints?.reduced?.index, 3);
    lines.push(`The Rigid rod and Revolute joint templates moved by forces (two bobs, 3 s): the joint's points within ${exp(apart)} m of each other, A within ${exp(offMotion)} m of one pendulum's exact motion, the rod's force within ${exp(offForce)} N of (m_A + m_B) g (3 cos θ − 2 cos θ0).`);
}
