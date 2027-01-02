/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// Konjugate's Python (docs/proposals/oneCompilerEveryPlatform.md, Part D and recommendations 17-18): a relocatable CPython 3.14 from
// python-build-standalone, pinned here by SHA-256, trimmed and packed by the release build into every installer, unpacked into the
// data folder the first time a Python program runs; one virtual environment of Konjugate's own beside it, made then, into which
// packages are installed on demand (none is shipped). Which Python runs programs: the one set in Settings › Providers › Python,
// else Konjugate's when this installation carries it, else this computer's on the PATH, as before. The packing, unpacking, checks
// and repair are the shared toolchain machinery's (stage 1); what is here is what is particular to Python.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createPackedToolchain } from './appToolchains.mjs';
import { withLock } from './packedToolchains.mjs';
import { packedFileName, platformKey, pythonPin } from './toolchainPins.mjs';
import { basename, dirname, join } from 'node:path';
import { normalisedPackageName, validPackageName, validVersion } from './pythonPackages.mjs';

export {
    missingModuleOf, normalisedPackageName, normalizePythonPackages, packageForModule, packagesToInstall, pythonSourcesOf, validPackageName,
    withPythonPackages
} from './pythonPackages.mjs';

export const pythonVersion = pythonPin.version;
export const pythonMinor = pythonVersion.split('.').slice(0, 2).join('.');
export const pythonPlatformKey = platformKey;

// Run by the trimmed Python itself, after the trim: what programs and pip need imports, and what was trimmed does not.
export const pythonTrimCheckScript = `
import importlib.util, json, sys
need = ["ssl", "sqlite3", "lzma", "bz2", "zlib", "ctypes", "decimal", "venv", "ensurepip", "json", "hashlib", "_ssl", "pyexpat"]
gone = ["tkinter", "_tkinter", "idlelib", "turtledemo", "test"] + (["_dbm"] if sys.platform.startswith("linux") else [])
missing = [name for name in need if importlib.util.find_spec(name) is None]
present = [name for name in gone if importlib.util.find_spec(name) is not None]
for name in need:
    if name not in missing:
        __import__(name)
print(json.dumps({"version": sys.version.split()[0], "missing": missing, "present": present}))
sys.exit(1 if missing or present else 0)
`;

// The interpreter in an unpacked Python (`python/`) and in a virtual environment made from it.
export function pythonExecutableIn(root, platform = process.platform) {
    return platform === 'win32' ? join(root, 'python.exe') : join(root, 'bin', 'python3');
}
export function environmentExecutable(directory, platform = process.platform) {
    return platform === 'win32' ? join(directory, 'Scripts', 'python.exe') : join(directory, 'bin', 'python3');
}

export function runPython(command, args, { input, signal, timeoutMs = 0, env } = {}) {
    return new Promise((resolve) => {
        let child;
        try {
            child = execFile(command, args, {
                encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, signal, timeout: timeoutMs, windowsHide: true,
                env: { ...process.env, PIP_DISABLE_PIP_VERSION_CHECK: '1', PYTHONUTF8: '1', ...env }
            }, (error, stdout, stderr) => {
                resolve({ code: error ? (typeof error.code === 'number' ? error.code : -1) : 0, stdout: stdout ?? '', stderr: stderr || (error && typeof error.code !== 'number' ? error.message : '') || '' });
            });
        } catch (error) {
            resolve({ code: -1, stdout: '', stderr: error.message });
            return;
        }
        if (input !== undefined) child.stdin.end(input);
        else child.stdin?.end();
    });
}

// Settings › Providers › Python: `use` is '' (automatic), 'konjugate' or 'computer'; a non-empty interpreterPath is "Another…"
// and wins, as an override always has. Answers { interpreter, source, chosen, fallback }: source is 'another', 'konjugate',
// 'computer' or 'none'; fallback names why the choice could not be followed ('konjugateMissing' when this installation carries
// no Python of its own). `computer` answers this computer's Python found on the PATH, or null.
export async function choosePython({ python = {}, konjugate, computer }) {
    const path = (python.interpreterPath ?? '').trim();
    if (path) return { interpreter: path, source: 'another', chosen: true };
    const use = python.use ?? '';
    if (use !== 'computer' && konjugate?.available()) {
        return { interpreter: konjugate.executable(), source: 'konjugate', chosen: use === 'konjugate' };
    }
    const found = await computer();
    const fallback = use === 'konjugate' ? 'konjugateMissing' : undefined;
    if (found) return { interpreter: found, source: 'computer', chosen: use === 'computer', ...(fallback ? { fallback } : {}) };
    // As before: a bare python3 the system may still resolve, so the run's own message says what is missing.
    return { interpreter: 'python3', source: 'none', chosen: false, ...(fallback ? { fallback } : {}) };
}

