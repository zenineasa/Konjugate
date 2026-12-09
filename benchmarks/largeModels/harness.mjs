/* Copyright © 2026 Zenin Easa Panthakkalakath */

// How long opening, saving, validating, running and reading back a large model takes, and how much memory each takes, on this machine
// (docs/proposals/largerProjects.md, stage 0 and recommendation 21). Each step runs in a process of its own (benchmarks/largeModels/step.mjs),
// so its peak memory is its own, the engine's measured apart from the app's. Timing and memory are local: nothing here is checked in CI.
//
//   node benchmarks/largeModels/harness.mjs                        both families at their default sizes
//   node benchmarks/largeModels/harness.mjs --family allToAll --sizes 100,200,300 --periods 1
//   node benchmarks/largeModels/harness.mjs --family allToAll --sizes 40 --periods 40 --steps make,run,decode-last,decode-all,decode-stream
//
//   --family <name>       allToAll or allToAllArray (sizes are fireflies; the second the same network as one relationship array) or distinct
//                         (sizes are relationships); repeat for several (the default: all three)
//   --sizes <a,b,…>       the sizes, for every family given (defaults: allToAll 100,200,300; distinct 5000,20000,45000)
//   --periods <n>         allToAll's run, in the fireflies' periods (default 1)
//   --steps <a,b,…>       make, open, save, validate, run, decode-last, decode-all, decode-stream, decode-columns (default all of these;
//                         make always runs), and app-open, asked for alone: the model opened in the app off the screen, its time and
//                         the window's peak memory (benchmarks/largeModels/appOpen.mjs; one driven run at a time, never while locked);
//                         or app, the same, going on in that window to an edit and its validation, Save and a run (--run-time seconds of
//                         model time, default 0.1), each a row of its own (app-edit, app-save, app-run)
//   --gpu                 the app steps drawn with the graphics card, as a person's app draws; without it in software, as the interaction
//                         tests draw, where every frame of a large model costs seconds more (100,000 relationships: open 8 s, not 17)
//   --engine <path>       the engine (default out/engine/konjugateEngine)
//   --budget-mb <n>       a step whose estimated peak is over this is skipped and said so (default 2500)
//   --minimum-free <n>    on macOS, stop before a step when the system's free memory is below this percentage, since another job is
//                         running and both the timing and the machine would suffer (default 25)
//   --output <path>       where the results are written as JSON (default out/benchmarks/largeModels/<machine>.json)

