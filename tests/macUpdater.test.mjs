/* Copyright © 2026 Zenin Easa Panthakkalakath */
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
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
// A stand-in for GitHub's release downloads. `ranges` answers a Range request with 206 and that part, as GitHub does ('ignore' answers the
// whole file, 'wrong' a part from elsewhere); `cutAfter` sends the ZIP's first so many bytes and then drops the connection, once, as a quit
// or a lost network would; `holdAfter` sends that many and then nothing more, once, as a slow network would. `asked` records each request for the ZIP with the Range it asked for.
async function serve(files, { ranges = true, cutAfter = null, holdAfter = null } = {}) {
    const asked = [];
    let cut = cutAfter;
    let hold = holdAfter;
    const server = createServer((request, response) => {
        const body = files[request.url];
        if (!body) { response.writeHead(404); response.end(); return; }
        const isZip = request.url.endsWith('.zip');
        const range = /^bytes=(\d+)-$/.exec(request.headers.range ?? '');
        if (isZip) asked.push(request.headers.range ?? null);
        if (range && ranges === true) {
            const start = Number(range[1]);
            response.writeHead(206, { 'Content-Length': body.length - start, 'Content-Range': `bytes ${start}-${body.length - 1}/${body.length}` });
            response.end(body.subarray(start));
            return;
        }
        if (range && ranges === 'wrong') {
            response.writeHead(206, { 'Content-Length': 10, 'Content-Range': `bytes 0-9/${body.length}` });
            response.end(body.subarray(0, 10));
            return;
        }
        response.writeHead(200, { 'Content-Length': body.length });
        if (isZip && cut !== null) {
            response.write(body.subarray(0, cut));
            cut = null;
            setTimeout(() => response.destroy(), 50);
            return;
        }
        if (isZip && hold !== null) {
            response.write(body.subarray(0, hold));
            hold = null;
            return;
        }
        response.end(body);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return { base: `http://127.0.0.1:${server.address().port}`, asked, close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }) };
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

async function setup(context, files, { inApplications = true, arch = 'arm64', updater = squirrel(), ranges, cutAfter, holdAfter } = {}) {
    const server = await serve(files, { ranges, cutAfter, holdAfter });
    const downloadDirectory = await mkdtemp(join(tmpdir(), 'konjugate-mac-update-'));
    context.after(async () => { await server.close(); await rm(downloadDirectory, { recursive: true, force: true }); });
    const installer = createMacInstaller({ autoUpdater: updater, inApplications: () => inApplications, downloadDirectory, arch, releaseBase: server.base, publicKeys: releaseKeys.publicKeys });
    return { installer, updater, downloadDirectory, server };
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

// A download cut off (Konjugate quit, the network gone) is continued the next time, as wget -c does (src/macUpdater.mjs).
const part = `${name}.part`;

test('a download cut off is kept, and the next attempt asks only for the rest and hands Squirrel.Mac the whole ZIP', async (context) => {
    const { installer, updater, downloadDirectory, server } = await setup(context, release({}), { cutAfter: 15000 });
    await assert.rejects(installer.install('3.1.0'));
    assert.deepEqual(await readdir(downloadDirectory), [part], 'What came is kept.');
    const kept = (await stat(join(downloadDirectory, part))).size;
    assert.ok(kept > 0 && kept < zip.length, `part of the ZIP is kept (${kept} of ${zip.length} bytes)`);
    const progress = [];
    assert.deepEqual(await installer.install('3.1.0', { onProgress: (step) => progress.push(step) }), { version: '3.1.0', file: name });
    assert.deepEqual(server.asked, [null, `bytes=${kept}-`], 'The second attempt asked for the rest only.');
    assert.deepEqual(progress.find((step) => step.phase === 'downloading'), { phase: 'downloading', done: kept, total: zip.length }, 'Progress starts where it stopped.');
    assert.ok(updater.received.bytes.equals(zip), 'Squirrel received the whole ZIP, byte for byte.');
    assert.deepEqual(await readdir(downloadDirectory), []);
});

test('a download paused through the signal keeps what came, and the next attempt resumes it', async (context) => {
    const { installer, updater, downloadDirectory, server } = await setup(context, release({}), { holdAfter: 15000 });
    assert.equal(installer.resumable, true);
    const controller = new AbortController();
    await assert.rejects(installer.install('3.1.0', {
        signal: controller.signal,
        // Paused once the bytes that came are on disk (the server sends no more), as a person's click would be.
        onProgress: ({ phase, done }) => { if (phase === 'downloading' && done >= 15000) setTimeout(() => controller.abort(), 100); }
    }), { name: 'AbortError' });
    assert.deepEqual(await readdir(downloadDirectory), [part], 'What came is kept.');
    assert.equal((await stat(join(downloadDirectory, part))).size, 15000);
    assert.deepEqual(await installer.install('3.1.0'), { version: '3.1.0', file: name });
    assert.deepEqual(server.asked, [null, 'bytes=15000-']);
    assert.ok(updater.received.bytes.equals(zip));
    assert.deepEqual(await readdir(downloadDirectory), []);
});

test('a server that answers the whole file to a Range request has it written afresh, not added to the part', async (context) => {
    const { installer, updater, server, downloadDirectory } = await setup(context, release({}), { ranges: 'ignore' });
    await writeFile(join(downloadDirectory, part), zip.subarray(0, 5000));
    await installer.install('3.1.0');
    assert.deepEqual(server.asked, ['bytes=5000-']);
    assert.ok(updater.received.bytes.equals(zip));
});

test('a server that answers another range, or a part longer than the file, starts the download over', async (context) => {
    const wrong = await setup(context, release({}), { ranges: 'wrong' });
    await writeFile(join(wrong.downloadDirectory, part), zip.subarray(0, 5000));
    await wrong.installer.install('3.1.0');
    assert.deepEqual(wrong.server.asked, ['bytes=5000-', null], 'The part is dropped and the whole file asked for.');
    assert.ok(wrong.updater.received.bytes.equals(zip));
    const longer = await setup(context, release({}));
    await writeFile(join(longer.downloadDirectory, part), Buffer.concat([zip, Buffer.from('more')]));
    await longer.installer.install('3.1.0');
    assert.deepEqual(longer.server.asked, [null], 'A part longer than the file is not this file: the whole is asked for.');
    assert.ok(longer.updater.received.bytes.equals(zip));
});

test('a continued part that is wrong fails the manifest\'s check, is deleted, and the next attempt starts afresh', async (context) => {
    const { installer, updater, server, downloadDirectory } = await setup(context, release({}));
    await writeFile(join(downloadDirectory, part), Buffer.from(zip.subarray(0, 5000)).fill(7, 100, 101));
    await assert.rejects(installer.install('3.1.0'), (error) => error.code === 'notVouched');
    assert.deepEqual(updater.feeds, [], 'Nothing unchecked reaches Squirrel.Mac.');
    assert.deepEqual(await readdir(downloadDirectory), [], 'The wrong part is gone.');
    await installer.install('3.1.0');
    assert.deepEqual(server.asked, ['bytes=5000-', null]);
    assert.ok(updater.received.bytes.equals(zip));
});

test('a part of another release\'s ZIP is removed, never continued', async (context) => {
    const { installer, server, downloadDirectory } = await setup(context, release({}));
    await writeFile(join(downloadDirectory, 'Konjugate-3.0.9-macos-arm64.zip.part'), zip.subarray(0, 5000));
    await installer.install('3.1.0');
    assert.deepEqual(server.asked, [null]);
    assert.deepEqual(await readdir(downloadDirectory), []);
});
