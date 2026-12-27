/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Reading and judging a package archive (.kja add-on, .kjp plugin) without touching a disk: the manifest's shape, its
// compatibility with the running Konjugate, and the contribution manifest's own rules. Nothing here uses Node, so the desktop's
// installer (packageArchive.mjs) and the web edition's (webPackageStore.mjs) run the same checks and a package is accepted or
// refused identically by both.

import { settingDeclarationProblem } from './nodeProgramSettings.mjs';
import { strFromU8, unzipSync } from 'fflate';
import { validateAddonManifest } from './addonHost.mjs';
import { compareVersions } from './versionCompare.mjs';
import { LocalizedError, messagePart } from './i18n.mjs';

export const packageArchiveFormat = 'konjugate-package';
export const packageArchiveVersion = 1;
export const packageExtensions = Object.freeze({ addon: '.kja', plugin: '.kjp' });

// Shared identity key for a specific installed/bundled package version, used by the extension
// state store, main.mjs's discovery/IPC handlers and pluginResolver.mjs's disabled-plugin check
// so all three can't drift out of format.
export function packageKey(packageType, packageId, version) {
    return `${packageType}:${packageId}:${version}`;
}
export const packageIdPattern = /^[a-z][A-Za-z0-9]*(?:\.[a-z][A-Za-z0-9]*)+$/;
// A namespace prefix (see docs/registry.md) is the same segment shape as a package id, but a full
// package id always has two or more segments (packageIdPattern's trailing "+") while a prefix
// may reserve just the first one -- "example" covering "example.*" -- hence "*" here, not "+".
export const namespacePrefixPattern = /^[a-z][A-Za-z0-9]*(?:\.[a-z][A-Za-z0-9]*)*$/;
const versionPattern = /^[0-9A-Za-z][0-9A-Za-z.+-]*$/;
// minimumKonjugateVersion (docs/proposals/packageCompatibility.md): exactly three numbers, like Konjugate's own version.
const minimumKonjugateVersionPattern = /^\d+\.\d+\.\d+$/;
// The add-on and plugin API version this Konjugate supports. A package declaring a higher one comes from a newer
// Konjugate; it is reported as incompatible, not as invalid.
const supportedApiVersion = 1;
const maximumArchiveBytes = 64 * 1024 * 1024;
const maximumFileCount = 5000;
const maximumFileBytes = 64 * 1024 * 1024;
const maximumExpandedBytes = 256 * 1024 * 1024;

// Said in the person's language wherever it is shown (src/i18n.mjs LocalizedError). `details` carries structured facts for the two
// incompatibility codes, INCOMPATIBLE_APP_VERSION ({ required, running }) and UNSUPPORTED_API_VERSION ({ required }), so callers can
// choose another release instead of parsing the message.
export class PackageArchiveError extends LocalizedError {
    constructor(key, values, code, details = null) {
        super(key, values);
        this.name = 'PackageArchiveError';
        this.code = code;
        if (details) this.details = details;
    }
}

// Whether a package can run on this Konjugate, judged by the minimumKonjugateVersion in its package.json. Absent means no
// requirement. `appVersion` is Konjugate's own version; unreadable or missing means there is nothing to compare against,
// and the package is allowed.
export function packageCompatibility(packageManifest, appVersion) {
    const required = packageManifest?.minimumKonjugateVersion;
    if (!required || !appVersion) return { compatible: true };
    return compareVersions(required, appVersion, { threeParts: true }) === 1
        ? { compatible: false, reason: 'app-version', required, running: appVersion }
        : { compatible: true };
}

function firstUnsupportedApiVersion(contributionManifest) {
    const versions = [contributionManifest.apiVersion, ...(Array.isArray(contributionManifest.contributes) ? contributionManifest.contributes.map((item) => item?.apiVersion) : [])];
    return versions.find((value) => Number.isInteger(value) && value > supportedApiVersion) ?? null;
}

function packageManifestPath(packageType) {
    return packageType === 'addon' ? 'addon.json' : 'plugin.json';
}

