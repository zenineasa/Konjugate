// Copyright © 2026 Zenin Easa Panthakkalakath

// Signs a Konjugate package (.kja add-on or .kjp plugin) with a publisher's two keys, ECDSA P-521 and ML-DSA-87, as
// scripts/generateSigningKeys.mjs made them (docs/registry.md).
//
//   node scripts/signPackage.mjs <package> --prefix <your.prefix> --keys <folder> [--out <signed package>]
//
// Without --out the package is signed in place. The signature is checked against the registry here before anything is written,
// so a key not yet in registry/<prefix>.json is said at once rather than by every person who installs the package.

import { readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { loadNamespaceRegistry, signPackageArchive, verifyPackageArchive } from '../src/packageArchive.mjs';
import { signingKeyFiles } from './generateSigningKeys.mjs';

const rootDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const { values, positionals } = parseArgs({ allowPositionals: true, options: { prefix: { type: 'string' }, keys: { type: 'string' }, out: { type: 'string' } } });
if (positionals.length !== 1 || !values.prefix || !values.keys) {
    console.error('Usage: node scripts/signPackage.mjs <package> --prefix <your.prefix> --keys <folder> [--out <signed package>]');
    process.exit(2);
}
const source = resolve(positionals[0]);
const target = resolve(values.out ?? source);
try {
    const privateKeys = await Promise.all(Object.values(signingKeyFiles).map((name) => readFile(join(resolve(values.keys), name), 'utf8')));
    const signed = signPackageArchive(await readFile(source), { privateKeys, prefix: values.prefix });
    const verification = verifyPackageArchive(signed, { namespaces: await loadNamespaceRegistry(join(rootDirectory, 'registry')) });
    if (verification.status !== 'verified') {
        console.error(`Signed, but the signature does not verify against registry/: ${verification.reason ?? verification.status}. Nothing was written.`);
        process.exit(1);
    }
    // Written beside the target and moved over it, so a package signed in place is never left half written.
    await writeFile(`${target}.signing`, signed);
    await rename(`${target}.signing`, target);
    console.log(`Signed ${target} as ${values.prefix} (ECDSA P-521 and ML-DSA-87); it verifies against registry/${values.prefix}.json.`);
} catch (error) {
    console.error(error.message);
    process.exit(1);
}