// Imports a program makes at its top level or anywhere in it (ast, never run), and which of them `interpreter` cannot find
// (importlib.util.find_spec, which imports nothing for a top-level name). Relative imports and the SDK's own `konjugate` are left out.
export const missingModulesScript = `
import ast, importlib.util, json, sys
lines = {}
try:
    tree = ast.parse(sys.stdin.read())
except SyntaxError:
    tree = None
if tree is not None:
    for node in ast.walk(tree):
        found = []
        if isinstance(node, ast.Import):
            found = [alias.name.split(".")[0] for alias in node.names]
        elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
            found = [node.module.split(".")[0]]
        for name in found:
            if name not in ("konjugate", "__future__") and (name not in lines or node.lineno < lines[name]):
                lines[name] = node.lineno
seen = sorted(lines, key=lambda name: (lines[name], name))
missing = []
for name in seen:
    try:
        if importlib.util.find_spec(name) is None:
            missing.append(name)
    except (ImportError, ValueError):
        missing.append(name)
print(json.dumps({"imports": seen, "missing": missing, "lines": lines}))
`;
export async function missingModules(interpreter, sources, { run = runPython, signal } = {}) {
    // Not isolated: a person's own Python finds what its runs find (its user site-packages, PYTHONPATH).
    const result = await run(interpreter, ['-c', missingModulesScript], { input: [].concat(sources).join('\n\n'), signal, timeoutMs: 30000 });
    if (result.code !== 0) return null;
    try {
        const answer = JSON.parse(result.stdout.trim().split('\n').at(-1));
        return { imports: answer.imports ?? [], missing: answer.missing ?? [], lines: answer.lines ?? {} };
    } catch {
        return null;
    }
}

// What pip's `--report` says was installed: [{ name, version, requested }].
export function installedFromReport(text) {
    try {
        const report = JSON.parse(text);
        return (report.install ?? []).map((item) => ({ name: item.metadata?.name, version: item.metadata?.version, requested: Boolean(item.requested) }))
            .filter((item) => item.name);
    } catch {
        return [];
    }
}

// The size of the file pip would download for `name` on this platform, from PyPI's JSON (its dependencies not counted): the
// wheel for this CPython and platform, else a pure-Python wheel, else the source. Null when PyPI cannot be asked.
export function wheelPlatformTags(platformKey = pythonPlatformKey()) {
    return {
        'darwin-arm64': [/macosx_\d+_\d+_(arm64|universal2)/],
        'darwin-x64': [/macosx_\d+_\d+_(x86_64|universal2|intel)/],
        'win32-x64': [/win_amd64/],
        'linux-x64': [/manylinux[^-]*_x86_64/],
        'linux-arm64': [/manylinux[^-]*_aarch64/]
    }[platformKey] ?? [];
}
export async function downloadSize(name, { fetch = globalThis.fetch, platformKey = pythonPlatformKey(), signal } = {}) {
    if (!validPackageName(name)) return null;
    try {
        const response = await fetch(`https://pypi.org/pypi/${encodeURIComponent(name)}/json`, { signal, headers: { Accept: 'application/json' } });
        if (!response.ok) return response.status === 404 ? { found: false } : null;
        const answer = await response.json();
        const files = (answer.urls ?? []).filter((file) => !file.yanked);
        const abi = `cp${pythonMinor.replace('.', '')}`;
        const tags = wheelPlatformTags(platformKey);
        const wheel = files.find((file) => file.packagetype === 'bdist_wheel' && (file.filename.includes(`-${abi}-`) || file.filename.includes('-abi3-')) && tags.some((tag) => tag.test(file.filename)))
            ?? files.find((file) => file.packagetype === 'bdist_wheel' && /-none-any\.whl$/.test(file.filename))
            ?? files.find((file) => file.packagetype === 'sdist');
        return { found: true, version: answer.info?.version ?? null, size: Number.isFinite(wheel?.size) ? wheel.size : null };
    } catch {
        return null;
    }
}

