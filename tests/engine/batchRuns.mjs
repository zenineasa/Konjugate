/* Copyright © 2027 Zenin Easa Panthakkalakath */

// Batch runs (docs/proposals/engineCommandLine.md, stage 7; docs/engineCli.md, "Batch runs: `batch` and `batch-merge`"):
//   - the same seed gives the same Latin hypercube in the engine (`designPoints`, and a batch's parameters.csv) as src/fittedSampling.mjs's
//     samplingPoints, corners first, for every count, number of inputs and seed tried;
//   - a table of 100 rows gives each row the CSV 100 separate `run --output-csv` calls give projects with those values set, to the byte, and
//     summary.csv the last value, minimum, maximum and mean of those CSVs; the same for every kind of value a column sets (a relationship's
//     parameter, a start value, a source term's and a condition's parameter, a shared parameter, a relationship array's parameter, on its
//     definition and in a column of its members);
//   - --jobs 8 gives the bytes --jobs 1 gives, and rows run in processes of their own give them too, a project with programs and one with an
//     FMU among them;
//   - four slices partition the rows exactly, and merged give the bytes one unsliced batch gives;
//   - a failing row is recorded with its code and the others finish; a process that ends during a row leaves that row failed and the rest run;
//   - a batch stopped part way (killed) and run again runs only the rows not yet there and ends with the bytes of one that was not stopped,
//     and a finished batch run again runs nothing;
//   - refusals with their codes, and the usage naming the command as it was started.
//
//   node tests/engine/batchRuns.mjs <konjugateEngine>

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { samplingPoints } from '../../src/fittedSampling.mjs';
import { decodeProjectBundle, encodeProjectFile } from '../../src/projectFile.mjs';
import { storeAsRelationshipArray } from '../../src/relationshipArrays.mjs';
import { fireflySynchronyProject } from '../../scripts/generateFireflySynchronyExample.mjs';
import { diffusionArray } from '../fixtures/relationshipArrayModels.mjs';

const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');
const root = fileURLToPath(new URL('../../', import.meta.url));
const directory = await mkdtemp(join(tmpdir(), 'konjugateBatch-'));
const folderArguments = ['--library', join(directory, 'library'), '--toolchains', join(directory, 'toolchains'), '--cache', join(directory, 'cache')];
await mkdir(join(directory, 'library'), { recursive: true });
// This computer's compiler and Python for the programs, so no toolchain is unpacked (tests/engine/portableCommandLine.mjs does the same).
const settingsPath = join(directory, 'toolchains.json');
await writeFile(settingsPath, JSON.stringify({ version: 1, cpp: { compilerPath: '', choice: 'computer' }, python: { interpreterPath: '', use: 'computer' }, executionMode: '' }));

function engine(args, { environment = {}, argv0 = undefined, onSpawn = null } = {}) {
    return new Promise((resolve, reject) => {
        const env = { ...process.env, KONJUGATE_PROVIDER_SETTINGS: settingsPath };
        for (const key of ['KONJUGATE_PASSWORD', 'KONJUGATE_BATCH_PROCESSES', 'KONJUGATE_BATCH_TEST_END_AT_ROW', 'KONJUGATE_BATCH_TEST_END_AFTER_ROW']) delete env[key];
        Object.assign(env, environment);
        for (const [key, value] of Object.entries(environment)) if (value === undefined) delete env[key];
        const child = spawn(executable, args, { env, ...(argv0 ? { argv0 } : {}), stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk) => { stdout += chunk; });
        child.stderr.on('data', (chunk) => { stderr += chunk; });
        child.on('error', reject);
        child.on('close', (code, signal) => resolve({ code, signal, stdout, stderr }));
        onSpawn?.(child);
    });
}

const batch = (project, extra) => engine(['batch', project, ...extra, ...folderArguments]);

// Every file of a batch folder, by its path in the folder.
async function folderBytes(folder) {
    const files = {};
    const walk = async (at, prefix) => {
        for (const entry of (await readdir(at, { withFileTypes: true })).sort((left, right) => left.name.localeCompare(right.name))) {
            if (entry.isDirectory()) await walk(join(at, entry.name), `${prefix}${entry.name}/`);
            else files[`${prefix}${entry.name}`] = await readFile(join(at, entry.name), 'latin1');
        }
    };
    await walk(folder, '');
    return files;
}

function assertSameFolders(left, right, message) {
    assert.deepEqual(Object.keys(right), Object.keys(left), `${message}: the same files`);
    for (const name of Object.keys(left)) assert.equal(right[name], left[name], `${message}: ${name}`);
}

const rowName = (row, total) => `row-${String(row).padStart(String(total).length, '0')}`;
const csvLines = (text) => text.trimEnd().split('\n');
const thermal = join(root, 'examples', 'thermalEquilibrium.kjt');
const thermalDocument = JSON.parse((await decodeProjectBundle(await readFile(thermal))).content);

