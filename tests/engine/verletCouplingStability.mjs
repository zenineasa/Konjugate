/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Verlet nodes coupled both ways (docs/proposals/extrapolatedCoupling.md, Verlet nodes), against the real engine: the check before a run
// (numericsVerletCoupling) and the run's own finding (duringRunVerletCouplingGrowth) on the study's model, graphSplit without its dampers
// with every node Verlet, whose energy the engine multiplies by 4.558 in 100 s at H = 2^-5; and the cases that must stay quiet: the same
// model under Runge–Kutta 4, a Verlet node on its own, Verlet driven one way by another node, Verlet reading only inputs (the time and a
// node with no rate), a Verlet node coupled to a damped node, and a weak coupling (energy x1.6 over 100 swings: under the twofold line).
//
// Usage: node tests/engine/verletCouplingStability.mjs <engine executable>

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { decodeValidationReport } from '../../src/reportProtocol.mjs';
import { buildSplit, constants } from '../../benchmarks/coupling/graphSplit/problem.mjs';
import { createModel, difference, negate, parameter, product, quotient, state, time } from '../../benchmarks/lib/project.mjs';

const executable = process.argv[2];
if (!executable) throw new Error('Usage: node tests/engine/verletCouplingStability.mjs <engine executable>');

function execute(args) {
    return new Promise((resolveExec, reject) => {
        const child = spawn(executable, args, { stdio: ['ignore', 'ignore', 'inherit'] });
        child.once('error', reject);
        child.once('exit', (code) => resolveExec(code));
    });
}

const directory = await mkdtemp(join(tmpdir(), 'konjugate-verlet-coupling-'));
let counter = 0;

async function validate(document) {
    const inputPath = join(directory, `validate${++counter}.kjt`);
    const reportPath = join(directory, `validate${counter}.bin`);
    await writeFile(inputPath, await encodeProjectFile(JSON.stringify(document)));
    const code = await execute(['validate', inputPath, '--report', reportPath]);
    assert.ok(code === 0 || code === 2, `validate exited with ${code}`);
    return decodeValidationReport(await readFile(reportPath)).issues;
}

async function run(document, targetTime) {
    const label = `run${++counter}`;
    const inputPath = join(directory, `${label}.kjt`);
    const configurationPath = join(directory, `${label}.config.json`);
    const outputPath = join(directory, `${label}.result.bin`);
    const configuration = document.runConfigurations[0];
    await writeFile(inputPath, await encodeProjectFile(JSON.stringify(document)));
    await writeFile(configurationPath, JSON.stringify({
        ...configuration, targetTime, outputInterval: targetTime / 4, pacing: { mode: 'fastest' },
        stabilityMonitoring: { nodeIds: document.nodes.map((node) => node.id) }
    }));
    const code = await execute(['run', inputPath, '--configuration', configurationPath, '--output', outputPath]);
    assert.equal(code, 0, 'the run completes');
    return decodeResultFile(await readFile(outputPath));
}

const withIntegration = (document, integration, substeps = 1) => {
    for (const node of document.nodes) node.numerics = { substepsPerGlobalStep: substeps, integration };
    return document;
};
const withStep = (document, globalTimeStep, extra = {}) => {
    Object.assign(document.runConfigurations[0], { globalTimeStep, outputInterval: globalTimeStep }, extra);
    return document;
};
const codes = (issues) => issues.map((issue) => issue.code);
const findingCodes = (result) => (result.stabilityFindings ?? []).map((finding) => finding.code);
const argument = (issue, name) => issue.arguments.find((item) => item.name === name);

// The study's model: graphSplit without its dampers to the ground, every node Verlet.
const undamped = () => buildSplit({ stiffness: constants.couplingStiffness, damping: 0, groundDamping: false });
const energyOf = (y) => constants.masses.reduce((sum, mass, index) => sum + 0.5 * mass.mass * y[2 * index + 1] ** 2 + 0.5 * mass.groundStiffness * y[2 * index] ** 2, 0)
    + 0.5 * constants.couplingStiffness * ((y[0] - y[2]) ** 2 + (y[2] - y[4]) ** 2);

