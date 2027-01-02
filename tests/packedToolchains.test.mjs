/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// The packed-toolchain machinery (src/packedToolchains.mjs): minisign checks, the deterministic tar and its safe reader, trimming
// with optional parts, packing, and the app's unpack, check and repair, on small trees made here.

import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { after, describe, test } from 'node:test';
import {
    checkUnpacked, downloadChecked, ensureToolchain, extractTar, listTree, packToolchain, patternMatcher, selectEntries,
    removeOtherVersions, ToolchainError, unpackedDirectory, verifyMinisign
} from '../src/packedToolchains.mjs';
import { packedFileName, zigPin } from '../src/toolchainPins.mjs';
import { fetchUpstream, upstreamCandidates } from '../scripts/packToolchains.mjs';

const scratch = await mkdtemp(join(tmpdir(), 'konjugatePackedToolchains-'));
after(() => rm(scratch, { recursive: true, force: true }));
let counter = 0;
const fresh = async (name) => { const path = join(scratch, `${name}${counter += 1}`); await mkdir(path, { recursive: true }); return path; };

// A minisign key and signer, made as minisign makes them: "Ed" + 8-byte key id + the raw Ed25519 public key.
function minisignKey() {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const keyId = Buffer.from('0123456789abcdef', 'hex');
    const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url');
    const publicText = Buffer.concat([Buffer.from('Ed'), keyId, raw]).toString('base64');
    const signFile = (data, { algorithm = 'ED', comment = 'timestamp:1 file:thing.tar.xz hashed', id = keyId } = {}) => {
        const message = algorithm === 'ED' ? createHash('blake2b512').update(data).digest() : data;
        const signature = sign(null, message, privateKey);
        const global = sign(null, Buffer.concat([signature, Buffer.from(comment)]), privateKey);
        return `untrusted comment: test\n${Buffer.concat([Buffer.from(algorithm), id, signature]).toString('base64')}\ntrusted comment: ${comment}\n${global.toString('base64')}\n`;
    };
    return { publicText, signFile };
}

describe('minisign', () => {
    const { publicText, signFile } = minisignKey();
    const data = Buffer.from('the archive');
    test('a prehashed and a legacy signature verify and give the trusted comment', () => {
        assert.equal(verifyMinisign(data, signFile(data), publicText), 'timestamp:1 file:thing.tar.xz hashed');
        assert.equal(verifyMinisign(data, signFile(data, { algorithm: 'Ed' }), publicText), 'timestamp:1 file:thing.tar.xz hashed');
    });
    test('other data, another key, or an edited trusted comment do not', () => {
        assert.throws(() => verifyMinisign(Buffer.from('another archive'), signFile(data), publicText), ToolchainError);
        assert.throws(() => verifyMinisign(data, signFile(data, { id: Buffer.alloc(8) }), publicText), /another key/);
        const edited = signFile(data).replace('file:thing', 'file:other');
        assert.throws(() => verifyMinisign(data, edited, publicText), /trusted comment/);
        assert.throws(() => verifyMinisign(data, signFile(data), minisignKey().publicText), ToolchainError);
    });
    test("Zig's pinned key is a minisign Ed25519 key", () => {
        const key = Buffer.from(zigPin.minisignPublicKey, 'base64');
        assert.equal(key.length, 42);
        assert.equal(key.subarray(0, 2).toString(), 'Ed');
    });
});