export function validatePackageManifest(manifest, expectedType = null) {
    if (!manifest || manifest.format !== packageArchiveFormat || manifest.formatVersion !== packageArchiveVersion) {
        throw new PackageArchiveError('packages.manifestFormat', {}, 'INVALID_MANIFEST');
    }
    if (!['addon', 'plugin'].includes(manifest.packageType) || (expectedType && manifest.packageType !== expectedType)) {
        throw new PackageArchiveError('packages.typeMismatch', {}, 'PACKAGE_TYPE_MISMATCH');
    }
    if (!packageIdPattern.test(manifest.packageId ?? '') || !manifest.name || !versionPattern.test(manifest.version ?? '')) {
        throw new PackageArchiveError('packages.manifestIncomplete', {}, 'INVALID_MANIFEST');
    }
    if (manifest.contents?.manifest !== packageManifestPath(manifest.packageType)) {
        throw new PackageArchiveError('packages.contributionPath', {}, 'INVALID_MANIFEST');
    }
    if (manifest.minimumKonjugateVersion !== undefined && !minimumKonjugateVersionPattern.test(manifest.minimumKonjugateVersion)) {
        throw new PackageArchiveError('packages.minimumVersion', {}, 'INVALID_MANIFEST');
    }
    return structuredClone(manifest);
}

// Why something it called failed, as a part of its own sentence: a LocalizedError's own words, else the message as it is.
export const failureReason = (error) => (error?.key ? messagePart(error.key, error.values ?? {}) : String(error?.message ?? error));

export function safeArchivePath(name) {
    if (!name || name.includes('\\') || name.startsWith('/') || name.includes('\0')) {
        throw new PackageArchiveError('packages.unsafeEntry', { name: name || '<empty>' }, 'UNSAFE_PATH');
    }
    const segments = name.split('/');
    if (segments.some((segment) => segment === '..' || segment === '.')) {
        throw new PackageArchiveError('packages.unsafeEntry', { name }, 'UNSAFE_PATH');
    }
    return name;
}

export function decodeJson(files, path, code) {
    const bytes = files[path];
    if (!bytes) throw new PackageArchiveError('packages.missingFile', { path }, code);
    try {
        return JSON.parse(strFromU8(bytes));
    } catch {
        throw new PackageArchiveError('packages.notJson', { path }, code);
    }
}

export function inspectEntries(archive) {
    // A Node Buffer is a Uint8Array, so this takes either.
    if (!(archive instanceof Uint8Array)) {
        throw new PackageArchiveError('packages.notBinary', {}, 'INVALID_ARCHIVE');
    }
    if (archive.length === 0 || archive.length > maximumArchiveBytes) {
        throw new PackageArchiveError('packages.archiveSize', {}, 'ARCHIVE_LIMIT');
    }
    let files;
    try {
        files = unzipSync(archive, {
            filter(file) {
                safeArchivePath(file.name);
                if (file.name.endsWith('/')) return false;
                if (file.originalSize > maximumFileBytes) throw new PackageArchiveError('packages.entrySize', {}, 'ARCHIVE_LIMIT');
                return true;
            }
        });
    } catch (error) {
        if (error instanceof PackageArchiveError) throw error;
        throw new PackageArchiveError('packages.notZip', { reason: error.message }, 'INVALID_ARCHIVE');
    }
    const names = Object.keys(files);
    if (names.length === 0 || names.length > maximumFileCount) throw new PackageArchiveError('packages.fileCount', {}, 'ARCHIVE_LIMIT');
    const expandedBytes = names.reduce((total, name) => total + files[name].length, 0);
    if (expandedBytes > maximumExpandedBytes) throw new PackageArchiveError('packages.expandedSize', {}, 'ARCHIVE_LIMIT');
    return files;
}

// What a release's compatibility depends on, read without judging the package: its identity and minimum Konjugate version
// (package.json), and the highest add-on or plugin API version its contribution manifest asks for beyond the one this
// Konjugate supports (null if none). Registry release selection uses this to decide whether a downloaded candidate suits
// the running app, and to match a downloaded archive to the package a registry entry declares, neither of which should
// fail just because the package comes from a newer Konjugate. Throws PackageArchiveError for an archive that is broken.
export function readPackageCompatibilityFacts(archive, { extension = null } = {}) {
    const files = inspectEntries(archive);
    const packageManifest = validatePackageManifest(decodeJson(files, 'package.json', 'INVALID_MANIFEST'), extension === '.kja' ? 'addon' : extension === '.kjp' ? 'plugin' : null);
    const contributionManifest = decodeJson(files, packageManifest.contents.manifest, 'MISSING_MANIFEST');
    return { packageManifest, unsupportedApiVersion: firstUnsupportedApiVersion(contributionManifest) };
}

