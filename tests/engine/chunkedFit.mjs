/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A fit reads a model written in chunks (form 3) chunk by chunk (docs/proposals/largerProjects.md, recommendation 10): no trial holds the
// whole model's tree or expands its arrays; each trial's values are written into the chunk holding them, an array member's into its array's
// perMember column. The fit must be the fit of the same model written whole (form 1), which expands its arrays as before: every trial, value
// and number of the report the same, but the time it took. Shown for a shared parameter and an array definition's parameter tuned for every
// member (a column made, and a column there already), a node's own part's parameter and a state's initial value, with the CSV's columns
// matched to states and with an objective; by BOBYQA and by Levenberg–Marquardt on exact gradients. Given the engine from before chunks too,
// form 1's fit must be that engine's, number for number.
//   node tests/engine/chunkedFit.mjs <konjugateEngine> [<engine from before chunks>]

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodeProjectBundle, encodeProjectFile } from '../../src/projectFile.mjs';
import { packRelationshipArrays } from '../../src/relationshipArrays.mjs';
import { decodeFittingReport } from '../../src/reportProtocol.mjs';
import { allToAllFireflies, diffusionArray, perMemberFireflies } from '../fixtures/relationshipArrayModels.mjs';

const [executable, olderEngine] = process.argv.slice(2);
if (!executable) throw new Error('Pass the konjugateEngine executable path.');

function execute(engine, args) {
    return new Promise((resolve, reject) => {
        const child = spawn(engine, args, { stdio: ['ignore', 'ignore', 'pipe'] });
        let diagnostics = '';
        child.stderr.on('data', (chunk) => { diagnostics += chunk; });
        child.once('error', reject);
        child.once('exit', (code) => resolve({ code, diagnostics }));
    });
}

const form3Limits = { indented: 80, compact: 80, chunkBytes: 256, chunkSize: 1 };
const tuning = (minimum, maximum) => ({ minimum, maximum });
// Eleven readings over a second, from a few values repeated.
const measured = (column, values) => `time,${column}\n${Array.from({ length: 11 }, (unused, index) => `${index / 10},${values[index % values.length]}`).join('\n')}\n`;

const cases = [];
{
    // Every member's own pulse strength tuned, from a column there already, and the leak shared by every firefly.
    const document = packRelationshipArrays(perMemberFireflies().arrayed);
    document.relationshipArrays[0].definition.parameters[0].tuning = tuning(0, 0.5);
    document.sharedParameters.find((parameter) => parameter.symbol === 'leak').tuning = tuning(0.2, 3);
    cases.push({ name: 'a column of member values and a shared parameter', document, csv: measured('x', [0.3, 0.55, 0.8, 0.2, 0.45]), args: ['--max-iterations', '60'] });
}
{
    // The definition's pulse strength tuned for every member (a column made by the first trial), a node's own part's leak, and a state's
    // initial value.
    const document = packRelationshipArrays(allToAllFireflies(4, 1).arrayed);
    const [parameter] = document.relationshipArrays[0].definition.parameters;
    delete parameter.sharedParameterId;
    parameter.value = 0.1;
    parameter.tuning = tuning(0, 0.5);
    const leak = document.nodes[2].sourceTerms[0].parameters.find((entry) => entry.symbol === 'leak');
    delete leak.sharedParameterId;
    leak.tuning = tuning(0.2, 3);
    document.nodes[3].states[0].tuning = tuning(0, 0.9);
    cases.push({ name: 'a definition\'s parameter, a node\'s own part and a state', document, csv: measured('x', [0.28, 0.6, 0.9, 0.3, 0.5]), args: ['--max-iterations', '60'] });
}
{
    // Three bodies' conductances, the array's own parameter tuned for every member, and a body's starting temperature: Levenberg–Marquardt
    // on exact gradients, the members' sensitivities among them.
    const document = packRelationshipArrays(diffusionArray(0.2).arrayed);
    document.relationshipArrays[0].definition.parameters[0].tuning = tuning(0.01, 2);
    document.nodes[1].states[0].tuning = tuning(10, 40);
    const csv = `time,temperature\n${Array.from({ length: 11 }, (unused, index) => `${index / 10},${(40 - 9 * index / 10 + 0.4 * Math.sin(index)).toFixed(3)}`).join('\n')}\n`;
    cases.push({ name: 'an array\'s parameter by exact gradients', document, csv, args: ['--backend', 'konjugate-levenberg-marquardt', '--max-iterations', '15'], exact: true });
}
{
    // The tank calibration example, as it ships, against its own measurements.
    const { content } = await decodeProjectBundle(await readFile(new URL('../../examples/tankCalibration.kjt', import.meta.url)));
    cases.push({ name: 'the tank calibration example', document: JSON.parse(content), csv: await readFile(new URL('../../examples/tankCalibrationMeasured.csv', import.meta.url), 'utf8'), args: [] });
}
{
    // An objective in place of the CSV's columns, with a limit: the firefly array's pulse strength maximising one firefly's excitation.
    const document = packRelationshipArrays(allToAllFireflies(4, 1).arrayed);
    document.sharedParameters.find((parameter) => parameter.symbol === 'epsilon').tuning = tuning(0, 0.6);
    const objective = { expression: 'final(x)', direction: 'maximise', targetTime: 1, timeStep: 0.01, variables: [{ name: 'x', kind: 'state', id: document.nodes[1].states[0].id }] };
    cases.push({ name: 'an objective', document, csv: '', objective, args: ['--max-iterations', '20'] });
}

