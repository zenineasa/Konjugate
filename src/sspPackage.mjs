/* Copyright © 2026 Zenin Easa Panthakkalakath */

// An SSP package read and written (docs/proposals/ssp.md, stage 0): an .ssp is a ZIP with SystemStructure.ssd at its root, other
// root .ssd files its variants, and the files they name under resources/ (SSP 2.0.1, chapter 3); a bare .ssd is read with the files
// beside it. The ZIP is read with fflate, with the limits and path checks an FMU archive gets (src/fmuPackage.mjs). Only paths
// relative to the SSD are followed: an absolute one, or one climbing out with "..", is refused by name (SSP requires relative
// sources in a package, and Konjugate does not follow others out of it). No DOM: the main process and the tests use it.

import { unzipSync, zipSync } from 'fflate';
import { parseSsd, SspError } from './sspModel.mjs';

const maximumArchiveBytes = 1024 * 1024 * 1024;
const maximumFileCount = 20000;
const maximumFileBytes = 512 * 1024 * 1024;
const maximumExpandedBytes = 2 * 1024 * 1024 * 1024;
export const defaultSsdName = 'SystemStructure.ssd';
export const sspLimits = Object.freeze({ archiveBytes: maximumArchiveBytes, fileBytes: maximumFileBytes });

function safeEntry(name) {
    if (!name || name.includes('\\') || name.startsWith('/') || name.includes('\0') || name.split('/').some((segment) => segment === '..' || segment === '.')) {
        throw new SspError('ssp.unsafeEntry', { name: name || '<empty>' }, 'SSP_UNSAFE_PATH');
    }
    return name;
}

// A component's or binding's `source` as a path in the package, relative to the SSD at its root: { path, fragment } or
// { refused: 'absolute' | 'climbs' | 'empty' }. A fragment ("resources/Sub.ssp#Variant.ssd") is kept apart.
export function packagePath(source) {
    const text = String(source ?? '');
    const hash = text.indexOf('#');
    const pathPart = hash >= 0 ? text.slice(0, hash) : text;
    const fragment = hash >= 0 ? text.slice(hash + 1) : null;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(pathPart) || pathPart.startsWith('/') || pathPart.startsWith('\\')) return { refused: 'absolute' };
    let segments;
    try {
        segments = pathPart.split('/').map((segment) => decodeURIComponent(segment));
    } catch {
        return { refused: 'absolute' };
    }
    if (segments.some((segment) => segment === '..')) return { refused: 'climbs' };
    const path = segments.filter((segment) => segment !== '.' && segment !== '').join('/');
    if (!path && fragment === null) return { refused: 'empty' };
    return { path, fragment };
}

// The root .ssd files of a package, SystemStructure.ssd first, the variants after it A to Z.
export function rootSsds(names) {
    const roots = names.filter((name) => !name.includes('/') && name.toLowerCase().endsWith('.ssd'));
    return [...roots.filter((name) => name === defaultSsdName), ...roots.filter((name) => name !== defaultSsdName).sort((a, b) => a.localeCompare(b))];
}

// An .ssp's bytes as a package: { kind: 'ssp', names, ssds, read(path) → Uint8Array | null }. Refuses what is not a ZIP, what is over
// the limits, an unsafe entry, and a package without SystemStructure.ssd at its root, each by name.
export function readSspArchive(bytes, { fileName = 'system.ssp' } = {}) {
    const files = unzipPackage(bytes, fileName);
    const names = Object.keys(files);
    if (!files[defaultSsdName]) throw new SspError('ssp.noSystemStructure', { file: fileName }, 'SSP_NO_SSD');
    return { kind: 'ssp', fileName, names, ssds: rootSsds(names), read: (path) => (Object.hasOwn(files, path) ? files[path] : null) };
}

// A ZIP's files under the package limits, every entry name checked; `wanted(name)`, when given, picks the entries kept (the others
// are checked and counted but not expanded).
function unzipPackage(bytes, fileName, wanted = null) {
    if (!(bytes instanceof Uint8Array) || !bytes.length) throw new SspError('ssp.notZip', { file: fileName, reason: 'empty' }, 'SSP_NOT_ZIP');
    if (bytes.length > maximumArchiveBytes) throw new SspError('ssp.tooLarge', { file: fileName }, 'SSP_LIMIT');
    let count = 0;
    let expanded = 0;
    let files;
    try {
        files = unzipSync(bytes, {
            filter(file) {
                safeEntry(file.name.endsWith('/') ? file.name.slice(0, -1) || 'x' : file.name);
                if (file.name.endsWith('/')) return false;
                if (file.originalSize > maximumFileBytes) throw new SspError('ssp.tooLarge', { file: fileName }, 'SSP_LIMIT');
                count += 1;
                expanded += file.originalSize;
                if (count > maximumFileCount || expanded > maximumExpandedBytes) throw new SspError('ssp.tooLarge', { file: fileName }, 'SSP_LIMIT');
                return wanted ? wanted(file.name) : true;
            }
        });
    } catch (error) {
        if (error instanceof SspError) throw error;
        throw new SspError('ssp.notZip', { file: fileName, reason: error.message }, 'SSP_NOT_ZIP');
    }
    for (const [name, data] of Object.entries(files)) {
        if (data.length > maximumFileBytes) throw new SspError('ssp.tooLarge', { file: name }, 'SSP_LIMIT');
    }
    return files;
}

