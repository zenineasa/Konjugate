/* Copyright © 2026 Zenin Easa Panthakkalakath */

// buildProvidersConfiguration() is what both startEngineRun and checkSubstepConvergenceWithEngine
// rely on to actually honor a configured Provider Toolchains interpreter/compiler path, instead of
// silently falling back to a bare "python3"/"cc" the OS resolves on its own -- on macOS, Apple's
// CommandLineTools stub python3 (no third-party packages installed, including Konjugate's own SDK);
// on Windows, the Microsoft Store App Execution Alias stub. checkSubstepConvergenceWithEngine used
// to build its own runConfiguration without ever calling this at all, which was the exact cause of
// a real "No module named konjugate" / "Python was not found" handshake failure reported on both
// platforms -- these tests are for the shared precedence logic itself, previously untested even in
// the startEngineRun path that happened to already be correct.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildProvidersConfiguration, startEngineRun } from '../src/engineAdapter.mjs';
import { decodeProjectFile } from '../src/projectFile.mjs';

const options = { applicationPath: '/app', resourcesPath: '/resources', packaged: false };
const documentWithoutCppNode = { nodes: [{ id: 'n1', implementation: { kind: 'python' } }] };
const documentWithCppNode = { nodes: [{ id: 'n1', implementation: { kind: 'cpp' } }] };

test('defaults to sharedMemoryWorker, with no interpreter/compiler override, when nothing is configured', () => {
    const providers = buildProvidersConfiguration({}, options, documentWithoutCppNode);
    assert.equal(providers.executionMode, 'sharedMemoryWorker');
    assert.equal(providers.python.sdkPath, join('/app', 'engine', 'sdk', 'python'));
    assert.equal(providers.python.interpreter, undefined);
    assert.equal(providers.cpp.sdkPath, join('/app', 'engine'));
    assert.equal(providers.cpp.compiler, undefined);
});

test('a resolved document requiring an in-process cpp node provider defaults executionMode to inProcess', () => {
    const providers = buildProvidersConfiguration({}, options, documentWithCppNode);
    assert.equal(providers.executionMode, 'inProcess');
});

test('a configured Provider Toolchains interpreter/compiler path is actually used', () => {
    const toolchainOptions = { ...options, providerToolchains: { python: { interpreterPath: '/usr/local/bin/python3.12' }, cpp: { compilerPath: '/usr/bin/clang++' } } };
    const providers = buildProvidersConfiguration({}, toolchainOptions, documentWithoutCppNode);
    assert.equal(providers.python.interpreter, '/usr/local/bin/python3.12');
    assert.equal(providers.cpp.compiler, '/usr/bin/clang++');
});

test('executionMode precedence: explicit configuration.providers wins over the toolchain setting', () => {
    const toolchainOptions = { ...options, providerToolchains: { executionMode: 'inProcess' } };
    const providers = buildProvidersConfiguration({ providers: { executionMode: 'sharedMemoryWorker' } }, toolchainOptions, documentWithoutCppNode);
    assert.equal(providers.executionMode, 'sharedMemoryWorker');
});

test('executionMode precedence: the toolchain setting wins over the cpp-node-provider default', () => {
    const toolchainOptions = { ...options, providerToolchains: { executionMode: 'sharedMemoryWorker' } };
    const providers = buildProvidersConfiguration({}, toolchainOptions, documentWithCppNode);
    assert.equal(providers.executionMode, 'sharedMemoryWorker');
});

test('executionMode precedence: KONJUGATE_PROVIDER_EXECUTION_MODE wins over the toolchain setting but loses to an explicit override', () => {
    process.env.KONJUGATE_PROVIDER_EXECUTION_MODE = 'inProcess';
    try {
        const toolchainOptions = { ...options, providerToolchains: { executionMode: 'sharedMemoryWorker' } };
        assert.equal(buildProvidersConfiguration({}, toolchainOptions, documentWithoutCppNode).executionMode, 'inProcess');
        assert.equal(buildProvidersConfiguration({ providers: { executionMode: 'sharedMemoryWorker' } }, toolchainOptions, documentWithoutCppNode).executionMode, 'sharedMemoryWorker');
    } finally {
        delete process.env.KONJUGATE_PROVIDER_EXECUTION_MODE;
    }
});

