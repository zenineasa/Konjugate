/* Copyright © 2026 Zenin Easa Panthakkalakath */
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { chmod, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createAppImageInstaller } from '../src/appImageUpdater.mjs';
import { createUpdateManifest, signUpdateManifest } from '../src/updateManifest.mjs';
import { createHash } from 'node:crypto';
import { control062, zsyncVersions } from './fixtures/zsyncData.mjs';

// An AppImage updated in place (src/appImageUpdater.mjs, docs/proposals/autoUpdates.md): from a stand-in for a release (its signed update
// manifest, its AppImage and the AppImage's .zsync in zsync 0.6.2's layout, as appimagetool makes it), the installed AppImage replaced by
// the new one only when the manifest is signed with the keys given and the rebuilt file is the one it lists. On any failure the installed
// AppImage is left as it was and nothing is left beside it.

const pem = (key) => key.export({ type: key.type === 'public' ? 'spki' : 'pkcs8', format: 'pem' });
function keys() {
    const ecdsa = generateKeyPairSync('ec', { namedCurve: 'P-521' });
    const mlDsa = generateKeyPairSync('ml-dsa-87');
    return { privateKeys: [pem(ecdsa.privateKey), pem(mlDsa.privateKey)], publicKeys: [pem(ecdsa.publicKey), pem(mlDsa.publicKey)] };
}
const releaseKeys = keys();
const name = 'Konjugate-3.1.0-x86_64.AppImage';

// A release: /v3.1.0/<file>, with range requests answered as GitHub's are.
function release({ appImage, manifestFor = appImage, signWith = releaseKeys.privateKeys, files = [name] }) {
    const manifestBytes = createUpdateManifest({ version: '3.1.0', files: files.map((file) => ({ name: file, size: manifestFor.length, sha512: createHash('sha512').update(manifestFor).digest('hex') })) });
    return {
        '/v3.1.0/update-manifest.json': manifestBytes,
        '/v3.1.0/update-manifest.sig.json': signUpdateManifest(manifestBytes, signWith),
        [`/v3.1.0/${name}`]: Buffer.from(appImage),
        [`/v3.1.0/${name}.zsync`]: control062(appImage, { blocksize: 1024, seqMatches: 2, rsumBytes: 2, checksumBytes: 5, url: name })
    };
}
// `slow` answers each range request after the first that much later than the one before, as a slow network would.
async function serve(files, { slow = 0 } = {}) {
    let ranges = 0;
    const server = createServer(async (request, response) => {
        const body = files[request.url];
        if (!body) { response.writeHead(404); response.end(); return; }
        const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? '');
        if (range && slow) await new Promise((resolve) => setTimeout(resolve, slow * ranges++));
        if (response.destroyed) return;
        const part = range ? body.subarray(Number(range[1]), Number(range[2]) + 1) : body;
        response.writeHead(range ? 206 : 200, { 'Content-Length': part.length });
        response.end(part);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return { base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }) };
}

async function installed(context, files, { arch = 'x64', folderMode = null, local = zsyncVersions().older, slow = 0 } = {}) {
    const folder = await mkdtemp(join(tmpdir(), 'konjugate-appimage-'));
    context.after(async () => { await chmod(folder, 0o755); await rm(folder, { recursive: true, force: true }); });
    const appImagePath = join(folder, 'Konjugate-3.0.3-x86_64.AppImage');
    await writeFile(appImagePath, local);
    await chmod(appImagePath, 0o755);
    if (folderMode !== null) await chmod(folder, folderMode);
    const server = await serve(files, { slow });
    context.after(() => server.close());
    const installer = createAppImageInstaller({ appImagePath, arch, releaseBase: server.base, publicKeys: releaseKeys.publicKeys, retry: { attempts: 1, pauseMs: 1 } });
    return { installer, appImagePath, folder };
}
const untouched = async ({ appImagePath, folder }) => {
    assert.ok(Buffer.from(await readFile(appImagePath)).equals(Buffer.from(zsyncVersions().older)), 'The installed AppImage is as it was.');
    assert.deepEqual(await readdir(folder), ['Konjugate-3.0.3-x86_64.AppImage'], 'Nothing is left beside it.');
};

