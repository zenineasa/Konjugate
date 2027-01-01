/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// The host side of launcher add-ons (docs/proposals/launcherAddons.md): a guided starting window that
// can ask the host to run one of its declared importers, run one of its declared scenarios, open the
// result in the canvas, and export it with a provenance manifest. The window never sees a file path,
// a file's contents, or the model: it names declared ids, and this module does the work.

import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { windowShowOption } from './drivenWindows.mjs';
import { startEngineRun } from './engineAdapter.mjs';
import { encodeProjectFile } from './projectFile.mjs';
import { openResult } from './resultFile.mjs';
import { addonCacheDirectory, createAddonCache, maximumAgeDaysLimit } from './addonCache.mjs';
import { addonFilesDirectory, createFileStore } from './addonFileStore.mjs';
import { keepAddonData, requestAddonData } from './projectAddonData.mjs';
import { applyOverrides, baselineRunTime, checkForkTime, checkRunLength, composeBranchSamples, ensureBaseline, extractSeries, resolveInterventions, resultsToCsv, runManifest } from './launcherRuns.mjs';
import { binaryChoice, maximumBinaryInputBytes, maximumBinaryTotalBytes, storedFileKinds } from './launcherFiles.mjs';
import { attachAddonData, buildSessionEntry, sessionInputs as sessionInputsWith } from './launcherSession.mjs';
import { formatList, LocalizedError, localizedMessage, t } from './i18n.mjs';
import { addressAllowed, checkAddress, checkedDerived, checkedImporterResult, checkedProgress, decodeText, fetchTimeoutMilliseconds, folderPathMatcher, importedComponentFileName, importerInputs, importerSamples, maximumFetchBytes, maximumFetchedTextBytes, maximumInputBytes, maximumOptionsBytes, safeFileName } from './launcherImport.mjs';
// Re-exported so what imported them from here still can.
export { addressAllowed, checkedDerived, checkedProgress, decodeText, importerInputs, safeFileName };
export { resultsToCsv };
export { applyOverrides, baselineRunTime, checkForkTime, checkRunLength, composeBranchSamples, ensureBaseline, extractSeries, resolveInterventions };

export { binaryChoice, maximumBinaryInputBytes, maximumBinaryTotalBytes, storedFileKinds };
// Long enough for an importer that builds a large region (routing every lane over a city's roads takes tens of seconds,
// more on a busy machine); short enough that one that hangs is still stopped.
const importerTimeoutMilliseconds = 120000;
// A launcher's session, kept with the project: its window's own state, and the input files it was built from.
const addonDataRequestMilliseconds = 5000;
const maximumRedirects = 3;

export const sha256 = (data) => createHash('sha256').update(data).digest('hex');


// ---- fetching ---------------------------------------------------------------------------------------------

// One HTTPS GET, only to a host the manifest lists, following at most a few redirects and only to listed hosts,
// with a size limit and a time limit. Returns the bytes; throws a message a user can act on.
export async function fetchAllowed({ url, hosts, fetchImpl = globalThis.fetch, userAgent = 'Konjugate' /* i18n-ignore: a user agent sent to a server, not shown */ }) {
    const allowed = new Set(hosts.map((host) => host.toLowerCase()));
    let current;
    try { current = new URL(url); } catch { throw new LocalizedError('launcher.fetch.notAddress'); }
    for (let hop = 0; hop <= maximumRedirects; hop += 1) {
        checkAddress(current, allowed);
        let response;
        try {
            response = await fetchImpl(current.href, { redirect: 'manual', headers: { 'User-Agent': userAgent, Accept: '*/*' }, signal: AbortSignal.timeout(fetchTimeoutMilliseconds) });
        } catch (error) {
            throw error.name === 'TimeoutError' ? new LocalizedError('launcher.download.noAnswer', { host: current.hostname, seconds: fetchTimeoutMilliseconds / 1000 }) : new LocalizedError('launcher.download.unreachable', { host: current.hostname });
        }
        if ([301, 302, 303, 307, 308].includes(response.status)) {
            const location = response.headers.get('location');
            if (!location) throw new LocalizedError('launcher.download.redirectNowhere', { host: current.hostname });
            current = new URL(location, current);
            continue;
        }
        if (!response.ok) throw new LocalizedError('launcher.fetch.answered', { host: current.hostname, status: response.status });
        const declared = Number(response.headers.get('content-length'));
        if (declared > maximumFetchBytes) throw new LocalizedError('launcher.fetch.tooLarge');
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.length > maximumFetchBytes) throw new LocalizedError('launcher.fetch.tooLarge');
        return bytes;
    }
    throw new LocalizedError('launcher.fetch.tooManyRedirects');
}



// ---- importers --------------------------------------------------------------------------------------


// Runs a declared importer over the given files ([{ role, name, text }]) in a worker thread with a time
// limit, and checks the shape of what comes back before anyone uses it.
// A file of a binary role comes as { role, name, data } (a Uint8Array, handed over to the worker, not copied): an
// importer given one gets more time and memory, by its size.
// `onProgress` hears what the importer says of its progress (helpers.progress): { done, total, message }, checked.
// `suite`: the suite the launcher came with, whose plugin its model may use (launcherImport.mjs importedProgramProblem).
export function runImporter({ addonDirectory, importer, files, options = {}, timeoutMilliseconds = null, onProgress = null, suite = null }) {
    const binaryBytes = files.reduce((total, file) => total + (file.data?.byteLength ?? 0), 0);
    timeoutMilliseconds ??= importerTimeoutMilliseconds + Math.ceil(binaryBytes / (1024 * 1024)) * 500;
    return new Promise((resolvePromise, reject) => {
        const worker = new Worker(new URL('./importerWorker.mjs', import.meta.url), {
            workerData: { entry: importer.entry, packageRoot: addonDirectory, files, options },
            transferList: files.filter((file) => file.data).map((file) => file.data.buffer),
            resourceLimits: { maxOldGenerationSizeMb: binaryBytes ? 1536 : 512 }
        });
        // The importer's time is counted from when its thread is running, not from when it was asked for: on a busy machine a worker
        // can take over a second just to start, which is the machine's time, not the importer's.
        let timer = null;
        let settled = false;
        worker.once('online', () => {
            if (settled) return;
            timer = setTimeout(() => {
                worker.terminate();
                reject(new LocalizedError('webAddons.importerTimeout', { seconds: timeoutMilliseconds / 1000 }));
            }, timeoutMilliseconds);
        });
        worker.on('message', (message) => {
            // Progress, while it works: passed on, checked, and never taken for the result.
            if (message?.progress) {
                const progress = checkedProgress(message.progress);
                if (progress && onProgress) onProgress(progress);
                return;
            }
            settled = true;
            clearTimeout(timer);
            worker.terminate();
            if (!message.ok) return reject(new LocalizedError('webAddons.importerFailed', { reason: message.message }));
            try {
                resolvePromise(checkedImporterResult(importer, message.result, { suite }));
            } catch (error) {
                reject(error);
            }
        });
        worker.once('error', (error) => { settled = true; clearTimeout(timer); reject(new LocalizedError('webAddons.importerFailed', { reason: error.message })); });
    });
}

