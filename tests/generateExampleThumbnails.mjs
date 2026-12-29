/* Copyright © 2026 Zenin Easa Panthakkalakath */

import { dialog } from 'electron';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pageLiteral } from './pageLiteral.mjs';

async function evaluate(window, expression) {
    return window.webContents.executeJavaScript(expression, true);
}

async function waitFor(window, expression, message, timeout = 5000) {
    const startedAt = Date.now();
    while (Date.now() - startedAt < timeout) {
        if (await evaluate(window, expression)) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(message);
}

// Regenerates the Examples Explorer's per-example preview screenshots by actually driving the
// running app: opening each bundled example, fitting the camera, and capturing the canvas --
// rather than hand-authoring images that would silently drift from the real model over time.
// Run via `npm run generate:exampleThumbnails` whenever an example's layout or content changes,
// or a new example is added. KONJUGATE_THUMBNAIL_EXAMPLES="a.kjt,papers/b.kjt" makes only those (a new example's), leaving the others' as
// they are.
export const thumbnailWidth = 800;

export async function generateExampleThumbnails(window) {
    const examplesDir = join(process.cwd(), 'examples');
    const originalShowMessageBox = dialog.showMessageBox;
    // Loading a second example while the first is unsaved-dirty raises a native "Discard
    // changes?" dialog that executeJavaScript can't click -- auto-answering it here (this
    // runs inside the same Electron main process as the app itself, so dialog is the exact
    // same module singleton main.mjs uses) sidesteps needing to drive an OS-level modal.
    dialog.showMessageBox = async () => ({ response: 1 });
    try {
        const only = (process.env.KONJUGATE_THUMBNAIL_EXAMPLES ?? '').split(',').map((id) => id.trim()).filter(Boolean);
        const listed = await evaluate(window, `window.projectFiles.listExamples().then((examples) => examples.map((e) => e.id))`);
        const exampleIds = only.length ? listed.filter((id) => only.includes(id)) : listed;
        if (only.length && exampleIds.length !== only.length) throw new Error(`Not bundled examples: ${only.filter((id) => !listed.includes(id)).join(', ')}.`);
        for (const id of exampleIds) {
            await evaluate(window, `document.querySelector('#exampleButton').click()`);
            await waitFor(window, `document.querySelector('#examplesExplorerDialog').open`, `Examples explorer did not open for ${id}.`);
            // It opens on its category tiles, or on every example where the last load left it.
            await evaluate(window, `(() => { if (document.querySelector('#examplesExplorerNav').hidden) document.querySelector('.examplesCategoryTile[data-facet="all"]').click(); })()`);
            await evaluate(window, `[...document.querySelectorAll('.examplesExplorerItem')].find((item) => item.dataset.exampleId === ${pageLiteral(id)}).click()`);
            await evaluate(window, `document.querySelector('#examplesExplorerLoad').click()`);
            await waitFor(window, `!document.querySelector('#examplesExplorerDialog').open`, `Examples explorer did not close after loading ${id}.`);
            await waitFor(window, `document.querySelectorAll('.node-label-container').length > 0`, `${id} did not load for thumbnail capture.`);
            await evaluate(window, `document.querySelector('.cubeFit').click()`);
            // capturePage() can return a frame from before the most recent paint under this
            // project's interaction-test harness (software rendering via --disable-gpu); this
            // delay is a settle window, not a fixed animation duration.
            await new Promise((resolve) => setTimeout(resolve, 2000));
            const rect = await evaluate(window, `(() => { const r = document.querySelector('#canvas').getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }; })()`);
            const captured = await window.webContents.capturePage(rect);
            // A thumbnail is shown at most 360 CSS pixels wide on the desktop (the Extensions dialog's detail pane; 240 in the Examples
            // explorer's), 720 device pixels on a 2× screen: a capture at the canvas's full Retina size (up to 2,800 px) only makes the
            // repository, the app and the web edition larger, so it is kept to 800.
            const image = captured.getSize().width > thumbnailWidth ? captured.resize({ width: thumbnailWidth, quality: 'best' }) : captured;
            const pngName = id.replace(/\.kjt$/, '.png');
            writeFileSync(join(examplesDir, pngName), image.toPNG());
            console.log(`wrote ${pngName}`);
        }
    } finally {
        dialog.showMessageBox = originalShowMessageBox;
    }
}
