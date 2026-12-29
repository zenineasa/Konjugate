// Copyright © 2026 Zenin Easa Panthakkalakath

// The checks every release runs (.github/workflows/release.yml) and a developer can run with `npm run test:release`: that code export
// (C++ in each of its parallel modes, and Python), that C++ programs build and load in-process with every compiler found (on Windows
// cl.exe and c++), FMU export (FMI 2.0 and FMI 3.0) and the FMU round trip give the engine's own numbers,
// that FMU import (Konjugate's own exports and the FMI Reference FMUs, against FMPy, from t = 0; start values; FMUs built from their
// sources) does, and that the accuracy benchmarks still meet their thresholds. Each check runs in turn against one engine build; the summary at the end says what
// passed, what failed, what was skipped and why, and how long each took. Exits with status 1 if any check failed.
//
//   node scripts/runReleaseChecks.mjs [--engine <path>] [--require mpi,fmpy] [--results <file>]
//
//   --engine <path>   the konjugateEngine executable (default: out/engine/konjugateEngine)
//   --require <list>  tools whose absence fails the run instead of skipping what needs them: mpi (mpic++, mpirun and mpi4py, for the
//                     C++ and Python MPI modes), fmpy (the independent FMI simulator the FMU export fidelity check drives). A release
//                     runner that installs a tool requires it, so a broken install cannot pass as a skip.
//   --results <file>  also writes the outcome as JSON there: { problems, results: [{ name, script, outcome, seconds, skipped, failure }] }
//                     (the engine's coverage run, scripts/engineCoverage.mjs, runs these checks against its build and names what failed)
//
// Without a tool, what needs it is skipped and said so, here and in the summary, never silently: a check that runs nothing says
// "(skipping <why>)" and is counted as skipped, not passed. The C++ checks need a C++ compiler with GCC/Clang-style flags (CXX, default
// c++), and OpenMP (on macOS, Homebrew's libomp); Python ones need python3 (PYTHON); FMUs built from their sources need a C compiler (on
// Windows, MSVC). On macOS and Linux a missing C++ compiler fails the run; on a Windows computer with MSVC only, the checks that compile
// with GCC/Clang-style flags are skipped, named, and every other check runs. FMU export compiles with the engine's own compiler choice:
// c++ on PATH (on GitHub's Windows runners, MinGW-w64's g++, its runtime linked into the FMU's DLL), else cl.exe given with --compiler.

import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { rootDirectory } from './developmentEnvironment.mjs';

const { values: options } = parseArgs({
    options: {
        engine: { type: 'string' },
        require: { type: 'string', default: '' },
        results: { type: 'string' }
    }
});
const engine = options.engine ?? join(rootDirectory, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
const required = new Set(options.require.split(',').map((tool) => tool.trim()).filter(Boolean));
for (const tool of required) {
    if (!['mpi', 'fmpy'].includes(tool)) {
        console.error(`Unknown tool to require: ${tool}. Known: mpi, fmpy.`);
        process.exit(2);
    }
}
const inActions = process.env.GITHUB_ACTIONS === 'true';
const python = process.env.PYTHON || 'python3';
// Long enough for the slowest runner to finish any one of them several times over; a check that hangs (an MPI launch that never
// returns, say) fails with a message instead of holding the release until the job's own limit.
const checkTimeoutMilliseconds = 30 * 60 * 1000;

function execute(executable, args, { stream = false, timeout = 0 } = {}) {
    return new Promise((resolve) => {
        let output = '';
        let timedOut = false;
        let child;
        try {
            // KONJUGATE_ENGINE_PATH: FMU export finds the engine it compiles with there first (resolveEnginePath), so every check uses
            // the one engine named here.
            child = spawn(executable, args, { cwd: rootDirectory, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, KONJUGATE_ENGINE_PATH: engine } });
        } catch (error) {
            resolve({ code: null, output: String(error.message), timedOut });
            return;
        }
        const take = (chunk, target) => { output += chunk; if (stream) target.write(chunk); };
        child.stdout.on('data', (chunk) => take(chunk, process.stdout));
        child.stderr.on('data', (chunk) => take(chunk, process.stderr));
        const timer = timeout ? setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeout) : null;
        child.once('error', (error) => { clearTimeout(timer); resolve({ code: null, output: output + String(error.message), timedOut }); });
        child.once('close', (code) => { clearTimeout(timer); resolve({ code, output, timedOut }); });
    });
}

const found = async (executable) => (await execute(process.platform === 'win32' ? 'where' : 'which', [executable])).code === 0;
const pythonImports = async (module) => (await execute(python, ['-c', `import ${module}`])).code === 0;

