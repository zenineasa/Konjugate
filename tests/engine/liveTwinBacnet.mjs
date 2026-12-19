/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A live twin fed by a BACnet device (src/bacnetSource.mjs, docs/proposals/bacnetAndModbus.md, "How it will be tested"): a simulated
// device (tests/fixtures/bacnetDevice.mjs) stands in for the rig's controller, serves the simulated rig's six hours through its objects,
// and the twin's moves are checked to be the same, to the bit, as a twin fed the same readings from a log. BACnet sends a present value
// as a 32 bit float (REAL), so the log it is compared with is the rig's own, each value rounded to 32 bits as the device sends it. A
// BACnet device keeps no clock for a polled reading, so the clock is injected: each of the log's instants is set on the device and
// polled once. The sensor's failure, which the log marks bad, is served as BACnet says it: its value, with the fault flag set, and
// arrives as a bad reading with that value. Then through the app's own path (src/liveTwinHost.mjs): a twin started with a BACnet
// source records what arrives as a data log.
//
// Run manually (after `npm run build:engine`):
//   node tests/engine/liveTwinBacnet.mjs [path/to/konjugateEngine]

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { readDataLog } from '../../src/dataLog.mjs';
import { guessReplayMapping, replayTargets } from '../../src/dataLogReplay.mjs';
import { LiveTwin } from '../../src/liveTwinHost.mjs';
import { browseBacnet, followBacnet } from '../../src/bacnetSource.mjs';
import { WindowSession } from '../../src/windowSession.mjs';
import { startBacnetDevice } from '../fixtures/bacnetDevice.mjs';
import { tankRigProject } from '../../scripts/generateTankRigModel.mjs';

const root = join(import.meta.dirname, '..', '..');
const executable = process.argv[2] ?? join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
const engineParentDirectory = dirname(dirname(executable));
const engineOptions = basename(engineParentDirectory) === 'out'
    ? { applicationPath: dirname(engineParentDirectory), resourcesPath: '', packaged: false }
    : { applicationPath: '', resourcesPath: engineParentDirectory, packaged: true };
