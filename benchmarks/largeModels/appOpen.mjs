/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The app-open step of the large-model harness (benchmarks/largeModels/step.mjs): run by scripts/exploreApp.mjs, so the app is launched off
// the screen as the interaction suite launches it (docs/drivingTheApp.md). The model in KONJUGATE_LARGE_MODEL is handed to the app as the
// system hands it a file a person opens; timed from then until the new window holds its KONJUGATE_LARGE_MODEL_NODES nodes and every member
// of its relationship array, and has drawn two frames since; then until its validation says its verdict, when it does. Logs one line: {"appOpen": { milliseconds, rendererPeakBytes, ... }}, the
// window's renderer process's peak working set (Electron's app metrics) the memory the proposal's renderer target is about.

export async function explore(driver, { waitFor, log }) {
    const { app } = await import('electron');
    const path = process.env.KONJUGATE_LARGE_MODEL;
    const nodes = Number(process.env.KONJUGATE_LARGE_MODEL_NODES);
    const renderers = () => new Map(app.getAppMetrics().filter((metric) => metric.type === 'Tab').map((metric) => [metric.pid, metric]));
    const before = new Set(renderers().keys());
    const handles = driver.allHandles();
    const started = performance.now();
    await driver.simulateOsFileOpen(path);
    const window = await driver.waitForNewHandle(handles);
    // Every node, and the array's every member, drawn (a large model shows only some nodes' labels, so the drawing is asked).
    const members = process.env.KONJUGATE_LARGE_MODEL_MEMBERS !== undefined ? Number(process.env.KONJUGATE_LARGE_MODEL_MEMBERS) : nodes * (nodes - 1) / 2;
    await waitFor(window, `window.__arrayMembersDrawn?.() === ${members} && window.__debugProject.nodeCount() === ${nodes}`, 'The model did not open.', 120000);
    // And shown: two frames drawn since.
    await window.evaluate('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    const drawn = performance.now() - started;
    // Its validation's verdict on the status line ("Model valid", or its errors), when it says one.
    const verdict = `/^(?:Model valid|\\d+ model (?:errors?|warnings?))/.test(document.querySelector('#validationSummary')?.textContent?.trim() ?? '')`;
    const validated = await waitFor(window, verdict, 'Its validation did not finish.', 60000).then(() => performance.now() - started, () => null);
    const status = await window.evaluate(`document.querySelector('#validationSummary')?.textContent?.trim() ?? ''`);
    // The window's own work, apart from the frames: the model taken in, and its arrays' drawings made.
    const windowWork = await window.evaluate('window.__debugProject.lastLoad()');
    const opened = [...renderers().values()].filter((metric) => !before.has(metric.pid));
    const metric = opened.sort((left, right) => right.memory.peakWorkingSetSize - left.memory.peakWorkingSetSize)[0] ?? null;
    log(JSON.stringify({ appOpen: {
        milliseconds: Math.round(drawn), windowMilliseconds: windowWork?.milliseconds ?? null, windowWithDrawingsMilliseconds: windowWork?.withDrawingsMilliseconds ?? null, validatedMilliseconds: validated === null ? null : Math.round(validated), status, members,
        rendererPeakBytes: metric ? metric.memory.peakWorkingSetSize * 1024 : null, rendererBytes: metric ? metric.memory.workingSetSize * 1024 : null
    } }));
}