// ---- what this machine has ----------------------------------------------------------------------------------------------------
const tools = {
    engine: existsSync(engine),
    cxx: await found(process.env.CXX || 'c++'),
    python: await found(python),
    mpicxx: await found(process.env.MPICXX || 'mpic++'),
    mpirun: await found(process.env.MPIRUN || 'mpirun')
};
tools.mpi4py = tools.python && await pythonImports('mpi4py');
tools.fmpy = tools.python && await pythonImports('fmpy');
if (process.platform === 'darwin') {
    const prefix = process.env.KONJUGATE_LIBOMP_PREFIX || (await execute('brew', ['--prefix', 'libomp'])).output.trim();
    tools.libomp = Boolean(prefix) && existsSync(join(prefix, 'include', 'omp.h'));
} else {
    tools.libomp = true;
}

const problems = [];
const notes = [];
if (!tools.engine) problems.push(`No engine at ${engine}: build it with npm run build:engine, or name one with --engine.`);
// Windows runs the checks that need no GCC/Clang-style compiler; the others are skipped there, each saying why.
const gccStyleMissing = !tools.cxx && process.platform === 'win32'
    ? `needs a C++ compiler with GCC/Clang-style flags (${process.env.CXX || 'c++'}), which this Windows computer does not have (MSVC only)`
    : null;
if (!tools.cxx && !gccStyleMissing) problems.push(`No C++ compiler (${process.env.CXX || 'c++'}): the C++ export and FMU checks need one. Set CXX to name it.`);
if (!tools.python) problems.push(`No Python (${python}): the Python export check needs it. Set PYTHON to name it.`);
if (!tools.libomp) problems.push('No OpenMP for the C++ openmp mode: on macOS, brew install libomp (or set KONJUGATE_LIBOMP_PREFIX to another libomp).');
const cppMpi = tools.mpicxx && tools.mpirun;
const pythonMpi = tools.mpirun && tools.mpi4py;
const missingMpi = [!tools.mpicxx && 'mpic++', !tools.mpirun && 'mpirun', !tools.mpi4py && 'mpi4py'].filter(Boolean);
if (missingMpi.length) {
    const message = `MPI: ${missingMpi.join(', ')} not found, so ${[!cppMpi && 'the C++ mpi mode', !pythonMpi && 'the Python mpi mode'].filter(Boolean).join(' and ')} ${!cppMpi && !pythonMpi ? 'are' : 'is'} not checked.`;
    if (required.has('mpi')) problems.push(`${message} This run requires MPI.`);
    else notes.push(`${message} Install Open MPI (and pip install mpi4py) to check ${!cppMpi && !pythonMpi ? 'them' : 'it'}.`);
}
if (!tools.fmpy) {
    const message = 'FMPy is not importable, so the FMU export fidelity checks (an independent FMI simulator driving the exported FMI 2.0 and FMI 3.0 FMUs) do not run.';
    if (required.has('fmpy')) problems.push(`${message} This run requires FMPy (pip install fmpy).`);
    else notes.push(`${message} pip install fmpy to run it; the FMU round trip below still checks the FMU without it.`);
}

