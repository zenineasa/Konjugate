/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Index reduction (docs/proposals/algebraicConstraints.md, Higher index: refuse first, then reduce; stage 7), through the engine's own run:
//   - a Cartesian pendulum (x, y, vx, vy Rate states, the rod's tension λ found, the condition x² + y² = L²) runs under every method that
//     takes constraints: its rod's length held at every sample, its speed along the rod zero, its x within the method's accuracy of the same
//     pendulum written in its angle beside it; the run's result says what was reduced and how often it projected
//   - a balance on Rate states alone (two inertial pipes in series, the junction's pressure a balance of their flows: incompressible) runs
//     with the flows equal at every sample and the pressure what the pipes' equations give
//   - starts near: a pendulum started off its speed constraint is refused when its speeds are fixed (constraintStartInconsistent) and moved
//     the least distance when they are marked starts near (constraintStartAdjusted, the speeds then along the circle)
//   - a reset that jumps a constrained speed is followed by projection onto the speed constraint
//   - a condition whose Rate state is moved by a program cannot be differentiated (constraintNotDifferentiable)
//   - gradients through a reduced model agree with differences

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { checkGradientWithEngine, startEngineRun } from '../../src/engineAdapter.mjs';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import { EngineSession } from '../../src/engineSession.mjs';
import { parameterScheduleCommand } from '../../src/parameterSchedule.mjs';
import { decodeValidationReport } from '../../src/reportProtocol.mjs';

const root = join(import.meta.dirname, '..', '..');
const options = { applicationPath: root, resourcesPath: '', packaged: false };
const exp = (value) => value.toExponential(1);
const ok = (line) => console.log(`ok - ${line}`);
import { appearance, pendulum, withSecondBob } from './fixtures/reducedModels.mjs';

// The run's outcome, or { error } with the failure's code (runFailure.code) when the engine stops.
async function run(document, configuration) {
    try {
        // With the event stream, so a failure says its code (RunFailure).
        const execution = await startEngineRun(JSON.stringify(document), { pacing: { mode: 'fastest' }, ...configuration }, options, { onUpdate: () => {} });
        return { result: await execution.completion };
    } catch (error) {
        return { error: { message: error.message, code: error.runFailure?.code, arguments: error.runFailure?.arguments } };
    }
}
async function result(document, configuration) {
    const outcome = await run(document, configuration);
    if (outcome.error || !outcome.result) throw new Error(`${JSON.stringify(outcome.error ?? outcome.diagnostics ?? 'no result')}`);
    return outcome.result;
}
const valueAt = (sample, stateId) => sample.states.find((entry) => entry.stateId === stateId).value;

// ---- The Cartesian pendulum under every method ----------------------------------------------------------------------------------------
{
    const methods = [
        { method: 'dormandPrince54', tolerance: { relative: 1e-8, absolute: 1e-10 }, within: 1e-5 },
        { method: 'tsit5', tolerance: { relative: 1e-8, absolute: 1e-10 }, within: 1e-5 },
        { method: 'rungeKutta4', globalTimeStep: 1e-3, within: 1e-6 },
        { method: 'bdf', tolerance: { relative: 1e-8, absolute: 1e-10 }, within: 1e-4 },
        { method: 'rodas5p', tolerance: { relative: 1e-8, absolute: 1e-10 }, within: 1e-4 },
        { method: 'nodeByNode', globalTimeStep: 1e-4, within: 2e-2 }
    ];
    for (const { method, tolerance, globalTimeStep = 0.01, within } of methods) {
        const outcome = await result(pendulum(), { targetTime: 3, globalTimeStep, outputInterval: 0.1, method, ...(tolerance ? { tolerance } : {}) });
        let rod = 0, along = 0, offAngle = 0;
        for (const sample of outcome.samples) {
            const x = valueAt(sample, 11), y = valueAt(sample, 12), vx = valueAt(sample, 13), vy = valueAt(sample, 14);
            rod = Math.max(rod, Math.abs(Math.hypot(x, y) - 1));
            along = Math.max(along, Math.abs(x * vx + y * vy));
            offAngle = Math.max(offAngle, Math.abs(x - Math.sin(valueAt(sample, 51))), Math.abs(y + Math.cos(valueAt(sample, 51))));
        }
        const reduced = outcome.constraints?.reduced;
        assert.ok(reduced, `${method}: the result says nothing reduced: ${JSON.stringify(outcome.constraints)}`);
        assert.equal(reduced.index, 3);
        assert.ok(rod <= within && along <= within * 10, `${method}: the rod ${rod} off, ${along} along it`);
        assert.ok(offAngle <= within * 10, `${method}: ${offAngle} m off the angle's pendulum`);
        ok(`Cartesian pendulum under ${method}, 3 s: the rod within ${exp(rod)} of 1 m, the speed along it within ${exp(along)}, ${exp(offAngle)} m off the same pendulum in its angle; ${reduced.projections} projections`);
    }
}

