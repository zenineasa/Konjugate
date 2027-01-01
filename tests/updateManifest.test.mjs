/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */
import assert from 'node:assert/strict';
import { createHash, createPublicKey, generateKeyPairSync } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { writeSignedUpdateManifest } from '../scripts/signUpdateManifest.mjs';
import { createUpdateManifest, fileMatchesManifest, releaseSigningPublicKeys, signUpdateManifest, verifyUpdateManifest } from '../src/updateManifest.mjs';

// The signed update manifest (src/updateManifest.mjs, docs/proposals/autoUpdates.md, "Authenticity, and post-quantum signatures"): an
// update is Konjugate's when its manifest holds both signatures, ECDSA P-521 and ML-DSA-87, for keys the app carries, is for the release,
// and lists the file's size and SHA-512.

const pem = (key) => key.export({ type: key.type === 'public' ? 'spki' : 'pkcs8', format: 'pem' });
function keyPair() {
    const ecdsa = generateKeyPairSync('ec', { namedCurve: 'P-521' });
    const mlDsa = generateKeyPairSync('ml-dsa-87');
    return { privateKeys: [pem(ecdsa.privateKey), pem(mlDsa.privateKey)], publicKeys: [pem(ecdsa.publicKey), pem(mlDsa.publicKey)], ecdsa, mlDsa };
}
const sha512 = (bytes) => createHash('sha512').update(bytes).digest('hex');
const appImage = Buffer.from('an AppImage');
const manifestBytes = createUpdateManifest({ version: '3.1.0', files: [{ name: 'Konjugate-3.1.0-x86_64.AppImage', size: appImage.length, sha512: sha512(appImage) }] });

test('the app carries one ECDSA P-521 and one ML-DSA-87 public key, the release keys', () => {
    const kinds = releaseSigningPublicKeys.map((key) => createPublicKey(key)).map((key) => key.asymmetricKeyDetails?.namedCurve ?? key.asymmetricKeyType);
    assert.deepEqual(kinds, ['secp521r1', 'ml-dsa-87']);
});

test('a manifest signed with both keys is taken, for the release it names', () => {
    const { privateKeys, publicKeys } = keyPair();
    const signatureBytes = signUpdateManifest(manifestBytes, privateKeys);
    const manifest = verifyUpdateManifest({ manifestBytes, signatureBytes, version: '3.1.0', publicKeys });
    assert.deepEqual(Object.keys(manifest.files), ['Konjugate-3.1.0-x86_64.AppImage']);
    assert.throws(() => verifyUpdateManifest({ manifestBytes, signatureBytes, version: '3.2.0', publicKeys }), /is for 3\.1\.0, not 3\.2\.0/);
});

