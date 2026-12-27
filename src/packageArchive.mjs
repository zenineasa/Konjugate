/* Copyright © 2026 Zenin Easa Panthakkalakath */

import { createHash, createPrivateKey, createPublicKey, randomUUID } from 'node:crypto';
import { keyAlgorithm, signWith, verifyWith } from './hybridSignature.mjs';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { strFromU8, strToU8, zipSync } from 'fflate';
import { t } from './i18n.mjs';
import { suiteHalfPackageManifest, suiteHalfManifests } from './packageInspection.mjs';
import { algorithmName, hybridSignatureFormatVersion, inspectEntries, isPrefixOf, packageKey, matchingPrefix, namespacePrefixPattern, readSignatureEntry, signatureEntryName, signatureFormat, packageIdPattern, PackageArchiveError, failureReason, inspectPackageArchive, safeArchivePath, validatePackageManifest } from './packageInspection.mjs';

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

// What is installed at a package folder: its package.json read, or null when there is none.
async function installedManifestAt(target) {
    try {
        return JSON.parse(await readFile(join(target, 'package.json'), 'utf8'));
    } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
    }
}

// Whether any version of this plugin or add-on came as half of a suite: then it is installed, updated and removed only as that suite.
async function suiteHolding(directory, packageType, packageId) {
    const root = resolve(directory, `${packageType}s`, packageId);
    const versions = await readdir(root, { withFileTypes: true }).catch(() => []);
    for (const version of versions) {
        if (!version.isDirectory() || version.name.endsWith('.tmp')) continue;
        const manifest = await installedManifestAt(join(root, version.name)).catch(() => null);
        if (manifest?.suite) return manifest;
    }
    return null;
}

// replaceOtherVersions (on unless turned off): remove every other installed version of the same package once this one is
// in place. Install paths are per-version (<type>s/<packageId>/<version>), so without this an
// update leaves the old version on disk next to the new one -- both then get discovered and loaded,
// and the update check keeps reporting the old one as outdated. Only removed after the new version
// has been written successfully, so a failed install never leaves the package missing entirely.
//
// A suite (docs/proposals/launcherAddons.md, part 3) is written as three folders: its plugin half under plugins/, its add-on half
// under addons/, each an ordinary installed package whose package.json says the suite it came with, and suites/<id>/<version>
// holding the suite's own package.json, signature and any other file at the archive's top. All three are put in place together
// or none is, and a plugin or add-on that came with a suite cannot be installed over alone.
export async function installPackageArchive(archive, { extension, directory, overwrite = false, replaceOtherVersions = true, appVersion = null } = {}) {
    if (!directory) throw new PackageArchiveError('packages.directoryRequired', {}, 'INVALID_DESTINATION');
    const inspected = inspectPackageArchive(archive, { extension, appVersion });
    const { packageManifest, files } = inspected;
    const { packageId, version } = packageManifest;
    const parts = packageManifest.packageType === 'suite'
        ? [
            { packageType: 'plugin', files: { ...inspected.halves.plugin, 'package.json': strToU8(JSON.stringify(suiteHalfPackageManifest(packageManifest, 'plugin'), null, 2)) } },
            { packageType: 'addon', files: { ...inspected.halves.addon, 'package.json': strToU8(JSON.stringify(suiteHalfPackageManifest(packageManifest, 'addon'), null, 2)) } },
            { packageType: 'suite', files: inspected.ownFiles }
        ]
        : [{ packageType: packageManifest.packageType, files }];
    for (const part of parts) part.target = safeInstallPath(directory, part.packageType, packageId, version);
    if (packageManifest.packageType !== 'suite') {
        const holder = await suiteHolding(directory, packageManifest.packageType, packageId);
        if (holder) throw new PackageArchiveError('packages.suiteMember', { name: holder.name, version: holder.version }, 'SUITE_MEMBER');
    }
    if (!overwrite) {
        for (const part of parts) {
            if (await installedManifestAt(part.target)) throw new PackageArchiveError('packages.alreadyInstalled', {}, 'ALREADY_INSTALLED');
        }
    }
    const placed = [];
    try {
        for (const part of parts) {
            part.temporary = `${part.target}.${randomUUID()}.tmp`;
            await mkdir(part.temporary, { recursive: true });
            for (const [name, bytes] of Object.entries(part.files)) {
                const output = resolve(part.temporary, name);
                if (!output.startsWith(`${part.temporary}${sep}`)) throw new PackageArchiveError('packages.entryUnsafe', {}, 'UNSAFE_PATH');
                await mkdir(dirname(output), { recursive: true });
                await writeFile(output, bytes);
            }
        }
        for (const part of parts) {
            await mkdir(dirname(part.target), { recursive: true });
            if (overwrite) await rm(part.target, { recursive: true, force: true });
            await rename(part.temporary, part.target);
            placed.push(part.target);
        }
    } catch (error) {
        for (const part of parts) if (part.temporary) await rm(part.temporary, { recursive: true, force: true });
        // A suite whose later half could not be put in place takes the earlier ones out again, so no half is left alone.
        for (const target of placed) await rm(target, { recursive: true, force: true });
        if (error instanceof PackageArchiveError) throw error;
        throw new PackageArchiveError('packages.installFailed', { reason: failureReason(error) }, 'INSTALL_FAILED');
    }
    if (replaceOtherVersions) {
        for (const part of parts) {
            const packageRoot = dirname(part.target);
            const siblings = await readdir(packageRoot, { withFileTypes: true }).catch(() => []);
            for (const sibling of siblings) {
                if (!sibling.isDirectory() || sibling.name === basename(part.target) || sibling.name.endsWith('.tmp')) continue;
                await rm(join(packageRoot, sibling.name), { recursive: true, force: true });
            }
        }
    }
    const installPath = parts.find((part) => part.packageType === packageManifest.packageType).target;
    return { ...inspected, installPath, ...(packageManifest.packageType === 'suite' ? { halfInstallPaths: { plugin: parts[0].target, addon: parts[1].target } } : {}) };
}

