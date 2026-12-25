// Copyright © 2026 Zenin Easa Panthakkalakath

import { execFileSync, spawn } from 'node:child_process';
import { access, mkdir, readFile, rm } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withRetries } from './downloadRetry.mjs';

export const vcpkgCommit = 'eaca4a577b6b678c6e10252754b6988a61746c19';
export const rootDirectory = join(dirname(fileURLToPath(import.meta.url)), '..');
export const vcpkgDirectory = join(rootDirectory, '.tools', 'vcpkg');

// Pinned like vcpkgCommit above, for the same reason: a reproducible toolchain version rather
// than whatever "latest" happens to resolve to on a given day. Only needed for the web build (see
// docs/proposals/webEdition.md) -- ordinary desktop development never touches this.
export const emsdkVersion = '6.0.9';
export const emsdkDirectory = join(rootDirectory, '.tools', 'emsdk');

import { existsSync } from 'node:fs';

if (process.platform === 'win32') {
    const vsSearchDirs = [
        'C:\\Program Files\\Microsoft Visual Studio\\18\\Community\\Common7\\IDE\\CommonExtensions\\Microsoft\\CMake\\CMake\\bin',
        'C:\\Program Files\\Microsoft Visual Studio\\18\\Community\\VC\\Tools\\MSVC\\14.51.36231\\bin\\Hostx64\\x64',
        'C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\Common7\\IDE\\CommonExtensions\\Microsoft\\CMake\\CMake\\bin',
        'C:\\Program Files\\Microsoft Visual Studio\\2022\\Community\\Common7\\IDE\\CommonExtensions\\Microsoft\\CMake\\CMake\\bin'
    ];
    for (const dir of vsSearchDirs) {
        if (existsSync(dir) && !process.env.PATH?.includes(dir)) {
            process.env.PATH = `${dir};${process.env.PATH ?? ''}`;
        }
    }

    const keepVars = ['SystemRoot', 'SYSTEMROOT', 'SystemDrive', 'TEMP', 'TMP', 'PATH'];
    for (const envVar of ['VCPKG_KEEP_ENV_VARS', 'VCPKG_ENV_PASSTHROUGH_UNTRACKED']) {
        const current = process.env[envVar] ? process.env[envVar].split(';') : [];
        for (const v of keepVars) {
            if (!current.includes(v)) {
                current.push(v);
            }
        }
        process.env[envVar] = current.join(';');
    }
} else if (process.platform === 'darwin') {
    process.env.MACOSX_DEPLOYMENT_TARGET ??= '15.0'; // The oldest macOS Konjugate supports.
}

// emsdk (the web build's only consumer of this) requires Python 3.10+, but macOS ships an older
// stub at /usr/bin/python3 (Xcode Command Line Tools, frozen at 3.9.x for a long time) that sits
// earlier on PATH than a newer Homebrew install at /opt/homebrew/bin or /usr/local/bin (Intel) --
// confirmed directly on a real machine: PATH listed /usr/bin before /opt/homebrew/bin, so the
// stub always won even with a perfectly good 3.14 installed. Same shape as this file's own
// Windows vsSearchDirs block above: search known install locations and prepend one that
// satisfies the requirement, rather than touching the user's actual shell configuration.
export function ensurePython310OrNewerOnPath() {
    if (process.platform === 'win32') return;
    const parseMinor = (versionOutput) => {
        const match = versionOutput.match(/Python (\d+)\.(\d+)/);
        return match ? { major: Number(match[1]), minor: Number(match[2]) } : null;
    };
    const satisfies = (version) => version && (version.major > 3 || (version.major === 3 && version.minor >= 10));

    const currentVersion = (() => {
        try {
            return parseMinor(execFileSync('python3', ['--version'], { encoding: 'utf8' }));
        } catch {
            return null;
        }
    })();
    if (satisfies(currentVersion)) return;

    const candidateDirs = ['/opt/homebrew/bin', '/usr/local/bin'];
    for (const dir of candidateDirs) {
        const candidate = join(dir, 'python3');
        if (!existsSync(candidate)) continue;
        try {
            if (satisfies(parseMinor(execFileSync(candidate, ['--version'], { encoding: 'utf8' })))) {
                process.env.PATH = `${dir}:${process.env.PATH ?? ''}`;
                return;
            }
        } catch {
            // Not a usable interpreter -- keep searching the remaining candidates.
        }
    }
    throw new Error(
        'The web build needs Python 3.10 or newer. macOS\'s bundled /usr/bin/python3 (Xcode Command Line ' +
        'Tools) is often older than that -- install a newer one (e.g. `brew install python3`) and retry.'
    );
}

