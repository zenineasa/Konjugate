/* Copyright © 2026 Zenin Easa Panthakkalakath */
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createMacInstaller } from '../src/macUpdater.mjs';
import { createUpdateManifest, signUpdateManifest } from '../src/updateManifest.mjs';

// The macOS app's update (src/macUpdater.mjs, docs/proposals/autoUpdates.md, "macOS"): the release's ZIP downloaded and checked against
// the signed manifest before Squirrel.Mac is given it, from this computer. Squirrel is stood in for by what it does: it reads the feed it
// is pointed at, downloads the ZIP the feed names, and says the update is downloaded (or that it failed).

const pem = (key) => key.export({ type: key.type === 'public' ? 'spki' : 'pkcs8', format: 'pem' });
function keys() {
    const ecdsa = generateKeyPairSync('ec', { namedCurve: 'P-521' });
    const mlDsa = generateKeyPairSync('ml-dsa-87');
    return { privateKeys: [pem(ecdsa.privateKey), pem(mlDsa.privateKey)], publicKeys: [pem(ecdsa.publicKey), pem(mlDsa.publicKey)] };
}
const releaseKeys = keys();
const name = 'Konjugate-3.1.0-macos-arm64.zip';
const zip = Buffer.from('a signed, notarized Konjugate.app, zipped'.repeat(1000));

function release({ served = zip, vouchedFor = zip, signWith = releaseKeys.privateKeys }) {
    const manifestBytes = createUpdateManifest({ version: '3.1.0', files: [{ name, size: vouchedFor.length, sha512: createHash('sha512').update(vouchedFor).digest('hex') }] });
    return { '/v3.1.0/update-manifest.json': manifestBytes, '/v3.1.0/update-manifest.sig.json': signUpdateManifest(manifestBytes, signWith), [`/v3.1.0/${name}`]: served };
}
async function serve(files) {
    const server = createServer((request, response) => {
        const body = files[request.url];
        response.writeHead(body ? 200 : 404, body ? { 'Content-Length': body.length } : {});
        response.end(body);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return { base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((resolve) => server.close(resolve)) };
}
function squirrel({ fails = null } = {}) {
    const updater = new EventEmitter();
    updater.received = null;
    updater.feeds = [];
    updater.setFeedURL = ({ url }) => updater.feeds.push(url);
    updater.checkForUpdates = async () => {
        if (fails) { updater.emit('error', new Error(fails)); return; }
        const feed = await (await fetch(updater.feeds.at(-1))).json();
        updater.received = { url: feed.url, bytes: Buffer.from(await (await fetch(feed.url)).arrayBuffer()) };
        updater.emit('update-downloaded');
    };
    updater.quitAndInstall = () => { updater.quit = true; };
    return updater;
}

async function setup(context, files, { inApplications = true, arch = 'arm64', updater = squirrel() } = {}) {
    const server = await serve(files);
    const downloadDirectory = await mkdtemp(join(tmpdir(), 'konjugate-mac-update-'));
    context.after(async () => { await server.close(); await rm(downloadDirectory, { recursive: true, force: true }); });
    const installer = createMacInstaller({ autoUpdater: updater, inApplications: () => inApplications, downloadDirectory, arch, releaseBase: server.base, publicKeys: releaseKeys.publicKeys });
    return { installer, updater, downloadDirectory };
}

test('a release whose ZIP the signed manifest vouches for is handed to Squirrel.Mac from this computer, byte for byte', async (context) => {
    const { installer, updater, downloadDirectory } = await setup(context, release({}));
    const phases = new Set();
    assert.deepEqual(await installer.install('3.1.0', { onProgress: ({ phase }) => phases.add(phase) }), { version: '3.1.0', file: name });
    assert.match(updater.feeds[0], /^http:\/\/127\.0\.0\.1:\d+\/feed$/, 'Squirrel is pointed at this computer, not at the release');
    assert.ok(updater.received.bytes.equals(zip), 'It received the checked ZIP.');
    assert.deepEqual([...phases].sort(), ['checking', 'downloading', 'writing']);
    assert.deepEqual(await readdir(downloadDirectory), [], 'Nothing is left behind.');
    installer.quitAndInstall();
    assert.equal(updater.quit, true);
});

test('a ZIP that is not the one the manifest vouches for never reaches Squirrel.Mac', async (context) => {
    const { installer, updater, downloadDirectory } = await setup(context, release({ served: Buffer.from(zip).fill(1, 100, 101) }));
    await assert.rejects(installer.install('3.1.0'), (error) => error.code === 'notVouched' && /does not match the signed manifest/.test(error.message));
    assert.deepEqual(updater.feeds, []);
    assert.deepEqual(await readdir(downloadDirectory), []);
});

test('a manifest signed with keys the app does not carry is refused before anything is downloaded', async (context) => {
    const { installer, updater } = await setup(context, release({ signWith: keys().privateKeys }));
    await assert.rejects(installer.install('3.1.0'), (error) => error.code === 'notVouched' && /not Konjugate's/.test(error.message));
    assert.deepEqual(updater.feeds, []);
});

test('an app not in an Applications folder is refused at once, for the Updates section to offer the move', async (context) => {
    const { installer, updater } = await setup(context, release({}), { inApplications: false });
    await assert.rejects(installer.install('3.1.0'), (error) => error.code === 'notInApplications');
    assert.deepEqual(updater.feeds, []);
});

test('a release with no ZIP for this Mac, or Squirrel.Mac\'s own failure, is said in words', async (context) => {
    const intel = await setup(context, release({}), { arch: 'x64' });
    await assert.rejects(intel.installer.install('3.1.0'), (error) => error.code === 'noFile');
    const refusing = await setup(context, release({}), { updater: squirrel({ fails: 'Code signature did not match' }) });
    await assert.rejects(refusing.installer.install('3.1.0'), (error) => error.code === 'failed' && /Code signature did not match/.test(error.message));
    assert.deepEqual(await readdir(refusing.downloadDirectory), []);
});
