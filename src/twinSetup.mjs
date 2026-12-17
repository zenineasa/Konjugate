/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A twin's setup as a project keeps it (`twin` in the project document, docs/proposals/controlRoom.md): where its readings come from,
// how each incoming signal maps to the model, with its unit conversion, and the twin's own settings. Read with normalizeTwinSetup,
// which keeps what is usable and drops what is not, so a file written by hand or by another version never breaks the twin's window.
//
//   source    { kind: 'file', fileName } | { kind: 'mqtt', url } | { kind: 'opcua', url, security } | { kind: 'push' }
//             | { kind: 'modbus', transport: 'tcp', host, port, … } or { kind: 'modbus', transport: 'rtu', path, baudRate, dataBits, parity, stopBits, … },
//               each with unitId, interval (ms), maxRegisters, map (the register map's CSV), mapName
//             | { kind: 'bacnet', address, network, mac (behind a router), instance, interval (ms), cov (follow by change of value) }
//   mapping   [{ source, name, role, target: { kind, id } | null, unit, conversion: { scale, offset } | null }]: `source` is what the
//             source calls the signal (a column, a topic, a tag's node id, a pushed signal), `name` the identifier the twin uses
//   live      { window, stride, horizon, trendSpan, speed, alertRate, timeStep, corrections, members, untracked }: the twin's settings,
//             the engineer's to change. `trendSpan` is how much of the data's time the drift is judged over, in seconds; `alertRate`
//             the drift warning, how fast the model may drift from the readings in the first measured signal's unit an hour (0 for
//             none). A setup from before the drift was judged over time keeps `alert`, the warning in that unit a move: it becomes the
//             same rate at the time between moves it was set with (src/windowSession.mjs, "#trend");
//             `corrections` { name: { gain } | { estimate: true } } what a move does with each measured signal (reset to the
//             reading when not given), an estimate with the readings' `noise` (a standard deviation) when one is given; `members` the
//             estimator's ensemble; `untracked` the tunable parameters the estimator leaves alone (every other one is tracked when a
//             signal is estimated); `drift` { stateId: how far it may drift in an hour, beyond what the model says }; `inputs`
//             { name: { forecast, span, damping, period, plan, state } } how each input is carried past now in the forecast
//             (src/inputForecast.mjs; held when not given), spans in seconds, `plan` a programme by the clock, `state` the state the
//             input follows past now with 'model'; `inputUncertainty` false to leave the inputs' uncertainty out of the
//             estimator's band; `late` { mode: 'within', seconds } or { mode: 'never' }, how late a reading of an input may come and
//             still be applied, by running the twin again from before it (as late as that keeps up with the data, when not given);
//             `follow` the ids of the states without a sensor it follows (absent: none chosen, so all up to followThreshold of them)
//   layout    { order, tall, pinned, hidden, tabs, strips, temperature, span, bounds }: `tabs` [{ name, items }] the room's tabs, each the signals in it by name (src/twinTabs.mjs);
//             `strips` the followed states drawn as strips in a room with no tabs, as `state:<id>` (a tab lists them the same way); the control room's strips by measured signal's name, in
//             order, those drawn taller, pinned to the top, and hidden (`wide`, from when the room was tiles, is kept and unused); temperatures shown in 'C' (the default) or 'K'; how much of
//             the past the plots show, 'all' or a span in seconds (four times the twin's window when not given); the window's place
//             and size, { x, y, width, height, maximized }
//   record    { startedAt, events: [{ at, kind, text, detail }] }: the last run's events, newest first

import { formatNumber, t } from './i18n.mjs';
import { forecastChoices, statesSetByInputs } from './inputForecast.mjs';
import { replayTargets } from './dataLogReplay.mjs';
import { isStateStrip, normalizeTabs } from './twinTabs.mjs';

const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const positive = (value) => finite(value) && value > 0;
const text = (value) => typeof value === 'string' && value.length > 0 && value.length <= 2000;

