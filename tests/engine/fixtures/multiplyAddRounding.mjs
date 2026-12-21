/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Both roundings of a multiply-add, for the checks that hold an export to the engine's numbers bit for bit. The engine's interpreter
// rounds every operation of an equation on its own; an export writes each equation so the compiler does the same (src/codeExport.mjs,
// KONJUGATE_AS_INTERPRETED), and builds the rest (the Euler step, schedules, unit conversions) as the engine's own C++ is built. A test
// can also build an export with each expression's multiply-adds rounded once (`rounding: 'fused'`, tests only): to check that this
// differs from the engine, so the engine's rounding is what the export keeps, and to say that a difference is multiply-add rounding.
// The fused build needs clang (this computer's, or Konjugate's own Zig): GCC and MSVC cannot be told to fuse within one expression.

import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fusedRoundingUnavailable } from '../../../src/codeExport.mjs';
import { ensureToolchain } from '../../../src/packedToolchains.mjs';
import { packedFileName, platformKey, zigPin } from '../../../src/toolchainPins.mjs';

export const root = join(import.meta.dirname, '..', '..', '..');

// The engine's own rounding as the compiler is told it (engine/src/cppToolchain.cpp, fpContractFlag; src/fmuRecipes.mjs): multiply-adds
// contracted within one expression on macOS, as the engine itself is built there, never elsewhere.
export const engineContractFlag = process.platform === 'darwin' ? '-ffp-contract=on' : '-ffp-contract=off';

// Runs a command: { code, output } with its standard output and error together.
export function run(command, args, { cwd, env } = {}) {
    return new Promise((resolve) => {
        let output = '';
        const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], ...(cwd ? { cwd } : {}), env: { ...process.env, ...env } });
        child.stdout.on('data', (chunk) => { output += chunk; });
        child.stderr.on('data', (chunk) => { output += chunk; });
        child.once('error', (error) => resolve({ code: null, output: `${output}${error.message}` }));
        child.once('close', (code) => resolve({ code, output }));
    });
}

// Whether this processor has a fused multiply-add instruction: every 64-bit ARM processor does; an x86-64 one says FMA among its features
// (every one since 2013; the fused build asks for it, as x86-64's baseline has none). Null when it does, else why not.
export function noFusedMultiplyAdd() {
    if (process.arch === 'arm64') return null;
    if (process.arch !== 'x64') return `a ${process.arch} processor, which these checks do not know`;
    try {
        if (process.platform === 'linux') return /^flags\s*:.*\bfma\b/m.test(readFileSync('/proc/cpuinfo', 'utf8')) ? null : 'this x86-64 processor has no FMA instruction';
        if (process.platform === 'darwin') return null; // Every Intel Mac macOS 11 runs on has FMA (Haswell and later).
    } catch {
        return null;
    }
    return null; // Windows on x86-64: the runners and every processor Windows 11 supports have FMA.
}

// Konjugate's own compiler for this computer when it is here: KONJUGATE_ZIG, else the Zig packed for a release (out/packageResources,
// `node scripts/packToolchains.mjs --toolchain zig`, as the release checks' job packs it), unpacked into `directory`. Null when neither.
export async function findZig(directory) {
    if (process.env.KONJUGATE_ZIG) return process.env.KONJUGATE_ZIG;
    const resources = join(root, 'out', 'packageResources', 'toolchains');
    const descriptorFile = `${packedFileName(zigPin, platformKey())}.json`;
    if (!existsSync(join(resources, descriptorFile))) return null;
    const { directory: zig } = await ensureToolchain({ resourcesDirectory: resources, descriptorFile, dataDirectory: join(directory, 'zigData') });
    return join(zig, process.platform === 'win32' ? 'zig.exe' : 'zig');
}

// Whether a failed build is the fused rounding refused by a compiler that is not clang (cppFusedDefinition's #error).
export const refusedFused = (text) => String(text ?? '').includes(fusedRoundingUnavailable);

// Builds with the fused rounding: `build(compiler)` with this computer's compiler (null: as the export chooses it), then, when that is not
// clang, with Konjugate's Zig. { value, compiler } when built, { skipped } saying why when it cannot be, here.
export async function buildFused(build, directory) {
    const unable = noFusedMultiplyAdd();
    if (unable) return { skipped: `${unable}, so no build can round a multiply-add once` };
    try {
        return { value: await build(null), compiler: 'this computer\'s compiler' };
    } catch (error) {
        if (!refusedFused(error?.message ?? error)) throw error;
    }
    const zig = await findZig(directory);
    if (!zig) return { skipped: 'this computer\'s compiler is not clang and Konjugate\'s Zig is not packed here (node scripts/packToolchains.mjs --toolchain zig), so nothing can build an expression\'s multiply-adds rounded once' };
    return { value: await build(zig), compiler: 'Konjugate\'s Zig' };
}

