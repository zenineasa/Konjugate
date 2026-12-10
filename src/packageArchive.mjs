/* Copyright © 2026 Zenin Easa Panthakkalakath */

import { createHash, createPrivateKey, createPublicKey, randomUUID, sign as cryptoSign, verify as cryptoVerify } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { strFromU8, strToU8, zipSync } from 'fflate';
import { t } from './i18n.mjs';
import { algorithmName, hybridSignatureFormatVersion, inspectEntries, isPrefixOf, matchingPrefix, namespacePrefixPattern, readSignatureEntry, signatureEntryName, signatureFormat, packageIdPattern, PackageArchiveError, failureReason, inspectPackageArchive, safeArchivePath, validatePackageManifest } from './packageInspection.mjs';

// What this module used to define itself and others import from here, now in packageInspection.mjs (which has no Node in it).
export {
    packageKey, PackageArchiveError, packageCompatibility,
    readPackageCompatibilityFacts, inspectPackageArchive
} from './packageInspection.mjs';

function safeInstallPath(root, packageType, packageId, version) {
    const target = resolve(root, `${packageType}s`, packageId, version);
    const expectedPrefix = `${resolve(root, `${packageType}s`)}${sep}`;
    if (!target.startsWith(expectedPrefix)) throw new PackageArchiveError('packages.unsafeInstall', {}, 'UNSAFE_PATH');
    return target;
}

// replaceOtherVersions (on unless turned off): remove every other installed version of the same package once this one is
// in place. Install paths are per-version (<type>s/<packageId>/<version>), so without this an
// update leaves the old version on disk next to the new one -- both then get discovered and loaded,
// and the update check keeps reporting the old one as outdated. Only removed after the new version
// has been written successfully, so a failed install never leaves the package missing entirely.
export async function installPackageArchive(archive, { extension, directory, overwrite = false, replaceOtherVersions = true, appVersion = null } = {}) {
    if (!directory) throw new PackageArchiveError('packages.directoryRequired', {}, 'INVALID_DESTINATION');
    const inspected = inspectPackageArchive(archive, { extension, appVersion });
    const { packageManifest, files } = inspected;
    const target = safeInstallPath(directory, packageManifest.packageType, packageManifest.packageId, packageManifest.version);
    if (!overwrite) {
        try {
            await readFile(join(target, 'package.json'));
            throw new PackageArchiveError('packages.alreadyInstalled', {}, 'ALREADY_INSTALLED');
        } catch (error) {
            if (error instanceof PackageArchiveError) throw error;
            if (error.code !== 'ENOENT') throw error;
        }
    }
    const temporary = `${target}.${randomUUID()}.tmp`;
    await rm(temporary, { recursive: true, force: true });
    try {
        await mkdir(temporary, { recursive: true });
        for (const [name, bytes] of Object.entries(files)) {
            const output = resolve(temporary, name);
            if (!output.startsWith(`${temporary}${sep}`)) throw new PackageArchiveError('packages.entryUnsafe', {}, 'UNSAFE_PATH');
            await mkdir(dirname(output), { recursive: true });
            await writeFile(output, bytes);
        }
        await mkdir(dirname(target), { recursive: true });
        if (overwrite) await rm(target, { recursive: true, force: true });
        await rename(temporary, target);
    } catch (error) {
        await rm(temporary, { recursive: true, force: true });
        if (error instanceof PackageArchiveError) throw error;
        throw new PackageArchiveError('packages.installFailed', { reason: failureReason(error) }, 'INSTALL_FAILED');
    }
    if (replaceOtherVersions) {
        const packageRoot = dirname(target);
        const siblings = await readdir(packageRoot, { withFileTypes: true }).catch(() => []);
        for (const sibling of siblings) {
            if (!sibling.isDirectory() || sibling.name === basename(target) || sibling.name.endsWith('.tmp')) continue;
            await rm(join(packageRoot, sibling.name), { recursive: true, force: true });
        }
    }
    return { ...inspected, installPath: target };
}

