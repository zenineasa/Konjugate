/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// What makes an update Konjugate's (docs/proposals/autoUpdates.md, "Authenticity, and post-quantum signatures"): each release carries
// update-manifest.json, the size and SHA-512 of every file the app updates itself from, and update-manifest.sig.json, the manifest's
// SHA-512 signed with ECDSA P-521 and ML-DSA-87 together (src/hybridSignature.mjs, the construction extension packages use). The release
// workflow signs it with the release keys, kept as GitHub secrets (scripts/signUpdateManifest.mjs); the app checks it against the public
// keys below before it puts an update in place, and refuses any update the manifest does not vouch for. The feed and the .zsync file only
// say where the bytes are.
//
//   createUpdateManifest({ version, files })            the manifest's bytes, files [{ name, size, sha512, sha256? }]
//   signUpdateManifest(manifestBytes, privateKeys)      the signature file's bytes
//   verifyUpdateManifest({ manifestBytes, signatureBytes, version })   the manifest, or a thrown error saying what failed
//   fileMatchesManifest(manifest, name, path)           whether a file on disk is the one the manifest names

import { createHash, createPrivateKey, createPublicKey } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { hybridAlgorithms, keyAlgorithm, signWith, verifyWith } from './hybridSignature.mjs';

// The release keys' public halves (made with scripts/generateSigningKeys.mjs on 18 December 2026; the private halves are the GitHub
// secrets UPDATE_SIGNING_ECDSA_PRIVATE_KEY and UPDATE_SIGNING_ML_DSA_PRIVATE_KEY). To replace a pair: add the new public keys here beside
// these, release, sign with the new pair from then on, and remove these once no supported version needs them.
export const releaseSigningPublicKeys = Object.freeze([
    `-----BEGIN PUBLIC KEY-----
MIGbMBAGByqGSM49AgEGBSuBBAAjA4GGAAQAI3Or1okpVoAczXfdXj+OB35MlPMJ
/rS2iZKW570ItgNvryjzQYy3jb1kFUv6JnLdANJFviebRxmMirZQmO8GwFIArbY1
S6dVXrDk8rKKmV8/bKKq4S+nCRdk4+SzF/Qdf1dsq+ct8pU8DAf7vwpAf5VLYwJO
AOn4z8qr+HXivO5G8yg=
-----END PUBLIC KEY-----
`,
    `-----BEGIN PUBLIC KEY-----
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
mitw2xEr6E0yJLUL3Q85GTHuv/YVkg==
-----END PUBLIC KEY-----
`
]);

export const manifestFileName = 'update-manifest.json';
export const signatureFileName = 'update-manifest.sig.json';
const manifestFormat = 'konjugate-update-manifest';
const signatureFormat = 'konjugate-update-signature';

export function createUpdateManifest({ version, files }) {
    const listed = {};
    // A file's SHA-256 too when given, the checksum people compare by hand (`shasum -a 256`, `sha256sum`, `Get-FileHash`), as for the
    // engine's own archives (docs/proposals/engineCommandLine.md, stage 6); the app and the engine check the size and SHA-512.
    for (const { name, size, sha512, sha256 } of [...files].sort((one, other) => one.name.localeCompare(other.name))) {
        if (!/^[\w.+-]+$/.test(name) || !Number.isSafeInteger(size) || !/^[0-9a-f]{128}$/.test(sha512) || (sha256 !== undefined && !/^[0-9a-f]{64}$/.test(sha256))) {
            throw new Error(`Not a file a manifest can list: ${name}`); // i18n-ignore: for the release workflow, never shown
        }
        listed[name] = sha256 === undefined ? { size, sha512 } : { size, sha512, sha256 };
    }
    return Buffer.from(`${JSON.stringify({ format: manifestFormat, formatVersion: 1, version, files: listed }, null, 2)}\n`);
}

