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
    if (listener && !telling) {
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
