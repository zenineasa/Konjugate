/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// Building an installed FMU from its sources on this computer, and the builds kept (docs/proposals/sourceFmuImport.md, stage 3). The engine
// builds it (`konjugate buildFmu`, engine/src/fmuResolution.cpp; docs/engineCli.md), as it builds one for a run given --build-fmus: the plan,
// the C compiler, the key, the record and the pointer are the engine's alone. A build lives in `fmuBuilds/<key>/` beside the installed FMUs
// (`<packages>/fmuBuilds`, next to `<packages>/fmus`): the library, `build.json` (what was built, with which compiler and arguments, when, and
// the library's SHA-256) and `build.log`. `byArchive/<archive SHA-256>.json` points at an archive's latest build (`key`) and at the latest
// build for each modelIdentifier (`byIdentifier`), which the engine's resolver runs when the FMU has no binary for this computer; it is
// checked against its SHA-256 first. The project keeps the FMU as it came: nothing here writes into the installed FMU or the project.
// Konjugate asks before the first build of an archive on this computer (decision 3); `confirmed.json` keeps the archives it may build.
// What is left here is what the cards and Settings do with the builds kept: run one in place of the FMU's own binary or not, save the FMU
// with one, say and clear them, show a build's log.

import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { parseModelDescription } from './fmiModelDescription.mjs';
import { binaryDirectoryCandidates, platformTuple } from './fmiBinary.mjs';
import { unzipSync, zipSync } from 'fflate';
import { renameRetrying } from './renameRetrying.mjs';
import { LocalizedError, localizedMessage, t } from './i18n.mjs';
import { appEventEnvironment, appEventReader } from './engineAdapter.mjs';
import { fmuRefusalError, sayEngineMessage } from './fmuRefusals.mjs';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

// A small file the cache rewrites (the archives confirmed, an archive's pointer) written whole: to a file of its own, then renamed over
// the old one, so a build reading it meanwhile reads the old file or the new one, never a half-written one.
async function writeJsonWhole(path, value) {
    const partial = `${path}.${process.pid}.${randomUUID()}.partial`;
    try {
        await writeFile(partial, JSON.stringify(value));
        await renameRetrying(partial, path);
    } catch (error) {
        await rm(partial, { force: true });
        throw error;
    }
}

// Each cache file's read-modify-write in turn, within this process. `task` runs once the tasks before it on `path` have finished, whether
// they succeeded or not.
const fileTasks = new Map();
function inTurn(path, task) {
    const previous = fileTasks.get(path) ?? Promise.resolve();
    const result = previous.catch(() => {}).then(task);
    const settled = result.catch(() => {});
    fileTasks.set(path, settled);
    settled.then(() => { if (fileTasks.get(path) === settled) fileTasks.delete(path); });
    return result;
}

export function buildsDirectoryOf(fmuDirectory) {
    return resolve(fmuDirectory, 'fmuBuilds');
}

// The installed FMU's folder, refused when the reference would lead out of the library's fmus/.
function installedFmuRoot(fmuDirectory, guid, version) {
    const fmusRoot = resolve(fmuDirectory, 'fmus');
    const fmuRoot = resolve(fmusRoot, guid, version);
    if (!fmuRoot.startsWith(`${fmusRoot}${sep}`)) throw new LocalizedError('fmuBuild.unsafeReference');
    return fmuRoot;
}

async function installedFmu(fmuDirectory, guid, version) {
    const fmuRoot = installedFmuRoot(fmuDirectory, guid, version);
    const description = parseModelDescription(await readFile(resolve(fmuRoot, 'modelDescription.xml'), 'utf8'));
    const meta = JSON.parse(await readFile(resolve(fmuRoot, 'fmuMeta.json'), 'utf8').catch(() => '{}'));
    const archiveSha256 = meta.archiveSha256 ?? sha256(await readFile(resolve(fmuRoot, 'archive.fmu')));
    return { fmuRoot, description, meta, archiveSha256 };
}