const python = (process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python']).find((candidate) => spawnSync(candidate, ['--version']).status === 0);
if (!python) {
    console.log('Live twin over BACnet skipped: no Python on this computer to run the simulated rig.');
    process.exit(0);
}

const directory = await mkdtemp(join(tmpdir(), 'konjugateBacnet-'));
const device = await startBacnetDevice({ instance: 2601, name: 'Rig controller', objects: [
    { type: 'analogValue', instance: 1, name: 'HeaterPower', units: 47, value: 0 },
    { type: 'analogInput', instance: 2, name: 'TankTemperature', units: 63, value: 0 }
] });
const objectOf = { heaterPower: '2:1', tankTemperature: '0:2' };
const keyOf = { heaterPower: 'analogValue:1', tankTemperature: 'analogInput:2' };
try {
    const logPath = join(directory, 'rig.csv');
    const rig = spawnSync(python, [join(root, 'examples', 'dataSources', 'simulatedTankRig.py'), logPath, '--speed', '1e9', '--start', '2026-11-06T09:00:00Z'], { encoding: 'utf8' });
    assert.equal(rig.status, 0, rig.stderr);
    const log = readDataLog(await readFile(logPath, 'utf8'));
    const document = tankRigProject();
    const mapping = guessReplayMapping({ signals: log.header.signals }, replayTargets(document));
    const settings = { document, mapping, window: 3600, stride: 600, horizon: 3600, timeStep: 60, tolerances: { tankTemperature: 0.5 }, keepUp: false, detailedMoves: Infinity };
    const times = [...new Set(log.observations.map((observation) => observation.time))].sort((a, b) => a - b);
    const at = (time) => log.observations.filter((observation) => observation.time === time);
    const latest = {};
    const serve = (observation) => {
        latest[observation.signal] = observation.value;
        device.set(keyOf[observation.signal], { value: observation.value, statusFlags: { fault: observation.quality === 'bad' } });
    };
    for (const observation of at(times[0])) serve(observation);

    // Browse first, as the person does: the objects with the units the device gives.
    const browsed = await browseBacnet({ address: device.address });
    assert.deepEqual(browsed.objects.map((object) => [object.name, object.unit]), [['HeaterPower', 'W'], ['TankTemperature', 'K']]);

    // The twin, fed through the device a step at a time on the log's own clock.
    let clock = log.header.epoch;
    const live = new WindowSession({ ...settings, header: { ...log.header }, engineOptions });
    const delivered = [];
    const notes = [];
    const follower = followBacnet({ address: device.address }, {
        interval: 3600000, now: () => clock, timeout: 2000,
        signals: log.header.signals.map((signal) => ({ object: objectOf[signal.name], name: signal.name, role: signal.role, unit: signal.unit })),
        onObservations: (batch) => { delivered.push(...batch); live.push(batch); }, onNote: (note) => notes.push(note), onError: (error) => { throw error; }
    });
    assert.equal(follower.header.epoch, log.header.epoch);
    await follower.pollNow();
    for (const time of times.slice(1)) {
        for (const observation of at(time)) serve(observation);
        // Between readings a fault clears: a sensor read again good is good.
        for (const signal of Object.keys(objectOf)) if (!at(time).some((observation) => observation.signal === signal)) device.set(keyOf[signal], { statusFlags: { fault: false } });
        clock = log.header.epoch + time * 1000;
        await follower.pollNow();
    }
    await follower.stop();
    await live.end();
    assert.deepEqual(notes, [], 'The device answered every poll.');
    assert.equal(delivered.length, times.length * 2, 'Both signals at every instant.');
    const bad = delivered.filter((reading) => reading.quality === 'bad');
    const failure = log.observations.find((observation) => observation.quality === 'bad');
    assert.deepEqual(bad.map((reading) => [reading.signal, reading.value]), [[failure.signal, Math.fround(failure.value)]], 'The sensor\'s failure arrives as a bad reading with its value.');

    // The same moves as a twin fed the same readings from a log: the rig's own, at the 32 bits BACnet sends.
    const outcome = (cycles) => cycles.map(({ anchor, now, jumps, window, forecast }) => JSON.stringify({ anchor, now, jumps, window, forecast }));
    const direct = new WindowSession({ ...settings, header: log.header, engineOptions });
    direct.push(log.observations.map((observation) => ({ ...observation, value: Math.fround(observation.value) })));
    await direct.end();
    assert.equal(live.cycles.length, 31, 'Every move was made from the device\'s objects.');
    assert.deepEqual(outcome(live.cycles), outcome(direct.cycles), 'Through the device or from the file, the moves are the same.');
    await live.close();
    await direct.close();

    // Through the app's own path: a twin started with a BACnet source records what arrives as a data log.
    const recordTo = join(directory, 'recording.csv');
    const events = [];
    const twin = new LiveTwin({ ...settings, keepUp: true, detailedMoves: 2 }, {
        kind: 'bacnet', device: { address: device.address }, interval: 100, recordTo,
        signals: log.header.signals.map((signal) => ({ object: objectOf[signal.name], name: signal.name, role: signal.role, unit: signal.unit }))
    }, engineOptions, (event) => events.push(event));
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await twin.stop();
    assert.ok(events.some((event) => event.type === 'note' && /asked for them/.test(event.message)), `The twin says how a BACnet device's readings are timed: ${events.filter((event) => event.type === 'note').map((event) => event.message).join(' | ')}`);
    const recorded = readDataLog(await readFile(recordTo, 'utf8'));
    assert.ok(recorded.observations.filter((observation) => observation.signal === 'tankTemperature').length >= 5, 'What arrived is recorded as a data log.');
    assert.equal(recorded.header.source, `BACnet ${device.address}`);
    // Read-only: reads, and the one Who-Is a session sends to learn whether the computer has BACnet on that port, which changes nothing.
    assert.deepEqual([...new Set(device.received)].filter((name) => !['readProperty', 'readPropertyMultiple', 'whoIs'].includes(name)), [], 'Read-only.');
    console.log(`Live twin over BACnet: the rig's six hours through a simulated controller's objects, ${live.cycles.length} moves, the same to the bit as from its log at BACnet's 32 bits; the sensor's failure a bad reading with its value; through the app's path, recorded; ${device.received.length} requests, reads only (and a Who-Is a session).`);
} finally {
    await device.close();
    await rm(directory, { recursive: true, force: true });
}
