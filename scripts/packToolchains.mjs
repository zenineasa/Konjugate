/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Packs a pinned toolchain for one platform into the archive Konjugate ships (docs/proposals/oneCompilerEveryPlatform.md, Part D):
// downloads the upstream archive named in src/toolchainPins.mjs (or takes it from --from), checks its size and SHA-256 and, where
// upstream signs it, its minisign signature; extracts it; keeps what the pin keeps; and writes <name>-<version>-<platform>.tar.zst
// and its descriptor (.json) into --out, where Electron Packager picks them up (scripts/packageElectron.mjs) and the release uploads
// them for the app's repair download.
//
//   node scripts/packToolchains.mjs [--toolchain zig] [--platform darwin] [--arch arm64] [--out out/packageResources/toolchains]
//                                   [--cache <folder>] [--from <upstream archive>] [--no-darwin-headers]
//
// Upstream archives are cached in --cache (by default the system temporary folder) and checked again on every use.

import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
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

// The upstream archive, downloaded into `cache` unless a checked copy is there, and its signature checked when the pin has a key.
export async function fetchUpstream(pin, platform, { cache, from = null, fetchImpl = globalThis.fetch, log = console.log } = {}) {
    const source = pin.sources[platform];
    if (!source) throw new ToolchainError('noSource', `${pin.name} ${pin.version} has no archive pinned for ${platform}.`);
    let path = from ? resolve(from) : join(cache, basename(new URL(source.url).pathname));
    const matches = async () => (await stat(path).then((info) => info.size === source.size, () => false)) && (await sha256OfFile(path)) === source.sha256;
    if (!(await matches())) {
        if (from) throw new ToolchainError('archiveDamaged', `${from} is not ${pin.name} ${pin.version} for ${platform} (size or SHA-256 differ).`);
        log(`Downloading ${source.url}`);
        path = await downloadChecked(source.url, path, source, { fetchImpl });
    }
    if (pin.minisignPublicKey) {
        const signatureUrl = `${source.url}${pin.signatureSuffix ?? '.minisig'}`;
        const response = await fetchImpl(signatureUrl);
        if (!response.ok) throw new ToolchainError('signature', `Downloading ${signatureUrl} failed (HTTP ${response.status}).`);
        const trusted = verifyMinisign(await readFile(path), await response.text(), pin.minisignPublicKey);
        if (!trusted.includes(`file:${basename(new URL(source.url).pathname)}`)) {
            throw new ToolchainError('signature', `The signature's trusted comment names another file: ${trusted}`);
        }
        log(`Signature verified (${trusted}).`);
    }
    return path;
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

// Packs `pin` for `platform` into `out`; returns the descriptor. `switches` turns optional parts off ({ darwinHeaders: false }).
export async function packPinnedToolchain(pin, platform, { out, cache, from = null, switches = {}, fetchImpl, log = console.log } = {}) {
    const upstream = await fetchUpstream(pin, platform, { cache, from, fetchImpl, log });
    const work = await mkdtemp(join(tmpdir(), `konjugatePack-${pin.name}-`));
    try {
        log(`Extracting ${basename(upstream)}`);
        const root = await extractUpstream(upstream, work);
        const parts = Object.fromEntries(Object.entries(pin.parts ?? {}).map(([part, { ship }]) => [part, switches[part] ?? ship !== false]));
        const kept = selectEntries(await listTree(root), pin, parts);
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
    const name = option(args, '--toolchain', 'zig');
    const pin = toolchainPins[name];
    if (!pin) {
        console.error(`Unknown toolchain "${name}" (known: ${Object.keys(toolchainPins).join(', ')}).`);
        process.exit(2);
    }
    const platform = platformKey(option(args, '--platform', process.platform), option(args, '--arch', process.arch));
    const out = resolve(option(args, '--out', join('out', 'packageResources', 'toolchains')));
    const cache = resolve(option(args, '--cache', join(tmpdir(), 'konjugateToolchainSources')));
    const switches = args.includes('--no-darwin-headers') ? { darwinHeaders: false } : {};
    try {
        await mkdir(cache, { recursive: true });
        await packPinnedToolchain(pin, platform, { out, cache, from: option(args, '--from'), switches });
    } catch (error) {
        console.error(error.message);
        process.exit(1);
    }
}