// A cached build, when its record and library are there and the library is the one recorded; null otherwise (a corrupted or partial
// build is not used).
export async function cachedBuild(buildsDirectory, key) {
    const folder = resolve(buildsDirectory, key);
    const record = JSON.parse(await readFile(resolve(folder, 'build.json'), 'utf8').catch(() => 'null'));
    if (!record?.library) return null;
    const library = await readFile(resolve(folder, record.library)).catch(() => null);
    if (!library || sha256(library) !== record.librarySha256) return null;
    return { record, libraryPath: resolve(folder, record.library), library };
}

// The build the resolver runs for an archive on this computer: the latest one built, checked, for this platform.
// `preferredOnly` (an FMU that has a binary of its own for this computer): only a build the person chose to run in its place (stage 5,
// Build from its sources on request), until Use its own binary. `modelIdentifier`: only a build named by it, the one the node's interface
// is built as (an archive built before builds were kept per identifier has only `key`, taken when its record names that identifier).
export async function currentBuildFor(fmuDirectory, archiveSha256, tuple = platformTuple(), { preferredOnly = false, modelIdentifier = null } = {}) {
    const builds = buildsDirectoryOf(fmuDirectory);
    const pointer = await readPointer(builds, archiveSha256);
    if (!pointer || (preferredOnly && !pointer.preferred)) return null;
    const key = modelIdentifier === null ? pointer.key : pointer.byIdentifier?.[modelIdentifier] ?? pointer.key;
    const cached = await cachedBuild(builds, key);
    if (!cached || cached.record.tuple !== tuple || cached.record.archiveSha256 !== archiveSha256) return null;
    if (modelIdentifier !== null && cached.record.modelIdentifier !== modelIdentifier) return null;
    return { ...cached, preferred: Boolean(pointer.preferred) };
}

async function readPointer(builds, archiveSha256) {
    if (!/^[0-9a-f]{64}$/.test(String(archiveSha256))) return null;
    const pointer = JSON.parse(await readFile(resolve(builds, 'byArchive', `${archiveSha256}.json`), 'utf8').catch(() => 'null'));
    if (!pointer?.key || !/^[0-9a-f]{64}$/.test(pointer.key)) return null;
    // Only keys are followed: an entry that is not one is dropped.
    const byIdentifier = Object.fromEntries(Object.entries(pointer.byIdentifier && typeof pointer.byIdentifier === 'object' ? pointer.byIdentifier : {})
        .filter(([, key]) => typeof key === 'string' && /^[0-9a-f]{64}$/.test(key)));
    return { key: pointer.key, ...(pointer.preferred ? { preferred: true } : {}), ...(Object.keys(byIdentifier).length ? { byIdentifier } : {}) };
}

// Whether an FMU's kept build runs in place of its own binary (Build from its sources) or not (Use its own binary).
export async function setBuildPreferred(fmuDirectory, archiveSha256, preferred) {
    const builds = buildsDirectoryOf(fmuDirectory);
    const path = resolve(builds, 'byArchive', `${archiveSha256}.json`);
    return inTurn(path, async () => {
        const pointer = await readPointer(builds, archiveSha256);
        if (!pointer) return false;
        await writeJsonWhole(path, { key: pointer.key, ...(preferred ? { preferred: true } : {}), ...(pointer.byIdentifier ? { byIdentifier: pointer.byIdentifier } : {}) });
        return true;
    });
}

// The installed FMU as a new .fmu with this computer's build of it among its binaries (Save FMU with this computer's binary…): the
// archive it was installed from, unchanged but for the library added under this computer's binaries/ folder (the FMU's own standard's
// name), replacing one there. `{ buffer, fileName, directory }`, or null when it has no build here.
export async function fmuWithThisComputersBinary(fmuDirectory, guid, version) {
    const fmu = await installedFmu(fmuDirectory, guid, version);
    const built = await currentBuildFor(fmuDirectory, fmu.archiveSha256);
    if (!built) return null;
    const files = unzipSync(new Uint8Array(await readFile(resolve(fmu.fmuRoot, 'archive.fmu'))));
    const directory = binaryDirectoryCandidates(fmu.description.fmiVersion)[0];
    files[`binaries/${directory}/${built.record.library}`] = new Uint8Array(built.library);
    return { buffer: Buffer.from(zipSync(files, { level: 6 })), fileName: `${fmu.description.modelName}.fmu`, directory };
}