function normalizeSource(raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (raw.kind === 'file' && text(raw.fileName)) return { kind: 'file', fileName: raw.fileName };
    if (raw.kind === 'mqtt' && text(raw.url)) return { kind: 'mqtt', url: raw.url };
    if (raw.kind === 'opcua' && text(raw.url)) return { kind: 'opcua', url: raw.url, security: ['none', 'sign', 'signAndEncrypt'].includes(raw.security) ? raw.security : 'none' };
    const rtu = raw.kind === 'modbus' && raw.transport === 'rtu';
    if (raw.kind === 'modbus' && (rtu ? text(raw.path) : text(raw.host))) {
        // The register map travels with the project: it is the one thing a Modbus device cannot tell us, and was written by hand.
        const whole = (value, low, high, fallback) => (Number.isInteger(value) && value >= low && value <= high ? value : fallback);
        return {
            kind: 'modbus', transport: rtu ? 'rtu' : 'tcp',
            ...(rtu ? {
                path: raw.path, baudRate: [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200].includes(raw.baudRate) ? raw.baudRate : 9600,
                dataBits: [7, 8].includes(raw.dataBits) ? raw.dataBits : 8, parity: ['none', 'even', 'odd'].includes(raw.parity) ? raw.parity : 'none', stopBits: [1, 2].includes(raw.stopBits) ? raw.stopBits : 1
            } : { host: raw.host, port: whole(raw.port, 1, 65535, 502) }),
            unitId: whole(raw.unitId, 0, 255, 1),
            interval: whole(raw.interval, 1000, 3600000, 1000), maxRegisters: whole(raw.maxRegisters, 1, 125, 125),
            map: typeof raw.map === 'string' && raw.map.length <= 200000 ? raw.map : '', mapName: text(raw.mapName) ? raw.mapName : ''
        };
    }
    if (raw.kind === 'bacnet' && text(raw.address)) {
        const whole = (value, low, high, fallback) => (Number.isInteger(value) && value >= low && value <= high ? value : fallback);
        const network = whole(raw.network, 1, 65534, null);
        return { kind: 'bacnet', address: raw.address, network, mac: network !== null && text(String(raw.mac ?? '')) ? String(raw.mac) : '', instance: whole(raw.instance, 0, 4194302, null), interval: whole(raw.interval, 1000, 3600000, network !== null ? 30000 : 10000), cov: raw.cov === true };
    }
    if (raw.kind === 'push') return { kind: 'push' };
    return null;
}

function normalizeEntry(raw) {
    if (!raw || typeof raw !== 'object' || !text(raw.source) || !/^[A-Za-z][A-Za-z0-9_]*$/.test(raw.name ?? '')) return null;
    const role = raw.role === 'input' || raw.role === 'output' ? raw.role : null;
    const target = role && raw.target && ['state', 'parameter'].includes(raw.target.kind) && Number.isSafeInteger(raw.target.id) && raw.target.id > 0
        && (raw.target.kind === 'state') === (role === 'output') ? { kind: raw.target.kind, id: raw.target.id } : null;
    const conversion = raw.conversion && finite(raw.conversion.scale) && raw.conversion.scale !== 0 && finite(raw.conversion.offset)
        ? { scale: raw.conversion.scale, offset: raw.conversion.offset } : null;
    return { source: raw.source, name: raw.name, role: target ? role : null, target, unit: typeof raw.unit === 'string' ? raw.unit : '', conversion };
}

// A plan for an input in the forecast (src/inputForecast.mjs): { repeat, timeZone, points: [{ day, at, value }] }, each point a time
// of day in seconds (and, weekly, a day from 0, Monday, to 6) with a value; null when nothing usable is left.
function normalizePlan(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.points)) return null;
    const repeat = raw.repeat === 'weekly' ? 'weekly' : 'daily';
    let timeZone = 'UTC';
    try {
        if (text(raw.timeZone)) timeZone = new Intl.DateTimeFormat('en-US', { timeZone: raw.timeZone }).resolvedOptions().timeZone;
    } catch {
        timeZone = 'UTC';
    }
    const points = raw.points.filter((point) => point && finite(point.at) && point.at >= 0 && point.at < 86400 && finite(point.value)
        && (repeat !== 'weekly' || (Number.isInteger(point.day) && point.day >= 0 && point.day <= 6)))
        .slice(0, 500).map((point) => ({ ...(repeat === 'weekly' ? { day: point.day } : {}), at: point.at, value: point.value }));
    return points.length ? { repeat, timeZone, points } : null;
}

// Up to how many states without a sensor are followed when none have been chosen (docs/proposals/twinFollowedStates.md, open decision 1).
export const followThreshold = 30;

// The model's states that have no sensor, in the model's order: every state but those measured (`outputs`, state ids) and those an input
// sets outright (`inputs`, the shared parameters' ids), which are that input again. These are what a twin may follow besides.
export function statesWithoutSensor(document, { outputs = [], inputs = [] } = {}) {
    return withoutSensor(replayTargets(document).states.map((state) => state.stateId), statesSetByInputs(document, new Set(inputs)), outputs);
}