// A folder role's files (`folder: true`, with `requires: ["folderInputs"]`): every file under `folder` whose path inside it, with forward
// slashes, matches the role's include patterns, read as text, the deepest eight folders down and symbolic links followed. At most
// maximumFolderFiles files of maximumInputBytes each and maximumFolderBytes together, so a case folder with gigabytes of results in it
// reads only what was asked for, and a pattern that would read too much says so. Each entry carries the folder's path, which the
// importer may write into the model (a plugin node's folder setting).
export const maximumFolderFiles = 400;
export const maximumFolderBytes = 64 * 1024 * 1024;
export async function readFolderRole(folder, file) {
    const matches = folderPathMatcher(file.include);
    const found = [];
    let total = 0;
    const walk = async (directory, depth) => {
        for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
            const path = join(directory, entry.name);
            const inside = relative(folder, path).split(sep).join('/');
            const kind = entry.isSymbolicLink() ? await stat(path).catch(() => null) : entry;
            if (!kind) continue;
            if (kind.isDirectory()) {
                if (depth < 8) await walk(path, depth + 1);
                continue;
            }
            if (!kind.isFile() || !matches(inside)) continue;
            // Refused by its size before any of it is read, so a gigabyte file is never loaded only to be refused; checked again after
            // reading, for a file that grew in between.
            const tooLarge = (size) => size > maximumInputBytes;
            const tooMuch = (size) => found.length >= maximumFolderFiles || total + size > maximumFolderBytes;
            const refuse = (size) => {
                if (tooLarge(size)) throw new LocalizedError('launcher.file.tooLarge', { file: inside, size: maximumInputBytes / 1024 / 1024 });
                if (tooMuch(size)) throw new LocalizedError('launcher.folder.tooMuch', { folder: basename(folder), files: maximumFolderFiles, size: maximumFolderBytes / 1024 / 1024 });
            };
            refuse((kind.size ?? (await stat(path)).size));
            const bytes = await readFile(path);
            refuse(bytes.length);
            total += bytes.length;
            found.push({ role: file.role, name: inside, folder, path, ...decodeText(bytes), sha256: sha256(bytes), bytes: bytes.length, sample: false });
        }
    };
    await walk(folder, 0);
    if (!found.length) throw new LocalizedError('launcher.folder.nothingMatched', { folder: basename(folder), patterns: file.include.join(', ') });
    return found.sort((first, second) => first.name.localeCompare(second.name));
}

// Why a chosen file could not be read, in words a user can act on: gone, not allowed (macOS keeps Desktop, Documents
// and Downloads private until the user allows an app in), or another reason, named.
export function unreadableFile(name, error) {
    if (error?.code === 'ENOENT') return t('launcher.file.gone', { file: name });
    if (error?.code === 'EACCES' || error?.code === 'EPERM') {
        return t('launcher.file.notAllowed', { file: name, platform: process.platform === 'darwin' ? 'mac' : 'other' });
    }
    return t('launcher.file.unreadable', { file: name, reason: error?.code ?? error?.message ?? t('launcher.file.unknownReason') });
}



export { attachAddonData, buildSessionEntry };
export const sessionInputs = (entry, importers) => sessionInputsWith(entry, importers, sha256);

// ---- scenarios --------------------------------------------------------------------------------------


// The record that lets a result be reproduced and explained (runManifest, launcherRuns.mjs), with the model's hash taken here.
export const buildRunManifest = (details) => runManifest({ ...details, modelSha256: sha256(details.contentText) });

async function runToCompletion(content, config, engineOptions, prepare) {
    const execution = await startEngineRun(content, config, engineOptions, { retainResult: true });
    if (!execution.available) throw new LocalizedError('launcher.engineUnavailable');
    if (prepare) await prepare(execution);
    const result = await execution.completion;
    return { result, resultPath: execution.resultPath, cleanup: execution.cleanup };
}


// The baseline's checkpoint nearest the fork, read from its result file alone (src/indexedResultReader.mjs, the same nearest as
// nearestCheckpoint) rather than from every checkpoint decoded, which is most of a result's memory (docs/proposals/largerProjects.md,
// recommendation 14). A baseline without its file is refused: a decoded result keeps only its last checkpoint (decodeResultFile's
// default), so a fork from it would quietly start at the run's end instead of the time asked for.
async function baselineCheckpoint(baseline, forkAt) {
    if (!baseline.resultPath) throw new Error('A scenario fork needs its baseline\'s result file: pass resultPath (the run\'s execution.resultPath) with the baseline.'); // i18n-ignore: for the add-on's author (docs/proposals/i18n.md: author-facing messages stay English)
    const reader = await openResult(baseline.resultPath);
    try {
        return await reader.readCheckpoint(forkAt);
    } finally {
        await reader.close();
    }
}

// Runs the model once as a baseline (cached by the caller) and once forked from it at the scenario's
// time with its interventions applied: the same fork the canvas makes, headless. The child is started
// paused so every change is in place before its first step (the engine drains queued control commands
// before integrating step 0), exactly as the canvas orders it.
export async function runScenarioBranches({ content, config, scenario, interventions, baseline, engineOptions }) {
    const checkpoint = await baselineCheckpoint(baseline, scenario.forkAt);
    // `startPaused` holds the child before its first step, which a pause command sent after the start cannot promise: a fast run
    // can be over before the command is read, and its changes would then be lost. The command stays for an engine that does not
    // know the setting.
    const child = await runToCompletion(content, { ...config, targetTime: scenario.runTime, startCheckpoint: structuredClone(checkpoint), startPaused: true }, engineOptions, async (execution) => {
        await execution.setExecutionState('paused');
        for (const change of interventions) {
            // A path of values is followed as a piecewise schedule, its times counted from the fork; a change with a
            // duration is a pulse that returns to the parameter's base value when it ends.
            const schedule = change.samples
                ? { mode: 'piecewise', samples: change.samples.map((sample) => ({ time: checkpoint.time + sample.time, value: sample.value })), baseValue: change.baseValue ?? 0 }
                : change.duration > 0
                ? { mode: 'pulse', startTime: checkpoint.time + change.at, duration: change.duration, targetValue: change.value, baseValue: change.baseValue ?? 0 }
                : { mode: 'step', startTime: checkpoint.time + change.at, targetValue: change.value };
            await execution.scheduleParameterValue(change.sharedParameterId, schedule);
        }
        await execution.setExecutionState('running');
    });
    return { forkTime: checkpoint.time, child };
}

// ---- window and IPC ---------------------------------------------------------------------------------

// Whether the Python that runs inline providers (the one set under Settings › Providers, or found on the PATH) can
// import the modules a launcher's providers need, so a window can say what is missing before a run fails on it. Each
// module is imported for real, so a module that is installed but broken (built for another Python) counts as missing.
// Runs in the temporary directory, so nothing in the current directory is imported in place of a module.
export const maximumPythonModules = 8;
const pythonModuleCheck = [
    'import importlib, json, sys',
    'answer = {"version": sys.version.split()[0], "executable": sys.executable, "modules": {}}',
    'for name in sys.argv[1:]:',
    '    try:',
    '        module = importlib.import_module(name)',
    '        answer["modules"][name] = {"found": True, "version": str(getattr(module, "__version__", "")) or None}',
    '    except Exception as error:',
    '        answer["modules"][name] = {"found": False, "error": f"{type(error).__name__}: {error}"}',
    'print(json.dumps(answer))'
].join('\n');

export function runPythonProcess(interpreter, args, { timeoutMs = 60000 } = {}) {
    return new Promise((resolve) => {
        let child;
        try {
            child = spawn(interpreter, args, { cwd: tmpdir(), stdio: ['ignore', 'pipe', 'pipe'] });
        } catch (error) {
            resolve({ code: -1, stdout: '', stderr: error.message });
            return;
        }
        let stdout = '';
        let stderr = '';
        const timer = setTimeout(() => { child.kill(); stderr += `\nNo answer within ${timeoutMs / 1000} s.`; }, timeoutMs);
        child.stdout.on('data', (chunk) => { stdout += chunk; });
        child.stderr.on('data', (chunk) => { stderr += chunk; });
        child.on('error', (error) => { clearTimeout(timer); resolve({ code: -1, stdout: '', stderr: error.message }); });
        child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
    });
}

