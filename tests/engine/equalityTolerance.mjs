/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Contract for = and ≠ in conditions (docs/proposals/equalityTolerance.md):
//   - = holds within 10^-12 scaled with the values by default, so the step's time 3 × 0.1 = 0.30000000000000004 counts as 0.3;
//   - a comparison's own tolerance (EqualWithin, NotEqualWithin) is used instead, 0 being exact; ≠ is the opposite of = with the same one;
//   - the same under Euler, node by node, and the whole-model methods, on every backend;
//   - validation refuses a tolerance that is not a number of at least 0, warns of a default = on the time or a Rate state
//     (equalityOnContinuous), and says nothing of one given its own tolerance or comparing a parameter or an Update;
//   - a file requiring "equalityTolerance" runs.

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { decodeValidationReport } from '../../src/reportProtocol.mjs';

const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');

function execute(args) {
    return new Promise((resolve, reject) => {
        const child = spawn(executable, args, { stdio: ['ignore', 'ignore', 'pipe'] });
        let diagnostics = '';
        child.stderr.on('data', (chunk) => { diagnostics += chunk; });
        child.once('error', reject);
        child.once('exit', (code) => resolve({ code, diagnostics }));
    });
}

const directory = await mkdtemp(join(tmpdir(), 'konjugateEqualityTolerance-'));
let runs = 0;
async function modelPath(name, document) {
    const path = join(directory, `${name}.kjt`);
    await writeFile(path, await encodeProjectFile(JSON.stringify(document)));
    return path;
}
async function validate(name, document) {
    const path = await modelPath(name, document);
    const reportPath = join(directory, `${name}.report`);
    await execute(['validate', path, '--report', reportPath]);
    return decodeValidationReport(await readFile(reportPath));
}
async function run(document, configuration) {
    const index = runs++;
    const model = await modelPath(`model${index}`, document);
    const configurationPath = join(directory, `run${index}.json`);
    const outputPath = join(directory, `run${index}.kjr`);
    await writeFile(configurationPath, JSON.stringify({ name: `run${index}`, ...configuration }));
    const { code, diagnostics } = await execute(['run', model, '--configuration', configurationPath, '--output', outputPath]);
    if (code !== 0) {
        const report = await validate(`failed${index}`, document);
        assert.fail(`The run must succeed: ${diagnostics} ${report.issues.map((issue) => issue.code).join('; ')}`);
    }
    return decodeResultFile(await readFile(outputPath));
}

const lastValue = (result, stateId) => result.samples.at(-1).states.find((state) => state.stateId === stateId).value;
const timeBinding = { kind: 'time', symbol: 't' };
const stateBinding = (nodeId, stateId, symbol) => ({ kind: 'state', nodeId, stateId, symbol });
const parameterBinding = (parameterId, symbol) => ({ kind: 'parameter', parameterId, symbol });
const term = (id, state, stateId, mathJson, bindings, parameters = []) => ({
    id, state, expression: 'x', expressionModel: { latex: 'x', bindings, output: { stateId }, mathJson }, parameters
});
const node = (id, states, sourceTerms) => ({
    id, name: `Node ${id}`, position: [0, 0, 0], numerics: { substepsPerGlobalStep: 1 }, states, sourceTerms,
    appearance: { type: 'primitive', shape: 'sphere', color: '#d9b43c' }
});
const rate = (id, symbol, initialValue = 0) => ({ id, name: symbol, symbol, initialValue, unit: '', kind: 'rate' });
const project = (nodes, extra = {}) => ({ format: 'konjugate', version: 1, metadata: { units: 'SI' }, nodes, edges: [], ...extra });
// x' = 1 at the steps where the condition holds and 0 otherwise: x counts, in time, how long it held.
const counting = (condition, bindings = [timeBinding], extra = {}) => project([
    node(1, [rate(2, 'x')], [term(3, 'x', 2, ['Which', condition, 1, 'True', 0], [stateBinding(1, 2, 'x'), ...bindings])])
], extra);
const timing = { targetTime: 1, globalTimeStep: 0.1, outputInterval: 0.1 };
const methods = [{}, { method: 'rungeKutta4' }];
const labelOf = (method) => method.method ?? 'Euler';