// What the builds kept on this computer take: `{ count, bytes }`, for Settings.
export async function buildsKept(fmuDirectory) {
    const builds = buildsDirectoryOf(fmuDirectory);
    let count = 0;
    let bytes = 0;
    for (const entry of await readdir(builds, { withFileTypes: true }).catch(() => [])) {
        if (!entry.isDirectory() || !/^[0-9a-f]{64}$/.test(entry.name)) continue;
        count += 1;
        for (const file of await readdir(resolve(builds, entry.name), { withFileTypes: true }).catch(() => [])) {
            if (file.isFile()) bytes += (await stat(resolve(builds, entry.name, file.name))).size;
        }
    }
    return { count, bytes };
}

// The archives this computer may build without asking (the engine adds one when the person says yes to its first build).
export async function confirmedArchives(builds) {
    return new Set(JSON.parse(await readFile(resolve(builds, 'confirmed.json'), 'utf8').catch(() => '[]')));
}

// Runs the engine's buildFmu once: its report, with its progress handed on as it comes. A cancel ends the engine's standard input, which stops
// the build before its next step; the caller is told at once.
function runBuild(engine, args, reportPath, { onProgress, onToolchainProgress, signal, environment }) {
    return new Promise((done) => {
        const child = spawn(engine, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, ...appEventEnvironment, ...environment } });
        const events = appEventReader(onToolchainProgress);
        let stdout = '';
        let name = null;
        let finished = false;
        const finish = (outcome) => {
            if (finished) return;
            finished = true;
            signal?.removeEventListener('abort', abort);
            done(outcome);
        };
        const abort = () => {
            child.stdin.end();
            finish({ status: 'cancelled', name });
        };
        if (signal?.aborted) abort();
        else signal?.addEventListener('abort', abort, { once: true });
        child.stdin.on('error', () => {});
        child.stdout.on('data', (chunk) => {
            stdout += chunk;
            let newline;
            while ((newline = stdout.indexOf('\n')) >= 0) {
                const line = stdout.slice(0, newline).trim();
                stdout = stdout.slice(newline + 1);
                const building = /^building: (.*)$/.exec(line);
                if (building) name = building[1];
                const step = /^step (\d+) of (\d+): (.*)$/.exec(line);
                if (step) onProgress?.({ step: Number(step[1]), count: Number(step[2]), what: step[3], name });
            }
        });
        child.stderr.on('data', (chunk) => events.append(chunk));
        child.on('error', (error) => finish({ status: 'failed', name, message: error.message }));
        child.on('close', async (code) => {
            const report = JSON.parse(await readFile(reportPath, 'utf8').catch(() => 'null'));
            if (report) finish(report);
            else finish({ status: 'failed', name, message: events.diagnostics().replace(/^ENGINE_FAILURE: /m, '') || t('engine.process.exitedBuildingFmu', { code: String(code) }) });
        });
    });
}

// The engine's report as the card takes it: its sentences in the person's language.
function outcomeOf(report) {
    const { status, name } = report;
    if (status === 'built' || status === 'cached') return { status, name, record: report.record, libraryPath: report.libraryPath, notes: (report.notes ?? []).map(sayEngineMessage) };
    if (status === 'refused') {
        const code = String(report.code ?? '').toLowerCase().replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
        const refusal = fmuRefusalError({ code, values: report.values });
        return { status, name, message: refusal ? localizedMessage(refusal) : report.message };
    }
    if (status === 'failed') return { status, name, message: report.message || t('fmuBuild.compilerSilent'), ...(report.log !== undefined ? { log: report.log } : {}) };
    return { status, name };
}