describe('patterns and trimming', () => {
    test('a pattern matches its path and everything under it', () => {
        assert.ok(patternMatcher('lib/libc/include/any-darwin-any').test('lib/libc/include/any-darwin-any/stdio.h'));
        assert.ok(!patternMatcher('lib/libc/include/any-darwin-any').test('lib/libc/include/any-darwin-anything'));
        assert.ok(patternMatcher('**/test').test('test') && patternMatcher('**/test').test('lib/python/test/a.py'));
        assert.ok(patternMatcher('lib/*.zig').test('lib/c.zig') && !patternMatcher('lib/*.zig').test('lib/std/c.zig'));
    });
    test('keep, drop and a part switched off', () => {
        const entries = ['zig', 'doc/a', 'lib/std/x.zig', 'lib/libc/darwin/libSystem.tbd', 'lib/libc/musl/x.c', 'lib/test/t'].map((path) => ({ path, type: 'file', size: 1, mode: 0o644 }));
        const pin = { keep: ['zig', 'lib/std', 'lib/libc/darwin', 'lib/test'], drop: ['**/test'], parts: { darwinHeaders: { paths: ['lib/libc/darwin'] } } };
        const paths = (list) => list.filter((entry) => entry.type === 'file').map((entry) => entry.path);
        assert.deepEqual(paths(selectEntries(entries, pin, { darwinHeaders: true })), ['zig', 'lib/std/x.zig', 'lib/libc/darwin/libSystem.tbd']);
        assert.deepEqual(paths(selectEntries(entries, pin, { darwinHeaders: false })), ['zig', 'lib/std/x.zig']);
    });
});

// A small toolchain: an executable, a long and a non-ASCII path, an empty file, a folder and a link inside it.
async function sampleTree() {
    const root = await fresh('tree');
    await mkdir(join(root, 'bin'), { recursive: true });
    await writeFile(join(root, 'bin', 'tool'), '#!/bin/sh\necho tool\n');
    await chmod(join(root, 'bin', 'tool'), 0o755);
    const deep = join(root, 'lib', 'a-folder-with-a-rather-long-name', 'and-another-one-just-as-long-as-the-first', 'and-a-third');
    await mkdir(deep, { recursive: true });
    await writeFile(join(deep, 'header-with-a-long-name-too.h'), 'int x;\n');
    await writeFile(join(root, 'lib', 'größe.txt'), 'ü\n');
    await writeFile(join(root, 'lib', 'empty'), '');
    await mkdir(join(root, 'docs'));
    await writeFile(join(root, 'docs', 'big.bin'), Buffer.alloc(300000, 7));
    if (process.platform !== 'win32') await symlink('tool', join(root, 'bin', 'tool-alias'));
    return root;
}

const identity = (extra = {}) => ({ name: 'sample', version: '1.0', platform: 'test-arch', parts: {}, ...extra });

