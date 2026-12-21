/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The macOS app, installed from the DMG, brought to a newer release (docs/proposals/autoUpdates.md, "macOS"): the release's signed update
// manifest checked first, the release's ZIP of the signed, notarized app downloaded whole and checked against the manifest's size and
// SHA-512, and only then handed to Squirrel.Mac (Electron's autoUpdater), from this computer (127.0.0.1, for that one update), so Squirrel
// never fetches anything that has not been checked. Squirrel then checks Apple's code signature too (the new app must be signed by the
// same Developer ID) and puts it in place when Konjugate quits. An app run from where it cannot be replaced (Downloads, the DMG itself,
// translocated by Gatekeeper) is refused at once, with 'notInApplications', for the Updates section to offer the move.
// A download cut off (Konjugate quit, the network gone) is continued where it stopped the next time, as `wget -c` does: what came is kept
// as `<file>.part`, and the rest asked for with a Range request. The whole file is still checked against the manifest before Squirrel is
// given it, so a part that went wrong can never be installed; it is deleted when that check fails, and the next attempt starts afresh.
//
//   createMacInstaller({ autoUpdater, inApplications, downloadDirectory })   { resumable, install(version, { onProgress, signal }), quitAndInstall() }

import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fetchVerifiedManifest, releaseDownloadBase, UpdateInstallError } from './appImageUpdater.mjs';
import { fileMatchesManifest, releaseSigningPublicKeys } from './updateManifest.mjs';

// The size of what is already at `path`, or 0.
async function sizeOf(path) {
    try {
        return (await stat(path)).size;
    } catch {
        return 0;
    }
}

// The release's file for this Mac, its whole (`size` bytes, as the manifest says), to `path`, with progress. What is already at `path`, from
// a download cut off before, is continued: the rest is asked for from where it ends. A server that answers the whole file instead (200) has
// it written afresh; one that answers another range, or cannot give the range (416), has the part dropped and the whole file asked for.
// More than the file's size there is not this file, and is started over.
async function download(fetchImpl, url, path, size, { signal, onProgress }) {
    let have = await sizeOf(path);
    if (have > size) {
        await rm(path, { force: true });
        have = 0;
    }
    if (have > 0 && have === size) {
        onProgress({ phase: 'downloading', done: have, total: size });
        return;
    }
    const response = await fetchImpl(url, { signal, redirect: 'follow', headers: have > 0 ? { Range: `bytes=${have}-` } : {} });
    if (have > 0 && (response.status === 416 || (response.status === 206 && contentRangeStart(response.headers.get('content-range'), size) !== have))) {
        await response.body?.cancel();
        await rm(path, { force: true });
        return download(fetchImpl, url, path, size, { signal, onProgress });
    }
    if (!response.ok || !response.body) throw new UpdateInstallError('failed', `The update could not be downloaded (status ${response.status}).`); // i18n-ignore: shown inside updateFailed
    const continued = have > 0 && response.status === 206;
    let done = continued ? have : 0;
    const total = continued ? size : Number(response.headers.get('content-length')) || size;
    onProgress({ phase: 'downloading', done, total });
    const counted = Readable.fromWeb(response.body).on('data', (chunk) => {
        done += chunk.length;
        onProgress({ phase: 'downloading', done, total });
    });
    await pipeline(counted, createWriteStream(path, { flags: continued ? 'a' : 'w' }));
}

// Where a 206 answer's range starts, when it is of a file of `size` bytes ("bytes 1000-1999/249057255"), else null.
function contentRangeStart(header, size) {
    const match = /^bytes (\d+)-\d+\/(\d+)$/.exec(header ?? '');
    return match && Number(match[2]) === size ? Number(match[1]) : null;
}