// ---- Starts near -----------------------------------------------------------------------------------------------------------------------
{
    // Started at 45° with a speed partly along the rod: refused fixed, moved when its speeds start near.
    const start = { x: Math.SQRT1_2, y: -Math.SQRT1_2, vx: 1, vy: 0 };
    const refused = await run(pendulum({ start }), { targetTime: 0.5, globalTimeStep: 0.01, outputInterval: 0.1, method: 'dormandPrince54' });
    assert.ok(refused.error, 'A start off the speed constraint ran.');
    assert.equal(refused.error.code, 'constraintStartInconsistent', JSON.stringify(refused.error));
    const moved = await result(pendulum({ start, startsNear: true }), { targetTime: 0.5, globalTimeStep: 0.01, outputInterval: 0.1, method: 'dormandPrince54' });
    const first = moved.samples[0];
    const vx = valueAt(first, 13), vy = valueAt(first, 14);
    assert.ok(Math.abs(Math.SQRT1_2 * vx - Math.SQRT1_2 * vy) <= 1e-9, `The speeds did not move onto the circle: ${vx}, ${vy}`);
    // The least distance: (1, 0) projected onto the tangent (1, 1)/√2 is (0.5, 0.5).
    assert.ok(Math.abs(vx - 0.5) <= 1e-9 && Math.abs(vy - 0.5) <= 1e-9, `Not the least distance: ${vx}, ${vy}`);
    assert.ok(moved.constraints?.startAdjusted?.length >= 1, `The result does not say the start moved: ${JSON.stringify(moved.constraints)}`);
    ok(`A pendulum started off its speed constraint: refused with fixed speeds, moved to (${vx.toFixed(3)}, ${vy.toFixed(3)}) m/s when they start near`);
}