// What a run that should have been bit for bit says when it is not, once the export has been built again with each multiply-add rounded
// once and run. `fused` is { skipped } or { matchesEngine, matchesExport }: whether that build gives the engine's numbers exactly (the
// engine rounds multiply-adds once here), or the export's exactly (the export rounded them once where the engine rounds twice). Either is
// multiply-add rounding; neither is a real difference, named by its first state and time. `first`: { name, time, original, export }.
export function mismatchMessage(what, first, fused) {
    const where = first ? ` The first difference is in ${first.name} at t = ${first.time} s (the engine ${first.original}, the export ${first.export}).` : '';
    if (fused?.skipped) return `${what}: not bit for bit (whether it is multiply-add rounding was not checked: ${fused.skipped}).${where}`;
    if (fused?.matchesExport) return `${what}: not bit for bit, and the difference is multiply-add rounding: the export rounded each multiply-add once, exactly as a build told to round them once does, where the engine rounds each operation on its own (src/codeExport.mjs, KONJUGATE_AS_INTERPRETED).${where}`;
    if (fused?.matchesEngine) return `${what}: not bit for bit, and the difference is multiply-add rounding: built with each multiply-add rounded once the export gives the engine's numbers exactly, so the engine rounds them once here where the export rounds each operation on its own.${where}`;
    return `${what}: not bit for bit, and not by multiply-add rounding: built with each multiply-add rounded once it matches neither the engine nor the export as built.${where}`;
}

// The Lorenz system under Euler, node by node: every derivative a product with a sum (s·(y − x), x·(r − z) − y, x·y − b·z), rounded once
// by a compiler that contracts them, and chaotic, so a difference in the last bit of any step grows to a difference in the leading digits
// within a few seconds: a program's 15-digit output then shows whether it rounded as the engine did.
export const lorenz = { sigma: 10, rho: 28, beta: 8 / 3, start: [1, 1, 1], globalTimeStep: 0.005, outputInterval: 0.1, targetTime: 20 };
export const lorenzStateIds = [11, 12, 13];

export function lorenzDocument() {
    const parameter = (id, name, symbol, value) => ({ id, name, symbol, value, unit: '', mode: 'constant' });
    const state = (nodeId, stateId, symbol) => ({ kind: 'state', nodeId, stateId, symbol });
    const term = (id, symbol, stateId, mathJson, bindings, parameters) => ({
        id, state: symbol, expression: symbol, expressionModel: { latex: symbol, output: { stateId }, mathJson, bindings }, parameters
    });
    const [x, y, z] = lorenzStateIds;
    return {
        format: 'konjugate', version: 1, metadata: { projectName: 'Lorenz under Euler' },
        nodes: [{
            id: 1, name: 'Lorenz', position: [0, 0, 0],
            states: [
                { id: x, name: 'X', symbol: 'x', initialValue: lorenz.start[0], unit: '' },
                { id: y, name: 'Y', symbol: 'y', initialValue: lorenz.start[1], unit: '' },
                { id: z, name: 'Z', symbol: 'z', initialValue: lorenz.start[2], unit: '' }
            ],
            numerics: { substepsPerGlobalStep: 1 },
            sourceTerms: [
                term(101, 'x', x, ['Multiply', 's', ['Add', 'y', ['Negate', 'x']]], [state(1, x, 'x'), state(1, y, 'y'), { kind: 'parameter', parameterId: 21, symbol: 's' }], [parameter(21, 'Sigma', 's', lorenz.sigma)]),
                term(102, 'y', y, ['Add', ['Multiply', 'x', ['Add', 'r', ['Negate', 'z']]], ['Negate', 'y']], [state(1, x, 'x'), state(1, y, 'y'), state(1, z, 'z'), { kind: 'parameter', parameterId: 22, symbol: 'r' }], [parameter(22, 'Rho', 'r', lorenz.rho)]),
                term(103, 'z', z, ['Add', ['Multiply', 'x', 'y'], ['Negate', ['Multiply', 'b', 'z']]], [state(1, x, 'x'), state(1, y, 'y'), state(1, z, 'z'), { kind: 'parameter', parameterId: 23, symbol: 'b' }], [parameter(23, 'Beta', 'b', lorenz.beta)])
            ]
        }],
        edges: [],
        runConfigurations: [{ id: 900, name: 'Run', globalTimeStep: lorenz.globalTimeStep, outputInterval: lorenz.outputInterval, targetTime: lorenz.targetTime }],
        activeRunConfigurationId: 900,
        exportDefaultTargetTime: lorenz.targetTime
    };
}