// The installed packages are listed again and again (Extensions, updates, the node library), so a folder that cannot
// be read as one would otherwise be warned about on every listing: each is said once, with why.
const skippedPackageWarnings = new Set();
function warnSkippedPackage(installPath, message) {
    if (skippedPackageWarnings.has(`${installPath}\n${message}`)) return;
    skippedPackageWarnings.add(`${installPath}\n${message}`);
    console.warn(message);
}

export async function listInstalledPackages(directory) {
    const results = [];
    for (const packageType of ['addon', 'plugin']) {
        const typeRoot = resolve(directory, `${packageType}s`);
        const packageIds = await readdir(typeRoot, { withFileTypes: true }).catch(() => []);
        for (const idEntry of packageIds) {
            if (!idEntry.isDirectory()) continue;
            const versions = await readdir(join(typeRoot, idEntry.name), { withFileTypes: true }).catch(() => []);
            for (const versionEntry of versions) {
                if (!versionEntry.isDirectory()) continue;
                const installPath = join(typeRoot, idEntry.name, versionEntry.name);
                try {
                    const packageManifest = validatePackageManifest(
                        JSON.parse(await readFile(join(installPath, 'package.json'), 'utf8'))
                    );
                    const contributionManifest = JSON.parse(
                        await readFile(join(installPath, packageManifest.contents.manifest), 'utf8')
                    );
                    results.push({
                        packageType, packageId: packageManifest.packageId, name: packageManifest.name,
                        version: packageManifest.version, source: 'installed',
                        minimumKonjugateVersion: packageManifest.minimumKonjugateVersion ?? null,
                        permissions: contributionManifest.permissions ?? [],
                        manifest: contributionManifest, installPath
                    });
                } catch (error) {
                    warnSkippedPackage(installPath, `Skipping installed package ${idEntry.name}/${versionEntry.name}: ${error.message}`);
                }
            }
        }
    }
    return results;
}

export async function uninstallPackage({ directory, packageType, packageId, version }) {
    const target = safeInstallPath(directory, packageType, packageId, version);
    try {
        await readFile(join(target, 'package.json'));
    } catch (error) {
        if (error.code === 'ENOENT') throw new PackageArchiveError('packages.notInstalled', {}, 'NOT_INSTALLED');
        throw error;
    }
    await rm(target, { recursive: true, force: true });
}

export function createPackageArchive({ packageManifest, contributionManifest, files = {} }) {
    const validated = validatePackageManifest(packageManifest);
    const contributionPath = validated.contents.manifest;
    for (const name of Object.keys(files)) {
        const safeName = safeArchivePath(name);
        if (safeName === 'package.json' || safeName === contributionPath) {
            throw new PackageArchiveError('packages.reservedEntry', { name: safeName }, 'DUPLICATE_ENTRY');
        }
    }
    const entries = {
        'package.json': strToU8(JSON.stringify(validated, null, 2)),
        [contributionPath]: strToU8(JSON.stringify(contributionManifest, null, 2)),
        ...Object.fromEntries(Object.entries(files).map(([name, value]) => [safeArchivePath(name), value instanceof Uint8Array ? value : strToU8(value)]))
    };
    return Buffer.from(zipSync(entries, { level: 6, mtime: new Date('1980-01-01T00:00:00Z') }));
}

// ---- Publisher signing (see docs/registry.md) ----------------------------------------------------
//
// A namespace prefix reservation (a registry entry) only means something if a package claiming
// that identity can be checked against it -- this is that check. It is deliberately independent
// of installPackageArchive/inspectPackageArchive: verifyPackageArchive never throws for anything
// short of a malformed signature.json, and nothing in this file (or main.mjs's install path)
// calls it as a precondition of installing or running a package. An unreserved prefix, an
// unsigned package under a reserved one, and a signature that fails to verify are all reported
// as different statuses for a caller to *show*, not reasons to refuse anything -- Konjugate's
// plugin ecosystem is permissionless by design, and turning a trust signal into a gate would be
// a much bigger change than adding one.