// ---- Starts near beside a constraint the marked states do not reach -------------------------------------------------------------------
{
    const configuration = { targetTime: 0.2, globalTimeStep: 0.01, outputInterval: 0.1, method: 'dormandPrince54' };
    // Two pendulums: the first on its rod and fixed, the second off its rod (0.85 m out of 1 m) with its positions starts near. The first's
    // rod reads no state that may move, so the start leaves it out of the solve; the second is moved out onto its rod.
    const two = () => withSecondBob(pendulum(), { start: { x: 0.6, y: -0.6 }, startsNear: ['x', 'y'] });
    const both = await run(two(), configuration);
    assert.ok(!both.error, `Two pendulums, the second's positions starts near: ${JSON.stringify(both.error)}`);
    const first = both.result.samples[0];
    const x = valueAt(first, 111), y = valueAt(first, 112);
    assert.ok(Math.abs(Math.hypot(x, y) - 1) <= 1e-9 && Math.abs(x + y) <= 1e-9, `The second bob not moved out along its rod: ${x}, ${y}`);
    assert.equal(valueAt(first, 11), 1, 'The fixed first bob moved.');
    // One pendulum at the bottom on its rod, its speed off the speed constraint, x, vx and vy starts near: the rod's slope in x is zero there,
    // so the rod is left out (it holds), and the speed is moved: (0.5, 0.5) onto x vx + y vy = 0 is (0.5, 0).
    const bottom = await run(pendulum({ start: { x: 0, y: -1, vx: 0.5, vy: 0.5 }, startsNear: ['x', 'vx', 'vy'] }), configuration);
    assert.ok(!bottom.error, `A pendulum at x = 0 with x starts near: ${JSON.stringify(bottom.error)}`);
    const atBottom = bottom.result.samples[0];
    assert.ok(Math.abs(valueAt(atBottom, 13) - 0.5) <= 1e-9 && Math.abs(valueAt(atBottom, 14)) <= 1e-9 && valueAt(atBottom, 11) === 0,
        `Not the least distance: x ${valueAt(atBottom, 11)}, vx ${valueAt(atBottom, 13)}, vy ${valueAt(atBottom, 14)}`);
    // A constraint the marked states do not reach and that does not hold is still refused by name.
    const unmet = withSecondBob(pendulum({ start: { x: 0.9 } }), { start: { x: 0.6, y: -0.6 }, startsNear: ['x', 'y'] });
    const refused = await run(unmet, configuration);
    assert.equal(refused.error?.code, 'constraintStartInconsistent', `A fixed bob off its rod beside a movable one: ${JSON.stringify(refused.error)}`);
    // Gradients on the two pendulums: the start's projection's sensitivity leaves the first rod out as the projection did.
    const document = two();
    const second = document.nodes.find((node) => node.id === 3);
    second.conditions[0].parameters[0].tuning = { minimum: 0.5, maximum: 2 };
    second.sourceTerms.find((term) => term.id === 134).parameters[0].tuning = { minimum: 5, maximum: 15 };
    document.runConfigurations = [{ id: 99, name: 'Run', targetTime: 0.5, globalTimeStep: 0.01, outputInterval: 0.01, method: 'dormandPrince54', tolerance: { relative: 1e-10, absolute: 1e-12 } }];
    document.activeRunConfigurationId = 99;
    const objective = { expression: 'integral(x)', direction: 'minimise', targetTime: 0.5, timeStep: 0.01, variables: [{ name: 'x', kind: 'state', id: 111 }] };
    const check = await checkGradientWithEngine(JSON.stringify(document), '', { objective, points: [[9.81, 1]] }, options);
    assert.equal(check.kind, 'exact', `Two pendulums: the gradient is ${check.kind} (${check.reason}).`);
    let compared = 0;
    for (const point of check.points) {
        assert.equal(point.unavailable, '', `Two pendulums: ${point.unavailable}`);
        const largest = Math.max(...point.finerDifferences.map(Math.abs), 1e-12);
        point.gradient.forEach((value, index) => {
            assert.ok(Math.abs(value - point.finerDifferences[index]) / largest < 1e-4, `Two pendulums: parameter ${index}: exact ${value}, differences ${point.finerDifferences[index]}`);
            compared += 1;
        });
    }
    ok(`Starts near beside a constraint no marked state reaches: the second bob moved to (${x.toFixed(4)}, ${y.toFixed(4)}), a bob at x = 0 with x starts near has its speed moved to (0.5, 0), a fixed bob off its rod still refused, ${compared} gradient components agree with differences`);
}

