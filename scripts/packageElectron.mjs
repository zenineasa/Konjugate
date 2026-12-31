// Copyright © 2026 Zenin Easa Panthakkalakath

import { packager } from '@electron/packager';
import { bundlePackagedApp } from './bundlePackagedApp.mjs';
import { fetchWithRetries } from './downloadRetry.mjs';
import { ALL_FILE_TYPES, OPENED_FILE_TYPES, PACKAGE_FILE_TYPES, PROJECT_FILE_TYPE } from '../src/fileTypes.mjs';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';

const ignoredTopLevelDirectories = new Set([
    'out',
    'vcpkg_installed',
    '.tools',
    'engine',
    '.git',
    '.github',
    '.vscode',
    '.claude',
    'tests',
    'docs',
    'packaging',
    'evals',
    'benchmarks',
    'welcome',
    'scripts',
    'distribution',
    'vcpkgOverlays',
    // Claude's plugin for Konjugate and its marketplace file, read from the repository by Claude, never by the app.
    'plugins',
    '.claude-plugin',
    // The MCP server's plain-Node start (bin/konjugate-mcp.mjs), for a computer without the app; the app starts it as `--cli mcp`.
    'bin',
]);

// tests/ is otherwise entirely test-authoring machinery that has no business in a package shipped
// to users -- except src/main.mjs dynamically imports tests/interactionRunner.mjs at runtime under
// --interaction-test (see scripts/runPackagedInteractionTests.mjs, which drives exactly that
// packaged path against `make verifyPackagedInteraction`), so it and its one own dependency must
// still be copied in even though the rest of tests/ is not. Every ancestor directory of an allowed
// file must be un-ignored too, or fs.cp's recursive copy (see copyTemplate in
// @electron/packager's platform.js) never descends far enough to reach it.
const packagedTestFiles = new Set([
    'tests/interactionRunner.mjs',
    'tests/fixtures/thermalSystemCsv.mjs',
    'tests/drivers/electronWindowDriver.mjs',
    'tests/drivers/nativeDialogAnswers.mjs',
    'tests/drivers/offScreenWindows.mjs',
    'tests/drivers/nativeDialogPreload.cjs',
    'tests/exploreRunner.mjs',
]);
const packagedTestAncestorDirectories = new Set(
    [...packagedTestFiles].flatMap((file) => {
        const segments = file.split('/').slice(0, -1);
        return segments.map((_, index) => segments.slice(0, index + 1).join('/'));
    })
);

// The rest of registry/ ships inside the app (it is Discover's offline fallback, images included),
// but an entry's screenshots don't: they are only shown next to an Install button, which needs the
// network anyway, so the app downloads and caches them on demand instead (see
// registryScreenshotPathPattern in src/packageArchive.mjs and scripts/verifyPackagedRegistry.mjs).
const ignoredPathPrefixes = [
    'registry/screenshots',
    // The README's pictures (its tour, screenshot and charts): nothing in the app shows them. buildWebShell.mjs copies the
    // screenshot from the source tree, not from a package.
    'assets/ForReadme',
    // Parts of dependencies nothing loads at run time. The renderers load dependencies by file
    // path (see the import maps in src/*/index.html): three is build/three.module.js and
    // three.core.js plus a few examples/jsm addons, and the compute engine is dist/esm-min.
    'node_modules/@types',
    'node_modules/three/src',
    'node_modules/three/build/three.tsl.js',
    'node_modules/three/build/three.webgpu.js',
    'node_modules/three/build/three.webgpu.nodes.js',
    'node_modules/@cortex-js/compute-engine/dist/types',
    'node_modules/@cortex-js/compute-engine/dist/esm-min/cli',
    'node_modules/pyodide/console.html',
    'node_modules/pyodide/console-v2.html',
];

// Top-level files that build or document the app and are never read by it.
const ignoredTopLevelFiles = new Set([
    'Makefile',
    'package-lock.json',
    'vcpkg.json',
    'ReadMe.md',
    'Privacy.md',
    'CONTRIBUTING.md',
    'CLA.md',
    // Shipped beside the app as an extraResource; the copy inside it was never read.
    'ThirdPartyNotices.md',
]);

// Files inside node_modules that are never run: TypeScript sources and declarations, source maps
// and documentation. Licence and notice files are kept whatever their extension.
const ignoredDependencyFilePattern = /\.(?:map|ts|mts|cts|md|markdown)$|^(?:changelog|history)(?:\.|$)/i;
const keptDependencyFilePattern = /^(?:licen[cs]e|notice|copying|authors)(?:[.-]|$)/i;