// Builds the installed FMU `guid`/`version` from its sources, or finds its build, with the engine (`engine`, its executable). The C compiler
// is the one the app's Settings › Providers name (`environment.KONJUGATE_PROVIDER_SETTINGS`), else this computer's, as the engine finds it;
// `compiler` ({ compiler }, a C compiler) names one instead. `folders` ({ toolchains, cache }) are the app's. `confirm(summary)` is asked
// before the first build of an archive (it resolves true to build); `onProgress({ step, count, what, name })` follows the build;
// `onToolchainProgress` follows Konjugate's compiler made ready; `signal` cancels it (the file being compiled finishes first). `force` builds
// again even when a build is kept (Rebuild); `prefer` runs the build in place of the FMU's own binary. `fmuInterface` ("coSimulation" or
// "modelExchange", null for the FMU's default) is the interface a node runs it in: the build is for that interface's sources and named by its
// modelIdentifier, kept beside a build for the other. `timeoutSeconds` stops the whole build after that long (five minutes when null).
// Returns `{ status, ... }`: "cached" or "built" with `record` and `libraryPath`; "declined"; "cancelled"; "refused" with `message`
// (why it cannot be built); "failed" with `message` (the compiler's first error) and `log`.
export async function buildInstalledFmu({
    fmuDirectory, guid, version, engine, compiler = null, force = false, prefer = false, confirm = async () => true,
    onProgress = null, onToolchainProgress = null, signal = null, fmuInterface = null, folders = {}, environment = {}, timeoutSeconds = null
}) {
    const fmuRoot = installedFmuRoot(fmuDirectory, guid, version);
    const directory = await mkdtemp(join(tmpdir(), 'konjugateFmuBuild-'));
    try {
        const reportPath = join(directory, 'build.json');
        const run = (confirmed) => runBuild(engine, [
            'buildFmu', fmuRoot, '--library', resolve(fmuDirectory),
            ...(folders.toolchains ? ['--toolchains', folders.toolchains] : []),
            ...(folders.cache ? ['--cache', folders.cache] : []),
            ...(fmuInterface === 'coSimulation' || fmuInterface === 'modelExchange' ? ['--interface', fmuInterface] : []),
            ...(compiler?.compiler ? ['--compiler', compiler.compiler] : []),
            ...(timeoutSeconds ? ['--timeout', String(timeoutSeconds)] : []),
            ...(force ? ['--rebuild'] : []), ...(prefer ? ['--prefer'] : []), ...(confirmed ? ['--confirmed'] : []),
            '--progress', '--stop-on-stdin-end', '--report', reportPath
        ], reportPath, { onProgress, onToolchainProgress, signal, environment });
        const first = await run(false);
        if (first.status !== 'confirm') return outcomeOf(first);
        if (!await confirm({ ...first.summary, notes: (first.summary.notes ?? []).map(sayEngineMessage) })) return { status: 'declined', name: first.name };
        await rm(reportPath, { force: true });
        return outcomeOf(await run(true));
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

// A build's log, for Show build log.
export async function buildLog(fmuDirectory, archiveSha256) {
    const builds = buildsDirectoryOf(fmuDirectory);
    const pointer = await readPointer(builds, archiveSha256);
    return pointer ? readFile(resolve(builds, pointer.key, 'build.log'), 'utf8').catch(() => null) : null;
}

// Removes the builds of an archive (an FMU uninstalled), or every build (Settings' Clear FMU builds, with `archiveSha256` null).
export async function removeBuilds(fmuDirectory, archiveSha256 = null) {
    const builds = buildsDirectoryOf(fmuDirectory);
    if (archiveSha256 === null) {
        await rm(builds, { recursive: true, force: true });
        return;
    }
    for (const entry of await readdir(builds, { withFileTypes: true }).catch(() => [])) {
        if (!entry.isDirectory() || !/^[0-9a-f]{64}$/.test(entry.name)) continue;
        const record = JSON.parse(await readFile(resolve(builds, entry.name, 'build.json'), 'utf8').catch(() => 'null'));
        if (record?.archiveSha256 === archiveSha256) await rm(resolve(builds, entry.name), { recursive: true, force: true });
    }
    await rm(resolve(builds, 'byArchive', `${archiveSha256}.json`), { force: true });
    await inTurn(resolve(builds, 'confirmed.json'), async () => {
        const confirmed = await confirmedArchives(builds);
        if (confirmed.delete(archiveSha256)) await writeJsonWhole(resolve(builds, 'confirmed.json'), [...confirmed]);
    });
}
