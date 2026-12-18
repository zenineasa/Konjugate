/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A small in-memory backstop for anything logged via console.error/console.warn in the main
// process (see main.mjs) -- including paths nobody has explicitly wired up to a UI element yet.
// The renderer surfaces this as a quiet badge/log panel rather than interrupting the user.

const maxEntries = 200;
const entries = [];
let nextId = 1;
let listener = null;
// Whether the listener is passing an entry on: one recorded meanwhile is kept but not passed on. Passing an entry to a window whose page
// has gone makes Electron log an error, which would be passed on to that window again, and so on until the stack ran out.
let telling = false;
// Electron's own error for a message that could not reach a page is kept but never passed on, whenever it comes: it comes later, as a Node
// warning printed through console.error, after `telling` is over, so passing it on made the next one, and that the next, until the main
// process ran out of memory (the packaged interaction tests of v3.0.4 on macOS and Linux arm64: 30,000 of them, then V8 out of memory).
const couldNotReachPage = /Error sending from webContents|Render frame was disposed/;

export function recordDiagnostic({ severity = 'error', message, detail }) {
    const entry = {
        id: nextId++,
        severity,
        message: String(message ?? ''),
        ...(detail ? { detail: String(detail) } : {}),
        timestamp: Date.now()
    };
    entries.push(entry);
    if (entries.length > maxEntries) entries.shift();
    if (listener && !telling && !couldNotReachPage.test(entry.message)) {
        telling = true;
        try {
            listener(entry);
        } finally {
            telling = false;
        }
    }
    return entry;
}

export function listDiagnostics() {
    return entries.slice();
}

export function onDiagnostic(callback) {
    listener = callback;
}