// A project with values set as a person would set them in the app, written to a file of its own, and its `run --output-csv`.
async function separateRun(document, name, extra = []) {
    const project = join(directory, `${name}.kjt`);
    const csv = join(directory, `${name}.csv`);
    await writeFile(project, await encodeProjectFile(JSON.stringify(document, null, 4)));
    const result = await engine(['run', project, '--output-csv', csv, ...extra, ...folderArguments]);
    assert.equal(result.code, 0, result.stderr);
    return readFile(csv, 'latin1');
}

// ---- The same Latin hypercube as src/fittedSampling.mjs ----------------------------------------------------------------------------------
{
    const rangesOf = (dimensions) => Array.from({ length: dimensions }, (unused, index) => ({ key: `Part ${index}.p${index}`, minimum: -3.5 + index * 1.25, maximum: 7.125 + index * index / 3 }));
    const cases = [];
    for (const dimensions of [0, 1, 2, 3, 5, 10, 20, 21]) {
        for (const count of [1, 3, 4, 7, 8, 16, 17, 33, 100, 257]) cases.push({ dimensions, count, seed: 7 });
    }
    for (const seed of ['0', '1', '-1', '4294967297', '2.7', '-2.7', '123456789', '1e12', '3e-7', '9007199254740993']) cases.push({ dimensions: 3, count: 40, seed });
    for (const [index, { dimensions, count, seed }] of cases.entries()) {
        const ranges = rangesOf(dimensions);
        const rangesPath = join(directory, `ranges${index}.json`);
        await writeFile(rangesPath, JSON.stringify(ranges));
        const result = await engine(['designPoints', '--ranges', rangesPath, '--samples', String(count), '--seed', String(seed)]);
        assert.equal(result.code, 0, result.stderr);
        assert.deepEqual(JSON.parse(result.stdout), samplingPoints({ ranges, count, seed: Number(seed) }), `${dimensions} inputs, ${count} runs, seed ${seed}`);
    }
    console.log(`designPoints: ${cases.length} designs the same as src/fittedSampling.mjs's, number for number.`);
}

// ---- 100 rows, each the CSV of a separate run ------------------------------------------------------------------------------------------
const tableRows = Array.from({ length: 100 }, (unused, index) => [10 + index * 0.93, 300 + ((index * 37) % 100) + 0.1, 280 + (index % 7) * 1.5]);
const tablePath = join(directory, 'table.csv');
await writeFile(tablePath, `Conduction.conductance,Hot body.temperature,"Cold body.Temperature"\r\n${tableRows.map((row) => row.join(',')).join('\r\n')}\r\n`);
const summary = 'Hot body.temperature, max(Cold body.temperature), min(Hot body.Temperature), mean(Cold body.temperature), last(Hot body.temperature)';
const thermalArguments = ['--parameters', tablePath, '--target-time', '10', '--summary', summary];
const serial = join(directory, 'serial');
{
    const result = await batch(thermal, [...thermalArguments, '--output-dir', serial, '--jobs', '1']);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /0 already there, 100 to run on 1 job\./);
    const summaryLines = csvLines(await readFile(join(serial, 'summary.csv'), 'utf8'));
    assert.equal(summaryLines[0], 'row,Conduction.conductance,Hot body.temperature,Cold body.Temperature,status,code,Hot body.temperature,max(Cold body.temperature),min(Hot body.Temperature),mean(Cold body.temperature),last(Hot body.temperature)');
    assert.equal(summaryLines.length, 101);
    const parameterLines = csvLines(await readFile(join(serial, 'parameters.csv'), 'utf8'));
    assert.equal(parameterLines[0], 'row,Conduction.conductance,Hot body.temperature,Cold body.Temperature');
    for (const [index, values] of tableRows.entries()) {
        const row = index + 1;
        assert.equal(parameterLines[row], `${row},${values.map(String).join(',')}`);
        const document = structuredClone(thermalDocument);
        document.edges.find((edge) => edge.name === 'Conduction').parameters.find((parameter) => parameter.symbol === 'conductance').value = values[0];
        document.nodes.find((node) => node.name === 'Hot body').states[0].initialValue = values[1];
        document.nodes.find((node) => node.name === 'Cold body').states[0].initialValue = values[2];
        const expected = await separateRun(document, `thermal${row}`, ['--target-time', '10']);
        const got = await readFile(join(serial, 'runs', `${rowName(row, 100)}.csv`), 'latin1');
        assert.equal(got, expected, `row ${row}: the CSV of a separate run`);
        // The summary from that CSV: the hot body is column 1, the cold body column 2.
        const samples = csvLines(expected).slice(1).map((line) => line.split(',').map(Number));
        const hot = samples.map((sample) => sample[1]);
        const cold = samples.map((sample) => sample[2]);
        const mean = cold.reduce((sum, value) => sum + value, 0) / cold.length;
        assert.equal(summaryLines[row], `${row},${values.map(String).join(',')},ok,,${[hot.at(-1), Math.max(...cold), Math.min(...hot), mean, hot.at(-1)].map(String).join(',')}`, `row ${row}'s summary`);
    }
    const record = JSON.parse(await readFile(join(serial, 'batch.json'), 'utf8'));
    assert.equal(record.rows, 100);
    assert.equal(record.succeeded, 100);
    assert.equal(record.failed, 0);
    assert.equal(record.slice, undefined);
    assert.deepEqual(record.columns, ['Conduction.conductance', 'Hot body.temperature', 'Cold body.Temperature']);
    assert.equal(record.project.file, 'thermalEquilibrium.kjt');
    assert.equal(record.table.kind, 'parameters');
    assert.equal(record.runs.length, 100);
    assert.deepEqual(record.runs[0], { row: 1, status: 'ok', file: 'runs/row-001.csv' });
    console.log('batch: 100 rows, each the CSV of a separate run to the byte, and the summary of those CSVs.');
}

