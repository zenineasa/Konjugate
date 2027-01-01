/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// Test signals for in ports (docs/proposals/rootPorts.md, stage 6), checked against the real engine: a document that carries one says
// rootPortSignals in its `requires`, and since docs/proposals/engineCommandLine.md, stage 2, the engine applies the signals itself, as it
// prepares the document (engine/src/documentPreparation.cpp). Given the document as saved it gives the same result, bit for bit, as the app's own transform applied first; and in that result the setpoint follows its step schedule, the measurement holds
// its constant, and the controller integrates gain × (setpoint − measurement) from those values, step by step.
//
//   node tests/engine/rootPortSignals.mjs [engine executable]

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyRootPortSignals, rootPortRequires, setRootPortSignal } from '../../src/components.mjs';
import { executionProjectDocument } from '../../src/subsystems.mjs';
import { stripEdgeGroups } from '../../src/edgeGroups.mjs';
import { runRealEngine } from './fixtures/fmuFidelityFixture.mjs';
import { portsDocument, portsStateIds } from './fixtures/fmuPortsFixture.mjs';

const executable = process.argv[2] ?? join(import.meta.dirname, '..', '..', 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
const directory = await mkdtemp(join(tmpdir(), 'konjugateRootPortSignals-'));
try {
    let document = setRootPortSignal(portsDocument, 1, { kind: 'schedule', interpolation: 'hold', samples: [[0, 20], [1, 21]] });
    document = setRootPortSignal(document, 2, { kind: 'constant', value: 17 });
    document.requires = rootPortRequires(document.requires, document.component);
    assert.deepEqual(document.requires, ['rootPortSignals']);

    // As the app prepared it before the engine did: the transform applied, the requirement taken off.
    const result = await runRealEngine(executable, directory, stripEdgeGroups(executionProjectDocument(applyRootPortSignals(document))), 'signals');
    const value = (sample, stateId) => sample.states.find((state) => state.stateId === stateId).value;
    const gain = portsDocument.sharedParameters[0].value;
    let previous = null;
    for (const sample of result.samples) {
        const setpoint = value(sample, portsStateIds.setpoint);
        const measurement = value(sample, portsStateIds.measurement);
        if (sample.time > 0) assert.equal(measurement, 17, `The measurement holds its constant at t=${sample.time}.`);
        if (sample.time > 0 && sample.time < 0.95) assert.equal(setpoint, 20, `The setpoint is 20 before its step, at t=${sample.time}.`);
        if (sample.time > 1.05) assert.equal(setpoint, 21, `The setpoint is 21 after its step, at t=${sample.time}.`);
        if (previous && previous.time > 1.05) {
            const rise = value(sample, portsStateIds.integral) - value(previous, portsStateIds.integral);
            const expected = gain * (21 - 17) * (sample.time - previous.time);
            assert.ok(Math.abs(rise - expected) < 1e-9, `The command rises by gain × (21 − 17) × Δt after the step: ${rise} against ${expected} at t=${sample.time}.`);
        }
        previous = sample;
    }
    console.log(`✓ With the signals applied, the setpoint follows its step and the measurement its constant at ${result.samples.length} samples, and the controller integrates them.`);

    // As saved: the signals in the root component, not applied, and rootPortSignals still required. The engine applies the signals
    // itself and gives the same samples, bit for bit.
    const samplesOf = (run) => run.samples.map((sample) => [sample.time, ...sample.states.map((state) => [state.stateId, state.value])]);
    const own = await runRealEngine(executable, directory, document, 'saved');
    assert.deepEqual(samplesOf(own), samplesOf(result), 'The engine applies the signals of the saved document as the app did.');
    console.log('✓ Given the document as saved, the engine applies the signals itself and gives the same samples, bit for bit.');
} finally {
    await rm(directory, { recursive: true, force: true });
}
