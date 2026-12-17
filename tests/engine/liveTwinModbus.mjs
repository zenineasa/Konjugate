/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A live twin fed by a Modbus device (src/modbusSource.mjs, docs/proposals/bacnetAndModbus.md, "How it will be tested"): a simulated
// device (tests/fixtures/modbusDevice.mjs) stands in for the rig's meter, serves the simulated rig's six hours through its registers,
// and the twin's moves are checked to be the same, to the bit, as a twin fed the rig's own log. A Modbus device keeps no clock, so the
// clock is injected: each of the log's instants is set on the device and polled once, and its readings are stamped on the rig's own
// grid. The sensor's failure, which the log marks bad, is served as the "no sensor" value the register map declares invalid, and
// arrives as a bad reading. Then through the app's own path (src/liveTwinHost.mjs): a twin started with a Modbus source records what
// arrives as a data log and says how its readings are timed.
//
// Run manually (after `npm run build:engine`):
//   node tests/engine/liveTwinModbus.mjs [path/to/konjugateEngine]

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { readDataLog } from '../../src/dataLog.mjs';
import { guessReplayMapping, replayTargets } from '../../src/dataLogReplay.mjs';
import { LiveTwin } from '../../src/liveTwinHost.mjs';
import { followModbus, readModbusRegisters } from '../../src/modbusSource.mjs';
import { WindowSession } from '../../src/windowSession.mjs';
import { startModbusDevice } from '../fixtures/modbusDevice.mjs';
import { tankRigProject } from '../../scripts/generateTankRigModel.mjs';

const root = join(import.meta.dirname, '..', '..');
const executable = process.argv[2] ?? join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
const engineParentDirectory = dirname(dirname(executable));
const engineOptions = basename(engineParentDirectory) === 'out'
    ? { applicationPath: dirname(engineParentDirectory), resourcesPath: '', packaged: false }
    : { applicationPath: '', resourcesPath: engineParentDirectory, packaged: true };