// ---- Every kind of value a column sets ---------------------------------------------------------------------------------------------------
{
    const kinds = [];
    // A node's source term's and condition's parameters, and a start value.
    const pendulum = join(root, 'examples', 'cartesianPendulum.kjt');
    const pendulumDocument = JSON.parse((await decodeProjectBundle(await readFile(pendulum))).content);
    const termNode = pendulumDocument.nodes.find((node) => (node.sourceTerms ?? []).some((term) => term.parameters?.length && !term.parameters[0].sharedParameterId));
    const term = termNode.sourceTerms.find((candidate) => candidate.parameters?.length && !candidate.parameters[0].sharedParameterId);
    const conditionNode = pendulumDocument.nodes.find((node) => (node.conditions ?? []).some((condition) => condition.parameters?.length));
    const condition = conditionNode.conditions.find((candidate) => candidate.parameters?.length);
    kinds.push({
        name: 'term and condition parameters', project: pendulum, document: pendulumDocument,
        columns: [`${termNode.name}.${term.parameters[0].symbol}`, `${conditionNode.name}.${condition.parameters[0].symbol}`],
        rows: [[term.parameters[0].value * 1.1, condition.parameters[0].value], [term.parameters[0].value * 0.9, condition.parameters[0].value * 1.05]],
        // Every source term and condition of the node with a parameter of that symbol: the node's one parameter, which each keeps (the bob's
        // length is in two of its terms and in its condition).
        set: (document, [first, second]) => {
            const setAll = (nodeId, symbol, value) => {
                const node = document.nodes.find((candidate) => candidate.id === nodeId);
                for (const part of [...(node.sourceTerms ?? []), ...(node.conditions ?? [])]) {
                    for (const parameter of part.parameters ?? []) if (parameter.symbol === symbol) parameter.value = value;
                }
            };
            setAll(termNode.id, term.parameters[0].symbol, first);
            setAll(conditionNode.id, condition.parameters[0].symbol, second);
        }
    });
    // A shared parameter, by its name.
    const tank = join(root, 'examples', 'tankCalibration.kjt');
    const tankDocument = JSON.parse((await decodeProjectBundle(await readFile(tank))).content);
    const shared = tankDocument.sharedParameters[0];
    kinds.push({
        name: 'a shared parameter', project: tank, document: tankDocument, columns: [shared.name], rows: [[shared.value * 0.5], [shared.value * 2]], targetTime: '28800',
        set: (document, [value]) => { document.sharedParameters[0].value = value; }
    });
    // A relationship array's parameter, the definition's.
    const diffusion = diffusionArray(0.2).arrayed;
    const diffusionProject = join(directory, 'diffusion.kjt');
    await writeFile(diffusionProject, await encodeProjectFile(JSON.stringify(diffusion)));
    kinds.push({ name: 'a relationship array\'s parameter', project: diffusionProject, columns: ['Diffusion.k'], rows: [[0.35], [0.05]], make: ([value]) => diffusionArray(value).arrayed });
    // A relationship array whose members each have their own value: every member given the row's.
    const fireflies = (values) => {
        const flat = fireflySynchronyProject({ count: 6, runs: [{ id: 5, name: 'Short', globalTimeStep: 0.01, outputInterval: 0.01, targetTime: 2, method: 'dormandPrince54', tolerance: { relative: 1e-10, absolute: 1e-12 } }] });
        flat.edges.forEach((edge, index) => {
            delete edge.parameters[0].sharedParameterId;
            edge.parameters[0].value = values ? values : Number((0.04 + 0.007 * index).toFixed(3));
        });
        return storeAsRelationshipArray(flat, flat.edges.map((edge) => edge.id), { id: 90000 }).document;
    };
    const perMember = fireflies(null);
    assert.ok(perMember.relationshipArrays[0].perMember?.parameters?.epsilon, 'the fireflies keep a value per member');
    const perMemberProject = join(directory, 'perMember.kjt');
    await writeFile(perMemberProject, await encodeProjectFile(JSON.stringify(perMember)));
    kinds.push({ name: 'a relationship array\'s parameter, a value per member', project: perMemberProject, columns: [`${perMember.relationshipArrays[0].name}.epsilon`], rows: [[0.09], [0.12]], make: ([value]) => fireflies(value) });
    for (const [kindIndex, kind] of kinds.entries()) {
        const table = join(directory, `kind${kindIndex}.csv`);
        await writeFile(table, `${kind.columns.join(',')}\n${kind.rows.map((row) => row.join(',')).join('\n')}\n`);
        const output = join(directory, `kind${kindIndex}`);
        const timing = kind.targetTime ? ['--target-time', kind.targetTime] : [];
        const result = await batch(kind.project, ['--parameters', table, '--output-dir', output, ...timing]);
        assert.equal(result.code, 0, `${kind.name}: ${result.stderr}`);
        for (const [index, row] of kind.rows.entries()) {
            let document;
            if (kind.make) {
                document = kind.make(row);
            } else {
                document = structuredClone(kind.document);
                kind.set(document, row);
            }
            const expected = await separateRun(document, `kind${kindIndex}-${index}`, timing);
            assert.equal(await readFile(join(output, 'runs', `${rowName(index + 1, kind.rows.length)}.csv`), 'latin1'), expected, `${kind.name}, row ${index + 1}`);
        }
    }
    console.log(`batch: ${kinds.length} kinds of value set as a separate run sets them, to the byte.`);
}