describe('packing and unpacking', () => {
    test('a packed tree unpacks whole, executable bits and links kept, and packing twice gives the same bytes', async () => {
        const root = await sampleTree();
        const out = await fresh('out');
        const entries = await listTree(root);
        const descriptor = await packToolchain(root, entries, join(out, 'sample.tar.zst'), identity());
        const again = await packToolchain(root, entries, join(await fresh('out'), 'sample.tar.zst'), identity());
        assert.equal(again.sha256, descriptor.sha256, 'The same tree packs to the same archive.');
        const data = await fresh('data');
        const phases = new Set();
        const ready = await ensureToolchain({ resourcesDirectory: out, descriptorFile: 'sample.tar.zst.json', dataDirectory: data, onProgress: ({ phase }) => phases.add(phase) });
        assert.equal(ready.prepared, true);
        assert.deepEqual([...phases], ['checking', 'unpacking', 'verifying']);
        assert.deepEqual(await checkUnpacked(ready.directory), []);
        assert.equal(await readFile(join(ready.directory, 'lib', 'größe.txt'), 'utf8'), 'ü\n');
        assert.equal((await stat(join(ready.directory, 'docs', 'big.bin'))).size, 300000);
        if (process.platform !== 'win32') {
            assert.ok((await stat(join(ready.directory, 'bin', 'tool'))).mode & 0o100, 'The executable stays executable.');
            assert.ok(!((await stat(join(ready.directory, 'lib', 'empty'))).mode & 0o100));
            assert.equal(await readFile(join(ready.directory, 'bin', 'tool-alias'), 'utf8'), '#!/bin/sh\necho tool\n');
        }
        const second = await ensureToolchain({ resourcesDirectory: out, descriptorFile: 'sample.tar.zst.json', dataDirectory: data });
        assert.equal(second.prepared, false, 'Ready already: nothing is unpacked again.');
        await rm(join(ready.directory, 'docs', 'big.bin'));
        assert.match((await checkUnpacked(ready.directory))[0], /big\.bin is missing/);
        const repaired = await ensureToolchain({ resourcesDirectory: out, descriptorFile: 'sample.tar.zst.json', dataDirectory: data });
        assert.equal(repaired.prepared, true, 'A damaged unpacked toolchain is unpacked again.');
        assert.deepEqual(await checkUnpacked(repaired.directory), []);
    });

    test('two callers at once unpack it once', async () => {
        const root = await sampleTree();
        const out = await fresh('out');
        await packToolchain(root, await listTree(root), join(out, 'sample.tar.zst'), identity());
        const data = await fresh('data');
        const options = { resourcesDirectory: out, descriptorFile: 'sample.tar.zst.json', dataDirectory: data };
        const results = await Promise.all([ensureToolchain(options), ensureToolchain(options)]);
        assert.deepEqual(results.map((result) => result.prepared).sort(), [false, true]);
    });

    test('a damaged shipped archive is downloaded again from the repair address, checked; a wrong download is refused', async () => {
        const root = await sampleTree();
        const out = await fresh('out');
        const descriptor = await packToolchain(root, await listTree(root), join(out, 'sample.tar.zst'), identity());
        const good = await readFile(join(out, 'sample.tar.zst'));
        await writeFile(join(out, 'sample.tar.zst'), Buffer.concat([good.subarray(0, 100), Buffer.from('damage'), good.subarray(106)]));
        const options = (fetchImpl) => ({ resourcesDirectory: out, descriptorFile: 'sample.tar.zst.json', dataDirectory: data, repairUrl: 'https://example.invalid/sample.tar.zst', fetchImpl });
        const data = await fresh('data');
        await assert.rejects(ensureToolchain({ resourcesDirectory: out, descriptorFile: 'sample.tar.zst.json', dataDirectory: data }), (error) => error.code === 'archiveDamaged');
        const wrong = async () => new Response(Buffer.from('not it'));
        await assert.rejects(ensureToolchain(options(wrong)), (error) => error.code === 'download');
        const fetched = [];
        const right = async (url) => { fetched.push(url); return new Response(good); };
        const ready = await ensureToolchain(options(right));
        assert.deepEqual(fetched, ['https://example.invalid/sample.tar.zst']);
        assert.equal(ready.directory, unpackedDirectory(data, descriptor));
        assert.deepEqual(await checkUnpacked(ready.directory), []);
        await rm(ready.directory, { recursive: true });
        await ensureToolchain(options(async () => { throw new Error('no network'); }));
        assert.equal(fetched.length, 1, 'The checked download is kept and used again without the network.');
    });

    test('a download larger or other than expected is not kept', async () => {
        const folder = await fresh('download');
        const bytes = Buffer.from('twelve bytes');
        const sha256 = createHash('sha256').update(bytes).digest('hex');
        await assert.rejects(downloadChecked('u', join(folder, 'a'), { size: 5, sha256 }, { fetchImpl: async () => new Response(bytes) }), /larger/);
        await assert.rejects(stat(join(folder, 'a')));
        assert.equal(await downloadChecked('u', join(folder, 'b'), { size: bytes.length, sha256 }, { fetchImpl: async () => new Response(bytes) }), join(folder, 'b'));
    });

    // An update puts the new archive where the old one was: the copy only this installation used goes; one another installation (its
    // archives in another folder, still there) unpacked stays.
    test('an unpacked toolchain of another archive is removed when a new one is put in place', async () => {
        const root = await sampleTree();
        const data = await fresh('data');
        const installation = await fresh('out');
        const other = await fresh('out');
        const old = await packToolchain(root, await listTree(root), join(installation, 'sample.tar.zst'), identity({ version: '0.9' }));
        await ensureToolchain({ resourcesDirectory: installation, descriptorFile: 'sample.tar.zst.json', dataDirectory: data });
        const others = await packToolchain(root, await listTree(root), join(other, 'sample.tar.zst'), identity({ version: '0.8' }));
        await ensureToolchain({ resourcesDirectory: other, descriptorFile: 'sample.tar.zst.json', dataDirectory: data });
        await packToolchain(root, await listTree(root), join(installation, 'sample.tar.zst'), identity());
        await ensureToolchain({ resourcesDirectory: installation, descriptorFile: 'sample.tar.zst.json', dataDirectory: data });
        await assert.rejects(stat(unpackedDirectory(data, old)));
        await stat(unpackedDirectory(data, others));
    });
});

