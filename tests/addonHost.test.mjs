/* Copyright © 2026 Zenin Easa Panthakkalakath */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildVisualizerDataEntry,
    createVisualizerSession,
    maximumVisualizerDataBytes,
    publicToolstripContributions,
    publicVisualizerContext,
    readSignalSeries,
    validateAddonManifest,
    visualizerDataFromEntry
} from '../src/addonHost.mjs';

const manifest = {
    addonId: 'konjugate.testViewer', name: 'Test viewer', version: '0.1.0',
    apiVersion: 1, kind: 'resultVisualizer', entry: 'index.html',
    permissions: ['results.read', 'timeline.seek'],
    contributes: { toolstrip: [{
        commandId: 'openViewer', label: 'Viewer', tooltip: 'Open viewer', symbol: 'V',
        when: 'resultsActive', contexts: ['resultSession']
    }] }
};

test('validates the versioned visualizer manifest and permissions', () => {
    assert.deepEqual(validateAddonManifest(manifest), manifest);
    assert.throws(() => validateAddonManifest({ ...manifest, apiVersion: 2 }), /Unsupported visualizer API/);
    assert.throws(() => validateAddonManifest({ ...manifest, permissions: ['model.write'] }), /unsupported permission/);
    assert.throws(() => validateAddonManifest({ ...manifest, entry: '../renderer/index.html' }), /inside its add-on directory/);
    assert.doesNotThrow(() => validateAddonManifest({
        ...manifest,
        permissions: ['results.read', 'results.live.read', 'simulation.status.read', 'simulation.pacing.read', 'simulation.pacing.control']
    }));
});

test('publishes manifest-declared toolstrip commands without add-on-specific host code', () => {
    const contributedManifest = validateAddonManifest(manifest);
    assert.deepEqual(publicToolstripContributions(contributedManifest), [{
        addonId: manifest.addonId, addonName: manifest.name, commandId: 'openViewer',
        label: 'Viewer', tooltip: 'Open viewer', symbol: 'V', when: 'resultsActive', contexts: ['resultSession']
    }]);
    assert.throws(() => validateAddonManifest({
        ...manifest,
        contributes: { toolstrip: [{ commandId: '../bad', label: 'Bad', tooltip: 'Bad', contexts: [] }] }
    }), /invalid toolstrip contribution/);
});

test('creates a public visualizer context without exposing result storage', () => {
    const session = createVisualizerSession({
        sessionId: 'session', projectName: 'vehicleStudy', selectedNodeId: 1, time: 0.5,
        nodes: [{ id: 1, title: 'Vehicle', states: [{ id: 2, label: 'X position', symbol: 'x', unit: 'm' }] }],
        result: { configurationName: 'Default', targetTime: 1, outputInterval: 0.5, samples: [{ time: 0, states: [{ stateId: 2, value: 2 }] }] }
    });
    const context = publicVisualizerContext(session);
    assert.equal(context.apiVersion, 1);
    assert.equal(context.projectName, 'vehicleStudy');
    assert.equal('samples' in context, false);
    assert.deepEqual(session.signals[0], {
        signalId: 2, entityId: 1, entityName: 'Vehicle', name: 'X position', symbol: 'x', unit: 'm'
    });
});

test('a visualizer session keeps what the parameters are called and the changes made to them, but publishes neither in its context', () => {
    const interventions = [{ time: 0, kind: 'value', parameterId: 4, value: 3 }];
    const session = createVisualizerSession({
        sessionId: 'session', projectName: 'vehicleStudy', selectedNodeId: 1,
        nodes: [{ id: 1, title: 'Vehicle', states: [{ id: 2, label: 'X position', symbol: 'x', unit: 'm' }] }],
        parameters: [{ parameterId: 4, name: 'Drive', ownerLabel: 'Pump', unit: 'm/s', ownValue: 1 }],
        result: { configurationName: 'Default', targetTime: 1, outputInterval: 0.5, samples: [{ time: 0, states: [{ stateId: 2, value: 2 }] }], interventions }
    });
    assert.deepEqual(session.parameters, [{ parameterId: 4, name: 'Drive', ownerLabel: 'Pump', unit: 'm/s', ownValue: 1 }]);
    assert.deepEqual(session.interventions, interventions);
    assert.notEqual(session.interventions, interventions, 'The session shares its record with the result.');
    const context = publicVisualizerContext(session);
    assert.equal('parameters' in context || 'interventions' in context, false);
    // A result from before the record existed, and a session opened without parameters, have none.
    const older = createVisualizerSession({ sessionId: 's', projectName: 'p', nodes: [], result: { configurationName: 'D', targetTime: 1, outputInterval: 1, samples: [] } });
    assert.deepEqual([older.parameters, older.interventions], [[], []]);
});

