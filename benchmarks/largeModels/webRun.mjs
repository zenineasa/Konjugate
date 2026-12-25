/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A run of a large model in the web edition, timed as a person waits for it (docs/proposals/largerProjects.md, recommendation 19):
//
//     npm run build:webShell:threads
//     node benchmarks/largeModels/webRun.mjs [--family allToAllArray] [--size 1000] [--lengths 0.1,0.3] [--repeats 3] [--headed] [--trace <file>]
//
// Serves the threaded web shell (scripts/serveWebShell.mjs), opens it in Playwright's Chromium, loads the benchmark's model
// (benchmarks/largeModels/models.mjs) with each run length, waits for its validation to settle, then presses Start in the Run dialog
// and times, for each run: to the engine's job starting (what the page does first: validating again, building the engine's input),
// and to the result being complete. Prints each and the medians, as JSON last. --trace writes Chrome's trace of the last run, with the CPU
// profile of every thread (the engine's workers included), and prints the functions that took the most of it, by their own time.

import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { rootDirectory } from '../../scripts/developmentEnvironment.mjs';
import { largeModel } from './models.mjs';

const options = { family: 'allToAllArray', size: 1000, lengths: [0.1, 0.3], repeats: 3, headed: false, port: 4817, trace: null };
for (let index = 2; index < process.argv.length; index += 1) {
    const argument = process.argv[index];
    if (argument === '--family') options.family = process.argv[++index];
    else if (argument === '--size') options.size = Number(process.argv[++index]);
    else if (argument === '--lengths') options.lengths = process.argv[++index].split(',').map(Number);
    else if (argument === '--repeats') options.repeats = Number(process.argv[++index]);
    else if (argument === '--headed') options.headed = true;
    else if (argument === '--port') options.port = Number(process.argv[++index]);
    else if (argument === '--trace') options.trace = process.argv[++index];
    else throw new Error(`Unknown option ${argument}.`);
}

const server = spawn(process.execPath, ['scripts/serveWebShell.mjs', 'threads'], {
    cwd: rootDirectory, env: { ...process.env, PORT: String(options.port) }, stdio: ['ignore', 'pipe', 'inherit']
});
await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The web shell server did not start in 15 s.')), 15000);
    server.stdout.on('data', (chunk) => { if (String(chunk).includes('Web shell served at')) { clearTimeout(timer); resolve(); } });
    server.once('exit', (code) => reject(new Error(`serveWebShell.mjs exited with code ${code}.`)));
});

const median = (values) => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
};
const seconds = (ms) => Number((ms / 1000).toFixed(2));