// A raw tar entry, for archives Konjugate's own writer would never make.
function rawEntry(name, { type = '0', body = Buffer.alloc(0), link = '' } = {}) {
    const header = Buffer.alloc(512);
    header.write(name, 0, 100);
    header.write('0000644\0', 100);
    header.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124);
    header.write(type, 156);
    header.write(link, 157, 100);
    header.write('ustar\0', 257);
    return Buffer.concat([header, body, Buffer.alloc((512 - (body.length % 512)) % 512)]);
}
const tarOf = (...entries) => Readable.from([Buffer.concat([...entries, Buffer.alloc(1024)])]);

describe('the reader refuses what would leave its folder', () => {
    for (const [label, entry] of [
        ['a .. path', rawEntry('../escape.txt', { body: Buffer.from('x') })],
        ['an absolute path', rawEntry('/etc/escape', { body: Buffer.from('x') })],
        ['a link out', rawEntry('out', { type: '2', link: '../../somewhere' })],
        ['an absolute link', rawEntry('out', { type: '2', link: '/etc/passwd' })],
        ['a device', rawEntry('device', { type: '3' })]
    ]) {
        test(label, async () => {
            const root = await fresh('extract');
            await assert.rejects(extractTar(tarOf(entry), root), (error) => error instanceof ToolchainError && error.code === 'unsafePath');
        });
    }
    test('a cut-off archive', async () => {
        const root = await fresh('extract');
        const full = rawEntry('file', { body: Buffer.alloc(2000, 1) });
        await assert.rejects(extractTar(Readable.from([full.subarray(0, 1000)]), root), (error) => error.code === 'truncated');
    });
});

test("the pins name a packed file per platform and a part for the macOS headers", () => {
    assert.equal(packedFileName(zigPin, 'darwin-arm64'), 'zig-0.17.1-darwin-arm64.tar.zst');
    assert.deepEqual(Object.keys(zigPin.sources).sort(), ['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64', 'win32-arm64', 'win32-x64']);
    assert.deepEqual(zigPin.parts.darwinHeaders.paths, ['lib/libc/include/any-darwin-any', 'lib/libc/darwin']);
});

test('macOS: the pack step signs the Mach-O files of a toolchain, and only those', { skip: process.platform !== 'darwin' && 'codesign is macOS\'s' }, async () => {
    const { signMachOFiles } = await import('../scripts/packToolchains.mjs');
    const { execFileSync } = await import('node:child_process');
    const root = await fresh('signing');
    await writeFile(join(root, 'main.c'), 'int main(void) { return 0; }\n');
    execFileSync('xcrun', ['clang', '-o', join(root, 'tool'), join(root, 'main.c')]);
    const entries = await listTree(root);
    assert.deepEqual(await signMachOFiles(root, entries, '-'), ['tool']);
    assert.match(execFileSync('codesign', ['-dv', join(root, 'tool')], { stdio: ['ignore', 'pipe', 'pipe'] }).toString() + execFileSync('sh', ['-c', `codesign -dv "${join(root, 'tool')}" 2>&1`]).toString(), /Signature=adhoc/);
});

