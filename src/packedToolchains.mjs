/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// Toolchains Konjugate carries inside its installers (docs/proposals/oneCompilerEveryPlatform.md, Part D): Zig as its C and C++
// compiler, and a Python runtime. One module for both halves of their life, shared by every toolchain:
//
//   at release time (scripts/packToolchains.mjs): fetch the pinned upstream archive, check its SHA-256 and, where upstream signs
//   it, its minisign signature; extract it; keep only what Konjugate uses (a trim, with named optional parts that a single switch
//   leaves out); pack the result into one archive of Konjugate's own, with a manifest of every file, and a descriptor beside it;
//
//   in the app (main process): on first use, check the shipped archive against its descriptor, unpack it into the data folder,
//   check every file against the manifest, and only then put it in place; when the archive is missing or damaged, download the
//   same archive again from Konjugate's release (the repair path) under the same checks.
//
// Nothing here knows Zig or Python: a toolchain is described by a pin (src/toolchainPins.mjs). Plain Node only (no Electron), so the
// release scripts, the app and the tests share it. Archives are a deterministic tar (sorted, owner 0, time 0), compressed with
// Node's own zstd (built into the Node that Electron 45 carries), so unpacking needs no program on the person's computer.

import { createHash, createPublicKey, randomBytes, verify as verifySignature } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import {
    chmod, lstat, mkdir, open, readdir, readFile, readlink, realpath, rename, rm, stat, symlink, writeFile
} from 'node:fs/promises';
import { dirname, join, posix, relative, resolve, sep } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';

// i18n-ignore-start: every message below is for the log and for tests; the app words a failure for the person from its code
// (main.toolchain.<code>), never from these texts.
export const manifestName = '.konjugate-toolchain.json';
export const verifiedMarkerName = '.konjugate-verified';
export const archiveFormat = 'tar.zst';

// A failure with a code the app words for the person (main.toolchain.<code>) and the details for the log.
export class ToolchainError extends Error {
    constructor(code, message, details = {}) {
        super(message);
        this.name = 'ToolchainError';
        this.code = code;
        this.details = details;
    }
}

// ---- Hashes -------------------------------------------------------------------------------------------------------------

export async function sha256OfFile(path) {
    const hash = createHash('sha256');
    await pipeline(createReadStream(path), hash);
    return hash.digest('hex');
}

const sha256OfBytes = (bytes) => createHash('sha256').update(bytes).digest('hex');

// ---- minisign ---------------------------------------------------------------------------------------------------------------

// Checks `data` against a minisign signature file's text with a minisign public key (base64, as `minisign -P` takes it), as
// minisign -V does: the key ids match; the signature (Ed25519, over BLAKE2b-512 of the data for "ED", the data itself for the
// legacy "Ed") verifies; and the global signature over the signature and the trusted comment verifies. Returns the trusted
// comment; throws a ToolchainError ('signature') otherwise.
export function verifyMinisign(data, signatureText, publicKeyBase64) {
    const fail = (why) => { throw new ToolchainError('signature', `The minisign signature does not verify: ${why}.`); };
    const publicKey = Buffer.from(String(publicKeyBase64).trim(), 'base64');
    if (publicKey.length !== 42 || publicKey.subarray(0, 2).toString('latin1') !== 'Ed') fail('the public key is not a minisign Ed25519 key');
    const lines = String(signatureText).split(/\r?\n/);
    if (!lines[0]?.startsWith('untrusted comment:')) fail('the file does not start with an untrusted comment');
    const signature = Buffer.from(lines[1] ?? '', 'base64');
    if (signature.length !== 74) fail('the signature line is not 74 bytes');
    const algorithm = signature.subarray(0, 2).toString('latin1');
    if (algorithm !== 'ED' && algorithm !== 'Ed') fail(`unknown algorithm "${algorithm}"`);
    if (!signature.subarray(2, 10).equals(publicKey.subarray(2, 10))) fail('it was made with another key');
    const trustedPrefix = 'trusted comment: ';
    if (!lines[2]?.startsWith(trustedPrefix)) fail('there is no trusted comment');
    const trustedComment = lines[2].slice(trustedPrefix.length);
    const globalSignature = Buffer.from(lines[3] ?? '', 'base64');
    if (globalSignature.length !== 64) fail('the global signature is not 64 bytes');
    const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: publicKey.subarray(10).toString('base64url') }, format: 'jwk' });
    const message = algorithm === 'ED' ? createHash('blake2b512').update(data).digest() : data;
    if (!verifySignature(null, message, key, signature.subarray(10))) fail('the data does not match it');
    if (!verifySignature(null, Buffer.concat([signature.subarray(10), Buffer.from(trustedComment, 'utf8')]), key, globalSignature)) {
        fail('the trusted comment does not match it');
    }
    return trustedComment;
}