// The same of a twin's outline of the model (src/twinOutline.mjs), which says the states each input sets.
export function statesWithoutSensorIn(outline, { outputs = [], inputs = [] } = {}) {
    return withoutSensor(outline.states.map((state) => state.id), new Set(inputs.flatMap((id) => outline.setBy[id] ?? [])), outputs);
}

function withoutSensor(stateIds, givenByInputs, outputs) {
    const measured = new Set(outputs);
    return stateIds.filter((stateId) => !measured.has(stateId) && !givenByInputs.has(stateId));
}

// Of those, the ones followed: the chosen ones (`follow`, a list of ids) when there is a choice, and else all of them up to followThreshold,
// and none past it.
export function followedStateIds(candidates, follow) {
    if (!Array.isArray(follow)) return candidates.length <= followThreshold ? [...candidates] : [];
    const chosen = new Set(follow);
    return candidates.filter((stateId) => chosen.has(stateId));
}

export function normalizeTwinSetup(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const source = normalizeSource(raw.source);
    if (!source) return null;
    const names = new Set();
    const mapping = (Array.isArray(raw.mapping) ? raw.mapping : []).map(normalizeEntry).filter((entry) => {
        if (!entry || names.has(entry.name)) return false;
        names.add(entry.name);
        return true;
    });
    const live = {};
    for (const key of ['window', 'stride', 'horizon']) if (positive(raw.live?.[key])) live[key] = raw.live[key];
    if (raw.live?.speed === 'follow' || raw.live?.speed === 'Infinity' || positive(Number(raw.live?.speed))) live.speed = String(raw.live.speed);
    if (positive(raw.live?.trendSpan)) live.trendSpan = raw.live.trendSpan;
    if (finite(raw.live?.alertRate) && raw.live.alertRate >= 0) live.alertRate = raw.live.alertRate;
    else if (finite(raw.live?.alert) && raw.live.alert >= 0) {
        // A warning a move, from before: the same rate at the time between moves it was set with. With none kept, the timing came from
        // the readings, and the twin converts it at that when it starts (alertRateOf).
        if (raw.live.alert === 0) live.alertRate = 0;
        else if (positive(raw.live.stride)) live.alertRate = raw.live.alert * 3600 / raw.live.stride;
        else live.alert = raw.live.alert;
    }
    if (positive(raw.live?.timeStep)) live.timeStep = raw.live.timeStep;
    if (Number.isInteger(raw.live?.members) && raw.live.members >= 4 && raw.live.members <= 1000) live.members = raw.live.members;
    const corrections = {};
    for (const [name, correction] of Object.entries(raw.live?.corrections && typeof raw.live.corrections === 'object' ? raw.live.corrections : {})) {
        if (!names.has(name) || !correction || typeof correction !== 'object') continue;
        if (correction.estimate === true) corrections[name] = positive(correction.noise) ? { estimate: true, noise: correction.noise } : { estimate: true };
        else if (finite(correction.gain) && correction.gain >= 0 && correction.gain <= 1) corrections[name] = { gain: correction.gain };
    }
    if (Object.keys(corrections).length) live.corrections = corrections;
    const ids = (list) => [...new Set((Array.isArray(list) ? list : []).filter((id) => Number.isSafeInteger(id) && id > 0))];
    if (ids(raw.live?.untracked).length) live.untracked = ids(raw.live.untracked);
    const drift = Object.fromEntries(Object.entries(raw.live?.drift && typeof raw.live.drift === 'object' ? raw.live.drift : {}).filter(([id, value]) => /^[1-9]\d*$/.test(id) && positive(value)));
    if (Object.keys(drift).length) live.drift = drift;
    const inputs = {};
    for (const [name, setting] of Object.entries(raw.live?.inputs && typeof raw.live.inputs === 'object' ? raw.live.inputs : {})) {
        if (mapping.find((entry) => entry.name === name)?.role !== 'input' || !setting || !forecastChoices.includes(setting.forecast)) continue;
        inputs[name] = { forecast: setting.forecast };
        for (const key of ['span', 'damping', 'period']) if (positive(setting[key])) inputs[name][key] = setting[key];
        const plan = normalizePlan(setting.plan);
        if (plan) inputs[name].plan = plan;
        if (Number.isSafeInteger(setting.state) && setting.state > 0) inputs[name].state = setting.state;
        // A plan with no programme, or the model with no state to follow, cannot be used: the input is held.
        if ((setting.forecast === 'plan' && !plan) || (setting.forecast === 'model' && !inputs[name].state)) delete inputs[name];
    }
    if (Object.keys(inputs).length) live.inputs = inputs;
    // The estimator's band takes in the inputs' own uncertainty unless this is false.
    if (raw.live?.inputUncertainty === false) live.inputUncertainty = false;
    // What else the twin follows (docs/proposals/twinFollowedStates.md, step 4): the states without a sensor, chosen; none chosen when not
    // given, which follows them all up to followThreshold of them, and none past it.
    if (Array.isArray(raw.live?.follow)) live.follow = ids(raw.live.follow);
    if (raw.live?.late?.mode === 'never') live.late = { mode: 'never' };
    else if (raw.live?.late?.mode === 'within' && positive(raw.live.late.seconds)) live.late = { mode: 'within', seconds: raw.live.late.seconds };
    const setup = { source, mapping, live };
    // The signals mapped, by name, and the followed states' strips (`state:<id>`).
    const signalNames = (list) => [...new Set((Array.isArray(list) ? list : []).filter((name) => names.has(name) || isStateStrip(name)))];
    if (raw.layout && typeof raw.layout === 'object') {
        const layout = {};
        for (const key of ['order', 'wide', 'tall', 'pinned', 'hidden']) if (signalNames(raw.layout[key]).length) layout[key] = signalNames(raw.layout[key]);
        if (raw.layout.temperature === 'C' || raw.layout.temperature === 'K') layout.temperature = raw.layout.temperature;
        const strips = [...new Set((Array.isArray(raw.layout.strips) ? raw.layout.strips : []).filter(isStateStrip))];
        if (strips.length) layout.strips = strips;
        // The room's tabs (src/twinTabs.mjs), of the signals mapped.
        const tabs = normalizeTabs(raw.layout.tabs, [...names]);
        if (tabs) layout.tabs = tabs;
        // How much of the past the plots show: 'all', or a span in seconds; the twin's own recent span when not given.
        if (raw.layout.span === 'all' || positive(raw.layout.span)) layout.span = raw.layout.span;
        const bounds = raw.layout.bounds;
        if (bounds && ['x', 'y', 'width', 'height'].every((key) => finite(bounds[key])) && bounds.width >= 400 && bounds.height >= 300) {
            layout.bounds = { x: Math.round(bounds.x), y: Math.round(bounds.y), width: Math.round(bounds.width), height: Math.round(bounds.height), maximized: bounds.maximized === true };
        }
        if (Object.keys(layout).length) setup.layout = layout;
    }
    if (raw.record && typeof raw.record === 'object' && Array.isArray(raw.record.events)) {
        const events = raw.record.events.filter((event) => event && text(event.at) && ['info', 'good', 'lean', 'bad'].includes(event.kind) && text(event.text))
            .slice(0, 500).map((event) => ({ at: event.at, kind: event.kind, text: event.text, detail: typeof event.detail === 'string' ? event.detail.slice(0, 2000) : '' }));
        if (events.length) setup.record = { startedAt: text(raw.record.startedAt) ? raw.record.startedAt : events.at(-1).at, events };
    }
    return setup;
}