// A row of oscillators built to order: each { verlet, damping } a mass of 1 kg on a ground spring of 4 N/m (velocity Verlet: its speed
// listed first; or semi-implicit Euler with a damper to the ground); couplings [from, to, stiffness] each a spring force on `to` read
// from `from`; drive: a node whose speed also follows sin(t); constantNode: a node with a state nothing changes, read by node 0.
function oscillators({ nodes, couplings = [], drive = null, constantNode = false }) {
    const model = createModel('Verlet coupling check');
    const built = nodes.map((spec, index) => {
        const node = model.node(`Oscillator ${index + 1}`, { position: [index * 3, 0, 0], states: [['v', 'Velocity', 0, 'm/s'], ['x', 'Displacement', index === 0 ? 1 : 0.2, 'm']] });
        model.sourceTerm(node, 'x', 'v', { v: state(node, 'v') });
        if (spec.damping) {
            model.sourceTerm(node, 'v', negate(['Add', product('k', 'x'), product('c', 'v')]), { k: parameter('Stiffness', 4, 'N/m'), x: state(node, 'x'), c: parameter('Damping', spec.damping, 'N s/m'), v: state(node, 'v') });
        } else {
            model.sourceTerm(node, 'v', negate(product('k', 'x')), { k: parameter('Stiffness', 4, 'N/m'), x: state(node, 'x') });
        }
        if (drive === index) model.sourceTerm(node, 'v', ['Sin', 't'], { t: time });
        return node;
    });
    for (const [from, to, stiffness] of couplings) {
        model.edge(`Spring from ${from + 1} on ${to + 1}`, built[from], built[to], 'v', product('kc', difference('other', 'own')), {
            kc: parameter('Coupling stiffness', stiffness, 'N/m'), other: state(built[from], 'x'), own: state(built[to], 'x')
        });
    }
    if (constantNode) {
        const source = model.node('Set point', { position: [0, 3, 0], states: [['u', 'Set point', 0.5, 'm']] });
        model.edge('Pull to the set point', source, built[0], 'v', product('kc', difference('target', 'own')), {
            kc: parameter('Pull', 2, 'N/m'), target: state(source, 'u'), own: state(built[0], 'x')
        });
    }
    const document = model.document({ runConfiguration: { name: 'Check', globalTimeStep: 2 ** -5, outputInterval: 2 ** -5 } });
    document.nodes.forEach((node, index) => {
        const spec = nodes[index];
        if (spec) node.numerics = { substepsPerGlobalStep: 1, integration: spec.verlet ? 'verlet' : 'semiImplicit' };
    });
    return document;
}