// A live change sent as a run ends reaches a pipe the engine has closed. It used to fail with EPIPE as an 'error' event nobody listened
// to, an uncaught exception in the main process (seen on Linux CI when a fork finished under a tutorial's parameter change), and every
// command after a failed one failed with that same error. Changes are sent here without pause until the engine exits, which hits the
// closing pipe on most rounds.
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const enginePath = join(root, 'out', 'engine', 'konjugateEngine');
test('a change sent as a run ends is refused calmly, never raised as an uncaught EPIPE', { skip: !existsSync(enginePath) && 'the engine is not built' }, async () => {
    const content = await decodeProjectFile(await readFile(join(root, 'examples', 'positionControlledJoint.kjt')));
    const uncaught = [];
    const onUncaught = (error) => uncaught.push(error);
    process.on('uncaughtException', onUncaught);
    try {
        for (let round = 0; round < 5; round++) {
            const run = await startEngineRun(content, { name: 'Short', targetTime: 2, globalTimeStep: 0.01, outputInterval: 0.1 }, { applicationPath: root, resourcesPath: '', packaged: false });
            let finished = false;
            const ended = run.completion.finally(() => { finished = true; });
            // Every change sent, so each one's answer is waited for: under load some are still being written when the run ends, and a
            // write that fails then (EPIPE, or ENOTCONN on macOS) answers only after.
            const sent = [];
            while (!finished) {
                // Its answer is taken at once (a refusal no one has listened for yet would be an unhandled rejection), and read below.
                sent.push(run.setParameterValue(21, round % 2).then(() => null, (error) => error.message));
                await new Promise((resolve) => setImmediate(resolve));
            }
            await ended;
            await assert.rejects(run.setParameterValue(21, 1), { message: 'The run has finished; the change was not applied.' });
            for (const refusal of await Promise.all(sent)) {
                if (refusal !== null) assert.equal(refusal, 'The run has finished; the change was not applied.');
            }
        }
        // Every write has been answered by now, and with it any 'error' event a write could raise; one left unheard would be raised as
        // an uncaught exception on the next turn of the event loop.
        await new Promise((resolve) => setImmediate(resolve));
        assert.deepEqual(uncaught.map((error) => error.message), []);
    } finally {
        process.off('uncaughtException', onUncaught);
    }
});

// Why a run stopped reaches the window as the engine's code and the values of its sentence too (RunFailure, written on the event
// stream just before the engine exits), for the run failure panel to say in the person's language (src/runFailure.mjs).
test('a run that fails carries the engine\'s code and values for why', { skip: !existsSync(enginePath) && 'the engine is not built' }, async () => {
    const project = JSON.parse(await decodeProjectFile(await readFile(join(root, 'examples', 'heatedWaterTank.kjt'))));
    project.requires = ['teleportation'];
    const run = await startEngineRun(JSON.stringify(project), { name: 'Short', targetTime: 2, globalTimeStep: 0.1, outputInterval: 0.1 },
        { applicationPath: root, resourcesPath: '', packaged: false }, { onUpdate: () => {} });
    const failure = await run.completion.then(() => null, (error) => error);
    assert.match(failure?.message ?? '', /teleportation/);
    assert.deepEqual(failure.runFailure, {
        code: 'requiresUnknownFeature',
        message: 'This model requires "teleportation", which this version of Konjugate does not know; open it in a newer version.',
        arguments: [{ name: 'feature', text: 'teleportation' }]
    });
});

// A large model reaches the engine as its document, never one text (docs/proposals/largerProjects.md, stage 4): validated and run, it gives
// what its text gives, and the document handed over is the one changed in place, so nothing copies it again.
test('a model given as its document validates and runs as its text does', { skip: !existsSync(enginePath) && 'the engine is not built' }, async () => {
    const { validateWithEngine } = await import('../src/engineAdapter.mjs');
    const content = await decodeProjectFile(await readFile(join(root, 'examples', 'positionControlledJoint.kjt')));
    const engineOptions = { applicationPath: root, resourcesPath: '', packaged: false };
    const fromText = await validateWithEngine(content, engineOptions);
    const fromDocument = await validateWithEngine(JSON.parse(content), engineOptions);
    assert.equal(fromText.available, true);
    assert.deepEqual(fromDocument, fromText);
    const configuration = { name: 'Short', targetTime: 0.5, globalTimeStep: 0.01, outputInterval: 0.1 };
    const ran = async (given) => (await (await startEngineRun(given, configuration, engineOptions)).completion).samples;
    assert.deepEqual(await ran(JSON.parse(content)), await ran(content));
});
