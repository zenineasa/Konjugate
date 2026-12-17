/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A twin's setup as a project keeps it (src/twinSetup.mjs): what is usable kept, what is not dropped, and the live twin's mapping and
// conversions made from it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alertRateOf, defaultAlertRate, defaultTiming, modelTimeStep, normalizeTwinSetup, timingFromReadings, timingProblem, twinSessionMapping } from '../src/twinSetup.mjs';

test('a setup keeps its source, its usable mapping entries and its settings, and drops the rest', () => {
    const setup = normalizeTwinSetup({
        source: { kind: 'opcua', url: 'opc.tcp://plc:4840', security: 'signAndEncrypt' },
        mapping: [
            { source: 'ns=2;s=TT101', name: 'TT101', role: 'output', target: { kind: 'state', id: 2 }, unit: '°C', conversion: { scale: 1, offset: 273.15 } },
            { source: 'ns=2;s=JI101', name: 'JI101', role: 'input', target: { kind: 'parameter', id: 40 }, unit: 'kW', conversion: { scale: 1000, offset: 0 } },
            { source: 'ns=2;s=Note', name: 'note', role: null, target: null, unit: '' },
            { source: 'ns=2;s=Wrong', name: 'wrong', role: 'output', target: { kind: 'parameter', id: 40 } },
            { source: 'ns=2;s=TT101', name: 'TT101', role: 'output', target: { kind: 'state', id: 3 } },
            { source: 'x', name: '1bad', role: null },
            { source: 'y', name: 'zero', role: 'output', target: { kind: 'state', id: 5 }, conversion: { scale: 0, offset: 1 } }
        ],
        live: { window: 3600, stride: 600, horizon: -1, speed: '600', alertRate: 0.3, trendSpan: 1800 }
    });
    assert.deepEqual(setup.source, { kind: 'opcua', url: 'opc.tcp://plc:4840', security: 'signAndEncrypt' });
    assert.deepEqual(setup.mapping.map((entry) => entry.name), ['TT101', 'JI101', 'note', 'wrong', 'zero'], 'A repeated name and a name that is not an identifier are dropped.');
    assert.deepEqual(setup.mapping[3], { source: 'ns=2;s=Wrong', name: 'wrong', role: null, target: null, unit: '', conversion: null }, 'A measured signal cannot map to a parameter: kept, unmapped.');
    assert.equal(setup.mapping[4].conversion, null, 'A scale of zero is no conversion.');
    assert.deepEqual(setup.live, { window: 3600, stride: 600, speed: '600', alertRate: 0.3, trendSpan: 1800 });
    assert.equal(normalizeTwinSetup({ source: { kind: 'ftp' } }), null);
    assert.equal(normalizeTwinSetup('nonsense'), null);

    const { mapping, conversions } = twinSessionMapping(setup);
    assert.deepEqual(mapping, [
        { signal: 'TT101', role: 'output', unit: '°C', stateId: 2 },
        { signal: 'JI101', role: 'input', unit: 'kW', parameterId: 40 },
        { signal: 'zero', role: 'output', unit: '', stateId: 5 }
    ]);
    assert.deepEqual(conversions, { TT101: { scale: 1, offset: 273.15 }, JI101: { scale: 1000, offset: 0 } });
});

test('the engineer\'s settings, the room\'s layout and the last run\'s events are kept, what is unusable dropped', () => {
    const setup = normalizeTwinSetup({
        source: { kind: 'push' },
        mapping: [
            { source: 'a', name: 'tankT', role: 'output', target: { kind: 'state', id: 3 } },
            { source: 'b', name: 'power', role: 'input', target: { kind: 'parameter', id: 9 } }
        ],
        live: { timeStep: 30, members: 64, corrections: { tankT: { estimate: true }, power: { gain: 2 }, ghost: { gain: 0.5 } }, untracked: [10, 10, -1, 'x'] },
        layout: { order: ['tankT', 'ghost'], tall: ['tankT'], pinned: [], hidden: 'tankT', bounds: { x: 1920, y: 0, width: 1600, height: 900, maximized: true } },
        record: { startedAt: '2026-11-07T10:00:00Z', events: [{ at: '2026-11-07T10:05:00Z', kind: 'bad', text: 'Drifting', detail: 'past the warning' }, { at: 'x', kind: 'nonsense', text: 'dropped' }] }
    });
    assert.deepEqual(setup.live, { timeStep: 30, members: 64, corrections: { tankT: { estimate: true } }, untracked: [10] });
    assert.deepEqual(setup.layout, { order: ['tankT'], tall: ['tankT'], bounds: { x: 1920, y: 0, width: 1600, height: 900, maximized: true } });
    assert.deepEqual(setup.record, { startedAt: '2026-11-07T10:00:00Z', events: [{ at: '2026-11-07T10:05:00Z', kind: 'bad', text: 'Drifting', detail: 'past the warning' }] });
    assert.equal(normalizeTwinSetup({ source: { kind: 'push' }, mapping: [], layout: { bounds: { x: 0, y: 0, width: 10, height: 10 } } }).layout, undefined, 'A window too small to use is not kept.');
});