// Independent of zip byte layout (compression, entry order) -- only the set of (name, content)
// pairs matters, so re-zipping identical contents (as signPackageArchive does, to add
// signature.json) can't change what was signed. SHA-256 for a version 1 signature, SHA-512 for version 2.
function contentDigest(files, algorithm) {
    const lines = Object.keys(files).sort().map((name) => `${name}:${createHash(algorithm).update(files[name]).digest('hex')}`);
    return createHash(algorithm).update(lines.join('\n')).digest();
}

// Which signature a key makes or checks: 'ed25519', 'ecdsa-p521-sha512', 'ml-dsa-87', or null for any other key.
function keyAlgorithm(key) {
    if (key.asymmetricKeyType === 'ed25519') return 'ed25519';
    if (key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'secp521r1') return 'ecdsa-p521-sha512';
    if (key.asymmetricKeyType === 'ml-dsa-87') return 'ml-dsa-87';
    return null;
}

function signWith(algorithm, digest, key) {
    // ECDSA's signature as r || s (IEEE P1363), the form WebCrypto checks, rather than node's DER default.
    if (algorithm === 'ecdsa-p521-sha512') return cryptoSign('sha512', digest, { key, dsaEncoding: 'ieee-p1363' });
    return cryptoSign(null, digest, key);
}

function verifyWith(algorithm, digest, key, signature) {
    if (algorithm === 'ecdsa-p521-sha512') return cryptoVerify('sha512', digest, { key, dsaEncoding: 'ieee-p1363' }, signature);
    return cryptoVerify(null, digest, key, signature);
}

// privateKeys: the publisher's two private keys, PEM strings or crypto KeyObjects in either order, an
// ECDSA P-521 key and an ML-DSA-87 key (scripts/generateSigningKeys.mjs makes them; see docs/registry.md).
// prefix: the namespace prefix these keys are (expected to be) registered under -- signing doesn't check
// the registry itself, only verifying does, so this can be done entirely offline/in CI with no access to
// the registry. The package is signed with both (format version 2); an Ed25519 key alone, which signed
// version 1, is no longer taken.
export function signPackageArchive(archive, { privateKeys, prefix }) {
    if (typeof prefix !== 'string' || !namespacePrefixPattern.test(prefix)) throw new PackageArchiveError('packages.signingPrefix', {}, 'INVALID_PREFIX');
    const keys = (Array.isArray(privateKeys) ? privateKeys : []).map((key) => {
        try {
            return typeof key === 'string' ? createPrivateKey(key) : key;
        } catch {
            return null;
        }
    });
    const byAlgorithm = new Map(keys.map((key) => [key ? keyAlgorithm(key) : null, key]));
    if (keys.length !== 2 || !byAlgorithm.get('ecdsa-p521-sha512') || !byAlgorithm.get('ml-dsa-87')) {
        throw new PackageArchiveError('packages.signingKeys', {}, 'INVALID_SIGNING_KEYS');
    }
    const files = inspectEntries(archive);
    if (files[signatureEntryName]) throw new PackageArchiveError('packages.alreadySigned', {}, 'ALREADY_SIGNED');
    const digest = contentDigest(files, 'sha512');
    const signatureEntry = {
        format: signatureFormat, formatVersion: hybridSignatureFormatVersion, prefix, digest: `sha512:${digest.toString('hex')}`,
        signatures: ['ecdsa-p521-sha512', 'ml-dsa-87'].map((algorithm) => ({ algorithm, signature: signWith(algorithm, digest, byAlgorithm.get(algorithm)).toString('base64') })),
        signedAt: new Date().toISOString()
    };
    return Buffer.from(zipSync({ ...files, [signatureEntryName]: strToU8(JSON.stringify(signatureEntry, null, 2)) }, { level: 6, mtime: new Date('1980-01-01T00:00:00Z') }));
}