try {
    // 1. The study's model warns before the run, on its first Verlet node, naming the two it is coupled to, and says how fast.
    {
        const { document } = undamped();
        withStep(withIntegration(document, 'verlet'), 2 ** -5);
        const issues = await validate(document);
        const warnings = issues.filter((issue) => issue.code === 'numericsVerletCoupling');
        assert.equal(warnings.length, 1, `one warning for the three coupled nodes: ${JSON.stringify(codes(issues))}`);
        const [warning] = warnings;
        assert.equal(warning.severity, 'warning');
        assert.equal(warning.location.entityId, String(document.nodes[0].id), 'on the first Verlet node');
        assert.equal(warning.location.field, 'numerics');
        assert.equal(argument(warning, 'nodesCount').number, 2);
        assert.match(warning.message, /coupled both ways to Mass 2 and Mass 3\./);
        assert.match(warning.message, /Runge–Kutta 4/);
        // Over 100 swings of the growing mode (about 3.2 s each) the energy grows several hundred thousand times: e^(2 · 3.35e-4 · steps).
        const growth = argument(warning, 'growth').number;
        const seconds = argument(warning, 'seconds').number;
        assert.ok(seconds > 100 && seconds < 1000, `100 swings: ${seconds} s`);
        assert.ok(growth > 10, `the energy grows: ${growth}`);
        assert.equal(argument(warning, 'huge').text, String(growth >= 1e6));
        // Whatever the substeps.
        withIntegration(document, 'verlet', 16);
        assert.ok(codes(await validate(document)).includes('numericsVerletCoupling'), '16 substeps change nothing');
    }

    // 2. Run, the engine gains the study's energy (x4.558 in 100 s) and says so once, on the same node, with the growth it saw.
    {
        const { document, ids } = undamped();
        withStep(withIntegration(document, 'verlet'), 2 ** -5);
        const result = await run(document, 100);
        const last = result.samples.at(-1).states;
        const values = ids.map((id) => last.find((item) => item.stateId === id).value);
        const first = result.samples[0].states;
        const initial = ids.map((id) => first.find((item) => item.stateId === id).value);
        assert.ok(Math.abs(energyOf(values) / energyOf(initial) - 4.558) < 0.01, `the study's energy growth: ${energyOf(values) / energyOf(initial)}`);
        const findings = (result.stabilityFindings ?? []).filter((finding) => finding.code === 'duringRunVerletCouplingGrowth');
        assert.equal(findings.length, 1, `found once: ${JSON.stringify(findingCodes(result))}`);
        assert.equal(Number(findings[0].nodeId), document.nodes[0].id);
        assert.ok(findings[0].globalTime > 0 && findings[0].globalTime < 100);
        const growth = findings[0].arguments.find((item) => item.name === 'growth').number;
        assert.ok(growth >= 2, `the energy had at least doubled: ${growth}`);
    }

    // 3. Under Runge–Kutta 4 the nodes are stepped together: no warning, no finding.
    {
        const { document } = undamped();
        withStep(withIntegration(document, 'verlet'), 2 ** -5, { method: 'rungeKutta4' });
        assert.ok(!codes(await validate(document)).includes('numericsVerletCoupling'));
        assert.ok(!findingCodes(await run(document, 100)).includes('duringRunVerletCouplingGrowth'));
    }

    // 4. The quiet cases, before the run and through one.
    const quiet = {
        'a Verlet node on its own': oscillators({ nodes: [{ verlet: true }] }),
        'two Verlet nodes not coupled': oscillators({ nodes: [{ verlet: true }, { verlet: true }] }),
        'Verlet driven one way by another Verlet node': oscillators({ nodes: [{ verlet: true }, { verlet: true }], couplings: [[0, 1, 2]] }),
        'Verlet reading only inputs (the time and a set point)': oscillators({ nodes: [{ verlet: true }], drive: 0, constantNode: true }),
        'Verlet coupled both ways to a damped node': oscillators({ nodes: [{ verlet: true }, { damping: 2 }], couplings: [[0, 1, 2], [1, 0, 2]] }),
        'Verlet coupled weakly': oscillators({ nodes: [{ verlet: true }, { verlet: true }], couplings: [[0, 1, 0.1], [1, 0, 0.1]] })
    };
    for (const [name, document] of Object.entries(quiet)) {
        const issues = await validate(document);
        assert.ok(!issues.some((issue) => issue.severity === 'error'), `${name}: valid: ${JSON.stringify(issues)}`);
        assert.ok(!codes(issues).includes('numericsVerletCoupling'), `${name}: no warning`);
        const result = await run(document, 200);
        assert.ok(!findingCodes(result).includes('duringRunVerletCouplingGrowth'), `${name}: no finding`);
    }

    // 5. The same two Verlet nodes coupled both ways, strongly, do warn: the quiet ones above are quiet for their structure, not by chance.
    {
        const document = oscillators({ nodes: [{ verlet: true }, { verlet: true }], couplings: [[0, 1, 2], [1, 0, 2]] });
        assert.ok(codes(await validate(document)).includes('numericsVerletCoupling'), 'two Verlet nodes coupled both ways warn');
        assert.ok(findingCodes(await run(document, 400)).includes('duringRunVerletCouplingGrowth'), 'and their run finds it');
    }
    console.log('Verlet coupling stability checks passed.');
} finally {
    await rm(directory, { recursive: true, force: true });
}
