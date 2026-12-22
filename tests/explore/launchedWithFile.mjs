/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Run by tests/launchWithFile.e2e.mjs in the app it started with a file on its command line, as a double-click starts Konjugate when it
// is not running (src/fileTypes.mjs; src/main.mjs's first window): the window that file opened is checked here. Which file it was is
// KONJUGATE_LAUNCH_CASE: 'ssp', 'fmu' or 'package'. Every native dialog is answered by the driver from before the first window opened;
// one nobody answers is cancelled, which is what the package's review gets here.

import assert from 'node:assert/strict';

export async function explore(driver, { window, waitFor, sleep, log }) {
    const which = process.env.KONJUGATE_LAUNCH_CASE;
    // The file opened in the first window, and in it alone.
    const onlyWindow = () => assert.equal(driver.allHandles().length, 1, `More windows than the one the file opened: ${driver.allHandles().length}.`);

    if (which === 'ssp') {
        await waitFor(window, `document.querySelector('#sspReportDialog')?.open`, 'The SSP given at launch showed no report.', 60000);
        assert.match(await window.evaluate(`document.querySelector('#sspReportTitle').textContent`), /TwoFmus/);
        await window.evaluate(`document.querySelector('#sspReportClose').click()`);
        await waitFor(window, `!document.querySelector('#sspReportDialog').open`, 'The report did not close.');
        assert.match(await window.evaluate(`document.querySelector('.documentTitle').textContent`), /TwoFmus/);
        assert.deepEqual(await window.evaluate(`window.__debugProject.serialize().nodes.map((node) => node.name).sort()`), ['Pass', 'Source', 'y']);
        onlyWindow();
    } else if (which === 'fmu') {
        await waitFor(window, `window.__debugProject?.serialize().nodes.length === 1`, 'The FMU given at launch was not placed.', 60000);
        const project = await window.evaluate(`window.__debugProject.serialize()`);
        assert.equal(project.nodes[0].implementation?.kind, 'fmi', 'The one node is the FMU.');
        assert.equal(project.edges.length, 0);
        onlyWindow();
    } else if (which === 'package') {
        // Extensions opens in the first window, and the review is asked over it; cancelled, nothing is installed.
        await waitFor(window, `document.querySelector('#extensionsDialog')?.open`, 'The package given at launch did not open Extensions.', 60000);
        assert.equal(await window.evaluate(`document.querySelector('[data-extensions-tab="plugin"]').classList.contains('active')`), true, 'Extensions did not open on Plugins for a .kjp.');
        let review = null;
        for (let attempt = 0; attempt < 200 && !review; attempt += 1) {
            review = driver.nativeDialogs().find((record) => record.kind === 'message' && /Launched Node 1\.0\.0/.test(record.detail ?? '')) ?? null;
            if (!review) await sleep(50);
        }
        assert.ok(review, 'The package given at launch was not reviewed.');
        assert.equal(review.buttons.length, 2, 'The review offers Cancel and Install.');
        assert.match(review.answer, /cancel/i, 'Nobody pressed Install, so the review was cancelled.');
        await sleep(500);
        assert.deepEqual(await window.evaluate(`window.extensions.list().then((all) => all.filter((entry) => entry.packageId === 'launch.launchedNode').length)`), 0, 'Cancelling the review must install nothing.');
        onlyWindow();
    } else {
        throw new Error(`KONJUGATE_LAUNCH_CASE is ${JSON.stringify(which)}: 'ssp', 'fmu' or 'package'.`);
    }
    log(`✓ launched with the ${which} file`);
}
