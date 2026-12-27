/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A node program that cannot keep its state in a checkpoint, and one that starts programs of its own (docs/proposals/solverPlugins.md,
// recommendations 4 and 5). A program that declines checkpoints runs to the end, its checkpoints keep no state for it, and going on from
// one is refused, naming its node. A program that starts a program of its own (a solver; here a Python that sleeps) leaves nothing
// running when its run ends, when the engine is asked to stop (SIGTERM), when it is killed (SIGKILL), and after the app's Stop and
// Cancel: on POSIX each worker leads a process group of its own, on Windows each is in a job of its own.
//
//   node tests/engine/programProcessTree.mjs <konjugateEngine>

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { startEngineRun } from '../../src/engineAdapter.mjs';

const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');
const engineRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'engine');
const pythonSdkPath = join(engineRoot, 'sdk', 'python');
process.env.KONJUGATE_ENGINE_PATH = executable;
const appOptions = { applicationPath: join(engineRoot, '..'), resourcesPath: '', packaged: false };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function start(args) {
    const child = spawn(executable, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let diagnostics = '';
    child.stdout.on('data', (chunk) => { diagnostics += chunk; });
    child.stderr.on('data', (chunk) => { diagnostics += chunk; });
    const exited = new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('exit', (code, signal) => resolve({ code, signal, diagnostics }));
    });
    return { child, exited };
}

// A program whose state lives elsewhere (a solver's fields on disk): it says so in describe().
const decliningSource = `
from konjugate import NodeProvider, NodeProviderDescription, ScalarPort

class Elsewhere(NodeProvider):
    def describe(self):
        return NodeProviderDescription("test.elsewhere", "Elsewhere", [ScalarPort("drive", "Drive", "K")], [ScalarPort("out", "Out", "W")], checkpoints=False)
    def initialize(self, context):
        pass
    def evaluate(self, context, inputs, outputs):
        outputs.add_gradient("out", 1.0)
    # Still defined, as every node program defines them; the engine never calls them for a program that declines.
    def checkpoint(self):
        raise RuntimeError("checkpoint() was called")
    def restore(self, payload):
        raise RuntimeError("restore() was called")
`;

// A program that starts a program of its own and writes its process id where its settings say, then takes a while over each step.
const startingSource = `
import subprocess, sys, time
from konjugate import NodeProvider, NodeProviderDescription, ScalarPort, program_settings

class Starting(NodeProvider):
    def describe(self):
        return NodeProviderDescription("test.starting", "Starting", [ScalarPort("drive", "Drive", "K")], [ScalarPort("out", "Out", "W")])
    def initialize(self, context):
        self.solver = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(300)"])
        with open(program_settings()["pidFile"], "w") as stream:
            stream.write(str(self.solver.pid))
    def evaluate(self, context, inputs, outputs):
        time.sleep(float(program_settings()["stepSeconds"]))
        outputs.add_gradient("out", 1.0)
    def checkpoint(self):
        return b""
    def restore(self, payload):
        pass
`;

function programNode(source, settings) {
    return {
        id: 1, name: 'Solver', position: [0, 0, 0], sourceTerms: [],
        states: [{ id: 101, name: 'Drive', symbol: 'drive', initialValue: 300 }, { id: 110, name: 'Out', symbol: 'out', initialValue: 0 }],
        implementation: {
            kind: 'python', providerApiVersion: 1, source, ...(settings ? { settings } : {}),
            bindings: [{ key: 'drive', kind: 'state', stateId: 101 }], outputs: [{ key: 'out', stateId: 110 }]
        }
    };
}

function alive(pid) {
    try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}

async function gone(pid) {
    for (let waited = 0; waited < 100 && alive(pid); ++waited) await sleep(50);
    return !alive(pid);
}