// ---- tar: a deterministic writer and a safe streaming reader ---------------------------------------------------------------

const block = 512;

function octal(value, width) {
    return `${value.toString(8).padStart(width - 1, '0')}\0`;
}

function header({ name, mode, size, type, linkName = '' }) {
    const bytes = Buffer.alloc(block);
    bytes.write(name, 0, 100, 'utf8');
    bytes.write(octal(mode & 0o7777, 8), 100, 'latin1');
    bytes.write(octal(0, 8), 108, 'latin1'); // uid
    bytes.write(octal(0, 8), 116, 'latin1'); // gid
    bytes.write(octal(size, 12), 124, 'latin1');
    bytes.write(octal(0, 12), 136, 'latin1'); // mtime: 0, so equal trees give equal archives
    bytes.fill(' ', 148, 156); // the checksum counts itself as spaces
    bytes.write(type, 156, 'latin1');
    bytes.write(linkName, 157, 100, 'utf8');
    bytes.write('ustar\0', 257, 'latin1');
    bytes.write('00', 263, 'latin1');
    let sum = 0;
    for (const byte of bytes) sum += byte;
    bytes.write(octal(sum, 7), 148, 'latin1');
    bytes[155] = 0x20;
    return bytes;
}

const padding = (size) => Buffer.alloc((block - (size % block)) % block);

// A pax extended header carrying the path (and link) of the next entry when it does not fit ustar's 100 bytes or is not ASCII.
function paxHeader(name, linkName) {
    const record = (key, value) => {
        const body = ` ${key}=${value}\n`;
        let length = Buffer.byteLength(body) + 1;
        while (String(length).length + Buffer.byteLength(body) !== length) length = String(length).length + Buffer.byteLength(body);
        return `${length}${body}`;
    };
    const text = Buffer.from(record('path', name) + (linkName ? record('linkpath', linkName) : ''), 'utf8');
    return Buffer.concat([header({ name: 'PaxHeader', mode: 0o644, size: text.length, type: 'x' }), text, padding(text.length)]);
}

const needsPax = (text) => Buffer.byteLength(text) > 99 || /[^\x20-\x7e]/.test(text);

// The tree under `root` as sorted entries: directories, files and symbolic links (paths with forward slashes). A link must stay
// inside the tree; anything else (a device, a socket) refuses.
export async function listTree(root) {
    const entries = [];
    const walk = async (directory) => {
        const names = (await readdir(directory)).sort();
        for (const name of names) {
            const path = join(directory, name);
            const relativePath = relative(root, path).split(sep).join('/');
            const info = await lstat(path);
            if (info.isSymbolicLink()) {
                const target = await readlink(path);
                const landing = posix.normalize(posix.join(posix.dirname(relativePath), target.split(sep).join('/')));
                if (posix.isAbsolute(target) || landing.startsWith('../') || landing === '..') {
                    throw new ToolchainError('unsafePath', `The link ${relativePath} points outside the toolchain (${target}).`);
                }
                entries.push({ path: relativePath, type: 'link', target: target.split(sep).join('/') });
            } else if (info.isDirectory()) {
                entries.push({ path: relativePath, type: 'directory' });
                await walk(path);
            } else if (info.isFile()) {
                entries.push({ path: relativePath, type: 'file', size: info.size, mode: info.mode & 0o777 });
            } else {
                throw new ToolchainError('unsafePath', `${relativePath} is neither a file, a folder nor a link.`);
            }
        }
    };
    await walk(root);
    return entries;
}

