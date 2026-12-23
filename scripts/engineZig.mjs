// Copyright © 2026 Zenin Easa Panthakkalakath

// The Zig that builds the engine and its vcpkg dependencies (docs/proposals/zigEngine.md): the one pinned in src/toolchainPins.mjs,
// which the app also ships for programs and FMUs, downloaded once into .tools/zig/<version>/ with its size, SHA-256 and signature
// checked. useEngineZig() puts what engine/cmake/zig/zigToolchain.cmake and its wrappers read into this process's environment, so
// cmake, vcpkg and every compile they start see it.

import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { access, mkdir, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fetchUpstream, extractUpstream, upstreamCache } from './packToolchains.mjs';
import { platformKey, zigPin } from '../src/toolchainPins.mjs';

const root = join(import.meta.dirname, '..');

// Zig's target and the vcpkg triplet for each computer the engine is built on. macOS 15 is the oldest Konjugate supports (the app's
// Info.plist says so); glibc 2.28 is the oldest Linux the engine then runs on; Windows has Zig's one ABI there, MinGW's, on UCRT.
export const engineZigTargets = {
    'darwin-arm64': { target: 'aarch64-macos.15.0', triplet: 'arm64-osx-zig' },
    'darwin-x64': { target: 'x86_64-macos.15.0', triplet: 'x64-osx-zig' },
    'linux-arm64': { target: 'aarch64-linux-gnu.2.28', triplet: 'arm64-linux-zig' },
    'linux-x64': { target: 'x86_64-linux-gnu.2.28', triplet: 'x64-linux-zig' },
    'win32-x64': { target: 'x86_64-windows-gnu', triplet: 'x64-mingw-zig' }
};

async function exists(path) {
    return access(path).then(() => true, () => false);
}

// The pinned Zig's executable, downloaded and unpacked first if .tools/zig/<version>/ does not have it.
export async function ensureEngineZig({ platform = platformKey(), log = console.log } = {}) {
    const folder = join(root, '.tools', 'zig', zigPin.version);
    const executable = join(folder, process.platform === 'win32' ? 'zig.exe' : 'zig');
    if (await exists(executable)) return executable;
    await mkdir(upstreamCache, { recursive: true });
    const archive = await fetchUpstream(zigPin, platform, { cache: upstreamCache, log });
    const unpacking = `${folder}.unpacking`;
    await rm(unpacking, { recursive: true, force: true });
    const top = await extractUpstream(archive, unpacking);
    await rm(folder, { recursive: true, force: true });
    await rename(top, folder);
    await rm(unpacking, { recursive: true, force: true });
    log(`Zig ${zigPin.version} is in ${folder}.`);
    return executable;
}

// PATH with Windows' System32 first. vcpkg builds a make-based port (OpenSSL) with its own MSYS2 tools, which it puts on PATH just
// before System32 rather than first (vcpkg_configure_make). Where PATH names other Unix tools before System32, as on GitHub's Windows
// runners (Git for Windows' bash, C:\mingw64\bin), OpenSSL's configure (#!/usr/bin/env bash) then runs that other bash, which turns
// its install paths into Windows paths, and its Makefile takes that MinGW's ranlib: its install fails. With System32 first, vcpkg's
// MSYS2 tools come before every other.
export function pathWithSystemFirst(path, systemRoot) {
    const system = `${systemRoot}\\System32`;
    const same = (entry) => entry.replace(/[\\/]+$/, '').replaceAll('/', '\\').toLowerCase() === system.toLowerCase();
    return [system, ...path.split(';').filter((entry) => entry && !same(entry))].join(';');
}

// Sets KONJUGATE_ZIG, KONJUGATE_ZIG_TARGET, KONJUGATE_ZIG_TRIPLET (which the presets name as vcpkg's triplets) and, on macOS,
// KONJUGATE_ZIG_SDK, unless already set. Returns the extra arguments `cmake --preset` needs here: on Windows the Ninja generator, as
// the Visual Studio one builds only with MSVC, with vcpkg's own Ninja.
export async function useEngineZig({ platform = platformKey(), log = console.log } = {}) {
    const known = engineZigTargets[platform];
    if (!known) throw new Error(`The engine is not built with Zig on ${platform}. Build it with npm run build:engine -- --system-compiler.`);
    process.env.KONJUGATE_ZIG ||= await ensureEngineZig({ platform, log });
    process.env.KONJUGATE_ZIG_TARGET ||= known.target;
    process.env.KONJUGATE_ZIG_TRIPLET ||= known.triplet;
    if (process.platform === 'darwin') {
        process.env.KONJUGATE_ZIG_SDK ||= execFileSync('xcrun', ['--show-sdk-path'], { encoding: 'utf8' }).trim();
    }
    if (process.platform !== 'win32') return [];
    process.env.PATH = pathWithSystemFirst(process.env.PATH ?? '', process.env.SystemRoot ?? 'C:\\Windows');
    const vcpkg = join(root, '.tools', 'vcpkg', 'vcpkg.exe');
    const ninja = execFileSync(vcpkg, ['fetch', 'ninja'], { encoding: 'utf8' }).trim().split(/\r?\n/).pop();
    return ['-G', 'Ninja', `-DCMAKE_MAKE_PROGRAM=${ninja}`];
}

// The C++ compiler a build folder was configured with: its CMake cache's entry or, when the compiler was set by a toolchain file as
// Zig's is (no cache entry then), the one CMake recorded in CMakeFiles/<CMake version>/CMakeCXXCompiler.cmake. '' when neither says.
export function configuredCxxCompiler(binaryDir) {
    const read = (path) => { try { return readFileSync(path, 'utf8'); } catch { return ''; } };
    const cached = /^CMAKE_CXX_COMPILER:[A-Z]+=(.*)$/m.exec(read(join(binaryDir, 'CMakeCache.txt')))?.[1];
    if (cached) return cached;
    let versions = [];
    try { versions = readdirSync(join(binaryDir, 'CMakeFiles')).filter((name) => /^\d/.test(name)).sort().reverse(); } catch { /* not configured */ }
    for (const version of versions) {
        const recorded = /^set\(CMAKE_CXX_COMPILER "([^"]*)"\)/m.exec(read(join(binaryDir, 'CMakeFiles', version, 'CMakeCXXCompiler.cmake')))?.[1];
        if (recorded) return recorded;
    }
    return '';
}

// A build folder configured before by another compiler or generator (out/engine was Apple clang's, GCC's or MSVC's before the
// switch) cannot be configured again with Zig's: its CMake cache is removed first. The dependencies vcpkg built stay, under their
// own triplet.
export async function forgetOtherCompiler(binaryDir, { generator = process.platform === 'win32' ? 'Ninja' : null } = {}) {
    const cache = await readFile(join(binaryDir, 'CMakeCache.txt'), 'utf8').catch(() => null);
    if (cache === null) return false;
    const compiler = configuredCxxCompiler(binaryDir);
    const cachedGenerator = /^CMAKE_GENERATOR:INTERNAL=(.*)$/m.exec(cache)?.[1] ?? '';
    const sameCompiler = /[\\/]cmake[\\/]zig[\\/]zig-c\+\+/.test(compiler);
    const sameGenerator = !generator || cachedGenerator === generator;
    if (sameCompiler && sameGenerator) return false;
    await rm(join(binaryDir, 'CMakeCache.txt'), { force: true });
    await rm(join(binaryDir, 'CMakeFiles'), { recursive: true, force: true });
    return true;
}
