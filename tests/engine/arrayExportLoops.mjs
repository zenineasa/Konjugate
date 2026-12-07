/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Contract (docs/proposals/largerProjects.md, recommendation 8; docs/relationshipArrays.md, Code and FMU export): code export (C++ and Python)
// and FMU export write a relationship array's members as loops over compact tables (src/arrayLoops.mjs), giving exactly the numbers the same
// model's export with every member written out gives:
//   - the Firefly array (pulses at crossings, Dormand–Prince with event location) and a relationship group of equations stored as an array:
//     C++ (serial and std::thread) and Python run to the same CSV, byte for byte, looped or expanded; the Firefly's within 1e-6 of the engine;
//   - FMI 2.0 and 3.0 FMUs of the Firefly array (under Euler, node by node: an FMU writes resets only so), read by FMPy: looped equal to
//     expanded and FMI 3.0 equal to FMI 2.0, to the bit, and within 1e-6 of the engine;
//   - a member unlike the others (its pulse strength written with a minus sign) is written out on its own, said in a comment, to the same numbers;
//   - the looped export is far smaller than the expanded one.
// Needs a C++ compiler and Python; the FMU part needs FMPy (skipped, said, without it). Every bundled example's export staying byte for byte as
// it was is proved by comparing with the previous version (tests/arrayLoops.test.mjs proves the loop form itself).
//
//   node tests/engine/arrayExportLoops.mjs <konjugateEngine>

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { generateStandaloneProgram } from '../../src/codeExport.mjs';
import { stripEdgeGroups } from '../../src/edgeGroups.mjs';
import { describeFmu, generateFmuPackage } from '../../src/fmiExport.mjs';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { packRelationshipArrays } from '../../src/relationshipArrays.mjs';
import { allToAllFireflies, conductionGroup, perMemberFireflies } from '../fixtures/relationshipArrayModels.mjs';
import { fmpyPlatforms } from './fixtures/fmuFidelityFixture.mjs';

const root = join(import.meta.dirname, '..', '..');
const executable = process.argv[2] ?? join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
const cxx = process.env.CXX || 'c++';
const python = process.env.PYTHON || 'python3';
const targetTime = 2;
const tolerance = 1e-6;

function execute(command, args) {
    return new Promise((resolve) => {
        const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk) => { stdout += chunk; });
        child.stderr.on('data', (chunk) => { stderr += chunk; });
        child.on('error', (error) => resolve({ code: -1, stdout, stderr: String(error) }));
        child.on('close', (code) => resolve({ code, stdout, stderr }));
    });
}

const euler = (document) => {
    const copy = structuredClone(document);
    for (const configuration of copy.runConfigurations ?? []) {
        for (const key of ['method', 'tolerance', 'stepsPerGlobalStep', 'jacobian']) delete configuration[key];
    }
    return copy;
};
const exported = (document, kind, parallelism, looped) => generateStandaloneProgram(stripEdgeGroups(document, { keepArrayIds: looped }), kind, { parallelism });
const loopsIn = (source) => (source.match(/Relationship array \d+: \d+ members/g) ?? []).length;

