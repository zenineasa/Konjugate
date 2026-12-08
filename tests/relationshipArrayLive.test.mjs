/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A relationship array's own parameter as a live control (docs/relationshipArrays.md, Live controls): one live value for every member. The
// engine is given it linked to a shared parameter of its own (withArrayLiveLinked), whose id the live controls use; a change to it during a
// run changes every member at once, as the same change to every member's own live parameter changes the expanded model, bit for bit; held
// until a time (a fork replayed, a repeat) as any live change is.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { applyRootPortSignals } from '../src/components.mjs';
import { engineDocument } from '../src/edgeGroups.mjs';
import { startEngineRun } from '../src/engineAdapter.mjs';
import { arrayLiveVariables, expandRelationshipArrays, heldRelationshipArrays, packRelationshipArrays, withArrayLiveLinked } from '../src/relationshipArrays.mjs';
import { executionProjectDocument } from '../src/subsystems.mjs';
import { diffusionArray } from './fixtures/relationshipArrayModels.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const enginePath = process.env.KONJUGATE_ENGINE_PATH ?? join(root, 'out', 'engine', 'konjugateEngine');
const options = { applicationPath: root, packaged: false };
const forEngine = (document) => engineDocument(executionProjectDocument(applyRootPortSignals(withArrayLiveLinked(document))));

// Three bodies diffusing, the conductance k the array's own and live.
function liveBodies() {
    const held = heldRelationshipArrays(packRelationshipArrays(diffusionArray(0.2).arrayed));
    Object.assign(held.relationshipArrays[0].definition.parameters[0], { mode: 'live', control: { minimum: 0, maximum: 1, step: 0.01 } });
    return held;
}

// The run's samples, each change sent before the first step and held until its time.
async function run(document, changes) {
    const execution = await startEngineRun(JSON.stringify(forEngine(document)), {
        globalTimeStep: 0.01, outputInterval: 0.1, targetTime: 6, method: 'dormandPrince54', tolerance: { relative: 1e-9, absolute: 1e-12 }, startPaused: true,
        stabilityMonitoring: { nodeIds: [] }
    }, options);
    assert.ok(execution.available, 'The engine did not start.');
    for (const { parameterId, value, applyAt } of changes) await execution.setParameterValue(parameterId, value, { applyAt });
    await execution.setExecutionState('running');
    const result = await execution.completion;
    return result.samples.map((sample) => JSON.stringify(sample));
}

test('the live parameter of an array is given the engine as one shared live parameter, under the id the controls use', () => {
    const held = liveBodies();
    const [variable] = arrayLiveVariables(held);
    assert.equal(variable.mode, 'live');
    const linked = withArrayLiveLinked(held);
    const shared = linked.sharedParameters.find((entry) => entry.id === variable.parameterId);
    assert.deepEqual({ mode: shared.mode, value: shared.value, control: shared.control }, { mode: 'live', value: 0.2, control: { minimum: 0, maximum: 1, step: 0.01 } });
    assert.equal(linked.relationshipArrays[0].definition.parameters[0].sharedParameterId, variable.parameterId);
    // Linked once: linking again changes nothing, so a document linked for a fit is given the engine as it is.
    assert.equal(JSON.stringify(withArrayLiveLinked(linked)), JSON.stringify(linked));
});

test('a live change to an array\'s parameter during a run changes every member at once, as the same change to every member of the expanded model', { skip: !existsSync(enginePath) && 'the engine is not built' }, async () => {
    const held = liveBodies();
    const [variable] = arrayLiveVariables(held);
    const expanded = expandRelationshipArrays(held);
    const memberParameters = expanded.edges.map((edge) => edge.parameters[0].id);
    assert.equal(memberParameters.length, 6);
    const unchanged = await run(held, []);
    for (const applyAt of [2, 3.5]) {
        const packed = await run(held, [{ parameterId: variable.parameterId, value: 0.5, applyAt }]);
        const flat = await run(expanded, memberParameters.map((parameterId) => ({ parameterId, value: 0.5, applyAt })));
        assert.notDeepEqual(packed, unchanged, 'The live change made no difference to compare.');
        assert.deepEqual(packed, flat, `Changed at ${applyAt} s, the array's run is not the expanded model's.`);
    }
});
