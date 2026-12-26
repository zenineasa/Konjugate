/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import test from 'node:test';
import { unlessAborted } from '../src/unlessAborted.mjs';

// What the window takes as a cancel (src/renderer/renderer.mjs, exportFmu and exportSsp): said as cancelled, not reported as a failure.
const saidAsCancelled = (error) => /AbortError|aborted/.test(String(error?.message ?? error));

test('a Cancel while the compiler is still being prepared ends the export at once, and the preparation finishes for the next', async () => {
    let finishPreparing;
    let prepared = false;
    const preparing = new Promise((resolve) => { finishPreparing = resolve; }).then(() => { prepared = true; return 'zig'; });
    const controller = new AbortController();
    const waited = unlessAborted(preparing, controller.signal);
    controller.abort();
    const error = await waited.then(() => null, (reason) => reason);
    assert.ok(error, 'The export went on after Cancel.');
    assert.ok(saidAsCancelled(error), `The window would report a failure: ${error}`);
    assert.equal(prepared, false);
    finishPreparing();
    assert.equal(await preparing, 'zig');
    assert.equal(prepared, true);
});

test('without a Cancel, what the preparation gives or the failure it meets is passed on', async () => {
    assert.equal(await unlessAborted(Promise.resolve('clang'), new AbortController().signal), 'clang');
    await assert.rejects(unlessAborted(Promise.reject(new Error('no compiler')), new AbortController().signal), /no compiler/);
});

test('an export cancelled before the preparation was awaited does not wait for it', async () => {
    const controller = new AbortController();
    controller.abort();
    const never = new Promise(() => {});
    await assert.rejects(unlessAborted(never, controller.signal), (error) => saidAsCancelled(error));
});

test('a Cancel after the preparation has finished changes nothing', async () => {
    const controller = new AbortController();
    const value = await unlessAborted(Promise.resolve('zig'), controller.signal);
    controller.abort();
    assert.equal(value, 'zig');
});
