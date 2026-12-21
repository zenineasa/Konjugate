/* Copyright © 2026 Zenin Easa Panthakkalakath */

// FMPy's controlled drivetrain (tests/fixtures/ssp/fmpy) imported and run (docs/proposals/ssp.md, stage 1): the package downloaded
// and checked against its SHA-256, imported as the app imports it (src/sspImport.mjs), with nothing left out; then, where its FMUs
// run, the reference speed w_ref set to 1 and the system run for its default experiment's 4 s, the drivetrain's speed w following
// it (within 5% at the end; the PID settles in about a second). Its two Dymola FMI 2.0 FMUs carry binaries for x86-64 Linux, Windows
// and macOS only: on Apple silicon, or any computer without one, the run is said to be skipped, not passed. No FMPy result is
// compared (see the fixture's README).
//
//   node tests/engine/sspFmpyDrivetrain.mjs

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runWithEngine } from '../../src/engineAdapter.mjs';
import { readSspArchive } from '../../src/sspPackage.mjs';
import { importSspSystem } from '../../src/sspImport.mjs';
import { libraryPreparer, root } from '../sspFixtures.mjs';
import { downloadVerified } from './fixtures/downloadVerified.mjs';

const drivetrain = {
    url: 'https://raw.githubusercontent.com/wiki/CATIA-Systems/FMPy/ControlledDrivetrain.ssp',
    sha256: '1b5946307a46d4edd81386563fb930aeaeb74f45faa9b3324ea22e2690b4d27d'
};

const directory = await mkdtemp(join(tmpdir(), 'konjugateSspDrivetrain-'));
try {
    const archive = await downloadVerified(drivetrain.url, drivetrain.sha256, { what: 'FMPy\'s ControlledDrivetrain.ssp' });
    let runsHere = true;
    const prepare = libraryPreparer(directory);
    const { document, report } = await importSspSystem(readSspArchive(new Uint8Array(archive), { fileName: 'ControlledDrivetrain.ssp' }), {
        prepareFmu: async (fmu, about) => {
            const prepared = await prepare(fmu, about);
            if (prepared.ports?.about?.hasOwnBinary === false) runsHere = false;
            return prepared;
        }
    });
    assert.deepEqual(report.notBroughtIn, [], 'everything in the drivetrain comes in');
    if (!runsHere) {
        console.log(`- FMPy's controlled drivetrain imported, not run: its FMUs have no binary for ${process.platform} ${process.arch} (x86-64 Linux, Windows and macOS only).`);
    } else {
        document.nodes.find((node) => node.name === 'w_ref').states[0].initialValue = 1;
        const speed = document.nodes.find((node) => node.name === 'w').states[0].id;
        const configuration = document.runConfigurations[0];
        const outcome = await runWithEngine(JSON.stringify(document),
            { targetTime: configuration.targetTime, globalTimeStep: configuration.globalTimeStep, outputInterval: configuration.outputInterval, pacing: { mode: 'fastest' } },
            { applicationPath: root, resourcesPath: '', packaged: false, fmuDirectory: directory, disabledFmuKeys: [] });
        if (!outcome.available || outcome.error || !outcome.result) throw new Error(`The drivetrain's run failed: ${outcome.error ?? outcome.diagnostics ?? 'the engine was not available'}`);
        const last = outcome.result.samples.at(-1);
        const final = last.states.find((state) => state.stateId === speed).value;
        assert.ok(Number.isFinite(final) && Math.abs(final - 1) < 0.05, `the drivetrain's speed ends at ${final}, not within 5% of the reference 1`);
        console.log(`✓ FMPy's controlled drivetrain imported and run: the speed follows the reference (${final.toFixed(4)} at ${last.time} s).`);
    }
} finally {
    await rm(directory, { recursive: true, force: true });
}