// ---- Jobs, processes and slices give the same bytes ----------------------------------------------------------------------------------------
const serialBytes = await folderBytes(serial);
{
    const parallel = join(directory, 'parallel');
    const result = await batch(thermal, [...thermalArguments, '--output-dir', parallel, '--jobs', '8']);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /100 to run on 8 jobs\./);
    assertSameFolders(serialBytes, await folderBytes(parallel), '--jobs 8');

    const processes = join(directory, 'processes');
    const inProcesses = await engine(['batch', thermal, ...thermalArguments, '--output-dir', processes, '--jobs', '4', ...folderArguments], { environment: { KONJUGATE_BATCH_PROCESSES: '1' } });
    assert.equal(inProcesses.code, 0, inProcesses.stderr);
    assert.match(inProcesses.stdout, /100 to run on 4 processes\./);
    assertSameFolders(serialBytes, await folderBytes(processes), 'rows in processes of their own');

    const slices = [];
    for (let index = 1; index <= 4; ++index) {
        const slice = join(directory, `slice${index}`);
        const sliced = await batch(thermal, [...thermalArguments, '--output-dir', slice, '--slice', `${index}/4`, '--jobs', '2']);
        assert.equal(sliced.code, 0, sliced.stderr);
        const record = JSON.parse(await readFile(join(slice, 'batch.json'), 'utf8'));
        assert.deepEqual(record.slice, { index, count: 4 });
        assert.deepEqual(record.runs.map((run) => run.row), Array.from({ length: 25 }, (unused, place) => index + 4 * place), `slice ${index}/4 runs rows ${index}, ${index + 4}, …`);
        slices.push(slice);
    }
    const rows = (await Promise.all(slices.map(async (slice) => (await readdir(join(slice, 'runs'))).filter((name) => name.endsWith('.json'))))).flat();
    assert.equal(rows.length, 100);
    assert.equal(new Set(rows).size, 100, 'the slices share no row and leave none out');
    const merged = join(directory, 'merged');
    const merging = await engine(['batch-merge', ...slices, '--output-dir', merged]);
    assert.equal(merging.code, 0, merging.stderr);
    assert.match(merging.stdout, /Merged 4 folders into .*: 100 ok, 0 failed, 0 of 100 rows missing\./);
    assertSameFolders(serialBytes, await folderBytes(merged), 'four slices merged');

    // Three slices merged are a batch with rows missing, which a batch into the merged folder completes.
    const partial = join(directory, 'partial');
    const incomplete = await engine(['batch-merge', ...slices.slice(0, 3), '--output-dir', partial]);
    assert.equal(incomplete.code, 1);
    assert.match(incomplete.stderr, /^BATCH_INCOMPLETE: 25 of 100 rows are in none of the folders/m);
    const completed = await batch(thermal, [...thermalArguments, '--output-dir', partial]);
    assert.equal(completed.code, 0, completed.stderr);
    assert.match(completed.stdout, /75 already there, 25 to run/);
    assertSameFolders(serialBytes, await folderBytes(partial), 'three slices merged and completed');

    // Programs (a C++ and a Python program), whose rows run in processes of their own: --jobs 3 gives --jobs 1's bytes.
    const programs = join(root, 'tests', 'engine', 'fixtures', 'engineArchivePrograms.kjt');
    const programTable = join(directory, 'programs.csv');
    await writeFile(programTable, `Node A.x,Program 20.drive\n${Array.from({ length: 6 }, (unused, index) => `${index * 0.5},${2 + index}`).join('\n')}\n`);
    const programArguments = ['--parameters', programTable, '--summary', 'Program 20.heat,max(Program 30.cold)'];
    const programsSerial = await batch(programs, [...programArguments, '--output-dir', join(directory, 'programs1'), '--jobs', '1']);
    assert.equal(programsSerial.code, 0, programsSerial.stderr);
    const programsParallel = await batch(programs, [...programArguments, '--output-dir', join(directory, 'programs3'), '--jobs', '3']);
    assert.equal(programsParallel.code, 0, programsParallel.stderr);
    assert.match(programsParallel.stdout, /6 to run on 3 processes\./);
    assertSameFolders(await folderBytes(join(directory, 'programs1')), await folderBytes(join(directory, 'programs3')), 'programs, --jobs 3');
    assert.deepEqual(csvLines(await readFile(join(directory, 'programs3', 'summary.csv'), 'utf8')).slice(1).map((line) => line.split(',')[3]), Array(6).fill('ok'));

    // A project that keeps its FMU (built from its sources where it has no binary for this computer), whose rows run in processes too.
    const heatedRoom = join(root, 'examples', 'pidController', 'HeatedRoomPid.kjt');
    const heatedTable = join(directory, 'heatedRoom.csv');
    await writeFile(heatedTable, 'Wanted temperature\n293\n296\n299\n');
    const heatedArguments = ['--parameters', heatedTable, '--build-fmus', '--summary', 'max(Room.temperature)'];
    const heatedSerial = await batch(heatedRoom, [...heatedArguments, '--output-dir', join(directory, 'heated1'), '--jobs', '1']);
    assert.equal(heatedSerial.code, 0, heatedSerial.stderr);
    const heatedParallel = await batch(heatedRoom, [...heatedArguments, '--output-dir', join(directory, 'heated3'), '--jobs', '3']);
    assert.equal(heatedParallel.code, 0, heatedParallel.stderr);
    assert.match(heatedParallel.stdout, /3 to run on 3 processes\./);
    assertSameFolders(await folderBytes(join(directory, 'heated1')), await folderBytes(join(directory, 'heated3')), 'an FMU project, --jobs 3');
    assert.deepEqual(csvLines(await readFile(join(directory, 'heated3', 'summary.csv'), 'utf8')).slice(1).map((line) => line.split(',')[2]), Array(3).fill('ok'));
    console.log('batch: --jobs 8, rows in processes, four slices merged, and a program project and an FMU project on three processes give the same bytes.');
}

