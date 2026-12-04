/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Konjugate's Python (docs/proposals/oneCompilerEveryPlatform.md, Part D and recommendations 17-18): a relocatable CPython 3.14 from
// python-build-standalone, pinned here by SHA-256, trimmed and packed by the release build into every installer, unpacked into the
// data folder the first time a Python program runs; one virtual environment of Konjugate's own beside it, made then, into which
// packages are installed on demand (none is shipped). Which Python runs programs: the one set in Settings › Providers › Python,
// else Konjugate's when this installation carries it, else this computer's on the PATH, as before. The packing, unpacking, checks
// and repair are the shared toolchain machinery's (stage 1); what is here is what is particular to Python.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { normalisedPackageName, validPackageName, validVersion } from './pythonPackages.mjs';

export {
    missingModuleOf, normalisedPackageName, normalizePythonPackages, packageForModule, packagesToInstall, pythonSourcesOf, validPackageName,
    withPythonPackages
} from './pythonPackages.mjs';

export const pythonStandaloneRelease = '20261201';
export const pythonVersion = '3.14.10';
export const pythonMinor = '3.14';

// Per platform (`${process.platform}-${process.arch}`): python-build-standalone's install_only_stripped archive for it, its size and
// its SHA-256 from that release's SHA256SUMS (4 December 2026). The release build checks the download against this before trimming.
export const pythonPins = Object.freeze({
    'darwin-arm64': { triple: 'aarch64-apple-darwin', size: 26931442, sha256: '3106ec6408d5b9ebbb759ca09a1206e5191223d571af57de5fb34fe8c30fa703' },
    'darwin-x64': { triple: 'x86_64-apple-darwin', size: 27072869, sha256: '644e71fbc22f61118444e0efaa3a20ef1d427c4ebe345916acded7f02f44d8ad' },
    'win32-x64': { triple: 'x86_64-pc-windows-msvc', size: 23711089, sha256: '9da2532eff1a9e6615487c342e62dfc023ade01e7c1d55e87ad68b2a034599d3' },
    'linux-x64': { triple: 'x86_64-unknown-linux-gnu', size: 36872459, sha256: '5fb0ad8fb10728de5e0edc7d70b816263cbeed6760cea9d0bcd9846fd2039589' },
    'linux-arm64': { triple: 'aarch64-unknown-linux-gnu', size: 30820528, sha256: 'c621a9b25eeca6cd6f5d0d7c5b555c3a5d6035703986b0e14625cc181e83a34c' }
});

export const pythonPlatformKey = (platform = process.platform, arch = process.arch) => `${platform}-${arch}`;

export function pythonArchiveName(platformKey) {
    const pin = pythonPins[platformKey];
    if (!pin) return null;
    return `cpython-${pythonVersion}+${pythonStandaloneRelease}-${pin.triple}-install_only_stripped.tar.gz`;
}

export function pythonArchiveUrl(platformKey) {
    const name = pythonArchiveName(platformKey);
    return name ? `https://github.com/astral-sh/python-build-standalone/releases/download/${pythonStandaloneRelease}/${encodeURIComponent(name)}` : null;
}

// What the trim removes, relative to the archive's `python/` folder, `*` matching within one name: Tcl/Tk and tkinter, IDLE,
// turtledemo, the test suites, the man pages, and on Linux the `_dbm` module, which links Berkeley DB (Sleepycat licence: whoever
// distributes software using it must offer that software's source). pip, ensurepip, venv and the C headers stay, so packages install.
export function pythonTrimPaths(platformKey) {
    const windows = platformKey.startsWith('win32');
    if (windows) {
        return [
            'Lib/test', 'Lib/idlelib', 'Lib/tkinter', 'Lib/turtledemo', 'Lib/turtle.py', 'Lib/__phello__',
            'tcl', 'DLLs/_tkinter.pyd', 'DLLs/tcl*.dll', 'DLLs/tk*.dll', 'DLLs/zlib*tcl*', 'DLLs/_test*.pyd', 'DLLs/xxlimited*.pyd',
            'Scripts/idle*', 'Lib/site-packages/*/tests'
        ];
    }
    const library = `lib/python${pythonMinor}`;
    return [
        `${library}/test`, `${library}/idlelib`, `${library}/tkinter`, `${library}/turtledemo`, `${library}/turtle.py`, `${library}/__phello__`,
        `${library}/lib-dynload/_tkinter*`, `${library}/lib-dynload/_test*`, `${library}/lib-dynload/xxlimited*`, `${library}/lib-dynload/_xxtestfuzz*`,
        ...(platformKey.startsWith('linux') ? [`${library}/lib-dynload/_dbm*`] : []),
        'lib/tcl*', 'lib/tk*', 'lib/itcl*', 'lib/thread*', 'lib/Tix*', 'lib/libtcl*', 'lib/libtk*', 'lib/pkgconfig/tcl*', 'lib/pkgconfig/tk*',
        'include/tcl*', 'include/tk*', 'include/X11',
        'share/man', 'bin/idle*'
    ];
}

