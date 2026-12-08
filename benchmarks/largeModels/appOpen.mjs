/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The app-open step of the large-model harness (benchmarks/largeModels/step.mjs): run by scripts/exploreApp.mjs, so the app is launched off
// the screen as the interaction suite launches it (docs/drivingTheApp.md). The model in KONJUGATE_LARGE_MODEL is handed to the app as the
// system hands it a file a person opens; timed from then until the new window holds its KONJUGATE_LARGE_MODEL_NODES nodes and every member
// of its relationship array, and has drawn two frames since; then until its validation has settled. Logs one line: {"appOpen": { milliseconds, rendererPeakBytes, ... }}, the
// window's renderer process's peak working set (Electron's app metrics) the memory the proposal's renderer target is about.
//
// KONJUGATE_LARGE_MODEL_ACTIONS (the harness's app step) goes on in the same window, each timed and logged with the open: edit, a node
// renamed in its card and the time until the validation after it says its verdict (the proposal's "validate after an edit"); save, Save
// pressed and the time until the file is written again, and whether it crossed to main as its text or in parts; run, the model run from the
// Run dialog to `KONJUGATE_LARGE_MODEL_RUN_TIME` seconds of model time, with the engine process's peak resident memory by the system's count.
//
// KONJUGATE_LARGE_MODEL_PROFILE, a folder: CPU profiles taken meanwhile, written there as Chrome writes them (open them in its DevTools'
// Performance panel, or summarise them with benchmarks/largeModels/profileSummary.mjs): the window's and the main process's, one pair for
// the open (open-window.cpuprofile, open-main.cpuprofile) and one for each action (edit-window.cpuprofile, ...).

