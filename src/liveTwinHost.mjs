/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Runs live twins for the app (docs/proposals/digitalTwinConnections.md): the main process holds one per window, and the window sees
// only the events. A live twin is a WindowSession (src/windowSession.mjs) fed from one of these sources:
//
//   { kind: 'file', path }               a data log followed while a logger writes it (src/dataLogFollower.mjs)
//   { kind: 'recording', content, speed } a finished log played back as if it were arriving, `speed` model seconds a wall second
//                                         (Infinity for as fast as it can go)
//   { kind: 'mqtt', url, signals, recordTo } topics on an MQTT broker, each a signal (src/mqttSource.mjs); since a broker keeps no
//                                         history, what arrives is also written to a data log at `recordTo`, to replay later
//   { kind: 'opcua', url, signals, security, pkiFolder, trustServer, recordTo }  tags on an OPC UA server (src/opcuaSource.mjs),
//                                         recorded the same way
//   { kind: 'push', hub, signals, recordTo } readings a lab's own script sends to Konjugate's push service (src/pushSource.mjs,
//                                         docs/proposals/pushService.md), from the service's PushHub, recorded the same way
//
// Events, each { type, ... }: 'cycle' with what a cycle found and the session's figures, 'ended' when a recording has been played
// through or the twin was stopped, 'error' with the reason it stopped. A detached sandbox is reached through the same host.

import { readDataLog } from './dataLog.mjs';
import { LoggerCsvReader, readLoggerCsv } from './loggerCsv.mjs';
import { followDataLog } from './dataLogFollower.mjs';
import { DataLogWriter } from './dataLogWriter.mjs';
import { deviceLabel as bacnetLabel, followBacnet } from './bacnetSource.mjs';
import { deviceLabel, followModbus } from './modbusSource.mjs';
import { followMqtt } from './mqttSource.mjs';
import { followOpcUa } from './opcuaSource.mjs';
import { followPush } from './pushSource.mjs';
import { TwinRecord } from './twinRecord.mjs';
import { defaultAlertRate, timingFromReadings } from './twinSetup.mjs';
import { WindowSession } from './windowSession.mjs';
import { LocalizedError, localizedMessage, t } from './i18n.mjs';

// What a window needs of a cycle, kept small: the jumps, the comparison in the window, the forecast and the trend.
// A series cut down to at most `most` points, its first and last kept: enough to draw, light enough to send at every move.
export function thinned(series, most = 80) {
    if (series.length <= most) return series;
    const step = (series.length - 1) / (most - 1);
    return Array.from({ length: most }, (_, index) => series[Math.round(index * step)]);
}

// An input's readings where its value changes (what was done, and when), each step's first reading kept; at most `most` of them.
export function inputChanges(readings, most = 400) {
    const changes = readings.filter((reading, index) => index === 0 || reading.value !== readings[index - 1].value);
    return thinned(changes, most);
}

// `shown`: the states followed, of those the cycle has (it has those the twin needs for itself as well); all of them when not given.
// `detailed`: the measured signals drawn as strips (docs/proposals/twinFollowedStates.md, "Where the data lives"), or null for all. Of the
// others only the readings are sent, which the Overview's rows need; not the model's values over the window, nor the forecast, which a
// strip opened later reads from the twin's record (the model's line) and from the next move (its forecast). A room of two hundred
// signals on its Overview sends a fraction of a move's megabytes.
export function cycleEvent(cycle, stats, shown = null, detailed = null) {
    const window = detailed ? Object.fromEntries(Object.entries(cycle.window ?? {}).map(([signal, rows]) => [signal, detailed.has(signal) ? rows : rows.map(({ time, measured }) => ({ time, measured }))])) : cycle.window;
    const forecast = detailed ? Object.fromEntries(Object.entries(cycle.forecast ?? {}).filter(([signal]) => detailed.has(signal))) : cycle.forecast;
    return {
        type: 'cycle',
        cycle: {
            index: cycle.index, anchor: cycle.anchor, now: cycle.now, jumps: cycle.jumps, window, forecast, trend: cycle.trend, trends: cycle.trends, wallSeconds: cycle.wallSeconds,
            corrections: cycle.corrections, observed: cycle.observed, unobserved: cycle.unobserved, refit: cycle.refit ?? null, estimate: cycle.estimate ?? null, runaway: cycle.runaway ?? [],
            // What the forecast assumed of each input past now, thinned, and how each choice has done against what arrived.
            projections: Object.fromEntries(Object.entries(cycle.projections ?? {}).map(([signal, projection]) => [signal, { ...projection, samples: thinned(projection.samples, 400) }])),
            inputScores: cycle.inputScores ?? {},
            // With the estimator, how far each input was moved for its members (how far its forecasts have been off).
            inputSpreads: cycle.inputSpreads ?? {}, inputCorrections: cycle.inputCorrections ?? [],
            // Each input's last reading up to now, for a sandbox to start its controls from.
            inputs: Object.fromEntries(Object.entries(cycle.inputs).map(([signal, readings]) => [signal, readings.at(-1)?.value ?? null])),
            // What was done over the move's window, for the control room's timeline of the inputs.
            inputChanges: Object.fromEntries(Object.entries(cycle.inputs).map(([signal, readings]) => [signal, inputChanges(readings.filter((reading) => reading.time >= cycle.anchor - 1e-9))])),
            // What the twin infers of the states no sensor measures: each one's course from the anchor to the horizon, thinned, the
            // window and the forecast each on its own so the value at now is sent exactly, not read between two points either side of a
            // step.
            inferred: Object.fromEntries(Object.entries(cycle.inferred ?? {}).filter(([stateId]) => !shown || shown.has(Number(stateId))).map(([stateId, series]) => [stateId, [
                ...thinned(series.filter((point) => point.time <= cycle.now + 1e-9), 50),
                ...thinned(series.filter((point) => point.time > cycle.now + 1e-9), 30)
            ]]))
        },
        stats
    };
}