// privateKeys: the two release keys, PEM strings or KeyObjects in either order, an ECDSA P-521 key and an ML-DSA-87 key.
export function signUpdateManifest(manifestBytes, privateKeys) {
    const keys = new Map(privateKeys.map((key) => (typeof key === 'string' ? createPrivateKey(key) : key)).map((key) => [keyAlgorithm(key), key]));
    if (privateKeys.length !== 2 || !hybridAlgorithms.every((algorithm) => keys.has(algorithm))) {
        throw new Error('An update manifest is signed with two keys: an ECDSA P-521 key and an ML-DSA-87 key.'); // i18n-ignore: for the release workflow, never shown
    }
    const digest = createHash('sha512').update(manifestBytes).digest();
    const signature = {
        format: signatureFormat, formatVersion: 1, digest: `sha512:${digest.toString('hex')}`,
        signatures: hybridAlgorithms.map((algorithm) => ({ algorithm, signature: signWith(algorithm, digest, keys.get(algorithm)).toString('base64') }))
    };
    return Buffer.from(`${JSON.stringify(signature, null, 2)}\n`);
}

// The manifest, once both its signatures hold for keys the app carries (one ECDSA P-521, one ML-DSA-87: a pair from the list above) and
// it is for `version`; else a thrown error saying what failed. Both signatures are required: one alone vouches for nothing.
export function verifyUpdateManifest({ manifestBytes, signatureBytes, version, publicKeys = releaseSigningPublicKeys }) {
    let signature;
    let manifest;
    try {
        signature = JSON.parse(Buffer.from(signatureBytes).toString('utf8'));
        manifest = JSON.parse(Buffer.from(manifestBytes).toString('utf8'));
    } catch {
        throw new Error('The update\'s signature or manifest is not readable.'); // i18n-ignore: shown through updateFailed, which names the update
    }
    if (signature?.format !== signatureFormat || signature.formatVersion !== 1) throw new Error('The update\'s signature is not one this version reads.'); // i18n-ignore: as above
    const digest = createHash('sha512').update(manifestBytes).digest();
    if (signature.digest !== `sha512:${digest.toString('hex')}`) throw new Error('The update\'s signature is for another manifest.'); // i18n-ignore: as above
    const keys = publicKeys.map((pem) => createPublicKey(pem)).map((key) => ({ key, algorithm: keyAlgorithm(key) }));
    for (const algorithm of hybridAlgorithms) {
        const entry = (signature.signatures ?? []).find((candidate) => candidate?.algorithm === algorithm);
        if (!entry || typeof entry.signature !== 'string') throw new Error(`The update has no ${algorithm} signature.`); // i18n-ignore: as above
        const bytes = Buffer.from(entry.signature, 'base64');
        const holds = keys.some(({ key, algorithm: keyKind }) => {
            if (keyKind !== algorithm) return false;
            try {
                return verifyWith(algorithm, digest, key, bytes);
            } catch {
                return false;
            }
        });
        if (!holds) throw new Error(`The update's ${algorithm} signature is not Konjugate's.`); // i18n-ignore: as above
    }
    if (manifest?.format !== manifestFormat || manifest.formatVersion !== 1 || typeof manifest.files !== 'object') throw new Error('The update\'s manifest is not one this version reads.'); // i18n-ignore: as above
    // A signed manifest for another release (an older one offered as the newest) is refused: it is for the version the release says.
    if (version !== undefined && manifest.version !== version) throw new Error(`The update's manifest is for ${manifest.version}, not ${version}.`); // i18n-ignore: as above
    return manifest;
}

// Whether the file at `path` is the manifest's `name`: its size, then its SHA-512, read in pieces.
export async function fileMatchesManifest(manifest, name, path) {
    const listed = manifest.files?.[name];
    if (!listed) return false;
    const hash = createHash('sha512');
    let size = 0;
    for await (const chunk of createReadStream(path)) {
        hash.update(chunk);
        size += chunk.length;
    }
    return size === listed.size && hash.digest('hex') === listed.sha512;
}
