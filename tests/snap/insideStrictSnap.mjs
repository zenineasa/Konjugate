/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// Konjugate inside its strict snap (docs/proposals/oneCompilerEveryPlatform.md, Part E, recommendation 26), checked where snapd's AppArmor
// profile applies: run inside the snap's confinement by the release's strictSnap job (.github/workflows/release.yml), with the snap's own
// Electron as Node, the snap's engine, its SDK, and the Zig and Python it carries unpacked, never anything of the host's:
//
//   echo 'ELECTRON_RUN_AS_NODE=1 "$SNAP/usr/lib/konjugate/Konjugate" tests/snap/insideStrictSnap.mjs' | snap run --shell konjugate
//
// KONJUGATE_STRICT_SNAP_ONLY=<words> runs only the checks whose name holds them.
//
// 1. The snap carries Zig and Python unpacked and nothing of a compiler is on the host's side of the confinement.
// 2. A C++ program built by the snap's Zig into $SNAP_USER_COMMON and loaded in-process; a program in the earlier format run as a worker
//    over shared memory, whose names take the snap.<instance>. prefix (the engine says when it falls back to pipes, which fails here).
// 3. An FMU exported by the app's export, run by the engine; the same FMU built from its sources and installed in $SNAP_USER_COMMON,
//    giving the shipped binary's numbers to the bit.
// 4. An Every platform FMU built by the snap's Zig (macOS left out, and said, when its Zig has no macOS headers), its Linux binary for
//    this computer run by the engine.
// 5. Konjugate's Python environment made in $SNAP_USER_DATA, NumPy installed into it from PyPI, and a program importing it run.
// 6. The app itself through the snap's launcher: --cli validate and --cli run of a model with a C++ program (the app choosing its own
//    compiler, the host having none), and --cli mcp saving an agent's model in the person's home; then, with a display, the window opened for twenty seconds, started with --no-sandbox (the snap
//    asks for no allow-sandbox, its confinement being the boundary), and closed, leaving no process and no shared memory behind.
// Exits 1 naming what failed.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync, zipSync } from 'fflate';
import { snapLayout } from '../../src/snapEnvironment.mjs';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { everyPlatformPlan, generateFmuPackage, platformDirectory } from '../../src/fmiExport.mjs';
import { executionProjectDocument } from '../../src/subsystems.mjs';
import { stripEdgeGroups } from '../../src/edgeGroups.mjs';
import { buildInstalledFmu } from '../../src/fmuBuilds.mjs';
import { installFmuArchive } from '../../src/fmuPackage.mjs';
import { findCCompiler } from '../engine/fixtures/fmuSourceBuildReference.mjs';
import { createKonjugatePython, shippedPython } from '../../src/pythonToolchain.mjs';
import { document as conductionDocument, example, pid, pidCpp } from '../engine/fixtures/programModels.mjs';
import { document as fixtureDocument, orderedStateNames } from '../engine/fixtures/fmuFidelityFixture.mjs';

const root = join(import.meta.dirname, '..', '..');
const layout = snapLayout();
if (!layout) {
    console.error('Not inside the Konjugate snap: run this with snap run --shell konjugate (see the top of this file).');
    process.exit(1);
}
const resources = join(process.env.SNAP, 'usr', 'lib', 'konjugate', 'resources');
const engine = join(resources, 'engine', 'konjugateEngine');
const sdkPath = join(resources, 'engine');
const zig = join(layout.zig, 'zig');
const launcher = join(process.env.SNAP, 'usr', 'bin', 'konjugate');
process.env.ZIG_GLOBAL_CACHE_DIR ||= layout.zigCache;
// As the snap's launcher (distribution/snap/launch.sh) does, which `snap run --shell` does not run: the gnome extension's desktop-launch
// points PYTHONPATH at its runtime's Python 3.12, whose standard library Konjugate's Python 3.14 would then load ("SRE module mismatch",
// v2.3.4's run). The engine adds an inherited PYTHONPATH to the one it gives a Python program.
delete process.env.PYTHONPATH;
process.env.ZIG_LOCAL_CACHE_DIR ||= process.env.ZIG_GLOBAL_CACHE_DIR;
// The app started as itself, not as the Node this script runs in.
const appEnvironment = Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'ELECTRON_RUN_AS_NODE'));
const only = process.env.KONJUGATE_STRICT_SNAP_ONLY ?? '';