export async function explore(driver, { waitFor, log }) {
    const { app } = await import('electron');
    const path = process.env.KONJUGATE_LARGE_MODEL;
    const nodes = Number(process.env.KONJUGATE_LARGE_MODEL_NODES);
    const renderers = () => new Map(app.getAppMetrics().filter((metric) => metric.type === 'Tab').map((metric) => [metric.pid, metric]));
    const before = new Set(renderers().keys());
    const handles = driver.allHandles();
    const profiler = process.env.KONJUGATE_LARGE_MODEL_PROFILE ? await createProfiler(app, process.env.KONJUGATE_LARGE_MODEL_PROFILE) : null;
    await profiler?.start('open');
    const started = performance.now();
    await driver.simulateOsFileOpen(path);
    const window = await driver.waitForNewHandle(handles);
    // Every node, and the array's every member, drawn (a large model shows only some nodes' labels, so the drawing is asked).
    const members = process.env.KONJUGATE_LARGE_MODEL_MEMBERS !== undefined ? Number(process.env.KONJUGATE_LARGE_MODEL_MEMBERS) : nodes * (nodes - 1) / 2;
    await waitFor(window, `window.__arrayMembersDrawn?.() === ${members} && window.__debugProject.nodeCount() === ${nodes}`, 'The model did not open.', 120000);
    // And shown: two frames drawn since.
    await window.evaluate('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    const drawn = performance.now() - started;
    // The window's own work, apart from the frames: the model taken in, and its arrays' drawings made.
    const windowWork = await window.evaluate('window.__debugProject.lastLoad()');
    await profiler?.stop({ project: window });
    // Its validation settled (the engine's verdict in, or its error): the status line keeps the last action's text ("Project loaded").
    const validated = await Promise.race([
        window.evaluate('window.__debugSettle.validation()').then(() => performance.now() - started),
        new Promise((resolve) => setTimeout(() => resolve(null), 180000))
    ]);
    const status = await window.evaluate(`(() => { const summary = document.querySelector('#validationSummary'); return (summary?.dataset.validationSource ?? 'nothing') + ': ' + (summary?.textContent?.trim() ?? ''); })()`);
    const opened = [...renderers().values()].filter((metric) => !before.has(metric.pid));
    const metric = opened.sort((left, right) => right.memory.peakWorkingSetSize - left.memory.peakWorkingSetSize)[0] ?? null;
    const actions = (process.env.KONJUGATE_LARGE_MODEL_ACTIONS ?? '').split(',').filter(Boolean);
    const followed = {};
    const profiled = async (name, action) => { await profiler?.start(name); try { return await action(); } finally { await profiler?.stop({ project: window }); } };
    if (actions.includes('edit')) followed.edit = await profiled('edit', () => editAndValidate(window, waitFor));
    if (actions.includes('save')) followed.save = await profiled('save', () => saveAgain(window, path));
    if (actions.includes('run')) followed.run = await profiled('run', () => runFromDialog(window, waitFor, Number(process.env.KONJUGATE_LARGE_MODEL_RUN_TIME ?? 0.1)));
    // The renderer's peak over everything done in it.
    const after = [...renderers().values()].find((candidate) => candidate.pid === metric?.pid) ?? metric;
    log(JSON.stringify({ appOpen: {
        milliseconds: Math.round(drawn), windowMilliseconds: windowWork?.milliseconds ?? null, windowWithDrawingsMilliseconds: windowWork?.withDrawingsMilliseconds ?? null, validatedMilliseconds: validated === null ? null : Math.round(validated), status, members,
        rendererPeakBytes: metric ? metric.memory.peakWorkingSetSize * 1024 : null, rendererBytes: metric ? metric.memory.workingSetSize * 1024 : null,
        ...(actions.length ? { followed, rendererPeakAfterBytes: after ? after.memory.peakWorkingSetSize * 1024 : null } : {})
    } }));
}

// CPU profiles of the app's windows (each through its debugger, attached as the window is made, so a window's start is in its profile)
// and of the main process (through its inspector), started and stopped together; stop writes them, named after the phase.
async function createProfiler(app, folder) {
    const { mkdir, writeFile } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const { Session } = await import('node:inspector');
    const { webContents } = await import('electron');
    await mkdir(folder, { recursive: true });
    const main = new Session();
    main.connect();
    const post = (method, parameters = {}) => new Promise((resolve, reject) => main.post(method, parameters, (error, result) => (error ? reject(error) : resolve(result))));
    await post('Profiler.enable');
    let phase = null;
    const windows = new Set();
    const attach = async (contents) => {
        if (windows.has(contents) || contents.getType() !== 'window') return;
        windows.add(contents);
        contents.once('destroyed', () => windows.delete(contents));
        try {
            // The driver may hold the debugger already (it answers the window's own dialogs through it): shared, then.
            if (!contents.debugger.isAttached()) contents.debugger.attach('1.3');
            await contents.debugger.sendCommand('Profiler.enable');
            if (phase) await contents.debugger.sendCommand('Profiler.start');
        } catch (error) {
            console.warn(`Not profiling a window: ${error.message}`);
            windows.delete(contents);
        }
    };
    for (const contents of webContents.getAllWebContents()) await attach(contents);
    app.on('web-contents-created', (event, contents) => { void attach(contents); });
    return {
        async start(name) {
            phase = name;
            await post('Profiler.start');
            for (const contents of windows) await contents.debugger.sendCommand('Profiler.start').catch(() => {});
        },
        // project: the handle of the project's window, whose profile is <phase>-window; any other window's is <phase>-other-<n>.
        async stop({ project = null } = {}) {
            const name = phase;
            phase = null;
            const { profile } = await post('Profiler.stop');
            await writeFile(join(folder, `${name}-main.cpuprofile`), JSON.stringify(profile));
            let index = 0;
            for (const contents of windows) {
                const stopped = await contents.debugger.sendCommand('Profiler.stop').catch(() => null);
                if (!stopped?.profile || stopped.profile.nodes.length <= 3) continue;
                const own = project?._raw?.webContents === contents;
                await writeFile(join(folder, own ? `${name}-window.cpuprofile` : `${name}-other-${index += 1}.cpuprofile`), JSON.stringify(stopped.profile));
            }
        }
    };
}

const isEngine = (command) => /konjugateEngine(\s|$)/.test(command);
// The engine processes' resident memory now, by the system's count (the engine runs as a process of its own).
async function engineResidentBytes() {
    const { execFileSync } = await import('node:child_process');
    return execFileSync('ps', ['-axo', 'rss=,command=']).toString().trim().split('\n')
        .map((line) => /^\s*(\d+)\s+(.*)$/.exec(line)).filter((match) => match && isEngine(match[2].split(' ')[0]))
        .reduce((sum, match) => sum + Number(match[1]) * 1024, 0);
}

// A node renamed in its card, as a person does, and the time until the validation that edit starts says its verdict.
async function editAndValidate(window, waitFor) {
    await window.evaluate(`document.querySelector('.objectLabel')?.click()`);
    await waitFor(window, `!document.querySelector('#nodeEditor').classList.contains('hidden')`, 'No node card opened to edit.', 30000);
    await window.evaluate('window.__debugSettle.validation()');
    const started = performance.now();
    await window.evaluate(`(() => { const input = document.querySelector('#editNodeName'); input.value = input.value + ' (edited)'; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    const edited = performance.now() - started;
    await waitFor(window, `document.querySelector('#validationSummary').dataset.validationSource !== 'engine'`, 'The edit started no validation.', 30000).catch(() => {});
    await window.evaluate('window.__debugSettle.validation()');
    // Who answered: the engine ("engine"), or its error.
    const status = await window.evaluate(`(() => { const summary = document.querySelector('#validationSummary'); return 'validated by ' + (summary?.dataset.validationSource ?? 'nothing') + ': ' + (summary?.textContent?.trim() ?? ''); })()`);
    return { milliseconds: Math.round(performance.now() - started), editMilliseconds: Math.round(edited), status };
}

// Save pressed, and the time until the file it came from is written again (its size the same twice running: written whole).
async function saveAgain(window, path) {
    const { stat } = await import('node:fs/promises');
    const was = await stat(path);
    const started = performance.now();
    await window.evaluate(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 's', metaKey: true, ctrlKey: true, bubbles: true, cancelable: true }))`);
    let last = null;
    for (let attempt = 0; attempt < 6000; attempt += 1) {
        const now = await stat(path).catch(() => null);
        if (now && (now.ino !== was.ino || now.mtimeMs !== was.mtimeMs)) {
            if (last && last.size === now.size && last.mtimeMs === now.mtimeMs) {
                return { milliseconds: Math.round(performance.now() - started), bytes: now.size, transfer: (await window.evaluate('window.__debugProject.lastTransfers()')).save ?? null };
            }
            last = now;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return { milliseconds: null, error: 'not written within 5 minutes' };
}

// Run from the Run dialog to `time`, batch, timed from Start until the result is complete, the engine's peak sampled meanwhile.
async function runFromDialog(window, waitFor, time) {
    await window.evaluate('window.__debugSettle.validation()');
    await waitFor(window, `!document.querySelector('#runButton').disabled`, 'Run was not offered.', 60000);
    await window.evaluate(`document.querySelector('#runButton').click()`);
    await waitFor(window, `document.querySelector('#runLaunchDialog').open`, 'The Run dialog did not open.', 30000);
    let enginePeakBytes = 0;
    const sampler = setInterval(() => { engineResidentBytes().then((bytes) => { enginePeakBytes = Math.max(enginePeakBytes, bytes); }, () => {}); }, 200);
    const started = performance.now();
    try {
        await window.evaluate(`(() => {
            document.querySelector('#runTargetTime').value = '${time}';
            const online = document.querySelector('#runOnlineMode'); if (online) { online.checked = false; online.dispatchEvent(new Event('change', { bubbles: true })); }
            document.querySelector('#startRun').click();
        })()`);
        await waitFor(window, `window.__debugResults.completedTo() !== null`, 'The run did not finish.', 30 * 60 * 1000);
    } finally {
        clearInterval(sampler);
    }
    return { milliseconds: Math.round(performance.now() - started), completedTo: await window.evaluate('window.__debugResults.completedTo()'), enginePeakBytes };
}