// Plays a finished log's observations as if they were arriving: those whose time has come, every tick.
// `logger`: the settings for reading another logger's file (src/loggerCsv.mjs), when it is not a Konjugate data log.
export function playRecording(content, speed, { onHeader, onObservations, onEnd, tickMilliseconds = 50, now = () => performance.now(), logger = null }) {
    const { header, observations } = logger ? readLoggerCsv(content, logger) : readDataLog(content);
    onHeader(header);
    const ordered = [...observations].sort((a, b) => a.time - b.time);
    if (!ordered.length) {
        onEnd();
        return { stop() {} };
    }
    const first = ordered[0].time;
    const started = now();
    let next = 0;
    let timer = null;
    let stopped = false;
    const tick = () => {
        if (stopped) return;
        const reached = Number.isFinite(speed) ? first + ((now() - started) / 1000) * speed : Infinity;
        let end = next;
        while (end < ordered.length && ordered[end].time <= reached) end += 1;
        if (end > next) {
            onObservations(ordered.slice(next, end));
            next = end;
        }
        if (next >= ordered.length) {
            stopped = true;
            onEnd();
            return;
        }
        timer = setTimeout(tick, tickMilliseconds);
    };
    tick();
    return {
        stop() {
            stopped = true;
            if (timer) clearTimeout(timer);
        }
    };
}

export class LiveTwin {
    #session = null;
    #source = null;
    #sandbox = null;
    #detailed = null;
    #recording = null;
    #listener;
    // Events said while the twin is still being made (a recording's or a file's header is read at once, and a setup the session refuses
    // fails the twin there and then), held until it is made: by then the caller holds the twin (src/main.mjs names it in its listener)
    // and can tell it apart and stop it. null once they are sent.
    #early = [];
    #stopped = false;

