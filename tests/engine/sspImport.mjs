/* Copyright © 2026 Zenin Easa Panthakkalakath */

// SSPs from other tools imported and run (docs/proposals/ssp.md, stage 1), with the real engine:
//
//   1. OMSimulator's TwoFmus (tests/fixtures/ssp/omsimulator): Dahlquist feeding Feedthrough, a parameter set, the system's output
//      y. Imported as the app imports it (src/sspImport.mjs), run for the default experiment's 3 s at the step Dahlquist's fixed
//      internal step gives (0.1 s), and compared with OMSimulator's reference.csv:
//      - Source.x at every time, to 1e-11 relative. Both tools step the same FMU binary with the same steps, so the numbers are
//        the same; the CSV keeps 12 significant digits, which is what bounds the tolerance.
//      - Pass's output and the port y at time t against OMSimulator's at t − 0.1 s, to the same tolerance. OMSimulator runs the FMUs
//        in the order their connections give and passes Source.x to Pass within the step; Konjugate couples FMU nodes one step
//        late (Jacobi), so Pass reads Source.x from the step before. The shift is the whole of the difference, and is what the
//        proposal's "Same numbers as Konjugate" relies on for export. y at t = 0 is the port's start value (0) in Konjugate, before
//        the first step sets it, and is not compared.
//
// FMPy's controlled drivetrain, which needs a download and runs another vendor's binaries, is tests/engine/sspFmpyDrivetrain.mjs.
//
//   node tests/engine/sspImport.mjs [path/to/konjugateEngine]

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runWithEngine } from '../../src/engineAdapter.mjs';
import { readSspArchive } from '../../src/sspPackage.mjs';
import { importSspSystem } from '../../src/sspImport.mjs';
import { libraryPreparer, omSimulatorPackage, omSimulatorReference, root } from '../sspFixtures.mjs';

const relativeTolerance = 1e-11;

async function run(document, directory, what) {
    const configuration = document.runConfigurations[0];
    const outcome = await runWithEngine(JSON.stringify(document),
        { targetTime: configuration.targetTime, globalTimeStep: configuration.globalTimeStep, outputInterval: configuration.outputInterval, pacing: { mode: 'fastest' } },
        { applicationPath: root, resourcesPath: '', packaged: false, fmuDirectory: directory, disabledFmuKeys: [] });
    if (!outcome.available) throw new Error(`${what}: the engine was not available.`);
    if (outcome.error || !outcome.result) throw new Error(`${what}: the run failed: ${outcome.error ?? outcome.diagnostics ?? 'no result'}`);
    return outcome.result.samples;
}

const close = (actual, expected) => Math.abs(actual - expected) <= relativeTolerance * Math.max(1, Math.abs(expected));

const directory = await mkdtemp(join(tmpdir(), 'konjugateSspImport-'));
try {
    // ---- 1. OMSimulator's two FMUs ------------------------------------------------------------------------------------------
    const { bytes } = await omSimulatorPackage('TwoFmus');
    const { document } = await importSspSystem(readSspArchive(bytes, { fileName: 'omsTwoFmus.ssp' }), { prepareFmu: libraryPreparer(directory) });
    assert.equal(document.runConfigurations[0].globalTimeStep, 0.1);
    const samples = await run(document, directory, 'OMSimulator TwoFmus');
    const reference = await omSimulatorReference('TwoFmus');
    const column = (name) => reference.columns.indexOf(`TwoFmus.TwoFmus.${name}`);
    const at = (time) => reference.rows.find((row) => Math.abs(row[0] - time) < 1e-9);
    const node = (name) => document.nodes.find((candidate) => candidate.name === name);
    const sourceX = node('Source').implementation.outputs.find((output) => output.key === 'x').stateId;
    const passY = node('Pass').implementation.outputs.find((output) => output.key === 'float64ContinuousOutput').stateId;
    const portY = node('y').states[0].id;
    assert.equal(samples.length, 31, `Konjugate's run has ${samples.length} samples, not 31.`);
    let compared = 0;
    for (const [index, sample] of samples.entries()) {
        const value = (id) => sample.states.find((state) => state.stateId === id).value;
        const row = at(sample.time);
        assert.ok(row, `OMSimulator has no row at ${sample.time}`);
        assert.ok(close(value(sourceX), row[column('Source.x')]), `Source.x at ${sample.time}: Konjugate ${value(sourceX)}, OMSimulator ${row[column('Source.x')]}`);
        compared += 1;
        if (index === 0) continue;
        const before = at(samples[index - 1].time);
        assert.ok(close(value(passY), before[column('Pass.Float64_continuous_output')]), `Pass at ${sample.time}: Konjugate ${value(passY)}, OMSimulator's a step earlier ${before[column('Pass.Float64_continuous_output')]}`);
        assert.ok(close(value(portY), before[column('y')]), `y at ${sample.time}: Konjugate ${value(portY)}, OMSimulator's a step earlier ${before[column('y')]}`);
        compared += 2;
    }
    console.log(`✓ OMSimulator's TwoFmus imported and run: ${compared} values equal OMSimulator's to ${relativeTolerance} relative (Pass and y one step later, Konjugate's Jacobi coupling).`);

} finally {
    await rm(directory, { recursive: true, force: true });
}