// namespaces: the parsed contents of loadNamespaceRegistry's return value (or { prefixes: {...} }; pass {} or omit
// entirely to always get 'unclaimed'/'unsigned' rather than 'verified', e.g. if the caller has
// no registry available). Returns { status, prefix?, owner?, postQuantum?, reason? } and never throws for a
// well-formed archive -- see the module comment above for why a failure here is a status to
// display, not an error to propagate. postQuantum: the signature is version 2, ECDSA P-521 and ML-DSA-87
// both holding; a version 1 (Ed25519) signature verifies without it.
export function verifyPackageArchive(archive, { namespaces } = {}) {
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
    const filesWithoutSignature = Object.fromEntries(Object.entries(files).filter(([name]) => name !== signatureEntryName));
    const digest = contentDigest(filesWithoutSignature, read.digestAlgorithm);
    if (digest.toString('hex') !== read.digest) return { status: 'invalid', reason: t('packages.signature.digest'), prefix };
    const publicKeys = (Array.isArray(entry.publicKeys) ? entry.publicKeys : []).flatMap((pem) => {
        try {
            const key = createPublicKey(pem);
            return [{ key, algorithm: keyAlgorithm(key) }];
        } catch {
            return [];
        }
    });
    // Every signature the format carries must hold, each against a registered key of its own kind.
    for (const { algorithm, signature } of read.signatures) {
        const candidates = publicKeys.filter((candidate) => candidate.algorithm === algorithm);
        if (!candidates.length) return { status: 'invalid', reason: t('packages.signature.noKeyOfKind', { algorithm: algorithmName(algorithm), prefix }), prefix };
        const signatureBytes = Buffer.from(signature, 'base64');
        const holds = candidates.some(({ key }) => {
            try {
                return verifyWith(algorithm, digest, key, signatureBytes);
            } catch {
                return false;
            }
        });
        if (!holds) return { status: 'invalid', reason: t('packages.signature.noKey'), prefix };
    }
    return { status: 'verified', prefix, owner: entry.owner, postQuantum: read.version === hybridSignatureFormatVersion };
}

// ---- Registry (see docs/registry.md) -----------------------------------------------------------
//
// One file per reserved prefix, not one shared file for all of them (a shared file would be a
// merge-conflict hotspot once more than a couple of people submit entries concurrently). The
// prefix itself is the filename, not a field inside it -- registry/konjugate.fintech.json's
// content describes the konjugate.fintech prefix, full stop, so there is nothing inside the file
// that could disagree with where it lives.
const namespaceEntryFormat = 'konjugate-namespace-entry';
const namespaceEntryFormatVersion = 1;
const packageTypes = ['addon', 'plugin'];
// An entry's image (see validateNamespaceEntry) lives beside the entries themselves, in the
// registry's own images/ directory: one file, no subdirectories, PNG/JPEG/WebP.
export const registryImagePathPattern = /^images\/[\w-][\w.-]*\.(png|jpe?g|webp)$/i;
// An entry's screenshots live in their own directory, not images/: everything in images/ ships
// inside the app, but screenshots are only ever shown next to an Install button (which needs the
// network anyway), so the app downloads and caches them on demand instead (see
// packageRegistryScreenshot in src/main.mjs and docs/registry.md).
export const registryScreenshotPathPattern = /^screenshots\/[\w-][\w.-]*\.(png|jpe?g|webp)$/i;
export const maxRegistryScreenshots = 6;
export const maxRegistryVideos = 4;
// Only YouTube's two watch-link forms, with nothing after the 11-character video id: a registry
// entry's link opens in the person's own browser, and keeping it to a video id means a listing
// can't smuggle in a playlist, a redirect or an arbitrary page.
export const registryVideoUrlPattern = /^https:\/\/(?:www\.youtube\.com\/watch\?v=|youtu\.be\/)[A-Za-z0-9_-]{11}$/;