try {
    for (const method of methods) {
        const label = labelOf(method);
        const configuration = { ...timing, ...method, execution: { backend: 'serial' } };
        // t = 0.3 by default: the step that starts at 3 × 0.1 holds it (Runge–Kutta 4 reads the time at its stages too).
        const byDefault = lastValue(await run(counting(['Equal', 't', 0.3]), configuration), 2);
        assert.ok(byDefault > 0, `${label}: t = 0.3 must hold at the step whose time is 0.30000000000000004 (x = ${byDefault}).`);
        // Exact (tolerance 0) never holds there, as before.
        assert.equal(lastValue(await run(counting(['EqualWithin', 't', 0.3, 0]), configuration), 2), 0, `${label}: t = 0.3 exactly never holds.`);
        // A tolerance of its own: within ±10^-6 of 0.3 holds where the default does (wider, it would catch Runge–Kutta 4's half-step stages too).
        assert.equal(lastValue(await run(counting(['EqualWithin', 't', 0.3, 1e-6]), configuration), 2), byDefault, `${label}: ±10^-6 holds where the default does.`);
        // ≠ is the opposite, with the same tolerance: it holds at every step but that one.
        const notEqual = lastValue(await run(counting(['NotEqual', 't', 0.3]), configuration), 2);
        const always = lastValue(await run(counting(['GreaterEqual', 't', 0]), configuration), 2);
        assert.ok(Math.abs(notEqual + byDefault - always) < 1e-12, `${label}: t ≠ 0.3 holds at every step where t = 0.3 does not.`);
        const exactlyNot = lastValue(await run(counting(['NotEqualWithin', 't', 0.3, 0]), configuration), 2);
        assert.ok(Math.abs(exactlyNot - always) < 1e-12, `${label}: t ≠ 0.3 exactly holds at every step.`);
        // The same bits on the other backends.
        for (const execution of [{ backend: 'threadPool', workerThreads: 2 }, { backend: 'partitioned', partitionCount: 1, workerThreads: 1 }]) {
            assert.ok(Object.is(lastValue(await run(counting(['Equal', 't', 0.3]), { ...timing, ...method, execution }), 2), byDefault), `${label}: ${execution.backend} must give the serial bits.`);
        }
    }

    // Scaled with the values: a million and a million plus 10^-7 are equal by default (their difference is under 10^-12 of their size)...
    const million = (left, right, extra) => counting(['Equal', ['Add', 't', left], right], [timeBinding], extra);
    assert.ok(lastValue(await run(million(1e6, 1e6 + 1e-7), timing), 2) > 0, 'Large values are compared with a tolerance scaled to their size.');
    // ... and whole numbers stay apart.
    assert.equal(lastValue(await run(counting(['Equal', ['Add', 't', 9999], 10000]), timing), 2), 0, '9,999 and 10,000 must never be equal.');
    // A chain a = b = c holds only when every pair does, each within the default.
    assert.ok(lastValue(await run(counting(['Equal', 't', 0.3, ['Multiply', 3, 0.1]]), timing), 2) > 0, 'A chain of = holds where every pair does.');

    // A file requiring the feature runs.
    assert.ok(lastValue(await run(counting(['EqualWithin', 't', 0.3, 1e-9], [timeBinding], { requires: ['equalityTolerance'] }), timing), 2) > 0,
        'A file requiring equalityTolerance runs.');

    // Validation: a tolerance below 0, or not a number, is refused by name.
    for (const [label, tolerance] of [['negative', -1], ['a name', 'x']]) {
        const report = await validate(`refused-${label}`, counting(['EqualWithin', 't', 0.3, tolerance]));
        const issue = report.issues.find((item) => item.code === 'sourceExpressionInvalid');
        assert.ok(issue && JSON.stringify(issue.arguments).includes('equalityToleranceInvalid'), `A tolerance that is ${label} must be refused (equalityToleranceInvalid): ${JSON.stringify(report.issues)}`);
    }
    // A default = on the time is warned of, naming it; on a Rate state too.
    const warnings = async (name, document) => (await validate(name, document)).issues.filter((issue) => issue.code === 'equalityOnContinuous');
    const onTime = await warnings('onTime', counting(['Equal', 't', 0.3]));
    assert.equal(onTime.length, 1, 'A default = on the time must be warned of.');
    assert.equal(onTime[0].severity, 'warning');
    assert.ok(JSON.stringify(onTime[0].arguments).includes('time'), 'The warning says it is the time.');
    assert.equal((await warnings('onState', counting(['NotEqual', 'x', 2], []))).length, 1, 'A default ≠ on a Rate state must be warned of.');
    // Nothing for a comparison given its own tolerance, nor one of a parameter.
    assert.equal((await warnings('ownTolerance', counting(['EqualWithin', 't', 0.3, 0.05]))).length, 0, 'A tolerance set on purpose is not warned of.');
    const onParameter = project([node(1, [rate(2, 'x')], [term(3, 'x', 2, ['Which', ['Equal', 'k', 2], 1, 'True', 0], [stateBinding(1, 2, 'x'), parameterBinding(4, 'k')],
        [{ id: 4, name: 'k', symbol: 'k', value: 2, unit: '', mode: 'constant' }])])]);
    assert.equal((await warnings('onParameter', onParameter)).length, 0, 'A parameter does not change continuously.');
    // Nor one of an Update (a mode or a counter, set after each step).
    const onUpdate = project([node(1, [rate(2, 'x'), { ...rate(5, 'mode', 1), kind: 'update' }], [
        term(3, 'x', 2, ['Which', ['Equal', 'mode', 1], 1, 'True', 0], [stateBinding(1, 2, 'x'), stateBinding(1, 5, 'mode')]),
        { ...term(6, 'mode', 5, 1, []), setsValue: true }
    ])]);
    assert.equal((await warnings('onUpdate', onUpdate)).length, 0, 'An Update does not change continuously.');

    console.log('Equality tolerance: = within 10^-12 scaled, a tolerance of its own, ≠, every method and backend, validation and its warning.');
} finally {
    await rm(directory, { recursive: true, force: true });
}