// ---- Two inertial pipes in series, incompressible ---------------------------------------------------------------------------------------
{
    const node = (id, name, state, x) => ({ id, name, position: [x, 0, 0], appearance, states: [state], sourceTerms: [] });
    const edge = (id, name, from, to, outputStateId, latex, mathJson, bindings, parameters = []) => ({
        id, name, directionality: 'directed', source: { nodeId: from }, target: { nodeId: to }, parameters,
        equationModel: { latex, mathJson, output: { role: 'target', stateId: outputStateId },
            bindings: [...bindings, ...parameters.map((parameter) => ({ kind: 'parameter', parameterId: parameter.id, symbol: parameter.symbol }))] }
    });
    const pressure = { kind: 'state', role: 'source', nodeId: 3, stateId: 31, symbol: 'p' };
    // Suction pipe: 2 (dq/dt) = 2 - p (a tank's head 2 upstream); delivery pipe: 3 (dq/dt) = p - q²/2 (a resistance to the outlet); the
    // junction's pressure a balance: what flows in less what flows out.
    const document = {
        format: 'konjugate', version: 1, metadata: { units: 'SI' }, requires: ['algebraicStates'],
        nodes: [
            node(1, 'Suction pipe', { id: 11, name: 'Flow', symbol: 'q', initialValue: 0, unit: 'm^3/s', kind: 'rate' }, 0),
            node(2, 'Delivery pipe', { id: 21, name: 'Flow', symbol: 'q', initialValue: 0, unit: 'm^3/s', kind: 'rate' }, 6),
            node(3, 'Junction', { id: 31, name: 'Pressure', symbol: 'p', initialValue: 0, unit: 'Pa', kind: 'algebraic' }, 3)
        ],
        edges: [
            edge(81, 'Suction head', 3, 1, 11, '\\frac{2-p}{a}', ['Divide', ['Add', 2, ['Negate', 'p']], 'a'], [pressure],
                [{ id: 91, name: 'Inertance', symbol: 'a', value: 2, unit: '', mode: 'constant' }]),
            edge(82, 'Delivery head', 3, 2, 21, '\\frac{p-0.5q^2}{a}', ['Divide', ['Add', 'p', ['Negate', ['Multiply', 0.5, ['Power', 'q', 2]]]], 'a'],
                [pressure, { kind: 'state', role: 'target', nodeId: 2, stateId: 21, symbol: 'q' }],
                [{ id: 92, name: 'Inertance', symbol: 'a', value: 3, unit: '', mode: 'constant' }]),
            edge(83, 'In', 1, 3, 31, 'q', 'q', [{ kind: 'state', role: 'source', nodeId: 1, stateId: 11, symbol: 'q' }]),
            edge(84, 'Out', 2, 3, 31, '-q', ['Negate', 'q'], [{ kind: 'state', role: 'source', nodeId: 2, stateId: 21, symbol: 'q' }])
        ]
    };
    const outcome = await result(document, { targetTime: 5, globalTimeStep: 0.01, outputInterval: 0.5, method: 'dormandPrince54', tolerance: { relative: 1e-9, absolute: 1e-12 } });
    let apart = 0, pressureOff = 0;
    for (const sample of outcome.samples) {
        const q1 = valueAt(sample, 11), q2 = valueAt(sample, 21), p = valueAt(sample, 31);
        apart = Math.max(apart, Math.abs(q1 - q2));
        // Both flows move together: (2 - p)/2 = (p - q²/2)/3, so p = (6 + q²)/5.
        pressureOff = Math.max(pressureOff, Math.abs(p - (6 + q1 * q1) / 5));
    }
    // The one flow obeys 5 dq/dt = 2 - q²/2: q(t) = 2 tanh(t/5).
    const last = outcome.samples.at(-1);
    const expected = 2 * Math.tanh(last.time / 5);
    assert.ok(apart <= 1e-12, `The flows parted by ${apart}`);
    assert.ok(pressureOff <= 1e-8, `The pressure is ${pressureOff} off`);
    assert.ok(Math.abs(valueAt(last, 11) - expected) <= 1e-7, `The flow ${valueAt(last, 11)}, expected ${expected}`);
    assert.equal(outcome.constraints?.reduced?.index, 2);
    ok(`Two inertial pipes in series, incompressible (index 2): the flows equal within ${exp(apart)}, the pressure within ${exp(pressureOff)} of the pipes' equations, the flow ${exp(Math.abs(valueAt(last, 11) - expected))} off 2 tanh(t/5)`);
}

// ---- A reset that jumps a constrained speed --------------------------------------------------------------------------------------------
{
    // Each time the bob passes the bottom going left, its speed along the rod is set to 0.5 m/s: projection takes it back off, as an impact
    // with a rigid rod does, so the energy stays what it was.
    const reset = (s) => ({ id: 45, state: 'vy', stateId: s.vy, when: { latex: 'x<0', mathJson: ['Less', 'x', 0] }, value: { latex: '0.5', mathJson: 0.5 },
        bindings: [{ kind: 'state', stateId: s.x, symbol: 'x' }], parameters: [] });
    const document = pendulum({ reset });
    document.requires = ['algebraicStates', 'resets'];
    const outcome = await result(document, { targetTime: 3, globalTimeStep: 0.01, outputInterval: 0.05, method: 'dormandPrince54', tolerance: { relative: 1e-9, absolute: 1e-12 } });
    let along = 0, energy = 0;
    for (const sample of outcome.samples) {
        const x = valueAt(sample, 11), y = valueAt(sample, 12), vx = valueAt(sample, 13), vy = valueAt(sample, 14);
        along = Math.max(along, Math.abs(x * vx + y * vy));
        energy = Math.max(energy, Math.abs(0.5 * (vx * vx + vy * vy) + 9.81 * y));
    }
    assert.ok(outcome.integration.resets >= 2, `The reset fired ${outcome.integration.resets} times`);
    assert.ok(along <= 1e-7, `The kick along the rod stayed: ${along}`);
    assert.ok(energy <= 1e-6, `The energy moved by ${energy} J/kg`);
    ok(`A reset kicking the bob along its rod at the bottom (${outcome.integration.resets} times in 3 s): projected back off, the speed along the rod within ${exp(along)}, the energy within ${exp(energy)} J/kg`);
}