// Why a suite's launcher may not open now, or null: its plugin half, at the suite's own version, must be installed and loadable (not
// switched off, not needing a newer Konjugate), so a window never drives a plugin it was not released with (launcherAddons.md, part 3,
// lockstep pinning). `addonDirectory` is the add-on's installed folder; an add-on not from a suite has nothing to check.
// `unavailableKeys`: the packageKeys that are switched off or incompatible.
export async function suitePluginHalfProblem(addonDirectory, { unavailableKeys = [] } = {}) {
    const manifest = await installedManifestAt(addonDirectory).catch(() => null);
    if (!manifest?.suite) return null;
    const { packageId, version } = manifest.suite;
    const pluginDirectory = resolve(addonDirectory, '..', '..', '..', 'plugins', packageId, version);
    const plugin = await installedManifestAt(pluginDirectory).catch(() => null);
    if (plugin?.suite?.packageId !== packageId || plugin?.suite?.version !== version) {
        return new PackageArchiveError('packages.suitePluginMissing', { name: manifest.name, version }, 'SUITE_INCOMPLETE');
    }
    if (unavailableKeys.includes(packageKey('plugin', packageId, version))) {
        return new PackageArchiveError('packages.suitePluginOff', { name: manifest.name }, 'SUITE_INCOMPLETE');
    }
    return null;
}

// The installed packages are listed again and again (Extensions, updates, the node library), so a folder that cannot
// be read as one would otherwise be warned about on every listing: each is said once, with why.
const skippedPackageWarnings = new Set();
function warnSkippedPackage(installPath, message) {
    if (skippedPackageWarnings.has(`${installPath}\n${message}`)) return;
    skippedPackageWarnings.add(`${installPath}\n${message}`);
    console.warn(message);
}

