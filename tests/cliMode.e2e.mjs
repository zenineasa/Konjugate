/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// The command line (konjugate --cli), run as a person or a script runs it: the app itself, started with --cli, its exit code and what it
// prints. `run`, `validate`, `cat`, `describeFmu`, `batch` and `batch-merge` are the engine's own commands, which the app hands to it with its folders
// (src/cliLauncher.mjs); since stage 5 the engine prepares every project itself, FMUs too (docs/proposals/engineCommandLine.md), and the
// tests below hold the app's --cli to the engine on its own, byte for byte (tests/engine/portableCommandLine.mjs holds the engine to the
// app's path as it was). It needs the native engine built (npm run build:engine), so it is not part of
// `npm test`: `npm run test:cli` runs it, and so do `npm run test:all` and `npm run coverage` (through `coverage:js`). Each
// run has a profile folder of its own, so nothing here reads or writes the person's own.
//
// The app is the repository's, started as `electron .`, unless KONJUGATE_CLI_APP names a packaged app's executable: then that, as a
// person, a script or an agent's client starts it (`make verifyPackagedCli`, scripts/testPackagedCli.mjs, after each release build).

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { performance } from 'node:perf_hooks';
import { after, before, test } from 'node:test';
import electronPath from 'electron';
import { decodeResultColumns, decodeResultFile } from '../src/engineProtocol.mjs';
import { decodeProjectBundle, encodeProjectFile } from '../src/projectFile.mjs';
import { conductionGroup } from './fixtures/relationshipArrayModels.mjs';

const root = join(import.meta.dirname, '..');
const packagedApp = process.env.KONJUGATE_CLI_APP;
// The command and arguments that start the app with `args` after --cli.
const app = (args) => packagedApp ? [packagedApp, ['--cli', ...args]] : [electronPath, ['.', '--cli', ...args]];
// A bundled example that keeps no run configuration of its own, as most do.
const example = join(root, 'examples', 'thermalEquilibrium.kjt');
let folder;
const engineExecutable = async () => {
    const { resolveEnginePath } = await import('../src/enginePath.mjs');
    const engine = await resolveEnginePath({ applicationPath: root, resourcesPath: '', packaged: false });
    assert.ok(engine, 'The native engine is built (npm run build:engine).');
    return engine;
};

before(async () => { folder = await mkdtemp(join(tmpdir(), 'konjugate-cli-')); });
after(async () => { await rm(folder, { recursive: true, force: true }); });

