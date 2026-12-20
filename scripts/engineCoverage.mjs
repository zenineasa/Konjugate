// Copyright © 2026 Zenin Easa Panthakkalakath

// The C++ engine's coverage, the counterpart of scripts/coverageReport.mjs for src/:
//
//   npm run coverage:engine                          builds the coverage engine, runs its tests with counting on, then reports
//   node scripts/engineCoverage.mjs --report-only    reports again from the profiles already in out/coverage/engine/
//   node scripts/engineCoverage.mjs --zig            the scripts and release checks build with Konjugate's own compiler, Zig, as the
//                                                    app does where a computer has none (packed first: node scripts/packToolchains.mjs
//                                                    --toolchain zig); the coverage workflow runs it this way
//
// The engine is built with Clang's source-based coverage (the "coverage" preset of engine/CMakePresets.json, out/engine-coverage/; not
// on Windows), and the same tests as npm run test:engine run against it: ctest, then every script of scripts/engineTestScripts.mjs;
// then the release checks (scripts/runReleaseChecks.mjs: code and FMU export fidelity, the FMU round trip, FMU import, the accuracy
// benchmarks), which test:engine leaves out because they need a C++ compiler, Python and FMPy. What they skip for a missing tool is
// said in their summary and goes unmeasured; a check that fails is named with the other failures.
// Each process writes its counts to out/coverage/engine/profiles/ (LLVM_PROFILE_FILE); llvm-profdata merges them and llvm-cov reads
// them against every executable the build made. A failing test does not stop the run: what ran is measured, and the failures are named.
//
// Counted: the engine's own sources, engine/src/, engine/include/ and engine/sdk/. Not counted: its tests (engine/tests/), the vendored
// FMI headers (engine/include/fmi2/, fmi3/, fmiStandard/) and everything outside engine/. A source file no executable here compiles in
// cannot be measured this way, and is listed apart rather than counted as not run: the files compiled at run time into what a person
// builds (a C++ provider's worker and shims, an objective program's main, the FMU glue) and the web edition's own. A header with no
// code of its own (declarations only) has nothing to count, and is not listed. A process that clears its environment before starting the engine writes no profile here, so what it
// runs reads as not run.
//
// Writes out/coverage/engine/summary.json (read by scripts/coveragePage.mjs) and report.txt. Like the JavaScript report, it is a map
// for deciding what to test next: nothing passes or fails on a number here.

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { rootDirectory, run } from './developmentEnvironment.mjs';
import { runEngineTestScripts } from './engineTestScripts.mjs';
import { ensureToolchain } from '../src/packedToolchains.mjs';
import { packedFileName, platformKey, zigPin } from '../src/toolchainPins.mjs';

const toPosix = (path) => path.split(sep).join('/');
const counted = /^engine\/(src|include|sdk)\//;
const notCounted = /^engine\/include\/(fmi2|fmi3|fmiStandard)\//;
const sourceFile = /\.(c|cc|cpp|cxx|h|hpp|hxx|inl)$/;

// Whether a repository-relative path is one of the engine's own sources, the ones this report counts.
export function isCountedSource(path) {
    return counted.test(path) && !notCounted.test(path) && sourceFile.test(path);
}

const empty = () => ({ count: 0, covered: 0 });
const add = (total, part) => ({ count: total.count + (part?.count ?? 0), covered: total.covered + (part?.covered ?? 0) });