test('how much of the past the room\'s plots show is kept: everything, or a span in seconds', () => {
    const span = (value) => normalizeTwinSetup({ source: { kind: 'push' }, mapping: [], layout: { span: value } }).layout?.span;
    assert.equal(span('all'), 'all');
    assert.equal(span(3600), 3600);
    for (const unusable of [0, -60, Infinity, 'recent', '3600', null]) assert.equal(span(unusable), undefined, `${String(unusable)} is not a span.`);
});

test('timing the twin cannot run with is said in the engineer\'s terms', () => {
    assert.equal(timingProblem({ window: 3600, stride: 600, horizon: 3600, timeStep: 60 }), null);
    assert.equal(timingProblem({ window: 1200, stride: 1800, horizon: 3600, timeStep: 60 }), 'The twin moves at least once a window: with a 20 min window, move every 20 min or less (now every 30 min).');
    assert.equal(timingProblem({ window: 3000, stride: 1200, horizon: 3600, timeStep: 60 }), 'The window must hold a whole number of moves: 50 min is not a multiple of 20 min (try 60 min).');
    assert.equal(timingProblem({ window: 3600, stride: 600, horizon: 90, timeStep: 60 }), 'The forecast (90 s) must be a whole number of time steps (1 min each).');
    assert.equal(timingProblem({ window: 5, stride: 0.5, horizon: 5, timeStep: 0.001 }), null, 'A motor\'s five seconds at a millisecond.');
    assert.match(timingProblem({ window: 3600, stride: 600, horizon: 3600, timeStep: 0 }), /time step must be a positive/);
});

test('timing not kept with a setup follows how often the readings come, and can always run', () => {
    // Readings a minute apart, or none known: the usual hour's window moving every ten minutes, the drift judged over the hour.
    assert.deepEqual(defaultTiming({ spacing: 60, timeStep: 60 }), { window: 3600, stride: 600, horizon: 3600, trendSpan: 3600 });
    assert.deepEqual(defaultTiming({ timeStep: 60 }), { window: 3600, stride: 600, horizon: 3600, trendSpan: 3600 });
    // A motor read every 50 ms on a millisecond step: a move a second, six seconds of window and of forecast, the drift judged over
    // thirty moves.
    assert.deepEqual(defaultTiming({ spacing: 0.05, timeStep: 0.001 }), { window: 6, stride: 1, horizon: 6, trendSpan: 30 });
    // Readings every ten seconds: a round five minutes between moves; every five (the lab vessel), two minutes, and still the hour.
    assert.deepEqual(defaultTiming({ spacing: 10, timeStep: 1 }), { window: 1800, stride: 300, horizon: 1800, trendSpan: 3600 });
    assert.deepEqual(defaultTiming({ spacing: 5, timeStep: 5 }), { window: 720, stride: 120, horizon: 720, trendSpan: 3600 });
    for (const [spacing, timeStep] of [[0.05, 0.001], [2, 0.01], [5, 0.5], [7, 3], [0.001, 0.001], [3600, 60]]) {
        assert.equal(timingProblem({ ...defaultTiming({ spacing, timeStep }), timeStep }), null, `${spacing} s readings on a ${timeStep} s step`);
    }
});

