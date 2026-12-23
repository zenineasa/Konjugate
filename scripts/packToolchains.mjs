/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Packs a pinned toolchain (or, with --all, every pinned toolchain) for one platform into the archive Konjugate ships (docs/proposals/oneCompilerEveryPlatform.md, Part D):
// downloads the upstream archive named in src/toolchainPins.mjs (or takes it from --from), checks its size and SHA-256 and, where
// upstream signs it, its minisign signature; extracts it; keeps what the pin keeps; and writes <name>-<version>-<platform>.tar.zst
// and its descriptor (.json) into --out, where Electron Packager picks them up (scripts/packageElectron.mjs) and the release uploads
// them for the app's repair download.
//
//   node scripts/packToolchains.mjs [--toolchain zig | --all] [--platform darwin] [--arch arm64] [--out out/packageResources/toolchains]
//                                   [--cache <folder>] [--from <upstream archive>] [--no-darwin-headers] [--mac-sign-identity <id>]
//
// Upstream archives are cached in --cache (by default .tools/downloads, where scripts/engineZig.mjs keeps the Zig the engine is built
// with, so one download serves both) and checked again on every use. Zig comes from its community mirrors first, ziglang.org last.

import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, open, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { unzipSync } from 'fflate';
import {
    downloadChecked, extractTar, listTree, packToolchain, selectEntries, sha256OfFile, ToolchainError, verifyMinisign
} from '../src/packedToolchains.mjs';
import { packedFileName, platformKey, toolchainPins } from '../src/toolchainPins.mjs';

function option(args, name, fallback = null) {
    const index = args.indexOf(name);
    return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
}

function run(command, args) {
    return new Promise((done, fail) => {
        const child = spawn(command, args, { stdio: ['ignore', 'inherit', 'inherit'] });
        child.once('error', fail);
        child.once('close', (code) => (code === 0 ? done() : fail(new Error(`${command} ${args.join(' ')} exited with ${code}`))));
    });
}

// Where upstream archives are kept between runs.
export const upstreamCache = join(import.meta.dirname, '..', '.tools', 'downloads');

// Where the archive and its signature are fetched from, in order: the pin's mirrors, shuffled to spread the load, then the pinned URL,
// as https://ziglang.org/download/ asks of tools (ziglang.org is the last resort; ?source= names the tool). A mirror serves each file
// under its own name. Whatever any of them serves is held to the pinned size and SHA-256 and to the signature by the pinned key, so a
// mirror can only hand over the pinned archive or fail.
export function upstreamCandidates(pin, source, { random = Math.random } = {}) {
    const name = basename(new URL(source.url).pathname);
    const suffix = pin.signatureSuffix ?? '.minisig';
    const mirrors = [...(pin.mirrors ?? [])];
    for (let index = mirrors.length - 1; index > 0; index -= 1) {
        const other = Math.floor(random() * (index + 1));
        [mirrors[index], mirrors[other]] = [mirrors[other], mirrors[index]];
    }
    return [
        ...mirrors.map((mirror) => ({ archive: `${mirror}/${name}?source=konjugate`, signature: `${mirror}/${name}${suffix}?source=konjugate` })),
        { archive: source.url, signature: `${source.url}${suffix}` }
    ];
}

async function checkSignature(pin, source, path, signatureUrl, { fetchImpl, timeoutMs }) {
    let text;
    try {
        const response = await fetchImpl(signatureUrl, { signal: AbortSignal.timeout(timeoutMs) });
        if (!response.ok) throw new ToolchainError('signature', `Downloading ${signatureUrl} failed (HTTP ${response.status}).`);
        text = await response.text();
    } catch (error) {
        if (error instanceof ToolchainError) throw error;
        throw new ToolchainError('signature', `Downloading ${signatureUrl} failed: ${error.message}`);
    }
    const trusted = verifyMinisign(await readFile(path), text, pin.minisignPublicKey);
    if (!trusted.includes(`file:${basename(new URL(source.url).pathname)}`)) {
        throw new ToolchainError('signature', `The signature's trusted comment names another file: ${trusted}`);
    }
    return trusted;
}