export function run(command, args, options = {}) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { stdio: 'inherit', ...options });
        child.once('error', (error) => reject(new Error(`Could not run ${command}: ${error.message}`)));
        child.once('close', (code) => {
            if (code === 0) resolve();
            else reject(Object.assign(new Error(`${command} exited with code ${code}.`), { exitCode: code }));
        });
    });
}

// A command that downloads, tried again when it fails. Only one that ran and failed is run again: one that could not be started, or
// was stopped by a signal, would only end the same way.
export function runDownload(command, args, options = {}, retryOptions = {}) {
    return withRetries(() => run(command, args, options), { ...retryOptions, worthRetrying: (error) => Number.isInteger(error.exitCode) });
}

// Whether the log of a failed vcpkg install ends in a download it gave up on, which another try may get. vcpkg does not retry a host
// name that does not resolve ("Not a transient network error"). A missing file or a wrong checksum will not change, and a package
// that does not compile is not a download.
export function vcpkgDownloadFailed(log) {
    return /won't retry download from/.test(log) &&
        /curl operation failed with (?:error code \d+|response code (?:408|429|5\d\d)\b)|failed: status code (?:408|429|5\d\d)\b/.test(log);
}

// Configures the engine. Doing so has vcpkg download and build the dependencies, so a download that fails is tried again; the packages
// already installed are kept. vcpkg.cmake writes the log once vcpkg has ended, so it is removed first, or an old one could be read.
// The presets built by Zig (development, development-no-metis) first get the pinned Zig and its environment (scripts/engineZig.mjs),
// which the build that follows inherits too, and lose a CMake cache another compiler left in their folder.
export const zigPresets = new Set(['development', 'development-no-metis']);

// `binaryDir`: a folder of the caller's in place of the preset's (CodeQL's job builds outside the repository).
export async function configureEngine(preset, { configure, logPath, binaryDir: chosenFolder = null, ...retryOptions } = {}) {
    const presets = JSON.parse(await readFile(join(rootDirectory, 'engine', 'CMakePresets.json'), 'utf8'));
    const { binaryDir } = presets.configurePresets.find(({ name }) => name === preset);
    const buildFolder = chosenFolder ?? binaryDir.replace('${sourceDir}', join(rootDirectory, 'engine'));
    let extraArguments = [];
    if (!configure && zigPresets.has(preset)) {
        const { forgetOtherCompiler, useEngineZig } = await import('./engineZig.mjs');
        extraArguments = await useEngineZig();
        if (await forgetOtherCompiler(buildFolder)) console.log(`${buildFolder} was configured by another compiler; configuring it again for Zig.`);
    }
    if (chosenFolder) extraArguments = [...extraArguments, '-B', chosenFolder];
    configure ??= () => run('cmake', ['--preset', preset, ...extraArguments], { cwd: join(rootDirectory, 'engine') });
    logPath ??= join(buildFolder, 'vcpkg-manifest-install.log');
    return withRetries(async () => {
        await rm(logPath, { force: true });
        return configure();
    }, { ...retryOptions, worthRetrying: async () => vcpkgDownloadFailed(await readFile(logPath, 'utf8').catch(() => '')) });
}

