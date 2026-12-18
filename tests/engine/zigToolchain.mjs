/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Konjugate's own compiler, Zig, against this computer's (docs/proposals/oneCompilerEveryPlatform.md, Measured): the same C++
// program run in-process, and the same FMUs exported, built once by each, must give the same numbers to the bit where the proposal
// measured that they do (macOS: a program with transcendental functions, and FMUs under Euler, node by node and under Stiff).
// Elsewhere it is measured and printed, not failed: Linux builds the engine with gcc, Windows with MSVC. (BDF on x86-64, whose last
// bits once moved with the optimisation level, is exact since recommendation 8's fix.) Also: a library Zig builds for macOS says macOS 11.0 as its oldest system, not this computer's.
//
//   node tests/engine/zigToolchain.mjs [path/to/konjugateEngine]
//
// Zig is taken from KONJUGATE_ZIG, else unpacked from the packed toolchain in out/packageResources/toolchains (scripts/
// packToolchains.mjs); with neither, or no compiler of the computer's to compare with, the check says why and is skipped.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { describeFmu, generateFmuPackage } from '../../src/fmiExport.mjs';
import { unzipSync } from 'fflate';
import { executionProjectDocument } from '../../src/subsystems.mjs';
import { stripEdgeGroups } from '../../src/edgeGroups.mjs';
import { ensureToolchain } from '../../src/packedToolchains.mjs';
import { packedFileName, platformKey, zigPin } from '../../src/toolchainPins.mjs';
import { cppCheckCommand, objectiveBuildArguments, zigLintFlags } from '../../src/konjugateCompiler.mjs';
import { objectiveTemplate, objectiveTemplateIds } from '../../src/objectiveTemplates.mjs';
import { document as fixture, orderedStateNames } from './fixtures/fmuFidelityFixture.mjs';

const root = join(import.meta.dirname, '..', '..');
const executable = process.argv[2] ?? join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
const directory = await mkdtemp(join(tmpdir(), 'konjugateZigToolchain-'));
const environment = { ...process.env, ZIG_GLOBAL_CACHE_DIR: join(directory, 'zigCache'), ZIG_LOCAL_CACHE_DIR: join(directory, 'zigCache') };

function execute(command, args, { cwd, env = {} } = {}) {
    return new Promise((resolve) => {
        let output = '';
        const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...environment, ...env }, ...(cwd ? { cwd } : {}) });
        child.stdout.on('data', (chunk) => { output += chunk; });
        child.stderr.on('data', (chunk) => { output += chunk; });
        child.once('error', (error) => resolve({ code: null, output: output + String(error.message) }));
        child.once('close', (code) => resolve({ code, output }));
    });
}

async function findZig() {
    if (process.env.KONJUGATE_ZIG) return process.env.KONJUGATE_ZIG;
    const resources = join(root, 'out', 'packageResources', 'toolchains');
    const descriptorFile = `${packedFileName(zigPin, platformKey())}.json`;
    if (!existsSync(join(resources, descriptorFile))) return null;
    const { directory: zig } = await ensureToolchain({ resourcesDirectory: resources, descriptorFile, dataDirectory: join(directory, 'data') });
    return join(zig, process.platform === 'win32' ? 'zig.exe' : 'zig');
}

// The program of the measurement: conduction with transcendental functions, multiply-adds, and an exception thrown and caught inside.
const program = `#include <konjugate/sdk/v2/program.hpp>
#include <cmath>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>
namespace k = konjugate::sdk::v2;
namespace {
double wobble(double x) {
    try {
        std::vector<double> w{0.3, 0.7};
        if (std::fabs(x) > 1e9) throw std::runtime_error(std::string("far ") + std::to_string(x));
        return w[0] * std::sin(3 * x) + w[1] * std::tanh(x / 50);
    } catch (const std::exception&) { return 0; }
}
class Conduction final : public k::Relationship {
public:
    k::Input     hot        {this, "hot",         "K"};
    k::Input     cold       {this, "cold",        "K"};
    k::Parameter conductance{this, "conductance", "W/K"};
    k::Parameter capacity   {this, "capacity",    "J/K"};
    k::Output    warming    {this, "warming",     "K/s"};
    double evaluate(double t, const k::Inputs& x) const override {
        const double d = x[hot] - x[cold];
        if (d > 1e6) throw k::OutOfDomain("the difference is beyond a million kelvin");
        return x[conductance] * d / x[capacity] * (1 + 0.1 * wobble(t)) * std::exp(-0.01 * t)
            + 1e-3 * std::pow(std::fabs(d) + 1, 1.3) * std::log1p(std::fabs(d)) - 1e-4 * std::cbrt(d) + std::atan2(d, 10.0) * 1e-3
            + x[hot] * x[cold] * 1e-7 + d * d * 1e-6;
    }
};
}
std::unique_ptr<k::Program> createProgram() { return std::make_unique<Conduction>(); }
`;