// Yields the tar of `root`, with `firstFiles` ({ path, bytes }) written first (the manifest), as Buffers.
async function* tarOf(root, entries, firstFiles = []) {
    for (const { path, bytes } of firstFiles) {
        if (needsPax(path)) yield paxHeader(path);
        yield header({ name: path, mode: 0o644, size: bytes.length, type: '0' });
        yield bytes;
        yield padding(bytes.length);
    }
    for (const entry of entries) {
        const name = entry.type === 'directory' ? `${entry.path}/` : entry.path;
        if (needsPax(name) || (entry.target && needsPax(entry.target))) yield paxHeader(name, entry.target);
        if (entry.type === 'directory') {
            yield header({ name, mode: 0o755, size: 0, type: '5' });
        } else if (entry.type === 'link') {
            yield header({ name, mode: 0o777, size: 0, type: '2', linkName: entry.target });
        } else {
            // Only the executable bit is kept: 755 or 644, whatever the source's umask was.
            yield header({ name, mode: entry.mode & 0o111 ? 0o755 : 0o644, size: entry.size, type: '0' });
            const handle = await open(join(root, ...entry.path.split('/')), 'r');
            try {
                let left = entry.size;
                const buffer = Buffer.alloc(1 << 20);
                while (left > 0) {
                    const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, left), null);
                    if (bytesRead === 0) throw new ToolchainError('changed', `${entry.path} changed while it was packed.`);
                    left -= bytesRead;
                    yield Buffer.from(buffer.subarray(0, bytesRead));
                }
            } finally {
                await handle.close();
            }
            yield padding(entry.size);
        }
    }
    yield Buffer.alloc(block * 2);
}

// Where an entry's path may land: inside `root`, never through `..`, an absolute path or a drive.
function safeTarget(root, name) {
    const clean = name.replace(/\/+$/, '');
    if (!clean || clean.startsWith('/') || /^[A-Za-z]:/.test(clean) || clean.split('/').some((part) => part === '..' || part === '')) {
        throw new ToolchainError('unsafePath', `The archive names a path outside its folder: "${name}".`);
    }
    const target = resolve(root, ...clean.split('/'));
    if (target !== root && !target.startsWith(root + sep)) throw new ToolchainError('unsafePath', `The archive names a path outside its folder: "${name}".`);
    return target;
}

const readOctal = (bytes, start, length) => {
    const text = bytes.toString('latin1', start, start + length).replace(/\0.*$/s, '').trim();
    return text ? Number.parseInt(text, 8) : 0;
};
const readText = (bytes, start, length) => bytes.toString('utf8', start, start + length).replace(/\0.*$/s, '');

// A pax header's records, "<length> <key>=<value>\n", where <length> counts bytes (UTF-8), the record included.
function parsePax(bytes) {
    const values = {};
    let at = 0;
    while (at < bytes.length) {
        const space = bytes.indexOf(0x20, at);
        if (space < 0) break;
        const length = Number.parseInt(bytes.toString('latin1', at, space), 10);
        if (!Number.isFinite(length) || length <= 0) break;
        const recordText = bytes.toString('utf8', space + 1, at + length - 1);
        const equals = recordText.indexOf('=');
        values[recordText.slice(0, equals)] = recordText.slice(equals + 1);
        at += length;
    }
    return values;
}

