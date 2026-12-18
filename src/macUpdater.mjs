/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The macOS app, installed from the DMG, brought to a newer release (docs/proposals/autoUpdates.md, "macOS"): the release's signed update
// manifest checked first, the release's ZIP of the signed, notarized app downloaded whole and checked against the manifest's size and
// SHA-512, and only then handed to Squirrel.Mac (Electron's autoUpdater), from this computer (127.0.0.1, for that one update), so Squirrel
// never fetches anything that has not been checked. Squirrel then checks Apple's code signature too (the new app must be signed by the
// same Developer ID) and puts it in place when Konjugate quits. An app run from where it cannot be replaced (Downloads, the DMG itself,
// translocated by Gatekeeper) is refused at once, with 'notInApplications', for the Updates section to offer the move.
//
//   createMacInstaller({ autoUpdater, inApplications, downloadDirectory })   { install(version, { onProgress, signal }), quitAndInstall() }

import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fetchVerifiedManifest, releaseDownloadBase, UpdateInstallError } from './appImageUpdater.mjs';
import { fileMatchesManifest, releaseSigningPublicKeys } from './updateManifest.mjs';

// The release's file for this Mac, its whole, to `path`, with progress.
async function download(fetchImpl, url, path, { signal, onProgress }) {
    const response = await fetchImpl(url, { signal, redirect: 'follow' });
    if (!response.ok || !response.body) throw new UpdateInstallError('failed', `The update could not be downloaded (status ${response.status}).`); // i18n-ignore: shown inside updateFailed
    const total = Number(response.headers.get('content-length')) || 0;
    let done = 0;
    const counted = Readable.fromWeb(response.body).on('data', (chunk) => {
        done += chunk.length;
        onProgress({ phase: 'downloading', done, total });
    });
    await pipeline(counted, createWriteStream(path));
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
    return { feedUrl: `http://127.0.0.1:${server.address().port}/feed`, close: () => new Promise((resolve) => server.close(() => resolve())) };
}

export function createMacInstaller({
    autoUpdater, inApplications, downloadDirectory, arch = process.arch, fetchImpl = fetch, releaseBase = releaseDownloadBase,
    publicKeys = releaseSigningPublicKeys
}) {
    return {
        kind: 'mac',
        async install(version, { onProgress = () => {}, signal } = {}) {
            if (!inApplications()) throw new UpdateInstallError('notInApplications', '');
            const base = `${releaseBase}/v${version}`;
            const manifest = await fetchVerifiedManifest({ fetchImpl, base, version, publicKeys, signal, onProgress });
            const name = Object.keys(manifest.files).find((file) => file.endsWith(`-macos-${arch}.zip`));
            if (!name) throw new UpdateInstallError('noFile', `${version}, ${arch}`);
            await mkdir(downloadDirectory, { recursive: true });
            const zipPath = join(downloadDirectory, name);
            const partial = `${zipPath}.part`;
            let served = null;
            try {
                await download(fetchImpl, `${base}/${name}`, partial, { signal, onProgress });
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
                await rm(partial, { force: true });
                await rm(zipPath, { force: true });
            }
        },
        // Restart now: Squirrel.Mac puts the new app in place as Konjugate quits, and starts it.
        quitAndInstall: () => autoUpdater.quitAndInstall()
    };
}