const programModel = {
    format: 'konjugate', version: 1, metadata: { projectName: 'Conduction' },
    nodes: [
        { id: 1, name: 'Wall', states: [{ id: 11, name: 'Temperature', symbol: 'temperature', initialValue: 310, unit: 'K' }], sourceTerms: [] },
        { id: 2, name: 'Room', states: [{ id: 21, name: 'Temperature', symbol: 'temperature', initialValue: 285, unit: 'K' }], sourceTerms: [] }
    ],
    edges: [{
        id: 31, name: 'Conduction', source: { nodeId: 1, stateId: 11 }, target: { nodeId: 2, stateId: 21 }, directionality: 'bidirectional', equation: '',
        parameters: [{ id: 41, name: 'Conductance', symbol: 'conductance', value: 4, unit: 'W/K', mode: 'constant' }, { id: 42, name: 'Capacity', symbol: 'capacity', value: 2, unit: 'J/K', mode: 'constant' }],
        implementation: {
            kind: 'cpp', providerApiVersion: 2, source: program,
            bindings: [
                { key: 'hot', kind: 'state', nodeId: 1, stateId: 11 }, { key: 'cold', kind: 'state', nodeId: 2, stateId: 21 },
                { key: 'conductance', kind: 'parameter', parameterId: 41 }, { key: 'capacity', kind: 'parameter', parameterId: 42 }
            ],
            output: { role: 'target', key: 'warming', stateId: 21 }
        }
    }],
    runConfigurations: [{ id: 900, globalTimeStep: 0.01, outputInterval: 0.01 }],
    activeRunConfigurationId: 900
};

// macOS's LC_BUILD_VERSION minimum system, "major.minor", from a thin Mach-O.
function machOMinimumSystem(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (view.getUint32(0, true) !== 0xfeedfacf) return null;
    const count = view.getUint32(16, true);
    let at = 32;
    for (let index = 0; index < count; index += 1) {
        const command = view.getUint32(at, true);
        if (command === 0x32) { const version = view.getUint32(at + 12, true); return `${version >>> 16}.${(version >>> 8) & 0xff}`; }
        at += view.getUint32(at + 4, true);
    }
    return null;
}

const firstDifference = (left, right) => {
    const rows = (text) => text.trim().split('\n').map((line) => line.split(',').map(Number));
    const [a, b] = [rows(left), rows(right)];
    let worst = 0;
    let count = 0;
    a.forEach((row, index) => row.forEach((value, column) => {
        const other = b[index]?.[column];
        if (!Object.is(value, other)) { count += 1; worst = Math.max(worst, Math.abs(value - other) / Math.max(Math.abs(value), 1e-300)); }
    }));
    return { count, worst };
};