// Compatibility (docs/proposals/packageCompatibility.md) is reported with two distinct codes, never as a generic invalid
// manifest: UNSUPPORTED_API_VERSION if the package uses an add-on or plugin API version this Konjugate does not have
// (always checked), and INCOMPATIBLE_APP_VERSION if it needs a newer Konjugate than `appVersion` (checked only when the
// caller passes Konjugate's own version, which tests and bundled packages leave out).
export function inspectPackageArchive(archive, { extension = null, appVersion = null } = {}) {
    const files = inspectEntries(archive);
    const packageManifest = validatePackageManifest(decodeJson(files, 'package.json', 'INVALID_MANIFEST'), extension === '.kja' ? 'addon' : extension === '.kjp' ? 'plugin' : null);
    const label = `${packageManifest.name} ${packageManifest.version}`;
    const compatibility = packageCompatibility(packageManifest, appVersion);
    if (!compatibility.compatible) {
        throw new PackageArchiveError('packages.needsNewer', { label, required: compatibility.required, running: compatibility.running }, 'INCOMPATIBLE_APP_VERSION',
            { required: compatibility.required, running: compatibility.running, packageManifest });
    }
    const contributionPath = packageManifest.contents.manifest;
    const contributionManifest = decodeJson(files, contributionPath, 'MISSING_MANIFEST');
    const unsupportedApi = firstUnsupportedApiVersion(contributionManifest);
    if (unsupportedApi !== null) {
        throw new PackageArchiveError('packages.unsupportedApi', { label, type: packageManifest.packageType, version: String(unsupportedApi) },
            'UNSUPPORTED_API_VERSION', { required: unsupportedApi, packageManifest });
    }
    if (packageManifest.packageType === 'addon') {
        try {
            validateAddonManifest(contributionManifest);
        } catch (error) {
            throw new PackageArchiveError('packages.addonManifest', { reason: failureReason(error) }, 'INVALID_MANIFEST');
        }
        if (contributionManifest.addonId !== packageManifest.packageId) {
            throw new PackageArchiveError('packages.idMismatch', {}, 'MANIFEST_MISMATCH');
        }
        if (contributionManifest.kind === 'launcher') {
            // Everything a launcher declares must ship in the archive, so a missing file is caught at install
            // time and not the first time a user clicks it.
            const declared = [
                contributionManifest.entry,
                ...(contributionManifest.contributes.importers ?? []).flatMap((importer) => [importer.entry, ...importer.files.flatMap((file) => [file.sample].flat()).filter(Boolean)]),
                ...(contributionManifest.contributes.pages ?? []).map((page) => page.entry)
            ];
            for (const path of declared) {
                safeArchivePath(path);
                if (!files[path]) throw new PackageArchiveError('packages.launcherFile', { path }, 'MISSING_ENTRY');
            }
        }
    } else {
        if (contributionManifest.pluginId !== packageManifest.packageId || contributionManifest.apiVersion !== 1 || !Array.isArray(contributionManifest.contributes) || !contributionManifest.contributes.length) {
            throw new PackageArchiveError('packages.pluginManifest', {}, 'INVALID_MANIFEST');
        }
        for (const contribution of contributionManifest.contributes) {
            if (contribution.kind === 'component') {
                if (!contribution.componentId || contribution.apiVersion !== 1) throw new PackageArchiveError('packages.componentContribution', {}, 'INVALID_MANIFEST');
            } else if (contribution.kind === 'example') {
                if (!/^[a-zA-Z][\w-]*$/.test(contribution.exampleId ?? '') || contribution.apiVersion !== 1 || !contribution.name || !String(contribution.entry ?? '').endsWith('.kjt')) {
                    throw new PackageArchiveError('packages.exampleContribution', {}, 'INVALID_MANIFEST');
                }
                for (const optional of ['guide', 'thumbnail']) {
                    if (contribution[optional] === undefined) continue;
                    safeArchivePath(contribution[optional]);
                    if (!files[contribution[optional]]) throw new PackageArchiveError('packages.exampleFile', { field: optional, path: contribution[optional] }, 'MISSING_ENTRY');
                }
            } else {
                if (!contribution.providerId || contribution.apiVersion !== 1 || !['cpp', 'python'].includes(contribution.runtime)
                    || (contribution.providerKind !== undefined && !['relationship', 'computationalNode'].includes(contribution.providerKind))) {
                    throw new PackageArchiveError('packages.providerContribution', {}, 'INVALID_MANIFEST');
                }
                // A node provider's settings (docs/proposals/solverPlugins.md, recommendation 2), said wrong in the author's words.
                const problem = settingDeclarationProblem(contribution);
                if (problem) throw new PackageArchiveError('packages.providerSettings', { reason: problem }, 'INVALID_MANIFEST');
            }
            safeArchivePath(contribution.entry);
            if (!files[contribution.entry]) throw new PackageArchiveError('packages.entryMissing', { path: contribution.entry }, 'MISSING_ENTRY');
        }
    }
    return { packageManifest, contributionManifest, files };
}

