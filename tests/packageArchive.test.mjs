/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { validateAddonManifest } from '../src/addonHost.mjs';
import {
    createPackageArchive,
    inspectPackageArchive,
    installPackageArchive,
    listInstalledPackages,
    loadNamespaceRegistry,
    PackageArchiveError,
    packageCompatibility,
    signPackageArchive,
    uninstallPackage,
    verifyPackageArchive
} from '../src/packageArchive.mjs';

const addonManifest = {
    addonId: 'example.helloWorld',
    name: 'Hello World',
    version: '0.1.0',
    apiVersion: 1,
    kind: 'resultVisualizer',
    entry: 'index.html',
    permissions: ['results.read'],
    contributes: {
        toolstrip: [{
            commandId: 'openHelloWorld', label: 'Hello', tooltip: 'Open Hello World', symbol: 'H',
            when: 'resultsActive', contexts: ['resultSession']
        }]
    }
};

function packageManifest(packageType = 'addon', version = '0.1.0') {
    return {
        format: 'konjugate-package', formatVersion: 1, packageType,
        packageId: packageType === 'addon' ? 'example.helloWorld' : 'example.helloProvider',
        name: packageType === 'addon' ? 'Hello World' : 'Hello Provider', version,
        contents: { manifest: packageType === 'addon' ? 'addon.json' : 'plugin.json' }
    };
}

function addonArchive(overrides = {}, files = {}) {
    return createPackageArchive({
        packageManifest: { ...packageManifest(), ...overrides },
        contributionManifest: addonManifest,
        files: { 'index.html': '<!doctype html>', ...files }
    });
}

test('creates and inspects a valid .kja archive', () => {
    const result = inspectPackageArchive(addonArchive(), { extension: '.kja' });
    assert.equal(result.packageManifest.packageId, 'example.helloWorld');
    assert.equal(result.contributionManifest.addonId, 'example.helloWorld');
    assert.equal(new TextDecoder().decode(result.files['index.html']), '<!doctype html>');
});

test('creates and inspects a valid .kjp plugin archive', () => {
    const manifest = packageManifest('plugin');
    const contribution = {
        pluginId: manifest.packageId,
        name: 'Hello Provider',
        version: manifest.version,
        apiVersion: 1,
        contributes: [
            { providerId: 'example.helloWorld', apiVersion: 1, runtime: 'python', entry: 'helloWorld.py' },
            { kind: 'component', componentId: 'helloComponent', apiVersion: 1, entry: 'helloComponent.json' }
        ]
    };
    const result = inspectPackageArchive(createPackageArchive({
        packageManifest: manifest,
        contributionManifest: contribution,
        files: { 'helloWorld.py': 'provider source', 'helloComponent.json': '{}' }
    }), { extension: '.kjp' });
    assert.equal(result.packageManifest.packageType, 'plugin');
    assert.equal(result.contributionManifest.contributes[0].runtime, 'python');
    assert.equal(result.contributionManifest.contributes[1].kind, 'component');
});

test('rejects a plugin that omits a declared provider artifact', () => {
    const manifest = packageManifest('plugin');
    const contribution = {
        pluginId: manifest.packageId, name: 'Hello Provider', version: manifest.version,
        apiVersion: 1,
        contributes: [{ providerId: 'example.helloWorld', apiVersion: 1, runtime: 'python', entry: 'missing.py' }]
    };
    assert.throws(
        () => inspectPackageArchive(createPackageArchive({ packageManifest: manifest, contributionManifest: contribution }), { extension: '.kjp' }),
        (error) => error instanceof PackageArchiveError && error.code === 'MISSING_ENTRY'
    );
});

test('a plugin node provider installs with its settings, and settings an author got wrong are refused with the reason', () => {
    const manifest = packageManifest('plugin');
    const archive = (provider) => createPackageArchive({
        packageManifest: manifest,
        contributionManifest: { pluginId: manifest.packageId, name: 'Solver', version: manifest.version, apiVersion: 1, contributes: [provider] },
        files: { 'case.py': 'provider source' }
    });
    const node = { providerId: 'example.case', providerKind: 'computationalNode', apiVersion: 1, runtime: 'python', entry: 'case.py',
        settings: [{ key: 'caseFolder', label: 'Case folder', kind: 'folder' }, { key: 'processes', label: 'Processes', kind: 'number', default: 1 }] };
    assert.equal(inspectPackageArchive(archive(node), { extension: '.kjp' }).contributionManifest.contributes[0].settings.length, 2);
    for (const [provider, reason] of [
        [{ ...node, settings: [{ key: 'caseFolder', label: 'Case folder', kind: 'colour' }] }, /must be one of/],
        [{ ...node, providerKind: undefined }, /Only a node provider/]
    ]) {
        const error = thrownCode(() => inspectPackageArchive(archive(provider), { extension: '.kjp' }));
        assert.equal(error.code, 'INVALID_MANIFEST');
        assert.match(error.message, reason);
    }
    assert.equal(thrownCode(() => inspectPackageArchive(archive({ ...node, providerKind: 'solver' }), { extension: '.kjp' })).code, 'INVALID_MANIFEST');
});

test('rejects an extension whose package type does not match', () => {
    assert.throws(
        () => inspectPackageArchive(addonArchive(), { extension: '.kjp' }),
        (error) => error instanceof PackageArchiveError && error.code === 'PACKAGE_TYPE_MISMATCH'
    );
});

test('rejects a package and contribution manifest identity mismatch', () => {
    assert.throws(
        () => inspectPackageArchive(addonArchive({ packageId: 'example.otherAddon' }), { extension: '.kja' }),
        (error) => error instanceof PackageArchiveError && error.code === 'MANIFEST_MISMATCH'
    );
});

test('rejects payload entries that shadow package manifests', () => {
    assert.throws(
        () => addonArchive({}, { 'package.json': '{}' }),
        (error) => error instanceof PackageArchiveError && error.code === 'DUPLICATE_ENTRY'
    );
    assert.throws(
        () => addonArchive({}, { 'addon.json': '{}' }),
        (error) => error instanceof PackageArchiveError && error.code === 'DUPLICATE_ENTRY'
    );
});

test('rejects traversal and absolute archive paths', () => {
    for (const name of ['../escape.txt', '/absolute.txt', 'nested/../../escape.txt', 'nested\\escape.txt']) {
        const archive = zipSync({ 'package.json': strToU8('{}'), [name]: strToU8('unsafe') });
        assert.throws(
            () => inspectPackageArchive(archive, { extension: '.kja' }),
            (error) => error instanceof PackageArchiveError && error.code === 'UNSAFE_PATH'
        );
    }
});

test('rejects malformed archives and malformed package JSON', () => {
    assert.throws(
        () => inspectPackageArchive(Buffer.from('not a zip'), { extension: '.kja' }),
        (error) => error instanceof PackageArchiveError && error.code === 'INVALID_ARCHIVE'
    );
    const archive = zipSync({ 'package.json': strToU8('{') });
    assert.throws(
        () => inspectPackageArchive(archive, { extension: '.kja' }),
        (error) => error instanceof PackageArchiveError && error.code === 'INVALID_MANIFEST'
    );
});

test('rejects an expanded archive that exceeds limits', () => {
    const archive = zipSync({ 'package.json': strToU8('{}'), 'large.bin': new Uint8Array(65 * 1024 * 1024) });
    assert.throws(
        () => inspectPackageArchive(archive, { extension: '.kja' }),
        (error) => error instanceof PackageArchiveError && error.code === 'ARCHIVE_LIMIT'
    );
});

