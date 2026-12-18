/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The signatures Konjugate makes and checks over a SHA-512 digest (docs/postQuantum.md): ECDSA P-521 and ML-DSA-87 together, so a forger
// has to break both, the classical one until a quantum computer exists and ML-DSA (FIPS 204) after; and Ed25519, which signed version 1
// packages and is still checked for them. Shared by extension packages (src/packageArchive.mjs) and app updates (src/updateManifest.mjs),
// so the two are one construction.

import { sign as cryptoSign, verify as cryptoVerify } from 'node:crypto';

// Which signature a key makes or checks: 'ed25519', 'ecdsa-p521-sha512', 'ml-dsa-87', or null for any other key.
export function keyAlgorithm(key) {
    if (key.asymmetricKeyType === 'ed25519') return 'ed25519';
    if (key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'secp521r1') return 'ecdsa-p521-sha512';
    if (key.asymmetricKeyType === 'ml-dsa-87') return 'ml-dsa-87';
    return null;
}

export function signWith(algorithm, digest, key) {
    // ECDSA's signature as r || s (IEEE P1363), the form WebCrypto checks, rather than node's DER default.
    if (algorithm === 'ecdsa-p521-sha512') return cryptoSign('sha512', digest, { key, dsaEncoding: 'ieee-p1363' });
    return cryptoSign(null, digest, key);
}

export function verifyWith(algorithm, digest, key, signature) {
    if (algorithm === 'ecdsa-p521-sha512') return cryptoVerify('sha512', digest, { key, dsaEncoding: 'ieee-p1363' }, signature);
    return cryptoVerify(null, digest, key, signature);
}

// The two algorithms a hybrid signature has, in the order it lists them.
export const hybridAlgorithms = Object.freeze(['ecdsa-p521-sha512', 'ml-dsa-87']);
