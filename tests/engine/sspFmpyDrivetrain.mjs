/* Copyright © 2026 Zenin Easa Panthakkalakath */

// FMPy's controlled drivetrain (tests/fixtures/ssp/fmpy) imported and run (docs/proposals/ssp.md, stage 1): the package downloaded
// and checked against its SHA-256, imported as the app imports it (src/sspImport.mjs), with nothing left out; then, where its FMUs
// run, the reference speed w_ref stepped from 0 to 1 at 0.5 s and the system run for its default experiment's 4 s, the drivetrain's
// speed w following it (within 5% at the end; the PID settles in about a second). Its two Dymola FMI 2.0 FMUs carry binaries for x86-64 Linux, Windows
// and macOS only: on Apple silicon, or any computer without one, the run is said to be skipped, not passed. No FMPy result is
// compared (see the fixture's README). Then exported again as SSP (docs/proposals/ssp.md, stage 4, The round trip): the same system
// back (tests/sspShape.mjs: components and FMUs byte for byte, connectors, connections, values, layout), opened again with nothing
// left out, and, where the FMUs run, run beside the first import with the same settings: the same numbers, bit for bit.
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
import { buildSspExport } from '../../src/sspExportBuild.mjs';
import { compareSspRuns } from '../../src/fmuComparison.mjs';
import { shapeDifferences, sspShape } from '../sspShape.mjs';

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
    // SSP → Konjugate → SSP: the drivetrain exported again is the drivetrain, and opens again with nothing left out.
    const engineOptions = { applicationPath: root, resourcesPath: '', packaged: false };
    const original = readSspArchive(new Uint8Array(archive), { fileName: 'ControlledDrivetrain.ssp' });
    const exported = await buildSspExport(structuredClone(document), { fmuDirectory: directory, engineOptions, name: 'ControlledDrivetrain' });
    const back = readSspArchive(exported.bytes, { fileName: 'ControlledDrivetrain back.ssp' });
    assert.deepEqual(shapeDifferences(sspShape(original), sspShape(back)), [], 'the drivetrain exported again is the drivetrain');
    const reopened = await importSspSystem(back, { prepareFmu: prepare });
    assert.deepEqual(reopened.report.notBroughtIn, [], 'everything in the drivetrain exported again comes back in');
    console.log(`✓ FMPy's controlled drivetrain exported again as SSP: the same system (${exported.plan.fmuFiles.length} FMUs byte for byte), opened again with nothing left out.`);
    if (!runsHere) {
        console.log(`- FMPy's controlled drivetrain imported, not run: its FMUs have no binary for ${process.platform} ${process.arch} (x86-64 Linux, Windows and macOS only).`);
    } else {
        // The reference starts at 0 and steps to 1 at 0.5 s. Started at 1, the Controller FMU's PI block refuses
        // fmi2ExitInitializationMode with u_s = 1, u_m = 0 ("Scalar system is always singular"), in FMPy as in Konjugate, whenever the
        // inputs are set before initialization as FMI 2.0.4 §4.2.4 has it. FMPy's own run passes only because its w_ref stays 0.
        const stepped = (model) => {
            const reference = model.nodes.find((node) => node.name === 'w_ref');
            const state = reference.states[0];
            const step = ['Which', ['Less', 't', '0.5'], '0', 'True', '1'];
            reference.sourceTerms = [{
                id: 900001, state: state.symbol, expression: state.symbol, setsValue: true,
                expressionModel: { latex: String.raw`\begin{cases} 0 & t < 0.5 \\ 1 & \text{otherwise} \end{cases}`, bindings: [{ kind: 'time', symbol: 't' }], output: { stateId: state.id }, mathJson: step }
            }];
            return model;
        };
        stepped(document);
        stepped(reopened.document);
        const speed = document.nodes.find((node) => node.name === 'w').states[0].id;
        const configuration = document.runConfigurations[0];
        const outcome = await runWithEngine(JSON.stringify(document),
            { targetTime: configuration.targetTime, globalTimeStep: configuration.globalTimeStep, outputInterval: configuration.outputInterval, pacing: { mode: 'fastest' } },
            { applicationPath: root, resourcesPath: '', packaged: false, fmuDirectory: directory, disabledFmuKeys: [] });
        if (!outcome.available || outcome.error || !outcome.result) throw new Error(`The drivetrain's run failed: ${outcome.error ?? outcome.diagnostics ?? 'the engine was not available'}`);
        const before = outcome.result.samples.filter((sample) => sample.time < 0.5).at(-1);
        const early = before.states.find((state) => state.stateId === speed).value;
        assert.ok(Math.abs(early) < 0.05, `the drivetrain's speed is ${early} at ${before.time} s, before the reference steps up`);
        const last = outcome.result.samples.at(-1);
        const final = last.states.find((state) => state.stateId === speed).value;
        assert.ok(Number.isFinite(final) && Math.abs(final - 1) < 0.05, `the drivetrain's speed ends at ${final}, not within 5% of the reference 1`);
        console.log(`✓ FMPy's controlled drivetrain imported and run: the speed follows the reference's step (${early.toFixed(4)} at ${before.time} s, ${final.toFixed(4)} at ${last.time} s).`);
        const again = await runWithEngine(JSON.stringify(reopened.document),
            { targetTime: configuration.targetTime, globalTimeStep: configuration.globalTimeStep, outputInterval: configuration.outputInterval, pacing: { mode: 'fastest' } },
            { applicationPath: root, resourcesPath: '', packaged: false, fmuDirectory: directory, disabledFmuKeys: [] });
        if (!again.available || again.error || !again.result) throw new Error(`The drivetrain exported again did not run: ${again.error ?? again.diagnostics ?? 'the engine was not available'}`);
        const comparison = compareSspRuns({ original: { document, samples: outcome.result.samples }, opened: { document: reopened.document, samples: again.result.samples }, modelName: 'ControlledDrivetrain' });
        assert.ok(comparison.identical, `${comparison.title} ${comparison.lines.join(' ')}`);
        console.log(`✓ FMPy's controlled drivetrain exported again runs as the first import did, bit for bit over ${comparison.compared} states, ${comparison.values} values.`);
    }
} finally {
    await rm(directory, { recursive: true, force: true });
}
