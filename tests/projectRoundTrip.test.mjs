/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Backwards compatibility, the hard rule of docs/proposals/largerProjects.md: every project file in the repository (the examples, the
// benchmarks, the engine's fixtures and the files older versions saved, in tests/fixtures/olderVersions) is read and written again by
// this version's project file layer exactly as it was: the same bytes, every container version, with its results, its result branches,
// its kept files and, encrypted, the same header and plaintext (the salt and nonce are new at every save, so the bytes cannot be). A
// second read and write gives the same bytes again. What the app's own Save adds (the ownership block's save time and version) is
// proved by an interaction scenario; this is the layer under it.

import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile, readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeProjectBundle, encodeProjectFile, inspectProjectFile } from '../src/projectFile.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const searched = ['examples', 'benchmarks', 'tests/fixtures', 'tests/engine/fixtures'];

// Files whose bytes this version's writer does not make, though it reads and writes their content unchanged: each with why.
const writtenElsewhere = new Map([
    ['tests/engine/fixtures/logisticsPortNetwork.kjt', 'compressed by another gzip than Node\'s: the same text, other deflate bytes']
]);

async function projectFiles(directory) {
    const found = [];
    let entries;
    try {
        entries = await readdir(directory, { withFileTypes: true });
    } catch {
        return found;
    }
    for (const entry of entries) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) found.push(...await projectFiles(path));
        else if (entry.name.endsWith('.kjt')) found.push(path);
    }
    return found;
}

function headerOf(bytes) {
    return JSON.parse(bytes.subarray(10, 10 + bytes.readUInt32BE(6)).toString('utf8'));
}

// Read and written again as the app's file layer does: the same results (one, or a tree of branches with their metadata), the same kept
// files, the same owner's notice and, given one, the same password.
async function resave(bytes, { password = null, scryptCost } = {}) {
    const header = headerOf(bytes);
    const bundle = await decodeProjectBundle(bytes, { password });
    const options = {
        password,
        ...(scryptCost ? { scryptCost } : {}),
        publicNotice: header.publicNotice ?? null,
        attachments: bundle.attachments.length ? bundle.attachments.map(({ kind, name, buffer }) => ({ kind, name, buffer })) : null
    };
    if (Array.isArray(header.resultSections) && header.resultSections.length) {
        options.resultBranches = bundle.resultBranches.map(({ length, ...branch }) => branch);
    } else if (bundle.result) {
        options.result = bundle.result;
    }
    return { bundle, bytes: await encodeProjectFile(bundle.content, options) };
}

const projects = (await Promise.all(searched.map((directory) => projectFiles(join(root, directory))))).flat().sort();

test('every project file in the repository is found', () => {
    assert.ok(projects.length >= 99, `Only ${projects.length} project files were found.`);
    assert.ok(projects.some((path) => path.includes('olderVersions/v0.3.2')), 'The files v0.3.2 saved are missing.');
    assert.ok(projects.some((path) => path.includes('olderVersions/v1.4.15/withResults')), 'The file v1.4.15 saved with its result is missing.');
    for (const name of writtenElsewhere.keys()) assert.ok(projects.includes(join(root, name)), `${name} is listed as written elsewhere but is not there.`);
});

test('every project file is written again byte for byte as it was, and again the same', async () => {
    const changed = [];
    for (const path of projects) {
        const name = relative(root, path);
        const original = await readFile(path);
        assert.equal(inspectProjectFile(original).encrypted, false, `${name} is encrypted; this test reads plain files.`);
        const once = await resave(original);
        const twice = await resave(once.bytes);
        const third = await resave(twice.bytes);
        const onceHeader = headerOf(once.bytes);
        assert.equal(onceHeader.modelChunks, undefined, `${name} was not written in form 1.`);
        assert.equal(onceHeader.modelPreludeLength, undefined, `${name} was not written in form 1.`);
        assert.ok(twice.bytes.equals(once.bytes), `${name} changes each time it is written.`);
        assert.ok(third.bytes.equals(twice.bytes), `${name} changes after load->save->load->save.`);
        assert.equal(twice.bundle.content, once.bundle.content, `${name}'s project changes when it is written.`);
        assert.equal(third.bundle.content, twice.bundle.content, `${name}'s content changes after load->save->load->save.`);
        if (writtenElsewhere.has(name)) {
            assert.equal((await decodeProjectBundle(once.bytes)).content, once.bundle.content, `${name}'s project changes when it is written.`);
            continue;
        }
        if (!once.bytes.equals(original)) changed.push(name);
    }
    assert.deepEqual(changed, [], `Written again, these are not the bytes they were: ${changed.join(', ')}`);
});