// From `llvm-cov export -summary-only` output, the engine's own sources: each file's lines, functions and branches, and their sums
// (summed here, not llvm-cov's totals, which include what is not counted). `allSources` (repository-relative) are the engine's files;
// a counted source file (not a header) the export does not have is built into none of the executables measured.
export function engineSummary(exported, root, allSources = []) {
    const files = [];
    for (const data of exported.data ?? []) {
        for (const file of data.files ?? []) {
            const path = toPosix(relative(root, file.filename));
            if (!isCountedSource(path)) continue;
            const { lines, functions, branches } = file.summary;
            files.push({ file: path, lines: { count: lines.count, covered: lines.covered }, functions: { count: functions.count, covered: functions.covered }, branches: { count: branches.count, covered: branches.covered } });
        }
    }
    files.sort((a, b) => a.file.localeCompare(b.file));
    const measured = new Set(files.map(({ file }) => file));
    const totals = files.reduce((sum, { lines, functions, branches }) => ({ lines: add(sum.lines, lines), functions: add(sum.functions, functions), branches: add(sum.branches, branches) }),
        { lines: empty(), functions: empty(), branches: empty() });
    const notBuiltIn = allSources.filter((path) => isCountedSource(path) && /\.(c|cc|cpp|cxx)$/.test(path) && !measured.has(path)).sort();
    return { files, totals, notBuiltIn };
}

const percent = (part) => (part.count ? `${Math.round((part.covered / part.count) * 100)}%` : '—');

export function reportText(summary) {
    const width = Math.max(4, ...summary.files.map(({ file }) => file.length));
    const row = (file, lines, functions, branches, notRun) => `${file.padEnd(width)}  ${String(lines).padStart(6)}  ${functions.padStart(9)}  ${branches.padStart(8)}  ${String(notRun).padStart(7)}`;
    const notRun = ({ lines }) => lines.count - lines.covered;
    return [
        'Coverage of the C++ engine (engine/src, engine/include, engine/sdk; tests and the vendored FMI headers left out), by line of code.',
        '',
        row('file', 'lines', 'functions', 'branches', 'not run'),
        ...summary.files.map((file) => row(file.file, `${percent(file.lines)}`, percent(file.functions), percent(file.branches), notRun(file))),
        '',
        row('all of the engine', percent(summary.totals.lines), percent(summary.totals.functions), percent(summary.totals.branches), notRun(summary.totals)),
        `${summary.totals.lines.covered} of ${summary.totals.lines.count} lines run.`,
        ...(summary.failed?.length ? ['', 'Tests that failed (what they ran is still counted):', ...summary.failed.map((name) => `  ${name}`)] : []),
        ...(summary.notBuiltIn.length ? ['', 'Not in any executable measured (compiled at run time into what a person builds, or the web edition\'s), so not measured:', ...summary.notBuiltIn.map((path) => `  ${path}`)] : []),
        '',
        'The most lines not run:',
        ...[...summary.files].sort((a, b) => notRun(b) - notRun(a)).slice(0, 15).map((file) => `  ${String(notRun(file)).padStart(5)}  ${file.file}`)
    ].join('\n');
}

// The compiler the coverage build used, from its CMake cache.
function buildCompiler(buildDirectory) {
    const cache = join(buildDirectory, 'CMakeCache.txt');
    const line = existsSync(cache) ? execFileSync('grep', ['^CMAKE_CXX_COMPILER:', cache], { encoding: 'utf8' }).trim() : '';
    return line.split('=').slice(1).join('=') || 'clang++';
}

// llvm-profdata or llvm-cov of the same LLVM as the compiler (a profile is only read by its own version): KONJUGATE_LLVM_PROFDATA or
// KONJUGATE_LLVM_COV if set; Apple's through xcrun for Apple clang; else the one beside the compiler, the one named by the compiler's
// major version (Ubuntu's llvm-profdata-18), and the plain name.
export function llvmTool(name, compiler) {
    const override = process.env[`KONJUGATE_${name.toUpperCase().replace('-', '_')}`];
    if (override) return [override];
    const version = spawnSync(compiler, ['--version'], { encoding: 'utf8' }).stdout ?? '';
    if (/Apple clang/.test(version)) return ['xcrun', name];
    const works = (command) => spawnSync(command, ['--version'], { stdio: 'ignore' }).status === 0;
    const candidates = [];
    try { candidates.push(join(dirname(realpathSync(execFileSync('which', [compiler], { encoding: 'utf8' }).trim())), name)); } catch { /* not on PATH */ }
    const major = version.match(/clang version (\d+)/)?.[1];
    if (major) candidates.push(`${name}-${major}`);
    candidates.push(name);
    const found = candidates.find(works);
    if (!found) throw new Error(`${name} was not found for ${compiler}. Install LLVM's tools for this Clang, or name it in KONJUGATE_${name.toUpperCase().replace('-', '_')}.`);
    return [found];
}