    // settings: { document, mapping, window, stride, horizon, trendSpan, timeStep, tolerances, alertAt, corrections, conversions }; source as
    // above. `timingFromReadings` { step }: the timing is not known yet (a live source's readings come at a pace nothing has said), so
    // the twin waits for its first few readings and chooses the window, the time between moves and the forecast from their spacing,
    // and with `step` the time step too (src/twinSetup.mjs, timingFromReadings); it says what it chose with a 'timing' event. conversions: { signal: { scale, offset, unit } }, a mapping's unit conversions (docs/proposals/controlRoom.md), applied to
    // each reading as it reaches the twin, so the twin works in the model's units; a recording keeps what the source sent.
    // recording: { base, cache } for the twin's record (src/twinRecord.mjs), left out for none.
    constructor(settings, source, engineOptions, onEvent, recording = null) {
        this.settings = settings;
        this.engineOptions = engineOptions;
        this.#listener = onEvent;
        const conversions = settings.conversions ?? {};
        const converting = Object.keys(conversions).length > 0;
        let header = null;
        const begin = (timing) => {
            this.record = recording ? new TwinRecord({
                ...recording, signals: (settings.mapping ?? []).map(({ signal }) => signal),
                onFailure: (message) => this.#onEvent({ type: 'note', message: t('liveTwin.recordEnded', { reason: message }) })
            }) : null;
            this.#session = new WindowSession({
                record: this.record,
                // Data that arrives in real time is kept up with; a recording played as fast as it can go gets every move.
                // Only the latest move is looked into here (what each move made is sent to the window as it is made).
                // What is let go of is in its record; a recording plays at its own pace, and readings that come late are judged by it.
                detailedMoves: 2, keepMoves: 500, arrivalSpeed: Number.isFinite(source.speed) ? source.speed : 1, ...settings, ...timing, header, engineOptions, keepUp: settings.keepUp ?? (source.kind !== 'recording' || Number.isFinite(source.speed ?? Infinity)),
                onCycle: (cycle) => { this.#onEvent(cycleEvent(cycle, this.#session.stats(), new Set(this.#session.followedStateIds), this.#detailed)); },
                // A move that fails (the engine refused a command, or stopped) stops the twin and says why, as soon as it happens.
                onFailure: (error) => this.#fail(error)
            });
        };
        const onHeader = (given) => {
            header = converting
                ? { ...given, signals: given.signals.map((signal) => (conversions[signal.name]?.unit !== undefined ? { ...signal, unit: conversions[signal.name].unit } : signal)) }
                : given;
            // A setup the session refuses (one kept from before a check was made, say) stops the twin and says why, rather than
            // escaping from the source's callback.
            try {
                if (!settings.timingFromReadings) begin({});
            } catch (error) {
                this.#fail(error);
            }
        };
        // Readings held while the timing waits on them, and the times of each measured signal's good ones.
        let held = [];
        const outputs = new Set((settings.mapping ?? []).filter((entry) => entry.role === 'output').map((entry) => entry.signal));
        const times = Object.fromEntries([...outputs].map((signal) => [signal, []]));
        const onObservations = (observations) => {
            // A source can hand on readings in the same breath as it is stopped (a recording's first tick, from inside its start).
            if (this.#stopped) return;
            try {
                const converted = converting ? observations.map((observation) => {
                    const conversion = conversions[observation.signal];
                    return conversion ? { ...observation, value: observation.value * conversion.scale + conversion.offset } : observation;
                }) : observations;
                if (this.#session || !settings.timingFromReadings) {
                    this.#session?.push(converted);
                    return;
                }
                held.push(...converted);
                for (const observation of converted) if (outputs.has(observation.signal) && observation.quality !== 'bad') times[observation.signal].push(observation.time);
                for (const list of Object.values(times)) list.sort((a, b) => a - b);
                const timing = timingFromReadings(times, { timeStep: settings.timeStep, step: settings.timingFromReadings.step === true });
                if (!timing || !header) return;
                const { spacing, trendSpan, ...chosen } = timing;
                // The span the drift is judged over follows the readings too unless one is kept, and so does the warning when it is the
                // default for that span, or one kept a move from before (the same rate at the time between moves now chosen).
                const asked = settings.timingFromReadings;
                const span = asked.trendSpan === true || settings.trendSpan === undefined ? trendSpan : settings.trendSpan;
                const alertAt = asked.alertDefault ? defaultAlertRate(span) : asked.alertPerMove !== undefined ? (asked.alertPerMove > 0 ? asked.alertPerMove * 3600 / chosen.stride : null) : settings.alertAt ?? null;
                begin({ ...chosen, trendSpan: span, alertAt });
                this.#onEvent({ type: 'timing', ...chosen, trendSpan: span, alertAt, spacing });
                this.#session.push(held);
                held = [];
            } catch (error) {
                this.#fail(error);
            }
        };
        if (!['file', 'recording', 'mqtt', 'opcua', 'modbus', 'bacnet', 'push'].includes(source.kind)) {
            throw new LocalizedError('liveTwin.sourceKinds');
        }
        if (['mqtt', 'opcua', 'modbus', 'bacnet', 'push'].includes(source.kind)) this.recordedTo = source.recordTo ?? null;
        this.#startSource(source, { onHeader, onObservations });
        // Stopped while its source was starting (its header refused, read before the source was handed back): that source is stopped too.
        if (this.#stopped) Promise.resolve(this.#source?.stop()).catch(() => {});
        // What was said while the twin was being made reaches its caller now, in order, once the caller holds it.
        queueMicrotask(() => {
            const early = this.#early;
            this.#early = null;
            for (const event of early) this.#listener(event);
        });
    }

    #startSource(source, { onHeader, onObservations }) {
        if (source.kind === 'file') {
            this.#source = followDataLog(source.path, { onHeader, onObservations, onError: (error) => this.#fail(error), ...(source.logger ? { reader: new LoggerCsvReader(source.logger) } : {}) });
        } else if (source.kind === 'recording') {
            this.#source = playRecording(source.content, source.speed ?? Infinity, {
                onHeader, onObservations, logger: source.logger ?? null,
                onEnd: () => {
                    this.#session?.end().then(() => { if (!this.#stopped) this.#onEvent({ type: 'ended', stats: this.#session.stats(), reason: 'played' }); })
                        .catch((error) => this.#fail(error));
                }
            });
        } else if (['mqtt', 'opcua', 'modbus', 'bacnet', 'push'].includes(source.kind)) {
            // A broker, an OPC UA server, a Modbus or BACnet device and the push service keep no history: what arrives is also written to a data
            // log, to replay later.
            let recording = null;
            const follow = {
                mqtt: followMqtt, opcua: followOpcUa, push: (_url, options) => followPush(source.hub, options),
                modbus: (_url, options) => followModbus(source.device, { ...options, map: source.map, interval: source.interval }),
                bacnet: (_url, options) => followBacnet(source.device, { ...options, ...(source.interval ? { interval: source.interval } : {}), ...(source.cov ? { cov: source.cov } : {}) })
            }[source.kind];
            const label = { mqtt: `MQTT ${source.url}`, opcua: `OPC UA ${source.url}`, modbus: source.device ? `Modbus ${deviceLabel(source.device)}` : '', bacnet: source.device ? `BACnet ${bacnetLabel(source.device)}` : '', push: t('liveTwin.source.pushService') }[source.kind]; // i18n-ignore: a protocol's name and its address
            // A device demonstration's clock (src/twinDemoDevices.mjs): its readings timed as its device plays them, at its pace.
            const clock = source.clock && Number.isFinite(source.clock.speed) ? source.clock : null;
            this.#source = follow(source.url, {
                signals: source.signals, options: source.options, security: source.security, pkiFolder: source.pkiFolder, trustServer: source.trustServer,
                ...(clock ? { now: () => clock.start + (Date.now() - clock.realStart) * clock.speed } : {}),
                // What a polled source has to say while it runs (a device stopped answering, and answers again): the twin's events.
                onNote: (message) => { if (!this.#stopped) this.#onEvent({ type: 'note', message }); },
                // The TLS an encrypted broker agreed: the control room shows the connection's protection with it.
                onTls: (tls) => { if (!this.#stopped) this.#onEvent({ type: 'tls', tls }); },
                onHeader: (header) => {
                    onHeader(header);
                    if (source.recordTo) {
                        recording = DataLogWriter.create(source.recordTo, { source: label, epoch: header.epoch, signals: header.signals }).catch((error) => { this.#fail(error); return null; });
                        this.#recording = recording;
                    }
                },
                onObservations: (observations) => {
                    recording?.then((writer) => writer?.append(observations)).catch((error) => this.#fail(error));
                    onObservations(observations);
                },
                onError: (error) => this.#fail(error)
            });
            this.recordedTo = source.recordTo ?? null;
            // A polled device keeps no clock: its readings are timed when they were asked for, which the twin says, with the traffic. A
            // demonstration's interval is said in its own clock's time.
            if (source.kind === 'modbus' && Number.isFinite(this.#source.requestsPerMinute)) {
                this.#onEvent({ type: 'note', message: t('liveTwin.modbusTiming', { seconds: String(Math.round((source.interval ?? 1000) * (clock?.speed ?? 1)) / 1000), requests: this.#source.requestsPerMinute }) });
            }
            if (source.kind === 'bacnet') this.#onEvent({ type: 'note', message: t('liveTwin.bacnetTiming', { seconds: String(Math.round(this.#source.interval * (clock?.speed ?? 1)) / 1000) }) });
            if (clock && clock.speed !== 1) this.#onEvent({ type: 'note', message: t('liveTwin.demoClock', { speed: String(clock.speed) }) });
            // What an OPC UA server granted: the limit on how fast a change can be seen, said once the server has answered.
            this.#source.sampling?.then((intervals) => {
                const slowest = Math.max(...Object.values(intervals).filter((interval) => interval > 0));
                if (!this.#stopped && Number.isFinite(slowest)) {
                    this.#onEvent({ type: 'note', message: t('liveTwin.serverSampling', { interval: String(slowest) }) });
                }
            });
        }
    }

    // The twin's record, kept to be read after the twin has stopped, until whoever started it closes it.
    record = null;

    get session() { return this.#session; }

    #onEvent(event) {
        if (this.#early) this.#early.push(event);
        else this.#listener(event);
    }

    // The twin stops and says why. It is stopped whatever saying it does (a listener that throws must not leave the source and the
    // engine running).
    #fail(error) {
        if (this.#stopped) return;
        try {
            this.#onEvent({ type: 'error', message: localizedMessage(error) });
        } finally {
            this.stop().catch(() => {});
        }
    }

    // `quiet`: without saying so, for one that has ended already and is let go of as another takes its place: its window would take what it
    // said for the new one's.
    async stop({ quiet = false } = {}) {
        if (this.#stopped) return;
        this.#stopped = true;
        try {
            await this.#source?.stop();
        } catch {
            // a source that fails while stopping has nothing more to say
        }
        await this.closeSandbox();
        const writer = await this.#recording;
        await writer?.close().catch(() => {});
        const stats = this.#session?.stats() ?? null;
        await this.#session?.close();
        // Readings that came after a later one (a source sending what it buffered) reached the twin, but a log's rows only go
        // forward, so the recording could not hold them: said, not lost in silence.
        if (!quiet) this.#onEvent({ type: 'ended', stats, reason: 'stopped', recordedTo: this.recordedTo ?? null, recordingLate: writer?.late ?? 0 });
    }

    // A refit over the latest window (src/windowSession.mjs, refitPlan): the plan for the engine's fit, which the window runs.
    refitPlan() {
        if (!this.#session) throw new LocalizedError('liveTwin.notStarted');
        const { document, csv, anchor, now, cycle, tunable } = this.#session.refitPlan();
        return { document, csv, anchor, now, cycle, tunable };
    }

    // What the fit found, for the twin to run on from the move the refit was planned on.
    async applyRefit(values, cycle) {
        if (!this.#session) throw new LocalizedError('liveTwin.notStarted');
        // When the twin takes the new values: where its record starts with them.
        return this.#session.applyRefit({ values, cycle });
    }

    // A changed model, applied from the latest move (src/windowSession.mjs, applyModel): what was carried across, added, removed.
    async applyModel(document) {
        if (!this.#session) throw new LocalizedError('liveTwin.notStarted');
        return this.#session.applyModel(document);
    }

    // What came later than is applied, applied with the next move all the same; false when there is nothing.
    applyLate() {
        return this.#session?.applyLateReadings() ?? false;
    }

    // What is followed besides the measured states, changed while the twin runs (src/windowSession.mjs, setFollow): the ids followed,
    // and the past of each, a point a move, so that one followed only now is drawn from before (docs/proposals/twinFollowedStates.md,
    // "Follow more here").
    async setFollow(follow) {
        if (!this.#session) throw new LocalizedError('liveTwin.notStarted');
        const followed = await this.#session.setFollow(follow);
        return { followed, past: this.#session.pastOf(followed) };
    }

    // The measured signals drawn as strips, whose moves are sent whole (cycleEvent); null for all of them.
    setDetailed(signals) {
        this.#detailed = Array.isArray(signals) ? new Set(signals.map(String)) : null;
        return true;
    }

    // The warning changed while the twin runs: a multiple of the first measured signal's tolerance, or null for none.
    setAlert(alertAt) {
        if (!this.#session) throw new LocalizedError('liveTwin.notStarted');
        this.#session.setAlert(alertAt);
        return true;
    }

    // A sandbox from the last cycle's now; one at a time.
    async detach() {
        if (!this.#session) throw new LocalizedError('liveTwin.notStarted');
        await this.closeSandbox();
        this.#sandbox = await this.#session.detach();
        return { time: this.#sandbox.time, inputs: this.#session.inputs.map((entry) => entry.signal), startInputs: this.#sandbox.startInputs };
    }

    async sandboxSetInput(signal, value) {
        if (!this.#sandbox) throw new LocalizedError('liveTwin.noSandbox');
        await this.#sandbox.setInput(signal, value);
        return { time: this.#sandbox.time };
    }

    async sandboxRunFor(seconds) {
        if (!this.#sandbox) throw new LocalizedError('liveTwin.noSandbox');
        const series = await this.#sandbox.runFor(seconds);
        return { time: this.#sandbox.time, series, tried: this.#sandbox.tried };
    }

    // Ends the sandbox and returns what was tried in it, for a draft scenario; nothing of it reaches the live twin.
    async closeSandbox() {
        if (!this.#sandbox) return null;
        const sandbox = this.#sandbox;
        this.#sandbox = null;
        const tried = sandbox.tried;
        await sandbox.close();
        return { tried };
    }
}