// Konjugate's environment: a virtual environment of the shipped Python in `directory` (the data folder's python/environment),
// made the first time it is needed and made again when the Python it came from has moved (a new pin unpacks elsewhere) or is
// gone. `shipped` is { available(): boolean, ensure(): Promise<root> } from the shared toolchain machinery.
// `onProgress` hears every preparation, as the shared toolchain notice takes it ({ name: 'python', phase, done, total }): the unpacking's
// phases, 'environment' while the environment is made, then 'ready', or 'failed' with the error's code.
// `environmentDirectory`: where the environment is made, when not in `directory` (the strict snap's $SNAP_USER_DATA/python-env).
export function createKonjugatePython({ directory, shipped, run = runPython, platform = process.platform, now = () => new Date(), onProgress: report = () => {}, environmentDirectory = null }) {
    const environment = environmentDirectory ?? join(directory, 'environment');
    const markerPath = join(environment, 'konjugate.json');
    const executable = environmentExecutable(environment, platform);
    let preparing = null;
    let prepared = false;

    const readMarker = async () => {
        try { return JSON.parse(await readFile(markerPath, 'utf8')); } catch { return null; }
    };
    const make = async (onProgress) => {
        const tell = (progress) => { const said = { name: 'python', ...progress }; report(said); onProgress?.(said); };
        try {
            const root = await shipped.ensure({ onProgress: tell });
            const base = pythonExecutableIn(root, platform);
            const isReady = async () => {
                const marker = await readMarker();
                return marker?.base === base && marker.version === pythonVersion && existsSync(executable);
            };
            if (await isReady()) return executable;
            await mkdir(directory, { recursive: true });
            await mkdir(dirname(environment), { recursive: true });
            // One process at a time, the engine's too (engine/src/toolchains.cpp readyPython takes the same lock), looked at again under
            // the lock, and made in a folder of its own put in place whole: no process runs from one half made or has it taken away.
            await withLock(join(dirname(environment), `${basename(environment)}.lock`), async () => {
                if (await isReady()) return;
                tell({ phase: 'environment' });
                for (const entry of await readdir(dirname(environment)).catch(() => [])) {
                    if (entry.startsWith(`${basename(environment)}.partial-`) || entry.startsWith(`${basename(environment)}.old-`)) {
                        await rm(join(dirname(environment), entry), { recursive: true, force: true });
                    }
                }
                const partial = `${environment}.partial-${randomBytes(4).toString('hex')}`;
                const made = await run(base, ['-I', '-m', 'venv', '--without-scm-ignore-files', partial], { timeoutMs: 180000 });
                if (made.code !== 0 || !existsSync(environmentExecutable(partial, platform))) {
                    await rm(partial, { recursive: true, force: true });
                    const error = new Error((made.stderr || made.stdout).trim() || `venv exited with ${made.code}`); // i18n-ignore: shown under a translated title
                    error.code = 'pythonEnvironment';
                    throw error;
                }
                await writeFile(join(partial, 'konjugate.json'), `${JSON.stringify({ base, version: pythonVersion, made: now().toISOString() }, null, 4)}\n`);
                const old = `${environment}.old-${randomBytes(4).toString('hex')}`;
                await rename(environment, old).catch(() => {});
                await rename(partial, environment);
                await rm(old, { recursive: true, force: true });
            });
            tell({ phase: 'ready' });
            return executable;
        } catch (error) {
            tell({ phase: 'failed', code: error?.code ?? 'unknown' });
            throw error;
        }
    };

    const api = {
        directory: environment,
        executable: () => executable,
        available: () => Boolean(shipped?.available()),
        // Whether the environment is there and made from today's Python, without making anything.
        async ready() {
            const marker = await readMarker();
            return Boolean(marker && marker.version === pythonVersion && existsSync(executable) && existsSync(marker.base));
        },
        // Unpacks the Python if needed and makes the environment if needed; answers its interpreter. One at a time.
        // Once ready, it is not asked again in this session: the Python it came from moves only with a new Konjugate.
        prepare({ onProgress } = {}) {
            if (!api.available()) return Promise.resolve(null);
            if (prepared && existsSync(executable)) return Promise.resolve(executable);
            preparing ??= make(onProgress).then((path) => { prepared = true; return path; }).finally(() => { preparing = null; });
            return preparing;
        },
        // What the environment holds, besides pip: [{ name, version }], those a person installed first (not only required by another).
        async installed({ all = false } = {}) {
            if (!await api.ready()) return [];
            const result = await run(executable, ['-I', '-m', 'pip', 'list', '--format=json', ...(all ? [] : ['--not-required']), '--exclude', 'pip'], { timeoutMs: 60000 });
            if (result.code !== 0) return [];
            try { return JSON.parse(result.stdout).map(({ name, version }) => ({ name, version })); } catch { return []; }
        },
        // pip install into the environment, from PyPI (`packages`, names or name==version) or from files (`files`, wheels or source
        // archives, with no index: an offline computer); answers { ok, installed: [{ name, version, requested }], message }.
        async install({ packages = [], files = [], signal, onProgress } = {}) {
            const requested = packages.map(String);
            if (!requested.length && !files.length) return { ok: true, installed: [], message: '' };
            for (const entry of requested) {
                const [name, version] = entry.split('==');
                if (!validPackageName(name) || (version !== undefined && !validVersion(version))) throw new Error(`Not a package name: ${entry}`); // i18n-ignore: checked before
            }
            const python = await api.prepare({ onProgress });
            if (!python) return { ok: false, installed: [], message: 'konjugateMissing' };
            onProgress?.({ phase: 'install' });
            const reportPath = join(directory, `report-${process.pid}-${Date.now()}.json`);
            const offline = files.length ? ['--no-index', ...[...new Set(files.map((file) => dirname(file)))].flatMap((folder) => ['--find-links', folder])] : [];
            const result = await run(python, ['-I', '-m', 'pip', 'install', '--no-input', '--progress-bar', 'off', '--report', reportPath, ...offline, ...requested, ...files],
                { signal, timeoutMs: 30 * 60 * 1000 });
            let installed = [];
            try { installed = installedFromReport(await readFile(reportPath, 'utf8')); } catch { /* none */ }
            await rm(reportPath, { force: true });
            if (result.code !== 0) {
                const lines = `${result.stderr}\n${result.stdout}`.trim().split('\n').filter((line) => line.trim());
                const error = lines.filter((line) => /^ERROR:/.test(line)).at(-1) ?? lines.at(-1) ?? '';
                return { ok: false, installed, message: error.replace(/^ERROR:\s*/, '') };
            }
            // A package already there is in no report: say its version from what the environment holds.
            if (!installed.length) {
                const held = await api.installed({ all: true });
                const names = new Set([...requested.map((entry) => normalisedPackageName(entry.split('==')[0])), ...files.map((file) => normalisedPackageName(basename(file).split('-')[0]))]);
                installed = held.filter((entry) => names.has(normalisedPackageName(entry.name))).map((entry) => ({ ...entry, requested: true }));
            }
            return { ok: true, installed, message: '' };
        },
        async remove(name) {
            if (!validPackageName(name)) throw new Error(`Not a package name: ${name}`); // i18n-ignore: checked before
            if (!await api.ready()) return { ok: true };
            const result = await run(executable, ['-I', '-m', 'pip', 'uninstall', '--yes', name], { timeoutMs: 120000 });
            return { ok: result.code === 0, message: (result.stderr || '').trim().split('\n').at(-1) ?? '' };
        },
        // The environment's size on disk, for Settings.
        async size() {
            let total = 0;
            const walk = async (folder) => {
                let entries;
                try { entries = await readdir(folder, { withFileTypes: true }); } catch { return; }
                for (const entry of entries) {
                    const path = join(folder, entry.name);
                    if (entry.isDirectory()) await walk(path);
                    else if (entry.isFile()) total += (await stat(path).catch(() => ({ size: 0 }))).size;
                }
            };
            await walk(environment);
            return total;
        }
    };
    return api;
}