test('a live source\'s timing is chosen once a measured signal has enough readings, from their spacing', () => {
    const every = (step, count) => Array.from({ length: count }, (_, index) => 100 + index * step + (index % 2 ? 1e-7 : 0));
    assert.equal(timingFromReadings({ motorSpeed: every(0.05, 5) }, { timeStep: 0.001 }), null, 'Not before six readings.');
    assert.deepEqual(timingFromReadings({ motorSpeed: every(0.05, 6), slow: every(1, 6) }, { timeStep: 0.001 }), { window: 6, stride: 1, horizon: 6, trendSpan: 30, timeStep: 0.001, spacing: 0.05 });
    // The step follows the readings when it was not kept: a model stepped every minute, read every 50 ms, is stepped every 50 ms.
    assert.equal(timingFromReadings({ motorSpeed: every(0.05, 6) }, { timeStep: 60, step: true }).timeStep, 0.05);
    assert.equal(timingFromReadings({ motorSpeed: every(0.05, 6) }, { timeStep: 60 }).timeStep, 60);
    assert.deepEqual(timingFromReadings({ tank: every(60, 6) }, { timeStep: 60, step: true }), { window: 3600, stride: 600, horizon: 3600, trendSpan: 3600, timeStep: 60, spacing: 60 });
});

test('the drift warning is a rate an hour, and one kept a move from before becomes the same rate at its time between moves', () => {
    const live = (given) => normalizeTwinSetup({ source: { kind: 'push' }, mapping: [], live: given }).live;
    // 0.08 K a move at ten-minute moves is 0.48 K an hour; at two-minute moves, 2.4.
    assert.deepEqual(live({ stride: 600, alert: 0.08 }), { stride: 600, alertRate: 0.48 });
    assert.deepEqual(live({ stride: 120, alert: 0.08 }), { stride: 120, alertRate: 2.4 });
    // None, from before, is still none.
    assert.deepEqual(live({ alert: 0 }), { alertRate: 0 });
    // A rate kept wins over a warning a move; a negative one is dropped.
    assert.deepEqual(live({ stride: 600, alert: 0.08, alertRate: 0.3 }), { stride: 600, alertRate: 0.3 });
    assert.deepEqual(live({ alertRate: -1, trendSpan: 0 }), {});
    // With no timing kept, the time between moves is the readings' to choose: the warning a move is kept until the twin starts, and
    // converted then at the timing it runs with.
    const kept = live({ alert: 0.08 });
    assert.deepEqual(kept, { alert: 0.08 });
    assert.equal(alertRateOf({ ...kept, stride: 120 }, 0.32), 2.4);
    // Written back, a setup keeps the rate only: read again, the same.
    const migrated = live({ stride: 600, alert: 0.08 });
    assert.deepEqual(live(JSON.parse(JSON.stringify(migrated))), migrated);
    // With none kept: one and a half tolerances over the span the drift is judged over (0.48 K an hour for a 0.32 K tolerance and an
    // hour's span, the quarter of the tolerance a ten-minute move it used to be).
    assert.ok(Math.abs(alertRateOf({ trendSpan: 3600 }, 0.32) - 0.48) < 1e-12);
    assert.equal(defaultAlertRate(30), 180);
});

test('a model\'s own step is its active run configuration\'s', () => {
    assert.equal(modelTimeStep({ activeRunConfigurationId: 2, runConfigurations: [{ id: 1, globalTimeStep: 1 }, { id: 2, globalTimeStep: 0.001 }] }), 0.001);
    assert.equal(modelTimeStep({ runConfigurations: [{ id: 1, globalTimeStep: 60 }] }), 60);
    assert.equal(modelTimeStep({}), null);
});

test('how each input is carried into the forecast is kept for mapped inputs with a known choice, and its spans when positive', () => {
    const setup = normalizeTwinSetup({
        source: { kind: 'push' },
        mapping: [{ source: 'h', name: 'heater', role: 'input', target: { kind: 'parameter', id: 5 } }, { source: 't', name: 'temperature', role: 'output', target: { kind: 'state', id: 6 } }],
        live: { inputs: { heater: { forecast: 'trend', span: 1800, damping: -1, period: 'x' }, temperature: { forecast: 'mean' }, ghost: { forecast: 'hold' }, other: null } }
    });
    assert.deepEqual(setup.live.inputs, { heater: { forecast: 'trend', span: 1800 } }, 'Not for a measured signal, nor one not mapped.');
    assert.equal(normalizeTwinSetup({ source: { kind: 'push' }, mapping: [], live: { inputs: { heater: { forecast: 'guess' } } } }).live.inputs, undefined);
});