// The report but the time the search took.
const comparable = (report) => {
    const { elapsedSeconds: unusedSeconds, ...rest } = report;
    return rest;
};

const directory = await mkdtemp(join(tmpdir(), 'konjugateChunkedFit-'));
try {
    let index = 0;
    for (const { name, document, csv, objective, args, exact } of cases) {
        const base = join(directory, `case${index++}`);
        await writeFile(`${base}.csv`, csv);
        const extra = [...args];
        if (objective) {
            await writeFile(`${base}.objective.json`, JSON.stringify(objective));
            extra.push('--objective-file', `${base}.objective.json`);
        }
        const fit = async (engine, label, encoded) => {
            await writeFile(`${base}.${label}.kjt`, encoded);
            const { code, diagnostics } = await execute(engine, ['fit', `${base}.${label}.kjt`, `${base}.csv`, '--report', `${base}.${label}.report`, ...extra]);
            assert.ok(code === 0 || code === 1, `${name}, ${label}: the fit failed (${code}): ${diagnostics}`);
            return comparable(decodeFittingReport(await readFile(`${base}.${label}.report`)));
        };
        const whole = await fit(executable, 'form1', await encodeProjectFile(structuredClone(document)));
        const form3 = await encodeProjectFile(structuredClone(document), { formLimits: form3Limits });
        const header = JSON.parse(form3.subarray(10, 10 + form3.readUInt32BE(6)).toString('utf8'));
        assert.ok(header.modelChunks.filter((chunk) => chunk.kind === 'nodes').length >= 3, `${name}: form 3 must hold its nodes in several chunks`);
        const chunked = await fit(executable, 'form3', form3);
        assert.ok(Number(whole.evaluations) > 3 && whole.iterations.length > 1, `${name}: the fit must try several values`);
        assert.deepEqual(chunked, whole, `${name}: the fit of form 3 is not the fit of form 1`);
        if (olderEngine) {
            const before = await fit(olderEngine, 'before', await encodeProjectFile(structuredClone(document)));
            assert.deepEqual(whole, before, `${name}: the fit of form 1 is not the engine before chunks'`);
        }
        if (exact) assert.equal(`${whole.gradient} ${whole.gradientExactParameters}`, `exact ${whole.finalParameters.length}`, `${name}: every parameter's gradient must be exact`);
        if (exact) {
            // The gradient a fit would take, worked out exactly and by differences, its probes side by side reading the chunks from
            // several threads: the same JSON, byte for byte.
            const checks = [];
            for (const [engine, label] of [[executable, 'form1'], [executable, 'form3'], ...(olderEngine ? [[olderEngine, 'before']] : [])]) {
                const { code, diagnostics } = await execute(engine, ['fit', `${base}.${label}.kjt`, `${base}.csv`, '--report', `${base}.${label}.check`, '--gradient', 'check']);
                assert.equal(code, 0, `${name}, ${label}: the gradient check failed: ${diagnostics}`);
                checks.push(await readFile(`${base}.${label}.check`, 'utf8'));
            }
            assert.ok(JSON.parse(checks[0]).exact.every(Boolean), `${name}: every gradient must be exact`);
            for (const check of checks) assert.equal(check, checks[0], `${name}: the gradient check differs between forms or engines`);
        }
        console.log(`✓ ${name}: form 3's fit is form 1's${olderEngine ? ', and the engine before chunks\'' : ''}, ${whole.finalParameters.length} parameters, ${whole.evaluations} trials`);
    }
} finally {
    await rm(directory, { recursive: true, force: true });
}