// cmake --build runs one compile at a time under the Makefile generator unless told otherwise. CMAKE_BUILD_PARALLEL_LEVEL, if set,
// still wins; a bare --parallel would ask make for unlimited jobs, so give the core count.
export function buildParallelArguments() {
    return ['--parallel', process.env.CMAKE_BUILD_PARALLEL_LEVEL || String(availableParallelism())];
}

export async function commandExists(command) {
    try {
        const locator = process.platform === 'win32' ? 'where.exe' : 'which';
        await run(locator, [command], { stdio: 'ignore' });
        return true;
    } catch {
        return false;
    }
}

export async function pathExists(path) {
    try {
        await access(path);
        return true;
    } catch {
        return false;
    }
}

export function executablePath(name) {
    return join(vcpkgDirectory, process.platform === 'win32' ? `${name}.exe` : name);
}

// What a failed clone leaves would stop the next one, but a directory that was already there is not ours to remove.
export async function cloneRepository(args, directory, retryOptions = {}) {
    const directoryExisted = await pathExists(directory);
    await runDownload('git', ['clone', ...args, directory], {}, {
        ...retryOptions,
        beforeRetry: async () => {
            if (!directoryExisted) await rm(directory, { recursive: true, force: true });
        }
    });
}

// Shared by both scripts/setupDevelopment.mjs (desktop) and scripts/setupWebBuild.mjs (web) --
// the wasm32-emscripten/web-threads CMake presets pull the exact same portable C++ dependencies
// (Eigen, Boost.PropertyTree, METIS, ...) through vcpkg that the native desktop preset does, just
// cross-compiled, so a web-only setup needs vcpkg bootstrapped too. This was missing from the web
// path entirely until a real CI run of a version-tag-triggered web-edition deploy surfaced it --
// `npm run build:web` on a runner that had only ever run `npm run setup:web` failed with exactly
// the "development dependencies are not configured" error this function exists to prevent; every
// local machine that happened to work already had vcpkg from an earlier desktop `npm run setup`.
// Deliberately excludes setupDevelopment.mjs's own native-compiler check and
// `cmake --preset development` configure step -- neither has anything to do with vcpkg itself,
// and the web build needs neither a native C++ compiler nor the desktop CMake preset configured.
export async function ensureVcpkgBootstrapped() {
    let isPartialClone = false;
    if (await pathExists(join(vcpkgDirectory, '.git'))) {
        try {
            await run('git', ['config', '--get', 'remote.origin.promisor'], { cwd: vcpkgDirectory, stdio: 'ignore' });
            isPartialClone = true;
        } catch {
            isPartialClone = false;
        }
    }
    if (isPartialClone) {
        console.log('Re-cloning vcpkg fully to avoid Windows network subprocess issues...');
        await rm(vcpkgDirectory, { recursive: true, force: true });
    }

    if (!await pathExists(join(vcpkgDirectory, '.git'))) {
        await mkdir(join(rootDirectory, '.tools'), { recursive: true });
        await cloneRepository(['--no-checkout', 'https://github.com/microsoft/vcpkg.git'], vcpkgDirectory);
    }

    let hasPinnedCommit = true;
    try {
        await run('git', ['cat-file', '-e', `${vcpkgCommit}^{commit}`], { cwd: vcpkgDirectory, stdio: 'ignore' });
    } catch {
        hasPinnedCommit = false;
    }
    if (!hasPinnedCommit) {
        await runDownload('git', ['fetch', '--depth', '1', 'origin', vcpkgCommit], { cwd: vcpkgDirectory });
    }
    await run('git', ['checkout', '--detach', vcpkgCommit], { cwd: vcpkgDirectory });

    if (!await pathExists(executablePath('vcpkg'))) {
        const bootstrap = process.platform === 'win32' ? 'bootstrap-vcpkg.bat' : './bootstrap-vcpkg.sh';
        const shell = process.platform === 'win32' ? 'cmd.exe' : bootstrap;
        const args = process.platform === 'win32' ? ['/d', '/s', '/c', bootstrap, '-disableMetrics'] : ['-disableMetrics'];
        await runDownload(shell, args, { cwd: vcpkgDirectory });
    }
}