// Every field beyond owner/contact/publicKeys is optional -- an entry with only those three is a
// prefix reserved for private/internal use, not listed anywhere; loadNamespaceRegistry accepts it
// exactly the same as a fully-filled-in entry (see docs/registry.md for why that's the intended
// way to express "reserved but not discoverable", rather than a second, separate mechanism).
// Exported so a network-based loader (fetching entries from GitHub instead of a local directory --
// see src/registryClient.mjs) can apply the exact same rules loadNamespaceRegistry does, rather
// than a second, possibly-drifting copy of them.
export function validateNamespaceEntry(entry, prefix) {
    const invalid = (message) => { throw new PackageArchiveError('packages.registryEntryInvalid', { prefix, reason: message }, 'INVALID_REGISTRY_ENTRY'); };
    if (!entry || entry.format !== namespaceEntryFormat || entry.formatVersion !== namespaceEntryFormatVersion) invalid('unsupported format.');
    if (typeof entry.owner !== 'string' || !entry.owner) invalid('owner is required.');
    if (typeof entry.contact !== 'string' || !entry.contact) invalid('contact is required.');
    if (!Array.isArray(entry.publicKeys) || !entry.publicKeys.length || entry.publicKeys.some((key) => typeof key !== 'string' || !key)) {
        invalid('publicKeys must be a non-empty list of PEM-encoded keys.');
    }
    // Each a key one of the checks uses: Ed25519 (version 1 signatures), or ECDSA P-521 and ML-DSA-87 (version 2, both needed).
    entry.publicKeys.forEach((pem, index) => {
        let key;
        try {
            key = createPublicKey(pem);
        } catch {
            invalid(`publicKeys[${index}] is not a PEM-encoded public key.`);
        }
        if (!keyAlgorithm(key)) invalid(`publicKeys[${index}] is an ${key.asymmetricKeyType} key; a key must be Ed25519, ECDSA P-521 or ML-DSA-87.`);
    });
    for (const optional of ['title', 'description', 'license', 'commercialLicenseUrl', 'domain', 'url', 'downloadUrl']) {
        if (entry[optional] !== undefined && (typeof entry[optional] !== 'string' || !entry[optional])) invalid(`${optional}, if present, must be a non-empty string.`);
    }
    // Kept in the registry next to the entry rather than in the publisher's own repository, so the
    // picture is reviewed in the same pull request as the entry and can't be swapped out afterwards,
    // and so the copy bundled with the app can be shown without any network access at all.
    if (entry.image !== undefined && (typeof entry.image !== 'string' || !registryImagePathPattern.test(entry.image) || entry.image.includes('..'))) {
        invalid('image, if present, must name a .png, .jpg, .jpeg or .webp file in the registry\'s images/ directory, e.g. "images/example.fintech.webp".');
    }
    // Pictures of the add-on at work, kept in the registry (not the publisher's repository) for the
    // same reason image is: they are reviewed in the entry's own pull request and can't be swapped
    // afterwards. Every one needs a caption, which is also its alternative text.
    if (entry.screenshots !== undefined) {
        if (!Array.isArray(entry.screenshots) || !entry.screenshots.length || entry.screenshots.length > maxRegistryScreenshots) {
            invalid(`screenshots, if present, must be a list of 1 to ${maxRegistryScreenshots} items.`);
        }
        for (const [index, item] of entry.screenshots.entries()) {
            if (!item || typeof item.image !== 'string' || !registryScreenshotPathPattern.test(item.image) || item.image.includes('..')) {
                invalid(`screenshots[${index}].image must name a .png, .jpg, .jpeg or .webp file in the registry's screenshots/ directory, e.g. "screenshots/example.fintech.1.webp".`);
            }
            if (typeof item.caption !== 'string' || !item.caption.trim() || item.caption.length > 140) {
                invalid(`screenshots[${index}].caption is required and must be at most 140 characters.`);
            }
        }
    }
    // Links, not files: a video is only ever opened in the person's own browser, never embedded or
    // fetched by the app, so nothing about a registry entry causes a request to YouTube until the
    // person clicks one.
    if (entry.videos !== undefined) {
        if (!Array.isArray(entry.videos) || !entry.videos.length || entry.videos.length > maxRegistryVideos) {
            invalid(`videos, if present, must be a list of 1 to ${maxRegistryVideos} items.`);
        }
        for (const [index, item] of entry.videos.entries()) {
            if (!item || typeof item.url !== 'string' || !registryVideoUrlPattern.test(item.url)) {
                invalid(`videos[${index}].url must be a YouTube link of the form https://www.youtube.com/watch?v=<11-character id> or https://youtu.be/<id>.`);
            }
            if (typeof item.title !== 'string' || !item.title.trim() || item.title.length > 100) {
                invalid(`videos[${index}].title is required and must be at most 100 characters.`);
            }
        }
    }
    // Surfaced in the Welcome window's one-time starter-pack offer (see the Recommended add-ons
    // section of docs/extensionsExplorer.md) -- meaningless on an entry with nothing to install, so it
    // requires the same fields Discover's one-click install already requires.
    if (entry.recommended !== undefined) {
        if (typeof entry.recommended !== 'boolean') invalid('recommended, if present, must be a boolean.');
        if (entry.recommended && (!entry.downloadUrl || !entry.packages)) invalid('recommended entries must also declare downloadUrl and packages.');
    }
    if (entry.packages !== undefined) {
        if (!Array.isArray(entry.packages) || !entry.packages.length) invalid('packages, if present, must be a non-empty list.');
        for (const [index, item] of entry.packages.entries()) {
            if (!item || !packageTypes.includes(item.packageType)) invalid(`packages[${index}].packageType must be "addon" or "plugin".`);
            if (typeof item.packageId !== 'string' || !packageIdPattern.test(item.packageId)) invalid(`packages[${index}].packageId is not a valid package id.`);
            if (!isPrefixOf(prefix, item.packageId)) invalid(`packages[${index}].packageId ("${item.packageId}") is not under this entry's own prefix ("${prefix}") -- see the Multi-package bundles note in docs/extensionsExplorer.md for why a bundle can't name another prefix's package.`);
        }
    }
}