// ---- Failures, a process that ends, a stop and a rerun ----------------------------------------------------------------------------------
{
    const failing = join(directory, 'failing.csv');
    await writeFile(failing, 'Conduction.conductance,Hot body.temperature\n50,350\n1e9,350\n-5,350\n50,1e308\n20,310\n');
    const output = join(directory, 'failing');
    const result = await batch(thermal, ['--parameters', failing, '--target-time', '10', '--output-dir', output, '--summary', 'Hot body.temperature', '--jobs', '2']);
    assert.equal(result.code, 1, 'a batch with a failed row exits 1');
    assert.match(result.stdout, /Row 2 of 5: failed, ENGINE_FAILURE: A contribution task produced a non-finite derivative\./);
    const lines = csvLines(await readFile(join(output, 'summary.csv'), 'utf8'));
    assert.deepEqual(lines.map((line) => line.split(',').slice(0, 5).join(',')), ['row,Conduction.conductance,Hot body.temperature,status,code', '1,50,350,ok,', '2,1000000000,350,failed,ENGINE_FAILURE',
        '3,-5,350,ok,', '4,50,1e+308,failed,ENGINE_FAILURE', '5,20,310,ok,']);
    assert.equal(lines[2].split(',')[5], '', 'a failed row has no summary values');
    const record = JSON.parse(await readFile(join(output, 'batch.json'), 'utf8'));
    assert.equal(record.failed, 2);
    assert.deepEqual(record.runs[1], { row: 2, status: 'failed', code: 'ENGINE_FAILURE', message: 'A contribution task produced a non-finite derivative.', failureCode: 'contributionNonFinite' });
    assert.ok(!existsSync(join(output, 'runs', 'row-2.csv')));
    // Run again: the failed rows are recorded, so nothing runs.
    const again = await batch(thermal, ['--parameters', failing, '--target-time', '10', '--output-dir', output, '--summary', 'Hot body.temperature']);
    assert.equal(again.code, 1);
    assert.match(again.stdout, /5 already there, 0 to run\./);

    // A process that ends during row 3: that row is failed, and another process runs the rest.
    const ended = join(directory, 'ended');
    const ending = await engine(['batch', thermal, ...thermalArguments, '--output-dir', ended, '--jobs', '3', ...folderArguments], { environment: { KONJUGATE_BATCH_PROCESSES: '1', KONJUGATE_BATCH_TEST_END_AT_ROW: '3' } });
    assert.equal(ending.code, 1, ending.stderr);
    const endedRecord = JSON.parse(await readFile(join(ended, 'batch.json'), 'utf8'));
    assert.equal(endedRecord.succeeded, 99);
    assert.equal(endedRecord.runs[2].code, 'RUN_CRASHED');
    assert.match(endedRecord.runs[2].message, /^The process running this row ended before it finished/);
    for (const row of [1, 2, 4, 50, 100]) {
        const name = `runs/${rowName(row, 100)}.csv`;
        assert.equal((await folderBytes(ended))[name], serialBytes[name], `row ${row} after a process ended`);
    }
    // A process that ended under a row says nothing about the row: a merge takes the row from a folder where it ran (in either order, and
    // into a folder holding the crash), and the batch run again into its folder runs it, and only it.
    const crashedCopy = join(directory, 'endedCopy');
    await cp(ended, crashedCopy, { recursive: true });
    for (const [folders, name] of [[[crashedCopy, serial], 'crashFirst'], [[serial, crashedCopy], 'crashLast']]) {
        const merged = await engine(['batch-merge', ...folders, '--output-dir', join(directory, name)]);
        assert.equal(merged.code, 0, `${name}: ${merged.stderr}`);
        assertSameFolders(serialBytes, await folderBytes(join(directory, name)), `a merge of a crashed row and the same row run (${name})`);
    }
    const intoCrash = join(directory, 'intoCrash');
    await cp(ended, intoCrash, { recursive: true });
    const mergedInto = await engine(['batch-merge', serial, '--output-dir', intoCrash]);
    assert.equal(mergedInto.code, 0, mergedInto.stderr);
    assertSameFolders(serialBytes, await folderBytes(intoCrash), 'a merge into a folder holding the crashed row');
    const rerunCrashed = await batch(thermal, [...thermalArguments, '--output-dir', ended, '--jobs', '2']);
    assert.equal(rerunCrashed.code, 0, rerunCrashed.stderr);
    assert.match(rerunCrashed.stdout, /99 already there, 1 to run/);
    assertSameFolders(serialBytes, await folderBytes(ended), 'the crashed row run again');
    // A process that ends after writing its row's files, before it answers: its row is kept, and the next row it would have been handed
    // runs in a new process, never taken for crashed.
    const afterWrite = join(directory, 'endedAfterWrite');
    const endingAfter = await engine(['batch', thermal, ...thermalArguments, '--output-dir', afterWrite, '--jobs', '3', ...folderArguments],
        { environment: { KONJUGATE_BATCH_PROCESSES: '1', KONJUGATE_BATCH_TEST_END_AFTER_ROW: '3' } });
    assert.equal(endingAfter.code, 0, endingAfter.stdout + endingAfter.stderr);
    assertSameFolders(serialBytes, await folderBytes(afterWrite), 'a process that ended after writing its row');
    console.log('batch: failed rows recorded with their codes while the others finish, a process that ended fails only its row, and that row is run again or merged from where it ran.');
}