test('publishes live run metadata without exposing the private engine job identity', () => {
    const session = createVisualizerSession({
        sessionId: 'session', engineJobId: 'private-job', projectName: 'liveStudy', selectedNodeId: null,
        nodes: [], result: {
            configurationName: 'Live', targetTime: 5, outputInterval: 0.1, lifecycle: 'running', simulationTime: 0.4,
            availableResultTime: 0.4, pacing: { mode: 'limitedRatio', simulationSecondsPerWallSecond: 2 }, samples: []
        }
    });
    const context = publicVisualizerContext(session);
    assert.equal(context.run.lifecycle, 'running');
    assert.equal(context.run.availableResultTime, 0.4);
    assert.deepEqual(context.run.pacing, { mode: 'limitedRatio', simulationSecondsPerWallSecond: 2 });
    assert.equal('engineJobId' in context, false);
    assert.equal(session.engineJobId, 'private-job');
});

test('reads only requested signal ranges and downsamples host-side', () => {
    const samples = Array.from({ length: 11 }, (_value, time) => ({
        time,
        states: [{ stateId: 2, value: time * 2 }, { stateId: 3, value: -time }]
    }));
    const session = createVisualizerSession({
        sessionId: 'session', projectName: 'study', selectedNodeId: 1,
        nodes: [{ id: 1, title: 'Vehicle', states: [
            { id: 2, label: 'X', symbol: 'x', unit: 'm' },
            { id: 3, label: 'Y', symbol: 'y', unit: 'm' }
        ] }],
        result: { configurationName: 'Default', targetTime: 10, outputInterval: 1, samples }
    });
    const [series] = readSignalSeries(session, [2], { startTime: 2, endTime: 8, maxPoints: 3 });
    assert.equal(series.signalId, 2);
    assert.ok(series.samples.length <= 4);
    assert.equal(series.samples[0].time, 2);
    assert.equal(series.samples.at(-1).time, 8);
    assert.ok(series.samples.every((sample) => sample.value === sample.time * 2));
});

test('a visualizer may keep data with the project and settings for the user, and may require them', () => {
    const keeping = { ...manifest, permissions: ['results.read', 'project.data', 'settings.store'], requires: ['projectData', 'addonSettings'] };
    assert.deepEqual(validateAddonManifest(keeping), keeping);
    assert.throws(() => validateAddonManifest({ ...keeping, requires: ['projectData', 'somethingNewer'] }), /needs somethingNewer, which this version of Konjugate does not provide/);
    assert.throws(() => validateAddonManifest({ ...keeping, requires: 'projectData' }), /requires must be a list of names/);
    // Launcher-only permissions stay launcher-only.
    assert.throws(() => validateAddonManifest({ ...manifest, permissions: ['files.store'] }), /unsupported permission/);
});

test('a visualizer\'s data is kept as a versioned entry, and read back from one', () => {
    const entry = buildVisualizerDataEntry({ addon: { version: '1.2.0' }, data: { bodies: [{ entityId: 4 }] }, savedAt: '2026-10-15T00:00:00.000Z' });
    assert.deepEqual(entry, { version: 1, addonVersion: '1.2.0', savedAt: '2026-10-15T00:00:00.000Z', data: { bodies: [{ entityId: 4 }] } });
    assert.deepEqual(visualizerDataFromEntry(entry), { data: { bodies: [{ entityId: 4 }] }, savedAt: '2026-10-15T00:00:00.000Z', addonVersion: '1.2.0' });
    assert.equal(visualizerDataFromEntry(null), null);
    assert.equal(visualizerDataFromEntry({ version: 2, data: {} }), null);
    // A launcher's entry under the same id is not a visualizer's.
    assert.equal(visualizerDataFromEntry({ version: 1, window: {}, inputs: [] }), null);
    assert.throws(() => buildVisualizerDataEntry({ addon: { version: '1' }, data: 'x'.repeat(maximumVisualizerDataBytes) }), /at most 1 MB/);
});

test('a visualizer series asked for as an envelope keeps a spike of one sample', () => {
    const session = {
        signals: [{ signalId: 2, name: 'Spike' }],
        samples: Array.from({ length: 200 }, (_, time) => ({ time, states: [{ stateId: 2, value: time === 101 ? 9 : 0 }] }))
    };
    const highest = (options) => Math.max(...readSignalSeries(session, [2], { maxPoints: 20, ...options })[0].samples.map(({ value }) => value));
    assert.deepEqual([highest({}), highest({ thinning: 'envelope' })], [0, 9]);
});