const python = (process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python']).find((candidate) => spawnSync(candidate, ['--version']).status === 0);
if (!python) {
    console.log('Live twin over Modbus skipped: no Python on this computer to run the simulated rig.');
    process.exit(0);
}

// A 64 bit float in four registers, most significant first (the map's ABCD), so a reading crosses the protocol exactly.
const registersOf = (value) => {
    const view = new DataView(new ArrayBuffer(8));
    view.setFloat64(0, value);
    return [0, 1, 2, 3].map((index) => view.getUint16(2 * index));
};
const noSensor = 9999;
const registerMap = [
    'name,kind,address,type,order,bit,scale,offset,invalid,counter,unit',
    'HeaterPower,holding,0,float64,ABCD,,,,,,W',
    `TankTemperature,holding,4,float64,ABCD,,,,${noSensor},,K`
].join('\n');

const directory = await mkdtemp(join(tmpdir(), 'konjugateModbus-'));
const device = await startModbusDevice({ holding: Object.fromEntries(Array.from({ length: 8 }, (_unused, index) => [index, 0])) });
const setRegisters = (start, value) => registersOf(value).forEach((word, index) => device.set('holding', start + index, word));
try {
    // The rig's six hours, as its own log.
    const logPath = join(directory, 'rig.csv');
    const rig = spawnSync(python, [join(root, 'examples', 'dataSources', 'simulatedTankRig.py'), logPath, '--speed', '1e9', '--start', '2026-11-06T09:00:00Z'], { encoding: 'utf8' });
    assert.equal(rig.status, 0, rig.stderr);
    const log = readDataLog(await readFile(logPath, 'utf8'));
    const document = tankRigProject();
    const mapping = guessReplayMapping({ signals: log.header.signals }, replayTargets(document));
    const settings = { document, mapping, window: 3600, stride: 600, horizon: 3600, timeStep: 60, tolerances: { tankTemperature: 0.5 }, keepUp: false, detailedMoves: Infinity };
    const units = Object.fromEntries(log.header.signals.map((signal) => [signal.name, signal]));
    const registerOf = { heaterPower: 'HeaterPower', tankTemperature: 'TankTemperature' };
    const startOf = { heaterPower: 0, tankTemperature: 4 };

    // Read the registers first, as the person does, and see the rig's starting values.
    const times = [...new Set(log.observations.map((observation) => observation.time))].sort((a, b) => a - b);
    const at = (time) => log.observations.filter((observation) => observation.time === time);
    const latest = {};
    for (const observation of at(times[0])) { latest[observation.signal] = observation.value; setRegisters(startOf[observation.signal], observation.value); }
    const read = await readModbusRegisters(device, registerMap);
    assert.deepEqual(read.rows.map((row) => [row.name, row.value, row.unit]), [['HeaterPower', latest.heaterPower ?? 0, 'W'], ['TankTemperature', latest.tankTemperature ?? 0, 'K']]);

    // The twin, fed through the device a step at a time on the log's own clock: each instant set, then polled once.
    let clock = log.header.epoch;
    const live = new WindowSession({ ...settings, header: { ...log.header }, engineOptions });
    const delivered = [];
    const notes = [];
    const follower = followModbus({ host: device.host, port: device.port, unitId: device.unitId, timeout: 2000 }, {
        map: registerMap, interval: 3600000, now: () => clock,
        signals: log.header.signals.map((signal) => ({ register: registerOf[signal.name], name: signal.name, role: signal.role, unit: signal.unit })),
        onObservations: (batch) => { delivered.push(...batch); live.push(batch); }, onNote: (note) => notes.push(note), onError: (error) => { throw error; }
    });
    assert.equal(follower.header.epoch, log.header.epoch, 'The follower counts time from the same instant as the log.');
    await follower.pollNow();
    for (const time of times.slice(1)) {
        for (const observation of at(time)) {
            latest[observation.signal] = observation.value;
            setRegisters(startOf[observation.signal], observation.quality === 'bad' ? noSensor : observation.value);
        }
        clock = log.header.epoch + time * 1000;
        await follower.pollNow();
    }
    await follower.stop();
    await live.end();
    assert.deepEqual(notes, [], 'The device answered every poll.');

    // A poll reads every signal: an input is read again at each instant, its value unchanged, as any polled source reads it.
    assert.equal(delivered.length, times.length * 2, 'Both signals at every instant.');
    assert.ok(delivered.every((reading) => times.includes(reading.time)), 'Every reading is stamped on the rig\'s own grid.');
    const bad = delivered.filter((reading) => reading.quality === 'bad');
    assert.deepEqual(bad.map((reading) => [reading.signal, reading.value]), [['tankTemperature', noSensor]], 'The sensor\'s failure arrives as a bad reading, its "no sensor" value kept.');

    // The same moves as a twin fed the same readings as a log, and as one fed the rig's own log (its bad reading's value is the
    // device's "no sensor"): a polled input read again unchanged moves nothing.
    const outcome = (cycles) => cycles.map(({ anchor, now, jumps, window, forecast }) => JSON.stringify({ anchor, now, jumps, window, forecast }));
    const own = log.observations.map((observation) => (observation.quality === 'bad' ? { ...observation, value: noSensor } : observation));
    const direct = new WindowSession({ ...settings, header: log.header, engineOptions });
    direct.push(own);
    await direct.end();
    assert.equal(live.cycles.length, 31, 'Every move was made from the device\'s registers.');
    assert.deepEqual(outcome(live.cycles), outcome(direct.cycles), 'Through the device or from the file, the moves are the same.');
    await live.close();
    await direct.close();

    // Through the app's own path: a twin started with a Modbus source, as the twin's window starts one.
    const recordTo = join(directory, 'recording.csv');
    const events = [];
    const twin = new LiveTwin({ ...settings, keepUp: true, detailedMoves: 2 }, {
        kind: 'modbus', device: { host: device.host, port: device.port, unitId: device.unitId }, map: registerMap, interval: 100, recordTo,
        signals: log.header.signals.map((signal) => ({ register: registerOf[signal.name], name: signal.name, role: signal.role, unit: units[signal.name].unit }))
    }, engineOptions, (event) => events.push(event));
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await twin.stop();
    const timing = events.find((event) => event.type === 'note' && /timed when Konjugate asked/.test(event.message));
    assert.ok(timing, `The twin says how a Modbus device's readings are timed: ${events.filter((event) => event.type === 'note').map((event) => event.message).join(' | ')}`);
    // The two signals are neighbours, read in one request a poll.
    assert.match(timing.message, /every 0\.1 s, 600 requests a minute/);
    const recorded = readDataLog(await readFile(recordTo, 'utf8'));
    assert.ok(recorded.observations.filter((observation) => observation.signal === 'tankTemperature').length >= 5, 'What arrived is recorded as a data log.');
    assert.equal(recorded.header.source, `Modbus ${device.host}:${device.port} (unit 1)`);
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(device.openNow, 0, 'Stopping the twin closes its connection.');
    assert.deepEqual([...new Set(device.received)].filter((code) => ![1, 2, 3, 4].includes(code)), [], 'Read-only.');
    console.log(`Live twin over Modbus: the rig's six hours through a simulated device's registers, ${live.cycles.length} moves, the same to the bit as from the rig's own log; the sensor's failure a bad reading; through the app's path, recorded and its timing said; ${device.requests} requests, reads only.`);
} finally {
    await device.close();
    await rm(directory, { recursive: true, force: true });
}
