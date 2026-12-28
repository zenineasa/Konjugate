/* Copyright © 2026 Zenin Easa Panthakkalakath */

// fitTable (docs/proposals/fittedParts.md, stage 2) on synthetic tables of known forms: a quadratic in two inputs with a cross term, an
// Arrhenius curve (found as ln y linear in 1/T and ln c), the same curves with noise of known size given as each run's standard deviation,
// and a form the person writes. The true form is preselected, every time, and its coefficients are recovered within their standard
// errors; the equation written gives the fit's values, and so do its curves and its values at the runs; a candidate that changes sign where every sample is positive is flagged; the same
// table and seed give the same report.
//
//   node tests/engine/fitTable.mjs <konjugateEngine>

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');

function execute(args) {
    return new Promise((resolve, reject) => {
        const child = spawn(executable, args, { stdio: ['ignore', 'pipe', 'pipe'] });
        let diagnostics = '';
        child.stdout.on('data', (chunk) => { diagnostics += chunk; });
        child.stderr.on('data', (chunk) => { diagnostics += chunk; });
        child.once('error', reject);
        child.once('exit', (code) => resolve({ code, diagnostics }));
    });
}

// A seeded generator (mulberry32) and normal deviates (Box–Muller), so every table is the same at every run.
function generator(seed) {
    let state = seed >>> 0;
    const uniform = () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let value = state;
        value = Math.imul(value ^ (value >>> 15), value | 1);
        value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
        return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
    const normal = () => Math.sqrt(-2 * Math.log(1 - uniform())) * Math.cos(2 * Math.PI * uniform());
    return { uniform, normal };
}

// MathJSON as the engine evaluates it, for the operations fitTable writes.
function evaluate(expression, values) {
    if (typeof expression === 'number') return expression;
    if (typeof expression === 'string') {
        assert.ok(expression in values, `The equation reads ${expression}.`);
        return values[expression];
    }
    const [operation, ...items] = expression;
    const argumentsOf = items.map((item) => evaluate(item, values));
    switch (operation) {
        case 'Add': return argumentsOf.reduce((sum, value) => sum + value, 0);
        case 'Multiply': return argumentsOf.reduce((product, value) => product * value, 1);
        case 'Divide': return argumentsOf[0] / argumentsOf[1];
        case 'Power': return argumentsOf[0] ** argumentsOf[1];
        case 'Negate': return -argumentsOf[0];
        case 'Ln': return Math.log(argumentsOf[0]);
        case 'Sqrt': return Math.sqrt(argumentsOf[0]);
        case 'Exp': return Math.exp(argumentsOf[0]);
        default: throw new Error(`Unexpected operation ${operation}.`);
    }
}

const directory = await mkdtemp(join(tmpdir(), 'konjugateFitTable-'));
let count = 0;
async function fit(columns, rows, configuration) {
    count += 1;
    const samples = join(directory, `samples${count}.csv`);
    const configurationPath = join(directory, `fit${count}.json`);
    const report = join(directory, `report${count}.json`);
    await writeFile(samples, `${columns.join(',')}\n${rows.map((row) => row.join(',')).join('\n')}\n`);
    await writeFile(configurationPath, JSON.stringify(configuration));
    const outcome = await execute(['fitTable', samples, '--configuration', configurationPath, '--report', report]);
    assert.equal(outcome.code, 0, outcome.diagnostics);
    const text = await readFile(report, 'utf8');
    return { text, report: JSON.parse(text) };
}
const candidate = (output, id) => output.candidates.find((entry) => entry.id === id);