const directory = await mkdtemp(join(tmpdir(), 'konjugate-array-export-loops-'));
let count = 0;
try {
    // The CSV an export writes, run to targetTime.
    const run = async (source, kind, parallelism) => {
        const base = join(directory, `program${count++}`);
        const output = `${base}.csv`;
        if (kind === 'cpp') {
            await writeFile(`${base}.cpp`, source);
            const compile = await execute(cxx, [...(parallelism === 'stdThread' ? ['-pthread'] : []), '-std=c++20', '-O2', `${base}.cpp`, '-o', base]);
            assert.equal(compile.code, 0, `The exported C++ (${parallelism}) must compile: ${compile.stderr.slice(0, 2000)}`);
            const ran = await execute(base, ['--target-time', String(targetTime), '--output', output]);
            assert.equal(ran.code, 0, `The exported C++ (${parallelism}) must run: ${ran.stderr.slice(0, 2000)}`);
        } else {
            await writeFile(`${base}.py`, source);
            const ran = await execute(python, [`${base}.py`, '--target-time', String(targetTime), '--output', output]);
            assert.equal(ran.code, 0, `The exported Python must run: ${ran.stderr.slice(0, 2000)}`);
        }
        return readFile(output, 'utf8');
    };
    const engineRun = async (document, label) => {
        const input = join(directory, `${label}.kjt`);
        const configuration = join(directory, `${label}.json`);
        const result = join(directory, `${label}.bin`);
        const active = (document.runConfigurations ?? []).find((item) => item.id === document.activeRunConfigurationId) ?? document.runConfigurations?.[0] ?? {};
        // The array as a file holds it, which the engine expands itself (docs/relationshipArrays.md).
        await writeFile(input, await encodeProjectFile(JSON.stringify(packRelationshipArrays(document))));
        await writeFile(configuration, JSON.stringify({ ...active, name: label, targetTime }));
        const ran = await execute(executable, ['run', input, '--configuration', configuration, '--output', result]);
        assert.equal(ran.code, 0, `The engine must run ${label}: ${ran.stderr.slice(0, 2000)}`);
        return decodeResultFile(await readFile(result));
    };
    const rowsOf = (csv) => csv.trim().split('\n').slice(1).map((line) => line.split(',').map(Number));
    // Every sample of the engine's within the tolerance of the export's row at its time, every state.
    const assertNearEngine = (rows, engine, label) => {
        let compared = 0;
        for (const sample of engine.samples) {
            const row = rows.find((candidate) => Math.abs(candidate[0] - sample.time) < 1e-9);
            assert.ok(row, `${label}: no row at ${sample.time} s.`);
            sample.states.forEach((state, index) => {
                const value = row[index + 1];
                assert.ok(Math.abs(value - state.value) <= tolerance + tolerance * Math.abs(state.value), `${label}: ${value} against the engine's ${state.value} at ${sample.time} s.`);
                compared += 1;
            });
        }
        assert.ok(compared > engine.samples.length, `${label}: nothing compared.`);
        return compared;
    };
    const lines = [];

    // 1. The Firefly array and an array of equations: looped and expanded run to the same CSV, byte for byte, in each language.
    const fireflies = allToAllFireflies(10, targetTime).arrayed;
    const models = [
        ['the Firefly array', fireflies],
        ['an array of equations', conductionGroup().arrayed],
        ['an array of equations under Euler', euler(conductionGroup().arrayed)]
    ];
    for (const [name, document] of models) {
        for (const [kind, parallelism] of [['cpp', 'serial'], ['cpp', 'stdThread'], ['python', 'serial']]) {
            const looped = exported(document, kind, parallelism, true);
            const expanded = exported(document, kind, parallelism, false);
            assert.ok(loopsIn(looped) > 0 && loopsIn(expanded) === 0, `${name} (${kind}, ${parallelism}): the array must be written as loops, and only when asked.`);
            assert.equal(await run(looped, kind, parallelism), await run(expanded, kind, parallelism), `${name} (${kind}, ${parallelism}): looped and expanded differ.`);
        }
        lines.push(`${name}: C++ serial and std::thread and Python looped = expanded, byte for byte`);
    }
    const engineFireflies = await engineRun(fireflies, 'fireflies');
    const fireflyCompared = assertNearEngine(rowsOf(await run(exported(fireflies, 'cpp', 'serial', true), 'cpp', 'serial')), engineFireflies, 'Firefly array (C++)')
        + assertNearEngine(rowsOf(await run(exported(fireflies, 'python', 'serial', true), 'python', 'serial')), engineFireflies, 'Firefly array (Python)');
    lines.push(`the Firefly array within ${tolerance} of the engine (${fireflyCompared} values)`);

    // 2. A member unlike the others is written out on its own, said in a comment, to the same numbers.
    // The app holds an array unpacked, each member an edge with its own values (src/relationshipArrays.mjs): the first member's pulse strength
    // made negative, which its code writes with a minus sign where the others have none.
    const unlike = structuredClone(perMemberFireflies().arrayed);
    const member = unlike.edges.find((edge) => edge.arrayId != null && (edge.parameters ?? []).some((parameter) => parameter.symbol === 'epsilon'));
    const strength = member.parameters.find((parameter) => parameter.symbol === 'epsilon');
    strength.value = -Math.abs(Number(strength.value)) - 0.01;
    const unlikeLooped = exported(unlike, 'cpp', 'serial', true);
    assert.match(unlikeLooped, /written out one by one/, 'A member unlike the others must be written out on its own, saying so.');
    assert.ok(loopsIn(unlikeLooped) > 0, 'The other members must still be loops.');
    assert.equal(await run(unlikeLooped, 'cpp', 'serial'), await run(exported(unlike, 'cpp', 'serial', false), 'cpp', 'serial'), 'A member written out on its own changed the numbers.');
    lines.push('a member unlike the others written out on its own, the same numbers');

    // 3. FMUs of the Firefly array under Euler: looped = expanded, FMI 3.0 = FMI 2.0, to the bit, and near the engine.
    if ((await execute(python, ['-c', 'import fmpy'])).code !== 0) {
        console.log('  (skipping the FMU part: fmpy not importable -- pip install fmpy)');
    } else {
        const eulerFireflies = euler(fireflies);
        const configuration = eulerFireflies.runConfigurations.find((item) => item.id === eulerFireflies.activeRunConfigurationId) ?? eulerFireflies.runConfigurations[0];
        const simulate = async (fmiVersion, looped) => {
            const fmu = join(directory, `fireflies${count++}.fmu`);
            await writeFile(fmu, await generateFmuPackage(stripEdgeGroups(eulerFireflies, { keepArrayIds: looped }), {
                modelName: 'arrayFireflies', fmiVersion, engineOptions: { applicationPath: root, resourcesPath: '', packaged: false }
            }));
            const driver = join(directory, `drive${count++}.py`);
            await writeFile(driver, `
import json
${fmpyPlatforms}
from fmpy import simulate_fmu
result = simulate_fmu(${JSON.stringify(fmu)}, start_time=0.0, stop_time=${targetTime}, output_interval=${configuration.outputInterval})
print(json.dumps([[float(value) for value in row] for row in result]))
`, 'utf8');
            const ran = await execute(python, [driver]);
            assert.equal(ran.code, 0, `FMPy must simulate the FMI ${fmiVersion} FMU: ${ran.stderr.slice(0, 2000)}`);
            return JSON.parse(ran.stdout.trim().split('\n').at(-1));
        };
        assert.ok(loopsIn(describeFmu(stripEdgeGroups(eulerFireflies, { keepArrayIds: true }), 'arrayFireflies').source) > 0, 'The FMU\'s source must write the array as loops.');
        assert.equal(loopsIn(describeFmu(stripEdgeGroups(eulerFireflies), 'arrayFireflies').source), 0, 'The expanded FMU\'s source must have no loops.');
        const looped2 = await simulate('2.0', true);
        assert.deepEqual(looped2, await simulate('2.0', false), 'FMI 2.0: the looped FMU differs from the expanded one.');
        const looped3 = await simulate('3.0', true);
        assert.deepEqual(looped3, await simulate('3.0', false), 'FMI 3.0: the looped FMU differs from the expanded one.');
        assert.deepEqual(looped3, looped2, 'The FMI 3.0 FMU differs from the FMI 2.0 one.');
        const engineEuler = await engineRun(eulerFireflies, 'firefliesEuler');
        const fmuCompared = assertNearEngine(looped2, engineEuler, 'Firefly array (FMU)');
        const bitForBit = engineEuler.samples.every((sample) => {
            const row = looped2.find((candidate) => Math.abs(candidate[0] - sample.time) < 1e-9);
            return row && sample.states.every((state, index) => row[index + 1] === state.value);
        });
        lines.push(`FMI 2.0 and 3.0 FMUs looped = expanded and 3.0 = 2.0, to the bit, ${bitForBit ? 'and the engine\'s numbers to the bit' : `within ${tolerance} of the engine`} (${fmuCompared} values)`);
    }

    // 4. Size: the looped export of 100 fireflies against the expanded one.
    const hundred = allToAllFireflies(100, targetTime).arrayed;
    const sizes = ['cpp', 'python'].map((kind) => [kind, exported(hundred, kind, 'serial', false).length, exported(hundred, kind, 'serial', true).length]);
    for (const [kind, expanded, looped] of sizes) assert.ok(looped * 5 < expanded, `100 fireflies (${kind}): the looped export (${looped} bytes) is not much smaller than the expanded one (${expanded}).`);
    lines.push(`100 fireflies: ${sizes.map(([kind, expanded, looped]) => `${kind} ${(expanded / 1e6).toFixed(1)} MB expanded, ${(looped / 1e6).toFixed(2)} MB looped`).join('; ')}`);

    console.log(`✓ Relationship arrays as loops in code and FMU export: ${lines.join('; ')}.`);
} finally {
    await rm(directory, { recursive: true, force: true });
}