test('a release whose manifest is signed and whose AppImage it vouches for is put in place, keeping the file\'s permissions', async (context) => {
    const { newer } = zsyncVersions();
    const setup = await installed(context, release({ appImage: newer }));
    const phases = new Set();
    assert.deepEqual(await setup.installer.install('3.1.0', { onProgress: ({ phase }) => phases.add(phase) }), { version: '3.1.0', file: name });
    assert.ok(Buffer.from(await readFile(setup.appImagePath)).equals(Buffer.from(newer)), 'The installed AppImage is the new one, at the same path.');
    assert.equal((await stat(setup.appImagePath)).mode & 0o777, 0o755);
    assert.deepEqual(await readdir(setup.folder), ['Konjugate-3.0.3-x86_64.AppImage']);
    assert.deepEqual([...phases].sort(), ['checking', 'downloading', 'matching', 'writing']);
});

test('a manifest signed with keys the app does not carry is refused, and nothing is fetched or changed', async (context) => {
    const setup = await installed(context, release({ appImage: zsyncVersions().newer, signWith: keys().privateKeys }));
    await assert.rejects(setup.installer.install('3.1.0'), (error) => error.code === 'notVouched' && /not Konjugate's/.test(error.message));
    await untouched(setup);
});

test('a release whose AppImage was swapped, its .zsync with it, is refused: only the signed manifest can say so', async (context) => {
    const { newer } = zsyncVersions();
    const swapped = Uint8Array.from(newer);
    swapped[newer.length - 3_000] ^= 0xff;
    const setup = await installed(context, release({ appImage: swapped, manifestFor: newer }));
    await assert.rejects(setup.installer.install('3.1.0'), (error) => error.code === 'notVouched' && /does not match the signed manifest/.test(error.message));
    await untouched(setup);
});

test('a release with no AppImage for this computer, or for another version than asked, is refused', async (context) => {
    const setup = await installed(context, release({ appImage: zsyncVersions().newer }), { arch: 'arm64' });
    await assert.rejects(setup.installer.install('3.1.0'), (error) => error.code === 'noFile');
    await assert.rejects(setup.installer.install('3.2.0'), (error) => error.code === 'notVouched', 'its manifest is not there');
    await untouched(setup);
});

test('an AppImage in a folder this user cannot write to is said so, before anything is fetched', { skip: process.getuid?.() === 0 && 'root can write anywhere' }, async (context) => {
    const setup = await installed(context, release({ appImage: zsyncVersions().newer }), { folderMode: 0o555 });
    await assert.rejects(setup.installer.install('3.1.0'), (error) => error.code === 'notWritable');
    await chmod(setup.folder, 0o755);
    await untouched(setup);
});

test('an update paused part way keeps what it fetched beside the AppImage, and the next attempt continues it and puts the new one in place', async (context) => {
    const { newer } = zsyncVersions();
    // An installed file that differs from the new one every 100 kB, so that there are many ranges to fetch and the pause falls among them.
    const local = Uint8Array.from(newer);
    for (let at = 50_000; at < local.length; at += 100_000) local[at] ^= 0xff;
    const setup = await installed(context, release({ appImage: newer }), { local, slow: 40 });
    const controller = new AbortController();
    await assert.rejects(setup.installer.install('3.1.0', { signal: controller.signal, onProgress: ({ phase, done }) => {
        if (phase === 'downloading' && done > 0) controller.abort();
    } }));
    assert.deepEqual((await readdir(setup.folder)).sort(), ['.Konjugate-3.0.3-x86_64.AppImage.konjugate-update', '.Konjugate-3.0.3-x86_64.AppImage.konjugate-update.ranges', 'Konjugate-3.0.3-x86_64.AppImage'], 'What came is kept, hidden.');
    assert.ok(Buffer.from(await readFile(setup.appImagePath)).equals(Buffer.from(local)), 'The installed AppImage is as it was meanwhile.');
    let resumedFrom = null;
    assert.deepEqual(await setup.installer.install('3.1.0', { onProgress: ({ phase, done }) => { if (phase === 'downloading' && resumedFrom === null) resumedFrom = done; } }), { version: '3.1.0', file: name });
    assert.ok(resumedFrom > 0, `it continued from ${resumedFrom} bytes`);
    assert.ok(Buffer.from(await readFile(setup.appImagePath)).equals(Buffer.from(newer)));
    assert.deepEqual(await readdir(setup.folder), ['Konjugate-3.0.3-x86_64.AppImage'], 'Nothing is left beside it.');
});