// The executables the build made, the engine's and its tests', which llvm-cov reads the counts against.
function executables(buildDirectory) {
    return readdirSync(buildDirectory).map((name) => join(buildDirectory, name))
        .filter((path) => { const stat = statSync(path); return stat.isFile() && (stat.mode & 0o111) && !/\.(dylib|so)(\.|$)/.test(path); });
}

function allEngineSources() {
    return execFileSync('git', ['ls-files', 'engine'], { cwd: rootDirectory, encoding: 'utf8' }).split('\n').filter(Boolean);
}

async function report(folder, buildDirectory, failed) {
    const profiles = join(folder, 'profiles');
    const raw = existsSync(profiles) ? readdirSync(profiles).filter((name) => name.endsWith('.profraw')).map((name) => join(profiles, name)) : [];
    if (!raw.length) throw new Error(`No profiles in ${relative(rootDirectory, profiles)}: run npm run coverage:engine.`);
    const compiler = buildCompiler(buildDirectory);
    const [profdata, ...profdataArgs] = llvmTool('llvm-profdata', compiler);
    const [cov, ...covArgs] = llvmTool('llvm-cov', compiler);
    const merged = join(folder, 'merged.profdata');
    await run(profdata, [...profdataArgs, 'merge', '-sparse', '-o', merged, ...raw]);
    const [first, ...rest] = executables(buildDirectory);
    const exported = JSON.parse(execFileSync(cov, [...covArgs, 'export', '-summary-only', `-instr-profile=${merged}`, first, ...rest.flatMap((path) => ['-object', path])],
        { encoding: 'utf8', maxBuffer: 1 << 30 }));
    const commit = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: rootDirectory, encoding: 'utf8' }).stdout.trim() || null;
    const { version } = JSON.parse(await readFile(join(rootDirectory, 'package.json'), 'utf8'));
    const summary = { generatedAt: new Date().toISOString(), commit, version, platform: `${process.platform}-${process.arch}`, compiler: (spawnSync(compiler, ['--version'], { encoding: 'utf8' }).stdout ?? '').split('\n')[0],
        failed, ...engineSummary(exported, rootDirectory, allEngineSources()) };
    await writeFile(join(folder, 'summary.json'), `${JSON.stringify(summary, null, 1)}\n`);
    const text = reportText(summary);
    await writeFile(join(folder, 'report.txt'), `${text}\n`);
    console.log(text);
    console.log(`\nWritten to ${relative(rootDirectory, join(folder, 'report.txt'))} and summary.json.`);
}

// What makes the scripts and release checks build with Konjugate's own Zig, unpacked into `folder` from the packed toolchain as the app
// unpacks it: KONJUGATE_CXX for what the engine builds (FMUs, programs: built with the flags the app gives Zig), CXX a `zig c++` wrapper
// for what a script compiles itself (an exported program, as a person would), KONJUGATE_ZIG for the scripts that look for Zig, and
// KONJUGATE_SKIP_OPENMP to say why code export's OpenMP mode is not checked: Zig has no OpenMP.
async function zigEnvironment(folder) {
    const resources = join(rootDirectory, 'out', 'packageResources', 'toolchains');
    const descriptorFile = `${packedFileName(zigPin, platformKey())}.json`;
    if (!existsSync(join(resources, descriptorFile))) throw new Error('Konjugate\'s Zig is not packed: run node scripts/packToolchains.mjs --toolchain zig first.');
    const { directory } = await ensureToolchain({ resourcesDirectory: resources, descriptorFile, dataDirectory: join(folder, 'zig') });
    const zig = join(directory, 'zig');
    const wrapper = join(folder, 'zig', 'c++');
    await writeFile(wrapper, `#!/bin/sh\nexec "${zig}" c++ "$@"\n`);
    await chmod(wrapper, 0o755);
    return { KONJUGATE_CXX: zig, KONJUGATE_ZIG: zig, CXX: wrapper, KONJUGATE_SKIP_OPENMP: 'this coverage run builds with Konjugate\'s own compiler, Zig, which has no OpenMP' };
}