const directory = await mkdtemp(join(tmpdir(), 'konjugate-process-tree-'));
try {
    const prepare = async (name, node, timing) => {
        const project = { format: 'konjugate', version: 1, metadata: { units: 'SI' }, sharedParameters: [], nodes: [node], edges: [] };
        const input = join(directory, `${name}.kjt`);
        await writeFile(input, await encodeProjectFile(JSON.stringify(project)));
        const configuration = join(directory, `${name}.json`);
        await writeFile(configuration, JSON.stringify({ name, globalTimeStep: 0.1, outputInterval: 0.1, providers: { python: { sdkPath: pythonSdkPath } }, ...timing }));
        return ['run', input, '--configuration', configuration, '--output', join(directory, `${name}.bin`)];
    };

    // Declining checkpoints: the run goes to the end; its checkpoints keep no state for the node; going on from one is refused, by name.
    {
        const args = await prepare('declining', programNode(decliningSource), { targetTime: 0.5 });
        const first = await start(args).exited;
        assert.equal(first.code, 0, `The declining program did not run: ${first.diagnostics}`);
        const decoded = decodeResultFile(await readFile(join(directory, 'declining.bin')));
        assert.equal(decoded.samples.at(-1).states.find((state) => state.stateId === 110).value, 0.5);
        const checkpoint = decoded.checkpoints.at(-1);
        assert.ok(checkpoint, 'The run kept checkpoints.');
        assert.equal(checkpoint.providerStates.length, 0, 'A checkpoint keeps no state for a program that declines.');
        const restartArgs = await prepare('decliningRest', programNode(decliningSource), { targetTime: 1, startCheckpoint: checkpoint });
        const rest = await start(restartArgs).exited;
        assert.notEqual(rest.code, 0, 'Going on from a checkpoint without the program\'s state is refused.');
        assert.match(rest.diagnostics, /the program of node Solver does not keep its state in checkpoints/, rest.diagnostics);
    }

    {
        const runStarting = async (name, targetTime, end) => {
            const pidFile = join(directory, `${name}.pid`);
            const args = await prepare(name, programNode(startingSource, { pidFile, stepSeconds: targetTime > 1 ? 0.05 : 0 }), { targetTime });
            const { child, exited } = start(args);
            let pid = 0;
            for (let waited = 0; waited < 400 && !pid; ++waited) {
                pid = Number(await readFile(pidFile, 'utf8').catch(() => '')) || 0;
                if (!pid) await sleep(50);
            }
            assert.ok(pid, `${name}: the program did not start its own (${(await Promise.race([exited, sleep(10)]))?.diagnostics ?? 'still running'}).`);
            if (end) end(child);
            const result = await exited;
            assert.ok(await gone(pid), `${name}: what the program started is still running after the engine ${end ? 'was stopped' : 'finished'}.`);
            return result;
        };
        const finished = await runStarting('finished', 0.3, null);
        assert.equal(finished.code, 0, finished.diagnostics);
        const stopped = await runStarting('stopped', 1000, (child) => child.kill('SIGTERM'));
        if (process.platform !== 'win32') assert.equal(stopped.signal, 'SIGTERM', 'The engine still stops as SIGTERM asks.');
        const killed = await runStarting('killed', 1000, (child) => child.kill('SIGKILL'));
        if (process.platform !== 'win32') assert.equal(killed.signal, 'SIGKILL');

        // The app's own Stop (a stop command, then the engine ends as a run does) and Cancel (SIGTERM at once), as the app gives them.
        for (const [name, end] of [['appStop', (execution) => execution.shutdown()], ['appCancel', (execution) => execution.cancel()]]) {
            const pidFile = join(directory, `${name}.pid`);
            const project = { format: 'konjugate', version: 1, metadata: { units: 'SI' }, sharedParameters: [], nodes: [programNode(startingSource, { pidFile, stepSeconds: 0.05 })], edges: [] };
            const execution = await startEngineRun(JSON.stringify(project), { name, targetTime: 1000, globalTimeStep: 0.1, outputInterval: 0.1, pacing: { mode: 'fastest' } }, appOptions);
            assert.ok(execution.available, 'The engine is not available.');
            let pid = 0;
            for (let waited = 0; waited < 400 && !pid; ++waited) {
                pid = Number(await readFile(pidFile, 'utf8').catch(() => '')) || 0;
                if (!pid) await sleep(50);
            }
            assert.ok(pid, `${name}: the program did not start its own.`);
            await end(execution);
            await execution.completion.catch(() => {});
            assert.ok(await gone(pid), `${name}: what the program started is still running after the app's ${name === 'appStop' ? 'Stop' : 'Cancel'}.`);
            await execution.cleanup?.();
        }
    }

    console.log('programProcessTree: OK');
} finally {
    await rm(directory, { recursive: true, force: true });
}