// The repository has no encrypted file, none that keeps a file of its own (container version 2) and none with a tree of result branches,
// so each is made here from a released file and read and written again.
const withResults = join(root, 'tests/fixtures/olderVersions/v1.4.15/withResults/thermalManagement.kjt');

test('a project that keeps a file of its own (container version 2) is written again byte for byte', async () => {
    const { content, result } = await decodeProjectBundle(await readFile(withResults));
    const kept = Buffer.from('PK\u0003\u0004 an FMU archive stands in here');
    const file = await encodeProjectFile(content, { result, attachments: [{ kind: 'fmu', name: 'Stand-in.fmu', buffer: kept }] });
    assert.equal(file[4], 2);
    const once = await resave(file);
    assert.ok(once.bytes.equals(file), 'A version 2 file is not written again as it was.');
    assert.ok(once.bundle.attachments[0].buffer.equals(kept));
    assert.ok((await resave(once.bytes)).bytes.equals(file));
});

test('a project with a tree of result branches is written again byte for byte, branches and their details included', async () => {
    const { content, result } = await decodeProjectBundle(await readFile(withResults));
    const branches = [
        { buffer: result, branchUuid: '0b5f0c1e-0000-4000-8000-000000000001', label: 'Original' },
        { buffer: result, branchUuid: '0b5f0c1e-0000-4000-8000-000000000002', parentBranchUuid: '0b5f0c1e-0000-4000-8000-000000000001', forkTime: 2.5, label: 'Fork' }
    ];
    const file = await encodeProjectFile(content, { resultBranches: branches });
    const once = await resave(file);
    assert.ok(once.bytes.equals(file), 'A file with result branches is not written again as it was.');
    assert.deepEqual(once.bundle.resultBranches.map(({ buffer, length, ...details }) => details), branches.map(({ buffer, ...details }) => details));
});

test('an encrypted project is written again with the same header and plaintext, its notice and results kept', async () => {
    const { content, result } = await decodeProjectBundle(await readFile(withResults));
    const password = 'correct horse battery staple';
    const publicNotice = 'Ask the owner for the password.';
    const file = await encodeProjectFile(content, { password, scryptCost: 2 ** 14, result, publicNotice });
    const once = await resave(file, { password, scryptCost: 2 ** 14 });
    const twice = await resave(once.bytes, { password, scryptCost: 2 ** 14 });
    // Without the parts every save draws anew (the salt, the nonce and the tag they give), the header is the same.
    const fixed = (bytes) => {
        const { kdf, cipher, ...rest } = headerOf(bytes);
        return { ...rest, kdf: { ...kdf, salt: null }, cipher: { ...cipher, iv: null, tag: null } };
    };
    assert.deepEqual(fixed(once.bytes), fixed(file));
    assert.deepEqual(fixed(twice.bytes), fixed(file));
    assert.equal(headerOf(once.bytes).publicNotice, publicNotice);
    for (const bytes of [once.bytes, twice.bytes]) {
        const opened = await decodeProjectBundle(bytes, { password });
        assert.equal(opened.content, content);
        assert.ok(opened.result.equals(result));
        assert.equal(bytes.length, file.length, 'The ciphertext is not the same length as the plaintext it was.');
    }
});