// ---- A configuration file is part of the batch -------------------------------------------------------------------------------------------
{
    const configuration = join(directory, 'configuration.json');
    await writeFile(configuration, JSON.stringify({ name: 'File', globalTimeStep: 0.01, outputInterval: 1, targetTime: 3 }));
    const table = join(directory, 'fourRows.csv');
    await writeFile(table, 'Conduction.conductance\n10\n20\n30\n40\n');
    const slicesOf = (name) => [1, 2].map((index) => join(directory, `${name}${index}`));
    const [first, second] = slicesOf('configured');
    const sliced = await batch(thermal, ['--parameters', table, '--configuration', configuration, '--output-dir', first, '--slice', '1/2']);
    assert.equal(sliced.code, 0, sliced.stderr);
    assert.match(JSON.parse(await readFile(join(first, 'batch.json'), 'utf8')).configurationSha256, /^[0-9a-f]{64}$/);
    // The file changed: resuming into the folder, or merging with a slice run with the changed file, is another batch.
    await writeFile(configuration, JSON.stringify({ name: 'File', globalTimeStep: 0.01, outputInterval: 0.5, targetTime: 3 }));
    const resumed = await batch(thermal, ['--parameters', table, '--configuration', configuration, '--output-dir', first]);
    assert.equal(resumed.code, 3, resumed.stderr);
    assert.match(resumed.stderr, /^BATCH_MISMATCH: The folder ".*" holds another batch \(its configurationSha256 differs\)/m);
    const other = await batch(thermal, ['--parameters', table, '--configuration', configuration, '--output-dir', second, '--slice', '2/2']);
    assert.equal(other.code, 0, other.stderr);
    const merged = await engine(['batch-merge', first, second, '--output-dir', join(directory, 'configuredMerged')]);
    assert.equal(merged.code, 3, merged.stderr);
    assert.match(merged.stderr, /^BATCH_MISMATCH: ".*" holds another batch than ".*" \(its configurationSha256 differs\)/m);
    console.log('batch: a configuration file changed between slices, or before a batch is resumed, is another batch.');
}