// The upstream archive, downloaded into `cache` unless a checked copy is there, and its signature checked when the pin has a key. Each
// source in turn (upstreamCandidates); one that fails, stalls or serves anything else is passed over for the next.
export async function fetchUpstream(pin, platform, {
    cache = upstreamCache, from = null, fetchImpl = globalThis.fetch, log = console.log, random = Math.random, stallMs = 30_000, signatureTimeoutMs = 60_000
} = {}) {
    const source = pin.sources[platform];
    if (!source) throw new ToolchainError('noSource', `${pin.name} ${pin.version} has no archive pinned for ${platform}.`);
    const path = from ? resolve(from) : join(cache, basename(new URL(source.url).pathname));
    const matches = async () => (await stat(path).then((info) => info.size === source.size, () => false)) && (await sha256OfFile(path)) === source.sha256;
    if (from && !(await matches())) throw new ToolchainError('archiveDamaged', `${from} is not ${pin.name} ${pin.version} for ${platform} (size or SHA-256 differ).`);
    const failures = [];
    for (const candidate of upstreamCandidates(pin, source, { random })) {
        try {
            if (!(await matches())) {
                log(`Downloading ${candidate.archive}`);
                await downloadChecked(candidate.archive, path, source, { fetchImpl, stallMs });
            }
            if (pin.minisignPublicKey) {
                const trusted = await checkSignature(pin, source, path, candidate.signature, { fetchImpl, timeoutMs: signatureTimeoutMs });
                log(`Signature verified (${trusted}).`);
            }
            return path;
        } catch (error) {
            if (!(error instanceof ToolchainError)) throw error;
            failures.push(error.message);
            log(`${error.message} Trying the next source.`);
        }
    }
    throw new ToolchainError('download', `${pin.name} ${pin.version} for ${platform} could not be fetched from any source:\n  ${failures.join('\n  ')}`, { failures });
}

// Extracts an upstream archive into `destination` and returns its one top folder (or `destination` when it has several entries).
export async function extractUpstream(archive, destination) {
    await mkdir(destination, { recursive: true });
    if (archive.endsWith('.zip')) {
        const entries = unzipSync(new Uint8Array(await readFile(archive)));
        for (const [name, bytes] of Object.entries(entries)) {
            if (name.split('/').some((part) => part === '..') || name.startsWith('/')) throw new ToolchainError('unsafePath', `The archive names a path outside its folder: "${name}".`);
            const target = join(destination, ...name.split('/'));
            if (name.endsWith('/')) await mkdir(target, { recursive: true });
            else { await mkdir(dirname(target), { recursive: true }); await writeFile(target, bytes); }
        }
    } else if (archive.endsWith('.tar.gz') || archive.endsWith('.tgz')) {
        await extractTar(createReadStream(archive).pipe(zlib.createGunzip()), destination);
    } else if (archive.endsWith('.tar.xz')) {
        // Node has no xz; macOS's and Linux's tar have it. Release jobs pack each platform's toolchain on that platform's runner, and
        // Zig's Windows archives are zips, so this runs only where tar can.
        await run('tar', ['-xJf', archive, '-C', destination]);
    } else {
        throw new ToolchainError('format', `${archive} is not an archive Konjugate can unpack.`);
    }
    const top = await readdir(destination);
    return top.length === 1 && (await stat(join(destination, top[0]))).isDirectory() ? join(destination, top[0]) : destination;
}

// Signs every Mach-O file of the kept tree with `identity` (docs/proposals/oneCompilerEveryPlatform.md, recommendation 22): a Developer
// ID, with the hardened runtime and a timestamp, before packing, since notarisation does not look inside the archive; "-" signs ad hoc.
// The manifest is made afterwards, from the signed files. Returns the paths signed.
export async function signMachOFiles(root, entries, identity, { run: runCommand = run } = {}) {
    const machO = new Set([0xfeedfacf, 0xcffaedfe, 0xcafebabe, 0xbebafeca]);
    const signed = [];
    for (const entry of entries.filter((item) => item.type === 'file' && item.size >= 4)) {
        const path = join(root, ...entry.path.split('/'));
        const handle = await open(path, 'r');
        const head = Buffer.alloc(4);
        await handle.read(head, 0, 4, 0);
        await handle.close();
        if (!machO.has(head.readUInt32BE(0))) continue;
        await runCommand('codesign', ['--force', ...(identity === '-' ? [] : ['--options', 'runtime', '--timestamp']), '--sign', identity, path]);
        signed.push(entry.path);
    }
    return signed;
}