// Squirrel.Mac's own feed, served here for the one update: GET /feed answers with where the ZIP is, GET /update.zip is the ZIP checked above.
async function serveToSquirrel(zipPath, version) {
    const { size } = await stat(zipPath);
    const server = createServer((request, response) => {
        const { port } = server.address();
        if (request.url.startsWith('/feed')) {
            response.writeHead(200, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ url: `http://127.0.0.1:${port}/update.zip`, name: version, notes: '', pub_date: new Date().toISOString() }));
        } else if (request.url === '/update.zip') {
            response.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': size });
            createReadStream(zipPath).pipe(response);
        } else {
            response.writeHead(404);
            response.end();
        }
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    // Closed once Squirrel has the ZIP: a connection it left open is closed with it, rather than waited for.
    return { feedUrl: `http://127.0.0.1:${server.address().port}/feed`, close: () => new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }) };
}

export function createMacInstaller({
    autoUpdater, inApplications, downloadDirectory, arch = process.arch, fetchImpl = fetch, releaseBase = releaseDownloadBase,
    publicKeys = releaseSigningPublicKeys
}) {
    return {
        kind: 'mac',
        // A download stopped through the signal keeps its part, and the next install() continues it.
        resumable: true,
        async install(version, { onProgress = () => {}, signal } = {}) {
            if (!inApplications()) throw new UpdateInstallError('notInApplications', '');
            const base = `${releaseBase}/v${version}`;
            const manifest = await fetchVerifiedManifest({ fetchImpl, base, version, publicKeys, signal, onProgress });
            const name = Object.keys(manifest.files).find((file) => file.endsWith(`-macos-${arch}.zip`));
            if (!name) throw new UpdateInstallError('noFile', `${version}, ${arch}`);
            await mkdir(downloadDirectory, { recursive: true });
            const zipPath = join(downloadDirectory, name);
            const partial = `${zipPath}.part`;
            // A part of another release's file is of no use now.
            for (const file of await readdir(downloadDirectory)) {
                if (file.endsWith('.part') && file !== `${name}.part`) await rm(join(downloadDirectory, file), { force: true });
            }
            let served = null;
            let keepPart = false;
            try {
                try {
                    await download(fetchImpl, `${base}/${name}`, partial, manifest.files[name].size, { signal, onProgress });
                } catch (error) {
                    // Cut off: what came is kept, for the next attempt to continue.
                    keepPart = true;
                    throw error;
                }
                onProgress({ phase: 'checking' });
                if (!await fileMatchesManifest(manifest, name, partial)) throw new UpdateInstallError('notVouched', `${name} does not match the signed manifest.`); // i18n-ignore: shown inside updateFailed
                await rename(partial, zipPath);
                onProgress({ phase: 'writing', done: 0, total: 0 });
                served = await serveToSquirrel(zipPath, version);
                await new Promise((resolve, reject) => {
                    const done = (error) => {
                        autoUpdater.removeListener('update-downloaded', downloaded);
                        autoUpdater.removeListener('update-not-available', notAvailable);
                        autoUpdater.removeListener('error', failed);
                        if (error) reject(error); else resolve();
                    };
                    const downloaded = () => done();
                    const notAvailable = () => done(new UpdateInstallError('failed', 'Squirrel.Mac found no update to install.')); // i18n-ignore: shown inside updateFailed
                    const failed = (error) => done(new UpdateInstallError('failed', String(error?.message ?? error)));
                    autoUpdater.on('update-downloaded', downloaded);
                    autoUpdater.on('update-not-available', notAvailable);
                    autoUpdater.on('error', failed);
                    autoUpdater.setFeedURL({ url: served.feedUrl });
                    autoUpdater.checkForUpdates();
                });
                return { version, file: name };
            } catch (error) {
                if (error instanceof UpdateInstallError || signal?.aborted) throw error;
                throw new UpdateInstallError('failed', error.message);
            } finally {
                await served?.close();
                if (!keepPart) await rm(partial, { force: true });
                await rm(zipPath, { force: true });
            }
        },
        // Restart now: Squirrel.Mac puts the new app in place as Konjugate quits, and starts it.
        quitAndInstall: () => autoUpdater.quitAndInstall()
    };
}