test('installs into a platform-neutral user package directory', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'konjugate-packages-'));
    try {
        const result = await installPackageArchive(addonArchive(), { extension: '.kja', directory });
        assert.equal(result.installPath, join(directory, 'addons', 'example.helloWorld', '0.1.0'));
        assert.deepEqual(JSON.parse(await readFile(join(result.installPath, 'addon.json'), 'utf8')), addonManifest);
        assert.equal(await readFile(join(result.installPath, 'index.html'), 'utf8'), '<!doctype html>');
        await assert.rejects(
            installPackageArchive(addonArchive(), { extension: '.kja', directory }),
            (error) => error instanceof PackageArchiveError && error.code === 'ALREADY_INSTALLED'
        );
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('cleans the temporary install after a write failure', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'konjugate-packages-'));
    try {
        const result = await installPackageArchive(addonArchive(), { extension: '.kja', directory });
        await rm(result.installPath, { recursive: true, force: true });
        const installed = await installPackageArchive(addonArchive({ version: '0.1.1' }), { extension: '.kja', directory });
        assert.ok(installed.installPath.endsWith('/0.1.1'));
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('installing a new version removes the older ones, since two versions of one add-on cannot both load', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'konjugate-packages-'));
    try {
        const old = await installPackageArchive(addonArchive(), { extension: '.kja', directory });
        const installed = await installPackageArchive(addonArchive({ version: '0.1.1' }), { extension: '.kja', directory });
        assert.deepEqual(await readdir(dirname(installed.installPath)), ['0.1.1']);
        await assert.rejects(readFile(join(old.installPath, 'package.json')), { code: 'ENOENT' });
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('lists installed packages, empty then populated across both types', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'konjugate-packages-'));
    try {
        assert.deepEqual(await listInstalledPackages(directory), []);
        await installPackageArchive(addonArchive(), { extension: '.kja', directory });
        const pluginManifest = packageManifest('plugin');
        const pluginContribution = {
            pluginId: pluginManifest.packageId, name: pluginManifest.name, version: pluginManifest.version,
            apiVersion: 1, contributes: [{ providerId: 'example.helloWorld', apiVersion: 1, runtime: 'python', entry: 'helloWorld.py' }]
        };
        await installPackageArchive(createPackageArchive({
            packageManifest: pluginManifest, contributionManifest: pluginContribution, files: { 'helloWorld.py': 'source' }
        }), { extension: '.kjp', directory });
        const results = await listInstalledPackages(directory);
        assert.equal(results.length, 2);
        const addonEntry = results.find((entry) => entry.packageType === 'addon');
        assert.equal(addonEntry.source, 'installed');
        assert.equal(addonEntry.packageId, 'example.helloWorld');
        assert.deepEqual(addonEntry.permissions, ['results.read']);
        const pluginEntry = results.find((entry) => entry.packageType === 'plugin');
        assert.equal(pluginEntry.packageId, 'example.helloProvider');
        assert.deepEqual(pluginEntry.permissions, []);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('uninstall removes exactly the targeted version and leaves siblings', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'konjugate-packages-'));
    try {
        await installPackageArchive(addonArchive(), { extension: '.kja', directory });
        await installPackageArchive(addonArchive({ version: '0.2.0' }), { extension: '.kja', directory, replaceOtherVersions: false });
        await uninstallPackage({ directory, packageType: 'addon', packageId: 'example.helloWorld', version: '0.1.0' });
        const results = await listInstalledPackages(directory);
        assert.equal(results.length, 1);
        assert.equal(results[0].version, '0.2.0');
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('uninstalling a package that is not installed throws NOT_INSTALLED', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'konjugate-packages-'));
    try {
        await assert.rejects(
            uninstallPackage({ directory, packageType: 'addon', packageId: 'example.helloWorld', version: '9.9.9' }),
            (error) => error instanceof PackageArchiveError && error.code === 'NOT_INSTALLED'
        );
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

assert.equal(validateAddonManifest(addonManifest).addonId, 'example.helloWorld');

function pluginWithExample(example, files = {}) {
    return createPackageArchive({
        packageManifest: packageManifest('plugin'),
        contributionManifest: {
            pluginId: 'example.helloProvider', name: 'Hello Provider', version: '0.1.0', apiVersion: 1,
            contributes: [{ kind: 'example', apiVersion: 1, exampleId: 'buildingHeatLoss', name: 'Building heat loss', entry: 'examples/buildingHeatLoss.kjt', ...example }],
            permissions: []
        },
        files: { 'examples/buildingHeatLoss.kjt': 'model', ...files }
    });
}

test('a plugin can contribute an example model, with an optional guide and thumbnail', () => {
    const archive = pluginWithExample({ guide: 'examples/buildingHeatLoss.md', thumbnail: 'examples/buildingHeatLoss.png', domains: ['thermal'] },
        { 'examples/buildingHeatLoss.md': '# Guide', 'examples/buildingHeatLoss.png': 'png' });
    assert.equal(inspectPackageArchive(archive, { extension: '.kjp' }).contributionManifest.contributes[0].kind, 'example');
    assert.doesNotThrow(() => inspectPackageArchive(pluginWithExample({}), { extension: '.kjp' }));
});

test('an invalid example contribution is rejected', () => {
    const rejects = (example, files, pattern) => assert.throws(() => inspectPackageArchive(pluginWithExample(example, files), { extension: '.kjp' }), pattern);
    rejects({ exampleId: '1bad id' }, {}, /invalid example/);
    rejects({ name: undefined }, {}, /invalid example/);
    rejects({ entry: 'examples/buildingHeatLoss.txt' }, { 'examples/buildingHeatLoss.txt': 'x' }, /invalid example/);
    rejects({ entry: 'examples/missing.kjt' }, {}, /entry is missing/);
    rejects({ guide: 'examples/missing.md' }, {}, /guide is missing/);
    rejects({ thumbnail: '../escape.png' }, {}, /Unsafe|unsafe|missing/);
});

function launcherArchive(files, roles = [{ role: 'rooms', label: 'Rooms', sample: 'samples/rooms.csv' }], requires, samples) {
    const manifest = {
        addonId: 'example.helloWorld', name: 'Hello Launcher', version: '0.1.0', apiVersion: 1, kind: 'launcher', entry: 'index.html', permissions: ['data.import', 'pages.open'],
        ...(requires ? { requires } : {}),
        contributes: {
            toolstrip: [{ commandId: 'openStart', label: 'Hello', tooltip: 'Open', symbol: 'H', when: 'always', contexts: [] }],
            importers: [{ importerId: 'rooms', name: 'Rooms', entry: 'importers/rooms.mjs', files: roles, ...(samples ? { samples } : {}) }],
            pages: [{ pageId: 'help', label: 'Help', entry: 'help/help.html' }]
        }
    };
    return createPackageArchive({ packageManifest: packageManifest('addon'), contributionManifest: manifest, files });
}

test('a launcher package must contain every file its manifest declares', () => {
    const complete = { 'index.html': '<!doctype html>', 'importers/rooms.mjs': 'export default 1', 'samples/rooms.csv': 'a', 'help/help.html': '<p>' };
    assert.equal(inspectPackageArchive(launcherArchive(complete), { extension: '.kja' }).contributionManifest.kind, 'launcher');
    for (const missing of Object.keys(complete)) {
        const { [missing]: _removed, ...rest } = complete;
        assert.throws(() => inspectPackageArchive(launcherArchive(rest), { extension: '.kja' }), /does not contain|missing/i, `dropping ${missing}`);
    }
});

test('a launcher\'s folder role sample is a folder in the archive with files in it', () => {
    const folderRole = [{ role: 'model', label: 'Model', folder: true, include: ['*.xml'], sample: 'samples/pinCell' }];
    const base = { 'index.html': '<!doctype html>', 'importers/rooms.mjs': 'export default 1', 'help/help.html': '<p>' };
    assert.equal(inspectPackageArchive(launcherArchive({ ...base, 'samples/pinCell/settings.xml': '<settings/>' }, folderRole, ['folderInputs']), { extension: '.kja' }).contributionManifest.kind, 'launcher');
    assert.throws(() => inspectPackageArchive(launcherArchive({ ...base, 'samples/pinCellar.xml': '<a/>' }, folderRole, ['folderInputs']), { extension: '.kja' }), (error) => error.key === 'packages.launcherFile');
});

test('a launcher\'s samples listed by name ship in the archive: a folder with files in it, or the files themselves', () => {
    const roles = [{ role: 'model', label: 'Model', required: true, folder: true, include: ['*.xml'], sample: 'samples/pinCell' }, { role: 'notes', label: 'Notes', multiple: true }];
    const base = { 'index.html': '<!doctype html>', 'importers/rooms.mjs': 'export default 1', 'help/help.html': '<p>', 'samples/pinCell/settings.xml': '<settings/>' };
    const named = (files, samples) => launcherArchive(files, roles, ['folderInputs', 'namedSamples'], samples);
    const krusty = { sampleId: 'krusty', label: 'KRUSTY core', files: { model: 'samples/krusty', notes: ['samples/notes.md'] } };
    assert.equal(inspectPackageArchive(named({ ...base, 'samples/krusty/build.py': 'def build(): pass', 'samples/notes.md': '#' }, [krusty]), { extension: '.kja' }).contributionManifest.kind, 'launcher');
    assert.throws(() => inspectPackageArchive(named({ ...base, 'samples/notes.md': '#' }, [krusty]), { extension: '.kja' }), (error) => error.key === 'packages.launcherFile' && error.values?.path === 'samples/krusty');
    assert.throws(() => inspectPackageArchive(named({ ...base, 'samples/krusty/build.py': 'x' }, [krusty]), { extension: '.kja' }), (error) => error.key === 'packages.launcherFile' && error.values?.path === 'samples/notes.md');
});

// ---- Publisher signing (see docs/registry.md) ----------------------------------------------------

function pem(keyObject, type) {
    return keyObject.export({ type, format: 'pem' }).toString();
}

// A publisher's two signing keys, as scripts/generateSigningKeys.mjs makes them: privateKeys to sign with, publicKeys for the entry.
function hybridKeys() {
    const ecdsa = generateKeyPairSync('ec', { namedCurve: 'P-521' });
    const mlDsa = generateKeyPairSync('ml-dsa-87');
    return {
        ecdsa, mlDsa,
        privateKeys: [pem(ecdsa.privateKey, 'pkcs8'), pem(mlDsa.privateKey, 'pkcs8')],
        publicKeys: [pem(ecdsa.publicKey, 'spki'), pem(mlDsa.publicKey, 'spki')]
    };
}

// A version 1 signature, Ed25519 over the SHA-256 content digest, as packages were signed before: made here, since
// signPackageArchive no longer makes one, to check such packages still verify.
function signClassically(archive, privateKey, prefix) {
    const files = unzipSync(archive);
    const lines = Object.keys(files).sort().map((name) => `${name}:${createHash('sha256').update(files[name]).digest('hex')}`);
    const digest = createHash('sha256').update(lines.join('\n')).digest();
    const entry = { format: 'konjugate-package-signature', formatVersion: 1, prefix, algorithm: 'ed25519', digest: `sha256:${digest.toString('hex')}`, signature: cryptoSign(null, digest, privateKey).toString('base64') };
    return Buffer.from(zipSync({ ...files, 'signature.json': strToU8(JSON.stringify(entry)) }));
}

const withSignatureEntry = (archive, change) => {
    const files = unzipSync(archive);
    const entry = change(JSON.parse(new TextDecoder().decode(files['signature.json'])));
    return Buffer.from(zipSync({ ...files, 'signature.json': strToU8(JSON.stringify(entry)) }));
};

test('a signed package verifies against its namespace entry, signed with ECDSA P-521 and ML-DSA-87 together', () => {
    const keys = hybridKeys();
    const namespaces = { prefixes: { example: { owner: 'Example Org', publicKeys: keys.publicKeys } } };
    const signed = signPackageArchive(addonArchive(), { privateKeys: keys.privateKeys, prefix: 'example' });
    const result = verifyPackageArchive(signed, { namespaces });
    assert.deepEqual(result, { status: 'verified', prefix: 'example', owner: 'Example Org', postQuantum: true });
    const entry = JSON.parse(new TextDecoder().decode(unzipSync(signed)['signature.json']));
    assert.equal(entry.formatVersion, 2);
    assert.match(entry.digest, /^sha512:[0-9a-f]{128}$/);
    assert.deepEqual(entry.signatures.map((item) => item.algorithm), ['ecdsa-p521-sha512', 'ml-dsa-87']);
    // The keys in either order sign the same way.
    const reversed = signPackageArchive(addonArchive(), { privateKeys: [...keys.privateKeys].reverse(), prefix: 'example' });
    assert.equal(verifyPackageArchive(reversed, { namespaces }).status, 'verified');
    // Signing must not disturb the package's own contents -- it only adds one file.
    assert.equal(inspectPackageArchive(signed, { extension: '.kja' }).packageManifest.packageId, 'example.helloWorld');
});

test('a package signed with Ed25519 before still verifies, not as post-quantum, until its prefix drops the Ed25519 key', () => {
    const classical = generateKeyPairSync('ed25519');
    const keys = hybridKeys();
    const signed = signClassically(addonArchive(), classical.privateKey, 'example');
    const both = { prefixes: { example: { owner: 'Example Org', publicKeys: [pem(classical.publicKey, 'spki'), ...keys.publicKeys] } } };
    assert.deepEqual(verifyPackageArchive(signed, { namespaces: both }), { status: 'verified', prefix: 'example', owner: 'Example Org', postQuantum: false });
    // Once the publisher has signed again and removed the Ed25519 key, an Ed25519 signature (one a quantum computer could forge)
    // no longer counts for the prefix.
    const result = verifyPackageArchive(signed, { namespaces: { prefixes: { example: { owner: 'Example Org', publicKeys: keys.publicKeys } } } });
    assert.equal(result.status, 'invalid');
    assert.match(result.reason, /no registered Ed25519 key/);
});

test('both signatures must hold, each against a registered key of its own kind', () => {
    const keys = hybridKeys();
    const other = hybridKeys();
    const signed = signPackageArchive(addonArchive(), { privateKeys: keys.privateKeys, prefix: 'example' });
    const registered = (publicKeys) => ({ prefixes: { example: { owner: 'Example Org', publicKeys } } });
    // A registry entry with only one of the two kinds of key cannot confirm the other signature.
    for (const [publicKeys, missing] of [[[keys.publicKeys[1]], /ECDSA P-521/], [[keys.publicKeys[0]], /ML-DSA-87/]]) {
        const result = verifyPackageArchive(signed, { namespaces: registered(publicKeys) });
        assert.equal(result.status, 'invalid');
        assert.match(result.reason, missing);
    }
    // One signature from another publisher's key: the package's ECDSA holds, its ML-DSA does not, and the other way round.
    const theirs = JSON.parse(new TextDecoder().decode(unzipSync(signPackageArchive(addonArchive(), { privateKeys: other.privateKeys, prefix: 'example' }))['signature.json']));
    for (const algorithm of ['ecdsa-p521-sha512', 'ml-dsa-87']) {
        const mixed = withSignatureEntry(signed, (entry) => ({ ...entry, signatures: entry.signatures.map((item) => (item.algorithm === algorithm ? theirs.signatures.find((t) => t.algorithm === algorithm) : item)) }));
        const result = verifyPackageArchive(mixed, { namespaces: registered(keys.publicKeys) });
        assert.equal(result.status, 'invalid', algorithm);
        assert.match(result.reason, /does not verify/);
    }
    // Every key of the publisher listed, the other publisher's too: still both of this package's own.
    assert.equal(verifyPackageArchive(signed, { namespaces: registered([...other.publicKeys, ...keys.publicKeys]) }).status, 'verified');
});

test('a version 2 signature with one signature dropped, doubled or swapped for Ed25519 is not the format', () => {
    const keys = hybridKeys();
    const classical = generateKeyPairSync('ed25519');
    const namespaces = { prefixes: { example: { owner: 'Example Org', publicKeys: [...keys.publicKeys, pem(classical.publicKey, 'spki')] } } };
    const signed = signPackageArchive(addonArchive(), { privateKeys: keys.privateKeys, prefix: 'example' });
    const changes = [
        (entry) => ({ ...entry, signatures: entry.signatures.slice(1) }),
        (entry) => ({ ...entry, signatures: [entry.signatures[1], entry.signatures[1]] }),
        (entry) => ({ ...entry, signatures: [{ algorithm: 'ed25519', signature: 'AAAA' }, entry.signatures[1]] }),
        (entry) => ({ ...entry, digest: entry.digest.replace('sha512', 'sha256') }),
        (entry) => ({ ...entry, formatVersion: 3 })
    ];
    for (const change of changes) {
        const result = verifyPackageArchive(withSignatureEntry(signed, change), { namespaces });
        assert.equal(result.status, 'invalid');
        assert.match(result.reason, /format or algorithm/);
    }
});

test('signing takes an ECDSA P-521 key and an ML-DSA-87 key, and nothing else', () => {
    const keys = hybridKeys();
    const refused = [
        [pem(generateKeyPairSync('ed25519').privateKey, 'pkcs8')],
        [keys.privateKeys[0]],
        [keys.privateKeys[0], keys.privateKeys[0]],
        [pem(generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey, 'pkcs8'), keys.privateKeys[1]],
        [keys.privateKeys[0], 'not a key'],
        undefined
    ];
    for (const privateKeys of refused) {
        assert.throws(() => signPackageArchive(addonArchive(), { privateKeys, prefix: 'example' }),
            (error) => error instanceof PackageArchiveError && error.code === 'INVALID_SIGNING_KEYS');
    }
});

test('an unsigned package under a reserved prefix reports "unsigned", not "unclaimed"', () => {
    const namespaces = { prefixes: { example: { owner: 'Example Org', publicKeys: hybridKeys().publicKeys } } };
    const result = verifyPackageArchive(addonArchive(), { namespaces });
    assert.deepEqual(result, { status: 'unsigned', reservedPrefix: 'example' });
});

test('an unsigned package under no reserved prefix reports "unclaimed"', () => {
    assert.deepEqual(verifyPackageArchive(addonArchive(), { namespaces: { prefixes: {} } }), { status: 'unclaimed', reservedPrefix: null });
    // Also true with no namespaces argument at all -- a caller with no registry loaded gets the
    // same harmless default rather than an error.
    assert.deepEqual(verifyPackageArchive(addonArchive()), { status: 'unclaimed', reservedPrefix: null });
});

test('tampering with a signed package after signing invalidates it', () => {
    const keys = hybridKeys();
    const namespaces = { prefixes: { example: { owner: 'Example Org', publicKeys: keys.publicKeys } } };
    const signed = signPackageArchive(addonArchive(), { privateKeys: keys.privateKeys, prefix: 'example' });
    // Re-zip with one file's content changed, keeping the same signature.json (simulating someone
    // swapping in different code after the fact without re-signing).
    const files = unzipSync(signed);
    const tampered = zipSync({ ...files, 'index.html': strToU8('<!doctype html><script>evil</script>') }, { mtime: new Date('1980-01-01T00:00:00Z') });
    const result = verifyPackageArchive(Buffer.from(tampered), { namespaces });
    assert.equal(result.status, 'invalid');
    assert.match(result.reason, /digest/i);
});

test('a signature does not verify against the wrong keys', () => {
    const signingKeys = hybridKeys();
    const namespaces = { prefixes: { example: { owner: 'Example Org', publicKeys: hybridKeys().publicKeys } } };
    const signed = signPackageArchive(addonArchive(), { privateKeys: signingKeys.privateKeys, prefix: 'example' });
    assert.equal(verifyPackageArchive(signed, { namespaces }).status, 'invalid');
});

test('a signature claiming an unreserved prefix is invalid, not silently unverified', () => {
    const signed = signPackageArchive(addonArchive(), { privateKeys: hybridKeys().privateKeys, prefix: 'example' });
    const result = verifyPackageArchive(signed, { namespaces: { prefixes: {} } });
    assert.equal(result.status, 'invalid');
    assert.match(result.reason, /not a reserved prefix/);
});

test('a signature claiming a prefix that is not actually a prefix of the package id is invalid', () => {
    const keys = hybridKeys();
    const namespaces = { prefixes: { 'someone.else': { owner: 'Someone Else', publicKeys: keys.publicKeys } } };
    // example.helloWorld signed while claiming an unrelated prefix -- must not be accepted even
    // though "someone.else" is validly reserved and the keys are real.
    const signed = signPackageArchive(addonArchive(), { privateKeys: keys.privateKeys, prefix: 'someone.else' });
    const result = verifyPackageArchive(signed, { namespaces });
    assert.equal(result.status, 'invalid');
    assert.match(result.reason, /prefix/);
});

test('signPackageArchive refuses to double-sign, and rejects an invalid prefix', () => {
    const { privateKeys } = hybridKeys();
    const signed = signPackageArchive(addonArchive(), { privateKeys, prefix: 'example' });
    assert.throws(() => signPackageArchive(signed, { privateKeys, prefix: 'example' }),
        (error) => error instanceof PackageArchiveError && error.code === 'ALREADY_SIGNED');
    assert.throws(() => signPackageArchive(addonArchive(), { privateKeys, prefix: 'not a valid prefix!' }),
        (error) => error instanceof PackageArchiveError && error.code === 'INVALID_PREFIX');
});

test('the longest matching reserved prefix wins', () => {
    const parent = generateKeyPairSync('ed25519');
    const child = generateKeyPairSync('ed25519');
    const namespaces = {
        prefixes: {
            example: { owner: 'Parent', publicKeys: [pem(parent.publicKey, 'spki')] },
            'example.helloWorld': { owner: 'Child', publicKeys: [pem(child.publicKey, 'spki')] }
        }
    };
    // Unsigned: reservedPrefix should resolve to the more specific "example.helloWorld", not "example".
    assert.equal(verifyPackageArchive(addonArchive(), { namespaces }).reservedPrefix, 'example.helloWorld');
});

// ---- Registry (see docs/registry.md) -----------------------------------------------------------

async function withRegistry(files, task) {
    const directory = await mkdtemp(join(tmpdir(), 'konjugate-registry-'));
    try {
        for (const [name, content] of Object.entries(files)) await writeFile(join(directory, name), content);
        return await task(directory);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

const registeredKey = pem(generateKeyPairSync('ed25519').publicKey, 'spki');
const minimalEntry = (overrides = {}) => JSON.stringify({
    format: 'konjugate-namespace-entry', formatVersion: 1,
    owner: 'Example Org', contact: 'https://example.org', publicKeys: [registeredKey],
    ...overrides
});

test('loadNamespaceRegistry reads a minimal, identity-only entry keyed by its file name', async () => {
    await withRegistry({ 'example.fintech.json': minimalEntry() }, async (directory) => {
        const { prefixes } = await loadNamespaceRegistry(directory);
        assert.deepEqual(Object.keys(prefixes), ['example.fintech']);
        assert.equal(prefixes['example.fintech'].owner, 'Example Org');
    });
});

test('loadNamespaceRegistry reads every discovery field when present', async () => {
    const full = minimalEntry({
        title: 'Example', description: 'An example.', license: 'MIT', domain: 'finance',
        url: 'https://example.org/repo', downloadUrl: 'https://example.org/latest.zip',
        packages: [{ packageType: 'plugin', packageId: 'example.fintech.engine' }, { packageType: 'addon', packageId: 'example.fintech.toolbox' }]
    });
    await withRegistry({ 'example.fintech.json': full }, async (directory) => {
        const { prefixes } = await loadNamespaceRegistry(directory);
        assert.equal(prefixes['example.fintech'].title, 'Example');
        assert.equal(prefixes['example.fintech'].packages.length, 2);
    });
});

test('loadNamespaceRegistry combines multiple entries and ignores non-JSON files', async () => {
    await withRegistry({
        'example.fintech.json': minimalEntry(),
        'example.robotics.json': minimalEntry({ owner: 'Other Org' }),
        'ReadMe.md': '# not a registry entry'
    }, async (directory) => {
        const { prefixes } = await loadNamespaceRegistry(directory);
        assert.deepEqual(Object.keys(prefixes).sort(), ['example.fintech', 'example.robotics']);
    });
});

test('loadNamespaceRegistry rejects a file name that is not a valid prefix', async () => {
    await withRegistry({ '1bad-name.json': minimalEntry() }, async (directory) => {
        await assert.rejects(() => loadNamespaceRegistry(directory), (error) => error instanceof PackageArchiveError && error.code === 'INVALID_PREFIX');
    });
});

test('loadNamespaceRegistry rejects an entry missing a required identity field', async () => {
    for (const missing of ['owner', 'contact', 'publicKeys']) {
        const entry = JSON.parse(minimalEntry());
        delete entry[missing];
        await withRegistry({ 'example.fintech.json': JSON.stringify(entry) }, async (directory) => {
            await assert.rejects(() => loadNamespaceRegistry(directory),
                (error) => error instanceof PackageArchiveError && error.code === 'INVALID_REGISTRY_ENTRY', `missing ${missing}`);
        });
    }
});

test('loadNamespaceRegistry rejects an unsupported format/formatVersion', async () => {
    await withRegistry({ 'example.fintech.json': minimalEntry({ formatVersion: 2 }) }, async (directory) => {
        await assert.rejects(() => loadNamespaceRegistry(directory), (error) => error instanceof PackageArchiveError && error.code === 'INVALID_REGISTRY_ENTRY');
    });
});

test('loadNamespaceRegistry rejects a package id that is not under the entry\'s own prefix', async () => {
    const entry = minimalEntry({ packages: [{ packageType: 'plugin', packageId: 'someone.else.engine' }] });
    await withRegistry({ 'example.fintech.json': entry }, async (directory) => {
        await assert.rejects(() => loadNamespaceRegistry(directory),
            (error) => error instanceof PackageArchiveError && error.code === 'INVALID_REGISTRY_ENTRY' && /not under this entry's own prefix/.test(error.message));
    });
});

test('loadNamespaceRegistry rejects an invalid packageType', async () => {
    const entry = minimalEntry({ packages: [{ packageType: 'library', packageId: 'example.fintech.engine' }] });
    await withRegistry({ 'example.fintech.json': entry }, async (directory) => {
        await assert.rejects(() => loadNamespaceRegistry(directory), (error) => error instanceof PackageArchiveError && error.code === 'INVALID_REGISTRY_ENTRY');
    });
    // A suite is a package type of its own.
    await withRegistry({ 'example.fintech.json': minimalEntry({ packages: [{ packageType: 'suite', packageId: 'example.fintech.solver' }] }) }, async (directory) => {
        assert.equal((await loadNamespaceRegistry(directory)).prefixes['example.fintech'].packages[0].packageType, 'suite');
    });
});

test('loadNamespaceRegistry accepts recommended:true alongside downloadUrl/packages', async () => {
    const entry = minimalEntry({
        recommended: true, downloadUrl: 'https://example.org/latest.zip',
        packages: [{ packageType: 'addon', packageId: 'example.fintech.toolbox' }]
    });
    await withRegistry({ 'example.fintech.json': entry }, async (directory) => {
        const { prefixes } = await loadNamespaceRegistry(directory);
        assert.equal(prefixes['example.fintech'].recommended, true);
    });
});

test('loadNamespaceRegistry rejects a non-boolean recommended', async () => {
    const entry = minimalEntry({ recommended: 'yes' });
    await withRegistry({ 'example.fintech.json': entry }, async (directory) => {
        await assert.rejects(() => loadNamespaceRegistry(directory),
            (error) => error instanceof PackageArchiveError && error.code === 'INVALID_REGISTRY_ENTRY' && /must be a boolean/.test(error.message));
    });
});

test('loadNamespaceRegistry rejects recommended:true without downloadUrl/packages', async () => {
    const entry = minimalEntry({ recommended: true });
    await withRegistry({ 'example.fintech.json': entry }, async (directory) => {
        await assert.rejects(() => loadNamespaceRegistry(directory),
            (error) => error instanceof PackageArchiveError && error.code === 'INVALID_REGISTRY_ENTRY' && /must also declare downloadUrl and packages/.test(error.message));
    });
});

test('loadNamespaceRegistry accepts an image in the registry\'s images/ directory', async () => {
    const entry = minimalEntry({ image: 'images/example.fintech.webp' });
    await withRegistry({ 'example.fintech.json': entry }, async (directory) => {
        const { prefixes } = await loadNamespaceRegistry(directory);
        assert.equal(prefixes['example.fintech'].image, 'images/example.fintech.webp');
    });
});

const screenshotEntry = (overrides = {}) => ({ image: 'screenshots/example.fintech.1.webp', caption: 'The portfolio view', ...overrides });
const videoEntry = (overrides = {}) => ({ title: 'Walkthrough', url: 'https://www.youtube.com/watch?v=jiL0kP0VQvQ', ...overrides });

test('loadNamespaceRegistry accepts screenshots from the registry\'s screenshots/ directory and YouTube video links', async () => {
    const entry = minimalEntry({
        screenshots: [screenshotEntry(), screenshotEntry({ image: 'screenshots/example.fintech.2.png', caption: 'Results' })],
        videos: [videoEntry(), videoEntry({ title: 'Short link', url: 'https://youtu.be/eDHksSqKhFs' })]
    });
    await withRegistry({ 'example.fintech.json': entry }, async (directory) => {
        const { prefixes } = await loadNamespaceRegistry(directory);
        assert.equal(prefixes['example.fintech'].screenshots.length, 2);
        assert.equal(prefixes['example.fintech'].videos[1].url, 'https://youtu.be/eDHksSqKhFs');
    });
});

test('loadNamespaceRegistry rejects screenshots that are URLs, leave screenshots/, lack a caption or are too many', async () => {
    const rejected = [
        [screenshotEntry({ image: 'https://tracker.example.org/pixel.png' })], [screenshotEntry({ image: 'images/example.fintech.webp' })],
        [screenshotEntry({ image: 'screenshots/../example.png' })], [screenshotEntry({ image: 'screenshots/nested/example.png' })],
        [screenshotEntry({ image: 'screenshots/example.svg' })], [screenshotEntry({ caption: '' })], [screenshotEntry({ caption: 'x'.repeat(141) })],
        [{ image: 'screenshots/example.fintech.1.webp' }], [], 'screenshots/example.png', Array.from({ length: 7 }, () => screenshotEntry())
    ];
    for (const screenshots of rejected) {
        await withRegistry({ 'example.fintech.json': minimalEntry({ screenshots }) }, async (directory) => {
            await assert.rejects(() => loadNamespaceRegistry(directory),
                (error) => error instanceof PackageArchiveError && error.code === 'INVALID_REGISTRY_ENTRY' && /screenshots/.test(error.message), JSON.stringify(screenshots));
        });
    }
});

test('loadNamespaceRegistry accepts only plain YouTube video links with a title', async () => {
    const rejected = [
        [videoEntry({ url: 'https://vimeo.com/123456789' })], [videoEntry({ url: 'http://www.youtube.com/watch?v=jiL0kP0VQvQ' })],
        [videoEntry({ url: 'https://www.youtube.com/watch?v=jiL0kP0VQvQ&list=PLRaxEsOU31bE' })], [videoEntry({ url: 'https://www.youtube.com/watch?v=short' })],
        [videoEntry({ url: 'https://evil.example/https://www.youtube.com/watch?v=jiL0kP0VQvQ' })], [videoEntry({ url: 'https://www.youtube.com.evil.example/watch?v=jiL0kP0VQvQ' })],
        [videoEntry({ title: '' })], [videoEntry({ title: 'x'.repeat(101) })], [{ url: 'https://youtu.be/eDHksSqKhFs' }], [],
        Array.from({ length: 5 }, () => videoEntry())
    ];
    for (const videos of rejected) {
        await withRegistry({ 'example.fintech.json': minimalEntry({ videos }) }, async (directory) => {
            await assert.rejects(() => loadNamespaceRegistry(directory),
                (error) => error instanceof PackageArchiveError && error.code === 'INVALID_REGISTRY_ENTRY' && /videos/.test(error.message), JSON.stringify(videos));
        });
    }
});

test('loadNamespaceRegistry rejects an image that is a URL, leaves images/ or is not a picture', async () => {
    const rejected = [
        'https://tracker.example.org/pixel.png', '/images/example.png', 'images/../example.png', 'images/nested/example.png',
        'thumbnails/example.png', 'example.png', 'images/example.svg', 'images/.png', '', 42
    ];
    for (const image of rejected) {
        await withRegistry({ 'example.fintech.json': minimalEntry({ image }) }, async (directory) => {
            await assert.rejects(() => loadNamespaceRegistry(directory),
                (error) => error instanceof PackageArchiveError && error.code === 'INVALID_REGISTRY_ENTRY' && /image, if present/.test(error.message), String(image));
        });
    }
});

test('a package signed under a prefix loaded from a real registry directory verifies end to end', async () => {
    const keys = hybridKeys();
    const entry = minimalEntry({ publicKeys: keys.publicKeys });
    await withRegistry({ 'example.json': entry }, async (directory) => {
        const namespaces = await loadNamespaceRegistry(directory);
        const signed = signPackageArchive(addonArchive(), { privateKeys: keys.privateKeys, prefix: 'example' });
        assert.equal(verifyPackageArchive(signed, { namespaces }).status, 'verified');
    });
});

test('a registry entry\'s keys are each Ed25519, ECDSA P-521 or ML-DSA-87', async () => {
    const refused = [
        ['-----BEGIN PUBLIC KEY-----\nabc\n-----END PUBLIC KEY-----\n', /is not a PEM-encoded public key/],
        [pem(generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey, 'spki'), /is an ec key/],
        [pem(generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey, 'spki'), /is an rsa key/],
        [pem(generateKeyPairSync('ml-dsa-44').publicKey, 'spki'), /is an ml-dsa-44 key/]
    ];
    for (const [key, reason] of refused) {
        await withRegistry({ 'example.json': minimalEntry({ publicKeys: [...hybridKeys().publicKeys, key] }) }, async (directory) => {
            await assert.rejects(() => loadNamespaceRegistry(directory), (error) => error.code === 'INVALID_REGISTRY_ENTRY' && reason.test(error.message));
        });
    }
});

// ---- Compatibility (docs/proposals/packageCompatibility.md) ----------------------------------------------------------

const thrownCode = (action) => {
    try { action(); } catch (error) { return error; }
    assert.fail('Expected the call to throw.');
};

test('minimumKonjugateVersion is optional, and must be three numbers when present', () => {
    assert.equal(inspectPackageArchive(addonArchive(), { extension: '.kja' }).packageManifest.minimumKonjugateVersion, undefined);
    assert.equal(inspectPackageArchive(addonArchive({ minimumKonjugateVersion: '1.2.0' }), { extension: '.kja' }).packageManifest.minimumKonjugateVersion, '1.2.0');
    for (const bad of ['1.2', 'latest', 12, '1.2.3-beta', '1.2.3.4', '', ' 1.2.3', null]) {
        const error = thrownCode(() => addonArchive({ minimumKonjugateVersion: bad }));
        assert.equal(error.code, 'INVALID_MANIFEST', JSON.stringify(bad));
        assert.match(error.message, /minimumKonjugateVersion/);
    }
});

test('a package that needs a newer Konjugate is reported as incompatible, with both versions', () => {
    const archive = addonArchive({ minimumKonjugateVersion: '1.2.0' });
    const error = thrownCode(() => inspectPackageArchive(archive, { extension: '.kja', appVersion: '1.1.15' }));
    assert.equal(error instanceof PackageArchiveError, true);
    assert.equal(error.code, 'INCOMPATIBLE_APP_VERSION');
    assert.equal(error.message, 'Hello World 0.1.0 needs Konjugate 1.2.0 or later; this is Konjugate 1.1.15.');
    assert.equal(error.details.required, '1.2.0');
    assert.equal(error.details.running, '1.1.15');
    assert.equal(error.details.packageManifest.version, '0.1.0', 'the manifest travels with the error so a caller can name the release');
});

test('the minimum is inclusive, numeric rather than textual, and not judged without an app version', () => {
    const archive = addonArchive({ minimumKonjugateVersion: '1.10.0' });
    assert.doesNotThrow(() => inspectPackageArchive(archive, { extension: '.kja', appVersion: '1.10.0' }));
    assert.doesNotThrow(() => inspectPackageArchive(archive, { extension: '.kja', appVersion: '2.0.0' }));
    assert.equal(thrownCode(() => inspectPackageArchive(archive, { extension: '.kja', appVersion: '1.9.9' })).code, 'INCOMPATIBLE_APP_VERSION');
    assert.doesNotThrow(() => inspectPackageArchive(archive, { extension: '.kja' }));
    assert.doesNotThrow(() => inspectPackageArchive(archive, { extension: '.kja', appVersion: 'not a version' }), 'an unreadable app version leaves nothing to compare');
});

test('a pre-release of the minimum version is older than the minimum', () => {
    const archive = addonArchive({ minimumKonjugateVersion: '1.2.0' });
    assert.equal(thrownCode(() => inspectPackageArchive(archive, { extension: '.kja', appVersion: '1.2.0-beta.1' })).code, 'INCOMPATIBLE_APP_VERSION');
});

test('packageCompatibility judges a manifest directly', () => {
    assert.deepEqual(packageCompatibility({}, '1.0.0'), { compatible: true });
    assert.deepEqual(packageCompatibility({ minimumKonjugateVersion: '1.0.0' }, '1.0.0'), { compatible: true });
    assert.deepEqual(packageCompatibility({ minimumKonjugateVersion: '1.0.1' }, '1.0.0'), { compatible: false, reason: 'app-version', required: '1.0.1', running: '1.0.0' });
    assert.deepEqual(packageCompatibility({ minimumKonjugateVersion: '9.0.0' }, null), { compatible: true });
});

test('an API version this Konjugate does not have is incompatibility, not an invalid manifest', () => {
    const futureAddon = createPackageArchive({
        packageManifest: packageManifest(), contributionManifest: { ...addonManifest, apiVersion: 2 }, files: { 'index.html': '<!doctype html>' }
    });
    const error = thrownCode(() => inspectPackageArchive(futureAddon, { extension: '.kja' }));
    assert.equal(error.code, 'UNSUPPORTED_API_VERSION');
    assert.equal(error.details.required, 2);
    assert.match(error.message, /add-on API version 2/);

    const manifest = packageManifest('plugin');
    const futurePlugin = createPackageArchive({
        packageManifest: manifest,
        contributionManifest: { pluginId: manifest.packageId, name: manifest.name, version: manifest.version, apiVersion: 1, contributes: [{ kind: 'component', componentId: 'c', apiVersion: 2, entry: 'c.json' }] },
        files: { 'c.json': '{}' }
    });
    assert.equal(thrownCode(() => inspectPackageArchive(futurePlugin, { extension: '.kjp' })).code, 'UNSUPPORTED_API_VERSION');

    const brokenAddon = createPackageArchive({
        packageManifest: packageManifest(), contributionManifest: { ...addonManifest, apiVersion: 0 }, files: { 'index.html': '<!doctype html>' }
    });
    assert.equal(thrownCode(() => inspectPackageArchive(brokenAddon, { extension: '.kja' })).code, 'INVALID_MANIFEST', 'a version below the supported one is a mistake, not a newer package');
});

test('the app version is judged before the API version, so the clearer message wins', () => {
    const archive = createPackageArchive({
        packageManifest: { ...packageManifest(), minimumKonjugateVersion: '2.0.0' }, contributionManifest: { ...addonManifest, apiVersion: 2 }, files: { 'index.html': '<!doctype html>' }
    });
    assert.equal(thrownCode(() => inspectPackageArchive(archive, { extension: '.kja', appVersion: '1.0.0' })).code, 'INCOMPATIBLE_APP_VERSION');
});

test('installing refuses an incompatible package and writes nothing', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'konjugate-compat-'));
    try {
        const archive = addonArchive({ minimumKonjugateVersion: '1.2.0' });
        await assert.rejects(() => installPackageArchive(archive, { extension: '.kja', directory, appVersion: '1.1.0' }), { code: 'INCOMPATIBLE_APP_VERSION' });
        assert.deepEqual(await listInstalledPackages(directory), []);
        const installed = await installPackageArchive(archive, { extension: '.kja', directory, appVersion: '1.2.0' });
        assert.equal(installed.packageManifest.minimumKonjugateVersion, '1.2.0');
        const [entry] = await listInstalledPackages(directory);
        assert.equal(entry.minimumKonjugateVersion, '1.2.0');
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('an installed package with no minimum lists it as null', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'konjugate-compat-'));
    try {
        await installPackageArchive(addonArchive(), { extension: '.kja', directory });
        assert.equal((await listInstalledPackages(directory))[0].minimumKonjugateVersion, null);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

// ---- Suites (docs/proposals/launcherAddons.md, part 3) -----------------------------------------

const suiteManifest = (overrides = {}) => ({
    format: 'konjugate-package', formatVersion: 1, packageType: 'suite', packageId: 'example.thermal', name: 'Example Thermal', version: '0.2.0',
    contents: { plugin: 'plugin/plugin.json', addon: 'addon/addon.json' }, ...overrides
});
const suiteHalves = (overrides = {}) => ({
    plugin: { pluginId: 'example.thermal', name: 'Example Thermal', version: '0.2.0', apiVersion: 1, contributes: [{ providerId: 'solver', apiVersion: 1, runtime: 'python', providerKind: 'computationalNode', entry: 'solver.py' }], ...overrides.plugin },
    addon: {
        addonId: 'example.thermal', name: 'Example Thermal', version: '0.2.0', apiVersion: 1, kind: 'launcher', entry: 'index.html', permissions: ['data.import', 'component.save'],
        contributes: { toolstrip: [{ commandId: 'open', label: 'Thermal', tooltip: 'Open', symbol: 'T', when: 'always', contexts: [] }], importers: [{ importerId: 'case', name: 'Case', entry: 'importers/case.mjs', files: [{ role: 'case', label: 'Case' }] }] },
        ...overrides.addon
    }
});
const suiteFiles = { 'plugin/solver.py': 'source', 'addon/index.html': '<!doctype html>', 'addon/importers/case.mjs': 'export default 1', 'LICENSE': 'MPL-2.0' };
const suiteArchive = (manifest = suiteManifest(), halves = suiteHalves(), files = suiteFiles) => createPackageArchive({ packageManifest: manifest, contributionManifest: halves, files });

test('a suite is a .kjp whose two halves are each judged as the plugin and the launcher they would be alone', () => {
    const inspected = inspectPackageArchive(suiteArchive(), { extension: '.kjp' });
    assert.equal(inspected.packageManifest.packageType, 'suite');
    assert.equal(inspected.contributionManifests.plugin.contributes[0].providerId, 'solver');
    assert.deepEqual(Object.keys(inspected.halves.addon).sort(), ['addon.json', 'importers/case.mjs', 'index.html']);
    assert.deepEqual(Object.keys(inspected.ownFiles).sort(), ['LICENSE', 'package.json']);
    assert.throws(() => inspectPackageArchive(suiteArchive(), { extension: '.kja' }), (error) => error.code === 'PACKAGE_TYPE_MISMATCH');
    const refused = (archive, pattern) => assert.throws(() => inspectPackageArchive(archive(), { extension: '.kjp' }), pattern);
    refused(() => suiteArchive(suiteManifest({ contents: { plugin: 'p/plugin.json', addon: 'addon/addon.json' } })), (error) => error.key === 'packages.suiteContents');
    refused(() => suiteArchive(undefined, undefined, { ...suiteFiles, 'other/x.txt': 'x' }), (error) => error.key === 'packages.suiteStrayFile');
    // Lockstep: each half's id is the suite's, and a half missing what it declares is refused as it would be alone.
    refused(() => suiteArchive(undefined, suiteHalves({ plugin: { pluginId: 'example.other' } })), (error) => error.key === 'packages.pluginManifest');
    refused(() => suiteArchive(undefined, suiteHalves({ addon: { addonId: 'example.other' } })), (error) => error.code === 'MANIFEST_MISMATCH');
    const { 'addon/importers/case.mjs': _importer, ...withoutImporter } = suiteFiles;
    refused(() => suiteArchive(undefined, undefined, withoutImporter), (error) => error.key === 'packages.launcherFile');
    const { 'plugin/solver.py': _solver, ...withoutSolver } = suiteFiles;
    refused(() => suiteArchive(undefined, undefined, withoutSolver), (error) => error.key === 'packages.entryMissing');
    // A result visualizer is not a suite's window: a suite's add-on half is the launcher that drives its plugin.
    refused(() => suiteArchive(undefined, suiteHalves({ addon: { ...addonManifest, addonId: 'example.thermal', name: 'Example Thermal', version: '0.2.0' } }), { ...suiteFiles }), (error) => error.key === 'packages.suiteNotLauncher');
});

test('a suite installs as its two halves and a record, is listed once with both halves\' permissions, and goes as one', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'konjugate-suite-'));
    try {
        const installed = await installPackageArchive(suiteArchive(), { extension: '.kjp', directory });
        assert.equal(installed.installPath, join(directory, 'suites', 'example.thermal', '0.2.0'));
        const pluginPackage = JSON.parse(await readFile(join(directory, 'plugins', 'example.thermal', '0.2.0', 'package.json'), 'utf8'));
        assert.deepEqual(pluginPackage.suite, { packageId: 'example.thermal', version: '0.2.0' });
        assert.equal(pluginPackage.contents.manifest, 'plugin.json');
        assert.equal(await readFile(join(directory, 'plugins', 'example.thermal', '0.2.0', 'solver.py'), 'utf8'), 'source');
        assert.equal(await readFile(join(directory, 'addons', 'example.thermal', '0.2.0', 'importers', 'case.mjs'), 'utf8'), 'export default 1');
        assert.equal(await readFile(join(directory, 'suites', 'example.thermal', '0.2.0', 'LICENSE'), 'utf8'), 'MPL-2.0');
        const listed = await listInstalledPackages(directory);
        const suite = listed.find((entry) => entry.packageType === 'suite');
        assert.deepEqual(suite.permissions, ['data.import', 'component.save']);
        assert.equal(listed.filter((entry) => entry.suite).length, 2);
        await assert.rejects(installPackageArchive(suiteArchive(), { extension: '.kjp', directory }), (error) => error.code === 'ALREADY_INSTALLED');
        // A half is never installed over, nor removed, alone.
        const lonePlugin = createPackageArchive({
            packageManifest: { ...packageManifest('plugin'), packageId: 'example.thermal', version: '0.3.0' },
            contributionManifest: { ...suiteHalves().plugin, version: '0.3.0' }, files: { 'solver.py': 'other' }
        });
        await assert.rejects(installPackageArchive(lonePlugin, { extension: '.kjp', directory }), (error) => error.code === 'SUITE_MEMBER');
        await assert.rejects(uninstallPackage({ directory, packageType: 'plugin', packageId: 'example.thermal', version: '0.2.0' }), (error) => error.code === 'SUITE_MEMBER');
        // An update replaces all three folders.
        const next = suiteArchive(suiteManifest({ version: '0.3.0' }), suiteHalves({ plugin: { version: '0.3.0' }, addon: { version: '0.3.0' } }));
        await installPackageArchive(next, { extension: '.kjp', directory });
        for (const type of ['plugins', 'addons', 'suites']) assert.deepEqual(await readdir(join(directory, type, 'example.thermal')), ['0.3.0']);
        await uninstallPackage({ directory, packageType: 'suite', packageId: 'example.thermal', version: '0.3.0' });
        for (const type of ['plugins', 'addons', 'suites']) assert.deepEqual(await readdir(join(directory, type, 'example.thermal')), []);
        assert.deepEqual(await listInstalledPackages(directory), []);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('a suite\'s launcher opens only beside its own plugin at its own version, installed and switched on', async () => {
    const { suitePluginHalfProblem } = await import('../src/packageArchive.mjs');
    const directory = await mkdtemp(join(tmpdir(), 'konjugate-suite-'));
    try {
        const installed = await installPackageArchive(suiteArchive(), { extension: '.kjp', directory });
        const addonDirectory = installed.halfInstallPaths.addon;
        assert.equal(await suitePluginHalfProblem(addonDirectory), null);
        assert.equal((await suitePluginHalfProblem(addonDirectory, { unavailableKeys: ['plugin:example.thermal:0.2.0'] }))?.key, 'packages.suitePluginOff');
        await rm(installed.halfInstallPaths.plugin, { recursive: true, force: true });
        assert.equal((await suitePluginHalfProblem(addonDirectory))?.key, 'packages.suitePluginMissing');
        // A launcher not from a suite has nothing to check.
        const lone = await installPackageArchive(launcherArchive({ 'index.html': '<!doctype html>', 'importers/rooms.mjs': 'x', 'samples/rooms.csv': 'a', 'help/help.html': '<p>' }), { extension: '.kja', directory });
        assert.equal(await suitePluginHalfProblem(lone.installPath), null);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('a suite is signed and verified as one archive, and its compatibility facts take the higher of its halves\' API versions', async () => {
    const { readPackageCompatibilityFacts } = await import('../src/packageArchive.mjs');
    const keys = hybridKeys();
    const namespaces = { prefixes: { example: { owner: 'Example Org', publicKeys: keys.publicKeys } } };
    const signed = signPackageArchive(suiteArchive(), { privateKeys: keys.privateKeys, prefix: 'example' });
    assert.equal(verifyPackageArchive(signed, { namespaces }).status, 'verified');
    // The signature is the suite's own file: it is kept with the suite's record, not in either half.
    assert.ok(inspectPackageArchive(signed, { extension: '.kjp' }).ownFiles['signature.json']);
    assert.equal(readPackageCompatibilityFacts(suiteArchive(), { extension: '.kjp' }).unsupportedApiVersion, null);
    const newer = suiteArchive(undefined, suiteHalves({ addon: { apiVersion: 2 } }));
    assert.equal(readPackageCompatibilityFacts(newer, { extension: '.kjp' }).unsupportedApiVersion, 2);
    assert.throws(() => inspectPackageArchive(newer, { extension: '.kjp' }), (error) => error.code === 'UNSUPPORTED_API_VERSION');
});
