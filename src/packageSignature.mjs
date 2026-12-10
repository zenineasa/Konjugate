/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Checking a package's publisher signature with WebCrypto, for the web edition (docs/proposals/webEditionPackages.md, stage 4). The
// desktop checks with node:crypto in packageArchive.mjs; this gives the same answers for the same archive and registry, and the tests
// check that the two agree on archives the desktop signed. The check is asynchronous because WebCrypto is, and it is advisory as on
// the desktop: it reports a status for the person to read and refuses nothing.
//
// Statuses: 'verified' (with postQuantum, as on the desktop, for a version 2 signature), 'unsigned' (a reserved prefix, no
// signature), 'unclaimed' (no reserved prefix, no signature), 'invalid' (a signature that does not hold, with the reason) and
// 'unverifiable' (this browser cannot check one of the signature's algorithms, Ed25519 for version 1, ECDSA P-521 or ML-DSA-87 for
// version 2, so nothing is claimed either way).

import { strFromU8 } from 'fflate';
import { t } from './i18n.mjs';
import { algorithmName, hybridSignatureFormatVersion, inspectPackageArchive, isPrefixOf, matchingPrefix, readSignatureEntry, signatureEntryName } from './packageInspection.mjs';

const hex = (bytes) => [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
const digestName = { sha256: 'SHA-256', sha512: 'SHA-512' };

// Same digest as packageArchive.mjs's contentDigest: only the set of (name, content) pairs matters, not the zip's byte layout.
async function contentDigest(files, algorithm, subtle) {
    const lines = [];
    for (const name of Object.keys(files).sort()) lines.push(`${name}:${hex(new Uint8Array(await subtle.digest(digestName[algorithm], files[name])))}`);
    return new Uint8Array(await subtle.digest(digestName[algorithm], new TextEncoder().encode(lines.join('\n'))));
}

function pemToDer(pem) {
    const body = String(pem).replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
    return Uint8Array.from(atob(body), (character) => character.charCodeAt(0));
}

// How WebCrypto names each algorithm, to import a key with and to verify with.
const webCryptoAlgorithm = {
    ed25519: { key: { name: 'Ed25519' }, verify: { name: 'Ed25519' } },
    'ecdsa-p521-sha512': { key: { name: 'ECDSA', namedCurve: 'P-521' }, verify: { name: 'ECDSA', hash: 'SHA-512' } },
    'ml-dsa-87': { key: { name: 'ML-DSA-87' }, verify: { name: 'ML-DSA-87' } }
};

// Whether this browser has an algorithm at all, found by asking it for a key once (ML-DSA is in Chrome's WebCrypto, not yet in
// every browser's).
const supported = new WeakMap();
async function browserHas(subtle, algorithm) {
    if (!supported.has(subtle)) supported.set(subtle, new Map());
    const known = supported.get(subtle);
    if (!known.has(algorithm)) known.set(algorithm, subtle.generateKey(webCryptoAlgorithm[algorithm].key, false, ['sign', 'verify']).then(() => true, () => false));
    return known.get(algorithm);
}

export async function verifyPackageArchiveAsync(archive, { namespaces, subtle = globalThis.crypto?.subtle } = {}) {
    const { packageManifest, files } = inspectPackageArchive(archive);
    const packageId = packageManifest.packageId;
    const reservedPrefix = matchingPrefix(packageId, namespaces?.prefixes);
    const signatureRaw = files[signatureEntryName];
    if (!signatureRaw) return { status: reservedPrefix ? 'unsigned' : 'unclaimed', reservedPrefix };
    let signatureEntry;
    try {
        signatureEntry = JSON.parse(strFromU8(signatureRaw));
    } catch {
        return { status: 'invalid', reason: t('packages.signature.notJson') };
    }
    const read = readSignatureEntry(signatureEntry);
    if (read.reason) return { status: 'invalid', reason: t(read.reason) };
    if (typeof signatureEntry.prefix !== 'string' || !isPrefixOf(signatureEntry.prefix, packageId)) {
        return { status: 'invalid', reason: t('packages.signature.prefixClaim') };
    }
    const prefix = signatureEntry.prefix;
    const entry = namespaces?.prefixes?.[prefix];
    if (!entry) return { status: 'invalid', reason: t('packages.signature.notReserved', { prefix }), prefix };
    for (const { algorithm } of read.signatures) {
        if (!subtle || !await browserHas(subtle, algorithm)) return { status: 'unverifiable', reason: t('packages.signature.browserCannotCheck', { algorithm: algorithmName(algorithm) }), prefix };
    }
    const filesWithoutSignature = Object.fromEntries(Object.entries(files).filter(([name]) => name !== signatureEntryName));
    const digest = await contentDigest(filesWithoutSignature, read.digestAlgorithm, subtle);
    if (hex(digest) !== read.digest) return { status: 'invalid', reason: t('packages.signature.digest'), prefix };
    const publicKeys = Array.isArray(entry.publicKeys) ? entry.publicKeys : [];
    // Every signature the format carries must hold, each against a registered key of its own kind (a key of another kind is not
    // taken by importKey, so it is never tried).
    for (const { algorithm, signature } of read.signatures) {
        let signatureBytes;
        try {
            signatureBytes = Uint8Array.from(atob(signature), (character) => character.charCodeAt(0));
        } catch {
            return { status: 'invalid', reason: t('packages.signature.base64'), prefix };
        }
        let ofKind = 0;
        let holds = false;
        for (const pem of publicKeys) {
            let key;
            try {
                key = await subtle.importKey('spki', pemToDer(pem), webCryptoAlgorithm[algorithm].key, false, ['verify']);
            } catch {
                continue; // a key of another kind, or one that cannot be read
            }
            ofKind += 1;
            try {
                if (await subtle.verify(webCryptoAlgorithm[algorithm].verify, key, signatureBytes, digest)) { holds = true; break; }
            } catch {
                // A key that cannot verify is not a key that verifies.
            }
        }
        if (!ofKind) return { status: 'invalid', reason: t('packages.signature.noKeyOfKind', { algorithm: algorithmName(algorithm), prefix }), prefix };
        if (!holds) return { status: 'invalid', reason: t('packages.signature.noKey'), prefix };
    }
    return { status: 'verified', prefix, owner: entry.owner, postQuantum: read.version === hybridSignatureFormatVersion };
}
