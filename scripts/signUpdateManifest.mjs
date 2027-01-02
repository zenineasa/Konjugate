// Copyright © 2026-2027 Zenin Easa Panthakkalakath

// The release's update manifest, signed (src/updateManifest.mjs, docs/proposals/autoUpdates.md): the size, SHA-512 and SHA-256 of every file
// in the folder the app updates itself from (each AppImage; each macOS ZIP once the release has them), of each packed toolchain, which the
// engine's `konjugate toolchains install` downloads and checks against it (docs/proposals/engineCommandLine.md, stage 3), and of each of the
// engine's own archives, konjugate-engine-<version>-<platform>.tar.gz or .zip (scripts/packEngineArchive.mjs, stage 6), whose SHA-256 a
// person checks by hand, written beside them as update-manifest.json, and its signature, ECDSA P-521 and ML-DSA-87, as update-manifest.sig.json. The release keys are read from the
// environment, as the release workflow gives them from its secrets; the signature is checked against the public keys the app carries
// before anything is written, so a release can never carry a signature the app would refuse.
//
//   UPDATE_SIGNING_ECDSA_PRIVATE_KEY=… UPDATE_SIGNING_ML_DSA_PRIVATE_KEY=… node scripts/signUpdateManifest.mjs <release folder> <version>

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createUpdateManifest, manifestFileName, signatureFileName, signUpdateManifest, verifyUpdateManifest } from '../src/updateManifest.mjs';

// The files the app updates itself from, Konjugate's toolchains (<name>-<version>-<platform>.tar.zst, scripts/packToolchains.mjs) and the
// engine's own archives.
export const updateFilePattern = /(\.AppImage|-macos-(arm64|x64)\.zip|-(darwin|win32|linux)-(arm64|x64)\.tar\.zst|^konjugate-engine-[\w.+-]+-(darwin|linux)-(arm64|x64)\.tar\.gz|^konjugate-engine-[\w.+-]+-win32-(arm64|x64)\.zip)$/;

async function describe(path, name) {
    const sha512 = createHash('sha512');
    const sha256 = createHash('sha256');
    for await (const chunk of createReadStream(path)) {
        sha512.update(chunk);
        sha256.update(chunk);
    }
    return { name, size: (await stat(path)).size, sha512: sha512.digest('hex'), sha256: sha256.digest('hex') };
}

export async function writeSignedUpdateManifest({ folder, version, privateKeys, publicKeys }) {
    const names = (await readdir(folder)).filter((name) => updateFilePattern.test(name)).sort();
    if (!names.length) throw new Error(`No file in ${folder} is one the app updates from.`);
    const manifestBytes = createUpdateManifest({ version, files: await Promise.all(names.map((name) => describe(join(folder, name), name))) });
    const signatureBytes = signUpdateManifest(manifestBytes, privateKeys);
    verifyUpdateManifest({ manifestBytes, signatureBytes, version, ...(publicKeys ? { publicKeys } : {}) });
    await writeFile(join(folder, manifestFileName), manifestBytes);
    await writeFile(join(folder, signatureFileName), signatureBytes);
    return names;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const [folder, version] = process.argv.slice(2);
    const privateKeys = [process.env.UPDATE_SIGNING_ECDSA_PRIVATE_KEY, process.env.UPDATE_SIGNING_ML_DSA_PRIVATE_KEY];
    if (!folder || !version || privateKeys.some((key) => !key)) {
        console.error('Usage: UPDATE_SIGNING_ECDSA_PRIVATE_KEY=… UPDATE_SIGNING_ML_DSA_PRIVATE_KEY=… node scripts/signUpdateManifest.mjs <release folder> <version>');
        process.exit(2);
    }
    const names = await writeSignedUpdateManifest({ folder, version, privateKeys });
    console.log(`Signed the update manifest for ${version}: ${names.join(', ')}`);
}