describe('a pack that does not complete fails and leaves nothing behind', () => {
    test('a stream that ends early (a valid archive of less than was packed) is refused', async () => {
        const { compose, Transform } = await import('node:stream');
        const zlib = (await import('node:zlib')).default;
        const root = await sampleTree();
        const out = await fresh('out');
        let kept = 0;
        // What zstd's workers did to the whole Zig tree: the archive ended before the tar did.
        const shortened = compose(new Transform({ transform(chunk, _encoding, done) { const room = Math.max(0, 4096 - kept); kept += chunk.length; done(null, room ? chunk.subarray(0, room) : undefined); } }), zlib.createZstdCompress());
        await assert.rejects(packToolchain(root, await listTree(root), join(out, 'sample.tar.zst'), identity(), { compressor: shortened }), (error) => error.code === 'truncated');
        await assert.rejects(stat(join(out, 'sample.tar.zst')), 'No archive is left behind.');
        await assert.rejects(stat(join(out, 'sample.tar.zst.json')), 'No descriptor is left behind.');
    });
    test('a file that changed while it was packed is refused', async () => {
        const root = await sampleTree();
        const out = await fresh('out');
        const entries = (await listTree(root)).map((entry) => (entry.path === 'docs/big.bin' ? { ...entry, size: entry.size + 10 } : entry));
        await assert.rejects(packToolchain(root, entries, join(out, 'sample.tar.zst'), identity()), (error) => error.code === 'changed');
        await assert.rejects(stat(join(out, 'sample.tar.zst')));
    });
    test('the pack script exits non-zero when a pack fails, with nothing in its output folder', async () => {
        const { spawnSync } = await import('node:child_process');
        const { readdir } = await import('node:fs/promises');
        const out = await fresh('out');
        const empty = join(await fresh('from'), 'zig-aarch64-macos-0.17.1.tar.xz');
        await writeFile(empty, '');
        const result = spawnSync(process.execPath, [join(import.meta.dirname, '..', 'scripts', 'packToolchains.mjs'), '--toolchain', 'zig', '--platform', 'darwin', '--arch', 'arm64', '--from', empty, '--out', out], { encoding: 'utf8' });
        assert.notEqual(result.status, 0, result.stdout + result.stderr);
        assert.deepEqual(await readdir(out), []);
    });
});

describe('fetching an upstream archive', () => {
    const { publicText, signFile } = minisignKey();
    const archive = Buffer.from('the pinned archive');
    const source = { url: 'https://upstream.example/download/1.0/thing.tar.xz', size: archive.length, sha256: createHash('sha256').update(archive).digest('hex') };
    const pin = { name: 'thing', version: '1.0', minisignPublicKey: publicText, mirrors: ['https://a.example/thing', 'https://b.example', 'https://c.example/x'], sources: { 'linux-x64': source } };
    const signature = signFile(archive);
    // A fake network: each URL answers with what `routes` gives (a Buffer or string, an HTTP status, or 'stall'); everything asked is noted.
    const network = (routes) => {
        const asked = [];
        const fetchImpl = async (url, { signal } = {}) => {
            asked.push(url);
            const answer = routes[url] ?? 404;
            if (typeof answer === 'number') return new Response('', { status: answer });
            if (answer === 'stall') {
                return new Response(new ReadableStream({ start(controller) { signal?.addEventListener('abort', () => controller.error(new Error('aborted'))); } }));
            }
            return new Response(answer);
        };
        return { asked, fetchImpl };
    };
    const quiet = () => {};

    test('the mirrors come first, shuffled, each with ?source=, and the pinned URL last', () => {
        const order = upstreamCandidates(pin, source, { random: () => 0 });
        assert.deepEqual(order.map((c) => c.archive), [
            'https://b.example/thing.tar.xz?source=konjugate', 'https://c.example/x/thing.tar.xz?source=konjugate',
            'https://a.example/thing/thing.tar.xz?source=konjugate', source.url
        ]);
        assert.equal(order[0].signature, 'https://b.example/thing.tar.xz.minisig?source=konjugate');
        assert.equal(order.at(-1).signature, `${source.url}.minisig`);
        const orders = new Set(Array.from({ length: 40 }, (_, i) => upstreamCandidates(pin, source, { random: () => (i * 0.37) % 1 })[0].archive));
        assert.ok(orders.size > 1, 'The first mirror changes from run to run.');
        assert.deepEqual(upstreamCandidates({ ...pin, mirrors: undefined }, source).map((c) => c.archive), [source.url], 'A pin without mirrors uses its URL alone.');
    });

    test('Zig is pinned with its community mirrors, each written as a base URL', () => {
        assert.ok(zigPin.mirrors.length >= 3);
        for (const mirror of zigPin.mirrors) assert.match(mirror, /^https:\/\/[^/]+(\/[^/]+)*[^/]$/, `${mirror} is https and has no trailing slash`);
        assert.equal(new Set(zigPin.mirrors).size, zigPin.mirrors.length);
    });

    test('a mirror that fails, stalls, serves another file or a bad signature is passed over', async () => {
        const cache = await fresh('upstream');
        const order = upstreamCandidates(pin, source, { random: () => 0 });
        const { asked, fetchImpl } = network({
            [order[0].archive]: 'stall',
            [order[1].archive]: Buffer.from('not the pinned file'),
            [order[2].archive]: archive, [order[2].signature]: signFile(Buffer.from('another archive')),
            [order[3].signature]: signature
        });
        const path = await fetchUpstream(pin, 'linux-x64', { cache, fetchImpl, log: quiet, random: () => 0, stallMs: 50 });
        assert.deepEqual(await readFile(path), archive);
        assert.deepEqual(asked, [order[0].archive, order[1].archive, order[2].archive, order[2].signature, order[3].signature],
            'The archive the third mirror served matched the pin, so only the signature was asked again, of the last source.');
    });

    test('a checked archive in the cache is used again with only its signature fetched', async () => {
        const cache = await fresh('upstream');
        const order = upstreamCandidates(pin, source, { random: () => 0 });
        await writeFile(join(cache, 'thing.tar.xz'), archive);
        const { asked, fetchImpl } = network({ [order[0].signature]: signature });
        await fetchUpstream(pin, 'linux-x64', { cache, fetchImpl, log: quiet, random: () => 0 });
        assert.deepEqual(asked, [order[0].signature]);
    });

    test('when every source fails, the error names each failure and nothing is kept', async () => {
        const cache = await fresh('upstream');
        const { fetchImpl } = network({});
        await assert.rejects(fetchUpstream(pin, 'linux-x64', { cache, fetchImpl, log: quiet }), (error) => {
            assert.equal(error.code, 'download');
            assert.equal(error.details.failures.length, 4);
            assert.match(error.message, /could not be fetched from any source/);
            return true;
        });
        await assert.rejects(stat(join(cache, 'thing.tar.xz')));
    });
});