// Runs the release checks against `executable` and returns what failed, each named "release check: <name>"; if they could not start
// (no C++ compiler, say), one entry saying so.
async function releaseChecksFailed(executable, folder, env) {
    const resultsFile = join(folder, 'releaseChecks.json');
    try {
        await run(process.execPath, [join(rootDirectory, 'scripts', 'runReleaseChecks.mjs'), '--engine', executable, '--results', resultsFile], { env });
    } catch { /* read below */ }
    if (!existsSync(resultsFile)) return ['release checks (ended without results)'];
    const { problems, results } = JSON.parse(await readFile(resultsFile, 'utf8'));
    if (problems.length) return [`release checks (did not run: ${problems.join(' ')})`];
    return results.filter(({ outcome }) => outcome === 'failed').map(({ name }) => `release check: ${name}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
    // Skipped rather than failed on Windows, so that npm run coverage still goes on to write the page from the JavaScript's report.
    if (process.platform === 'win32') {
        console.log('Skipped: the engine\'s coverage is measured with Clang\'s source-based coverage, not on Windows.');
        process.exit(0);
    }
    const folder = join(rootDirectory, 'out', 'coverage', 'engine');
    const buildDirectory = join(rootDirectory, 'out', 'engine-coverage');
    const executable = join(buildDirectory, 'konjugateEngine');
    let failed = [];
    if (!process.argv.includes('--report-only')) {
        await rm(folder, { recursive: true, force: true });
        await mkdir(join(folder, 'profiles'), { recursive: true });
        await run(process.execPath, [join(rootDirectory, 'scripts', 'buildEngine.mjs'), '--coverage']);
        // %4m: each executable's processes merge their counts into a pool of four files as they exit, rather than one file each.
        // KONJUGATE_ENGINE_PATH: a script that finds the engine itself (a live twin, an engine session, a fit, through resolveEnginePath)
        // finds this one, as a script given it on its command line does; without it such a script failed where there is no out/engine
        // (the coverage job), and elsewhere ran the ordinary engine, whose counts are not kept.
        const env = { ...process.env, LLVM_PROFILE_FILE: join(folder, 'profiles', 'konjugate-%4m.profraw'), KONJUGATE_ENGINE_PATH: executable };
        console.log('The engine\'s C++ tests, with coverage…');
        try {
            await run('ctest', ['--test-dir', buildDirectory, '-C', 'RelWithDebInfo', '--output-on-failure'], { env });
        } catch {
            failed.push('ctest');
        }
        // With --zig, what the scripts and release checks build is built by Konjugate's own Zig; ctest above keeps the computer's compiler.
        const checksEnv = process.argv.includes('--zig') ? { ...env, ...await zigEnvironment(folder) } : env;
        if (checksEnv !== env) console.log(`The scripts and release checks build with Konjugate's Zig (${checksEnv.KONJUGATE_CXX}).`);
        console.log('The scripts that run the engine, with coverage…');
        failed = [...failed, ...await runEngineTestScripts(executable, { keepGoing: true, env: checksEnv })];
        console.log('The release checks, with coverage…');
        failed = [...failed, ...await releaseChecksFailed(executable, folder, checksEnv)];
        if (failed.length) console.log(`\nSome tests failed; the coverage is of what ran: ${failed.join(', ')}.`);
    } else if (existsSync(join(folder, 'summary.json'))) {
        failed = JSON.parse(await readFile(join(folder, 'summary.json'), 'utf8')).failed ?? [];
    }
    await report(folder, buildDirectory, failed);
}