// `source` is which Python that is (src/pythonToolchain.mjs, choosePython): 'konjugate' for Konjugate's own, whose missing packages
// install from Settings › Providers › Python or where a program needs them.
export async function checkPythonModules({ interpreter, chosen = false, source = null, modules, run = runPythonProcess }) {
    if (!Array.isArray(modules) || !modules.length || modules.length > maximumPythonModules || !modules.every((name) => typeof name === 'string' && /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(name) && name.length <= 100)) {
        throw new Error(`Name between 1 and ${maximumPythonModules} Python modules to check, each a module's import name.`); // i18n-ignore: for the add-on's author (docs/proposals/i18n.md: author-facing messages stay English)
    }
    const where = source === 'konjugate' ? 'Konjugate\'s Python (its packages are installed under Settings › Providers › Python)'
        : chosen ? 'the Python set under Settings' : 'the Python found on the PATH (set another under Settings)';
    const result = interpreter ? await run(interpreter, ['-c', pythonModuleCheck, ...modules]) : { code: -1, stdout: '', stderr: 'No Python was found.' };
    let answer = null;
    try { answer = result.code === 0 ? JSON.parse(result.stdout.trim().split('\n').at(-1)) : null; } catch { answer = null; }
    if (!answer || typeof answer.modules !== 'object') {
        const reason = (result.stderr || result.stdout).trim().split('\n').at(-1) || t('launcher.python.exitCode', { code: result.code });
        return { found: false, interpreter: interpreter || null, chosen, source, version: null, modules: Object.fromEntries(modules.map((name) => [name, { found: false, error: null }])), message: t('launcher.python.notRun', { where, reason }) };
    }
    const missing = modules.filter((name) => !answer.modules[name]?.found);
    return {
        found: true, interpreter, executable: answer.executable ?? null, chosen, source, version: answer.version ?? null,
        modules: Object.fromEntries(modules.map((name) => [name, answer.modules[name] ?? { found: false, error: null }])),
        message: missing.length ? t('launcher.python.missing', { modules: formatList(missing), count: missing.length, version: answer.version, path: answer.executable, where }) : t('launcher.python.found', { version: answer.version, path: answer.executable, modules: formatList(modules) })
    };
}