test('removeOtherVersions removes only other unpacked copies: not Zig\'s cache, a lock or a copy being unpacked', async () => {
    const data = await mkdtemp(join(tmpdir(), 'konjugateRemoveVersions-'));
    try {
        const names = ['zig-0.15.1-macos-aarch64-0123456789ab', 'zig-0.15.2-macos-aarch64-abcdef012345', 'zig-cache', 'zig-0.15.2-macos-aarch64-abcdef012345.lock',
            'zig-0.15.2-macos-aarch64-abcdef012345.partial-0a1b2c3d', 'python-3.13-macos-aarch64-0123456789ab'];
        for (const name of names) await mkdir(join(data, 'toolchains', name), { recursive: true });
        await removeOtherVersions(data, 'zig', join(data, 'toolchains', names[1]));
        const left = (await readdir(join(data, 'toolchains'))).sort();
        assert.deepEqual(left, names.slice(1).sort());
    } finally {
        await rm(data, { recursive: true, force: true });
    }
});

test('removeOtherVersions keeps a copy another installation on this computer still uses, and removes one only this or a removed one used', async () => {
    const data = await mkdtemp(join(tmpdir(), 'konjugateRemoveVersions-'));
    try {
        const self = join(data, 'app');
        const other = join(data, 'pipEngine');
        await mkdir(self);
        await mkdir(other);
        const copies = { 'zig-0.15.0-macos-aarch64-000000000000': [self], 'zig-0.15.1-macos-aarch64-111111111111': [self, other],
            'zig-0.15.2-macos-aarch64-222222222222': [join(data, 'uninstalled')], 'zig-0.15.3-macos-aarch64-333333333333': [] };
        for (const [name, owners] of Object.entries(copies)) {
            await mkdir(join(data, 'toolchains', name), { recursive: true });
            if (owners.length) await writeFile(join(data, 'toolchains', name, '.konjugate-owners'), owners.map((owner) => `${owner}\n`).join(''));
        }
        const keep = join(data, 'toolchains', 'zig-0.15.9-macos-aarch64-999999999999');
        await mkdir(keep);
        await removeOtherVersions(data, 'zig', keep, self);
        assert.deepEqual((await readdir(join(data, 'toolchains'))).sort(), ['zig-0.15.1-macos-aarch64-111111111111', 'zig-0.15.9-macos-aarch64-999999999999']);
    } finally {
        await rm(data, { recursive: true, force: true });
    }
});
