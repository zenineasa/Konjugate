/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What a twin's window is given of the model (src/twinOutline.mjs): the outline answers what the window asks of it as the model itself
// does, for the twins the app ships; values kept from the twin reach it; a refit's values are said against the model.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { decodeProjectFile } from '../src/projectFile.mjs';
import { followableStates, followableStatesIn } from '../src/inputForecast.mjs';
import { mappingCandidates, suggestMapping } from '../src/signalMatching.mjs';
import { describeRefit, twinOutline, withOutlineValues } from '../src/twinOutline.mjs';
import { modelTimeStep, statesWithoutSensor, statesWithoutSensorIn } from '../src/twinSetup.mjs';

const example = async (name) => JSON.parse(await decodeProjectFile(await readFile(join(process.cwd(), 'examples', 'dataSources', name))));

for (const name of ['simulatedTankRig.kjt', 'smartHouse.kjt', 'dcMotor.kjt']) {
    test(`the outline of ${name} answers as its model does`, async () => {
        const document = await example(name);
        // Through the bridge to the window, as text.
        const outline = JSON.parse(JSON.stringify(twinOutline(document)));
        assert.deepEqual(outline.candidates, JSON.parse(JSON.stringify(mappingCandidates(document))));
        assert.equal(outline.timeStep, modelTimeStep(document));
        const states = outline.candidates.filter((candidate) => candidate.kind === 'state').map((candidate) => candidate.id);
        const shared = outline.shared.map((parameter) => parameter.id);
        assert.deepEqual(outline.states.map((state) => state.id), states, 'Every state, in the model\'s order.');
        // Each measured state and input, in turn: what may be followed, and what an input's forecast may follow.
        for (const [index, measured] of states.entries()) {
            const inputs = shared.slice(0, index % (shared.length + 1));
            assert.deepEqual(statesWithoutSensorIn(outline, { outputs: [measured], inputs }), statesWithoutSensor(document, { outputs: [measured], inputs }));
            for (const parameterId of shared) {
                const options = { parameterId, measured: [measured], inputParameters: inputs };
                assert.deepEqual(followableStatesIn(outline, options), followableStates(document, options));
            }
        }
        const signals = outline.candidates.map((candidate, index) => ({ id: String(index), name: candidate.symbol, unit: candidate.unit, role: candidate.role }));
        assert.deepEqual(suggestMapping(signals, outline), suggestMapping(signals, document), 'Signals are matched to the outline as to the model.');
    });
}

test('a state\'s place and a shared parameter\'s readers are told by their subsystems', () => {
    const document = {
        subsystems: [{ id: 1, name: 'Plant' }, { id: 2, name: 'Pump', parentSubsystemId: 1 }],
        sharedParameters: [{ id: 50, name: 'Speed', symbol: 'speed', unit: 'rad/s', value: 3, control: { minimum: 0, maximum: 10 } }],
        nodes: [
            { id: 1, name: 'Impeller', subsystemId: 2, appearance: { type: 'primitive', shape: 'box', color: '#3a7bd5' }, states: [{ id: 10, name: 'Flow', symbol: 'q', initialValue: 0 }], sourceTerms: [{ id: 11, parameters: [{ id: 12, sharedParameterId: 50 }] }] },
            { id: 2, name: 'Tank', states: [{ id: 20, name: 'Level', symbol: 'h', initialValue: 1 }] }
        ],
        edges: [{ id: 3, name: 'Pipe', source: { nodeId: 1 }, target: { nodeId: 2 }, parameters: [{ id: 30, name: 'Loss', value: 2, unit: 'W/K', tuning: { minimum: 0, maximum: 5 }, sharedParameterId: undefined }] }]
    };
    const outline = twinOutline(document);
    assert.deepEqual(outline.states, [{ id: 10, nodeId: 1, node: 'Impeller', path: ['Plant', 'Pump'], color: '#3a7bd5' }, { id: 20, nodeId: 2, node: 'Tank', path: [], color: null }]);
    assert.deepEqual(outline.readers, { 50: ['Plant'] });
    assert.deepEqual(outline.shared, [{ id: 50, name: 'Speed', symbol: 'speed', unit: 'rad/s', value: 3, control: { minimum: 0, maximum: 10 } }]);
    assert.deepEqual(outline.tunable.map(({ parameterId, value }) => [parameterId, value]), [[30, 2]]);
    // Values kept in the model from the twin.
    const kept = withOutlineValues(outline, [{ parameterId: 30, value: 2.5 }, { parameterId: 50, value: 4 }]);
    assert.deepEqual([kept.tunable[0].value, kept.shared[0].value, outline.tunable[0].value], [2.5, 4, 2]);
    // A refit's values, against the model: a state's starting value and a parameter's.
    assert.deepEqual(describeRefit(document, [{ parameterId: 20, value: 1.5 }, { parameterId: 30, value: 3 }]), [
        { kind: 'state', label: 'Tank · Level', from: 1, to: 1.5 },
        { kind: 'parameter', name: 'Loss', unit: 'W/K', from: 2, to: 3 }
    ]);
});
