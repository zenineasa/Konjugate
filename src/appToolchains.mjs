/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A toolchain Konjugate carries (src/packedToolchains.mjs, src/toolchainPins.mjs) as the running app uses it: whether this installation
// has it, and making it ready on first use, once even when several callers ask at the same time, with its progress reported.
// Shared by Konjugate's compiler (src/konjugateCompiler.mjs) and Konjugate's Python. Plain Node: the main process passes Electron's
// net.fetch and its folders.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ensureToolchain, manifestName, ToolchainError } from './packedToolchains.mjs';
import { packedFileName, platformKey } from './toolchainPins.mjs';

// Where a release keeps the packed archives for the repair download: the release's own assets.
export const releaseAssetUrl = (appVersion, file) => `https://github.com/zenineasa/Konjugate/releases/download/v${appVersion}/${file}`;

// The packed toolchains' folder: the app's resources when packaged, out/packageResources in a checkout (scripts/packToolchains.mjs).
export const toolchainResourcesDirectory = ({ packaged, resourcesPath, applicationPath }) => (
    packaged ? join(resourcesPath, 'toolchains') : join(applicationPath, 'out', 'packageResources', 'toolchains'));

// `unpackedDirectory`: where an installation carries the toolchain already unpacked (the strict snap, src/snapEnvironment.mjs), used in
// place: its identity read from the manifest packed with it, nothing unpacked, checked or written, since the snap is read-only and snapd
// checks it whole. `pin`: the toolchain's pin. `onProgress({ name, phase, done, total })` while it is made ready, then { name, phase: 'ready' }. Returns
//   descriptor(): the packed archive's descriptor, or null when this installation does not carry it;
//   prepare(): the unpacked folder ({ directory, descriptor, prepared }), unpacking it the first time (one at a time);
//   executable(directory): its main program's path inside that folder.
export function createPackedToolchain({ pin, resourcesDirectory, dataDirectory, appVersion, fetchImpl = globalThis.fetch, onProgress = () => {}, platform = platformKey(), unpackedDirectory = null }) {
    const executable = (directory) => join(directory, process.platform === 'win32' ? pin.executable?.win32 ?? `${pin.name}.exe` : pin.executable?.default ?? pin.name);
    if (unpackedDirectory) {
        const identity = async () => {
            try {
                const { files: _files, links: _links, ...manifest } = JSON.parse(await readFile(join(unpackedDirectory, manifestName), 'utf8'));
                return manifest.name === pin.name ? { ...manifest, unpacked: true } : null;
            } catch {
                return null;
            }
        };
        return {
            pin, descriptor: identity, executable,
            prepare: async () => {
                const descriptor = await identity();
                if (!descriptor) throw new ToolchainError('noDescriptor', `${pin.name} is not unpacked in ${unpackedDirectory}.`, { file: join(unpackedDirectory, manifestName) });
                return { directory: unpackedDirectory, descriptor, prepared: false };
            }
        };
    }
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
    return { pin, descriptor, prepare, executable };
}