function patternExpression(pattern) {
    return new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')}$`);
}

// Removes pythonTrimPaths(platformKey) from `root` (the unpacked `python/` folder); answers the relative paths removed.
export async function trimPython(root, platformKey) {
    const removed = [];
    for (const pattern of pythonTrimPaths(platformKey)) {
        const parts = pattern.split('/');
        let candidates = [''];
        for (const [index, part] of parts.entries()) {
            const next = [];
            for (const parent of candidates) {
                if (!part.includes('*')) {
                    const path = parent ? `${parent}/${part}` : part;
                    if (existsSync(join(root, path))) next.push(path);
                    continue;
                }
                let names;
                try { names = await readdir(join(root, parent)); } catch { continue; }
                const expression = patternExpression(part);
                for (const name of names) if (expression.test(name)) next.push(parent ? `${parent}/${name}` : name);
            }
            candidates = next;
            if (index === parts.length - 1) {
                for (const path of candidates) {
                    await rm(join(root, path), { recursive: true, force: true });
                    removed.push(path);
                }
            }
        }
    }
    return removed;
}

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
export function createKonjugatePython({ directory, shipped, run = runPython, platform = process.platform, now = () => new Date() }) {
    const environment = join(directory, 'environment');
    const markerPath = join(environment, 'konjugate.json');
    const executable = environmentExecutable(environment, platform);
    let preparing = null;
    let prepared = false;

    const readMarker = async () => {
        try { return JSON.parse(await readFile(markerPath, 'utf8')); } catch { return null; }
    };
    const make = async (onProgress) => {
        const root = await shipped.ensure({ onProgress });
        const base = pythonExecutableIn(root, platform);
        const marker = await readMarker();
        if (marker?.base === base && marker.version === pythonVersion && existsSync(executable)) return executable;
        onProgress?.({ phase: 'environment' });
        await rm(environment, { recursive: true, force: true });
        await mkdir(directory, { recursive: true });
        const made = await run(base, ['-I', '-m', 'venv', '--without-scm-ignore-files', environment], { timeoutMs: 180000 });
        if (made.code !== 0 || !existsSync(executable)) {
            await rm(environment, { recursive: true, force: true });
            const error = new Error((made.stderr || made.stdout).trim() || `venv exited with ${made.code}`); // i18n-ignore: shown under a translated title
            error.code = 'pythonEnvironment';
            throw error;
        }
        await writeFile(markerPath, `${JSON.stringify({ base, version: pythonVersion, made: now().toISOString() }, null, 4)}\n`);
        return executable;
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

// The packed archive's name in an installer's resources/toolchains/ folder (the release build writes it there, stage 6).
export const pythonPackedName = (platformKey = pythonPlatformKey()) => `python-${pythonVersion}-${platformKey}.tar.xz`;

// The Python this installation carries: { available(), ensure({ onProgress }) → the unpacked `python/` folder }. KONJUGATE_PYTHON_HOME
// (an unpacked python/ folder) stands in for it in a checkout and in tests; otherwise the packed archive in the app's resources,
// unpacked, checked and repaired by the shared toolchain machinery (`ensureToolchain`, stage 1), none without it.
export function shippedPython({ resourcesPath, packaged, env = process.env, platformKey = pythonPlatformKey(), ensureToolchain = null, dataDirectory = null }) {
    const home = env.KONJUGATE_PYTHON_HOME;
    const archive = resourcesPath ? join(resourcesPath, 'toolchains', pythonPackedName(platformKey)) : null;
    return {
        available: () => (home ? existsSync(pythonExecutableIn(home)) : Boolean(ensureToolchain && packaged && archive && existsSync(archive))),
        async ensure({ onProgress } = {}) {
            if (home) return home;
            const unpacked = await ensureToolchain({ name: 'python', version: pythonVersion, platformKey, archive, dataDirectory, onProgress });
            return unpacked.entry ?? join(unpacked.root, 'python');
        }
    };
}
