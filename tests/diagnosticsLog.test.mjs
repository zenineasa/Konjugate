/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The main process's log of errors and warnings (src/diagnosticsLog.mjs): what is logged while an entry is being passed on is kept, and is
// not passed on again, so a failure to pass one on that is itself logged does not go round until the stack runs out.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listDiagnostics, onDiagnostic, recordDiagnostic } from '../src/diagnosticsLog.mjs';

test('an error logged while an entry is passed on is kept, and not passed on again', () => {
    const told = [];
    // As a window whose page has gone: passing an entry on fails, and the failure is logged.
    onDiagnostic((entry) => {
        told.push(entry.message);
        recordDiagnostic({ message: `Error sending ${entry.message}` });
    });
    recordDiagnostic({ message: 'first' });
    assert.deepEqual(told, ['first']);
    assert.deepEqual(listDiagnostics().slice(-2).map((entry) => entry.message), ['first', 'Error sending first']);
    // And the next is passed on as usual.
    recordDiagnostic({ message: 'second' });
    assert.deepEqual(told, ['first', 'second']);
    onDiagnostic(null);
});

test('a listener that throws does not stop the next entry being passed on', () => {
    const told = [];
    onDiagnostic((entry) => {
        told.push(entry.message);
        if (entry.message === 'breaks') throw new Error('the window is gone');
    });
    assert.throws(() => recordDiagnostic({ message: 'breaks' }), /the window is gone/);
    recordDiagnostic({ message: 'after' });
    assert.deepEqual(told, ['breaks', 'after']);
    onDiagnostic(null);
});

// Electron says it could not reach a page later, as a Node warning printed through console.error, after the entry has been passed on: kept,
// and never passed on, or each would make the next until the main process ran out of memory (the v3.0.4 packaged tests on arm64).
test('Electron\'s error for a page it could not reach, logged later, is kept and never passed on, so it does not go round', async () => {
    const told = [];
    let rounds = 0;
    onDiagnostic((entry) => {
        told.push(entry.message);
        // As a window whose page has gone: Electron's warning comes a moment later, and is logged like any other.
        if (rounds++ < 20) setImmediate(() => recordDiagnostic({ severity: 'error', message: '(node:1) electron: Error sending from webContents: Render frame was disposed before WebFrameMain could be accessed' }));
    });
    recordDiagnostic({ message: 'the test failed' });
    for (let wait = 0; wait < 25; wait += 1) await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(told, ['the test failed'], 'Only the first entry was passed on.');
    assert.equal(listDiagnostics().at(-1).message.includes('Error sending from webContents'), true, 'Electron\'s error is kept in the log.');
    onDiagnostic(null);
});
