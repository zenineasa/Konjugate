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
