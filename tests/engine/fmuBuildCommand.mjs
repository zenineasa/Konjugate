/* Copyright © 2027 Zenin Easa Panthakkalakath */

// The FMU card's Build button goes through the engine (`konjugate buildFmu`, engine/src/fmuResolution.cpp; src/fmuBuilds.mjs spawns it).
// Against the app's former JS build (tests/engine/fixtures/fmuBuildsReference.mjs, which compiled with the engine's buildFmuSources), on the
// PID controller example's FMU with its binaries taken out (an OpenModelica FMU, so its recipe too):
//   1. The same question before the first build (the summary), the same progress, the same key, record (but when it was built and the library's
//      SHA-256), log, pointer and confirmed archives; a second build is the kept one; declining builds nothing.
//   2. Rebuild builds again, Build from its sources (prefer) marks the pointer; Cancel stops at once and the engine leaves no lock.
//   3. The same refusals, in the person's language through their messageKey: no build information, a library, a compile error's first
//      line (and the whole log); MSVC given for OpenModelica's sources, another compiler found.
//   4. Archives confirmed by several engines at once are all kept.
//
//   node tests/engine/fmuBuildCommand.mjs [path/to/konjugateEngine]

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync, zipSync } from 'fflate';
import { buildInstalledFmu, buildsDirectoryOf, buildLog, confirmedArchives, currentBuildFor } from '../../src/fmuBuilds.mjs';
import { buildInstalledFmu as referenceBuild } from './fixtures/fmuBuildsReference.mjs';
import { findCCompiler } from './fixtures/fmuSourceBuildReference.mjs';
import { installFmuArchive } from '../../src/fmuPackage.mjs';
import { useLanguage } from '../../src/i18n.mjs';

const root = join(import.meta.dirname, '..', '..');
const engine = process.argv[2] ?? join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
const sdkPath = join(root, 'engine');
const compiler = await findCCompiler(process.env.KONJUGATE_CXX ? { cxxOverride: process.env.KONJUGATE_CXX } : {});
if (compiler.message) {
    console.log(`  (skipping buildFmu: no C compiler here -- ${compiler.message})`);
    process.exit(0);
}
// No Settings › Providers file: the compiler is the one given, as the reference is given it.
const environment = { KONJUGATE_PROVIDER_SETTINGS: join(tmpdir(), 'konjugate-no-provider-settings.json') };
const work = await mkdtemp(join(tmpdir(), 'konjugateFmuBuildCommand-'));
const pid = new Uint8Array(await readFile(join(root, 'examples', 'pidController', 'PidController.fmu')));
const archiveOf = (change = () => {}, keep = (name) => !name.startsWith('binaries/')) => {
    const files = Object.fromEntries(Object.entries(unzipSync(pid)).filter(([name]) => keep(name)));
    change(files);
    return Buffer.from(zipSync(files));
};
let folders = 0;
const freshLibrary = async (archive) => {
    const directory = join(work, `library-${folders++}`);
    const installed = await installFmuArchive(archive, { directory });
    return { directory, installed };
};
const engineBuild = ({ directory, installed }, extra = {}) => buildInstalledFmu({ fmuDirectory: directory, guid: installed.guid, version: installed.version, engine, compiler, environment, ...extra });
const jsBuild = ({ directory, installed }, extra = {}) => referenceBuild({ fmuDirectory: directory, guid: installed.guid, version: installed.version, engine, sdkPath, compiler, ...extra });
// A library is not the same bytes from one build folder to another (two builds by the former JS differ too: the linker names the objects'
// folder), so its SHA-256 is not compared; its record's is checked against it when it runs.
const withoutTime = ({ builtAt, librarySha256, ...record }) => record;
const portableLog = (text) => text.replaceAll(/building-[0-9a-zA-Z]+/g, 'building-*');
const lines = [];

