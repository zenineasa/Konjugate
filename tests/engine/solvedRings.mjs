/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Contract for rings of settling Updates solved at once by Newton (docs/proposals/algebraicConstraints.md, Settled Updates solved by
// Newton, stage 6), through the engine's own run:
//   - a ring with a settled value that sweeping cannot reach (flow = 1.5 head + 1, head = flow: the sweep doubles away from it) is swept
//     to its limit and found as not settled; with numerics.settleRings "solve" on one of its nodes it is found at flow = head = -2 at every
//     sample, with no finding, and validation says the ring is solved at once (updatesRing, variant solved)
//   - a nonlinear ring (flow = cos(head), head = flow) solved at once lands on the sweep's settled value, x = cos x, to 1e-12
//   - a ring with no settled value (flow = head + 1, head = flow) solved at once is found as not settled, its matrix singular (variant
//     singular), and the run carries on
//   - a subsystem saying numerics.settleRings "solve" over settling nodes solves their ring, as the engine reads subsystems itself
//   - a file that solves a ring without "solvedSettlingRings" in its requires is warned of (requiresMissing, variant solvedSettlingRings);
//     with it, not; an unknown value of numerics.settleRings is refused (nodeUpdatesInvalid, variant settleRings)
//   - the run's result says how many rings it solved, its solves and their tries (solvedRings)

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { decodeValidationReport } from '../../src/reportProtocol.mjs';

function execute(executable, args) {
    return new Promise((resolve, reject) => {
        const child = spawn(executable, args, { stdio: ['ignore', 'ignore', 'ignore'] });
        child.once('error', reject);
        child.once('exit', resolve);
    });
}

const appearance = { type: 'primitive', shape: 'box', color: '#2f6970' };
// Pump's flow is set from Tank's head (flow = `toFlow`), and Tank's head from Pump's flow (head = flow), both nodes settling.
function ring(toFlow, { solve = false, requires = solve, limit, subsystem = false, toHead = 'flow' } = {}) {
    const state = (id, name, symbol) => ({ id, name, symbol, initialValue: 0, unit: '', kind: 'update' });
    const node = (id, name, states, x, own = {}) => ({ id, name, position: [x, 0, 0], appearance, sourceTerms: [], states, updates: 'settle',
        ...(limit ? { updatesLimit: limit } : {}), ...(subsystem ? { subsystemId: 7 } : {}), ...own });
    const edge = (id, name, from, to, symbol, readStateId, setStateId, mathJson) => ({
        id, name, directionality: 'directed', source: { nodeId: from }, target: { nodeId: to }, parameters: [],
        equationModel: {
            bindings: [{ symbol, kind: 'state', role: 'source', nodeId: from, stateId: readStateId }],
            outputs: [{ role: 'target', stateId: setStateId, mathJson, setsValue: true }]
        }
    });
    return {
        format: 'konjugate', version: 1, metadata: { units: 'SI' },
        ...(requires ? { requires: ['solvedSettlingRings'] } : {}),
        nodes: [
            node(1, 'Pump', [state(11, 'Flow', 'flow')], 0, solve && !subsystem ? { numerics: { settleRings: solve === true ? 'solve' : solve } } : {}),
            node(2, 'Tank', [state(21, 'Head', 'head')], 3)
        ],
        edges: [
            edge(5, 'Pump to Tank', 1, 2, 'flow', 11, 21, toHead),
            edge(6, 'Tank to Pump', 2, 1, 'head', 21, 11, toFlow)
        ],
        ...(subsystem ? { subsystems: [{ id: 7, name: 'Loop', parentSubsystemId: null, position: [0, 0, 0], updates: 'settle', ...(solve ? { numerics: { settleRings: 'solve' } } : {}) }] } : {})
    };
}

const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');
const directory = await mkdtemp(join(tmpdir(), 'konjugateSolvedRings-'));
async function validate(model, name, { invalid = false } = {}) {
    const inputPath = join(directory, `${name}.kjt`);
    const reportPath = join(directory, `${name}.report`);
    await writeFile(inputPath, await encodeProjectFile(JSON.stringify(model)));
    const code = await execute(executable, ['validate', inputPath, '--report', reportPath]);
    if (!invalid) assert.equal(code, 0);
    return { inputPath, report: decodeValidationReport(await readFile(reportPath)) };
}
// Validates `model`, runs it for 3 s in steps of 1 s, and returns its result.
async function run(model, name) {
    const { inputPath, report } = await validate(model, name);
    assert.equal(report.valid, true, JSON.stringify(report.issues));
    const outputPath = join(directory, `${name}.kjr`);
    const configurationPath = join(directory, `${name}.json`);
    await writeFile(configurationPath, JSON.stringify({ name, targetTime: 3, globalTimeStep: 1, outputInterval: 1 }));
    assert.equal(await execute(executable, ['run', inputPath, '--configuration', configurationPath, '--output', outputPath]), 0);
    return { ...decodeResultFile(await readFile(outputPath)), issues: report.issues };
}
const value = (sample, stateId) => sample.states.find((state) => state.stateId === stateId).value;
const linear = ['Add', ['Multiply', 1.5, 'head'], 1];

try {
    const swept = await run(ring(linear, { limit: 30 }), 'swept');
    assert.equal(swept.stabilityFindings.length, 1, 'Swept, a ring whose sweep runs away from its value is not settled.');
    assert.equal(swept.stabilityFindings[0].code, 'ringDidNotSettle');

    const solved = await run(ring(linear, { solve: true }), 'solved');
    for (const sample of solved.samples) {
        assert.ok(Math.abs(value(sample, 11) + 2) < 1e-12 && Math.abs(value(sample, 21) + 2) < 1e-12,
            `Solved at once, the ring is at its value (t=${sample.time}: flow=${value(sample, 11)}, head=${value(sample, 21)}).`);
    }
    assert.deepEqual(solved.stabilityFindings, [], 'A ring solved at once is not a finding.');
    const ringWarnings = solved.issues.filter((issue) => issue.code === 'updatesRing');
    assert.equal(ringWarnings.length, 1);
    assert.match(ringWarnings[0].message, /solve the ring at once/);
    assert.ok(ringWarnings[0].arguments.some((argument) => argument.name === 'variant' && argument.text === 'solved'), JSON.stringify(ringWarnings[0].arguments));
    assert.ok(!solved.issues.some((issue) => issue.code === 'requiresMissing'), 'A file saying solvedSettlingRings is not warned of.');
    const summary = solved.solvedRings;
    assert.ok(summary && summary.rings === 1 && summary.solves === 4 && summary.iterations >= 1, `The result says the rings solved: ${JSON.stringify(summary)}.`);

    const cosine = ['Cos', 'head'];
    const sweptCosine = await run(ring(cosine), 'sweptCosine');
    const solvedCosine = await run(ring(cosine, { solve: true }), 'solvedCosine');
    const fixedPoint = 0.7390851332151607;
    for (const [index, sample] of solvedCosine.samples.entries()) {
        assert.ok(Math.abs(value(sample, 11) - fixedPoint) < 1e-12, `cos ring solved at once: ${value(sample, 11)}.`);
        assert.ok(Math.abs(value(sample, 11) - value(sweptCosine.samples[index], 11)) < 1e-11, 'Solved and swept agree on a ring that settles.');
    }

    const singular = await run(ring(['Add', 'head', 1], { solve: true }), 'singular');
    assert.equal(singular.stabilityFindings.length, 1, 'A ring with no settled value, solved at once, is found as not settled.');
    const [finding] = singular.stabilityFindings;
    assert.equal(finding.code, 'ringDidNotSettle');
    assert.ok(finding.arguments.some((argument) => argument.name === 'variant' && argument.text === 'singular'), JSON.stringify(finding.arguments));
    assert.match(finding.message, /could not be solved/);

    // A ring whose Update leaves its domain (flow = sqrt(head - 2), head = 1 + 0 flow: sqrt of a negative at every try): a residual that
    // is not a number is never counted as solved (head settles while flow stays not a number), so the ring is a finding (or the run is
    // refused), not a silent pass. (Every Update's evaluation already refuses a value that is not a finite number, so the run stops.)
    {
        const model = ring(['Sqrt', ['Add', 'head', -2]], { solve: true, toHead: ['Add', 1, ['Multiply', 0, 'flow']] });
        const { inputPath, report: domainReport } = await validate(model, 'domain', { invalid: true });
        assert.equal(domainReport.valid, true, JSON.stringify(domainReport.issues));
        const outputPath = join(directory, 'domain.kjr');
        const configurationPath = join(directory, 'domain.json');
        await writeFile(configurationPath, JSON.stringify({ name: 'domain', targetTime: 3, globalTimeStep: 1, outputInterval: 1 }));
        const code = await execute(executable, ['run', inputPath, '--configuration', configurationPath, '--output', outputPath]);
        if (code === 0) {
            const domain = decodeResultFile(await readFile(outputPath));
            assert.ok(domain.stabilityFindings.some((entry) => entry.code === 'ringDidNotSettle'),
                `A ring outside its domain passed silently: ${JSON.stringify(domain.samples.map((sample) => [value(sample, 11), value(sample, 21)]))}, findings ${JSON.stringify(domain.stabilityFindings)}`);
        }
    }

    const bySubsystem = await run(ring(linear, { solve: true, subsystem: true }), 'subsystem');
    assert.ok(bySubsystem.samples.every((sample) => Math.abs(value(sample, 11) + 2) < 1e-12), 'A subsystem that solves its rings solves its nodes\' ring.');

    const unsaid = await validate(ring(linear, { solve: true, requires: false }), 'unsaid');
    const missing = unsaid.report.issues.filter((issue) => issue.code === 'requiresMissing');
    assert.equal(missing.length, 1, JSON.stringify(unsaid.report.issues));
    assert.match(missing[0].message, /solvedSettlingRings/);
    assert.ok(missing[0].arguments.some((argument) => argument.name === 'variant' && argument.text === 'solvedSettlingRings'));

    const wrong = await validate(ring(linear, { solve: 'sweep' }), 'wrong', { invalid: true });
    assert.equal(wrong.report.valid, false);
    assert.ok(wrong.report.issues.some((issue) => issue.code === 'nodeUpdatesInvalid' && issue.arguments.some((argument) => argument.name === 'variant' && argument.text === 'settleRings')),
        JSON.stringify(wrong.report.issues));
    console.log('Rings solved at once: found where sweeping runs away, equal to the sweep where it settles, singular rings found, by node or subsystem, said in the file.');
} finally {
    await rm(directory, { recursive: true, force: true });
}