const { chromium } = await import('playwright');
const browser = await chromium.launch({ headless: !options.headed });
const results = [];
try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    await page.goto(`http://localhost:${options.port}/`, { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction(() => Boolean(window.__debugProject), null, { timeout: 60000 });
    for (const length of options.lengths) {
        const { document: file } = largeModel(options.family, options.size);
        file.runConfigurations = file.runConfigurations.map((configuration) => ({ ...configuration, targetTime: length }));
        for (let repeat = 0; repeat < options.repeats; repeat += 1) {
            await page.evaluate(async (text) => {
                if (window.__debugTour?.active()) window.__debugTour.stop();
                document.querySelectorAll('.contextCard').forEach((card) => card.classList.add('hidden'));
                await window.__debugProject.load(JSON.parse(text), 'large.kjt');
            }, JSON.stringify(file));
            await page.waitForFunction((count) => window.__debugProject.nodeCount() === count, options.size, { timeout: 180000 });
            await page.evaluate(() => window.__debugSettle?.validation());
            await page.waitForFunction(() => !document.querySelector('#runButton').disabled, null, { timeout: 60000 });
            await page.evaluate(() => document.querySelector('#runButton').click());
            await page.waitForFunction(() => document.querySelector('#runLaunchDialog').open, null, { timeout: 30000 });
            const tracing = options.trace && length === options.lengths.at(-1) && repeat === options.repeats - 1;
            if (tracing) await browser.startTracing(page, { path: options.trace, categories: ['disabled-by-default-v8.cpu_profiler', 'v8.execute', 'devtools.timeline'] });
            // Online off, as the interaction tests run: the run to its end, then its result.
            const timing = await page.evaluate(() => new Promise((resolve, reject) => {
                const online = document.querySelector('#runOnlineMode');
                if (online?.checked) { online.checked = false; online.dispatchEvent(new Event('change', { bubbles: true })); }
                const before = window.__debugResults.jobId();
                const start = performance.now();
                let jobStarted = null;
                const guard = setTimeout(() => reject(new Error('The run did not complete in 10 minutes.')), 600000);
                const watch = () => {
                    const now = performance.now();
                    if (jobStarted === null && window.__debugResults.jobId() && window.__debugResults.jobId() !== before) jobStarted = now - start;
                    if (window.__debugResults.completedTo() !== null && window.__debugResults.jobId() !== before) {
                        clearTimeout(guard);
                        resolve({ toJob: jobStarted, toResult: now - start });
                        return;
                    }
                    setTimeout(watch, 20);
                };
                document.querySelector('#startRun').click();
                watch();
            }));
            if (tracing) await browser.stopTracing();
            const entry = { length, repeat, toJobSeconds: seconds(timing.toJob ?? NaN), toResultSeconds: seconds(timing.toResult) };
            results.push(entry);
            console.log(`${options.family} ${options.size}, a ${length} s run: the engine's job started at ${entry.toJobSeconds} s, the result complete at ${entry.toResultSeconds} s`);
            await page.evaluate(() => document.querySelector('#closeResultsButton, [data-action="closeResults"]')?.click());
        }
    }
} finally {
    await browser.close();
    server.kill();
}
if (options.trace) console.log(selfTimes(JSON.parse(await readFile(options.trace, 'utf8'))));
const summary = options.lengths.map((length) => {
    const runs = results.filter((entry) => entry.length === length);
    return { length, toJobSeconds: median(runs.map((entry) => entry.toJobSeconds)), toResultSeconds: median(runs.map((entry) => entry.toResultSeconds)) };
});
for (const { length, toJobSeconds, toResultSeconds } of summary) console.log(`Median, a ${length} s run: job started ${toJobSeconds} s, result ${toResultSeconds} s`);
console.log(JSON.stringify({ family: options.family, size: options.size, results, summary }));

// The functions that took the most CPU in a trace, by their own time over every thread's profile: { thread, function, seconds }, the 25
// largest, and each thread's total.
function selfTimes(trace) {
    const events = trace.traceEvents ?? trace;
    const threadNames = new Map(events.filter((event) => event.name === 'thread_name').map((event) => [`${event.pid}:${event.tid}`, event.args?.name]));
    const profiles = new Map();
    for (const event of events) {
        if (event.name !== 'ProfileChunk' && event.name !== 'Profile') continue;
        const key = `${event.pid}:${event.id}`;
        if (!profiles.has(key)) profiles.set(key, { thread: threadNames.get(`${event.pid}:${event.tid}`) ?? `${event.pid}:${event.tid}`, nodes: new Map(), samples: [], deltas: [] });
        const profile = profiles.get(key);
        const data = event.args?.data ?? {};
        for (const node of data.cpuProfile?.nodes ?? []) profile.nodes.set(node.id, node.callFrame?.functionName || node.callFrame?.url || '(anonymous)');
        profile.samples.push(...(data.cpuProfile?.samples ?? []));
        profile.deltas.push(...(data.timeDeltas ?? []));
    }
    const totals = new Map();
    const threads = new Map();
    for (const profile of profiles.values()) {
        profile.samples.forEach((sample, index) => {
            const name = profile.nodes.get(sample) ?? '?';
            const micros = profile.deltas[index + 1] ?? 0;
            if (name === '(idle)' || name === '(program)') return;
            const key = `${profile.thread}\t${name}`;
            totals.set(key, (totals.get(key) ?? 0) + micros);
            threads.set(profile.thread, (threads.get(profile.thread) ?? 0) + micros);
        });
    }
    const invokes = [...totals].filter(([key]) => /\tinvoke_/.test(key)).reduce((sum, [, micros]) => sum + micros, 0);
    return [
        ...[...threads].sort((a, b) => b[1] - a[1]).map(([thread, micros]) => `${thread}: ${(micros / 1e6).toFixed(2)} s busy`),
        `invoke_* (Emscripten's exceptions through JavaScript), own time: ${(invokes / 1e6).toFixed(2)} s`,
        ...[...totals].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([key, micros]) => `${(micros / 1e6).toFixed(2)} s  ${key.replaceAll('\t', '  ')}`)
    ].join('\n');
}