// ---- Publisher signatures (docs/registry.md): the parts both the desktop's check (packageArchive.mjs, node:crypto) and the web
// edition's (packageSignature.mjs, WebCrypto) need, so the two can only disagree about how a signature is computed, never about
// which prefix covers a package or what a signature file says.
export const signatureEntryName = 'signature.json';
export const signatureFormat = 'konjugate-package-signature';
// Version 1: one Ed25519 signature over a SHA-256 content digest, still checked so packages signed before keep verifying, but no
// longer made. Version 2: a SHA-512 content digest signed twice, with ECDSA P-521 (SHA-512) and with ML-DSA-87, both of which must
// hold, so the signature stands while either scheme does (docs/registry.md, Post-quantum signatures).
export const classicalSignatureFormatVersion = 1;
export const hybridSignatureFormatVersion = 2;
export const hybridSignatureAlgorithms = ['ecdsa-p521-sha512', 'ml-dsa-87'];
// A signature algorithm as a message names it: the standard's own name, the same in every language.
export const algorithmName = (algorithm) => ({ ed25519: 'Ed25519', 'ecdsa-p521-sha512': 'ECDSA P-521', 'ml-dsa-87': 'ML-DSA-87' })[algorithm] ?? algorithm;

// What a signature.json says, read the same way by both checks: { version, digestAlgorithm ('sha256' or 'sha512'), digest (hex),
// signatures: [{ algorithm, signature (base64) }] }, or { reason }, a message key, when it is not a signature either check takes.
export function readSignatureEntry(entry) {
    if (!entry || entry.format !== signatureFormat) return { reason: 'packages.signature.format' };
    const digestMatch = /^(sha256|sha512):([0-9a-f]+)$/.exec(typeof entry.digest === 'string' ? entry.digest : '');
    if (entry.formatVersion === classicalSignatureFormatVersion) {
        if (entry.algorithm !== 'ed25519' || digestMatch?.[1] !== 'sha256' || typeof entry.signature !== 'string') return { reason: 'packages.signature.format' };
        return { version: 1, digestAlgorithm: 'sha256', digest: digestMatch[2], signatures: [{ algorithm: 'ed25519', signature: entry.signature }] };
    }
    if (entry.formatVersion === hybridSignatureFormatVersion) {
        const signatures = Array.isArray(entry.signatures) ? entry.signatures : [];
        // Exactly one of each, in no particular order: a second of one kind, or one of another kind, is not this format.
        const algorithms = signatures.map((item) => item?.algorithm).sort();
        if (digestMatch?.[1] !== 'sha512' || JSON.stringify(algorithms) !== JSON.stringify([...hybridSignatureAlgorithms].sort())
            || signatures.some((item) => typeof item.signature !== 'string')) return { reason: 'packages.signature.format' };
        return { version: 2, digestAlgorithm: 'sha512', digest: digestMatch[2], signatures: signatures.map(({ algorithm, signature }) => ({ algorithm, signature })) };
    }
    return { reason: 'packages.signature.format' };
}

export function isPrefixOf(prefix, packageId) {
    return packageId === prefix || packageId.startsWith(`${prefix}.`);
}

// The longest (most specific) reserved prefix covering packageId, if any -- if both "a" and
// "a.b" were ever reserved (docs/registry.md asks reviewers to reject that, but this stays correct
// even if one slipped through), a package under "a.b.c" is checked against "a.b"'s keys, not "a"'s.
export function matchingPrefix(packageId, prefixes) {
    let best = null;
    for (const candidate of Object.keys(prefixes ?? {})) {
        if (isPrefixOf(candidate, packageId) && (!best || candidate.length > best.length)) best = candidate;
    }
    return best;
}
