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
import { expandedMemberCount, packRelationshipArrays, storeAsRelationshipArray } from '../../src/relationshipArrays.mjs';
import {
    allToAllFireflies, conductionGroup, detachedFireflies, diffusionArray, disabledFireflies, perMemberFireflies, programArray, sparseFireflies, stirredProgram
} from '../fixtures/relationshipArrayModels.mjs';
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
        const simulate = async (fmiVersion, looped, document = eulerFireflies, startValues = {}) => {
            const { outputInterval } = document.runConfigurations.find((item) => item.id === document.activeRunConfigurationId) ?? document.runConfigurations[0];
            const fmu = join(directory, `fireflies${count++}.fmu`);
            await writeFile(fmu, await generateFmuPackage(stripEdgeGroups(document, { keepArrayIds: looped }), {
                modelName: 'arrayFireflies', fmiVersion, engineOptions: { applicationPath: root, resourcesPath: '', packaged: false }
            }));
            const driver = join(directory, `drive${count++}.py`);
            await writeFile(driver, `
import json
${fmpyPlatforms}
from fmpy import simulate_fmu
result = simulate_fmu(${JSON.stringify(fmu)}, start_time=0.0, stop_time=${targetTime}, output_interval=${outputInterval}, start_values=json.loads(${JSON.stringify(JSON.stringify(startValues))}))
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
        // An array of a list of pairs, its pairs a table in the FMU: as every member written out, and the engine's numbers, to the bit.
        const sparse = euler(sparseFireflies().arrayed);
        sparse.runConfigurations = sparse.runConfigurations.map((item) => ({ ...item, targetTime }));
        const sparseLooped = await simulate('2.0', true, sparse);
        assert.deepEqual(sparseLooped, await simulate('2.0', false, sparse), 'A list of pairs: the FMU written from the pattern differs from the expanded one.');
        const engineSparse = await engineRun(sparse, 'sparseEuler');
        assertNearEngine(sparseLooped, engineSparse, 'A list of pairs (FMU)');
        assert.ok(engineSparse.samples.every((sample) => {
            const row = sparseLooped.find((candidate) => Math.abs(candidate[0] - sample.time) < 1e-9);
            return row && sample.states.every((state, index) => row[index + 1] === state.value);
        }), 'A list of pairs: the FMU is not the engine\'s numbers to the bit.');
        lines.push('an FMU of a list of pairs = expanded and the engine\'s numbers, to the bit');
        // An array of equations in an FMU under each whole-model method: its tables declared once (they were twice, and the FMU did not
        // build), and the numbers of the FMU with every member written out, to the bit.
        for (const method of ['rungeKutta4', 'dormandPrince54', 'rodas4', 'bdf']) {
            const equations = structuredClone(conductionGroup().arrayed);
            equations.runConfigurations = equations.runConfigurations.map((item) => ({ ...item, method, targetTime }));
            assert.deepEqual(await simulate('2.0', true, equations), await simulate('2.0', false, equations), `An array of equations (FMU, ${method}): written from the pattern, the numbers differ.`);
        }
        lines.push('FMUs of an array of equations under Runge–Kutta 4, Adaptive, Stiff and BDF = expanded, to the bit');
        // Each member's own parameter an FMI variable, the array kept packed (decision 1a): the pulse strengths of each member's own (a
        // column) under Euler, and a conductance of each member's own (one value in the definition) under Euler, Adaptive and Stiff: the
        // same interface and numbers as the FMU with every member written out, to the bit, and a value a host sets for one member's
        // parameter reaching that member alone, as in the expanded FMU.
        const ownParameterCases = [
            ['pulse strengths of each member\'s own', euler(perMemberFireflies().arrayed), [undefined]],
            ['a conductance of each member\'s own', diffusionArray().arrayed, [undefined, 'dormandPrince54', 'rodas4']]
        ];
        for (const [name, base, methods] of ownParameterCases) {
            for (const method of methods) {
                const document = structuredClone(base);
                document.runConfigurations = document.runConfigurations.map((item) => ({ ...item, method, targetTime, ...(method ? {} : { tolerance: undefined }) }));
                const packedSource = describeFmu(stripEdgeGroups(document, { keepArrayIds: true }), 'arrayFireflies').source;
                assert.ok(loopsIn(packedSource) > 0, `${name} (${method ?? 'Euler'}): the FMU must write the array as loops.`);
                assert.doesNotMatch(packedSource, /written out one by one/, `${name} (${method ?? 'Euler'}): no member may be written out.`);
                assert.deepEqual(await simulate('2.0', true, document), await simulate('2.0', false, document), `${name} (${method ?? 'Euler'}): the packed FMU's numbers differ from the expanded one's.`);
                // A member's parameter from the middle of the list, by its name in the expanded FMU, set to another value (the last pair of
                // fireflies flashes together, so its pulse, which kicks only a firefly below 1, never applies).
                const variables = [...describeFmu(stripEdgeGroups(document), 'arrayFireflies').xml.matchAll(/<ScalarVariable name="([^"]+)"[^>]*causality="parameter"[^>]*>\s*<Real[^>]*start="([^"]+)"/g)];
                assert.ok(variables.length > 1, `${name}: each member's parameter must be a variable of its own.`);
                const [, variable, start] = variables[Math.floor(variables.length / 2)];
                const set = { [variable.replace(/&quot;/g, '"').replace(/&amp;/g, '&')]: Number(start) * 1.5 + 0.01 };
                const packedSet = await simulate('2.0', true, document, set);
                assert.deepEqual(packedSet, await simulate('2.0', false, document, set), `${name} (${method ?? 'Euler'}): a member's parameter set by the host does not reach the same member.`);
                assert.notDeepEqual(packedSet, await simulate('2.0', true, document), `${name} (${method ?? 'Euler'}): setting ${variable} changed nothing.`);
            }
        }
        lines.push(`FMUs keeping each member's own parameter as a variable, the array packed: ${ownParameterCases.map(([name, , methods]) => `${name} (${methods.map((method) => method ?? 'Euler').join(', ')})`).join('; ')} = expanded, to the bit, a member's parameter set by the host included`);
        // An array's program in an FMU: its instances in the FMU, its members' parameters FMI variables, the interface and numbers of the FMU
        // with every member written out, to the bit, a value a host sets for one member's parameter included.
        const programFmuCases = [
            ['a two-way program with memory, each member\'s conductance its own', programArray('cpp', stirredProgram('cpp'), { directionality: 'bidirectional', varied: true }).arrayed, [undefined]],
            ['a program with a clock, members left out and one with a seed of its own', programArray('cpp', stirredProgram('cpp', { clock: true }), {
                keep: (from, to) => !(from === 1 && to === 2) && !(from === 3 && to === 1), seeded: [2, 1]
            }).arrayed, [undefined, 'rodas4']]
        ];
        for (const [name, base, methods] of programFmuCases) {
            for (const method of methods) {
                const document = structuredClone(base);
                document.runConfigurations = document.runConfigurations.map((item) => ({ ...item, method, targetTime, ...(method ? { tolerance: { relative: 1e-6, absolute: 1e-9 } } : {}) }));
                const xml = (looped) => describeFmu(stripEdgeGroups(document, { keepArrayIds: looped }), 'arrayProgram').xml.replace(/(guid|instantiationToken)="[^"]*"/g, '');
                assert.equal(xml(true), xml(false), `${name} (${method ?? 'Euler'}): the FMU's interface differs from the expanded model's.`);
                assert.match(describeFmu(stripEdgeGroups(document, { keepArrayIds: true }), 'arrayProgram').source, /std::vector<ProgramInstance> provider\d+Instances/, `${name}: the FMU keeps no list of instances.`);
                assert.deepEqual(await simulate('2.0', true, document), await simulate('2.0', false, document), `${name} (${method ?? 'Euler'}): the packed FMU's numbers differ from the expanded one's.`);
                const variables = [...describeFmu(stripEdgeGroups(document), 'arrayProgram').xml.matchAll(/<ScalarVariable name="([^"]+)"[^>]*causality="parameter"[^>]*>\s*<Real[^>]*start="([^"]+)"/g)];
                const [, variable, start] = variables[Math.floor(variables.length / 2)];
                const set = { [variable.replace(/&quot;/g, '"').replace(/&amp;/g, '&')]: Number(start) * 1.5 + 0.01 };
                const packedSet = await simulate('2.0', true, document, set);
                assert.deepEqual(packedSet, await simulate('2.0', false, document, set), `${name} (${method ?? 'Euler'}): a member's parameter set by the host does not reach the same member.`);
                assert.notDeepEqual(packedSet, await simulate('2.0', true, document), `${name} (${method ?? 'Euler'}): setting ${variable} changed nothing.`);
            }
        }
        lines.push(`FMUs of an array's program: ${programFmuCases.map(([name, , methods]) => `${name} (${methods.map((method) => method ?? 'Euler').join(', ')})`).join('; ')} = expanded, interface and numbers, to the bit, a member's parameter set by the host included`);
    }

    // 4. Equation array with one-ended & two-ended Which conditions: Rec 20 deduplicates one-ended conditions per node (5 + 20 = 25
    // switching functions vs 40) across whole-model methods and matches expanded CSV byte-for-byte across all integrators.
    {
        const flat = structuredClone(conductionGroup().flat);
        flat.edgeGroups = [];
        flat.runConfigurations[0].targetTime = targetTime;
        flat.edges.forEach((edge) => {
            delete edge.groupId;
            const sBind = edge.equationModel.bindings.find((binding) => binding.nodeId === edge.source.nodeId);
            const tBind = edge.equationModel.bindings.find((binding) => binding.nodeId === edge.target.nodeId);
            edge.equation = `Which(${sBind.symbol} > 55, 0.1 * ${sBind.symbol}, 0) + Which(${sBind.symbol} > ${tBind.symbol}, 0.05, 0) + 0.02 * ${sBind.symbol}`;
            edge.equationModel.latex = edge.equation;
            edge.equationModel.mathJson = ['Add',
                ['Which', ['Greater', sBind.symbol, '55'], ['Multiply', '0.1', sBind.symbol], 'True', '0'],
                ['Which', ['Greater', sBind.symbol, tBind.symbol], '0.05', 'True', '0'],
                ['Multiply', '0.02', sBind.symbol]
            ];
        });
        const { arrayed: eqArrayed } = { arrayed: packRelationshipArrays((await import('../../src/relationshipArrays.mjs')).storeAsRelationshipArray(flat, flat.edges.map((e) => e.id), { id: 90000 }).document) };
        for (const method of ['dormandPrince54', 'rungeKutta4', 'rodas4', 'bdf', 'nodeByNode']) {
            const aDoc = structuredClone(eqArrayed);
            const fDoc = structuredClone(flat);
            for (const d of [aDoc, fDoc]) d.runConfigurations[0] = { ...d.runConfigurations[0], method: method === 'nodeByNode' ? undefined : method, tolerance: method === 'nodeByNode' ? undefined : { relative: 1e-10, absolute: 1e-12 } };
            for (const kind of ['cpp', 'python']) {
                const looped = exported(aDoc, kind, 'serial', true);
                const expanded = exported(fDoc, kind, 'serial', false);
                assert.equal(await run(looped, kind, 'serial'), await run(expanded, kind, 'serial'), `equation+Which (${method}, ${kind}): looped and expanded differ.`);
            }
        }
        lines.push('equation array with one-ended & two-ended Which conditions: Rec 20 C++ & Python = expanded byte for byte across all integrators');
    }

    // 5. Written from the packed array (stage 6 of docs/proposals/largerProjects.md): a list of pairs, detached members, a disabled node, an
    // array beside the model's own relationships into the same nodes, an array's equations reading the source alone or the target alone, and
    // the exact Jacobian of Rodas4 and BDF: the same CSV as every member written out, byte for byte, and no member made.
    {
        const withMethod = (document, method) => {
            const copy = structuredClone(document);
            const index = Math.max(0, copy.runConfigurations.findIndex((item) => item.id === copy.activeRunConfigurationId));
            copy.runConfigurations[index] = { ...copy.runConfigurations[index], method, tolerance: method === undefined ? undefined : { relative: 1e-9, absolute: 1e-11 }, targetTime };
            return copy;
        };
        const equations = (reads) => {
            const flat = structuredClone(conductionGroup().flat);
            flat.edgeGroups = [];
            flat.edges.forEach((edge) => {
                delete edge.groupId;
                const s = edge.equationModel.bindings.find((binding) => binding.nodeId === edge.source.nodeId).symbol;
                const t = edge.equationModel.bindings.find((binding) => binding.nodeId === edge.target.nodeId).symbol;
                const end = reads === 'source' ? s : t;
                const sign = reads === 'source' ? '' : '-';
                edge.equation = `Which(${end} > 55, ${sign}0.1 * ${end}, 0) ${reads === 'source' ? '+' : '-'} 0.02 * ${end}`;
                edge.equationModel.latex = edge.equation;
                edge.equationModel.mathJson = ['Add', ['Which', ['Greater', end, '55'], ['Multiply', `${sign}0.1`, end], 'True', '0'], ['Multiply', reads === 'source' ? '0.02' : '-0.02', end]];
            });
            return storeAsRelationshipArray(flat, flat.edges.map((edge) => edge.id), { id: 90000 }).document;
        };
        // A condition reading neither end, the time alone: in an array's equation (Which(t > 1, ...)) and in its resets' guard (... ∧ t > 0.5).
        const timeEquations = (() => {
            const flat = structuredClone(conductionGroup().flat);
            flat.edgeGroups = [];
            flat.edges.forEach((edge) => {
                delete edge.groupId;
                const t = edge.equationModel.bindings.find((binding) => binding.nodeId === edge.target.nodeId).symbol;
                edge.equationModel.bindings.push({ kind: 'time', symbol: 't' });
                edge.equation = edge.equationModel.latex = `\\begin{cases}-0.1\\,${t} & t > 1\\\\0 & \\text{otherwise}\\end{cases} - 0.02\\,${t}`;
                edge.equationModel.mathJson = ['Add', ['Which', ['Greater', 't', '1'], ['Multiply', '-0.1', t], 'True', '0'], ['Multiply', '-0.02', t]];
            });
            return storeAsRelationshipArray(flat, flat.edges.map((edge) => edge.id), { id: 90000 }).document;
        })();
        const timeGuardedFireflies = (() => {
            const flat = structuredClone(allToAllFireflies(6, targetTime).flat);
            for (const edge of flat.edges) {
                for (const reset of edge.resets ?? []) {
                    reset.bindings.push({ kind: 'time', symbol: 't' });
                    reset.when = { latex: `${reset.when.latex} \\land t > 0.5`, mathJson: [...reset.when.mathJson, ['Greater', 't', 0.5]] };
                }
            }
            return storeAsRelationshipArray(flat, flat.edges.map((edge) => edge.id), { id: 90000 }).document;
        })();
        // Every other relationship of three bodies diffusing stored as the array (its others detached), the rest, and a leak, the model's own.
        const mixed = (() => {
            const flat = structuredClone(diffusionArray().flat);
            const stored = flat.edges.filter((edge, index) => index % 2 === 0 || index === 1).map((edge) => edge.id);
            const leak = structuredClone(flat.edges[0]);
            leak.id = 5000;
            leak.parameters = leak.parameters.map((parameter) => ({ ...parameter, id: 5001, value: 0.05 }));
            leak.equationModel = { ...leak.equationModel, bindings: leak.equationModel.bindings.map((binding) => (binding.kind === 'parameter' ? { ...binding, parameterId: 5001 } : binding)) };
            flat.edges.unshift(leak);
            return storeAsRelationshipArray(flat, stored, { id: 90000 }).document;
        })();
        const cases = [
            ['a list of pairs', sparseFireflies().arrayed, [undefined, 'dormandPrince54']],
            ['detached members', detachedFireflies().arrayed, [undefined, 'dormandPrince54']],
            ['a disabled node', disabledFireflies().arrayed, [undefined, 'dormandPrince54']],
            ['an array beside the model\'s own relationships, its others detached', mixed, [undefined, 'dormandPrince54', 'rodas4', 'bdf']],
            ['equations reading the source alone', equations('source'), [undefined, 'rungeKutta4', 'rodas4', 'bdf']],
            ['equations reading the target alone', equations('target'), [undefined, 'dormandPrince54', 'rodas4', 'bdf']],
            ['an equation\'s condition reading the time alone', timeEquations, [undefined, 'dormandPrince54', 'rodas4']],
            ['resets guarded by the time alone', timeGuardedFireflies, [undefined, 'dormandPrince54']]
        ];
        for (const [name, document, methods] of cases) {
            for (const method of methods) {
                const model = withMethod(document, method);
                for (const [kind, parallelism] of [['cpp', 'serial'], ['python', 'serial']]) {
                    const before = expandedMemberCount();
                    const packed = exported(model, kind, parallelism, true);
                    assert.equal(expandedMemberCount() - before, 0, `${name} (${method ?? 'Euler'}, ${kind}): the export made members.`);
                    assert.equal(await run(packed, kind, parallelism), await run(exported(model, kind, parallelism, false), kind, parallelism), `${name} (${method ?? 'Euler'}, ${kind}): written from the pattern, the numbers differ.`);
                }
            }
        }
        // An FMU's interface: the same variables, names and value references, whatever the array, packed or expanded.
        let interfaces = 0;
        for (const [, document] of [...cases, ['the Firefly array', fireflies], ['per member', perMemberFireflies().arrayed], ['diffusion', diffusionArray().arrayed]]) {
            for (const method of [undefined, 'dormandPrince54']) {
                const model = withMethod(document, method);
                for (const fmiVersion of ['2.0', '3.0']) {
                    const xml = (looped) => {
                        try { return describeFmu(stripEdgeGroups(model, { keepArrayIds: looped }), 'model', { fmiVersion }).xml.replace(/(guid|instantiationToken)="[^"]*"/g, ''); } catch (error) { return `refused: ${error.message}`; }
                    };
                    assert.equal(xml(true), xml(false), `An FMU's interface differs from the expanded model's (${method ?? 'Euler'}, FMI ${fmiVersion}).`);
                    interfaces += 1;
                }
            }
        }
        lines.push(`${interfaces} FMU interfaces (modelDescription.xml) the expanded model's, variable for variable`);
        lines.push(`written from the packed array, no member made: ${cases.map(([name, , methods]) => `${name} (${methods.map((method) => method ?? 'Euler').join(', ')})`).join('; ')}: C++ and Python = every member written out, byte for byte`);
    }

    // 5b. An array's program (in the current format) written from the pattern: its code once, one instance a member, started, numbered,
    // seeded, advanced and ticked as the expanded model's relationships' are (a program with memory and a Random, started from its
    // instance's number and what it belongs to, with and without a clock), under Euler and the whole-model methods, a two-way array,
    // unordered pairs, members left out, and a member with a seed of its own written out among them: the same CSV as every member written
    // out, byte for byte, and no member made.
    {
        const programCases = [
            ['memory and a Random, each member\'s conductance its own', (kind) => programArray(kind, stirredProgram(kind), { varied: true }), [undefined, 'dormandPrince54']],
            ['a clock, two members left out and one with a seed of its own', (kind) => programArray(kind, stirredProgram(kind, { clock: true }), {
                keep: (from, to) => !(from === 1 && to === 2) && !(from === 3 && to === 1), seeded: [2, 1]
            }), [undefined, 'rodas4', 'bdf']],
            ['two-way', (kind) => programArray(kind, stirredProgram(kind), { directionality: 'bidirectional', varied: true }), [undefined, 'rungeKutta4']],
            ['unordered pairs', (kind) => programArray(kind, stirredProgram(kind, { clock: true }), { keep: (from, to) => from < to }), [undefined]]
        ];
        for (const [name, make, methods] of programCases) {
            for (const kind of ['cpp', 'python']) {
                const { arrayed } = make(kind);
                for (const method of methods) {
                    const model = structuredClone(arrayed);
                    model.runConfigurations = model.runConfigurations.map((item) => ({ ...item, method, targetTime, ...(method && method !== 'rungeKutta4' ? { tolerance: { relative: 1e-6, absolute: 1e-9 } } : {}) }));
                    const before = expandedMemberCount();
                    const packed = exported(model, kind, 'serial', true);
                    assert.equal(expandedMemberCount() - before, 0, `A program's array, ${name} (${method ?? 'Euler'}, ${kind}): the export made members.`);
                    assert.match(packed, kind === 'cpp' ? /std::vector<ProgramInstance> provider\d+Instances\(/ : /Instances = \[ProgramInstance\(/, `A program's array, ${name} (${method ?? 'Euler'}, ${kind}): no list of instances.`);
                    assert.equal(await run(packed, kind, 'serial'), await run(exported(model, kind, 'serial', false), kind, 'serial'), `A program's array, ${name} (${method ?? 'Euler'}, ${kind}): written from the pattern, the numbers differ.`);
                }
            }
        }
        lines.push(`an array's program written from the pattern, no member made: ${programCases.map(([name, , methods]) => `${name} (${methods.map((method) => method ?? 'Euler').join(', ')})`).join('; ')}: C++ and Python = every member written out, byte for byte`);
    }

    // 6. Size: the looped export of 100 fireflies against the expanded one.
    const hundred = allToAllFireflies(100, targetTime).arrayed;
    const sizes = ['cpp', 'python'].map((kind) => [kind, exported(hundred, kind, 'serial', false).length, exported(hundred, kind, 'serial', true).length]);
    for (const [kind, expanded, looped] of sizes) assert.ok(looped * 5 < expanded, `100 fireflies (${kind}): the looped export (${looped} bytes) is not much smaller than the expanded one (${expanded}).`);
    lines.push(`100 fireflies: ${sizes.map(([kind, expanded, looped]) => `${kind} ${(expanded / 1e6).toFixed(1)} MB expanded, ${(looped / 1e6).toFixed(2)} MB looped`).join('; ')}`);

    console.log(`✓ Relationship arrays as loops in code and FMU export: ${lines.join('; ')}.`);
} finally {
    await rm(directory, { recursive: true, force: true });
}