// The live twin's mapping (src/windowSession.mjs) from a setup's: the mapped signals, by the twin's names for them, onto states and
// shared parameters; and the conversions to apply as readings arrive.
export function twinSessionMapping(setup) {
    const mapping = setup.mapping.filter((entry) => entry.target).map((entry) => (entry.role === 'input'
        ? { signal: entry.name, role: 'input', unit: entry.unit, parameterId: entry.target.id }
        : { signal: entry.name, role: 'output', unit: entry.unit, stateId: entry.target.id }));
    const conversions = Object.fromEntries(setup.mapping.filter((entry) => entry.target && entry.conversion).map((entry) => [entry.name, entry.conversion]));
    return { mapping, conversions };
}

// What is wrong with a twin's timing, in the engineer's terms (null when it can run): every span a whole number of time steps, a move
// at least once a window (each move's anchor is then in a stretch the model ran on real inputs), and the window a whole number of the
// time between moves. All in seconds.
export function timingProblem({ window, stride, horizon, timeStep }) {
    const span = (seconds) => (seconds % 60 === 0 ? `${seconds / 60} min` : `${formatNumber(seconds, { maximumSignificantDigits: 4, useGrouping: false })} s`);
    const whole = (value, of) => Math.abs(value / of - Math.round(value / of)) <= 1e-9 * Math.max(1, Math.abs(value / of));
    if (!positive(timeStep)) return t('twin.timing.timeStep');
    for (const [which, value] of [['window', window], ['stride', stride], ['horizon', horizon]]) {
        if (!positive(value)) return t(`twin.timing.nothing.${which}`);
        if (!whole(value, timeStep)) return t(`twin.timing.notWhole.${which}`, { span: span(value), step: span(timeStep) });
    }
    if (stride > window) return t('twin.timing.strideTooLong', { window: span(window), stride: span(stride) });
    if (!whole(window, stride)) return t('twin.timing.notMultiple', { window: span(window), stride: span(stride), suggested: span(Math.max(1, Math.round(window / stride)) * stride) });
    return null;
}

