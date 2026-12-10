/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createPrivateKey, createPublicKey } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { strToU8 } from 'fflate';
import { createPackageArchive, signPackageArchive, verifyPackageArchive } from '../src/packageArchive.mjs';
import { generateSigningKeys, signingKeyFiles } from '../scripts/generateSigningKeys.mjs';

const rootDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const run = promisify(execFile);
const archive = () => createPackageArchive({
    packageManifest: { format: 'konjugate-package', formatVersion: 1, packageType: 'plugin', packageId: 'example.parts', name: 'Parts', version: '1.0.0', contents: { manifest: 'plugin.json' } },
    contributionManifest: { pluginId: 'example.parts', name: 'Parts', version: '1.0.0', apiVersion: 1, permissions: [], contributes: [{ kind: 'example', exampleId: 'parts', apiVersion: 1, name: 'Parts', entry: 'parts.kjt' }] },
    files: { 'parts.kjt': strToU8('{}') }
});

test('the key script makes an ECDSA P-521 and an ML-DSA-87 key, readable by this user only, that sign a package which verifies', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'konjugate-keys-'));
    try {
        const publicKeys = await generateSigningKeys(join(folder, 'keys'));
        assert.deepEqual(publicKeys.map((pem) => createPublicKey(pem).asymmetricKeyType), ['ec', 'ml-dsa-87']);
        const privateKeys = [];
        for (const name of Object.values(signingKeyFiles)) {
            const path = join(folder, 'keys', name);
            if (process.platform !== 'win32') assert.equal((await stat(path)).mode & 0o777, 0o600, name);
            privateKeys.push(await readFile(path, 'utf8'));
        }
        assert.equal(createPrivateKey(privateKeys[0]).asymmetricKeyDetails.namedCurve, 'secp521r1');
        const signed = signPackageArchive(archive(), { privateKeys, prefix: 'example' });
        assert.equal(verifyPackageArchive(signed, { namespaces: { prefixes: { example: { owner: 'Example Org', publicKeys } } } }).status, 'verified');
        // Never over keys already there.
        await assert.rejects(() => generateSigningKeys(join(folder, 'keys')), (error) => error.code === 'EEXIST');
    } finally {
        await rm(folder, { recursive: true, force: true });
    }
});

test('the key script keeps private keys out of the repository', async () => {
    for (const folder of [rootDirectory, join(rootDirectory, 'out', 'keys')]) {
        await assert.rejects(() => generateSigningKeys(folder), /outside the repository/);
    }
});

test('the signing script writes nothing when the signature does not verify against the registry', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'konjugate-keys-'));
    try {
        await generateSigningKeys(join(folder, 'keys'));
        const path = join(folder, 'parts.kjp');
        const unsigned = archive();
        await writeFile(path, unsigned);
        // "example" is not reserved in registry/, so the new keys verify nothing there.
        const failure = await run(process.execPath, [join(rootDirectory, 'scripts', 'signPackage.mjs'), path, '--prefix', 'example', '--keys', join(folder, 'keys')]).catch((error) => error);
        assert.equal(failure.code, 1);
        assert.match(failure.stderr, /does not verify against registry\/.*Nothing was written/);
        assert.deepEqual(await readFile(path), Buffer.from(unsigned));
    } finally {
        await rm(folder, { recursive: true, force: true });
    }
});
