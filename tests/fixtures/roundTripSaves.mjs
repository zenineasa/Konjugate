/* Copyright © 2026 Zenin Easa Panthakkalakath */

// For the app-level round trip (tests/interactionRunner.mjs, "every project file in the repository is saved back as this version saved
// it"; docs/proposals/largerProjects.md, the hard rule): the project files, and a fingerprint of what the app's Save wrote, which leaves
// out only what every Save writes anew by design, the ownership block's save times and the Konjugate version that saved it
// (src/ownership.mjs, stampOwnership). Everything else is fingerprinted: the document's text as written, every result section and its
// details, every kept file, the container's version and flags.

import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { decodeProjectBundle } from '../../src/projectFile.mjs';

export const searched = ['examples', 'benchmarks', 'tests/fixtures', 'tests/engine/fixtures'];

export async function projectFilesIn(root) {
    const found = [];
    const walk = async (directory) => {
        let entries;
        try {
            entries = await readdir(directory, { withFileTypes: true });
        } catch {
            return;
        }
        for (const entry of entries) {
            const path = join(directory, entry.name);
            if (entry.isDirectory()) await walk(path);
            else if (entry.name.endsWith('.kjt')) found.push(path);
        }
    };
    for (const directory of searched) await walk(join(root, directory));
    return found.sort();
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

// The saved file's fingerprint, its save stamps aside, and the document as written with them aside (to show what differs).
export async function savedFingerprint(bytes) {
    const header = JSON.parse(bytes.subarray(10, 10 + bytes.readUInt32BE(6)).toString('utf8'));
    const bundle = await decodeProjectBundle(bytes);
    const document = JSON.parse(bundle.content);
    if (document.ownership) {
        delete document.ownership.lastSavedAt;
        delete document.ownership.firstSavedAt;
        delete document.ownership.savedWith;
    }
    // The text the app writes, indented by four with a final newline (src/renderer/renderer.mjs, projectFileContent): if the stamps were
    // the only difference, the rest of the text is this, character for character.
    const text = `${JSON.stringify(document, null, 4)}\n`;
    const resultSections = (bundle.resultBranches ?? []).map(({ buffer, length, ...details }) => ({ ...details, sha256: sha256(buffer) }));
    const attachments = bundle.attachments.map(({ kind, name, sha256: hash }) => ({ kind, name, sha256: hash }));
    const fingerprint = sha256(JSON.stringify({
        version: bytes[4], flags: bytes[5], headerKeys: Object.keys(header).sort(), text, resultSections, attachments
    }));
    return { fingerprint, text };
}