// `alone`: the engine on its own, started as a person starts it, with the same arguments.
async function konjugate(args, { password, timeout = 60000, alone = false } = {}) {
    const environment = { ...process.env, KONJUGATE_INTERACTION_USER_DATA: join(folder, 'profile') };
    delete environment.ELECTRON_RUN_AS_NODE;
    delete environment.KONJUGATE_PASSWORD;
    if (password !== undefined) environment.KONJUGATE_PASSWORD = password;
    const started = alone ? [await engineExecutable(), args] : app(args);
    return new Promise((resolve, reject) => {
        const child = spawn(...started, { cwd: root, env: environment, stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk) => { stdout += chunk; });
        child.stderr.on('data', (chunk) => { stderr += chunk; });
        const timer = setTimeout(() => { child.kill(); reject(new Error(`konjugate --cli ${args.join(' ')} did not finish.\n${stdout}\n${stderr}`)); }, timeout);
        child.once('error', reject);
        child.once('exit', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
    });
}

// The example as a document, changed by `change`, written as a project of its own.
async function projectFrom(name, change, options = {}) {
    const document = JSON.parse((await decodeProjectBundle(await readFile(example))).content);
    change(document);
    const path = join(folder, name);
    await writeFile(path, await encodeProjectFile(JSON.stringify(document), options));
    return path;
}

test('with nothing to do, it says how it is used, and exits 2', async () => {
    const { code, stderr } = await konjugate([]);
    assert.equal(code, 2);
    assert.match(stderr, /Usage: konjugate --cli run <project\.kjt> \[--target-time <seconds>\]/);
    assert.equal((await konjugate(['simulate', example])).code, 2, 'An unknown command is refused the same way.');
});

test('validate prints the engine\'s report, and exits 0 for a sound model', async () => {
    const { code, stdout } = await konjugate(['validate', example]);
    assert.equal(code, 0);
    const report = JSON.parse(stdout);
    assert.equal(report.valid, true);
});

test('validate exits 2 for a model that is not sound, with the reason in the report', async () => {
    const broken = await projectFrom('broken.kjt', (document) => {
        document.edges[0].equation = String.raw`\mathrm{noSuchState}`;
        delete document.edges[0].equationModel;
    });
    const { code, stdout } = await konjugate(['validate', broken]);
    assert.equal(code, 2);
    const report = JSON.parse(stdout);
    assert.equal(report.valid, false);
    assert.ok(JSON.stringify(report).includes('noSuchState'), 'The report should name what is wrong.');
});

test('a file that cannot be read is said so, and exits 1', async () => {
    const missing = await konjugate(['validate', join(folder, 'nothing.kjt')]);
    assert.equal(missing.code, 1);
    assert.match(missing.stderr, /Could not read or decode/);
    const notAProject = join(folder, 'notes.kjt');
    await writeFile(notAProject, 'not a project');
    assert.equal((await konjugate(['validate', notAProject])).code, 1);
});

test('a project with a password is read with KONJUGATE_PASSWORD, never a flag', async () => {
    const locked = await projectFrom('locked.kjt', () => {}, { password: 'correct horse' });
    const without = await konjugate(['validate', locked]);
    assert.equal(without.code, 1);
    assert.match(without.stderr, /password is required/);
    assert.equal((await konjugate(['validate', locked], { password: 'wrong' })).code, 1);
    assert.equal((await konjugate(['validate', locked], { password: 'correct horse' })).code, 0);
});

test('run needs a positive --target-time, and a --configuration the project has', async () => {
    const noTime = await konjugate(['run', example]);
    assert.equal(noTime.code, 2);
    assert.match(noTime.stderr, /--target-time/);
    assert.equal((await konjugate(['run', example, '--target-time', '-1'])).code, 2);
    const unknown = await konjugate(['run', example, '--target-time', '1', '--configuration', 'Nonexistent']);
    assert.equal(unknown.code, 2);
    assert.match(unknown.stderr, /No run configuration named or numbered "Nonexistent"/);
});

test('run simulates a project that keeps no run configuration, as the app does, and writes the results asked for', async () => {
    const csvPath = join(folder, 'result.csv');
    const kjtPath = join(folder, 'result.kjt');
    const { code, stdout, stderr } = await konjugate(['run', example, '--target-time', '2', '--output-csv', csvPath, '--output-kjt', kjtPath]);
    assert.equal(code, 0, stderr);
    assert.match(stdout, /with configuration "Default" for 2s of simulated time/);
    const [header, ...rows] = (await readFile(csvPath, 'utf8')).trim().split('\n');
    assert.match(header, /^time\b/);
    assert.ok(rows.length > 2, 'The CSV should hold the run\'s samples.');
    assert.equal(Number(rows.at(-1).split(',')[0]), 2, 'The run should reach its target time.');
    const saved = await decodeProjectBundle(await readFile(kjtPath));
    assert.ok(saved.result?.length > 0, 'The project written should carry the result.');
    assert.equal(JSON.parse(saved.content).nodes.length, JSON.parse((await decodeProjectBundle(await readFile(example))).content).nodes.length);
});

test('run with a configuration named on the command line uses it', async () => {
    const configured = await projectFrom('configured.kjt', (document) => {
        document.runConfigurations = [
            // Ids of their own: every id in a model is unique across nodes, states, edges and configurations.
            { id: 9001, name: 'Coarse', globalTimeStep: 0.1, outputInterval: 0.5 },
            { id: 9002, name: 'Fine', globalTimeStep: 0.01, outputInterval: 0.1 }
        ];
        document.activeRunConfigurationId = 9002;
    });
    const csvPath = join(folder, 'coarse.csv');
    const { code, stdout, stderr } = await konjugate(['run', configured, '--target-time', '2', '--configuration', 'Coarse', '--output-csv', csvPath]);
    assert.equal(code, 0, stderr);
    assert.match(stdout, /with configuration "Coarse"/);
    const rows = (await readFile(csvPath, 'utf8')).trim().split('\n').slice(1);
    assert.ok(rows.length <= 6, `A 0.5 s output interval over 2 s gives a handful of samples (got ${rows.length}).`);
    const byId = await konjugate(['run', configured, '--target-time', '1']);
    assert.equal(byId.code, 0, byId.stderr);
    assert.match(byId.stdout, /with configuration "Fine"/, 'With none named, the project\'s own active configuration is used.');
    assert.match(byId.stdout, /Pass --output-kjt and\/or --output-csv/);
});

test('run accepts --record-array-parts before or after the project path without swallowing it', async () => {
    const arrayed = conductionGroup().arrayed;
    const projectPath = join(folder, 'array-parts-cli.kjt');
    await writeFile(projectPath, await encodeProjectFile(JSON.stringify(arrayed)));
    const outBefore = join(folder, 'before.kjt');
    const before = await konjugate(['run', '--record-array-parts', projectPath, '--target-time', '0.1', '--output-kjt', outBefore]);
    assert.equal(before.code, 0, before.stderr);
    const decodedBefore = decodeResultFile((await decodeProjectBundle(await readFile(outBefore))).result);
    assert.equal(decodedBefore.parts.length, 25);
    const outAfter = join(folder, 'after.kjt');
    const after = await konjugate(['run', projectPath, '--record-array-parts', '--target-time', '0.1', '--output-kjt', outAfter]);
    assert.equal(after.code, 0, after.stderr);
    const decodedAfter = decodeResultFile((await decodeProjectBundle(await readFile(outAfter))).result);
    assert.equal(decodedAfter.parts.length, 25);
});

// The app's --cli and the engine on its own give the same files: the CSV byte for byte, and the project written with its result the same but
// for the second it was saved at, its result the same samples to the bit. A project with subsystems, which the engine prepares itself
// since stage 2, too.
test('run gives the same CSV and project through the app\'s --cli as through the engine on its own, byte for byte', { timeout: 600000 }, async () => {
    const configured = await projectFrom('parity-configured.kjt', (document) => {
        document.runConfigurations = [{ id: 9001, name: 'Coarse', globalTimeStep: 0.1, outputInterval: 0.5 }];
        document.activeRunConfigurationId = 9001;
    });
    const nested = await projectFrom('parity-subsystem.kjt', (document) => {
        document.subsystems = [{ id: 9100, name: 'Bodies' }];
        document.nodes.forEach((node) => { node.subsystemId = 9100; });
    });
    const cases = [
        [example, ['--target-time', '2']],
        [configured, ['--target-time', '3', '--configuration', 'Coarse']],
        [join(root, 'examples', 'bouncingBall.kjt'), ['--target-time', '1']],
        [join(root, 'examples', 'andrewsSqueezer.kjt'), ['--target-time', '0.01']],
        [join(root, 'examples', 'pidController', 'HeatedRoom.kjt'), ['--target-time', '600']],
        [nested, ['--target-time', '2']]
    ];
    const withoutSaveTimes = (content) => content.replace(/"(firstSavedAt|lastSavedAt)": "[^"]*"/g, '"$1": ""');
    for (const [index, [project, options]] of cases.entries()) {
        const paths = ['cli', 'alone'].map((way) => ({ csv: join(folder, `parity${index}-${way}.csv`), kjt: join(folder, `parity${index}-${way}.kjt`) }));
        for (const [way, { csv, kjt }] of [['cli', paths[0]], ['alone', paths[1]]]) {
            const { code, stderr } = await konjugate(['run', project, ...options, '--output-csv', csv, '--output-kjt', kjt], { alone: way === 'alone', timeout: 300000 });
            assert.equal(code, 0, `${project} (${way}): ${stderr}`);
        }
        const [cliCsv, aloneCsv] = await Promise.all(paths.map(({ csv }) => readFile(csv)));
        assert.ok(cliCsv.equals(aloneCsv), `${project}: the CSVs differ.`);
        const [cliProject, aloneProject] = await Promise.all(paths.map(async ({ kjt }) => decodeProjectBundle(await readFile(kjt))));
        assert.equal(withoutSaveTimes(cliProject.content), withoutSaveTimes(aloneProject.content), `${project}: the projects written differ.`);
        const [cliResult, aloneResult] = [cliProject, aloneProject].map((written) => decodeResultColumns(written.result));
        assert.deepEqual(cliResult.stateIds, aloneResult.stateIds);
        assert.ok(Buffer.from(cliResult.times.buffer).equals(Buffer.from(aloneResult.times.buffer)), `${project}: the results' times differ.`);
        assert.ok(Buffer.from(cliResult.values.buffer).equals(Buffer.from(aloneResult.values.buffer)), `${project}: the results' values differ.`);
    }
});

test('validate prints the same report through the app\'s --cli as through the engine on its own', async () => {
    const broken = await projectFrom('parity-broken.kjt', (document) => {
        document.edges[0].equation = String.raw`\mathrm{noSuchState}`;
        delete document.edges[0].equationModel;
    });
    for (const [project, status] of [[example, 0], [broken, 2]]) {
        const [cli, alone] = [await konjugate(['validate', project]), await konjugate(['validate', project], { alone: true })];
        assert.equal(cli.code, status, cli.stderr);
        assert.equal(alone.code, status, alone.stderr);
        assert.equal(cli.stdout, alone.stdout, `${project}: the reports differ.`);
    }
    const reportPath = join(folder, 'validation.json');
    assert.equal((await konjugate(['validate', broken, '--report', reportPath])).code, 2);
    assert.equal(`${JSON.stringify(JSON.parse(await readFile(reportPath, 'utf8')), null, 2)}\n`, (await konjugate(['validate', broken])).stdout, 'A --report holds the report printed.');
});

test('the engine\'s refusals keep --cli\'s exit codes, with their codes on standard error and in a --report', async () => {
    const usage = await konjugate(['run', example, '--target-time', '1', '--output-cvs', 'x.csv']);
    assert.equal(usage.code, 2);
    assert.match(usage.stderr, /^INVALID_USAGE: run does not take --output-cvs\./m);
    const broken = await projectFrom('refused-broken.kjt', (document) => {
        document.edges[0].equation = String.raw`\mathrm{noSuchState}`;
        delete document.edges[0].equationModel;
    });
    const invalid = await konjugate(['run', broken, '--target-time', '1']);
    assert.equal(invalid.code, 1, 'A model that cannot run is a failure of the run, as it was.');
    assert.match(invalid.stderr, /^MODEL_INVALID: /m);
    const reportPath = join(folder, 'refused.json');
    const missing = await konjugate(['run', join(folder, 'nothing.kjt'), '--target-time', '1', '--report', reportPath]);
    assert.equal(missing.code, 1);
    assert.match(missing.stderr, /^INPUT_NOT_FOUND: Could not read or decode "/m);
    const report = JSON.parse(await readFile(reportPath, 'utf8'));
    assert.deepEqual([report.ok, report.code, report.values], [false, 'INPUT_NOT_FOUND', { path: join(folder, 'nothing.kjt') }]);
});

// The start-up of `--cli validate` against the engine on its own (docs/proposals/engineCommandLine.md: 0.9 s warm before, almost all of it
// loading the app). Reported, not asserted: a busy computer's timing says nothing about the code.
test('batch and batch-merge go to the engine, which names itself konjugate, and give the engine\'s own bytes', async () => {
    const table = join(folder, 'batchTable.csv');
    await writeFile(table, 'Conduction.conductance,Hot body.temperature\n20,330\n45,360\n70,390\n');
    const common = ['--parameters', table, '--target-time', '5', '--summary', 'Hot body.temperature'];
    const throughApp = await konjugate(['batch', example, ...common, '--output-dir', join(folder, 'batchApp')]);
    assert.equal(throughApp.code, 0, throughApp.stderr);
    const alone = await konjugate(['batch', example, ...common, '--output-dir', join(folder, 'batchAlone')], { alone: true });
    assert.equal(alone.code, 0, alone.stderr);
    for (const file of ['summary.csv', 'batch.json', 'parameters.csv', 'runs/row-1.csv', 'runs/row-3.csv']) {
        assert.equal(await readFile(join(folder, 'batchApp', file), 'utf8'), await readFile(join(folder, 'batchAlone', file), 'utf8'), file);
    }
    const merged = await konjugate(['batch-merge', join(folder, 'batchApp'), '--output-dir', join(folder, 'batchMerged')]);
    assert.equal(merged.code, 0, merged.stderr);
    assert.equal(await readFile(join(folder, 'batchMerged', 'summary.csv'), 'utf8'), await readFile(join(folder, 'batchApp', 'summary.csv'), 'utf8'));
    // The engine's usage, through the app, names the command a person types.
    const usage = await konjugate(['batch']);
    assert.equal(usage.code, 2);
    assert.match(usage.stderr, /^INVALID_USAGE: batch needs a project\. Usage: konjugate batch <project\.kjt>/m);
});

test('fit, infer, inspect and capabilities go to the engine too, giving the engine\'s own answers', async () => {
    const { decodeFittingReport } = await import('../src/reportProtocol.mjs');
    const capabilities = [await konjugate(['capabilities']), await konjugate(['capabilities'], { alone: true })];
    assert.equal(capabilities[0].code, 0, capabilities[0].stderr);
    assert.equal(capabilities[0].stdout, capabilities[1].stdout);
    // A fit of the example's conductance to readings of its hot body: the same report through the app as from the engine on its own (but the
    // time it took).
    const tuned = await projectFrom('tuned.kjt', (document) => { document.edges[0].parameters[0].tuning = { minimum: 10, maximum: 100 }; });
    const measured = join(folder, 'measured.csv');
    await writeFile(measured, `time,temperature\n${Array.from({ length: 11 }, (unused, index) => `${index / 2},${360 - index}`).join('\n')}\n`);
    const reports = [];
    for (const alone of [false, true]) {
        const report = join(folder, `fit${alone ? 'Alone' : 'App'}.bin`);
        const fitted = await konjugate(['fit', tuned, measured, '--report', report, '--max-iterations', '5'], { alone, timeout: 120000 });
        assert.ok(fitted.code === 0 || fitted.code === 1, fitted.stderr);
        const { elapsedSeconds: unusedSeconds, ...rest } = decodeFittingReport(await readFile(report));
        reports.push(rest);
    }
    assert.deepEqual(reports[0], reports[1]);
    // Inferring relationships from a table, and inspecting a project: the engine's bytes.
    const series = join(folder, 'series.csv');
    await writeFile(series, `time,a,b\n${Array.from({ length: 60 }, (unused, index) => `${index * 0.1},${Math.exp(-0.1 * index)},${1 - Math.exp(-0.1 * index) + 0.01 * Math.sin(index)}`).join('\n')}\n`);
    for (const [command, args] of [['infer', [series]], ['inspect', [example]]]) {
        const bytes = [];
        for (const alone of [false, true]) {
            const report = join(folder, `${command}${alone ? 'Alone' : 'App'}.bin`);
            const answer = await konjugate([command, ...args, '--report', report], { alone });
            assert.equal(answer.code, 0, answer.stderr);
            bytes.push(await readFile(report));
        }
        assert.ok(bytes[0].equals(bytes[1]), `${command}: the app's --cli wrote other bytes than the engine`);
    }
});

test('the start-up of --cli validate, measured', async (t) => {
    const time = async (alone) => {
        const started = performance.now();
        const { code } = await konjugate(['validate', example], { alone });
        assert.equal(code, 0);
        return (performance.now() - started) / 1000;
    };
    await time(false);
    await time(true);
    const cli = [];
    const alone = [];
    for (let round = 0; round < 3; round += 1) {
        cli.push(await time(false));
        alone.push(await time(true));
    }
    const text = (times) => times.map((seconds) => `${seconds.toFixed(2)} s`).join(', ');
    t.diagnostic(`validate ${relative(root, example)}: through the app's --cli ${text(cli)}; the engine on its own ${text(alone)}.`);
});

// A project that keeps its FMU (container version 2, docs/engineCli.md): the engine, started by the app's command line, checks the
// attachment's SHA-256 as it reads it, unpacks the FMU in its cache, resolves the node and runs it, headless. Its numbers are the ones the app gives: the same
// run made here as tests/engine/pidControllerExample.mjs makes it, sample for sample, to the bit.
const pidControllerBinaries = ['darwin-arm64', 'linux-x64', 'linux-arm64'];
test('a project that keeps its FMU runs from the command line, giving the numbers the app gives', { skip: !pidControllerBinaries.includes(`${process.platform}-${process.arch}`) && `PidController.fmu has binaries for ${pidControllerBinaries.join(', ')} only` }, async () => {
    const { runWithEngine } = await import('../src/engineAdapter.mjs');
    const { executionProjectDocument } = await import('../src/subsystems.mjs');
    const { stripEdgeGroups } = await import('../src/edgeGroups.mjs');
    const { installedPidController } = await import('../examples/pidController/buildProject.mjs');
    const project = join(root, 'examples', 'pidController', 'HeatedRoomPid.kjt');
    const output = join(folder, 'heatedRoomPid.csv');
    const { code, stdout, stderr } = await konjugate(['run', project, '--target-time', '14400', '--output-csv', output], { timeout: 600000 });
    assert.equal(code, 0, `${stdout}\n${stderr}`);
    // Its FMU unpacked into the test profile's cache folder (KONJUGATE_INTERACTION_USER_DATA), never the person's own.
    assert.ok((await readdir(join(folder, 'profile', 'engineCache', 'fmus'))).some((name) => /^[0-9a-f]{64}$/.test(name)), 'The FMU was unpacked into the profile\'s engineCache.');
    const [header, ...rows] = (await readFile(output, 'utf8')).trim().split('\n').map((line) => line.split(','));
    const column = (name) => {
        const index = header.indexOf(name);
        assert.ok(index >= 0, `No column ${name}: ${header.join(', ')}`);
        return index;
    };
    const fmuRoom = column('Room — Temperature (degC)');
    const konjugateRoom = column('Room with Konjugate PI — Temperature (degC)');

    // The same project run here, as pidControllerExample.mjs runs it: its FMU installed from its own file.
    const bundle = await decodeProjectBundle(await readFile(project));
    const packages = join(folder, 'pidPackages');
    await installedPidController(bundle.attachments[0].buffer, packages);
    const document = JSON.parse(bundle.content);
    const run = document.runConfigurations[0];
    const flat = stripEdgeGroups(executionProjectDocument(document));
    flat.requires = (flat.requires ?? []).filter((entry) => entry !== 'fmuAttachments' && entry !== 'fmuStartValues');
    const loop = await runWithEngine(JSON.stringify(flat), { targetTime: run.targetTime, globalTimeStep: run.globalTimeStep, outputInterval: run.outputInterval, pacing: { mode: 'fastest' } },
        { applicationPath: root, resourcesPath: '', packaged: false, fmuDirectory: packages, disabledFmuKeys: [] });
    assert.ok(loop.available, 'The engine run of the project was not available.');
    const byTime = new Map(loop.result.samples.map((sample) => [sample.time, sample]));
    const value = (sample, stateId) => sample.states.find((state) => state.stateId === stateId).value;
    assert.equal(rows.length, loop.result.samples.length, 'Every sample is written.');
    for (const row of rows) {
        const sample = byTime.get(Number(row[0]));
        assert.ok(sample, `No sample at t=${row[0]} s.`);
        assert.equal(Number(row[fmuRoom]), value(sample, 11), `The room the FMU controls differs at t=${row[0]} s.`);
        assert.equal(Number(row[konjugateRoom]), value(sample, 31), `The room Konjugate's PI controls differs at t=${row[0]} s.`);
    }
    assert.ok(Math.abs(Number(rows.at(-1)[fmuRoom]) - 21) < 0.1, `The room the FMU controls ends at ${rows.at(-1)[fmuRoom]} °C, not near 21.`);

    // --no-fmus refuses it, by its code; describeFmu says what the FMU it keeps offers.
    const refused = await konjugate(['run', project, '--target-time', '60', '--no-fmus']);
    assert.equal(refused.code, 1);
    assert.match(refused.stderr, /^FMU_NOT_ALLOWED: /m);
    const described = await konjugate(['describeFmu', join(root, 'examples', 'pidController', 'PidController.fmu')]);
    assert.equal(described.code, 0, described.stderr);
    const ports = JSON.parse(described.stdout);
    assert.equal(ports.name, 'PidController');
    assert.ok(ports.about.runsHere, 'The FMU has a binary for this computer.');
});

// Konjugate's MCP server (docs/proposals/mcpServer.md), as an agent's client starts it: `konjugate --cli mcp`, the protocol on standard
// input and output, nothing else on standard output, and done when the client closes its input.
test('mcp serves an agent over standard input and output, and exits when the agent closes it', async (t) => {
    const workspace = join(folder, 'agent');
    const environment = { ...process.env, KONJUGATE_INTERACTION_USER_DATA: join(folder, 'profile') };
    delete environment.ELECTRON_RUN_AS_NODE;
    const child = spawn(...app(['mcp', '--workspace', workspace]), { cwd: root, env: environment, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    const exited = new Promise((resolve) => child.once('exit', resolve));
    // The protocol's lines as the MCP SDK's client reads them: complete lines only (the last may still be arriving), each without a Windows
    // \r, and a line that is not the protocol named with what the app said on standard error. A blank line is an error to that client
    // too (it reports it and reads on); it is reported below rather than failing, since Electron on Windows writes one at startup,
    // before any of the app's code runs (measured with Electron 45.6.0 on Windows 11).
    const lines = () => stdout.split('\n').slice(0, -1).map((line) => line.replace(/\r$/, '')).filter((line) => line.trim() !== '');
    const answers = () => lines().map((line) => {
        try {
            return JSON.parse(line);
        } catch {
            throw new Error(`Standard output has a line that is not the protocol: ${JSON.stringify(line)}\nStandard error:\n${stderr}`);
        }
    });
    const request = async (id, method, params) => {
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
        for (const started = Date.now(); Date.now() - started < 60000; await new Promise((resolve) => setTimeout(resolve, 20))) {
            const answer = answers().find((message) => message.id === id);
            if (answer) return answer;
        }
        throw new Error(`No answer to ${method}.\n${stdout}\n${stderr}`);
    };
    try {
        const started = await request(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'cliMode', version: '0' } });
        assert.equal(started.result.serverInfo.name, 'konjugate');
        const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
        assert.equal(started.result.serverInfo.version, version, 'The server is the app\'s own version.');
        const created = await request(2, 'tools/call', { name: 'new_model', arguments: { example: 'thermalEquilibrium.kjt' } });
        const { model } = created.result.structuredContent;
        const ran = await request(3, 'tools/call', { name: 'run_model', arguments: { model, duration: 10 } });
        assert.equal(ran.result.isError, undefined, ran.result.content[0].text);
        assert.match(ran.result.content[0].text, /Hot body › Temperature \(temperature\): final 331\.0\d+ K/);
        const saved = await request(4, 'tools/call', { name: 'save_model', arguments: { model, file: 'thermal.kjt' } });
        assert.equal(saved.result.isError, undefined, saved.result.content[0].text);
        assert.ok((await decodeProjectBundle(await readFile(join(workspace, 'thermal.kjt')))).content, 'The model is saved in the agent\'s folder.');
    } finally {
        child.stdin.end();
    }
    assert.equal(await exited, 0, stderr);
    assert.ok(answers().every((message) => message.jsonrpc === '2.0'), 'Nothing but the protocol is written to standard output.');
    const blank = stdout.split('\n').slice(0, -1).filter((line) => line.replace(/\r$/, '') === '' || line.trim() === '');
    if (blank.length) t.diagnostic(`Standard output had ${blank.length} blank line${blank.length === 1 ? '' : 's'} beside the protocol, which an MCP client reports as an error: ${JSON.stringify(blank)}.`);
    assert.equal(stdout.split('\n').at(-1), '', 'Standard output ends with a complete line.');
});

test('cat prints canonical JSON lines, never decrypts even with KONJUGATE_PASSWORD, and keeps damaged files on exit 0', async () => {
    const plain = await konjugate(['cat', example]);
    assert.equal(plain.code, 0, plain.stderr);
    const lines = plain.stdout.trim().split('\n');
    const parsed = lines.map((line) => JSON.parse(line));
    assert.equal(parsed[0].format, 'konjugate');
    assert.ok(parsed.some((entry) => Array.isArray(entry.order?.nodes) && entry.order.nodes.join(',') === '1,3'));
    assert.ok(parsed.some((entry) => Array.isArray(entry.order?.edges) && entry.order.edges.join(',') === '5'));
    const entityLines = parsed.filter((entry) => entry.nodes || entry.edges);
    assert.equal(entityLines.length, 3);
    assert.equal(entityLines[0].nodes.id, 1);
    assert.equal(entityLines[1].nodes.id, 3);
    assert.equal(entityLines[2].edges.id, 5);

    const locked = await projectFrom('cat-locked.kjt', () => {}, { password: 'secret', scryptCost: 2 ** 14, publicNotice: 'Ask owner' });
    for (const password of [undefined, 'secret']) {
        const encrypted = await konjugate(['cat', locked], { password });
        assert.equal(encrypted.code, 0, encrypted.stderr);
        const encryptedLines = encrypted.stdout.trim().split('\n');
        assert.equal(encryptedLines.length, 1);
        assert.deepEqual(JSON.parse(encryptedLines[0]), { encrypted: true, format: 'kjt', publicNotice: 'Ask owner', version: 1 });
    }

    const damaged = join(folder, 'cat-damaged.kjt');
    await writeFile(damaged, 'not a konjugate file');
    const damagedResult = await konjugate(['cat', damaged]);
    assert.equal(damagedResult.code, 0, damagedResult.stderr);
    assert.equal(damagedResult.stdout.trim().split('\n').length, 1);
    assert.match(damagedResult.stdout, /This is not a Konjugate project file\./);
    assert.match(damagedResult.stderr, /This is not a Konjugate project file\./);

    const missing = await konjugate(['cat', join(folder, 'missing.kjt')]);
    assert.notEqual(missing.code, 0);
    assert.match(missing.stderr, /Could not read or decode/);

    const usage = await konjugate(['cat']);
    assert.equal(usage.code, 2);
});
