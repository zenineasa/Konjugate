/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The command line (konjugate --cli, src/main.mjs's runCliMode), run as a person or a script runs it: the app itself, started
// with --cli, its exit code and what it prints. It needs the native engine built (npm run build:engine), so it is not part of
// `npm test`: `npm run test:cli` runs it, and so do `npm run test:all` and `npm run coverage` (through `coverage:js`). Each
// run has a profile folder of its own, so nothing here reads or writes the person's own.
//
// The app is the repository's, started as `electron .`, unless KONJUGATE_CLI_APP names a packaged app's executable: then that, as a
// person, a script or an agent's client starts it (`make verifyPackagedCli`, scripts/testPackagedCli.mjs, after each release build).

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import electronPath from 'electron';
import { decodeResultFile } from '../src/engineProtocol.mjs';
import { decodeProjectBundle, encodeProjectFile } from '../src/projectFile.mjs';
import { conductionGroup } from './fixtures/relationshipArrayModels.mjs';

const root = join(import.meta.dirname, '..');
const packagedApp = process.env.KONJUGATE_CLI_APP;
// The command and arguments that start the app with `args` after --cli.
const app = (args) => packagedApp ? [packagedApp, ['--cli', ...args]] : [electronPath, ['.', '--cli', ...args]];
// A bundled example that keeps no run configuration of its own, as most do.
const example = join(root, 'examples', 'thermalEquilibrium.kjt');
let folder;

before(async () => { folder = await mkdtemp(join(tmpdir(), 'konjugate-cli-')); });
after(async () => { await rm(folder, { recursive: true, force: true }); });

function konjugate(args, { password, timeout = 60000 } = {}) {
    const environment = { ...process.env, KONJUGATE_INTERACTION_USER_DATA: join(folder, 'profile') };
    delete environment.ELECTRON_RUN_AS_NODE;
    delete environment.KONJUGATE_PASSWORD;
    if (password !== undefined) environment.KONJUGATE_PASSWORD = password;
    return new Promise((resolve, reject) => {
        const child = spawn(...app(args), { cwd: root, env: environment, stdio: ['ignore', 'pipe', 'pipe'] });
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
    assert.match(stderr, /Usage: konjugate --cli run <project\.kjt> --target-time <seconds>/);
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

// A project that keeps its FMU (container version 2, docs/engineCli.md): the app's command line checks the attachment's SHA-256 as it
// reads it, installs the FMU, resolves the node for the engine and runs it, headless. Its numbers are the ones the app gives: the same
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