import { execFileSync, execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { conditions, machineDetails, machineSlug } from '../lib/machine.mjs';
import { families } from './models.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const stepScript = fileURLToPath(new URL('./step.mjs', import.meta.url));
const allSteps = ['make', 'open', 'save', 'validate', 'run', 'decode-last', 'decode-all', 'decode-stream', 'decode-columns', 'app-open', 'app'];
const defaultSizes = { allToAll: [100, 200, 300], allToAllArray: [100, 200, 300, 1000], distinct: [5000, 20000, 45000] };

// Each step's peak, estimated from its relationships, measured for the proposal (docs/proposals/largerProjects.md, Memory per
// relationship): 5.0 KB of indented JSON, 3.4 KB of objects, 26 KB of the engine's property tree and some 11 KB more to run it.
const megabyte = 2 ** 20;
// app-open is the window's renderer (its peak, not this process's): a whole window of relationships for a model without arrays.
const perRelationship = { make: 20e3, open: 18e3, save: 20e3, validate: 30e3, run: 42e3, 'decode-last': 2e3, 'decode-all': 4e3, 'decode-stream': 2e3, 'decode-columns': 1e3, 'app-open': 20e3, app: 20e3 };
// A relationship array's member, measured at 500 and 1,000 fireflies (docs/relationshipArrays.md, What it costs): nothing in the file, nothing
// to open or save (the window holds a large array packed, stage 2), some 150 bytes to validate and 800 to run, its resets compiled once, and
// in the window a few typed numbers for its drawing and picking.
const perArrayMember = { make: 0, open: 0, save: 0, validate: 150, run: 800, 'decode-last': 2e3, 'decode-all': 4e3, 'decode-stream': 2e3, 'decode-columns': 1e3, 'app-open': 100, app: 800 };
const estimatedBytes = (step, relationships, arrayed = false) => 200 * megabyte + (arrayed ? perArrayMember : perRelationship)[step] * relationships;

const { values: options } = parseArgs({
    options: {
        family: { type: 'string', multiple: true },
        sizes: { type: 'string' },
        periods: { type: 'string', default: '1' },
        steps: { type: 'string' },
        engine: { type: 'string', default: join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine') },
        'budget-mb': { type: 'string', default: '2500' },
        'minimum-free': { type: 'string', default: '25' },
        'run-time': { type: 'string', default: '0.1' },
        gpu: { type: 'boolean', default: false },
        output: { type: 'string' }
    }
});
const chosenFamilies = options.family ?? families;
for (const family of chosenFamilies) if (!families.includes(family)) throw new Error(`Unknown family ${family}; expected ${families.join(', ')}.`);
const steps = options.steps ? options.steps.split(',') : allSteps.filter((step) => step !== 'app-open' && step !== 'app');
for (const step of steps) if (!allSteps.includes(step)) throw new Error(`Unknown step ${step}; expected ${allSteps.join(', ')}.`);
const budget = Number(options['budget-mb']) * megabyte;

// The system's free memory as macOS reports it, or null elsewhere.
function freePercentage() {
    if (process.platform !== 'darwin') return null;
    try {
        const said = execFileSync('memory_pressure', [], { encoding: 'utf8', timeout: 20000 });
        const found = /free percentage:\s*(\d+)%/.exec(said);
        return found ? Number(found[1]) : null;
    } catch {
        return null;
    }
}

// The app step's run, as long as asked (step.mjs hands it to the window).
process.env.KONJUGATE_LARGE_MODEL_RUN_TIME = options['run-time'];
// The app steps drawn with the graphics card (--gpu), as a person's app draws, or in software as the interaction tests draw (the default,
// as every result recorded before 9 December 2026 was measured).
if (options.gpu) process.env.KONJUGATE_LARGE_MODEL_GPU = '1';
async function runStep(args) {
    const { stdout } = await promisify(execFile)(process.execPath, [`--max-old-space-size=${Math.round(budget / megabyte)}`, '--expose-gc', stepScript, ...args], { maxBuffer: 1024 * 1024 });
    return JSON.parse(stdout.trim().split('\n').at(-1));
}

const mb = (bytes) => (bytes === null || bytes === undefined ? '' : String(Math.round(bytes / megabyte)));
const rows = [];
let stopped = null;
console.log('family    size  relationships  step           ms   process MB  engine MB  note');
outer: for (const family of chosenFamilies) {
    const sizes = options.sizes ? options.sizes.split(',').map(Number) : defaultSizes[family];
    for (const size of sizes) {
        const directory = await mkdtemp(join(tmpdir(), 'konjugateLargeModel-'));
        try {
            let relationships = null;
            let nodes = null;
            for (const step of ['make', ...steps.filter((name) => name !== 'make')]) {
                const rowsBefore = rows.length;
                const free = freePercentage();
                if (free !== null && free < Number(options['minimum-free'])) {
                    stopped = `free memory was ${free}%, below ${options['minimum-free']}%: another job is running, so the run stopped before ${family} ${size} ${step}`;
                    break outer;
                }
                const arrayed = family === 'allToAllArray';
                if (relationships !== null && estimatedBytes(step, relationships, arrayed) > budget) {
                    rows.push({ family, size, relationships, step, skipped: `estimated ${mb(estimatedBytes(step, relationships, arrayed))} MB, over the budget` });
                } else if ((step === 'validate' || step === 'run') && !existsSync(options.engine)) {
                    rows.push({ family, size, relationships, step, skipped: `no engine at ${options.engine}` });
                } else if (step.startsWith('decode') && !rows.some((row) => row.family === family && row.size === size && row.step === 'run' && row.code === 0)) {
                    rows.push({ family, size, relationships, step, skipped: 'no result to read' });
                } else {
                    const args = step === 'make' ? ['make', family, String(size), options.periods, directory]
                        : step === 'validate' || step === 'run' ? [step, directory, options.engine]
                        : step.startsWith('decode') ? ['decode', directory, step.slice('decode-'.length)]
                        : step === 'app-open' || step === 'app' ? [step, directory, String(nodes ?? size), arrayed ? 'array' : 'none']
                        : [step, directory];
                    const measured = await runStep(args);
                    if (step === 'make') { relationships = measured.relationships; nodes = measured.nodes; }
                    rows.push({ family, size, relationships, ...measured, step });
                    // The app step's edit, save and run, each a row of its own after its open.
                    if (step === 'app') {
                        const row = rows.at(-1);
                        row.step = 'app-open';
                        const followed = measured.followed ?? {};
                        if (followed.edit) rows.push({ family, size, relationships, step: 'app-edit', milliseconds: followed.edit.milliseconds, note: followed.edit.status });
                        if (followed.save) rows.push({ family, size, relationships, step: 'app-save', milliseconds: followed.save.milliseconds, note: followed.save.error ?? `${mb(followed.save.bytes)} MB file, sent as ${followed.save.transfer}` });
                        if (followed.run) rows.push({ family, size, relationships, step: 'app-run', milliseconds: followed.run.milliseconds, rendererPeakBytes: measured.rendererPeakAfterBytes, engineResidentBytes: followed.run.enginePeakBytes, note: `to ${followed.run.completedTo} s` });
                    }
                }
                for (const row of rows.slice(rowsBefore)) {
                    const note = row.skipped ?? (row.code ? `exit ${row.code} ${row.diagnostics ?? ''}` : row.note !== undefined ? row.note : row.step === 'make' ? `${mb(row.textBytes)} MB text, ${mb(row.fileBytes)} MB file`
                        : row.resultBytes ? `${mb(row.resultBytes)} MB result` : row.heapBytes !== undefined ? `${mb(row.heapBytes)} MB held, ${row.checkpoints} checkpoints`
                            : row.step === 'app-open' && row.status ? `${row.status}; validated at ${row.validatedMilliseconds} ms` : '');
                    console.log([family.padEnd(9), String(size).padStart(5), String(relationships ?? '').padStart(14), `  ${row.step.padEnd(13)}`, String(row.milliseconds ?? '').padStart(7),
                        mb(row.rendererPeakBytes ?? row.residentBytes).padStart(12), mb(row.engineResidentBytes).padStart(10), ` ${note}`].join(' '));
                }
            }
        } finally {
            await rm(directory, { recursive: true, force: true });
        }
    }
}
if (stopped) console.log(`Stopped: ${stopped}.`);

const machine = machineDetails();
const output = options.output ?? join(root, 'out', 'benchmarks', 'largeModels', `${machineSlug(machine)}.json`);
await mkdir(dirname(output), { recursive: true });
await writeFile(output, `${JSON.stringify({ machine, conditions: conditions(), options: { ...options, budgetBytes: budget }, stopped, rows }, null, 4)}\n`);
console.log(`Wrote ${output}.`);