function execute(command, args, { env = process.env, timeoutMs = 20 * 60 * 1000 } = {}) {
    return new Promise((resolve) => {
        let stdout = '';
        let stderr = '';
        const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], env });
        let timedOut = false;
        const timer = setTimeout(() => { timedOut = true; child.kill('SIGTERM'); }, timeoutMs);
        child.stdout.on('data', (chunk) => { stdout += chunk; });
        child.stderr.on('data', (chunk) => { stderr += chunk; });
        child.once('error', (error) => { clearTimeout(timer); resolve({ code: null, timedOut, stdout, stderr: stderr + error.message }); });
        child.once('close', (code) => { clearTimeout(timer); resolve({ code, timedOut, stdout, stderr }); });
    });
}

const results = [];
async function check(name, body) {
    if (!name.includes(only)) return;
    const started = Date.now();
    try {
        const said = await body();
        results.push({ name, outcome: said?.skipped ? 'skipped' : 'passed', note: said?.note ?? said?.skipped ?? '' });
    } catch (error) {
        results.push({ name, outcome: 'failed', note: error.stack ?? String(error) });
    }
    const last = results.at(-1);
    console.log(`${last.outcome === 'passed' ? '✓' : last.outcome === 'skipped' ? '-' : '✗'} ${name} (${((Date.now() - started) / 1000).toFixed(1)} s)${last.note ? `: ${last.note}` : ''}`);
}

const work = await mkdtemp(join(tmpdir(), 'konjugateStrictSnap-'));
const finite = (samples) => samples.length > 1 && samples.every((sample) => sample.states.every((state) => Number.isFinite(state.value)));

async function engineRun(name, document, providers) {
    const project = join(work, `${name}.kjt`);
    const configuration = join(work, `${name}.json`);
    const output = join(work, `${name}.bin`);
    await writeFile(project, await encodeProjectFile(JSON.stringify(document)));
    await writeFile(configuration, JSON.stringify({ name, targetTime: 2, globalTimeStep: 0.01, outputInterval: 0.1, execution: { backend: 'serial' }, providers }));
    const ran = await execute(engine, ['run', project, '--configuration', configuration, '--output', output]);
    assert.equal(ran.code, 0, `The engine could not run ${name}:\n${ran.stderr.slice(-4000)}`);
    return { samples: decodeResultFile(await readFile(output)).samples, stderr: ran.stderr };
}