// ---- A summary name holding a comma ------------------------------------------------------------------------------------------------------
{
    const commaDocument = structuredClone(thermalDocument);
    const hot = commaDocument.nodes.find((node) => node.name === 'Hot body');
    hot.name = 'Hot, body';
    const commaProject = join(directory, 'comma.kjt');
    await writeFile(commaProject, await encodeProjectFile(JSON.stringify(commaDocument)));
    const table = join(directory, 'commaRows.csv');
    await writeFile(table, 'Conduction.conductance\n10\n20\n');
    const output = join(directory, 'comma');
    const result = await batch(commaProject, ['--parameters', table, '--target-time', '2', '--output-dir', output, '--summary', '"Hot, body.temperature", max("Hot, body.temperature")']);
    assert.equal(result.code, 0, result.stderr);
    const header = csvLines(await readFile(join(output, 'summary.csv'), 'utf8'))[0];
    assert.equal(header, 'row,Conduction.conductance,status,code,"Hot, body.temperature","max(""Hot, body.temperature"")"');
    assert.equal(csvLines(await readFile(join(output, 'summary.csv'), 'utf8')).length, 3);
    console.log('batch: a summary output whose name holds a comma, given in quotes.');
}
{
    // Killed part way, then run again: only the rows not yet there run, and the folder ends as one never stopped.
    const stopped = join(directory, 'stopped');
    const killed = await engine(['batch', thermal, ...thermalArguments, '--output-dir', stopped, '--jobs', '1', ...folderArguments], {
        onSpawn: (child) => {
            const watch = setInterval(async () => {
                const names = existsSync(join(stopped, 'runs')) ? await readdir(join(stopped, 'runs')) : [];
                if (names.filter((name) => name.endsWith('.json')).length >= 30) {
                    clearInterval(watch);
                    child.kill('SIGKILL');
                }
            }, 2);
            child.on('close', () => clearInterval(watch));
        }
    });
    const there = (await readdir(join(stopped, 'runs'))).filter((name) => name.endsWith('.json')).length;
    if (killed.signal === 'SIGKILL') {
        assert.ok(there >= 30 && there < 100, `${there} rows before the stop`);
        assert.ok(!existsSync(join(stopped, 'summary.csv')), 'no summary before the batch finished');
    }
    const resumed = await batch(thermal, [...thermalArguments, '--output-dir', stopped, '--jobs', '4']);
    assert.equal(resumed.code, 0, resumed.stderr);
    assert.match(resumed.stdout, new RegExp(`${there} already there, ${100 - there} to run`));
    // A row file the kill left half written (`.tmp-<random>-<process>-<count>`) is taken away by the batch run again.
    assertSameFolders(serialBytes, await folderBytes(stopped), 'a stopped batch run again');
    // A finished batch run again runs nothing and leaves its rows as they were.
    const before = (await stat(join(stopped, 'runs', 'row-050.csv'))).mtimeMs;
    const rerun = await batch(thermal, [...thermalArguments, '--output-dir', stopped]);
    assert.equal(rerun.code, 0);
    assert.match(rerun.stdout, /100 already there, 0 to run\./);
    assert.equal((await stat(join(stopped, 'runs', 'row-050.csv'))).mtimeMs, before);
    assertSameFolders(serialBytes, await folderBytes(stopped), 'a finished batch run again');
    // Half-written files: one whose engine has ended is taken away, one whose process is running (this test's) is left.
    const ended = spawn(process.execPath, ['-e', '']);
    await new Promise((done) => ended.once('close', done));
    const leftover = join(stopped, 'runs', `row-001.json.tmp-abc-${ended.pid}-0`);
    const writing = join(stopped, 'runs', `row-002.json.tmp-abc-${process.pid}-0`);
    await writeFile(leftover, 'half');
    await writeFile(writing, 'half');
    assert.equal((await batch(thermal, [...thermalArguments, '--output-dir', stopped])).code, 0);
    assert.ok(!existsSync(leftover), 'a killed engine\'s half-written file is taken away');
    assert.ok(existsSync(writing), 'a file a running process writes is left');
    await rm(writing);
    console.log(`batch: killed after ${there} rows (${killed.signal ?? 'finished first'}), run again, only the rest ran and the folder is the same.`);
}

// ---- A design recorded as a table --------------------------------------------------------------------------------------------------------
{
    const ranges = [{ key: 'Conduction.conductance', minimum: 5, maximum: 80 }, { key: 'Hot body.temperature', minimum: 320, maximum: 420 }];
    const rangesPath = join(directory, 'designRanges.json');
    await writeFile(rangesPath, JSON.stringify(ranges));
    const output = join(directory, 'design');
    const result = await batch(thermal, ['--design', 'latin-hypercube', '--ranges', rangesPath, '--samples', '24', '--seed', '11', '--target-time', '5', '--output-dir', output]);
    assert.equal(result.code, 0, result.stderr);
    const points = samplingPoints({ ranges, count: 24, seed: 11 });
    assert.equal(await readFile(join(output, 'parameters.csv'), 'utf8'),
        `row,${ranges.map((range) => range.key).join(',')}\n${points.map((point, index) => `${index + 1},${ranges.map((range) => String(point[range.key])).join(',')}`).join('\n')}\n`);
    const record = JSON.parse(await readFile(join(output, 'batch.json'), 'utf8'));
    assert.deepEqual(record.table, { kind: 'latin-hypercube', seed: 11, samples: 24, ranges });
    // The design's table given back as a table (its row column left out) is the same batch's rows.
    const again = join(directory, 'designAsTable');
    const fromTable = await batch(thermal, ['--parameters', join(output, 'parameters.csv'), '--target-time', '5', '--output-dir', again]);
    assert.equal(fromTable.code, 0, fromTable.stderr);
    const designBytes = await folderBytes(output);
    const tableBytes = await folderBytes(again);
    for (const name of Object.keys(designBytes).filter((file) => file.startsWith('runs/') || file === 'summary.csv' || file === 'parameters.csv')) assert.equal(tableBytes[name], designBytes[name], name);
    console.log('batch: a seeded design recorded as parameters.csv, the same points as src/fittedSampling.mjs, and the same runs given back as a table.');
}