// ---- the checks ---------------------------------------------------------------------------------------------------------------
const checks = [
    // gccStyle: compiles with GCC/Clang-style flags itself (a C++ export, a fixture FMU), so is skipped on a Windows computer without such
    // a compiler.
    { name: 'Code export fidelity (C++ serial, openmp, stdThread, mpi; Python)', script: 'tests/engine/codeExportFidelity.mjs', args: [engine], gccStyle: true },
    { name: 'Export of once-per-step Updates and value-setting relationships (C++, Python, FMI 2.0 and 3.0)', script: 'tests/engine/kindsExportFidelity.mjs', args: [engine], gccStyle: true },
    { name: 'Relationship arrays as loops in code and FMU export (C++, Python, FMI 2.0 and 3.0)', script: 'tests/engine/arrayExportLoops.mjs', args: [engine], gccStyle: true },
    // Not gccStyle: it builds with each C++ compiler there is, on Windows cl.exe as well as c++, as Konjugate finds cl.exe first there.
    { name: 'C++ programs built and loaded in-process (every compiler found; on Windows cl.exe and c++)', script: 'tests/engine/inProcessProviderLoading.mjs', args: [engine] },
    { name: 'FMU export fidelity (FMPy)', script: 'tests/engine/fmiExportFidelity.mjs', args: [engine] },
    { name: 'FMI 3.0 FMU export fidelity (FMPy)', script: 'tests/engine/fmi3ExportFidelity.mjs', args: [engine] },
    { name: 'FMU round trip', script: 'tests/engine/fmiRoundTrip.mjs', args: [engine] },
    { name: 'Model Exchange FMU export: derivatives to the bit, round trip, FMPy (and OMSimulator where OpenModelica is named)', script: 'tests/engine/fmiModelExchangeExport.mjs', args: [engine] },
    { name: 'Model Exchange FMU export driven as a host drives it: events, start time and FMU state (FMPy)', script: 'tests/engine/fmiModelExchangeExportEvents.mjs', args: [engine] },
    { name: 'Multiply-add rounding: FMU and C++ exports bit for bit with the engine, and built with each multiply-add rounded once, not', script: 'tests/engine/multiplyAddRounding.mjs', args: [engine], gccStyle: true },
    { name: 'FMU state saved and restored (FMPy)', script: 'tests/engine/fmiStateRestore.mjs', args: [engine] },
    { name: 'FMU identity: another model\'s guid refused (FMPy)', script: 'tests/engine/fmiIdentity.mjs', args: [engine] },
    { name: 'FMI 2.0 export says why it refuses a call', script: 'tests/engine/fmi2Reasons.mjs', args: [engine] },
    { name: 'FMU import fidelity (FMI 2.0; Reference FMUs against FMPy)', script: 'tests/engine/fmiImportFidelity.mjs', args: [engine] },
    { name: 'FMI 3.0 FMU import fidelity (Reference FMUs against FMPy)', script: 'tests/engine/fmi3ImportFidelity.mjs', args: [engine], gccStyle: true },
    { name: 'FMU start values (Reference FMUs against FMPy)', script: 'tests/engine/fmiStartValues.mjs', args: [engine] },
    { name: 'Folders named outside ASCII: FMUs installed, programs built and an FMU exported there, as in a plain folder, with Konjugate\'s compiler (and each this computer has, reported)', script: 'tests/engine/foldersOutsideAscii.mjs', args: [engine] },
    { name: 'FMUs built from their sources', script: 'tests/engine/fmuSourceBuild.mjs', args: [engine] },
    { name: 'FMU import building from sources', script: 'tests/engine/fmuSourceImport.mjs', args: [engine] },
    { name: 'FMU export with its C++ sources, built from them', script: 'tests/engine/fmuSourcesExport.mjs', args: [engine] },
    { name: 'FMI example FMUs (examples/fmi)', script: 'tests/engine/fmiExamples.mjs', args: [engine] },
    { name: 'SSP import: OMSimulator\'s systems run, against OMSimulator\'s results', script: 'tests/engine/sspImport.mjs', args: [engine] },
    { name: 'SSP export: projects exported as SSP, opened and run again (FMI 2.0 and 3.0, SSP 2.0 and 1.0)', script: 'tests/engine/sspExport.mjs', args: [engine] },
    { name: 'SSP round trip: SSP fixtures exported back as they came and run again', script: 'tests/engine/sspRoundTrip.mjs', args: [engine] },
    { name: 'SSP with Model Exchange components: opened, run, exported and opened again (and run by OMSimulator where OpenModelica is named)', script: 'tests/engine/sspModelExchange.mjs', args: [engine] },
    { name: 'SSP export run by FMPy: SSP 1.0 exports against Konjugate\'s own runs', script: 'tests/engine/sspFmpy.mjs', args: [engine] },
    { name: 'FMU export with declared ports (FMPy)', script: 'tests/engine/fmiPortsExportFidelity.mjs', args: [engine] },
    { name: 'FMU export of shared parameters used by several terms (FMI 2.0 and 3.0, imported back)', script: 'tests/engine/fmiSharedParameterExport.mjs', args: [engine] },
    { name: 'Test signals for in ports', script: 'tests/engine/rootPortSignals.mjs', args: [engine] },
    { name: 'Controller example from OpenModelica (examples/pidController)', script: 'tests/engine/pidControllerExample.mjs', args: [engine] },
    { name: 'Accuracy benchmarks', script: 'benchmarks/run.mjs', args: ['--accuracy', '--engine', engine] }
];