// Native prebuilds for other platforms (bufferutil ships one per platform). A folder may name several architectures, as a universal
// macOS binary's does (serialport's darwin-x64+arm64): kept when one of them is this build's.
const prebuildPattern = /^node_modules\/(?:.+\/)?prebuilds\/([^/]+)(?:\/|$)/;
const prebuildFor = (folder, platform, arch) => {
    const [folderPlatform, architectures = ''] = folder.split(/-(.*)/s);
    return folderPlatform === platform && architectures.split('+').includes(arch);
};

export function shouldIgnorePackagePath(filePath, { platform, arch } = {}) {
    const normalized = filePath.replaceAll('\\', '/').replace(/^\/+/, '');
    if (packagedTestFiles.has(normalized) || packagedTestAncestorDirectories.has(normalized)) return false;
    if (ignoredPathPrefixes.some((prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`))) return true;
    if (ignoredTopLevelFiles.has(normalized)) return true;
    if (normalized.startsWith('node_modules/')) {
        const fileName = normalized.slice(normalized.lastIndexOf('/') + 1);
        if (ignoredDependencyFilePattern.test(fileName) && !keptDependencyFilePattern.test(fileName)) return true;
        const prebuild = prebuildPattern.exec(normalized);
        if (prebuild && platform && arch && !prebuildFor(prebuild[1], platform, arch)) return true;
    }
    const [topLevelDirectory] = normalized.split('/').filter(Boolean);
    return ignoredTopLevelDirectories.has(topLevelDirectory);
}

// Electron's own downloader tries once. Only a version that is not in Electron's cache is downloaded, its checksum checked afterwards
// as always. A failed try starts the file again.
export const electronDownloader = {
    download: async (url, targetPath, options = {}) => {
        await mkdir(dirname(targetPath), { recursive: true });
        await fetchWithRetries(url, {
            ...options,
            read: (response) => pipeline(Readable.fromWeb(response.body), createWriteStream(targetPath))
        });
    }
};

// KONJUGATE_PACKAGE_INTERACTION_TESTS=1 bundles the --interaction-test runner into the app (see
// scripts/bundlePackagedApp.mjs), for `make verifyPackagedInteraction`; a package for users leaves it out.
export function createPackageOptions({ platform, arch, appVersion, icon, name, appBundleId, includeTests = process.env.KONJUGATE_PACKAGE_INTERACTION_TESTS === '1' }) {
    return {
        dir: '.',
        name,
        platform,
        arch,
        appVersion,
        icon,
        appBundleId: platform === 'darwin' ? appBundleId : undefined,
        // "Open this example" links, konjugate://open?example=… (docs/proposals/openExampleLinks.md): written into Info.plist as
        // CFBundleURLTypes, which Launch Services registers when it first sees the app. Windows and Linux register the scheme in their
        // installers and desktop entry (packaging/).
        protocols: platform === 'darwin' ? [{ name: 'Konjugate link', schemes: ['konjugate'] }] : undefined,
        // Registers .kjt as a Konjugate document type in Info.plist -- CFBundleDocumentTypes is
        // the legacy declaration most of macOS still keys off; UTExportedTypeDeclarations is the
        // modern UTI counterpart Launch Services increasingly expects alongside it.
        extendInfo: platform === 'darwin' ? {
            // The oldest macOS Konjugate supports, 15 (Sequoia), not Electron's own 13: what is tested, and what the engine and its
            // libraries are built for. Homebrew's cask says the same (scripts/generateHomebrewCask.mjs).
            LSMinimumSystemVersion: '15.0',
            CFBundleDocumentTypes: [{
                CFBundleTypeName: 'Konjugate Project',
                CFBundleTypeRole: 'Editor',
                LSItemContentTypes: ['com.konjugate.kjt'],
                LSHandlerRank: 'Owner',
                CFBundleTypeExtensions: ['kjt'],
                CFBundleTypeIconFile: `${PROJECT_FILE_TYPE.icon}.icns`
            },
            // SSP and FMU files (src/fileTypes.mjs): Konjugate can open them, ranked Alternate so it is offered under Open With and opens them
            // when no other app does, but never takes them from an app the person uses; Settings › General makes it their default on request.
            ...OPENED_FILE_TYPES.map((type) => ({
                CFBundleTypeName: type.name,
                CFBundleTypeRole: 'Viewer',
                LSItemContentTypes: [type.uti],
                LSHandlerRank: 'Alternate',
                CFBundleTypeExtensions: [type.extension],
                CFBundleTypeIconFile: `${type.icon}.icns`
            })),
            // Konjugate's packages: its own, as .kjt is; opened, one is offered for installing with the review Install package… shows.
            ...PACKAGE_FILE_TYPES.map((type) => ({
                CFBundleTypeName: type.name,
                CFBundleTypeRole: 'Viewer',
                LSItemContentTypes: [type.uti],
                LSHandlerRank: 'Owner',
                CFBundleTypeExtensions: [type.extension],
                CFBundleTypeIconFile: `${type.icon}.icns`
            }))],
            UTExportedTypeDeclarations: [{
                UTTypeIdentifier: 'com.konjugate.kjt',
                UTTypeConformsTo: ['public.data'],
                UTTypeDescription: 'Konjugate Project',
                UTTypeIconFile: `${PROJECT_FILE_TYPE.icon}.icns`,
                UTTypeTagSpecification: { 'public.filename-extension': ['kjt'] }
            }, ...PACKAGE_FILE_TYPES.map((type) => ({
                UTTypeIdentifier: type.uti,
                UTTypeConformsTo: ['public.zip-archive', 'public.data'],
                UTTypeDescription: type.name,
                UTTypeIconFile: `${type.icon}.icns`,
                UTTypeTagSpecification: { 'public.filename-extension': [type.extension], 'public.mime-type': [type.mimeType] }
            }))],
            // Declared by their standards, not by Konjugate: imported, so a declaration of another app's takes precedence.
            UTImportedTypeDeclarations: OPENED_FILE_TYPES.map((type) => ({
                UTTypeIdentifier: type.uti,
                UTTypeConformsTo: ['public.zip-archive', 'public.data'],
                UTTypeDescription: type.name,
                UTTypeIconFile: `${type.icon}.icns`,
                UTTypeTagSpecification: { 'public.filename-extension': [type.extension], 'public.mime-type': [type.mimeType] }
            }))
        } : undefined,
        extraResource: [
            'out/packageResources/engine',
            // Konjugate's own toolchains, packed by scripts/packToolchains.mjs (docs/proposals/oneCompilerEveryPlatform.md, Part D), when
            // this build packed them: the release does, a local build may not.
            ...(existsSync('out/packageResources/toolchains') ? ['out/packageResources/toolchains'] : []),
            'ThirdPartyNotices.md',
            'thirdPartyLicenses',
            'docs/welcome.md',
            'docs/causalInferenceInteractionHelp.md',
            // The icons of the files Konjugate opens (scripts/renderFileIcons.mjs): in Resources/ for Info.plist on macOS, in resources\ for the
            // installer's DefaultIcon on Windows; Linux installs its PNGs from assets/icons/files (scripts/createDebPackage.mjs).
            ...(platform === 'darwin' ? ALL_FILE_TYPES.map((type) => `assets/icons/files/${type.icon}.icns`) : []),
            // `konjugate` on macOS (packaging/macos/bin/konjugate, Contents/Resources/bin/): the script Homebrew's cask and Settings › AI
            // agents link from PATH, which runs the app by its real path so Electron finds its helper apps.
            ...(platform === 'darwin' ? ['packaging/macos/bin'] : []),
            ...(platform === 'win32' ? ALL_FILE_TYPES.map((type) => `assets/icons/files/${type.icon}.ico`) : []),
        ],
        ignore: (filePath) => shouldIgnorePackagePath(filePath, { platform, arch }),
        out: 'out/package',
        overwrite: true,
        download: { downloader: electronDownloader },
        prune: true,
        afterPrune: [({ buildPath }) => bundlePackagedApp(buildPath, { includeTests })],
    };
}

if (import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    const [, , platform, arch, appVersion, icon, name, appBundleId] = process.argv;
    if (!platform || !arch || !appVersion || !icon || !name) {
        console.error('Usage: node scripts/packageElectron.mjs <platform> <arch> <version> <icon> <name> [bundle-id]');
        process.exit(2);
    }
    if (platform === 'darwin' && !appBundleId) {
        console.error('A bundle ID is required for macOS packaging.');
        process.exit(2);
    }

    await packager(createPackageOptions({ platform, arch, appVersion, icon, name, appBundleId }));
}
