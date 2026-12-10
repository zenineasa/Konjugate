// Copyright © 2026 Zenin Easa Panthakkalakath

// Makes a publisher's signing keys for Konjugate packages (docs/registry.md): an ECDSA P-521 key pair and an ML-DSA-87 key pair,
// the two a package is signed with together. The private keys are written to the folder given, readable by this user only, and
// never over keys already there; the public keys are printed as the publicKeys list of a registry entry, to put in
// registry/<prefix>.json.
//
//   node scripts/generateSigningKeys.mjs <folder outside this repository>
//
// Then sign a package with node scripts/signPackage.mjs.

import { generateKeyPairSync } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

export const signingKeyFiles = { ecdsa: 'ecdsa-p521.private.pem', mlDsa: 'ml-dsa-87.private.pem' };

const rootDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export async function generateSigningKeys(folder) {
    const inside = relative(rootDirectory, folder);
    if (!inside || (!inside.startsWith('..') && !isAbsolute(inside))) {
        throw new Error(`Keep the private keys outside the repository, not in ${folder}: anything in it can be committed by mistake.`);
    }
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const pairs = {
        ecdsa: generateKeyPairSync('ec', { namedCurve: 'P-521' }),
        mlDsa: generateKeyPairSync('ml-dsa-87')
    };
    const publicKeys = [];
    for (const [kind, { publicKey, privateKey }] of Object.entries(pairs)) {
        // flag 'wx': a key already there is never replaced, since packages signed with it could no longer be signed again.
        await writeFile(resolve(folder, signingKeyFiles[kind]), privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
        publicKeys.push(publicKey.export({ type: 'spki', format: 'pem' }));
    }
    return publicKeys;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const folder = process.argv[2];
    if (!folder) {
        console.error('Usage: node scripts/generateSigningKeys.mjs <folder outside this repository>');
        process.exit(2);
    }
    try {
        const publicKeys = await generateSigningKeys(resolve(folder));
        console.log(`The private keys are in ${resolve(folder)}: ${Object.values(signingKeyFiles).join(' and ')}. Keep them as you keep other release secrets.`);
        console.log('Add these to the publicKeys list of your registry entry (registry/<prefix>.json):');
        console.log(JSON.stringify(publicKeys, null, 4));
    } catch (error) {
        console.error(error.code === 'EEXIST' ? `${error.path} already exists; keys are never replaced. Name another folder.` : error.message);
        process.exit(1);
    }
}