try {
    // A quadratic in two inputs with a cross term, no noise: the degree 2 polynomial with cross terms, six coefficients, is preselected,
    // and its equation is the quadratic.
    {
        const random = generator(11);
        const truth = (x, w) => 1 + 2 * x - 3 * w + 0.5 * x * w + 0.25 * x * x;
        const rows = Array.from({ length: 40 }, () => {
            const x = 4 * random.uniform();
            const w = 1 + 2 * random.uniform();
            return [x, w, truth(x, w)];
        });
        const { report } = await fit(['x', 'w', 'y'], rows, { inputs: ['x', 'w'], outputs: ['y'] });
        const [output] = report.outputs;
        assert.equal(output.preselected, 'polynomial:2:cross:x=identity,w=identity', JSON.stringify(output.candidates.slice(0, 3).map((entry) => [entry.id, entry.score, entry.coefficientCount])));
        const chosen = candidate(output, output.preselected);
        assert.equal(chosen.coefficientCount, 6);
        for (let index = 0; index < 50; ++index) {
            const x = 4 * index / 49;
            const w = 1 + 2 * ((index * 7) % 50) / 49;
            assert.ok(Math.abs(evaluate(chosen.mathJson, { x, w }) - truth(x, w)) < 1e-9, `quadratic at (${x}, ${w})`);
        }
        assert.ok(chosen.errors.rmsOfSpread < 1e-12, `held-out error ${chosen.errors.rmsOfSpread}`);
        assert.ok(chosen.heldOutPredictions.length === 40, 'The preselected candidate carries its held-out predictions for the residual chart.');
        // Its curves along each input, the other held at the middle of the runs' box, and its value at each run, for the dialog's chart.
        const { middles, points } = output.curve;
        const box = (key, index) => { const values = rows.map((row) => row[index]); return [Math.min(...values), Math.max(...values)]; };
        const [xLow, xHigh] = box('x', 0);
        const [wLow, wHigh] = box('w', 1);
        assert.equal(middles.x, (xLow + xHigh) / 2);
        assert.equal(middles.w, (wLow + wHigh) / 2);
        assert.equal(points.x.length, 65);
        assert.equal(points.x[0], xLow);
        assert.equal(points.x.at(-1), xHigh);
        points.x.forEach((x, index) => assert.ok(Math.abs(chosen.curves.x[index] - truth(x, middles.w)) < 1e-9, `curve along x at ${x}`));
        points.w.forEach((w, index) => assert.ok(Math.abs(chosen.curves.w[index] - truth(middles.x, w)) < 1e-9, `curve along w at ${w}`));
        rows.forEach(([x, w, y], index) => assert.ok(Math.abs(chosen.fittedValues[index] - y) < 1e-9, `value at run ${index}`));
        const listed = output.candidates.filter((entry) => entry.heldOutPredictions);
        assert.ok(listed.every((entry) => entry.curves && entry.fittedValues?.length === 40), 'Every candidate with held-out predictions has its curves.');
        assert.ok(output.candidates.filter((entry) => !entry.heldOutPredictions).every((entry) => !entry.curves), 'The others do not.');
    }

    // An Arrhenius curve, k = A c exp(-E/T), no noise: ln k in 1/T and ln c, three coefficients. A form the person writes recovers A and E.
    const arrhenius = (T, c) => 2.5e3 * c * Math.exp(-4000 / T);
    {
        const random = generator(5);
        const rows = Array.from({ length: 44 }, () => {
            const T = 300 + 800 * random.uniform();
            const c = 0.5 + 1.5 * random.uniform();
            return [T, c, arrhenius(T, c)];
        });
        const form = { output: 'k', name: 'Arrhenius', mathJson: ['Multiply', 'A', 'c', ['Exp', ['Negate', ['Divide', 'E', 'T']]]],
            coefficients: [{ symbol: 'A', start: 1000, minimum: 0, maximum: 1e6 }, { symbol: 'E', start: 3000, minimum: 0, maximum: 1e5 }] };
        const { report } = await fit(['T', 'c', 'k'], rows, { inputs: ['T', 'c'], outputs: ['k'] });
        const [output] = report.outputs;
        assert.equal(output.preselected, 'logOutput:1:cross:T=inverse,c=log', JSON.stringify(output.candidates.slice(0, 3).map((entry) => [entry.id, entry.score, entry.coefficientCount])));
        const chosen = candidate(output, output.preselected);
        assert.equal(chosen.coefficientCount, 3);
        for (const [T, c] of [[300, 0.5], [700, 1.2], [1100, 2]]) {
            assert.ok(Math.abs(evaluate(chosen.mathJson, { T, c }) / arrhenius(T, c) - 1) < 1e-9, `Arrhenius at (${T}, ${c})`);
        }
        // With the form, which is exact with two coefficients, the form is preselected.
        const withForm = (await fit(['T', 'c', 'k'], rows, { inputs: ['T', 'c'], outputs: ['k'], forms: [form] })).report.outputs[0];
        assert.equal(withForm.preselected, 'form:Arrhenius');
        const written = candidate(withForm, 'form:Arrhenius');
        assert.ok(written.converged, written.terminationReason);
        const fitted = Object.fromEntries(written.coefficients.map((entry) => [entry.symbol, entry.value]));
        assert.ok(Math.abs(fitted.A / 2.5e3 - 1) < 1e-6 && Math.abs(fitted.E / 4000 - 1) < 1e-6, JSON.stringify(fitted));
        assert.ok(Math.abs(evaluate(written.mathJson, { T: 500, c: 1 }) / arrhenius(500, 1) - 1) < 1e-6);
        // A straight line through a curve that spans decades goes below zero inside the box: flagged.
        assert.ok(candidate(output, 'polynomial:1:cross:T=identity,c=identity').signChange, 'A line through the curve changes sign.');
        assert.ok(!chosen.signChange, 'The true form does not.');
    }

    // A form whose coefficients are far from 1 and far from each other's size, started at 1 as the dialog starts one: a reactivity
    // feedback a1 (T - 292.15) + a2 (T - 292.15)^2 over 293-1200 K, a1 near -1.5e-3, a2 near -9e-7, with noise given as each run's standard
    // deviation. Levenberg–Marquardt's damping counted a parameter's scale twice and stood still at the start (docs/proposals/fittedParts.md, As built).
    {
        const random = generator(3);
        const truth = (T) => -0.00147093 * (T - 292.15) - 8.8356e-7 * (T - 292.15) ** 2;
        const rows = Array.from({ length: 16 }, (_, index) => {
            const T = 293.15 + (1200 - 293.15) * (index + random.uniform()) / 16;
            return [T, truth(T) + 0.035 * random.normal(), 0.035];
        });
        const form = { name: 'feedback', mathJson: ['Add', ['Multiply', 'a_1', ['Add', 'T', -292.15]], ['Multiply', 'a_2', ['Power', ['Add', 'T', -292.15], 2]]],
            coefficients: [{ symbol: 'a_1', start: 1 }, { symbol: 'a_2', start: 1 }] };
        const output = (await fit(['T', 'rho', 'sigma'], rows, { inputs: ['T'], outputs: [{ key: 'rho', standardDeviation: 'sigma' }], maximumDegree: 3, forms: [form] })).report.outputs[0];
        const written = candidate(output, 'form:feedback');
        const fitted = Object.fromEntries(written.coefficients.map((entry) => [entry.symbol, entry]));
        assert.ok(Math.abs(fitted.a_1.value + 0.00147093) < 3 * fitted.a_1.standardError, JSON.stringify(fitted));
        assert.ok(Math.abs(fitted.a_2.value + 8.8356e-7) < 3 * fitted.a_2.standardError, JSON.stringify(fitted));
        assert.ok(written.score < 2, `The true form scores as its noise: ${written.score}`);
        // A form's curve is its equation, as the engine evaluates it.
        const fittedTruth = (T) => fitted.a_1.value * (T - 292.15) + fitted.a_2.value * (T - 292.15) ** 2;
        output.curve.points.T.forEach((T, index) => assert.ok(Math.abs(written.curves.T[index] - fittedTruth(T)) < 1e-12, `form curve at ${T}`));
    }

    // Noise of known size, given as each run's standard deviation: the true form is preselected in five seeds out of five, and its
    // coefficients are within three standard errors of the truth.
    let recovered = 0;
    for (const seed of [1, 2, 3, 4, 5]) {
        const random = generator(100 + seed);
        // A quadratic in one input; its coefficients in the scaled input z = (x - center) / halfRange, which the report gives.
        const quadratic = (x) => 2 + 0.5 * x + 1.5 * x * x;
        // 0.25% of the spread: at 1%, over 30 runs, exp(a + b ln x + c ln² x) fits as well as the noise allows too, and may be preselected.
        const sigma = 0.1;
        const rows = Array.from({ length: 30 }, (unused, index) => {
            const x = 0.5 + 4.5 * (index + random.uniform()) / 30;
            return [x, quadratic(x) + sigma * random.normal(), sigma];
        });
        const { report } = await fit(['x', 'y', 'ySd'], rows, { inputs: ['x'], outputs: [{ key: 'y', standardDeviation: 'ySd' }], seed });
        const [output] = report.outputs;
        assert.ok(output.weighted);
        assert.equal(output.preselected, 'polynomial:2:cross:x=identity', `seed ${seed}: ${JSON.stringify(output.candidates.slice(0, 4).map((entry) => [entry.id, entry.score, entry.coefficientCount]))}`);
        const chosen = candidate(output, output.preselected);
        const [{ center, halfRange }] = chosen.inputs;
        const expected = { 0: 2 + 0.5 * center + 1.5 * center * center, 1: (0.5 + 3 * center) * halfRange, 2: 1.5 * halfRange * halfRange };
        for (const coefficient of chosen.coefficients) {
            const power = coefficient.exponents.x ?? 0;
            assert.ok(Math.abs(coefficient.value - expected[power]) <= 3 * coefficient.standardError,
                `seed ${seed}, z^${power}: ${coefficient.value} ± ${coefficient.standardError}, truth ${expected[power]}`);
            recovered += 1;
        }
        // The Arrhenius curve with 2% noise on each run.
        const curve = Array.from({ length: 44 }, () => {
            const T = 300 + 800 * random.uniform();
            const c = 0.5 + 1.5 * random.uniform();
            const k = arrhenius(T, c);
            return [T, c, k * (1 + 0.02 * random.normal()), 0.02 * k];
        });
        const noisy = await fit(['T', 'c', 'k', 'kSd'], curve, { inputs: ['T', 'c'], outputs: [{ key: 'k', standardDeviation: 'kSd' }], seed });
        assert.equal(noisy.report.outputs[0].preselected, 'logOutput:1:cross:T=inverse,c=log', `seed ${seed}, Arrhenius with noise`);
        const line = candidate(noisy.report.outputs[0], 'logOutput:1:cross:T=inverse,c=log');
        const slope = line.coefficients.find((entry) => entry.exponents.T === 1 && !entry.exponents.c);
        // ln k = ln A + ln c - E/T: the coefficient of z_T = (1/T - center) / halfRange is -E halfRange.
        const E = -slope.value / line.inputs[0].halfRange;
        assert.ok(Math.abs(E - 4000) <= 3 * slope.standardError / line.inputs[0].halfRange, `seed ${seed}: E ${E}`);
    }

    // The same table and seed, the same report; an unknown column is refused by name.
    {
        const rows = Array.from({ length: 12 }, (unused, index) => [index, index * index]);
        const first = await fit(['x', 'y'], rows, { inputs: ['x'], outputs: ['y'], seed: 3 });
        const second = await fit(['x', 'y'], rows, { inputs: ['x'], outputs: ['y'], seed: 3 });
        assert.equal(first.text, second.text);
        count += 1;
        const samples = join(directory, `samples${count}.csv`);
        const configurationPath = join(directory, `fit${count}.json`);
        await writeFile(samples, 'x,y\n1,2\n2,3\n3,4\n4,5\n');
        await writeFile(configurationPath, JSON.stringify({ inputs: ['x'], outputs: ['z'] }));
        const refused = await execute(['fitTable', samples, '--configuration', configurationPath, '--report', join(directory, 'refused.json')]);
        assert.notEqual(refused.code, 0);
        assert.match(refused.diagnostics, /The samples table has no column z\./);
    }
    console.log(`fitTable: the true form preselected for a quadratic, an Arrhenius curve and both with noise in five seeds; ${recovered} coefficients within three standard errors; a written form fitted; sign changes flagged.`);
} finally {
    await rm(directory, { recursive: true, force: true });
}