// A suite is listed once, as itself, with its halves' manifests and permissions; each half is listed too, as the plugin or add-on
// the rest of the app loads, saying its suite (`suite: { packageId, version }`), so a list of what to show can leave it out.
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
                        manifest: contributionManifest, installPath,
                        ...(packageManifest.suite ? { suite: packageManifest.suite } : {})
                    });
                } catch (error) {
                    warnSkippedPackage(installPath, `Skipping installed package ${idEntry.name}/${versionEntry.name}: ${error.message}`);
                }
            }
        }
    }
    const suiteRoot = resolve(directory, 'suites');
    for (const idEntry of await readdir(suiteRoot, { withFileTypes: true }).catch(() => [])) {
        if (!idEntry.isDirectory()) continue;
        for (const versionEntry of await readdir(join(suiteRoot, idEntry.name), { withFileTypes: true }).catch(() => [])) {
            if (!versionEntry.isDirectory() || versionEntry.name.endsWith('.tmp')) continue;
            const installPath = join(suiteRoot, idEntry.name, versionEntry.name);
            try {
                const packageManifest = validatePackageManifest(JSON.parse(await readFile(join(installPath, 'package.json'), 'utf8')), 'suite');
                const halves = Object.fromEntries(['plugin', 'addon'].map((packageType) => [packageType, results.find((entry) => entry.packageType === packageType
                    && entry.suite?.packageId === packageManifest.packageId && entry.suite?.version === packageManifest.version)]));
                // A suite one of whose halves is gone (removed by hand) is not offered as installed: its record alone loads nothing.
                if (!halves.plugin || !halves.addon) throw new Error(`its ${halves.plugin ? 'add-on' : 'plugin'} half is missing`); // i18n-ignore: a console warning for whoever removed it by hand
                results.push({
                    packageType: 'suite', packageId: packageManifest.packageId, name: packageManifest.name,
                    version: packageManifest.version, source: 'installed',
                    minimumKonjugateVersion: packageManifest.minimumKonjugateVersion ?? null,
                    permissions: [...new Set([...halves.plugin.permissions, ...halves.addon.permissions])],
                    manifest: { plugin: halves.plugin.manifest, addon: halves.addon.manifest }, installPath,
                    halfInstallPaths: { plugin: halves.plugin.installPath, addon: halves.addon.installPath }
                });
            } catch (error) {
                warnSkippedPackage(installPath, `Skipping installed suite ${idEntry.name}/${versionEntry.name}: ${error.message}`);
            }
        }
    }
    return results;
}

// A suite goes with both its halves; a half alone cannot be removed, since its suite would be left without it.
export async function uninstallPackage({ directory, packageType, packageId, version }) {
    const target = safeInstallPath(directory, packageType, packageId, version);
    const manifest = await installedManifestAt(target);
    if (!manifest) throw new PackageArchiveError('packages.notInstalled', {}, 'NOT_INSTALLED');
    if (manifest.suite) throw new PackageArchiveError('packages.suiteMember', { name: manifest.name, version: manifest.version }, 'SUITE_MEMBER');
    if (packageType === 'suite') {
        for (const half of ['plugin', 'addon']) await rm(safeInstallPath(directory, half, packageId, version), { recursive: true, force: true });
    }
    await rm(target, { recursive: true, force: true });
}

// A suite's contributionManifest is { plugin, addon }, each written to its half's folder; its files name their half's folder
// (plugin/... or addon/...), and a file at the top is the suite's own.
export function createPackageArchive({ packageManifest, contributionManifest, files = {} }) {
    const validated = validatePackageManifest(packageManifest);
    const manifests = validated.packageType === 'suite'
        ? Object.fromEntries(Object.entries(suiteHalfManifests).map(([half, path]) => [path, contributionManifest?.[half]]))
        : { [validated.contents.manifest]: contributionManifest };
    for (const name of Object.keys(files)) {
        const safeName = safeArchivePath(name);
        if (safeName === 'package.json' || safeName in manifests) {
            throw new PackageArchiveError('packages.reservedEntry', { name: safeName }, 'DUPLICATE_ENTRY');
        }
    }
    const entries = {
        'package.json': strToU8(JSON.stringify(validated, null, 2)),
        ...Object.fromEntries(Object.entries(manifests).map(([path, manifest]) => [path, strToU8(JSON.stringify(manifest, null, 2))])),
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
const packageTypes = ['addon', 'plugin', 'suite'];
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
            if (!item || !packageTypes.includes(item.packageType)) invalid(`packages[${index}].packageType must be "addon", "plugin" or "suite".`);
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
