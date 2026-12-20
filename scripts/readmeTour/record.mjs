/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Records the footage of the README's tour GIF (scripts/readmeTour/compose.mjs puts it together): each scene drives the real app
// off the screen and keeps its frames, timestamped, in out/readmeTour/frames/<scene>/. Run through scripts/readmeTour/make.mjs, or:
//
//     node scripts/exploreApp.mjs scripts/readmeTour/record.mjs --out out/readmeTour/frames --minutes 20
//
// The window is 1280 × 800 so the interface is large in each crop. Frames are whole windows; compose.mjs crops them. Run with
// exploreApp.mjs's --lang, it records the app in that language: every wait below is on the app's own words in the language it
// started in (t()), or on no words at all.

import { readFile, mkdir, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { t } from '../../src/i18n.mjs';
import { pageLiteral } from '../../tests/pageLiteral.mjs';

const WIDTH = 1280;
const HEIGHT = 800;
const examplesFolder = resolve('examples');

// Captures the window over and over until stopped, each frame with the time it was taken.
function recorder(raw, folder) {
    const frames = [];
    let stopped = false;
    let loop = null;
    const startedAt = Date.now();
    return {
        start() {
            loop = (async () => {
                while (!stopped) {
                    const takenAt = Date.now() - startedAt;
                    try {
                        const image = await raw.webContents.capturePage();
                        frames.push({ t: takenAt, jpeg: image.toJPEG(92) });
                    } catch {
                        // A frame missed while the page redraws is skipped, not fatal.
                    }
                }
            })();
        },
        mark(name) {
            frames.push({ t: Date.now() - startedAt, mark: name });
        },
        async stop() {
            stopped = true;
            await loop;
            await rm(folder, { recursive: true, force: true });
            await mkdir(folder, { recursive: true });
            const index = [];
            let number = 0;
            for (const frame of frames) {
                if (frame.mark) {
                    index.push({ t: frame.t, mark: frame.mark });
                    continue;
                }
                const file = `${String(number).padStart(5, '0')}.jpg`;
                number += 1;
                await writeFile(join(folder, file), frame.jpeg);
                index.push({ t: frame.t, file });
            }
            await writeFile(join(folder, 'frames.json'), JSON.stringify({ width: WIDTH, height: HEIGHT, frames: index }, null, 1));
            return number;
        }
    };
}

export async function explore(driver, { window, waitFor, sleep, log, outputDirectory }) {
    const raw = window._raw;
    await window.resize(WIDTH, HEIGHT);
    await sleep(1500);
    // Every "Discard unsaved changes?" on the way is answered Discard changes.
    const discard = t('dialog.discard.button');
    driver.setDialogPolicy((dialog) => (dialog.buttons?.includes(discard) ? { button: discard } : undefined));

    const evaluate = (expression) => window.evaluate(expression);
    const click = (selector) => evaluate(`document.querySelector(${pageLiteral(selector)}).click()`);
    const waitForSelectorOpen = (selector, timeout) => waitFor(window, `document.querySelector(${pageLiteral(selector)})?.open`, `${selector} did not open.`, timeout);
    const complete = t('run.complete');
    // A parameter's value field, whatever the parameter: its label in this language, split where the name goes.
    const valueLabel = t('results.parameters.valueOf', { parameter: '\u0000' }).split('\u0000');
    const statusSays = (text) => `document.querySelector('#statusText')?.textContent.startsWith(${pageLiteral(text)})`;

    log(`language ${await evaluate('document.documentElement.lang')}: "${complete}"`);
    async function openExample(id) {
        await click('#exampleButton');
        await waitForSelectorOpen('#examplesExplorerDialog');
        await evaluate(`(() => { if (!document.querySelector('#examplesExplorerNav').hidden) document.querySelector('#examplesExplorerBack').click(); document.querySelector('.examplesCategoryTile[data-facet="all"]').click(); })()`);
        await waitFor(window, `[...document.querySelectorAll('.examplesExplorerItem')].some((item) => (item.dataset.exampleId ?? '').includes(${pageLiteral(id)}))`, `${id} is not listed among ${await evaluate(`[...document.querySelectorAll('.examplesExplorerItem')].map((item) => item.dataset.exampleId).join(', ')`)}.`);
        await evaluate(`[...document.querySelectorAll('.examplesExplorerItem')].find((item) => (item.dataset.exampleId ?? '').includes(${pageLiteral(id)})).click()`);
        await click('#examplesExplorerLoad');
        await waitFor(window, `!document.querySelector('#examplesExplorerDialog').open && document.querySelectorAll('.node-label-container').length > 0`, `${id} did not open.`, 20000);
    }
    async function closeResults() {
        if (!await evaluate(`Boolean(document.querySelector('#closeResults')?.offsetParent)`)) return;
        await click('#closeResults');
        await waitForSelectorOpen('#closeResultsDialog');
        await click('#confirmCloseResults');
        await sleep(500);
    }
    async function run({ targetTime, online = false }) {
        await click('#runButton');
        await waitForSelectorOpen('#runLaunchDialog');
        await evaluate(`(() => {
            const time = document.querySelector('#runTargetTime');
            time.value = ${pageLiteral(String(targetTime))};
            time.dispatchEvent(new Event('input', { bubbles: true }));
            time.dispatchEvent(new Event('change', { bubbles: true }));
            const online = document.querySelector('#runOnlineMode');
            if (online.checked !== ${online}) online.click();
        })()`);
        await sleep(300);
        await click('#startRun');
    }
    const fit = async () => {
        await evaluate(`document.querySelector('.cubeFit')?.click()`);
        await sleep(1200);
    };
    // Glides the timeline from one end to the other, as a person scrubbing it would.
    async function scrub(seconds, from = 0, to = 1) {
        const steps = Math.round(seconds * 12);
        for (let step = 0; step <= steps; step += 1) {
            const fraction = from + (to - from) * (step / steps);
            await evaluate(`(() => { const timeline = document.querySelector('#resultTimeline'); timeline.value = String(Number(timeline.max) * ${fraction}); timeline.dispatchEvent(new Event('input', { bubbles: true })); })()`);
            await sleep(1000 / 12);
        }
    }
    async function setLiveValue(value, seconds) {
        // Moves the first live control's slider there in small steps, as a hand on it would.
        const start = Number(await evaluate(`document.querySelector('#liveParameterRows input[type="range"]').value`));
        const steps = Math.max(1, Math.round(seconds * 12));
        for (let step = 1; step <= steps; step += 1) {
            const next = start + (value - start) * (step / steps);
            await evaluate(`(() => { const slider = document.querySelector('#liveParameterRows input[type="range"]'); slider.value = String(${next}); slider.dispatchEvent(new Event('input', { bubbles: true })); slider.dispatchEvent(new Event('change', { bubbles: true })); })()`);
            await sleep(1000 / 12);
        }
    }

    const only = (process.env.KONJUGATE_TOUR_SCENES ?? '').split(',').filter(Boolean);
    const scenes = [
        // Data in, structure proposed: done first, while the project is still empty.
        ['causal', async (record) => {
            const csv = await readFile(join(examplesFolder, 'heatingRecord.csv'), 'utf8');
            await click('#causalInferenceButton');
            await sleep(600);
            record.start();
            await sleep(600);
            await evaluate(`window.__debugCausalInference.loadCsv(${pageLiteral(csv)})`);
            await waitFor(window, `!document.querySelector('#causalInferenceMappingSection').hidden`, 'The mapping did not show.', 10000);
            await sleep(1500);
            await click('#runCausalInference');
            await waitFor(window, `!document.querySelector('#commitCausalInference').hidden`, 'Causal inference found nothing.', 60000);
            record.mark('found');
            await sleep(2500);
            await click('#commitCausalInference');
            await waitFor(window, `document.querySelector('#causalInference').classList.contains('hidden')`, 'The proposal was not added.', 10000);
            record.mark('added');
            await sleep(2500);
            await fit();
            await sleep(1000);
        }],
        ['graph', async (record) => {
            record.start();
            await openExample('climateTippingCascade');
            record.mark('loaded');
            await sleep(1200);
            await fit();
            await sleep(2500);
        }],
        ['equation', async (record) => {
            record.start();
            await sleep(600);
            // The Greenland → AMOC bundle: its label opens the first relationship's editor.
            await evaluate(`(() => { const label = [...document.querySelectorAll('.bundleLabel')].find((element) => element.textContent.includes('Greenland') && element.textContent.includes('AMOC')) ?? document.querySelector('.bundleLabel'); label.querySelector('header strong')?.click() ?? label.click(); })()`);
            await waitFor(window, `!document.querySelector('#edgeEditor').classList.contains('hidden')`, 'The relationship did not open.', 10000);
            record.mark('open');
            await sleep(3500);
        }],
        ['result', async (record) => {
            await evaluate(`document.querySelector('#edgeEditor [data-close-card]')?.click()`);
            await sleep(400);
            await run({ targetTime: 150000 });
            await waitFor(window, statusSays(complete), 'The climate run did not finish.', 120000);
            await sleep(600);
            await evaluate(`[...document.querySelectorAll('.node-label-container')].find((label) => label.innerText.startsWith('Greenland')).click()`);
            await sleep(600);
            await evaluate(`document.querySelector('#nodeEditor [data-editor-tab="results"]')?.click()`);
            await sleep(800);
            await evaluate(`(() => { const timeline = document.querySelector('#resultTimeline'); timeline.value = '0'; timeline.dispatchEvent(new Event('input', { bubbles: true })); })()`);
            await sleep(800);
            record.start();
            await sleep(500);
            await scrub(4);
            await sleep(1500);
        }],
        ['live', async (record) => {
            await closeResults();
            await openExample('positionControlledJoint');
            await sleep(1000);
            await fit();
            await run({ targetTime: 30, online: true });
            await waitFor(window, `Boolean(document.querySelector('#liveParameterButton')?.offsetParent)`, 'The live controls did not appear.', 20000);
            await evaluate(`[...document.querySelectorAll('.node-label-container')].find((label) => label.innerText.startsWith('Joint link'))?.click()`);
            await sleep(500);
            await evaluate(`document.querySelector('#nodeEditor [data-editor-tab="results"]')?.click()`);
            await click('#liveParameterButton');
            await sleep(500);
            log('live rows', await evaluate(`[...document.querySelectorAll('#liveParameterRows .liveParameterRow')].map((row) => row.innerText.split('\\n')[0]).join(', ')`));
            record.start();
            await sleep(1500);
            await setLiveValue(0.3, 1);
            await sleep(2500);
            await setLiveValue(1.5, 1);
            await sleep(2500);
            await setLiveValue(0.8, 1);
            await sleep(2500);
            record.mark('end');
        }],
        ['fork', async (record) => {
            await waitFor(window, statusSays(complete), 'The live run did not finish.', 60000);
            await evaluate(`document.querySelector('#liveParameterButton[aria-expanded="true"]')?.click()`);
            await evaluate(`(() => { const timeline = document.querySelector('#resultTimeline'); timeline.value = String(Number(timeline.max) / 2); timeline.dispatchEvent(new Event('input', { bubbles: true })); })()`);
            await sleep(600);
            record.start();
            await sleep(400);
            await click('#branchesButton');
            await sleep(900);
            await click('#forkHereButton');
            await sleep(900);
            await evaluate(`(() => { const input = [...document.querySelectorAll('#forkParameterRows input[type=number]')].find((candidate) => { const label = candidate.getAttribute('aria-label') ?? ''; return label.startsWith(${pageLiteral(valueLabel[0])}) && label.endsWith(${pageLiteral(valueLabel[1])}); }); input.value = '0.4'; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); })()`);
            await sleep(900);
            await click('#confirmForkParameters');
            await waitForSelectorOpen('#runLaunchDialog');
            await evaluate(`(() => { const online = document.querySelector('#runOnlineMode'); if (online.checked) online.click(); })()`);
            await sleep(400);
            await click('#startRun');
            await waitFor(window, statusSays(complete), 'The fork did not finish.', 60000);
            await sleep(600);
            await click('#branchesButton');
            await sleep(500);
            await evaluate(`document.querySelectorAll('.branchCompareToggle').forEach((box) => { if (!box.checked && !box.disabled) box.click(); })`);
            await sleep(1200);
            await evaluate(`document.querySelector('#closeBranchesPanel')?.click()`);
            await evaluate(`[...document.querySelectorAll('.node-label-container')].find((label) => label.innerText.startsWith('Joint link'))?.click()`);
            await sleep(400);
            await evaluate(`document.querySelector('#nodeEditor [data-editor-tab="results"]')?.click()`);
            record.mark('compared');
            await sleep(3000);
        }],
        ['fit', async (record) => {
            await closeResults();
            await openExample('tankCalibration');
            await sleep(1000);
            await fit();
            await click('#parameterTuningButton');
            await sleep(500);
            const csv = await readFile(join(examplesFolder, 'tankCalibrationMeasured.csv'), 'utf8');
            await evaluate(`window.__debugParameterTuning.loadCsv(${pageLiteral(csv)}, 'tank.csv')`);
            await waitFor(window, `!document.querySelector('#parameterTuningParametersSection').hidden`, 'The tuning data did not load.', 10000);
            await sleep(600);
            record.start();
            await sleep(1200);
            await click('#runParameterTuning');
            await waitFor(window, `!document.querySelector('#parameterTuningReviewSection').hidden`, 'The fit did not finish.', 120000);
            record.mark('review');
            await evaluate(`document.querySelector('#parameterTuningReviewSection')?.scrollIntoView({ block: 'start' })`);
            await sleep(3500);
        }],
        ['export', async (record) => {
            await evaluate(`document.querySelector('#parameterTuning [data-close-card], #closeParameterTuning')?.click()`);
            await sleep(400);
            await click('#exportCodeButton');
            await waitForSelectorOpen('#exportCodeDialog');
            const choose = (selector, value) => evaluate(`(() => { const select = document.querySelector(${pageLiteral(selector)}); if (![...select.options].some((option) => option.value === ${pageLiteral(value)})) return false; select.value = ${pageLiteral(value)}; select.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
            log('export options', await evaluate(`[...document.querySelectorAll('#exportCodeDialog select')].map((select) => select.id + ': ' + [...select.options].map((option) => option.value).join('/')).join(' | ')`));
            record.start();
            await sleep(1600);
            await choose('#exportCodeLanguage', 'python');
            await sleep(1600);
            await choose('#exportCodeFormat', 'fmu');
            await sleep(2000);
        }]
    ];

    for (const [name, scene] of scenes) {
        if (only.length && !only.includes(name)) continue;
        const record = recorder(raw, join(outputDirectory, name));
        log(`scene ${name}`);
        try {
            await scene(record);
        } catch (error) {
            log(`  scene ${name} failed: ${error.message}`);
        }
        const count = await record.stop();
        log(`  ${count} frames`);
    }
}