// Packs `pin` for `platform` into `out`; returns the descriptor. `switches` turns optional parts off ({ darwinHeaders: false }).
// `macSignIdentity` signs its Mach-O files first (macOS only).
export async function packPinnedToolchain(pin, platform, { out, cache, from = null, switches = {}, fetchImpl, log = console.log, macSignIdentity = null } = {}) {
    const upstream = await fetchUpstream(pin, platform, { cache, from, fetchImpl, log });
    const work = await mkdtemp(join(tmpdir(), `konjugatePack-${pin.name}-`));
    try {
        log(`Extracting ${basename(upstream)}`);
        const root = await extractUpstream(upstream, work);
        const parts = Object.fromEntries(Object.entries(pin.parts ?? {}).map(([part, { ship }]) => [part, switches[part] ?? ship !== false]));
        let kept = selectEntries(await listTree(root), pin, parts);
        if (macSignIdentity) {
            if (process.platform !== 'darwin') throw new ToolchainError('signing', 'Only macOS can sign Mach-O files (--mac-sign-identity).');
            log(`Signed ${(await signMachOFiles(root, kept, macSignIdentity)).join(', ') || 'nothing'} with ${macSignIdentity}`);
            kept = selectEntries(await listTree(root), pin, parts);
        }
        const archivePath = join(out, packedFileName(pin, platform));
        log(`Packing ${kept.filter((entry) => entry.type === 'file').length} files into ${archivePath}`);
        const descriptor = await packToolchain(root, kept, archivePath, {
            name: pin.name, version: pin.version, platform, parts, upstream: { ...pin.sources[platform] }
        });
        log(`${descriptor.file}: ${(descriptor.size / 1e6).toFixed(1)} MB packed, ${(descriptor.unpackedSize / 2 ** 20).toFixed(0)} MiB unpacked, SHA-256 ${descriptor.sha256}`);
        return descriptor;
    } finally {
        await rm(work, { recursive: true, force: true });
    }
}

if (import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    const args = process.argv.slice(2);
    // --all: every pin in src/toolchainPins.mjs that has an archive for this platform (what a release packs); else --toolchain <name>.
    const names = args.includes('--all') ? Object.keys(toolchainPins) : [option(args, '--toolchain', 'zig')];
    const unknown = names.filter((name) => !toolchainPins[name]);
    if (unknown.length) {
        console.error(`Unknown toolchain "${unknown[0]}" (known: ${Object.keys(toolchainPins).join(', ')}).`);
        process.exit(2);
    }
    const platform = platformKey(option(args, '--platform', process.platform), option(args, '--arch', process.arch));
    const out = resolve(option(args, '--out', join('out', 'packageResources', 'toolchains')));
    const cache = resolve(option(args, '--cache', upstreamCache));
    const switches = args.includes('--no-darwin-headers') ? { darwinHeaders: false } : {};
    // Failed until every pack has finished: a stream that ends without settling its promise lets Node exit, and that must not
    // read as success.
    process.exitCode = 1;
    try {
        await mkdir(cache, { recursive: true });
        for (const name of names) {
            if (args.includes('--all') && !toolchainPins[name].sources[platform]) {
                console.log(`${name}: nothing pinned for ${platform}; not packed.`);
                continue;
            }
            await packPinnedToolchain(toolchainPins[name], platform, { out, cache, from: option(args, '--from'), switches, macSignIdentity: option(args, '--mac-sign-identity') });
        }
        process.exitCode = 0;
    } catch (error) {
        console.error(error.message);
        process.exit(1);
    }
}