// ---- Refusals and usage ------------------------------------------------------------------------------------------------------------------
{
    const table = async (name, text) => {
        const path = join(directory, name);
        await writeFile(path, text);
        return path;
    };
    const refused = async (args, code, status, pattern) => {
        const result = await engine(args);
        assert.equal(result.code, status, `${code}: ${result.stderr}`);
        assert.match(result.stderr, new RegExp(`^${code}: ${pattern.source}`, 'm'), code);
    };
    const out = join(directory, 'refused');
    await refused(['batch', thermal, '--parameters', await table('missing.csv', 'Nowhere.x\n1\n'), '--output-dir', out, '--target-time', '1'], 'PARAMETER_NOT_FOUND', 3, /"Nowhere\.x" names no parameter/);
    await refused(['batch', thermal, '--parameters', await table('uneven.csv', 'Conduction.conductance\n1\n2,3\n'), '--output-dir', out, '--target-time', '1'], 'TABLE_INVALID', 3, /Row 2 of the parameter table .* has 2 cells, not 1\./);
    await refused(['batch', thermal, '--parameters', await table('word.csv', 'Conduction.conductance\nfast\n'), '--output-dir', out, '--target-time', '1'], 'TABLE_INVALID', 3, /Row 1 of the parameter table .* gives "fast" for Conduction\.conductance, not a number\./);
    await refused(['batch', thermal, '--parameters', await table('empty.csv', 'Conduction.conductance\n'), '--output-dir', out, '--target-time', '1'], 'TABLE_EMPTY', 3, /The parameter table .* has no rows\./);
    await refused(['batch', thermal, '--parameters', tablePath, '--output-dir', out], 'TARGET_TIME_REQUIRED', 64, /--target-time <seconds>/);
    await refused(['batch', thermal, '--parameters', tablePath, '--target-time', '1', '--summary', 'Hot body.pressure', '--output-dir', out], 'SUMMARY_OUTPUT_NOT_FOUND', 64, /--summary names "Hot body\.pressure"/);
    await refused(['batch', thermal, '--parameters', tablePath, '--design', 'latin-hypercube', '--output-dir', out], 'INVALID_USAGE', 64, /batch needs either --parameters or --design/);
    await refused(['batch', thermal, '--parameters', tablePath, '--target-time', '1', '--slice', '5/4', '--output-dir', out], 'INVALID_USAGE', 64, /--slice takes i\/n/);
    await refused(['batch', thermal, '--parameters', tablePath, '--target-time', '1'], 'INVALID_USAGE', 64, /batch needs --output-dir/);
    await refused(['batch', thermal, '--design', 'latin-hypercube', '--ranges', await table('ranges.json', '{"k":1}'), '--samples', '4', '--seed', '1', '--target-time', '1', '--output-dir', out],
        'RANGES_INVALID', 3, /The ranges .* cannot be used/);
    // A shared parameter's link: the fireflies' pulses take the shared pulse strength.
    const linked = join(directory, 'linked.kjt');
    const linkedDocument = fireflySynchronyProject({ count: 3, runs: [{ id: 5, name: 'Short', globalTimeStep: 0.01, outputInterval: 0.01, targetTime: 1 }] });
    await writeFile(linked, await encodeProjectFile(JSON.stringify(linkedDocument)));
    const pulse = linkedDocument.edges[0];
    await refused(['batch', linked, '--parameters', await table('linked.csv', `${pulse.name}.${pulse.parameters[0].symbol}\n0.2\n`), '--output-dir', out, '--target-time', '1'], 'PARAMETER_LINKED', 3, /".*" is .*, which takes its value from a shared parameter/);
    // Another batch into a batch's folder.
    await refused(['batch', thermal, ...thermalArguments.slice(0, 4), '--summary', 'Hot body.temperature', '--output-dir', serial], 'BATCH_MISMATCH', 3, /The folder ".*" holds another batch \(its summary differs\)/);
    await refused(['batch-merge', serial, join(directory, 'failing'), '--output-dir', join(directory, 'mixed')], 'BATCH_MISMATCH', 3, /".*" holds another batch than/);
    await refused(['batch-merge', directory, '--output-dir', join(directory, 'mixed')], 'BATCH_NOT_FOUND', 3, /".*" holds no batch/);
    // The usage names the command as it was started: `konjugate` from the engine on its own, the file's own name otherwise.
    const named = await engine(['batch'], { argv0: 'konjugate' });
    assert.equal(named.code, 64);
    assert.match(named.stderr, /^INVALID_USAGE: batch needs a project\. Usage: konjugate batch <project\.kjt> \(--parameters <table\.csv> \|/);
    const plain = await engine([]);
    assert.match(plain.stderr, new RegExp(`^Usage: ${basename(executable).replace(/\.exe$/i, '')} run <project\\.kjt>`));
    assert.match(plain.stderr, new RegExp(`\\n {7}${basename(executable).replace(/\.exe$/i, '')} batch-merge <dir>\\.\\.\\. --output-dir <dir>\\n`));
    console.log('batch: refusals with their codes, and the usage named as the engine was started.');
}

await rm(directory, { recursive: true, force: true });
console.log('Batch runs: all checks passed.');