try {
    // 1. The same build, from the same question.
    const sourcesOnly = archiveOf();
    const [before, after] = [await freshLibrary(sourcesOnly), await freshLibrary(sourcesOnly)];
    const asked = { js: [], engine: [] };
    const progress = { js: [], engine: [] };
    const declined = await engineBuild(after, { confirm: async (summary) => { asked.engine.push(summary); return false; } });
    assert.deepEqual(declined, { status: 'declined', name: 'PidController' });
    assert.deepEqual(await readdir(buildsDirectoryOf(after.directory)).catch(() => []), [], 'Declining builds nothing and confirms nothing.');
    const js = await jsBuild(before, { confirm: async (summary) => { asked.js.push(summary); return true; }, onProgress: (step) => progress.js.push(step) });
    const built = await engineBuild(after, { confirm: async (summary) => { asked.engine.push(summary); return true; }, onProgress: (step) => progress.engine.push(step) });
    assert.equal(js.status, 'built', js.message);
    assert.equal(built.status, 'built', built.message);
    assert.deepEqual(asked.engine[0], asked.js[0], 'The same question before the first build.');
    assert.deepEqual(asked.engine[1], asked.js[0]);
    assert.deepEqual(progress.engine, progress.js, 'The same steps said.');
    assert.ok(progress.engine.length > 2 && progress.engine.every((step) => step.name === 'PidController'));
    assert.deepEqual(withoutTime(built.record), withoutTime(js.record), 'The same key and record.');
    assert.deepEqual(built.notes, js.notes);
    const jsBuilds = buildsDirectoryOf(before.directory);
    const engineBuilds = buildsDirectoryOf(after.directory);
    const archiveSha256 = js.record.archiveSha256;
    assert.equal(portableLog(await buildLog(after.directory, archiveSha256)), portableLog(await buildLog(before.directory, archiveSha256)), 'The same log.');
    assert.deepEqual(await readFile(join(engineBuilds, 'byArchive', `${archiveSha256}.json`), 'utf8'), await readFile(join(jsBuilds, 'byArchive', `${archiveSha256}.json`), 'utf8'));
    assert.deepEqual(await confirmedArchives(engineBuilds), await confirmedArchives(jsBuilds));
    assert.deepEqual((await readdir(engineBuilds)).sort(), (await readdir(jsBuilds)).sort(), 'The same files in the builds folder.');
    const again = await engineBuild(after, { confirm: async () => { throw new Error('a kept build asks nothing'); }, onProgress: () => { throw new Error('a kept build builds nothing'); } });
    assert.deepEqual(again, { ...built, status: 'cached' });
    lines.push(`the same question, ${progress.engine.length} steps, key, record, log and pointer as the app's former build; kept, declined`);

    // 2. Rebuild, prefer, Cancel.
    const rebuilt = await engineBuild(after, { force: true, prefer: true });
    assert.equal(rebuilt.status, 'built');
    assert.equal(rebuilt.record.key, built.record.key);
    assert.notEqual(rebuilt.record.builtAt, built.record.builtAt);
    assert.equal((await currentBuildFor(after.directory, archiveSha256)).preferred, true);
    const controller = new AbortController();
    const started = Date.now();
    const cancelled = await engineBuild(after, { force: true, signal: controller.signal, onProgress: () => controller.abort() });
    assert.deepEqual(cancelled, { status: 'cancelled', name: 'PidController' });
    assert.ok(Date.now() - started < 60_000);
    // The engine finishes the file it is compiling, then takes its lock and folder away.
    for (let waited = 0; (await readdir(engineBuilds)).some((name) => name.endsWith('.lock') || name.startsWith('building-')); waited += 100) {
        assert.ok(waited < 60_000, 'The engine left its lock.');
        await new Promise((done) => setTimeout(done, 100));
    }
    assert.ok(await stat(rebuilt.libraryPath), 'A cancelled rebuild keeps the build before it.');
    // A lock left by an engine that was killed (its process ended) is taken over at once, not after ten minutes; one whose holder is still
    // running is waited for until its time is past.
    const { hostname } = await import('node:os');
    const lockPath = join(engineBuilds, `${built.record.key}.lock`);
    const ended = spawnSync(process.execPath, ['-e', '']).pid;
    await writeFile(lockPath, `${ended} ${hostname().replace(/\s/g, '_')} ${Math.floor(Date.now() / 1000) + 3600}\n`);
    const takenAt = Date.now();
    assert.equal((await engineBuild(after, { force: true })).status, 'built', 'A dead engine\'s lock is taken over.');
    assert.ok(Date.now() - takenAt < 60_000);
    await writeFile(lockPath, `${process.pid} ${hostname().replace(/\s/g, '_')} ${Math.floor(Date.now() / 1000) + 2}\n`);
    assert.equal((await engineBuild(after, { force: true })).status, 'built', 'A live holder\'s lock is taken over once its time is past.');
    lines.push('rebuild, prefer, cancel, a dead or expired lock taken over');

    // 3. Refusals, the same words; and in another language.
    const same = async (archive, expected) => {
        const one = await freshLibrary(archive);
        const two = await freshLibrary(archive);
        const never = async () => { throw new Error('nothing may be asked'); };
        const fromJs = await jsBuild(one, { confirm: never });
        const fromEngine = await engineBuild(two, { confirm: never });
        assert.equal(fromEngine.status, fromJs.status);
        assert.equal(fromEngine.message, fromJs.message);
        assert.match(fromEngine.message, expected);
        return two;
    };
    await same(archiveOf(() => {}, (name) => !name.startsWith('binaries/') && !name.endsWith('/PidController.c')), /^Konjugate cannot build PidController: it lists PidController.c, which is not in its sources/);
    const noInformation = await same(archiveOf((files) => {
        files['modelDescription.xml'] = new TextEncoder().encode(new TextDecoder().decode(files['modelDescription.xml']).replace(/<SourceFiles>[\s\S]*?<\/SourceFiles>/g, ''));
    }, (name) => !name.startsWith('sources/')), /^PidController carries no build information/);
    await same(archiveOf((files) => {
        files['sources/buildDescription.xml'] = new TextEncoder().encode('<fmiBuildDescription fmiVersion="3.0"><BuildConfiguration modelIdentifier="PidController"><SourceFileSet><SourceFile name="PidController.c"/></SourceFileSet><Library name="sundials"/></BuildConfiguration></fmiBuildDescription>');
    }), /^Konjugate cannot build PidController: it needs the library sundials/);
    await useLanguage('de', { unreviewed: true });
    try {
        const german = await engineBuild(noInformation, { confirm: async () => false });
        const { t } = await import('../../src/i18n.mjs');
        assert.equal(german.message, t('fmuBuild.noInformation', { name: 'PidController' }));
        assert.doesNotMatch(german.message, /carries no build information/);
    } finally {
        await useLanguage('en');
    }
    // A compiler that fails: its first error, and the whole log.
    const fake = join(work, 'fakecc');
    await writeFile(fake, '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "fakecc 1.0"; exit 0; fi\necho "PidController.c:1:1: error: expected something" >&2\necho "1 error generated." >&2\nexit 1\n');
    await chmod(fake, 0o755);
    if (process.platform !== 'win32') {
        const failing = { compiler: fake, flavor: 'gcc', banner: 'fakecc 1.0' };
        const one = await freshLibrary(sourcesOnly);
        const two = await freshLibrary(sourcesOnly);
        const fromJs = await jsBuild(one, { compiler: failing });
        const fromEngine = await engineBuild(two, { compiler: failing });
        assert.equal(fromEngine.status, 'failed');
        assert.equal(fromEngine.message, fromJs.message);
        assert.equal(fromEngine.message, 'PidController.c:1:1: error: expected something');
        assert.equal(fromEngine.log, fromJs.log);
        assert.deepEqual((await readdir(buildsDirectoryOf(two.directory))).filter((name) => name !== 'confirmed.json'), [], 'A failed build leaves nothing but its confirmation.');
        lines.push('a failed compile\'s first error and log');

        // MSVC given for OpenModelica's sources: another compiler (GCC or clang) is found and named in the question.
        const cl = join(work, 'cl');
        await writeFile(cl, '#!/bin/sh\necho "Microsoft (R) C/C++ Optimizing Compiler Version 19.52.37029 for x64" >&2\nexit 0\n');
        await chmod(cl, 0o755);
        const msvc = { compiler: cl, flavor: 'msvc', banner: 'Microsoft (R) C/C++ Optimizing Compiler Version 19.52.37029 for x64' };
        const [three, four] = [await freshLibrary(sourcesOnly), await freshLibrary(sourcesOnly)];
        const questions = [];
        const jsSwitched = await jsBuild(three, { compiler: msvc, confirm: async (summary) => { questions.push(summary); return false; } });
        const engineSwitched = await engineBuild(four, { compiler: msvc, confirm: async (summary) => { questions.push(summary); return false; } });
        assert.equal(jsSwitched.status, 'declined');
        assert.equal(engineSwitched.status, 'declined');
        assert.notEqual(questions[1].compiler, cl);
        assert.deepEqual(questions[1], questions[0]);
        lines.push('MSVC given for OpenModelica\'s sources');

        // 4. Archives confirmed by engines at once: each engine confirms its own (and then fails to compile, quickly).
        const many = join(work, 'many');
        const installs = [];
        for (let index = 0; index < 8; index += 1) {
            installs.push({ directory: many, installed: await installFmuArchive(archiveOf((files) => { files[`documentation/copy${index}.txt`] = new TextEncoder().encode(String(index)); }), { directory: many, version: `1.0.${index}` }) });
        }
        const outcomes = await Promise.all(installs.map((install) => engineBuild(install, { compiler: failing })));
        assert.ok(outcomes.every((outcome) => outcome.status === 'failed'), JSON.stringify(outcomes.map((outcome) => outcome.status)));
        assert.equal((await confirmedArchives(buildsDirectoryOf(many))).size, 8, 'Every archive confirmed at once is kept.');
        lines.push('eight archives confirmed at once');
    }
    console.log(`✓ buildFmu: ${lines.join('; ')}; the refusals as the app said them, in German too.`);
} finally {
    await rm(work, { recursive: true, force: true });
}