// Whether each program is on the PATH Konjugate's engine and its node programs' workers inherit (a node program may start one: a
// solver, mpirun), and where (`requires: ["programCheck"]`). A name may end with * for every program it begins (openfoam*: openfoam2512,
// openfoam2506 and the rest). Nothing is run; on Windows a name is found with PATHEXT's extensions.
export const maximumPrograms = 8;
export async function findPrograms(names, { pathValue = process.env.PATH ?? '', platform = process.platform, pathExtensions = process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD' } = {}) {
    if (!Array.isArray(names) || !names.length || names.length > maximumPrograms || !names.every((name) => typeof name === 'string' && /^[A-Za-z0-9._+-]{1,64}\*?$/.test(name))) {
        throw new Error(`Name between 1 and ${maximumPrograms} programs to look for, each a program's file name, ending with * to find every one it begins.`); // i18n-ignore: for the add-on's author (docs/proposals/i18n.md: author-facing messages stay English)
    }
    const windows = platform === 'win32';
    const extensions = windows ? pathExtensions.split(';').filter(Boolean).map((extension) => extension.toLowerCase()) : [''];
    const directories = [...new Set(pathValue.split(windows ? ';' : ':').filter(Boolean))];
    const programs = Object.fromEntries(names.map((name) => [name, { found: false, paths: [] }]));
    for (const directory of directories) {
        let entries;
        try { entries = await readdir(directory, { withFileTypes: true }); } catch { continue; }
        for (const entry of entries) {
            const fileName = windows ? entry.name.toLowerCase() : entry.name;
            for (const name of names) {
                const wanted = windows ? name.toLowerCase() : name;
                const stem = extensions.map((extension) => (extension && fileName.endsWith(extension) ? fileName.slice(0, -extension.length) : extension ? null : fileName)).find((value) => value !== null);
                if (stem === undefined || stem === null) continue;
                const matches = wanted.endsWith('*') ? stem.startsWith(wanted.slice(0, -1)) && stem.length > wanted.length - 1 : stem === wanted;
                if (!matches) continue;
                const path = join(directory, entry.name);
                const kind = await stat(path).catch(() => null);
                if (!kind?.isFile()) continue;
                if (!windows && !(kind.mode & 0o111)) continue;
                if (!programs[name].paths.includes(path)) programs[name].paths.push(path);
                programs[name].found = true;
            }
        }
    }
    return { programs };
}

export function registerLauncherHandlers(deps) {
    const {
        ipcMain, dialog, BrowserWindow, app, screen, currentDir, iconPath, projectWindows, projectWindowState, installCustomWindowState,
        auxiliaryWindowBounds, auxiliaryWindowPresentation, engineOptions, decodeProjectForRenderer, addonRegistry, inferWithEngine, fetchImpl = (...args) => globalThis.fetch(...args),
        shell = null, checkPython = checkPythonModules, atomicWriteFile = null, announceComponentFileChanged = () => {}
    } = deps;
    const workspaces = new Map();
    // Each add-on's cache of what it fetched (addonCache.mjs), made when first used.
    const caches = new Map();
    const cacheFor = (addon) => {
        const id = addon.manifest.addonId;
        if (!caches.has(id)) caches.set(id, createAddonCache({ directory: addonCacheDirectory(app.getPath('userData'), id) }));
        return caches.get(id);
    };

    function launcherContext(event) {
        for (const projectWindow of projectWindows) {
            const state = projectWindowState.get(projectWindow);
            if (state?.launcherWindow && !state.launcherWindow.isDestroyed() && state.launcherWindow.webContents === event.sender) {
                const addon = addonRegistry.get(state.launcherAddonId);
                if (!addon) break;
                return { projectWindow, state, addon, workspace: workspaces.get(event.sender.id) };
            }
        }
        throw new Error('This request did not come from an open launcher window.'); // i18n-ignore: for the add-on's author (docs/proposals/i18n.md: author-facing messages stay English)
    }
    const can = (addon, permission) => (addon.manifest.permissions ?? []).includes(permission);
    const needs = (addon, permission) => { if (!can(addon, permission)) throw new Error(`This launcher was not granted ${permission}.`); }; // i18n-ignore: for the add-on's author (docs/proposals/i18n.md: author-facing messages stay English)
    const declared = (list, key, id, description) => {
        const item = (list ?? []).find((candidate) => candidate[key] === id);
        if (!item) throw new Error(`The launcher named an undeclared ${description}.`); // i18n-ignore: for the add-on's author (docs/proposals/i18n.md: author-facing messages stay English)
        return item;
    };
    // The suite an installed add-on came with ({ packageId, version }), from the package.json its install wrote; null for any other.
    const suiteOf = async (addon) => {
        try {
            return JSON.parse(await readFile(join(addon.addonDirectory, 'package.json'), 'utf8')).suite ?? null;
        } catch {
            return null;
        }
    };
    const insidePackage = (addon, relativePath) => {
        const target = resolve(addon.addonDirectory, relativePath);
        if (!target.startsWith(`${resolve(addon.addonDirectory)}${sep}`)) throw new Error('That file lies outside the add-on package.'); // i18n-ignore: for the add-on's author (docs/proposals/i18n.md: author-facing messages stay English)
        return target;
    };
    // Every handler answers { ok: true, ... } or { ok: false, message }, so the window can show a reason.
    const guarded = (handler) => async (event, request = {}) => {
        try {
            return { ok: true, ...await handler(launcherContext(event), request, event) };
        } catch (error) {
            return { ok: false, message: localizedMessage(error) };
        }
    };
    const releaseRuns = async (workspace) => {
        const runs = [workspace.baseline, ...workspace.scenarios.values()].filter(Boolean);
        workspace.baseline = null;
        workspace.scenarios.clear();
        await Promise.all(runs.flatMap((run) => [run.cleanup?.(), run.child?.cleanup?.()]).filter(Boolean));
    };

    async function openLauncher(projectWindow, addon) {
        const state = projectWindowState.get(projectWindow);
        if (state.launcherWindow && !state.launcherWindow.isDestroyed() && state.launcherAddonId === addon.manifest.addonId) {
            state.launcherWindow.show();
            state.launcherWindow.focus();
            return;
        }
        state.launcherWindow?.destroy();
        state.launcherAddonId = addon.manifest.addonId;
        const window = new BrowserWindow({
            ...auxiliaryWindowBounds(projectWindow, 1180, 800, null, screen),
            minWidth: 900,
            minHeight: 620,
            ...auxiliaryWindowPresentation(projectWindow),
            title: addon.manifest.name,
            icon: iconPath,
            frame: false,
            backgroundColor: '#0b1620',
            show: false,
            webPreferences: {
                preload: join(currentDir, 'launcherPreload.cjs'),
                contextIsolation: true, nodeIntegration: false, sandbox: true
            }
        });
        window.once('ready-to-show', () => { if (!window.isDestroyed()) window.show(); });
        installCustomWindowState(window);
        state.launcherWindow = window;
        const id = window.webContents.id;
        workspaces.set(id, { pending: new Map(), imported: null, baseline: null, scenarios: new Map() });
        window.on('closed', async () => {
            const workspace = workspaces.get(id);
            workspaces.delete(id);
            if (state.launcherWindow === window) state.launcherWindow = null;
            if (workspace) await releaseRuns(workspace).catch(() => {});
        });
        projectWindow.once('closed', () => { if (!window.isDestroyed()) window.destroy(); });
        await window.loadFile(insidePackage(addon, addon.manifest.entry));
    }

    ipcMain.handle('launcherTitlebarStylesheet', (event) => {
        for (const projectWindow of projectWindows) {
            const state = projectWindowState.get(projectWindow);
            if (state?.launcherWindow && !state.launcherWindow.isDestroyed() && state.launcherWindow.webContents === event.sender) {
                return pathToFileURL(join(currentDir, 'addonTitlebar.css')).href;
            }
        }
        throw new Error('The titlebar stylesheet is available only to a launcher window.'); // i18n-ignore: for the add-on's author (docs/proposals/i18n.md: author-facing messages stay English)
    });

    ipcMain.handle('launcherGetManifest', guarded(({ addon, workspace }) => {
        const { manifest } = addon;
        const contributes = manifest.contributes ?? {};
        return {
            addonId: manifest.addonId, name: manifest.name, version: manifest.version,
            network: { hosts: manifest.network?.hosts ?? [] },
            importers: (contributes.importers ?? []).map((importer) => ({
                importerId: importer.importerId, name: importer.name, guide: importer.guide ?? null,
                files: importer.files.map(({ role, label, required = false, description = '', accept = ['csv'], sample, multiple = false, binary = false, folder = false }) => ({ role, label, required, description, accept, multiple, binary, ...(folder ? { folder: true } : {}), hasSample: Boolean(sample) })),
                // The samples listed by name, said to exist, not where they are.
                samples: importerSamples(importer).filter((sample) => sample.sampleId !== null).map(({ sampleId, label, description }) => ({ sampleId, label, description }))
            })),
            scenarios: (contributes.scenarios ?? []).map(({ scenarioId, name, description, forkAt, runTime, choose, effects, interventions }) => ({ scenarioId, name, description, forkAt, runTime, choose: choose ?? null, effects: effects ?? [], interventions: (interventions ?? []).map(({ parameter, target, value, fractionOfMaximum, at, duration }) => ({ parameter, target, value: value ?? null, fractionOfMaximum: fractionOfMaximum ?? null, at: at ?? 0, duration: duration ?? 0 })) })),
            pages: (contributes.pages ?? []).map(({ pageId, label }) => ({ pageId, label })),
            // One entry per role; a role that accepts several files lists them all.
            files: (() => {
                const chosen = {};
                const multiple = new Set((contributes.importers ?? []).flatMap((importer) => importer.files.filter((file) => file.multiple || file.folder).map((file) => file.role)));
                for (const file of workspace.pending.values()) {
                    // A folder's files say the folder's name, never its path.
                    const summary = { name: file.name, bytes: file.bytes, sample: file.sample, fetched: Boolean(file.url), ...(file.binary ? { binary: true } : {}), ...(file.source ? { derivedFrom: file.source } : {}), ...(file.folder ? { folder: basename(file.folder) } : {}) };
                    if (multiple.has(file.role)) (chosen[file.role] ??= []).push(summary);
                    else chosen[file.role] = summary;
                }
                return chosen;
            })(),
            imported: workspace.imported ? { importerId: workspace.imported.importerId, report: workspace.imported.report, entities: workspace.imported.entities } : null
        };
    }));

    // A pending file is kept under its role, or under role and name for a role that accepts several files.
    const pendingKey = (file, name) => (file.multiple || file.folder ? `${file.role}::${name}` : file.role);
    const dropRole = (workspace, file) => { for (const [key, item] of workspace.pending) if (item.role === file.role) workspace.pending.delete(key); };

    ipcMain.handle('launcherChooseFile', guarded(async ({ addon, workspace, projectWindow, state }, { importerId, role }) => {
        needs(addon, 'data.import');
        const importer = declared(addon.manifest.contributes?.importers, 'importerId', importerId, 'importer');
        const file = declared(importer.files, 'role', role, 'file role');
        if (file.folder) {
            // A folder: the files in it the role asks for, read now, replacing the role's earlier folder.
            const picked = await dialog.showOpenDialog(state.launcherWindow, { title: file.label, properties: ['openDirectory'] });
            if (picked.canceled || !picked.filePaths.length) return { chosen: false };
            const entries = await readFolderRole(picked.filePaths[0], file);
            dropRole(workspace, file);
            for (const entry of entries) workspace.pending.set(pendingKey(file, entry.name), entry);
            workspace.imported = null;
            await releaseRuns(workspace);
            return { chosen: true, name: basename(picked.filePaths[0]), names: entries.map((entry) => entry.name), bytes: entries.reduce((sum, entry) => sum + entry.bytes, 0), folder: basename(picked.filePaths[0]) };
        }
        const extensions = file.accept ?? ['csv'];
        const chosen = await dialog.showOpenDialog(state.launcherWindow, {
            title: file.label, properties: file.multiple ? ['openFile', 'multiSelections'] : ['openFile'], filters: [{ name: extensions.join(', ').toUpperCase(), extensions }]
        });
        if (chosen.canceled || !chosen.filePaths.length) return { chosen: false };
        const paths = file.multiple ? chosen.filePaths : chosen.filePaths.slice(0, 1);
        if (file.binary) {
            // Noted, not read: read from disk when the importer runs. Choosing changes no other input until then. Those
            // chosen together replace the role's earlier ones.
            const entries = binaryChoice(await Promise.all(paths.map(async (path) => ({ path, size: (await stat(path)).size }))), role);
            dropRole(workspace, file);
            for (const entry of entries) workspace.pending.set(pendingKey(file, entry.name), entry);
            return { chosen: true, name: entries[0].name, names: entries.map((entry) => entry.name), bytes: entries.reduce((sum, entry) => sum + entry.bytes, 0) };
        }
        const read = [];
        for (const path of paths) {
            const bytes = await readFile(path);
            if (bytes.length > maximumInputBytes) throw new LocalizedError('launcher.file.tooLarge', { file: basename(path), size: maximumInputBytes / 1024 / 1024 });
            read.push({ path, bytes });
        }
        if (!file.multiple) dropRole(workspace, file);
        for (const { path, bytes } of read) {
            const name = basename(path);
            workspace.pending.set(pendingKey(file, name), { role, name, path, ...decodeText(bytes), sha256: sha256(bytes), bytes: bytes.length, sample: false });
        }
        workspace.imported = null;
        await releaseRuns(workspace);
        return { chosen: true, name: basename(paths[0]), names: paths.map((path) => basename(path)), bytes: read[0].bytes.length };
    }));

    ipcMain.handle('launcherClearFile', guarded(async ({ addon, workspace }, { importerId, role, name }) => {
        needs(addon, 'data.import');
        const importer = declared(addon.manifest.contributes?.importers, 'importerId', importerId, 'importer');
        const file = declared(importer.files, 'role', role, 'file role');
        if (file.multiple && !file.folder && typeof name === 'string') workspace.pending.delete(pendingKey(file, name));
        else dropRole(workspace, file);
        workspace.imported = null;
        await releaseRuns(workspace);
        return {};
    }));

    // The importer's sample, or with sampleId (namedSamples) the one it lists by that name.
    ipcMain.handle('launcherUseSample', guarded(async ({ addon, workspace }, { importerId, sampleId = null }) => {
        needs(addon, 'data.import');
        const importer = declared(addon.manifest.contributes?.importers, 'importerId', importerId, 'importer');
        const chosen = importerSamples(importer).find((sample) => sample.sampleId === (sampleId ?? null));
        if (!chosen) throw new Error(sampleId === null || sampleId === undefined ? 'The importer has no sample.' : 'The launcher named an undeclared importer sample.'); // i18n-ignore: for the add-on's author (docs/proposals/i18n.md: author-facing messages stay English)
        workspace.pending.clear();
        for (const { file, paths } of chosen.roles) {
            // A folder role's sample is a folder inside the package: the model built from it names that folder, in the installed package.
            if (file.folder) {
                for (const entry of await readFolderRole(insidePackage(addon, paths[0]), file)) workspace.pending.set(pendingKey(file, entry.name), { ...entry, sample: true });
                continue;
            }
            for (const sample of paths) {
                const bytes = await readFile(insidePackage(addon, sample));
                workspace.pending.set(pendingKey(file, basename(sample)), { role: file.role, name: basename(sample), ...decodeText(bytes), sha256: sha256(bytes), bytes: bytes.length, sample: true });
            }
        }
        workspace.imported = null;
        await releaseRuns(workspace);
        return {};
    }));

    // Opens a page in the user's browser, on a host the manifest lists in links.hosts, over https: a map's directions
    // between two sites, say, for the user to read and type back. Nothing comes back to the window.
    ipcMain.handle('launcherOpenLink', guarded(async ({ addon }, { url }) => {
        needs(addon, 'links.open');
        const href = addressAllowed(url, addon.manifest.links?.hosts ?? []);
        if (!shell) throw new LocalizedError('launcher.cannotOpenPages');
        await shell.openExternal(href);
        return {};
    }));

    // Whether the providers' Python can import the modules named (see checkPythonModules). Reads nothing of the user's
    // beyond which Python that is and its version.
    ipcMain.handle('launcherCheckPython', guarded(async (_context, { modules }) => {
        const options = await engineOptions(null, { withPython: true });
        const python = options.providerToolchains?.python ?? {};
        // Konjugate's Python is made ready first, as for a run (engineAdapter.mjs, preparePython).
        await python.prepare?.();
        return checkPython({ interpreter: python.interpreterPath || null, chosen: Boolean(python.chosen), source: python.source ?? null, modules });
    }));

    // Where the programs named are on the PATH, for a launcher that requires programCheck (findPrograms, above).
    ipcMain.handle('launcherCheckPrograms', guarded(async ({ addon }, { names }) => {
        if (!(addon.manifest.requires ?? []).includes('programCheck')) throw new Error('checkPrograms needs requires: ["programCheck"] in the manifest.'); // i18n-ignore: for the add-on's author (docs/proposals/i18n.md: author-facing messages stay English)
        return findPrograms(names);
    }));

    // Fetches a page of text from a listed host and hands it to the window, for a launcher that needs an answer to show
    // (a symbol search, say) rather than a file to read. Same hosts, https, size and time limits as a file fetch.
    ipcMain.handle('launcherFetchText', guarded(async ({ addon }, { url }) => {
        needs(addon, 'network.fetch');
        const bytes = await fetchAllowed({ url, hosts: addon.manifest.network?.hosts ?? [], fetchImpl, userAgent: `Konjugate/${app.getVersion()}` });
        if (bytes.length > maximumFetchedTextBytes) throw new LocalizedError('launcher.fetch.tooLargeForText');
        return { text: new TextDecoder().decode(bytes) };
    }));

    // Fetches a file from the internet into a file role, from a host the manifest names. The bytes go through the
    // same reading as a chosen file, and the address and time are kept for the run manifest.
    //
    // With `cache: 'use'` (and `requires: ["fetchCache"]`), an answer fetched from the same address within `maximumAgeDays`
    // (30 by default) is read from the add-on's cache instead, and a fresh one is kept there; `cache: 'refresh'` always
    // fetches and keeps the answer; `cache: 'off'` (the default) neither reads nor keeps. The file's `retrievedAt` is when
    // it was really fetched, whichever way it came.
    ipcMain.handle('launcherFetchFile', guarded(async ({ addon, workspace }, { importerId, role, url, name, cache = 'off', maximumAgeDays = null }) => {
        needs(addon, 'network.fetch');
        needs(addon, 'data.import');
        const importer = declared(addon.manifest.contributes?.importers, 'importerId', importerId, 'importer');
        const file = declared(importer.files, 'role', role, 'file role');
        const fileName = safeFileName(name);
        if (!fileName) throw new Error('Give the series a name.'); // i18n-ignore: for the add-on's author (docs/proposals/i18n.md: author-facing messages stay English)
        if (!['off', 'use', 'refresh'].includes(cache)) throw new Error('A fetch is cached with use, refresh or off.'); // i18n-ignore: for the add-on's author (docs/proposals/i18n.md: author-facing messages stay English)
        const hosts = addon.manifest.network?.hosts ?? [];
        const store = cache === 'off' ? null : cacheFor(addon);
        const age = Number(maximumAgeDays) > 0 ? Math.min(Number(maximumAgeDays), maximumAgeDaysLimit) : undefined;
        // The address is checked before the cache is read, as it is before a fetch.
        const hit = cache === 'use' ? await store.get(addressAllowed(url, hosts), { maximumAgeDays: age }) : null;
        let bytes;
        let retrievedAt;
        if (hit) {
            bytes = new Uint8Array(hit.bytes);
            retrievedAt = hit.retrievedAt;
        } else {
            bytes = await fetchAllowed({ url, hosts, fetchImpl, userAgent: `Konjugate/${app.getVersion()}` });
            retrievedAt = new Date().toISOString();
            // A cache that cannot be written (a full disk) never stops a fetch.
            if (store) await store.put(addressAllowed(url, hosts), Buffer.from(bytes), { retrievedAt }).catch(() => {});
        }
        if (!file.multiple) dropRole(workspace, file);
        workspace.pending.set(pendingKey(file, fileName), { role, name: fileName, url, retrievedAt, ...decodeText(bytes), sha256: sha256(bytes), bytes: bytes.length, sample: false });
        workspace.imported = null;
        await releaseRuns(workspace);
        return { name: fileName, bytes: bytes.length, cached: Boolean(hit), retrievedAt };
    }));

    // How much the add-on's cache holds ({ entries, bytes, oldest, newest }), and clearing it: for a window that lets
    // the user see it and start afresh.
    ipcMain.handle('launcherCacheInfo', guarded(async ({ addon }) => {
        needs(addon, 'network.fetch');
        return cacheFor(addon).info();
    }));
    ipcMain.handle('launcherClearCache', guarded(async ({ addon }) => {
        needs(addon, 'network.fetch');
        await cacheFor(addon).clear();
        return {};
    }));

    // ---- large files kept for the user (addonFileStore.mjs) ----------------------------------------------------------
    const stores = new Map();
    const storeFor = (addon) => {
        const id = addon.manifest.addonId;
        if (!stores.has(id)) stores.set(id, createFileStore({ directory: addonFilesDirectory(app.getPath('userData'), id) }));
        return stores.get(id);
    };
    // A window sees an entry without the path its bytes are at.
    const shown = ({ path, ...entry }) => entry;
    const downloads = new Map(); // a window's download id -> its AbortController
    ipcMain.handle('launcherStoredFiles', guarded(async ({ addon }) => {
        needs(addon, 'files.store');
        const store = storeFor(addon);
        return { files: await store.list(), bytes: await store.usage() };
    }));
    // Brings files in from the user's disk, as copies: chosen in a dialog (any number, of the kinds the window names when
    // it names them), kept as the user's own.
    ipcMain.handle('launcherStoreFiles', guarded(async ({ addon, state }, { details = {}, accept = null, title = null }) => {
        needs(addon, 'files.store');
        const kinds = storedFileKinds(accept);
        const chosen = await dialog.showOpenDialog(state.launcherWindow, { title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 80) : t('launcher.dialog.filesToKeep'), properties: ['openFile', 'multiSelections'], filters: kinds.filters });
        if (chosen.canceled || !chosen.filePaths.length) return { files: [] };
        for (const path of chosen.filePaths) kinds.check(path);
        const store = storeFor(addon);
        const files = [];
        for (const path of chosen.filePaths) {
            try { files.push(await store.putCopy({ path, details })); } catch (error) { throw new Error(error.code ? unreadableFile(basename(path), error) : error.message); }
        }
        return { files };
    }));
    // Downloads a file from a host the manifest declares, into the store, saying how far it has got.
    ipcMain.handle('launcherDownloadFile', guarded(async ({ addon, state }, { url, name = null, server = null, checksumUrl = null, details = {}, downloadId = null, fresh = false }) => {
        needs(addon, 'files.store');
        needs(addon, 'network.fetch');
        const controller = new AbortController();
        if (typeof downloadId === 'string') downloads.set(downloadId, controller);
        let last = 0;
        const onProgress = ({ done, total, resumedFrom }) => {
            const now = Date.now();
            if (now - last < 200 && done !== total) return;
            last = now;
            if (state.launcherWindow && !state.launcherWindow.isDestroyed()) state.launcherWindow.webContents.send('launcherProgress', { stage: 'download', downloadId, done, total, resumedFrom });
        };
        try {
            const entry = await storeFor(addon).download({ url, name, server, checksumUrl, details, fresh: fresh === true, hosts: addon.manifest.network?.hosts ?? [], onProgress, signal: controller.signal, fetchImpl, userAgent: `Konjugate/${app.getVersion()}` });
            return { file: entry };
        } finally {
            if (typeof downloadId === 'string') downloads.delete(downloadId);
        }
    }));
    // How large a file is before it is downloaded: asked of the server, at a declared host.
    ipcMain.handle('launcherFileSize', guarded(async ({ addon }, { url }) => {
        needs(addon, 'files.store');
        needs(addon, 'network.fetch');
        return { bytes: await storeFor(addon).size({ url, hosts: addon.manifest.network?.hosts ?? [], fetchImpl, userAgent: `Konjugate/${app.getVersion()}` }) };
    }));
    // Downloads that stopped part way, kept to continue (by downloading the same address again) or to give up.
    ipcMain.handle('launcherPartialDownloads', guarded(async ({ addon }) => {
        needs(addon, 'files.store');
        return { partials: await storeFor(addon).partials() };
    }));
    ipcMain.handle('launcherDiscardPartialDownload', guarded(async ({ addon }, { id }) => {
        needs(addon, 'files.store');
        await storeFor(addon).discardPartial(id);
        return {};
    }));
    ipcMain.handle('launcherCancelDownload', guarded(async ({ addon }, { downloadId }) => {
        needs(addon, 'files.store');
        downloads.get(downloadId)?.abort();
        return {};
    }));
    ipcMain.handle('launcherDescribeStoredFile', guarded(async ({ addon }, { id, details }) => {
        needs(addon, 'files.store');
        return { file: await storeFor(addon).describe(id, details) };
    }));
    ipcMain.handle('launcherRemoveStoredFile', guarded(async ({ addon }, { id }) => {
        needs(addon, 'files.store');
        await storeFor(addon).remove(id);
        return {};
    }));
    // Stored files as a binary role's files, in place of any chosen: read when the importer is next asked to.
    ipcMain.handle('launcherUseStoredFiles', guarded(async ({ addon, workspace }, { importerId, role, ids }) => {
        needs(addon, 'files.store');
        needs(addon, 'data.import');
        const importer = declared(addon.manifest.contributes?.importers, 'importerId', importerId, 'importer');
        const file = declared(importer.files, 'role', role, 'file role');
        if (!file.binary) throw new Error('Stored files are given to a binary file role.'); // i18n-ignore: for the add-on's author (docs/proposals/i18n.md: author-facing messages stay English)
        if (!Array.isArray(ids) || !ids.length || (!file.multiple && ids.length > 1)) throw new Error('Name the stored files to use.'); // i18n-ignore: for the add-on's author (docs/proposals/i18n.md: author-facing messages stay English)
        const store = storeFor(addon);
        const entries = [];
        for (const id of ids) {
            const entry = await store.get(id);
            if (!entry) throw new LocalizedError('launcher.storedGone');
            entries.push(entry);
        }
        const pending = binaryChoice(entries.map((entry) => ({ path: entry.path, size: entry.bytes })), role);
        dropRole(workspace, file);
        pending.forEach((item, index) => workspace.pending.set(pendingKey(file, `${entries[index].id}-${entries[index].name}`), { ...item, name: entries[index].name, stored: entries[index].id }));
        return { files: entries.map(shown) };
    }));

    // Reads the chosen files from disk again, for data that another program keeps up to date. Sample files are
    // packaged and never change. Answers how many files changed.
    ipcMain.handle('launcherReloadFiles', guarded(async ({ addon, workspace }, { importerId }) => {
        needs(addon, 'data.import');
        declared(addon.manifest.contributes?.importers, 'importerId', importerId, 'importer');
        let changed = 0;
        const missing = [];
        for (const [key, file] of workspace.pending) {
            if (file.sample || file.binary || (!file.path && !file.url)) continue;
            let bytes;
            try { bytes = file.url ? await fetchAllowed({ url: file.url, hosts: addon.manifest.network?.hosts ?? [], fetchImpl, userAgent: `Konjugate/${app.getVersion()}` }) : await readFile(file.path); } catch { missing.push(file.name); continue; }
            if (bytes.length > maximumInputBytes) throw new LocalizedError('launcher.file.tooLarge', { file: file.name, size: maximumInputBytes / 1024 / 1024 });
            const hash = sha256(bytes);
            if (hash === file.sha256) continue;
            workspace.pending.set(key, { ...file, ...decodeText(bytes), sha256: hash, bytes: bytes.length, ...(file.url ? { retrievedAt: new Date().toISOString() } : {}) });
            changed += 1;
        }
        if (changed) { workspace.imported = null; await releaseRuns(workspace); }
        return { changed, missing };
    }));

    // Causal inference on a table the launcher supplies, for a launcher that builds its own model from data. The
    // CSV is Konjugate's inference format: a numeric, regularly spaced time column, then one column per series.
    ipcMain.handle('launcherInfer', guarded(async ({ addon }, { csv, config = {} }) => {
        needs(addon, 'analysis.infer');
        if (typeof csv !== 'string' || !csv.length) throw new Error('Provide the table as CSV text.'); // i18n-ignore: for the add-on's author (docs/proposals/i18n.md: author-facing messages stay English)
        const result = await inferWithEngine(csv, config, await engineOptions());
        if (!result.available) throw new LocalizedError('launcher.inferenceUnavailable');
        return { edges: result.report.edges ?? [], selfTerms: result.report.selfTerms ?? [] };
    }));

    ipcMain.handle('launcherRunImport', guarded(async ({ addon, workspace, state }, { importerId, options = {} }) => {
        needs(addon, 'data.import');
        const importer = declared(addon.manifest.contributes?.importers, 'importerId', importerId, 'importer');
        const chosenRoles = new Set([...workspace.pending.values()].map((file) => file.role));
        const missing = importer.files.filter((file) => file.required && !chosenRoles.has(file.role));
        if (missing.length) throw new LocalizedError('launcher.chooseFirst', { files: formatList(missing.map((file) => file.label)) });
        const roles = new Set(importer.files.map((file) => file.role));
        if (JSON.stringify(options ?? {}).length > maximumOptionsBytes) throw new Error('The options are larger than the host accepts.'); // i18n-ignore: for the add-on's author (docs/proposals/i18n.md: author-facing messages stay English)
        const files = [];
        for (const file of importerInputs(workspace.pending.values(), roles, options)) {
            if (!file.binary) { files.push({ role: file.role, name: file.name, text: file.text, encoding: file.encoding, ...(file.folder ? { folder: file.folder } : {}) }); continue; }
            // A binary input is read now, into memory of its own, and handed over to the importer.
            let bytes;
            try { bytes = await readFile(file.path); } catch (error) { throw new Error(unreadableFile(file.name, error)); }
            if (bytes.length > maximumBinaryInputBytes) throw new LocalizedError('launcher.file.tooLarge', { file: file.name, size: maximumBinaryInputBytes / 1024 / 1024 });
            // A large file comes in memory of its own, which is handed over as it is; a small one is copied out of the pool.
            const data = bytes.byteOffset === 0 && bytes.buffer.byteLength === bytes.length ? new Uint8Array(bytes.buffer) : Uint8Array.from(bytes);
            files.push({ role: file.role, name: file.name, data });
        }
        // The importer's progress, to the window that asked: a long read (a map extract of a gigabyte) is not a silence.
        const onProgress = (progress) => { if (state.launcherWindow && !state.launcherWindow.isDestroyed()) state.launcherWindow.webContents.send('launcherProgress', { stage: 'import', importerId, ...progress }); };
        const result = await runImporter({ addonDirectory: addon.addonDirectory, importer, files, options: options ?? {}, onProgress, suite: await suiteOf(addon) });
        // What the importer derived takes the place of the files of those roles. The binary files stay chosen (noted, not
        // held), to be read again for another step that asks for them: a larger area of the same map, say.
        if (result.ok && result.derived?.length) {
            for (const role of new Set(result.derived.map((item) => item.role))) dropRole(workspace, { role });
            for (const item of result.derived) {
                const file = importer.files.find((candidate) => candidate.role === item.role);
                const bytes = Buffer.from(item.text, 'utf8');
                workspace.pending.set(pendingKey(file, item.name), { role: item.role, name: item.name, text: item.text, encoding: 'utf-8', sha256: sha256(bytes), bytes: bytes.length, sample: false, ...(item.source ? { source: item.source } : {}) });
            }
            workspace.imported = null;
            await releaseRuns(workspace);
            if (!result.document) return { imported: false, report: result.report, data: result.data, derived: result.derived.map(({ role, name, text }) => ({ role, name, bytes: Buffer.byteLength(text) })) };
        }
        // A first step that returns only data leaves any earlier model alone and builds none.
        if (result.ok && !result.document) return { imported: false, report: result.report, data: result.data };
        await releaseRuns(workspace);
        if (!result.ok) {
            workspace.imported = null;
            return { imported: false, report: result.report, data: result.data };
        }
        const contentText = JSON.stringify(result.document);
        const entities = [...new Set((result.parameterIndex ?? []).map((entry) => entry.entity).filter(Boolean))];
        workspace.imported = { importerId, options: options ?? {}, document: result.document, contentText, parameterIndex: result.parameterIndex ?? [], report: result.report, entities };
        return { imported: true, report: result.report, entities, data: result.data };
    }));

    // The baseline of a run length (ensureBaseline, above), run by the engine.
    const baselineOf = async (workspace, runTime, notify) => {
        const options = await engineOptions();
        return ensureBaseline(workspace, runTime, notify, (contentText, config) => runToCompletion(contentText, config, options));
    };

    // A plain run of the imported model, as Run is in the canvas (with the baselineRun feature): the model run once from
    // its start, its series answered as a scenario's are. It is the baseline a scenario of the same length forks from, so
    // running one after it runs no baseline again, and openInCanvas opens it as the model's baseline branch.
    ipcMain.handle('launcherRunBaseline', guarded(async ({ addon, workspace, state }, { runTime = null, signals = [] }) => {
        needs(addon, 'scenario.run');
        if (!workspace.imported) throw new LocalizedError('launcher.importFirst');
        const length = baselineRunTime(runTime, workspace.imported.document);
        const notify = (progress) => { if (state.launcherWindow && !state.launcherWindow.isDestroyed()) state.launcherWindow.webContents.send('launcherProgress', progress); };
        const baseline = await baselineOf(workspace, length, notify);
        notify({ stage: 'done', message: t('launcher.progress.done') });
        return { runTime: length, branches: [{ id: 'baseline', label: 'Baseline', series: extractSeries(baseline.result.samples, workspace.imported.document, signals) }] };
    }));

    ipcMain.handle('launcherRunScenario', guarded(async ({ addon, workspace, state }, { scenarioId, entity = null, signals = [], runTime = null, forkAt = null, supplied = null, overrides = null, retain = true }) => {
        needs(addon, 'scenario.run');
        const declaredScenario = declared(addon.manifest.contributes?.scenarios, 'scenarioId', scenarioId, 'scenario');
        if (!workspace.imported) throw new LocalizedError('launcher.importFirst');
        // The window may choose when the scenario starts and how far ahead to run, and may supply the data a scenario
        // declares it takes. Supplied paths are counted from the fork, wherever it is.
        const chosenFork = forkAt === null ? declaredScenario.forkAt : checkForkTime(forkAt, runTime ?? declaredScenario.runTime);
        if (runTime !== null) checkRunLength(runTime, chosenFork, workspace.imported.document.runConfigurations?.[0]?.globalTimeStep);
        if (supplied !== null && JSON.stringify(supplied).length > maximumOptionsBytes) throw new Error('The supplied data is larger than the host accepts.'); // i18n-ignore: for the add-on's author (docs/proposals/i18n.md: author-facing messages stay English)
        const scenario = { ...declaredScenario, forkAt: chosenFork, ...(runTime === null ? {} : { runTime }) };
        if (scenario.choose && !workspace.imported.entities.includes(entity)) throw new LocalizedError('launcher.chooseFirst', { files: scenario.choose.label.toLowerCase() });
        const notify = (progress) => { if (state.launcherWindow && !state.launcherWindow.isDestroyed()) state.launcherWindow.webContents.send('launcherProgress', progress); };
        if (overrides !== null && JSON.stringify(overrides).length > maximumOptionsBytes) throw new Error('The changes are larger than the host accepts.'); // i18n-ignore: for the add-on's author (docs/proposals/i18n.md: author-facing messages stay English)
        const interventions = applyOverrides(resolveInterventions(scenario, workspace.imported.parameterIndex, scenario.choose ? entity : null, supplied), workspace.imported.parameterIndex, overrides);
        const { document, contentText } = workspace.imported;
        const baseline = await baselineOf(workspace, scenario.runTime, notify);
        notify({ stage: 'scenario', message: t('launcher.progress.scenario', { scenario: scenario.name }) });
        const key = `${scenarioId}|${entity ?? ''}`;
        // A run that is not retained (one of many in a batch) is summarized and then released, so a batch does not keep a result file each.
        const previous = retain ? workspace.scenarios.get(key) : null;
        if (previous) await previous.child.cleanup?.();
        const { forkTime, child } = await runScenarioBranches({ content: contentText, config: baseline.config, scenario, interventions, baseline, engineOptions: await engineOptions() });
        const scenarioSamples = composeBranchSamples(baseline.result.samples, child.result.samples, forkTime);
        if (retain) workspace.scenarios.set(key, { scenarioId, entity, scenario, interventions, overrides, forkTime, child, samples: scenarioSamples, uuid: randomUUID() });
        const answer = {
            scenarioId, entity, forkTime, runTime: scenario.runTime, interventions,
            branches: [
                { id: 'baseline', label: 'Baseline', series: extractSeries(baseline.result.samples, document, signals) },
                { id: 'scenario', label: scenario.name, series: extractSeries(scenarioSamples, document, signals) }
            ]
        };
        if (!retain) await child.cleanup?.();
        notify({ stage: 'done', message: t('launcher.progress.done') });
        return answer;
    }));

    // The project the canvas would hold after these runs: the model with a baseline branch and, when a
    // scenario has run, its forked branch, exactly as the canvas's own Fork here would have built it.
    async function buildProject(workspace, scenarioKey, addonData = null) {
        const contentText = addonData ? attachAddonData(workspace.imported.contentText, addonData.addonId, addonData.entry) : workspace.imported.contentText;
        const branches = [];
        if (workspace.baseline) branches.push({ buffer: await readFile(workspace.baseline.resultPath), branchUuid: workspace.baseline.uuid, parentBranchUuid: null, forkTime: null, label: 'Baseline' });
        const run = scenarioKey ? workspace.scenarios.get(scenarioKey) : null;
        if (run && workspace.baseline) {
            branches.push({ buffer: await readFile(run.child.resultPath), branchUuid: run.uuid, parentBranchUuid: workspace.baseline.uuid, forkTime: run.forkTime, label: run.scenario.name });
        }
        return encodeProjectFile(contentText, { resultBranches: branches.length ? branches : null });
    }
    const keyFor = (workspace, scenarioId) => {
        if (!scenarioId) return null;
        const matches = [...workspace.scenarios.keys()].filter((key) => key.startsWith(`${scenarioId}|`));
        return matches.at(-1) ?? null;
    };

    ipcMain.handle('launcherOpenInCanvas', guarded(async ({ addon, workspace, projectWindow }, { scenarioId = null, focus = true, silent = false, session }) => {
        needs(addon, 'model.open');
        if (!workspace.imported) throw new LocalizedError('launcher.importFirst');
        // A launcher with project.data may keep its session with the project it opens: saved with it, restored from it.
        let addonData = null;
        if (session !== undefined) {
            needs(addon, 'project.data');
            addonData = { addonId: addon.manifest.addonId, entry: buildSessionEntry({ addon: addon.manifest, window: session, inputs: [...workspace.pending.values()] }) };
        }
        // Tell the project window a project is on its way before building it (which takes seconds for a large one): a
        // save there waits for it, rather than writing the project as it was before this change.
        if (!projectWindow.isDestroyed()) projectWindow.webContents.send('launcherOpenProjectPending');
        let payload;
        try {
            payload = await decodeProjectForRenderer(await buildProject(workspace, keyFor(workspace, scenarioId), addonData));
        } catch (error) {
            if (!projectWindow.isDestroyed()) projectWindow.webContents.send('launcherOpenProjectAbandoned');
            throw error;
        }
        if (projectWindow.isDestroyed()) throw new LocalizedError('launcher.projectClosed');
        projectWindow.webContents.send('launcherOpenProject', { ...payload, silent, addonName: addon.manifest.name, suggestedFilename: `${addon.manifest.name.replaceAll(/[^A-Za-z0-9]+/g, '')}.kjt` });
        if (focus) {
            projectWindow.show();
            projectWindow.focus();
        }
        return {};
    }));

    // Save as component (docs/proposals/solverPlugins.md, recommendation 8): the imported model, which must have ports, written as a
    // component file the person chooses, which Add › Component from file… places in any model. The model alone, without runs or session.
    ipcMain.handle('launcherSaveComponent', guarded(async ({ addon, workspace, projectWindow }) => {
        needs(addon, 'component.save');
        if (!workspace.imported) throw new LocalizedError('launcher.importFirst');
        const suggested = importedComponentFileName(workspace.imported.document);
        const chosen = await dialog.showSaveDialog(projectWindow, {
            title: t('dialog.saveComponent'), defaultPath: suggested, filters: [{ name: t('dialog.filter.component'), extensions: ['kjt'] }]
        });
        if (chosen.canceled || !chosen.filePath) return { saved: false };
        const path = chosen.filePath.toLowerCase().endsWith('.kjt') ? chosen.filePath : `${chosen.filePath}.kjt`;
        const bytes = await encodeProjectFile(workspace.imported.contentText);
        await (atomicWriteFile ?? writeFile)(path, bytes);
        announceComponentFileChanged(path);
        return { saved: true, fileName: basename(path) };
    }));

    // Keeps the window's session with the open project without opening a model (with `requires: ["keepSession"]`): work
    // in the window before anything is built (sites placed on a map, say) is then saved with the project, and restored.
    ipcMain.handle('launcherKeepSession', guarded(async ({ addon, workspace, projectWindow }, { session }) => {
        needs(addon, 'project.data');
        if (projectWindow.isDestroyed()) throw new LocalizedError('launcher.projectClosed');
        const entry = buildSessionEntry({ addon: addon.manifest, window: session, inputs: [...workspace.pending.values()] });
        keepAddonData(projectWindow, addon.manifest.addonId, entry);
        return {};
    }));

    // Restores the session this launcher kept with the open project: its input files become the pending files again
    // (so its importer can run as before, offline), and the window gets back the state it saved.
    ipcMain.handle('launcherRestoreSession', guarded(async ({ addon, workspace, projectWindow }) => {
        needs(addon, 'project.data');
        if (projectWindow.isDestroyed()) throw new LocalizedError('launcher.projectClosed');
        const entry = await requestAddonData({ ipcMain, projectWindow, addonId: addon.manifest.addonId, timeoutMilliseconds: addonDataRequestMilliseconds });
        const inputs = sessionInputs(entry, addon.manifest.contributes?.importers);
        if (!inputs) return { session: null };
        workspace.pending.clear();
        for (const { key, file } of inputs) workspace.pending.set(key, file);
        workspace.imported = null;
        await releaseRuns(workspace);
        return {
            session: entry.window ?? null, savedAt: entry.savedAt ?? null, addonVersion: entry.addonVersion ?? null,
            inputs: inputs.map(({ file }) => ({ role: file.role, name: file.name, bytes: file.bytes, ...(file.url ? { url: file.url, retrievedAt: file.retrievedAt } : {}), ...(file.source ? { derivedFrom: file.source } : {}) }))
        };
    }));

    ipcMain.handle('launcherExportResults', guarded(async ({ addon, workspace, state }, { scenarioId = null, summaryCsv = '' }) => {
        needs(addon, 'results.export');
        if (!workspace.imported) throw new LocalizedError('launcher.importFirst');
        if (!workspace.baseline) throw new LocalizedError('launcher.runFirst');
        const scenarioKey = keyFor(workspace, scenarioId);
        const run = scenarioKey ? workspace.scenarios.get(scenarioKey) : null;
        const chosen = await dialog.showOpenDialog(state.launcherWindow, { title: t('launcher.dialog.resultsFolder'), properties: ['openDirectory', 'createDirectory'] });
        if (chosen.canceled || !chosen.filePaths[0]) return { exported: false };
        const stamp = new Date().toISOString().replaceAll(/[:.]/g, '-').slice(0, 19);
        const folder = join(chosen.filePaths[0], `stress-test-${stamp}`);
        await mkdir(folder, { recursive: true });
        const { document, contentText } = workspace.imported;
        const branches = [{ label: 'Baseline', samples: workspace.baseline.result.samples }];
        if (run) branches.push({ label: run.scenario.name, samples: run.samples });
        const written = {};
        const put = async (name, data) => { await writeFile(join(folder, name), data); written[name] = { sha256: sha256(data), bytes: Buffer.byteLength(data) }; };
        await put('results.csv', resultsToCsv(branches, document));
        if (summaryCsv) await put('summary.csv', String(summaryCsv).slice(0, 200000));
        await put('project.kjt', await buildProject(workspace, scenarioKey));
        const manifest = buildRunManifest({
            appVersion: app.getVersion(), addon: addon.manifest, importerId: workspace.imported.importerId,
            importerOptions: workspace.imported.options, overrides: run?.overrides ?? null,
            inputs: [...workspace.pending.values()], contentText, document, config: workspace.baseline.config,
            scenario: run?.scenario ?? null, chosenEntity: run?.entity ?? null,
            interventions: run?.interventions ?? [], files: written
        });
        await writeFile(join(folder, 'run-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
        return { exported: true, folder, files: [...Object.keys(written), 'run-manifest.json'] };
    }));

    ipcMain.handle('launcherOpenPage', guarded(async ({ addon, state }, { pageId }) => {
        needs(addon, 'pages.open');
        const page = declared(addon.manifest.contributes?.pages, 'pageId', pageId, 'page');
        const target = insidePackage(addon, page.entry);
        state.launcherPages ??= new Map();
        const existing = state.launcherPages.get(pageId);
        if (existing && !existing.isDestroyed()) { existing.show(); existing.focus(); return {}; }
        const window = new BrowserWindow({
            width: 860, height: 760, title: page.label, icon: iconPath, backgroundColor: '#f5f3ee', autoHideMenuBar: true,
            ...windowShowOption(),
            webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
        });
        window.setMenu(null);
        window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        window.webContents.on('will-navigate', (navigation) => navigation.preventDefault());
        state.launcherPages.set(pageId, window);
        window.on('closed', () => state.launcherPages.delete(pageId));
        await window.loadFile(target);
        return {};
    }));

    return { openLauncher };
}