// ---- A Rate state moved by a program cannot be differentiated ---------------------------------------------------------------------------
{
    const document = pendulum();
    const bob = document.nodes[0];
    bob.sourceTerms = bob.sourceTerms.filter((term) => term.id !== 31);
    bob.implementation = {
        kind: 'python', providerApiVersion: 2,
        source: 'from konjugate.v2 import Input, Node, Output\n\n\nclass Slide(Node):\n    vx = Input("m/s")\n    dx = Output("m/s")\n\n    def evaluate(self, t, x):\n        return self.outputs(dx=x.vx)\n',
        bindings: [{ key: 'vx', kind: 'state', nodeId: 1, stateId: 13 }],
        outputs: [{ key: 'dx', stateId: 11 }]
    };
    const directory = await mkdtemp(join(tmpdir(), 'konjugateIndexReduction-'));
    try {
        await writeFile(join(directory, 'program.kjt'), await encodeProjectFile(JSON.stringify(document)));
        const executable = join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
        spawnSync(executable, ['validate', join(directory, 'program.kjt'), '--report', join(directory, 'program.report')]);
        const report = decodeValidationReport(await readFile(join(directory, 'program.report')));
        const issue = report.issues.find((entry) => entry.code === 'constraintNotDifferentiable');
        assert.ok(issue, `No constraintNotDifferentiable: ${JSON.stringify(report.issues.map((entry) => entry.code))}`);
        assert.equal(issue.arguments.find((argument) => argument.name === 'variant')?.text, 'program');
        // The pendulum as equations is said to be reduced, as information.
        await writeFile(join(directory, 'plain.kjt'), await encodeProjectFile(JSON.stringify(pendulum())));
        spawnSync(executable, ['validate', join(directory, 'plain.kjt'), '--report', join(directory, 'plain.report')]);
        const plain = decodeValidationReport(await readFile(join(directory, 'plain.report')));
        const note = plain.issues.find((entry) => entry.code === 'constraintIndexReduced');
        assert.ok(note && note.severity === 'note' && plain.valid, JSON.stringify(plain.issues));
        ok(`A pendulum whose x is moved by a program: refused (constraintNotDifferentiable, program); as equations, noted as reduced from index ${note.arguments.find((argument) => argument.name === 'index').number}`);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

// ---- A reduced equation reading a parameter changed while the run goes on --------------------------------------------------------------
{
    // x' = u (u found), x = r with r live: x - r = 0 is differentiated once (u - 0 = 0), its rate of r taken as zero. A run intervention
    // ramping r, or an input stream into it, would leave u wrong while the projection drags x along: refused by name. A value set at once
    // is a jump the next projection follows, and runs.
    const bindings = [{ kind: 'state', stateId: 81, symbol: 'x' }, { kind: 'state', stateId: 82, symbol: 'u' }];
    const follower = {
        format: 'konjugate', version: 1, metadata: { units: 'SI' }, requires: ['algebraicStates'], edges: [],
        nodes: [{ id: 8, name: 'Follower', position: [0, 0, 0], appearance,
            states: [{ id: 81, name: 'Position', symbol: 'x', initialValue: 1, unit: 'm', kind: 'rate' }, { id: 82, name: 'Speed', symbol: 'u', initialValue: 0, unit: 'm/s', kind: 'found' }],
            sourceTerms: [{ id: 83, state: 'x', expression: 'u', expressionModel: { latex: 'u', output: { stateId: 81 }, bindings, mathJson: 'u' }, parameters: [] }],
            conditions: [{ id: 84, name: 'track', left: { latex: 'x', mathJson: 'x' }, right: { latex: 'r', mathJson: 'r' },
                bindings: [{ kind: 'state', stateId: 81, symbol: 'x' }, { kind: 'parameter', parameterId: 85, symbol: 'r' }],
                parameters: [{ id: 85, name: 'Reference', symbol: 'r', value: 1, unit: 'm', mode: 'live' }] }] }]
    };
    const sessionOf = () => EngineSession.start(JSON.stringify(follower), { globalTimeStep: 0.01, outputInterval: 0.01, method: 'rungeKutta4' }, options);
    const refusedWith = async (label, prepare, pattern) => {
        const session = await sessionOf();
        try {
            await prepare(session);
            await assert.rejects(session.advanceTo(0.5), (error) => {
                assert.match(error.message, pattern, `${label}: ${error.message}`);
                return true;
            }, `${label}: the run carried on.`);
        } finally {
            await session.close().catch(() => {});
        }
    };
    await refusedWith('A ramp on the reference', (session) => session.run([parameterScheduleCommand(85, { mode: 'ramp', startTime: 0, duration: 1, baseValue: 1, targetValue: 2 })]),
        /Follower's track condition .*follows a schedule/);
    await refusedWith('An input stream into the reference', (session) => session.appendInputs(85, [{ time: 0, value: 1 }, { time: 0.2, value: 1.5 }]),
        /Follower's track condition .*input stream/);
    const stepped = await sessionOf();
    try {
        await stepped.run([{ type: 'setParameterValue', parameterId: 85, value: 1.5 }]);
        const reply = await stepped.advanceTo(0.5);
        const x = reply.samples.at(-1).values[stepped.stateIds.indexOf(81)];
        assert.ok(Math.abs(x - 1.5) <= 1e-9, `A value set at once: x followed it to ${x}.`);
    } finally {
        await stepped.close();
    }
    ok('A reduced equation reading a live parameter: a ramp on it and an input stream into it refused by name, a value set at once followed');
}

// ---- Gradients through a reduced model ---------------------------------------------------------------------------------------------------
{
    let compared = 0;
    for (const method of ['dormandPrince54', 'rungeKutta4']) {
        // Its positions start near, so a longer rod moves them out onto it at the start, the start's projection differentiated too.
        const document = pendulum({ startsNear: 'positions' });
        const gravity = document.nodes[0].sourceTerms.find((term) => term.id === 34).parameters[0];
        gravity.tuning = { minimum: 5, maximum: 15 };
        document.nodes[0].conditions[0].parameters[0].tuning = { minimum: 0.5, maximum: 2 };
        document.runConfigurations = [{ id: 99, name: 'Run', targetTime: 1, globalTimeStep: method === 'rungeKutta4' ? 1e-3 : 0.01, outputInterval: 0.01, method,
            ...(method === 'rungeKutta4' ? {} : { tolerance: { relative: 1e-10, absolute: 1e-12 } }) }];
        document.activeRunConfigurationId = 99;
        const objective = { expression: 'integral(x)', direction: 'minimise', targetTime: 1, timeStep: 0.01, variables: [{ name: 'x', kind: 'state', id: 11 }] };
        const check = await checkGradientWithEngine(JSON.stringify(document), '', { objective, points: [[9.81, 1], [7, 1.3]] }, options);
        assert.equal(check.kind, 'exact', `${method}: the gradient is ${check.kind} (${check.reason}).`);
        for (const point of check.points) {
            assert.equal(point.unavailable, '', `${method}: ${point.unavailable}`);
            const largest = Math.max(...point.finerDifferences.map(Math.abs), 1e-12);
            point.values.forEach((value, index) => {
                const error = Math.abs(point.gradient[index] - point.finerDifferences[index]) / largest;
                assert.ok(error < 1e-4, `${method}: parameter ${index} at ${point.values}: exact ${point.gradient[index]}, differences ${point.finerDifferences[index]} (${error})`);
                compared += 1;
            });
        }
    }
    ok(`Gradients through the reduced pendulum (gravity and the rod's length, Dormand–Prince 5(4) and Runge–Kutta 4): ${compared} components agree with differences`);
}