test('signed with keys the app does not carry, it is refused: by default the app checks the release keys', () => {
    const { privateKeys } = keyPair();
    const signatureBytes = signUpdateManifest(manifestBytes, privateKeys);
    assert.throws(() => verifyUpdateManifest({ manifestBytes, signatureBytes, version: '3.1.0' }), /signature is not Konjugate's/);
});

test('a manifest changed after signing, a signature missing either algorithm, or one of them wrong, is refused', () => {
    const { privateKeys, publicKeys } = keyPair();
    const signatureBytes = signUpdateManifest(manifestBytes, privateKeys);
    const changed = Buffer.from(manifestBytes.toString().replace('3.1.0', '3.1.1'));
    assert.throws(() => verifyUpdateManifest({ manifestBytes: changed, signatureBytes, publicKeys }), /for another manifest/);
    const signature = JSON.parse(signatureBytes);
    for (const algorithm of ['ecdsa-p521-sha512', 'ml-dsa-87']) {
        const without = Buffer.from(JSON.stringify({ ...signature, signatures: signature.signatures.filter((entry) => entry.algorithm !== algorithm) }));
        assert.throws(() => verifyUpdateManifest({ manifestBytes, signatureBytes: without, publicKeys }), new RegExp(`no ${algorithm} signature`));
        // That algorithm's signature from another key: one of the pair alone vouches for nothing.
        const other = JSON.parse(signUpdateManifest(manifestBytes, keyPair().privateKeys));
        const mixed = Buffer.from(JSON.stringify({ ...signature, signatures: signature.signatures.map((entry) => (entry.algorithm === algorithm ? other.signatures.find((o) => o.algorithm === algorithm) : entry)) }));
        assert.throws(() => verifyUpdateManifest({ manifestBytes, signatureBytes: mixed, publicKeys }), new RegExp(`${algorithm} signature is not Konjugate's`));
    }
});

test('signing takes exactly the two kinds of key', () => {
    const { ecdsa, mlDsa } = keyPair();
    assert.throws(() => signUpdateManifest(manifestBytes, [pem(ecdsa.privateKey)]), /two keys/);
    assert.throws(() => signUpdateManifest(manifestBytes, [pem(ecdsa.privateKey), pem(ecdsa.privateKey)]), /two keys/);
    assert.ok(signUpdateManifest(manifestBytes, [pem(mlDsa.privateKey), pem(ecdsa.privateKey)]), 'in either order');
});

test('a manifest lists a file\'s SHA-256 when it is given, and refuses one that is not a SHA-256', () => {
    const digest = createHash('sha256').update(appImage).digest('hex');
    const listed = JSON.parse(createUpdateManifest({ version: '3.1.0', files: [{ name: 'konjugate-engine-3.1.0-linux-x64.tar.gz', size: appImage.length, sha512: sha512(appImage), sha256: digest }] }));
    assert.deepEqual(listed.files['konjugate-engine-3.1.0-linux-x64.tar.gz'], { size: appImage.length, sha512: sha512(appImage), sha256: digest });
    assert.deepEqual(Object.keys(JSON.parse(manifestBytes).files['Konjugate-3.1.0-x86_64.AppImage']), ['size', 'sha512'], 'without one, as before');
    assert.throws(() => createUpdateManifest({ version: '3.1.0', files: [{ name: 'a.tar.gz', size: 1, sha512: sha512(appImage), sha256: sha512(appImage) }] }), /Not a file a manifest can list/);
});

test('a file is the manifest\'s only with its size and SHA-512', async (context) => {
    const directory = await mkdtemp(join(tmpdir(), 'konjugate-manifest-'));
    context.after(() => rm(directory, { recursive: true, force: true }));
    const manifest = JSON.parse(manifestBytes);
    await writeFile(join(directory, 'good'), appImage);
    await writeFile(join(directory, 'bad'), Buffer.from('an AppImagf'));
    assert.equal(await fileMatchesManifest(manifest, 'Konjugate-3.1.0-x86_64.AppImage', join(directory, 'good')), true);
    assert.equal(await fileMatchesManifest(manifest, 'Konjugate-3.1.0-x86_64.AppImage', join(directory, 'bad')), false);
    assert.equal(await fileMatchesManifest(manifest, 'Konjugate-3.1.0-aarch64.AppImage', join(directory, 'good')), false, 'a file it does not list');
});

test('the release script lists the AppImages, macOS ZIPs, packed toolchains and the engine\'s own archives, signs, checks its own signature, and writes both files', async (context) => {
    const directory = await mkdtemp(join(tmpdir(), 'konjugate-release-'));
    context.after(() => rm(directory, { recursive: true, force: true }));
    const engineArchives = ['konjugate-engine-3.1.0-darwin-arm64.tar.gz', 'konjugate-engine-3.1.0-darwin-x64.tar.gz', 'konjugate-engine-3.1.0-linux-arm64.tar.gz',
        'konjugate-engine-3.1.0-linux-x64.tar.gz', 'konjugate-engine-3.1.0-win32-x64.zip'];
    for (const name of ['Konjugate-3.1.0-x86_64.AppImage', 'Konjugate-3.1.0-aarch64.AppImage', 'Konjugate-3.1.0-macos-arm64.zip', 'Konjugate-3.1.0-x64-setup.exe', 'Konjugate-3.1.0-arm64.dmg', 'Konjugate-3.1.0-x86_64.AppImage.zsync',
        'zig-0.16.0-darwin-arm64.tar.zst', 'python-3.13.13-linux-x64.tar.zst', 'zig-0.16.0-darwin-arm64.tar.zst.json', ...engineArchives,
        // Not the engine's archives: another name, or the Windows form for a Unix platform.
        'konjugate-engine-3.1.0-win32-x64.tar.gz', 'konjugate-engine-3.1.0-linux-x64.zip', 'other-engine-3.1.0-linux-x64.tar.gz', 'konjugate-engine-3.1.0-linux-x64.tar.gz.sha256']) {
        await writeFile(join(directory, name), Buffer.from(name));
    }
    const { privateKeys, publicKeys } = keyPair();
    const names = await writeSignedUpdateManifest({ folder: directory, version: '3.1.0', privateKeys, publicKeys });
    // The toolchains too, which the engine's `konjugate toolchains install` checks against it (docs/proposals/engineCommandLine.md, stage 3),
    // and the engine on its own on every platform (stage 6).
    assert.deepEqual(names, ['Konjugate-3.1.0-aarch64.AppImage', 'Konjugate-3.1.0-macos-arm64.zip', 'Konjugate-3.1.0-x86_64.AppImage', ...engineArchives,
        'python-3.13.13-linux-x64.tar.zst', 'zig-0.16.0-darwin-arm64.tar.zst']);
    const manifest = verifyUpdateManifest({ manifestBytes: await readFile(join(directory, 'update-manifest.json')), signatureBytes: await readFile(join(directory, 'update-manifest.sig.json')), version: '3.1.0', publicKeys });
    assert.ok(await fileMatchesManifest(manifest, 'Konjugate-3.1.0-macos-arm64.zip', join(directory, 'Konjugate-3.1.0-macos-arm64.zip')));
    // Each file's SHA-256 beside its size and SHA-512: what a person compares an engine archive with (sha256sum, shasum -a 256).
    for (const name of names) {
        const bytes = await readFile(join(directory, name));
        assert.deepEqual(manifest.files[name], { size: bytes.length, sha512: sha512(bytes), sha256: createHash('sha256').update(bytes).digest('hex') }, name);
    }
    // With keys the app does not carry, the script refuses before writing: a release never carries a signature the app would refuse.
    const elsewhere = await mkdtemp(join(tmpdir(), 'konjugate-release-'));
    context.after(() => rm(elsewhere, { recursive: true, force: true }));
    await writeFile(join(elsewhere, 'Konjugate-3.1.0-x86_64.AppImage'), appImage);
    await assert.rejects(writeSignedUpdateManifest({ folder: elsewhere, version: '3.1.0', privateKeys }), /not Konjugate's/);
});