const results = [];
const started = Date.now();
if (problems.length) {
    for (const problem of problems) console.error(inActions ? `::error title=Release checks::${problem}` : `✖ ${problem}`);
} else {
    for (const note of notes) console.log(inActions ? `::warning title=Release checks::${note}` : `! ${note}`);
    for (const check of checks) {
        if (check.gccStyle && gccStyleMissing) {
            results.push({ ...check, outcome: 'skipped', seconds: 0, skipped: [`it ${gccStyleMissing}`], failure: null, tail: '' });
            console.log(inActions ? `::notice title=${check.name}::Skipped: it ${gccStyleMissing}.` : `\n=== ${check.name} === skipped: it ${gccStyleMissing}`);
            continue;
        }
        console.log(inActions ? `::group::${check.name}` : `\n=== ${check.name} ===`);
        const begun = Date.now();
        const run = await execute(process.execPath, [join(rootDirectory, check.script), ...check.args], { stream: true, timeout: checkTimeoutMilliseconds });
        const seconds = (Date.now() - begun) / 1000;
        if (inActions) console.log('::endgroup::');
        const skipped = [...run.output.matchAll(/\(skipping ([^)]*)\)/g)].map((match) => match[1]);
        // A check that skipped everything it does (FMPy missing, say) did not pass: it did not run.
        const ranNothing = run.code === 0 && skipped.length > 0 && !/✓/.test(run.output);
        const outcome = run.timedOut ? 'failed' : run.code !== 0 ? 'failed' : ranNothing ? 'skipped' : 'passed';
        // The error thrown (AssertionError, FmiResolutionError, Error, ...), else a line saying what went wrong; never what the engine
        // wrote to stderr or a check that passed: a check that makes an FMU refuse a value on purpose prints the refusal on its way.
        const said = run.output.split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('[Engine stderr]') && !line.startsWith('✓'));
        const failure = run.timedOut
            ? `did not finish within ${checkTimeoutMilliseconds / 60000} minutes`
            : (said.find((line) => /^\w*Error\b/.test(line)) ?? said.find((line) => /diverges|must|did not/.test(line)) ?? `exited with status ${run.code}`);
        results.push({ ...check, outcome, seconds, skipped, failure: outcome === 'failed' ? failure : null, tail: outcome === 'failed' ? run.output.trim().split('\n').slice(-25).join('\n') : '' });
        if (outcome === 'failed' && inActions) console.log(`::error title=${check.name} failed::${failure}`);
    }
}

// ---- the summary --------------------------------------------------------------------------------------------------------------
const symbol = { passed: '✓', failed: '✖', skipped: '–' };
const totalSeconds = (Date.now() - started) / 1000;
const failed = problems.length > 0 || results.some((result) => result.outcome === 'failed');
const lines = ['', `Release checks on ${process.platform} ${process.arch}: ${failed ? 'FAILED' : 'passed'} in ${totalSeconds.toFixed(0)} s`];
for (const problem of problems) lines.push(`  ✖ ${problem}`);
for (const result of results) {
    lines.push(`  ${symbol[result.outcome]} ${result.name}: ${result.outcome} (${result.seconds.toFixed(1)} s)`);
    for (const skip of result.skipped) lines.push(`      skipped: ${skip}`);
    if (result.failure) lines.push(`      ${result.failure}`);
}
for (const note of notes) lines.push(`  ! ${note}`);
console.log(lines.join('\n'));
for (const result of results.filter((candidate) => candidate.outcome === 'failed')) {
    console.log(`\n--- The end of "${result.name}"'s output ---\n${result.tail}`);
}

if (process.env.GITHUB_STEP_SUMMARY) {
    const markdown = [
        `### Release checks (${process.platform} ${process.arch}): ${failed ? 'failed' : 'passed'}`, '',
        ...problems.map((problem) => `- ✖ ${problem}`),
        ...(results.length ? ['| Check | Result | Time | Notes |', '| --- | --- | --- | --- |'] : []),
        ...results.map((result) => `| ${result.name} | ${symbol[result.outcome]} ${result.outcome} | ${result.seconds.toFixed(1)} s | ${[...result.skipped.map((skip) => `skipped: ${skip}`), result.failure].filter(Boolean).join('; ').replaceAll('|', '\\|')} |`),
        '', ...notes.map((note) => `- ${note}`),
        ...results.filter((result) => result.outcome === 'failed').flatMap((result) => ['', `<details><summary>${result.name}: the end of its output</summary>`, '', '```', result.tail, '```', '', '</details>']),
        ''
    ];
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown.join('\n')}\n`);
}
if (options.results) {
    const outcome = results.map(({ name, script, outcome: result, seconds, skipped, failure }) => ({ name, script, outcome: result, seconds, skipped, failure }));
    writeFileSync(options.results, `${JSON.stringify({ problems, results: outcome }, null, 1)}\n`);
}
process.exitCode = failed ? 1 : 0;