// Unpacks a tar read from `source` (an async iterable of Buffers) into `root`, which must exist. Files, folders and links only;
// every path and link checked to stay inside `root`. Calls onBytes(count) as data arrives.
export async function extractTar(source, root, { onBytes = () => {} } = {}) {
    const absoluteRoot = resolve(root);
    let pending = Buffer.alloc(0);
    let current = null; // { handle, left, pad, path }
    let pax = null;
    let ended = false;
    const links = [];
    const take = (count) => { const out = pending.subarray(0, count); pending = pending.subarray(count); return out; };
    for await (const chunk of source) {
        onBytes(chunk.length);
        pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
        while (!ended) {
            if (current) {
                if (current.left > 0) {
                    if (!pending.length) break;
                    const part = take(Math.min(current.left, pending.length));
                    if (current.handle) await current.handle.write(part);
                    else current.buffer.push(part);
                    current.left -= part.length;
                    if (current.left > 0) break;
                }
                if (pending.length < current.pad) break;
                take(current.pad);
                if (current.handle) {
                    await current.handle.close();
                    await chmod(current.path, current.mode);
                }
                if (current.isPax) pax = parsePax(Buffer.concat(current.buffer));
                current = null;
                continue;
            }
            if (pending.length < block) break;
            const bytes = take(block);
            if (bytes.every((byte) => byte === 0)) { ended = true; break; }
            const type = String.fromCharCode(bytes[156] || 0x30);
            const size = readOctal(bytes, 124, 12);
            const prefix = readText(bytes, 345, 155);
            let name = pax?.path ?? (prefix ? `${prefix}/${readText(bytes, 0, 100)}` : readText(bytes, 0, 100));
            const linkName = pax?.linkpath ?? readText(bytes, 157, 100);
            const pad = (block - (size % block)) % block;
            if (type === 'x') { current = { left: size, pad, buffer: [], isPax: true }; continue; }
            if (type === 'g') { current = { left: size, pad, buffer: [] }; continue; }
            pax = null;
            name = name.replace(/^\.\//, '');
            if (!name || name === '.' || name === './') { current = size ? { left: size, pad, buffer: [] } : null; continue; }
            const target = safeTarget(absoluteRoot, name);
            if (type === '5') {
                await mkdir(target, { recursive: true });
            } else if (type === '0' || type === '\0' || type === '7') {
                await mkdir(dirname(target), { recursive: true });
                const handle = await open(target, 'w');
                current = { handle, left: size, pad, path: target, mode: readOctal(bytes, 100, 8) & 0o111 ? 0o755 : 0o644 };
                if (size === 0) continue;
            } else if (type === '2') {
                const landing = resolve(dirname(target), ...linkName.split('/'));
                if (posix.isAbsolute(linkName) || (landing !== absoluteRoot && !landing.startsWith(absoluteRoot + sep))) {
                    throw new ToolchainError('unsafePath', `The archive's link ${name} points outside its folder (${linkName}).`);
                }
                links.push({ target, linkName });
            } else {
                throw new ToolchainError('unsafePath', `The archive has an entry of a kind Konjugate does not unpack (type ${type}): ${name}.`);
            }
        }
    }
    if (current?.handle) await current.handle.close();
    if (!ended) throw new ToolchainError('truncated', 'The archive ended before its last entry.');
    // Links last, so none can redirect a file written after it.
    for (const { target, linkName } of links) {
        await mkdir(dirname(target), { recursive: true });
        await symlink(linkName, target);
    }
}

// ---- Trimming ---------------------------------------------------------------------------------------------------------------

// A path pattern, matching a path and everything under it: "*" any run within one segment, "**/" any number of leading segments,
// "**" anything.
export function patternMatcher(pattern) {
    let source = '';
    for (let index = 0; index < pattern.length;) {
        if (pattern.startsWith('**/', index)) { source += '(?:.*/)?'; index += 3; }
        else if (pattern.startsWith('**', index)) { source += '.*'; index += 2; }
        else if (pattern[index] === '*') { source += '[^/]*'; index += 1; }
        else { source += pattern[index].replace(/[.+?^${}()|[\]\\]/g, '\\$&'); index += 1; }
    }
    return new RegExp(`^${source}(?:/.*)?$`);
}

// Which of a toolchain's entries are kept: under one of `keep` (all when absent), not under one of `drop`, and not in an optional
// part switched off. Returns { kept, dropped } counts and the kept entries.
export function selectEntries(entries, { keep = null, drop = [], parts = {} } = {}, switches = {}) {
    const keepers = keep ? keep.map(patternMatcher) : null;
    const droppers = drop.map(patternMatcher);
    for (const [part, { paths }] of Object.entries(parts)) {
        if (switches[part] === false) droppers.push(...paths.map(patternMatcher));
    }
    const kept = entries.filter((entry) => (!keepers || keepers.some((matcher) => matcher.test(entry.path))) && !droppers.some((matcher) => matcher.test(entry.path)));
    // A kept entry's folders are kept too, so the tree stays whole.
    const folders = new Set();
    for (const entry of kept) {
        const pieces = entry.path.split('/');
        for (let index = 1; index < pieces.length; index += 1) folders.add(pieces.slice(0, index).join('/'));
    }
    const keptPaths = new Set(kept.map((entry) => entry.path));
    return entries.filter((entry) => keptPaths.has(entry.path) || (entry.type === 'directory' && folders.has(entry.path)));
}

// ---- Packing (release) ----------------------------------------------------------------------------------------------------

// zstd 19 with a 128 MiB window and long-distance matching: 55.1 MB for Zig 0.17.1 on macOS arm64, where xz -6 gives 51.1 MB, and
// unpacking needs no program of the computer's. Single-threaded: with zstd's workers, Node's stream ended early on the whole Zig tree
// ("stream.push() after EOF") and left an empty archive; single-threaded, the same tree also packs to the same bytes on any runner.
const zstdLevel = 19;
const zstdWindowLog = 27;

// Packs the trimmed tree `root` (its kept `entries`) into `archivePath`, with the manifest first: every file's size, SHA-256 and
// whether it is executable, every link, and `identity` ({ name, version, platform, parts }). Writes `<archivePath>.json`, the
// descriptor the app checks the archive against, and returns it.
// A pack that fails or does not complete leaves neither archive nor descriptor behind. `compressor` (tests only) replaces the zstd stream.
export async function packToolchain(root, entries, archivePath, identity, { onProgress = () => {}, compressor = null } = {}) {
    const files = {};
    const links = {};
    let total = 0;
    for (const entry of entries) {
        if (entry.type === 'file') {
            files[entry.path] = { size: entry.size, sha256: await sha256OfFile(join(root, ...entry.path.split('/'))), executable: Boolean(entry.mode & 0o111) };
            total += entry.size;
        } else if (entry.type === 'link') {
            links[entry.path] = entry.target;
        }
    }
    const manifest = { ...identity, format: 1, files, links };
    const manifestBytes = Buffer.from(`${JSON.stringify(manifest)}\n`, 'utf8');
    await mkdir(dirname(archivePath), { recursive: true });
    try {
        let written = 0;
        const counter = new Transform({ transform(chunk, _encoding, done) { written += chunk.length; onProgress(written, total); done(null, chunk); } });
        await pipeline(
            Readable.from(tarOf(root, entries, [{ path: manifestName, bytes: manifestBytes }])),
            counter,
            compressor ?? zlib.createZstdCompress({ params: { [zlib.constants.ZSTD_c_compressionLevel]: zstdLevel, [zlib.constants.ZSTD_c_windowLog]: zstdWindowLog, [zlib.constants.ZSTD_c_enableLongDistanceMatching]: 1 } }),
            createWriteStream(archivePath)
        );
        // The archive must give back exactly the tar written: a stream that ended early is caught here, not in a person's app.
        let unpackedBytes = 0;
        await pipeline(createReadStream(archivePath), zlib.createZstdDecompress({ params: { [zlib.constants.ZSTD_d_windowLogMax]: zstdWindowLog } }),
            new Transform({ transform(chunk, _encoding, done) { unpackedBytes += chunk.length; done(); } }));
        if (unpackedBytes !== written) throw new ToolchainError('truncated', `${archivePath} unpacks to ${unpackedBytes} bytes, not the ${written} packed.`);
        const descriptor = {
            ...identity,
            format: archiveFormat,
            file: archivePath.split(/[\\/]/).at(-1),
            size: (await stat(archivePath)).size,
            sha256: await sha256OfFile(archivePath),
            unpackedSize: total,
            fileCount: Object.keys(files).length,
            manifestSha256: sha256OfBytes(manifestBytes)
        };
        await writeFile(`${archivePath}.json`, `${JSON.stringify(descriptor, null, 4)}\n`);
        return descriptor;
    } catch (error) {
        await rm(archivePath, { force: true });
        await rm(`${archivePath}.json`, { force: true });
        throw error;
    }
}

// ---- Unpacking and checking (app) -----------------------------------------------------------------------------------------

// Every file and link of an unpacked toolchain against its manifest: present, the same size and (with `hashes`) the same SHA-256,
// executable where it should be. Returns the problems found (empty when whole).
export async function checkUnpacked(directory, { hashes = true } = {}) {
    let manifest;
    try {
        manifest = JSON.parse(await readFile(join(directory, manifestName), 'utf8'));
    } catch {
        return [`${manifestName} is missing or unreadable`];
    }
    const problems = [];
    for (const [path, expected] of Object.entries(manifest.files ?? {})) {
        const full = join(directory, ...path.split('/'));
        let info;
        try { info = await stat(full); } catch { problems.push(`${path} is missing`); continue; }
        if (info.size !== expected.size) { problems.push(`${path} is ${info.size} bytes, not ${expected.size}`); continue; }
        if (expected.executable && process.platform !== 'win32' && !(info.mode & 0o111)) problems.push(`${path} is not executable`);
        if (hashes && (await sha256OfFile(full)) !== expected.sha256) problems.push(`${path} differs from the one packed`);
    }
    for (const [path, target] of Object.entries(manifest.links ?? {})) {
        try {
            if ((await readlink(join(directory, ...path.split('/')))) !== target) problems.push(`${path} links elsewhere`);
        } catch {
            problems.push(`the link ${path} is missing`);
        }
    }
    return problems;
}

async function readDescriptor(path) {
    try {
        return JSON.parse(await readFile(path, 'utf8'));
    } catch (error) {
        throw new ToolchainError('noDescriptor', `The toolchain descriptor ${path} cannot be read: ${error.message}`, { path });
    }
}

// Waits for, then holds, a lock file beside the toolchains, so two windows never unpack one toolchain at once. A lock older than
// `staleMs` (a crashed app) is taken over.
export async function withLock(path, action, { staleMs = 10 * 60 * 1000, pollMs = 250, timeoutMs = 15 * 60 * 1000 } = {}) {
    const started = Date.now();
    for (;;) {
        try {
            const handle = await open(path, 'wx');
            await handle.writeFile(`${process.pid} ${new Date().toISOString()}\n`);
            await handle.close();
            break;
        } catch (error) {
            if (error.code !== 'EEXIST') throw error;
            const info = await stat(path).catch(() => null);
            if (info && Date.now() - info.mtimeMs > staleMs) { await rm(path, { force: true }); continue; }
            if (Date.now() - started > timeoutMs) throw new ToolchainError('busy', `Another Konjugate window is preparing this toolchain (${path}).`);
            await new Promise((done) => setTimeout(done, pollMs));
        }
    }
    try {
        return await action();
    } finally {
        await rm(path, { force: true });
    }
}

// Downloads `url` to `path` with `fetchImpl` (the app passes Electron's net.fetch; tests a fake), checking its size and SHA-256 as it
// goes; nothing is kept unless both match. With `stallMs`, a server that sends nothing for that long is given up on, so the caller
// can try another.
export async function downloadChecked(url, path, { size, sha256 }, { fetchImpl = globalThis.fetch, onProgress = () => {}, stallMs = 0 } = {}) {
    const partial = `${path}.partial-${randomBytes(4).toString('hex')}`;
    await mkdir(dirname(path), { recursive: true });
    const controller = new AbortController();
    let stall = null;
    const watch = () => {
        if (!stallMs) return;
        clearTimeout(stall);
        stall = setTimeout(() => controller.abort(), stallMs);
    };
    try {
        watch();
        const response = await (stallMs ? fetchImpl(url, { signal: controller.signal }) : fetchImpl(url));
        if (!response.ok || !response.body) throw new ToolchainError('download', `Downloading ${url} failed (HTTP ${response.status}).`, { url, status: response.status });
        const hash = createHash('sha256');
        let received = 0;
        const meter = new Transform({
            transform(chunk, _encoding, done) {
                received += chunk.length;
                watch();
                if (size && received > size) { done(new ToolchainError('download', `${url} is larger than expected.`, { url })); return; }
                hash.update(chunk);
                onProgress(received, size);
                done(null, chunk);
            }
        });
        await pipeline(Readable.fromWeb(response.body), meter, createWriteStream(partial));
        const digest = hash.digest('hex');
        if ((size && received !== size) || digest !== sha256) {
            throw new ToolchainError('download', `${url} is not the expected file (${received} bytes, SHA-256 ${digest}).`, { url, received, digest });
        }
        await rename(partial, path);
        return path;
    } catch (error) {
        await rm(partial, { force: true });
        if (error instanceof ToolchainError) throw error;
        if (controller.signal.aborted) throw new ToolchainError('download', `Downloading ${url} stalled: nothing arrived for ${stallMs / 1000} s.`, { url });
        throw new ToolchainError('download', `Downloading ${url} failed: ${error.message}`, { url });
    } finally {
        clearTimeout(stall);
    }
}

// Where a toolchain is unpacked: one folder per name, version, platform and archive, so a new pin or archive never mixes with an old.
export function unpackedDirectory(dataDirectory, descriptor) {
    return join(dataDirectory, 'toolchains', `${descriptor.name}-${descriptor.version}-${descriptor.platform}-${descriptor.sha256.slice(0, 12)}`);
}

// Makes the toolchain described by `<resourcesDirectory>/<descriptorFile>` ready in the data folder and returns where it is:
//   { directory, descriptor, prepared } (prepared: it was unpacked now).
// Quick when it is ready already (its verified marker names this archive and every file has its size). Otherwise, under a lock:
// the shipped archive checked against the descriptor (size, SHA-256), or, when it is missing or damaged and `repairUrl` is given,
// downloaded again from there under the same checks; unpacked into a fresh folder; every file checked against the manifest; and
// only then moved into place. Older unpacked versions of the same toolchain are removed. onProgress({ phase, done, total }) with
// phase 'checking' | 'downloading' | 'unpacking' | 'verifying'. Throws ToolchainError: noDescriptor, archiveDamaged, download,
// unsafePath, truncated, incomplete, busy.
export async function ensureToolchain({ resourcesDirectory, descriptorFile, dataDirectory, repairUrl = null, fetchImpl = globalThis.fetch, onProgress = () => {} }) {
    const descriptor = await readDescriptor(join(resourcesDirectory, descriptorFile));
    const directory = unpackedDirectory(dataDirectory, descriptor);
    const owner = await installationOf(resourcesDirectory);
    const isReady = async () => {
        const marker = await readFile(join(directory, verifiedMarkerName), 'utf8').catch(() => '');
        return marker.trim() === descriptor.sha256 && (await checkUnpacked(directory, { hashes: false })).length === 0;
    };
    if (await isReady()) {
        await addOwner(directory, owner);
        return { directory, descriptor, prepared: false };
    }
    const toolchains = join(dataDirectory, 'toolchains');
    await mkdir(toolchains, { recursive: true });
    return withLock(join(toolchains, `${descriptor.name}.lock`), async () => {
        if (await isReady()) {
            await addOwner(directory, owner);
            return { directory, descriptor, prepared: false };
        }
        onProgress({ phase: 'checking', done: 0, total: descriptor.size });
        let archive = join(resourcesDirectory, descriptor.file);
        const shipped = await stat(archive).then((info) => info.size === descriptor.size, () => false) && (await sha256OfFile(archive)) === descriptor.sha256;
        if (!shipped) {
            if (!repairUrl) throw new ToolchainError('archiveDamaged', `${descriptor.file} is missing or damaged, and there is nowhere to download it again.`, { file: descriptor.file });
            archive = join(toolchains, 'downloads', descriptor.file);
            const kept = await stat(archive).then((info) => info.size === descriptor.size, () => false) && (await sha256OfFile(archive)) === descriptor.sha256;
            if (!kept) {
                await downloadChecked(repairUrl, archive, descriptor, { fetchImpl, onProgress: (done, total) => onProgress({ phase: 'downloading', done, total }) });
            }
        }
        const staging = `${directory}.partial-${randomBytes(4).toString('hex')}`;
        await rm(staging, { recursive: true, force: true });
        await mkdir(staging, { recursive: true });
        try {
            let unpackedBytes = 0;
            await extractTar(
                createReadStream(archive).pipe(zlib.createZstdDecompress({ params: { [zlib.constants.ZSTD_d_windowLogMax]: zstdWindowLog } })),
                staging,
                { onBytes: (count) => { unpackedBytes += count; onProgress({ phase: 'unpacking', done: unpackedBytes, total: descriptor.unpackedSize }); } }
            );
            onProgress({ phase: 'verifying', done: 0, total: descriptor.fileCount });
            const manifestBytes = await readFile(join(staging, manifestName));
            if (sha256OfBytes(manifestBytes) !== descriptor.manifestSha256) throw new ToolchainError('incomplete', 'The unpacked manifest is not the one packed.');
            const problems = await checkUnpacked(staging);
            if (problems.length) throw new ToolchainError('incomplete', `The unpacked toolchain is not whole: ${problems.slice(0, 5).join('; ')}.`, { problems });
            await rm(directory, { recursive: true, force: true });
            await rename(staging, directory);
            await addOwner(directory, owner);
            await writeFile(join(directory, verifiedMarkerName), `${descriptor.sha256}\n`);
        } catch (error) {
            await rm(staging, { recursive: true, force: true });
            throw error;
        }
        await removeOtherVersions(dataDirectory, descriptor.name, directory, owner);
        return { directory, descriptor, prepared: true };
    });
}

// Who uses an unpacked copy: `.konjugate-owners` in it, a line per installation that unpacked or used it (engine/src/toolchains.cpp keeps
// the same file). An installation is named by the folder its archives come from (the app's resources/toolchains; the engine on its own by
// its own folder).
const ownersFileName = '.konjugate-owners';
const installationOf = (folder) => realpath(folder).catch(() => resolve(folder));
async function ownersOf(directory) {
    const text = await readFile(join(directory, ownersFileName), 'utf8').catch(() => '');
    return text.split('\n').map((line) => line.trim()).filter(Boolean);
}
async function addOwner(directory, owner) {
    if (!owner) return;
    const owners = await ownersOf(directory);
    if (owners.includes(owner)) return;
    // A copy in a folder that cannot be written in is used all the same.
    await writeFile(join(directory, ownersFileName), [...owners, owner].map((line) => `${line}\n`).join('')).catch(() => {});
}
const exists = (path) => stat(path).then(() => true, () => false);

// Removes the unpacked copies of toolchain `name` but `keep` that no other installation may still use: one `owner` alone uses (this
// installation's older version, as an update leaves it), one whose every user is gone from this computer, and one unpacked before copies
// named their users. A copy another installation uses (a pip or downloaded engine at another version sharing the folder) is kept.
export async function removeOtherVersions(dataDirectory, name, keep, owner = null) {
    const toolchains = join(dataDirectory, 'toolchains');
    const names = await readdir(toolchains).catch(() => []);
    for (const entry of names) {
        const path = join(toolchains, entry);
        // Unpacked copies only (`<name>-<version>-<platform>-<12 hex>`): not the lock, a copy still being unpacked, or Zig's `zig-cache`.
        if (!entry.startsWith(`${name}-`) || !/-[0-9a-f]{12}$/.test(entry) || entry.includes('.partial-') || path === keep) continue;
        const owners = await ownersOf(path);
        const used = await Promise.all(owners.map(async (other) => other !== owner && await exists(other)));
        if (!used.some(Boolean)) await rm(path, { recursive: true, force: true });
    }
}

// What an unpacked toolchain takes on disk, for Settings.
export async function unpackedSize(directory) {
    let total = 0;
    const walk = async (path) => {
        for (const entry of await readdir(path, { withFileTypes: true }).catch(() => [])) {
            const full = join(path, entry.name);
            if (entry.isDirectory()) await walk(full);
            else if (entry.isFile()) total += (await stat(full)).size;
        }
    };
    await walk(directory);
    return total;
}
// i18n-ignore-end
