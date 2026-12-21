/* Copyright © 2026 Zenin Easa Panthakkalakath */

// An AppImage brought to a newer release in place (docs/proposals/autoUpdates.md, "The AppImage"): the release's signed update manifest
// checked first (src/updateManifest.mjs), the new AppImage rebuilt from the running one's blocks and ranges of the release's file
// (src/zsyncUpdate.mjs) into a hidden file beside it, that file checked against the manifest's size and SHA-512, given the running file's
// permissions, and renamed over it. The running copy is unaffected (its file system was mounted from the old file); the new version is what
// starts next. Nothing is put in place that the manifest does not vouch for.
// An attempt that is stopped (paused, Konjugate quit, the network gone) keeps the hidden file and what was fetched into it (its record beside
// it, `<file>.ranges`), and the next attempt for the same release fetches only the rest, as on macOS. Where a check fails (zsync's hash or
// the manifest's), both are removed, and the next attempt starts afresh.
//
//   createAppImageInstaller({ appImagePath, arch })   { install(version, { onProgress, signal }) }

import { constants } from 'node:fs';
import { access, chmod, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileMatchesManifest, manifestFileName, releaseSigningPublicKeys, signatureFileName, verifyUpdateManifest } from './updateManifest.mjs';
import { applyZsyncUpdate } from './zsyncUpdate.mjs';

export const releaseDownloadBase = 'https://github.com/zenineasa/Konjugate/releases/download';
// An AppImage's name for this computer's architecture, as Node names it.
const appImageArch = { x64: 'x86_64', arm64: 'aarch64' };

// Why an update could not be put in place, with a code the Updates section words (updatePanel.mjs): 'notWritable' (the AppImage's folder),
// 'notVouched' (the manifest or the file did not check out), 'noFile' (the release has no file for this computer), 'notInApplications' (a
// macOS app run from where it cannot be replaced), 'failed' (the rest).
export class UpdateInstallError extends Error {
    constructor(code, message) {
        super(message);
        this.code = code;
    }
}

export async function fetchBytes(fetchImpl, url, signal) {
    const response = await fetchImpl(url, { signal, redirect: 'follow' });
    if (!response.ok) throw new UpdateInstallError('notVouched', `${basename(new URL(url).pathname)} could not be fetched (status ${response.status}).`); // i18n-ignore: shown inside updateFailed, which says what failed
    return new Uint8Array(await response.arrayBuffer());
}

// The release's update manifest, once both its signatures hold for the keys given and it is for `version`; else an UpdateInstallError
// 'notVouched'. Shared by the AppImage and the macOS installer.
export async function fetchVerifiedManifest({ fetchImpl, base, version, publicKeys, signal, onProgress = () => {} }) {
    try {
        onProgress({ phase: 'checking' });
        const [manifestBytes, signatureBytes] = await Promise.all([
            fetchBytes(fetchImpl, `${base}/${manifestFileName}`, signal), fetchBytes(fetchImpl, `${base}/${signatureFileName}`, signal)
        ]);
        return verifyUpdateManifest({ manifestBytes, signatureBytes, version, publicKeys });
    } catch (error) {
        if (error instanceof UpdateInstallError || signal?.aborted) throw error;
        throw new UpdateInstallError('notVouched', error.message);
    }
}

export function createAppImageInstaller({ appImagePath, arch = process.arch, fetchImpl = fetch, releaseBase = releaseDownloadBase, publicKeys = releaseSigningPublicKeys, retry } = {}) {
    const folder = dirname(appImagePath);
    const staging = join(folder, `.${basename(appImagePath)}.konjugate-update`);
    const discard = () => Promise.all([rm(staging, { force: true }), rm(`${staging}.ranges`, { force: true })]);
    return {
        kind: 'appimage',
        async install(version, { onProgress = () => {}, signal } = {}) {
            try {
                await access(folder, constants.W_OK);
            } catch {
                throw new UpdateInstallError('notWritable', folder);
            }
            const base = `${releaseBase}/v${version}`;
            const manifest = await fetchVerifiedManifest({ fetchImpl, base, version, publicKeys, signal, onProgress });
            const name = Object.keys(manifest.files).find((file) => file.endsWith(`-${appImageArch[arch] ?? arch}.AppImage`));
            if (!name) throw new UpdateInstallError('noFile', `${version}, ${appImageArch[arch] ?? arch}`);
            try {
                await applyZsyncUpdate({ controlUrl: `${base}/${name}.zsync`, localPath: appImagePath, outputPath: staging, fetchImpl, signal, onProgress, retry });
            } catch (error) {
                // Stopped: what was fetched is kept, for the next attempt. A file that did not check out is not.
                if (error.corrupt) await discard();
                if (signal?.aborted) throw error;
                throw new UpdateInstallError('failed', error.message);
            }
            try {
                onProgress({ phase: 'checking' });
                if (!await fileMatchesManifest(manifest, name, staging)) throw new UpdateInstallError('notVouched', `${name} does not match the signed manifest.`); // i18n-ignore: shown inside updateFailed
                await chmod(staging, (await stat(appImagePath)).mode & 0o7777);
                await rename(staging, appImagePath);
                return { version, file: name };
            } catch (error) {
                await discard();
                if (error instanceof UpdateInstallError) throw error;
                throw new UpdateInstallError('failed', error.message);
            }
        }
    };
}