test('a plan is kept with its points, repeat and time zone, and the model with the state it follows; without them the input is held', () => {
    const mapping = [{ source: 'h', name: 'heater', role: 'input', target: { kind: 'parameter', id: 5 } }, { source: 's', name: 'setpoint', role: 'input', target: { kind: 'parameter', id: 7 } }, { source: 'v', name: 'valve', role: 'input', target: { kind: 'parameter', id: 8 } }];
    const setup = normalizeTwinSetup({
        source: { kind: 'push' }, mapping,
        live: { inputs: {
            heater: { forecast: 'model', state: 12 },
            setpoint: { forecast: 'plan', plan: { repeat: 'weekly', timeZone: 'Europe/Paris', points: [{ day: 0, at: 23400, value: 294.15 }, { day: 9, at: 0, value: 1 }, { at: 100, value: 2 }] } },
            valve: { forecast: 'plan', plan: { points: [] } }
        } }
    });
    assert.deepEqual(setup.live.inputs, {
        heater: { forecast: 'model', state: 12 },
        setpoint: { forecast: 'plan', plan: { repeat: 'weekly', timeZone: 'Europe/Paris', points: [{ day: 0, at: 23400, value: 294.15 }] } }
    });
    assert.equal(normalizeTwinSetup({ source: { kind: 'push' }, mapping, live: { inputs: { heater: { forecast: 'model' } } } }).live.inputs, undefined);
    assert.equal(normalizeTwinSetup({ source: { kind: 'push' }, mapping, live: { inputs: { setpoint: { forecast: 'plan', plan: { timeZone: 'Nowhere/Else', points: [{ at: 0, value: 1 }] } } } } }).live.inputs.setpoint.plan.timeZone, 'UTC');
});

test('how late a reading may come and still be applied is kept when it says something, and left out when it does not', () => {
    const late = (given) => normalizeTwinSetup({ source: { kind: 'push' }, mapping: [], live: { late: given } }).live.late;
    assert.deepEqual(late({ mode: 'never', seconds: 5 }), { mode: 'never' });
    assert.deepEqual(late({ mode: 'within', seconds: 90 }), { mode: 'within', seconds: 90 });
    for (const given of [undefined, null, {}, { mode: 'automatic' }, { mode: 'within' }, { mode: 'within', seconds: 0 }, { mode: 'within', seconds: '90' }]) assert.equal(late(given), undefined);
});

test('what else a twin follows: all up to the threshold, none past it, and a choice kept as made', async () => {
    const { followedStateIds, followThreshold, statesWithoutSensor } = await import('../src/twinSetup.mjs');
    const few = Array.from({ length: followThreshold }, (_, index) => index + 1);
    const many = Array.from({ length: followThreshold + 1 }, (_, index) => index + 1);
    assert.deepEqual(followedStateIds(few, undefined), few);
    assert.deepEqual(followedStateIds(many, undefined), []);
    assert.deepEqual(followedStateIds(many, [5, 2, 99]), [2, 5], 'In the model\'s order, and only states it has.');
    assert.deepEqual(followedStateIds(few, []), [], 'None, chosen.');
    // Kept with the setup: an empty choice is a choice; what is not a list of ids is no choice.
    const setup = (follow) => normalizeTwinSetup({ source: { kind: 'push' }, mapping: [], live: { follow } })?.live.follow;
    assert.deepEqual(setup([]), []);
    assert.deepEqual(setup([3, 3, 4, -1, 'x']), [3, 4]);
    assert.equal(setup('all'), undefined);
    // The states without a sensor: not the measured ones, nor one an input sets outright.
    const document = {
        sharedParameters: [{ id: 50, name: 'Outdoor', symbol: 'outdoor', value: 0, unit: 'K' }],
        nodes: [
            { id: 1, name: 'Room', states: [{ id: 2, name: 'Air', symbol: 'air', initialValue: 290, unit: 'K' }] },
            { id: 3, name: 'Slab', states: [{ id: 4, name: 'Core', symbol: 'core', initialValue: 290, unit: 'K' }] },
            { id: 5, name: 'Weather', states: [{ id: 6, name: 'Air', symbol: 'outside', initialValue: 280, unit: 'K' }],
                sourceTerms: [{ id: 7, state: 'outside', expression: 'outdoor', setsValue: true, parameters: [{ id: 8, name: 'Outdoor', symbol: 'outdoor', value: 0, unit: 'K', sharedParameterId: 50 }],
                    expressionModel: { latex: '\\mathrm{outdoor}', mathJson: 'outdoor', output: { stateId: 6 }, bindings: [{ kind: 'parameter', parameterId: 8, symbol: 'outdoor' }] } }] }
        ],
        edges: []
    };
    assert.deepEqual(statesWithoutSensor(document, { outputs: [2], inputs: [50] }), [4]);
    assert.deepEqual(statesWithoutSensor(document, { outputs: [2] }), [4, 6]);
});

