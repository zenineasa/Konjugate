/* Copyright © 2026 Zenin Easa Panthakkalakath */

// src/processTreeMemory.mjs: a process and all it started, counted together, and the memory the computer could give runs; and
// suggestedConcurrency (src/fittedVersion.mjs), how many runs of a part fit at once.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { totalmem } from 'node:os';
import test from 'node:test';
import { suggestedConcurrency } from '../src/fittedVersion.mjs';
import { availableMemory, listProcesses, parseProcessLines, treeBytes, watchPeakMemory } from '../src/processTreeMemory.mjs';

test('the lines ps and Windows give are read, in their units', () => {
    assert.deepEqual(parseProcessLines('  10     1  2048\n 11 10 1024\nbad line\n', 1024), [{ pid: 10, ppid: 1, bytes: 2048 * 1024 }, { pid: 11, ppid: 10, bytes: 1024 * 1024 }]);
    assert.deepEqual(parseProcessLines('12 4 5000\r\n', 1), [{ pid: 12, ppid: 4, bytes: 5000 }]);
    assert.deepEqual(parseProcessLines('', 1), []);
});

test('a tree counts the process and every one under it, and nothing beside it', () => {
    const processes = [
        { pid: 1, ppid: 0, bytes: 1 }, { pid: 10, ppid: 1, bytes: 100 }, { pid: 11, ppid: 10, bytes: 20 }, { pid: 12, ppid: 11, bytes: 3 },
        { pid: 13, ppid: 1, bytes: 1000 }, { pid: 14, ppid: 14, bytes: 7 }
    ];
    assert.equal(treeBytes(processes, 10), 123, 'The engine, its program and the program\'s own process.');
    assert.equal(treeBytes(processes, 12), 3);
    assert.equal(treeBytes(processes, 99), 0, 'A process that has ended counts nothing.');
    assert.equal(treeBytes(processes, 14), 7, 'A process listed as its own parent is counted once.');
});

test('the largest of what was seen is kept, and stopping twice gives it again', async () => {
    const sizes = [10, 50, 30];
    let call = 0;
    const list = async () => [{ pid: 5, ppid: 1, bytes: sizes[Math.min(call++, sizes.length - 1)] }];
    const watch = watchPeakMemory(5, { interval: 5, list });
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(await watch.stop(), 50);
    assert.equal(await watch.stop(), 50);
});

test('a real process tree: the grandchild\'s memory is counted with its parent\'s', async () => {
    // A child that starts a grandchild holding about 200 MB, and waits.
    const grandchild = 'const b = Buffer.alloc(200 * 1024 * 1024, 1); setInterval(() => b[0]++, 50);';
    const child = spawn(process.execPath, ['-e', `require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(grandchild)}], { stdio: 'inherit' }); setInterval(() => {}, 1000);`], { stdio: 'ignore' });
    try {
        let bytes = 0;
        for (let attempt = 0; attempt < 60 && bytes < 200 * 1024 * 1024; attempt += 1) {
            await new Promise((resolve) => setTimeout(resolve, 100));
            bytes = treeBytes(await listProcesses(), child.pid);
        }
        assert.ok(bytes >= 200 * 1024 * 1024, `The tree held ${bytes} bytes.`);
    } finally {
        // The grandchild with it: every process under the child.
        const under = (processes, pid) => processes.filter((entry) => entry.ppid === pid).flatMap((entry) => [entry.pid, ...under(processes, entry.pid)]);
        for (const pid of under(await listProcesses(), child.pid)) { try { process.kill(pid); } catch { /* already gone */ } }
        child.kill();
    }
});

test('the memory the computer could give is a positive amount, no more than it has', async () => {
    const available = await availableMemory();
    assert.ok(available > 0 && available <= totalmem(), `${available} of ${totalmem()}`);
});

test('runs at once: one per core, fewer when they would not fit in four fifths of what is free', () => {
    assert.deepEqual(suggestedConcurrency({ runBytes: 550e6, available: 4e9, cores: 8 }), { count: 5, limitedByMemory: true, fits: 5 });
    assert.deepEqual(suggestedConcurrency({ runBytes: 50e6, available: 4e9, cores: 8 }), { count: 8, limitedByMemory: false, fits: 64 });
    assert.equal(suggestedConcurrency({ runBytes: 9e9, available: 4e9, cores: 8 }).count, 1, 'Never fewer than one.');
    assert.deepEqual(suggestedConcurrency({ runBytes: 0, available: 4e9, cores: 8 }), { count: 8, limitedByMemory: false, fits: Infinity }, 'Not measured: one per core.');
});
