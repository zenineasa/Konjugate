/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A toolchain Konjugate carries (src/packedToolchains.mjs, src/toolchainPins.mjs) as the running app uses it: whether this installation
// has it, and making it ready on first use, once even when several callers ask at the same time, with its progress reported.
// Shared by Konjugate's compiler (src/konjugateCompiler.mjs) and Konjugate's Python. Plain Node: the main process passes Electron's
// net.fetch and its folders.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ensureToolchain } from './packedToolchains.mjs';
import { packedFileName, platformKey } from './toolchainPins.mjs';

// Where a release keeps the packed archives for the repair download: the release's own assets.
export const releaseAssetUrl = (appVersion, file) => `https://github.com/zenineasa/Konjugate/releases/download/v${appVersion}/${file}`;

// The packed toolchains' folder: the app's resources when packaged, out/packageResources in a checkout (scripts/packToolchains.mjs).
export const toolchainResourcesDirectory = ({ packaged, resourcesPath, applicationPath }) => (
    packaged ? join(resourcesPath, 'toolchains') : join(applicationPath, 'out', 'packageResources', 'toolchains'));

// `pin`: the toolchain's pin. `onProgress({ name, phase, done, total })` while it is made ready, then { name, phase: 'ready' }. Returns
//   descriptor(): the packed archive's descriptor, or null when this installation does not carry it;
//   prepare(): the unpacked folder ({ directory, descriptor, prepared }), unpacking it the first time (one at a time);
//   executable(directory): its main program's path inside that folder.
export function createPackedToolchain({ pin, resourcesDirectory, dataDirectory, appVersion, fetchImpl = globalThis.fetch, onProgress = () => {}, platform = platformKey() }) {
    const descriptorFile = `${packedFileName(pin, platform)}.json`;
    let pending = null;
    const descriptor = async () => {
        try {
            return JSON.parse(await readFile(join(resourcesDirectory, descriptorFile), 'utf8'));
        } catch {
            return null;
        }
    };
    const prepare = () => {
        pending ??= ensureToolchain({
            resourcesDirectory, descriptorFile, dataDirectory, fetchImpl,
            repairUrl: appVersion ? releaseAssetUrl(appVersion, packedFileName(pin, platform)) : null,
            onProgress: (progress) => onProgress({ name: pin.name, ...progress })
        }).then((result) => {
            if (result.prepared) onProgress({ name: pin.name, phase: 'ready' });
            return result;
        }).finally(() => { pending = null; });
        return pending;
    };
    const executable = (directory) => join(directory, process.platform === 'win32' ? pin.executable?.win32 ?? `${pin.name}.exe` : pin.executable?.default ?? pin.name);
    return { pin, descriptor, prepare, executable };
}