test('a Modbus source keeps its device, its interval and its register map, and refuses what is out of range', () => {
    const map = 'name,kind,address\nSupply,holding,0\n';
    const setup = normalizeTwinSetup({ source: { kind: 'modbus', host: '10.0.0.5', port: 1502, unitId: 3, interval: 5000, maxRegisters: 60, map, mapName: 'meter.csv' } });
    assert.deepEqual(setup.source, { kind: 'modbus', transport: 'tcp', host: '10.0.0.5', port: 1502, unitId: 3, interval: 5000, maxRegisters: 60, map, mapName: 'meter.csv' });
    // Faster than once a second is refused for a device on a control network: the default comes back, as for any value out of range.
    const odd = normalizeTwinSetup({ source: { kind: 'modbus', host: 'meter', port: 0, unitId: 300, interval: 10, maxRegisters: 500, map: 7 } });
    assert.deepEqual(odd.source, { kind: 'modbus', transport: 'tcp', host: 'meter', port: 502, unitId: 1, interval: 1000, maxRegisters: 125, map: '', mapName: '' });
    assert.equal(normalizeTwinSetup({ source: { kind: 'modbus' } }), null, 'No device, no setup, as for any source that is not one.');
});

test('a BACnet source keeps its address, its route behind a router and its interval', () => {
    assert.deepEqual(normalizeTwinSetup({ source: { kind: 'bacnet', address: '10.0.0.20', interval: 5000 } }).source, { kind: 'bacnet', address: '10.0.0.20', network: null, mac: '', instance: null, interval: 5000, cov: false });
    // Behind a router: thirty seconds by default, for a slow network.
    assert.deepEqual(normalizeTwinSetup({ source: { kind: 'bacnet', address: '10.0.0.1', network: 5, mac: '3' } }).source, { kind: 'bacnet', address: '10.0.0.1', network: 5, mac: '3', instance: null, interval: 30000, cov: false });
    assert.equal(normalizeTwinSetup({ source: { kind: 'bacnet', address: '10.0.0.1', instance: 2601 } }).source.instance, 2601, 'The device\'s instance is kept.');
    assert.equal(normalizeTwinSetup({ source: { kind: 'bacnet', address: '10.0.0.1', cov: true } }).source.cov, true, 'Change of value is kept when asked for.');
    assert.equal(normalizeTwinSetup({ source: { kind: 'bacnet', address: '10.0.0.1', network: 70000, mac: '3' } }).source.network, null, 'Not a network number: no route.');
});

test('a Modbus device on a serial line keeps its port, speed and format, and refuses settings no line has', () => {
    const setup = normalizeTwinSetup({ source: { kind: 'modbus', transport: 'rtu', path: '/dev/ttyUSB0', baudRate: 19200, dataBits: 8, parity: 'even', stopBits: 1, unitId: 4, map: 'name,kind,address\nA,holding,0\n' } });
    assert.deepEqual(setup.source, { kind: 'modbus', transport: 'rtu', path: '/dev/ttyUSB0', baudRate: 19200, dataBits: 8, parity: 'even', stopBits: 1, unitId: 4, interval: 1000, maxRegisters: 125, map: 'name,kind,address\nA,holding,0\n', mapName: '' });
    const odd = normalizeTwinSetup({ source: { kind: 'modbus', transport: 'rtu', path: 'COM3', baudRate: 12345, dataBits: 9, parity: 'mark', stopBits: 3 } }).source;
    assert.deepEqual([odd.baudRate, odd.dataBits, odd.parity, odd.stopBits], [9600, 8, 'none', 1]);
    assert.equal(normalizeTwinSetup({ source: { kind: 'modbus', transport: 'rtu' } }), null, 'No port, no source.');
    // A setup from before serial lines is a TCP one.
    assert.equal(normalizeTwinSetup({ source: { kind: 'modbus', host: 'meter' } }).source.transport, 'tcp');
});