// The twin's timing when none is kept with the setup, from how often the readings come (`spacing`, seconds; 0 when not known): a
// move about every twenty readings, but at least once a second and at most every ten minutes, a whole number of time steps; a
// window of six moves, and a forecast as long. Readings a minute apart give an hour's window moving every ten minutes; a motor read
// every 50 ms a six-second window moving every second. The drift is judged over `trendSpan`: an hour, or thirty of these moves when
// that is shorter (half a minute for the motor), whatever time between moves is then chosen (docs/connectingADataSource.md, "Drift").
export function defaultTiming({ spacing = 0, timeStep }) {
    const longest = 600;
    let stride = positive(spacing) ? Math.min(longest, Math.max(1, 20 * spacing)) : longest;
    // A round number: 1, 2 or 5 times a power of ten, or whole minutes above one.
    if (stride < longest) {
        const power = 10 ** Math.floor(Math.log10(stride));
        stride = (stride >= 60 ? [60, 120, 300, 600] : [1, 2, 5, 10].map((step) => step * power)).find((round) => round >= stride - 1e-9);
    }
    if (positive(timeStep)) stride = Math.max(1, Math.ceil(stride / timeStep - 1e-9)) * timeStep;
    return { window: 6 * stride, stride, horizon: 6 * stride, trendSpan: defaultTrendSpan(stride) };
}

// The drift warning a twin runs with, in the first measured signal's unit an hour: the one kept, or one kept a move from before at the
// time between moves it runs with, or the default for the span the drift is judged over (`tolerance` the signal's).
export function alertRateOf(live, tolerance) {
    if (finite(live.alertRate) && live.alertRate >= 0) return live.alertRate;
    if (finite(live.alert) && live.alert >= 0) return live.alert * 3600 / live.stride;
    return defaultAlertRate(live.trendSpan) * tolerance;
}

// The span the drift is judged over for a default time between moves: an hour, or thirty moves when that is shorter.
export function defaultTrendSpan(stride) {
    return Math.min(3600, 30 * stride);
}

// The drift warning by default, as a multiple of the tolerance an hour: one and a half tolerances over the span the drift is judged
// over, which for an hour's span and ten-minute moves is the quarter of the tolerance a move it used to be.
export function defaultAlertRate(trendSpan) {
    return 1.5 * 3600 / trendSpan;
}

// The usual time between readings: the median gap between those at the given times (in order), 0 with fewer than two.
export function medianGap(times) {
    const gaps = times.slice(1).map((time, index) => time - times[index]).filter((gap) => gap > 0).sort((a, b) => a - b);
    return gaps.length ? gaps[Math.floor(gaps.length / 2)] : 0;
}

// The step the model's own runs take (its active run configuration's), or null when it has none.
export function modelTimeStep(document) {
    const configuration = (document?.runConfigurations ?? []).find((item) => item.id === document.activeRunConfigurationId) ?? document?.runConfigurations?.[0];
    return Number(configuration?.globalTimeStep) > 0 ? Number(configuration.globalTimeStep) : null;
}

// Readings a twin following a live source waits for, from any one measured signal, before it chooses timing from their spacing.
export const readingsForTiming = 6;

// Timing chosen from a live source's first readings (src/liveTwinHost.mjs): `readings` { signal: [times] } of the measured signals so
// far. Null until one of them has enough readings; then the timing, with the time step shortened to the spacing when `step` is to
// follow it too (as a log's does: a model is not stepped more coarsely than its data comes).
export function timingFromReadings(readings, { timeStep, step = false }) {
    const spacings = Object.values(readings).filter((times) => times.length >= readingsForTiming).map(medianGap).filter((gap) => gap > 0);
    if (!spacings.length) return null;
    // To three figures: a live source's times are its clock's, which jitter (50 ms comes as 0.04999995 s).
    const spacing = Number(Math.min(...spacings).toPrecision(3));
    const chosenStep = step ? Math.min(timeStep, spacing) : timeStep;
    return { ...defaultTiming({ spacing, timeStep: chosenStep }), timeStep: chosenStep, spacing };
}
