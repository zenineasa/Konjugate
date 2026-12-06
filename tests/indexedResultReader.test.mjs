/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The reader a window's result is played from and forked by (src/indexedResultReader.mjs): its checkpoints, read from the file one at a
// time, are what reading the whole file gives.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodeResultFile } from '../src/engineProtocol.mjs';
import { openIndexedResult } from '../src/indexedResultReader.mjs';
import { resultFile } from './fixtures/engineMessages.mjs';

async function opened(t, file) {
    const directory = await mkdtemp(join(tmpdir(), 'konjugate-indexed-'));
    const path = join(directory, 'result.bin');
    await writeFile(path, file);
    const reader = await openIndexedResult(path);
    t.after(async () => { await reader.close(); await rm(directory, { recursive: true, force: true }); });
    return reader;
}

test('a checkpoint is read from the file as the whole file gives it, and the nearest to a time is the one read', async (t) => {
    const checkpoints = [0, 1, 2, 4].map((time) => ({
        uuid: `c-${time}`, time, values: [time / 3, -time], solverKind: 'dormandPrince', solverVersion: 2, solverState: [time, 7],
        providerStates: [{ nodeId: 8, payload: [time, 2, 3] }], settledFrom: [{ stateId: 3, value: time / 7 }]
    }));
    const file = resultFile({ header: { checkpoints } });
    const whole = decodeResultFile(file, { checkpoints: 'all' }).checkpoints;
    const reader = await opened(t, file);
    assert.ok(whole[1].solver.state && whole[1].settledFrom && whole[1].providerStates.length, 'With all that a fork needs.');
    for (const checkpoint of whole) assert.deepEqual(await reader.readCheckpoint(checkpoint.time), checkpoint);
    assert.deepEqual(await reader.readCheckpoint(-5), whole[0]);
    assert.deepEqual(await reader.readCheckpoint(99), whole[3]);
    assert.deepEqual(await reader.readCheckpoint(1.5), whole[1], 'The earlier of two as near.');
    assert.deepEqual(await reader.readCheckpoint(3.1), whole[3]);
    assert.deepEqual(await Promise.all([2, 0, 4].map((time) => reader.readCheckpoint(time))), [whole[2], whole[0], whole[3]]);
});

test('only the last checkpoint is held', async (t) => {
    const checkpoints = Array.from({ length: 500 }, (_, time) => ({ uuid: `c-${time}`, time, values: [time, time] }));
    const file = resultFile({ header: { checkpoints } });
    const reader = await opened(t, file);
    assert.deepEqual(reader.metadata.checkpoints, [decodeResultFile(file).checkpoints.at(-1)]);
    assert.equal((await reader.readCheckpoint(250)).uuid, 'c-250');
});

test('a result with no checkpoint has none to read', async (t) => {
    const reader = await opened(t, resultFile());
    assert.deepEqual(reader.metadata.checkpoints, []);
    assert.equal(await reader.readCheckpoint(0), null);
});