try {
    const zig = await findZig();
    if (!zig) {
        console.log('  (skipping the Zig comparison: set KONJUGATE_ZIG or pack the toolchain with npm run package:toolchains)');
        process.exit(0);
    }
    // Measured equal on macOS (docs/proposals/oneCompilerEveryPlatform.md, Measured): failed there if not. Linux (gcc's contraction is
    // not clang's) and Windows (mingw-w64's maths, not the UCRT's) are measured here and printed until a measurement says otherwise.
    const expectExact = () => process.platform === 'darwin';
    const notes = [];

    // 0. The code editor's C++ check with Zig, as the app runs it (cppCheckCommand, each in its own folder): valid code passes, an error
    // is reported at its line, and nothing is left where the check or this process runs (Zig 0.17.1 with -fsyntax-only failed valid
    // code with "failed to rename … FileNotFound" and left an empty a.out in the working folder). Then the code editor's Test of a C++
    // tuning objective, built by Zig from the check's flags (objectiveBuildArguments).
    const lintFlags = zigLintFlags(join(root, 'engine', 'include'));
    const workingBefore = (await readdir(process.cwd())).sort();
    const check = async (source, tag) => {
        const folder = join(directory, `check-${tag}`);
        await mkdir(folder);
        const filePath = join(folder, 'relationship.cpp');
        await writeFile(filePath, source);
        const command = cppCheckCommand({ compiler: zig, flavor: 'zig', flags: lintFlags, filePath, directory: folder });
        const started = performance.now();
        const result = await execute(command.command, command.args, { cwd: command.cwd, env: command.env });
        const seconds = (performance.now() - started) / 1000;
        const left = (await readdir(folder)).sort();
        await rm(folder, { recursive: true, force: true });
        return { ...result, seconds, left, filePath };
    };
    const validCheck = await check(program, 'valid');
    assert.equal(validCheck.code, 0, `The C++ check must pass valid code with Zig:\n${validCheck.output}`);
    assert.ok(!/failed to rename/.test(validCheck.output), validCheck.output);
    const validAgain = await check(program, 'again');
    const broken = program.replace('#include <cmath>\n', '#include <cmath>\nstatic double broken() { return undeclaredSymbol; }\n');
    const brokenLine = broken.split('\n').findIndex((line) => line.includes('undeclaredSymbol')) + 1;
    const invalidCheck = await check(broken, 'invalid');
    assert.notEqual(invalidCheck.code, 0, 'The C++ check must fail invalid code with Zig.');
    assert.match(invalidCheck.output, new RegExp(`relationship\\.cpp:${brokenLine}:\\d+: error: use of undeclared identifier 'undeclaredSymbol'`), invalidCheck.output);
    for (const { left } of [validCheck, validAgain, invalidCheck]) assert.ok(left.every((name) => ['relationship.cpp', 'check.o', 'zigCache'].includes(name)), `Only the check's own files in its folder: ${left.join(', ')}`);
    assert.deepEqual((await readdir(process.cwd())).sort(), workingBefore, 'The C++ check must write nothing to the working folder.');
    const objectiveFolder = join(directory, 'objective');
    await mkdir(objectiveFolder);
    const objectiveSource = join(objectiveFolder, 'objective.cpp');
    await writeFile(objectiveSource, objectiveTemplate(objectiveTemplateIds[0], 'cpp').source);
    const objectiveArtifact = join(objectiveFolder, process.platform === 'win32' ? 'objective.exe' : 'objective');
    const objectiveBuilt = await execute(zig, objectiveBuildArguments('zig', lintFlags, [objectiveSource, join(root, 'engine', 'src', 'objectiveProgramMain.cpp'), '-o', objectiveArtifact]), { cwd: objectiveFolder });
    assert.equal(objectiveBuilt.code, 0, `Zig must build a C++ tuning objective from the check's flags:\n${objectiveBuilt.output}`);
    assert.ok(existsSync(objectiveArtifact));
    notes.push(`C++ check with Zig: valid passes (${validCheck.seconds.toFixed(2)} s, again ${validAgain.seconds.toFixed(2)} s), an error at its line (${invalidCheck.seconds.toFixed(2)} s), nothing left behind; a C++ tuning objective builds`);

    // 1. The program, in-process, by the computer's compiler (the engine's own choice) and by Zig.
    const projectPath = join(directory, 'program.kjt');
    await writeFile(projectPath, await encodeProjectFile(JSON.stringify(programModel)));
    const runProgram = async (compiler, label) => {
        const configurationPath = join(directory, `${label}.json`);
        const resultPath = join(directory, `${label}.bin`);
        const providers = { executionMode: 'inProcess', buildDirectory: join(directory, `build-${label}`), cpp: { sdkPath: join(root, 'engine'), ...(compiler ? { compiler } : {}) } };
        await writeFile(configurationPath, JSON.stringify({ name: label, targetTime: 20, globalTimeStep: 0.01, outputInterval: 0.01, execution: { backend: 'serial' }, providers }));
        const result = await execute(executable, ['run', projectPath, '--configuration', configurationPath, '--output', resultPath]);
        return result.code === 0 ? decodeResultFile(await readFile(resultPath)).samples.map((sample) => sample.states.map((state) => state.value)) : { failed: result.output };
    };
    const native = await runProgram('', 'native');
    if (native.failed) {
        console.log(`  (skipping the Zig comparison: this computer's compiler did not build the program:\n${native.failed.slice(0, 400)})`);
        process.exit(0);
    }
    const withZig = await runProgram(zig, 'zig');
    assert.ok(!withZig.failed, `Zig must build and load the program in-process:\n${withZig.failed}`);
    const programEqual = JSON.stringify(withZig.map((row) => row.map((value) => value.toString(16)))) === JSON.stringify(native.map((row) => row.map((value) => value.toString(16))))
        && withZig.every((row, index) => row.every((value, column) => Object.is(value, native[index][column])));
    if (expectExact('nodeByNode')) assert.ok(programEqual, 'The program built by Zig must give the computer\'s compiler\'s numbers to the bit.');
    notes.push(`program in-process: ${programEqual ? 'identical' : 'differs'}`);

    // 2. FMUs: the program's model and the fidelity fixture under Euler, Rodas4 and BDF, each built by both and run by the engine.
    const cases = [
        { label: 'program', model: programModel, states: 2, step: 0.01, method: 'nodeByNode' },
        ...['nodeByNode', 'rodas4', 'bdf'].map((method) => ({
            label: `fixture ${method}`, method, states: orderedStateNames.length, step: 0.1,
            model: { ...fixture, runConfigurations: [{ id: 900, globalTimeStep: 0.1, outputInterval: 0.1, method }], activeRunConfigurationId: 900 }
        }))
    ];
    const extension = process.platform === 'win32' ? '.dll' : process.platform === 'darwin' ? '.dylib' : '.so';
    for (const { label, model, states, step, method } of cases) {
        const fmu = describeFmu(stripEdgeGroups(executionProjectDocument(model)), 'Measured', { fmiVersion: '2.0' });
        const tag = label.replace(/ /g, '-');
        const source = join(directory, `${tag}.cpp`);
        await writeFile(source, fmu.source);
        const runConfiguration = join(directory, `${tag}-run.json`);
        await writeFile(runConfiguration, JSON.stringify({ targetTime: step * 200, globalTimeStep: step, outputInterval: step }));
        const outputs = {};
        for (const [who, compiler] of [['native', null], ['zig', zig]]) {
            const library = join(directory, `${tag}-${who}${extension}`);
            const built = await execute(executable, ['buildSharedLibrary', source, join(root, 'engine', 'src', 'fmiGlue.cpp'), '--output', library, '--sdk-path', join(root, 'engine'), ...(compiler ? ['--compiler', compiler] : [])]);
            assert.equal(built.code, 0, `${who} must build the ${label} FMU:\n${built.output}`);
            if (who === 'zig' && process.platform === 'darwin') assert.equal(machOMinimumSystem(await readFile(library)), '11.0', 'Zig\'s library must say macOS 11.0 as its oldest system.');
            const csv = join(directory, `${tag}-${who}.csv`);
            const ran = await execute(executable, ['runFmu', library, '--state-count', String(states), '--configuration', runConfiguration, '--output', csv, '--guid', /guid="([^"]+)"/.exec(fmu.xml)[1]]);
            assert.equal(ran.code, 0, `The ${label} FMU built by ${who} must run:\n${ran.output}`);
            outputs[who] = await readFile(csv, 'utf8');
        }
        const { count, worst } = firstDifference(outputs.native, outputs.zig);
        if (expectExact(method)) assert.equal(count, 0, `The ${label} FMU built by Zig must give the computer's compiler's numbers to the bit (${count} values differ, at most ${worst.toExponential(2)} relative).`);
        notes.push(`${label} FMU: ${count ? `${count} values differ, at most ${worst.toExponential(2)} relative` : 'identical'}`);
    }
    // 3. An FMU exported with Zig carries the notices of what Zig put in it (recommendation 20); one exported otherwise carries none.
    const exported = unzipSync(await generateFmuPackage(stripEdgeGroups(executionProjectDocument(programModel)), {
        modelName: 'Measured', engineOptions: { applicationPath: root, resourcesPath: '', packaged: false }, compiler: zig
    }));
    const licences = Object.keys(exported).filter((path) => path.startsWith('documentation/licenses/')).sort();
    assert.deepEqual(licences, ['documentation/licenses/README.txt', ...(process.platform === 'win32' ? ['documentation/licenses/mingwW64.txt'] : []), 'documentation/licenses/musl.txt', 'documentation/licenses/zig.txt']);
    notes.push('its exported FMU carries Zig\'s notices');
    // Nothing Zig ran wrote to the working folder: the engine's program cache key once asked `zig c++ --version`, which left an a.o there.
    assert.deepEqual((await readdir(process.cwd())).sort(), workingBefore, 'Nothing built with Zig may write to the working folder.');
    console.log(`✓ Zig against this computer's compiler (${platformKey()}): ${notes.join('; ')}.`);
} finally {
    await rm(directory, { recursive: true, force: true });
}