// The Python this installation carries: { available(), ensure({ onProgress }) → its unpacked folder (bin/python3, or python.exe) }.
// The packed archive and its descriptor in the toolchains folder (src/appToolchains.mjs: the app's resources, or out/packageResources
// in a checkout), made ready in the data folder by the shared machinery (checked, unpacked, verified, repaired from the release's
// assets when damaged). Its own 'ready' is not passed on: Konjugate's environment is still to be made then. KONJUGATE_PYTHON_HOME
// (an unpacked python/ folder) stands in for it in a checkout and in tests.
export const pythonDescriptorFile = (key = platformKey()) => `${packedFileName(pythonPin, key)}.json`;
// `unpackedDirectory`: the strict snap's Python, unpacked in the snap and used in place (src/snapEnvironment.mjs).
export function shippedPython({ resourcesDirectory, dataDirectory, appVersion = null, fetchImpl, env = process.env, platformKey: key = platformKey(), create = createPackedToolchain, unpackedDirectory = null }) {
    const home = env.KONJUGATE_PYTHON_HOME ?? unpackedDirectory;
    let listener = null;
    const toolchain = home ? null : create({
        pin: pythonPin, resourcesDirectory, dataDirectory, appVersion, fetchImpl, platform: key,
        onProgress: (progress) => { if (progress.phase !== 'ready') listener?.(progress); }
    });
    return {
        available: () => (home ? existsSync(pythonExecutableIn(home)) : Boolean(resourcesDirectory && existsSync(join(resourcesDirectory, pythonDescriptorFile(key))))),
        async ensure({ onProgress } = {}) {
            if (home) return home;
            listener = onProgress ?? null;
            try {
                return (await toolchain.prepare()).directory;
            } finally {
                listener = null;
            }
        }
    };
}