// Reads every *.json file in directoryPath (a "registry/" directory) into the { prefixes: {...} }
// shape verifyPackageArchive expects, keyed by each file's own name (minus ".json") rather than
// anything declared inside it. Throws PackageArchiveError on a malformed entry rather than
// silently skipping it -- a broken registry entry should fail loudly in review/CI, not disappear.
// Shared by loadNamespaceRegistry (below, reading a local directory) and src/registryClient.mjs's
// network-based equivalent (fetching from GitHub instead), so "derive the prefix from the file
// name, parse, validate" exists as one pipeline, not two copies that could drift apart. files: an
// array of { name, text } -- name is the file's own name (e.g. "konjugate.fintech.json"), text is
// its raw JSON content, from disk or from a network fetch, this function doesn't care which.
export function buildNamespaceRegistry(files) {
    const prefixes = {};
    for (const { name, text } of files) {
        const prefix = basename(name, '.json');
        if (!namespacePrefixPattern.test(prefix)) throw new PackageArchiveError('packages.registryFileName', { name }, 'INVALID_PREFIX');
        let parsed;
        try {
            parsed = JSON.parse(text);
        } catch (error) {
            throw new PackageArchiveError('packages.registryUnreadable', { name: prefix, reason: error.message }, 'INVALID_REGISTRY_ENTRY');
        }
        validateNamespaceEntry(parsed, prefix);
        prefixes[prefix] = parsed;
    }
    return { prefixes };
}

export async function loadNamespaceRegistry(directoryPath) {
    const entries = (await readdir(directoryPath, { withFileTypes: true })).filter((item) => item.isFile() && item.name.endsWith('.json'));
    const files = await Promise.all(entries.map(async (item) => {
        try {
            return { name: item.name, text: await readFile(join(directoryPath, item.name), 'utf8') };
        } catch (error) {
            throw new PackageArchiveError('packages.registryUnreadable', { name: basename(item.name, '.json'), reason: error.message }, 'INVALID_REGISTRY_ENTRY');
        }
    }));
    return buildNamespaceRegistry(files);
}