try {
    await check('the snap carries Zig and Python unpacked, and the host gives no compiler', async () => {
        for (const name of ['zig', 'python']) {
            assert.ok(existsSync(join(layout.toolchains, name, '.konjugate-toolchain.json')), `${name} is not unpacked in the snap.`);
        }
        assert.ok(existsSync(zig), 'The snap carries no zig executable.');
        assert.deepEqual((await readdir(layout.toolchains)).filter((file) => file.endsWith('.tar.zst')), [], 'An archive was left in the snap.');
        for (const compiler of ['c++', 'g++', 'clang++', 'cc', 'gcc']) {
            const found = await execute('sh', ['-c', `command -v ${compiler}`]);
            assert.notEqual(found.code, 0, `The confinement shows a host compiler, ${found.stdout.trim()}: the checks below would not prove the snap's own.`);
        }
        const version = await execute(zig, ['version']);
        assert.equal(version.code, 0, version.stderr);
        return { note: `zig ${version.stdout.trim()}` };
    });

    await check('a C++ program built by the snap\'s Zig into SNAP_USER_COMMON, loaded in-process', async () => {
        const { samples } = await engineRun('programInProcess', conductionDocument('cpp', await example('conduction.cpp'), 'K', 285), {
            executionMode: 'inProcess', buildDirectory: join(layout.programBuilds, 'strictSnapCheck'), cpp: { sdkPath, compiler: zig }
        });
        assert.ok(finite(samples), 'Its results are not numbers.');
        return { note: `${samples.length} samples` };
    });

    await check('a program in the earlier format as a worker over shared memory, named snap.<instance>.*', async () => {
        const source = `#include <konjugate/relationshipProvider.hpp>
#include <memory>
namespace {
class Gain final : public konjugate::sdk::v1::RelationshipProvider {
public:
    konjugate::sdk::v1::RelationshipDescription describe() const override {
        return {"snap.gain", "Gain", {{"level", "Level", "K"}}, {"rate", "Rate", "K/s"}};
    }
    void evaluate(const konjugate::sdk::v1::EvaluationContext& context, konjugate::sdk::v1::OutputCollector& output) override {
        output.addGradient(-0.5 * context.inputs.at("level"));
    }
};
}
std::unique_ptr<konjugate::sdk::v1::RelationshipProvider> createRelationshipProvider() { return std::make_unique<Gain>(); }
`;
        const document = {
            format: 'konjugate', version: 1, edges: [],
            nodes: [{
                id: 1, name: 'Tank', states: [{ id: 2, name: 'Level', symbol: 'level', initialValue: 300, unit: 'K' }],
                sourceTerms: [{ id: 3, state: 'level', expression: '', implementation: { kind: 'cpp', providerApiVersion: 1, source, bindings: [{ key: 'level', kind: 'state', nodeId: 1, stateId: 2 }], output: { key: 'rate', stateId: 2 } } }]
            }]
        };
        const { samples, stderr } = await engineRun('programSharedMemory', document, {
            executionMode: 'sharedMemoryWorker', buildDirectory: join(layout.programBuilds, 'strictSnapCheck'), cpp: { sdkPath, compiler: zig }
        });
        assert.doesNotMatch(stderr, /Falling back/, `The shared-memory transport was refused inside the snap:\n${stderr.slice(-2000)}`);
        assert.ok(finite(samples), 'Its results are not numbers.');
        const left = (await readdir('/dev/shm').catch(() => [])).filter((name) => name.includes('kjs') || name.includes('kjq') || name.includes('kjr'));
        assert.deepEqual(left, [], 'Shared memory was left behind.');
        return { note: `${samples.length} samples, no fallback` };
    });

    const extension = '.so';
    let exported = null;
    await check('an FMU exported by the app with the snap\'s Zig, run by the engine', async () => {
        const model = { ...fixtureDocument, runConfigurations: [{ id: 900, globalTimeStep: 0.1, outputInterval: 0.1 }], activeRunConfigurationId: 900 };
        const archive = await generateFmuPackage(model, {
            modelName: 'StrictSnap', fmiVersion: '2.0', includeSources: true, compiler: zig,
            engineOptions: { applicationPath: root, resourcesPath: resources, packaged: true }
        });
        const entries = unzipSync(new Uint8Array(archive));
        // This computer's folder: linux64 on x86-64, aarch64-linux on arm64.
        const binary = Object.keys(entries).find((name) => name.startsWith(`binaries/${platformDirectory('2.0')}/`) && name.endsWith(extension));
        assert.ok(binary, `No Linux binary in the FMU: ${Object.keys(entries).join(', ')}`);
        const guid = /guid="([^"]+)"/.exec(strFromU8(entries['modelDescription.xml']))[1];
        const library = join(work, `shipped${extension}`);
        await writeFile(library, entries[binary]);
        const configuration = join(work, 'fmuRun.json');
        await writeFile(configuration, JSON.stringify({ targetTime: 20, globalTimeStep: 0.1, outputInterval: 0.1 }));
        const csv = join(work, 'shipped.csv');
        const ran = await execute(engine, ['runFmu', library, '--state-count', String(orderedStateNames.length), '--configuration', configuration, '--output', csv, '--guid', guid]);
        assert.equal(ran.code, 0, `The engine could not run the exported FMU:\n${ran.stderr.slice(-4000)}`);
        exported = { archive, entries, guid, configuration, csv: await readFile(csv, 'utf8') };
        return { note: `${exported.csv.trim().split('\n').length} rows` };
    });

    await check('the same FMU built from its sources into SNAP_USER_COMMON, giving the shipped binary\'s numbers', async () => {
        assert.ok(exported, 'The export above failed.');
        const compiler = await findCCompiler({ cxxOverride: zig });
        assert.ok(!compiler.message, compiler.message);
        const fmus = join(process.env.SNAP_USER_COMMON, 'strictSnapCheck', 'fmus');
        await rm(fmus, { recursive: true, force: true });
        await mkdir(fmus, { recursive: true });
        const stripped = Buffer.from(zipSync(Object.fromEntries(Object.entries(exported.entries).filter(([name]) => !name.startsWith('binaries/')))));
        const installed = await installFmuArchive(stripped, { directory: fmus, version: '1.0.0' });
        const built = await buildInstalledFmu({ fmuDirectory: fmus, guid: installed.guid, version: installed.version, engine, sdkPath, compiler, confirm: async () => true });
        assert.equal(built.status, 'built', `${built.message ?? built.status}\n${built.log ?? ''}`);
        const csv = join(work, 'rebuilt.csv');
        const ran = await execute(engine, ['runFmu', built.libraryPath, '--state-count', String(orderedStateNames.length), '--configuration', exported.configuration, '--output', csv, '--guid', exported.guid]);
        assert.equal(ran.code, 0, `The engine could not run the FMU built from its sources:\n${ran.stderr.slice(-4000)}`);
        assert.equal(await readFile(csv, 'utf8'), exported.csv, 'Built from its sources, the FMU does not give the shipped binary\'s numbers.');
        await rm(join(process.env.SNAP_USER_COMMON, 'strictSnapCheck'), { recursive: true, force: true });
        return { note: compiler.banner.split('\n')[0] };
    });

    await check('an Every platform FMU built by the snap\'s Zig, its binary for this computer run by the engine', async () => {
        // macOS is left out, and said, when the Zig the snap carries has no macOS headers (their legal review, recommendation 21).
        const manifest = JSON.parse(await readFile(join(layout.zig, '.konjugate-toolchain.json'), 'utf8'));
        const { targets, leftOut } = everyPlatformPlan({ darwinHeaders: manifest.parts?.darwinHeaders !== false });
        const flat = stripEdgeGroups(executionProjectDocument(conductionDocument('cpp', await example('conduction.cpp'), 'K', 285)));
        const steps = [];
        const fmu = unzipSync(new Uint8Array(await generateFmuPackage(flat, {
            modelName: 'Conduction', fmiVersion: '2.0', targets, zig, onProgress: ({ step }) => steps.push(step),
            engineOptions: { applicationPath: root, resourcesPath: resources, packaged: true }
        })));
        const folders = { 'win32-x64': 'win64', 'win32-arm64': 'aarch64-windows', 'linux-x64': 'linux64', 'linux-arm64': 'aarch64-linux', 'darwin-x64': 'darwin64', 'darwin-arm64': 'darwin64' };
        const extensions = { win32: '.dll', linux: '.so', darwin: '.dylib' };
        for (const target of targets) {
            assert.ok(fmu[`binaries/${folders[`${target.platform}-${target.arch}`]}/Conduction${extensions[target.platform]}`], `No binary for ${target.platform} ${target.arch}.`);
        }
        const library = join(work, 'everyPlatform.so');
        await writeFile(library, fmu[`binaries/${process.arch === 'arm64' ? 'aarch64-linux' : 'linux64'}/Conduction.so`]);
        const configuration = join(work, 'everyPlatformRun.json');
        await writeFile(configuration, JSON.stringify({ targetTime: 2, globalTimeStep: 0.01, outputInterval: 0.01 }));
        const csv = join(work, 'everyPlatform.csv');
        const guid = /guid="([^"]+)"/.exec(strFromU8(fmu['modelDescription.xml']))[1];
        const ran = await execute(engine, ['runFmu', library, '--state-count', '2', '--configuration', configuration, '--output', csv, '--guid', guid]);
        assert.equal(ran.code, 0, `The engine could not run this computer's binary of the Every platform FMU:\n${ran.stderr.slice(-4000)}`);
        const rows = (await readFile(csv, 'utf8')).trim().split('\n').slice(1).map((line) => line.split(',').map(Number));
        assert.ok(rows.length > 100 && rows.every((row) => row.every(Number.isFinite)), 'Its results are not numbers.');
        return { note: `${targets.length} builds in ${steps.length} steps${leftOut.length ? `; left out: ${leftOut.map((target) => `${target.platform} ${target.arch} (${target.reason})`).join(', ')}` : ''}` };
    });

    await check('Konjugate\'s Python in SNAP_USER_DATA, NumPy from PyPI, and a program importing it', async () => {
        const python = createKonjugatePython({
            directory: join(process.env.SNAP_USER_DATA, '.config', 'Konjugate', 'python'), environmentDirectory: layout.pythonEnvironment,
            shipped: shippedPython({ unpackedDirectory: layout.python, resourcesDirectory: join(resources, 'toolchains'), dataDirectory: join(process.env.SNAP_USER_DATA, '.config', 'Konjugate'), env: {} })
        });
        const interpreter = await python.prepare();
        assert.equal(interpreter, join(layout.pythonEnvironment, 'bin', 'python3'), 'The environment is not in SNAP_USER_DATA.');
        const installed = await python.install({ packages: ['numpy'] });
        assert.ok(installed.ok, `NumPy could not be installed: ${installed.message}`);
        const source = (await example('conduction.py'))
            .replace('from konjugate.v2 import', 'import numpy as np\nfrom konjugate.v2 import')
            .replace('return x.conductance * (x.hot - x.cold) / x.capacity', 'return float(np.divide(np.multiply(x.conductance, x.hot - x.cold), x.capacity))');
        assert.match(source, /np\.divide/, 'The example changed: the NumPy program could not be made from it.');
        const { samples } = await engineRun('pythonNumpy', conductionDocument('python', source, 'K', 285), {
            python: { interpreter, sdkPath: join(sdkPath, 'sdk', 'python') }
        });
        assert.ok(finite(samples), 'Its results are not numbers.');
        return { note: `numpy ${installed.installed.find((entry) => entry.name.toLowerCase() === 'numpy')?.version ?? 'already there'}, ${samples.length} samples` };
    });

    await check('the app through the snap\'s launcher: --cli validate, and --cli run of a C++ program with its own compiler', async () => {
        const project = join(work, 'pid.kjt');
        await writeFile(project, await encodeProjectFile(JSON.stringify(pid('cpp', pidCpp))));
        const validated = await execute(launcher, ['--cli', 'validate', project], { env: appEnvironment });
        assert.equal(validated.code, 0, `--cli validate:\n${validated.stdout.slice(-2000)}\n${validated.stderr.slice(-2000)}`);
        const csv = join(work, 'pid.csv');
        const ran = await execute(launcher, ['--cli', 'run', project, '--target-time', '1', '--output-csv', csv], { env: appEnvironment });
        assert.equal(ran.code, 0, `--cli run:\n${ran.stdout.slice(-2000)}\n${ran.stderr.slice(-4000)}`);
        assert.ok((await readFile(csv, 'utf8')).trim().split('\n').length > 2, 'The run wrote no rows.');
        return {};
    });

    // Konjugate's MCP server (docs/proposals/mcpServer.md) as an agent's client starts it from Settings › AI agents: the launcher with
    // --cli mcp and no --workspace, so its folder is the default one, in the person's home (SNAP_REAL_HOME), not the snap's folder for
    // this revision; the protocol alone on standard output; a model built from an example, run with the snap's engine, saved there.
    await check('--cli mcp through the snap\'s launcher: an agent\'s model run and saved in the person\'s home', async () => {
        const folder = join(process.env.SNAP_REAL_HOME, 'Konjugate agent');
        const file = `strictSnapCheck-${process.pid}.kjt`;
        const child = spawn(launcher, ['--cli', 'mcp'], { env: appEnvironment, stdio: ['pipe', 'pipe', 'pipe'] });
        let stdout = '';
        let stderr = '';
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (chunk) => { stdout += chunk; });
        child.stderr.on('data', (chunk) => { stderr += chunk; });
        const exited = new Promise((done) => child.once('close', done));
        const answers = () => stdout.split('\n').filter(Boolean).map((line) => JSON.parse(line));
        const request = async (id, method, params) => {
            child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
            for (const started = Date.now(); Date.now() - started < 120000; await new Promise((done) => setTimeout(done, 50))) {
                const answer = answers().find((message) => message.id === id);
                if (answer) return answer;
            }
            throw new Error(`No answer to ${method}.\n${stdout.slice(-2000)}\n${stderr.slice(-4000)}`);
        };
        try {
            const started = await request(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'insideStrictSnap', version: '0' } });
            assert.equal(started.result?.serverInfo?.name, 'konjugate', JSON.stringify(started));
            const created = await request(2, 'tools/call', { name: 'new_model', arguments: { example: 'thermalEquilibrium' } });
            const { model } = created.result.structuredContent;
            const ran = await request(3, 'tools/call', { name: 'run_model', arguments: { model, duration: 10 } });
            assert.equal(ran.result.isError, undefined, ran.result.content[0].text);
            const saved = await request(4, 'tools/call', { name: 'save_model', arguments: { model, file } });
            assert.equal(saved.result.isError, undefined, saved.result.content[0].text);
            assert.equal(saved.result.structuredContent.path, join(folder, file), 'The model is not saved in the person\'s home.');
            assert.ok(existsSync(join(folder, file)), 'The saved model is not there.');
        } finally {
            child.stdin.end();
            await rm(join(folder, file), { force: true });
        }
        assert.equal(await exited, 0, stderr.slice(-4000));
        assert.ok(stdout.split('\n').filter(Boolean).every((line) => JSON.parse(line).jsonrpc === '2.0'), 'Something but the protocol was written to standard output.');
        return { note: folder };
    });

    await check('the window opened under a display for twenty seconds with --no-sandbox, then closed with nothing left behind', async () => {
        if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return { skipped: 'no display (run it under Xvfb)' };
        const app = join(process.env.SNAP, 'usr', 'lib', 'konjugate', 'Konjugate');
        // The app's processes, each as its arguments; the launcher execs the app, so its main process is the one without --type=.
        // Chromium rewrites its processes' command lines, the main one's too, as one string with the arguments joined by spaces
        // (setproctitle), so a line is split at spaces as well as at NULs (measured with Electron 45 in the strict snap, v3.0.0; no
        // argument here holds a space).
        const appProcesses = async () => {
            const found = [];
            for (const pid of (await readdir('/proc')).filter((name) => /^\d+$/.test(name) && Number(name) !== process.pid)) {
                const command = await readFile(join('/proc', pid, 'cmdline'), 'utf8').catch(() => '');
                if (command.startsWith(app)) found.push({ pid, args: command.split(/[\0 ]/).filter(Boolean) });
            }
            return found;
        };
        const running = execute(launcher, [join(root, 'examples', 'thermalEquilibrium.kjt')], { env: appEnvironment, timeoutMs: 20000 });
        await new Promise((done) => setTimeout(done, 10000));
        const main = (await appProcesses()).filter(({ args }) => !args.some((arg) => arg.startsWith('--type=')));
        const started = await running;
        assert.ok(started.timedOut, `The app ended by itself (code ${started.code}) instead of staying open:\n${started.stderr.slice(-4000)}`);
        assert.equal(main.length, 1, `Not one main process of the app while its window was open: ${main.map(({ pid, args }) => `${pid} ${args.join(' ')}`).join('; ') || 'none'}`);
        assert.ok(main[0].args.includes('--no-sandbox'), `The app was not started with --no-sandbox: ${main[0].args.join(' ').slice(0, 300)}`);
        await new Promise((done) => setTimeout(done, 5000));
        const left = (await appProcesses()).map(({ pid, args }) => `${pid} ${args.join(' ').slice(0, 200)}`);
        assert.deepEqual(left, [], 'Processes were left.');
        const shared = (await readdir('/dev/shm').catch(() => [])).filter((name) => name.startsWith(`snap.${layout.instance}.`));
        return { note: `with --no-sandbox${shared.length ? `; left in /dev/shm: ${shared.join(', ')}` : ''}` };
    });
} finally {
    await rm(work, { recursive: true, force: true });
}

const failed = results.filter((result) => result.outcome === 'failed');
if (!results.length) {
    console.error(`No check is named with "${only}".`);
    process.exit(1);
}
console.log(`\nInside the strict snap: ${results.filter((result) => result.outcome === 'passed').length} passed, ${results.filter((result) => result.outcome === 'skipped').length} skipped, ${failed.length} failed.`);
for (const result of failed) console.log(`\n✗ ${result.name}\n${result.note}`);
process.exit(failed.length ? 1 : 0);