// A bare .ssd and the files beside it, through `readFile(relativePath)` (a function giving the bytes or null), as a package of the
// same shape: the .ssd is its only root SSD.
export function bareSsdPackage(ssdBytes, { fileName = defaultSsdName, readFile = () => null } = {}) {
    return {
        kind: 'ssd', fileName, names: [fileName], ssds: [fileName],
        read: (path) => (path === fileName ? ssdBytes : readFile(path))
    };
}

// The text of a file in the package, as `source` names it relative to the root SSD; throws by name when it is refused or missing.
export function readPackageText(pkg, source) {
    const resolved = packagePath(source);
    if (resolved.refused) throw new SspError(resolved.refused === 'climbs' ? 'ssp.sourceClimbs' : 'ssp.sourceAbsolute', { source: String(source) }, 'SSP_UNSAFE_PATH');
    const bytes = pkg.read(resolved.path);
    if (!bytes) throw new SspError('ssp.missingFile', { source: String(source) }, 'SSP_MISSING_FILE');
    return new TextDecoder().decode(bytes);
}

// The text of a file a binding names with sourceBase="component" (SSP 2.0.1, 5.2.3): `source` resolved against the component's own
// source `componentSource`. For a component that is an archive (an FMU, an .ssp) that is the file inside it, read with the same entry
// checks and limits as the package; for any other the file beside the component's file. Throws by name when refused or missing.
export function readComponentText(pkg, source, componentSource) {
    const component = packagePath(componentSource);
    if (component.refused) throw new SspError(component.refused === 'climbs' ? 'ssp.sourceClimbs' : 'ssp.sourceAbsolute', { source: String(componentSource ?? '') }, 'SSP_UNSAFE_PATH');
    const resolved = packagePath(source);
    if (resolved.refused) throw new SspError(resolved.refused === 'climbs' ? 'ssp.sourceClimbs' : 'ssp.sourceAbsolute', { source: String(source) }, 'SSP_UNSAFE_PATH');
    if (/\.(fmu|ssp)$/i.test(component.path)) {
        const archive = pkg.read(component.path);
        if (!archive) throw new SspError('ssp.missingFile', { source: String(componentSource) }, 'SSP_MISSING_FILE');
        const files = unzipPackage(archive, component.path, (name) => name === resolved.path);
        if (!Object.hasOwn(files, resolved.path)) throw new SspError('ssp.missingFile', { source: `${component.path}/${resolved.path}` }, 'SSP_MISSING_FILE');
        return new TextDecoder().decode(files[resolved.path]);
    }
    const folder = component.path.includes('/') ? component.path.slice(0, component.path.lastIndexOf('/') + 1) : '';
    return readPackageText(pkg, `${folder}${resolved.path}`);
}

// One entry's text from a ZIP archive (such as an FMU's modelDescription.xml), using the same path and size limits as an SSP.
export function readArchiveText(archive, entryPath, archiveName = 'archive.fmu') {
    const resolved = packagePath(entryPath);
    if (resolved.refused) return null;
    const files = unzipPackage(archive, archiveName, (name) => name === resolved.path);
    if (!Object.hasOwn(files, resolved.path)) return null;
    return new TextDecoder().decode(files[resolved.path]);
}

// One root SSD of a package, parsed.
export function readPackageSsd(pkg, ssdName = pkg.ssds[0]) {
    const bytes = pkg.read(ssdName);
    if (!bytes) throw new SspError('ssp.missingFile', { source: ssdName }, 'SSP_MISSING_FILE');
    return parseSsd(new TextDecoder().decode(bytes), ssdName);
}

// A package written as an .ssp: `files` maps each path to its bytes or text (SystemStructure.ssd required). Entries are stored in a
// fixed order with a fixed time, so the same files always give the same bytes; the FMUs inside are stored, not compressed again.
export function writeSspArchive(files) {
    if (!files[defaultSsdName]) throw new SspError('ssp.noSystemStructure', { file: defaultSsdName }, 'SSP_NO_SSD');
    const entries = {};
    const ordered = [defaultSsdName, ...Object.keys(files).filter((name) => name !== defaultSsdName).sort()];
    for (const name of ordered) {
        safeEntry(name);
        const value = files[name];
        const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value;
        entries[name] = [bytes, { mtime: new Date(Date.UTC(1980, 0, 1)), level: /\.(fmu|ssp|zip)$/i.test(name) ? 0 : 6 }];
    }
    return zipSync(entries);
}
