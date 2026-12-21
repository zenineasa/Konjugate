/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Include the Konjugate project (docs/proposals/ssp.md, stage 5, "Entry point and choices"): the project an SSP was exported from, kept
// in the package under extra/com.konjugate/ (SSP's place for a tool's own files), so Konjugate opening the SSP can offer the editable
// project instead of the FMUs. Two files:
// - project.kjt: the project as Save writes it with the model only (encrypted with the project's password when it has one). The FMUs its
//   nodes keep are not attached to it a second time: they are in the package's resources/ already, byte for byte, and opening the
//   project installs them from there by the SHA-256 each node names (`packageFmuAttachments`).
// - project.json: what Konjugate needs to know before opening it: the file's name, the Konjugate that wrote it and what the project
//   `requires`, whether it is encrypted, and the SHA-256 of every file of the system as the export wrote it (the root SSDs and resources/),
//   so a package another tool changed since is told apart: the project may no longer be the system the SSP holds.
// Node only (node:crypto): src/sspExport.mjs (main), src/main.mjs and the tests use it.

import { createHash } from 'node:crypto';
import { unknownProjectRequirement } from './projectRequirements.mjs';

export const konjugateExtraFolder = 'extra/com.konjugate/';
export const includedProjectPath = `${konjugateExtraFolder}project.kjt`;
export const includedRecordPath = `${konjugateExtraFolder}project.json`;
const recordFormat = 'konjugate-ssp-project';
const recordVersion = 1;

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const encode = (value) => (typeof value === 'string' ? new TextEncoder().encode(value) : value);
// The files that are the system: the root SSDs and resources/. The Readme (documentation/) and tools' own files (extra/) are not.
const isSystemFile = (path) => (!path.includes('/') && path.toLowerCase().endsWith('.ssd')) || path.startsWith('resources/');

// `entries` (path → bytes or text, as src/sspPackage.mjs writeSspArchive takes them) with the project added: `kjt` its bytes,
// `fileName` its name, `requires` what its document requires, `konjugateVersion` the Konjugate writing it, `encrypted` whether a
// password protects it. Returns a new map.
export function withIncludedProject(entries, { kjt, fileName, requires = [], konjugateVersion = '', encrypted = false }) {
    const files = {};
    for (const path of Object.keys(entries).filter(isSystemFile).sort()) files[path] = sha256(encode(entries[path]));
    const record = {
        format: recordFormat, version: recordVersion, project: 'project.kjt', fileName: String(fileName || 'Project.kjt'),
        konjugateVersion: String(konjugateVersion ?? ''), requires: [...requires].map(String), encrypted: Boolean(encrypted), files
    };
    return { ...entries, [includedProjectPath]: kjt, [includedRecordPath]: `${JSON.stringify(record, null, 2)}\n` };
}

// The project an SSP package `pkg` (src/sspPackage.mjs) includes, or null when it includes none (or a record Konjugate cannot read as
// one): { fileName, konjugateVersion, requires, encrypted, unknownRequirement, newerRecord, changed, bytes() }.
// - `unknownRequirement`: the first thing the project requires that this Konjugate does not know (it was written by a newer one), or
//   null; `newerRecord`: the record itself is of a later version than this Konjugate reads. Either way the project is not offered.
// - `changed`: the files of the system that are not as the export wrote them, each { path, how: 'changed' | 'missing' | 'added' }, in
//   path order (by code unit, as on every computer): another tool saved the package since, and the project may no longer be the system it holds.
export function readIncludedProject(pkg) {
    if (pkg?.kind !== 'ssp') return null;
    const recordBytes = pkg.read(includedRecordPath);
    const kjt = pkg.read(includedProjectPath);
    if (!recordBytes || !kjt) return null;
    let record;
    try {
        record = JSON.parse(new TextDecoder().decode(recordBytes));
    } catch {
        return null;
    }
    if (record?.format !== recordFormat || !Number.isSafeInteger(record.version) || record.version < 1) return null;
    const requires = Array.isArray(record.requires) ? record.requires.filter((entry) => typeof entry === 'string') : [];
    const recorded = record.files && typeof record.files === 'object' ? record.files : {};
    const changed = [];
    for (const [path, hash] of Object.entries(recorded)) {
        const bytes = pkg.read(path);
        if (!bytes) changed.push({ path, how: 'missing' });
        else if (sha256(bytes) !== hash) changed.push({ path, how: 'changed' });
    }
    for (const path of pkg.names ?? []) if (isSystemFile(path) && !Object.hasOwn(recorded, path)) changed.push({ path, how: 'added' });
    changed.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    return {
        fileName: typeof record.fileName === 'string' && record.fileName ? record.fileName : 'Project.kjt',
        konjugateVersion: typeof record.konjugateVersion === 'string' ? record.konjugateVersion : '',
        requires, encrypted: record.encrypted === true,
        unknownRequirement: unknownProjectRequirement({ requires }),
        newerRecord: record.version > recordVersion,
        changed,
        bytes: () => kjt
    };
}

// The FMUs of the package a project's nodes name by SHA-256 (`content`, the project's document or its text), as the attachments
// src/fmuPackage.mjs installProjectAttachments installs: [{ kind: 'fmu', name, sha256, buffer }]. An FMU another tool changed has another
// SHA-256, and is not taken for the node's.
export function packageFmuAttachments(pkg, content) {
    let document = content;
    if (typeof content === 'string') {
        try { document = JSON.parse(content); } catch { return []; }
    }
    const wanted = new Set();
    for (const node of document?.nodes ?? []) if (node.implementation?.kind === 'fmi' && node.implementation.fmuSha256) wanted.add(node.implementation.fmuSha256);
    if (!wanted.size) return [];
    const attachments = [];
    for (const path of pkg.names ?? []) {
        if (!path.startsWith('resources/') || !path.toLowerCase().endsWith('.fmu')) continue;
        const bytes = pkg.read(path);
        const hash = bytes ? sha256(bytes) : null;
        if (!hash || !wanted.has(hash)) continue;
        wanted.delete(hash);
        attachments.push({ kind: 'fmu', name: path.slice('resources/'.length), sha256: hash, buffer: Buffer.from(bytes) });
    }
    return attachments;
}
