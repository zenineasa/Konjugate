/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The comparison window kept by a long-lived engine session (docs/proposals/predictionActualWindow.md and
// docs/proposals/liveEngineSession.md): fed the observations of a data log as they arrive, it repeats the default cycle every
// time the data has advanced by a stride S:
//
//   1. at the new anchor (now minus the window W), compare the model's prediction with the measurement there: the jump;
//   2. go back to the checkpoint at the anchor, set each measured state to its measurement, keep the model's own value elsewhere;
//   3. run the window to now on the inputs that were really applied, and compare with what was measured;
//   4. at now, set each measured state toward its latest reading as at the anchor, and run on to the horizon H from there for the
//      forecast, with the inputs held at their last value: the forecast starts where the system is, not where the window's run,
//      corrected only at its anchor, has drifted to by now.
//
// One cycle is one batch of commands to one engine process that stays running, so a cycle costs no start-up. Log times are counted
// from the log's first reading, which is time 0 of the session. Each cycle sees only the readings up to its own now, so what a
// cycle computes depends on the data and not on when it arrived, and a cycle can be checked on its own with a fresh run
// (freshRunFor). If the engine dies, a new one is given the last logged state and the cycles go on as if nothing happened.
//
// Detaching (detach) starts a separate engine, a sandbox, from the live state at the last cycle's now: whatever is tried there
// reaches neither the live session nor its record.

import { EngineSession, EngineSessionError } from './engineSession.mjs';
import { followableStates, forecastChoices, heldAt, pastChoices, projectInput, projectionError } from './inputForecast.mjs';
import { followedStateIds, statesWithoutSensor, timingProblem } from './twinSetup.mjs';
import { interpolate, ReplayError } from './dataLogReplay.mjs';
import { fitPlanFromLog } from './dataLogFit.mjs';
import { countBefore, countUpTo, ReadingSeries } from './readingSeries.mjs';
import { analyse, ensembleStatistics, explainedShareTogether, initialEnsemble, perturb, quantile, readingNoise, seededNormal } from './stateEstimator.mjs';

// The middle of values in order.
const middleOf = (sorted) => {
    if (!sorted.length) return 0;
    const middle = sorted.length >> 1;
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
// How many of `sorted` (smallest first) are smaller than a value.
const countSmaller = (sorted, value) => {
    let low = 0;
    let high = sorted.length;
    while (low < high) {
        const middle = (low + high) >> 1;
        if (sorted[middle] < value) low = middle + 1;
        else high = middle;
    }
    return low;
};
const base64 = (bytes) => Buffer.from(bytes).toString('base64');

// The straight line through (x, y) points, as its slope, and the spread of the points about it.
function fitLine(points) {
    const n = points.length;
    const meanX = points.reduce((sum, [x]) => sum + x, 0) / n;
    const meanY = points.reduce((sum, [, y]) => sum + y, 0) / n;
    const sxx = points.reduce((sum, [x]) => sum + (x - meanX) ** 2, 0);
    const slope = sxx > 0 ? points.reduce((sum, [x, y]) => sum + (x - meanX) * (y - meanY), 0) / sxx : 0;
    const residual = n > 2 ? Math.sqrt(points.reduce((sum, [x, y]) => sum + (y - meanY - slope * (x - meanX)) ** 2, 0) / (n - 2)) : 0;
    return { slope, mean: meanY, residual, standardErrorOfSlope: sxx > 0 && n > 2 ? residual / Math.sqrt(sxx) : Infinity };
}

// Readings from before what is held, kept until they are applied, and how far back the inputs' forecasts look.
const mostVeryLate = 10000;
const dayLong = 86400;

// What is left of points about the parabola that fits them best (with five or more; else about the line): a drift that grows bends
// the jumps it makes, and what is left about a line would count the bend as scatter.
function detrended(points) {
    const n = points.length;
    const meanX = points.reduce((sum, [x]) => sum + x, 0) / n;
    if (n < 5) {
        const line = fitLine(points);
        return points.map(([x, y]) => y - line.mean - line.slope * (x - meanX));
    }
    const sums = [0, 0, 0, 0, 0];
    const right = [0, 0, 0];
    for (const [x, y] of points) {
        const u = x - meanX;
        for (let power = 0; power <= 4; power += 1) sums[power] += u ** power;
        for (let power = 0; power <= 2; power += 1) right[power] += y * u ** power;
    }
    const matrix = [[sums[0], sums[1], sums[2]], [sums[1], sums[2], sums[3]], [sums[2], sums[3], sums[4]]];
    const det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    const whole = det(matrix);
    if (!(Math.abs(whole) > 0)) return points.map(() => 0);
    const [c0, c1, c2] = [0, 1, 2].map((column) => det(matrix.map((row, index) => row.map((value, at) => (at === column ? right[index] : value)))) / whole);
    return points.map(([x, y]) => y - c0 - c1 * (x - meanX) - c2 * (x - meanX) ** 2);
}

export class WindowSession {
    #engine = null;
    #queue = Promise.resolve();
    #readings = new Map(); // signal -> ReadingSeries, times counted from the first reading
    #touched = new Map(); // input signal -> times at or before the last sent at which a reading came since: what may no longer be as sent
    #origin = null;
    #latest = -Infinity;
    #nextCycle = 0;
    #sent = new Map(); // parameterId -> the input readings this engine was given, in time order, as they were when it was given them
    #rebase = null; // the state a refit or a model change restarted the twin from, and how many moves had been made by then
    #recoveries = 0;
    #skipped = 0;
    #passedOver = 0; // moves passed over before the first, in data that was already there when the twin started
    #ended = false;
    #closed = false;
    #failure = null;
    #refit = null; // what was last applied by a refit, to be recorded on the next move
    #restartFrom = null; // the state a refit restarted the twin from, for a restart before the next move
    #ensemble = null; // the estimator's members at the last move's anchor: { anchor, members }, each member in stateIds order
    #noise = {}; // signal -> the standard deviation of an estimated signal's readings
    #drift = []; // per state position: how far the model may drift from the truth in an hour, beyond what it says
    #normal = null;
    #memberProjections = null; // the move's projections, with their parameters and limits, for the estimator's members
    #inputNormal = null; // draws for the inputs' uncertainty in the members' forecasts, apart from the estimator's own, so turning it on or off changes nothing else
    #aheadNormal = null; // draws of the readings' noise for the bands forecast ahead, apart from the estimator's own, so judging them changes nothing else
    #forecastsAhead = []; // { now, bands: { signal: { lows, highs } } }: the readings each move expected ahead of its now, until its horizon has passed
    #pendingProjections = []; // { now, horizon, inputs: { signal: { last, choices: { choice: samples } } } }, scored once their horizon has passed
    #scores = {}; // signal -> choice -> { squares, count }: how each choice's projections did against what then arrived
    #recentJumps = {}; // signal -> the last moves' jumps, [{ anchor, jump }], which its trend is read from
    #wallTimes = []; // how long each move took, shortest first
    #wallTotal = 0;
    // Every move made. The last `detailedMoves` are whole; of an older one only what running again from it needs is kept (its place, the
    // state it started from, what it applied), so a twin that runs for days does not hold every series it ever computed.
    cycles = [];
    // With a record, only the last `keepMoves` of them, and the readings those need: what came before is in the record, and is brought back
    // (#recall) when a reading comes late enough to need it. How many moves were let go of; the readings that came from before what is held;
    // the earliest change not applied, for being later than is applied (`late`); and whether it is to be applied all the same.
    #letGo = 0;
    #heldFrom = new Map(); // signal -> the time its readings are held from
    #veryLate = [];
    #broughtBack = new Map(); // signal -> the earliest reading that was said not to be applied and now is: the record had it when its time was brought back
    #declined = null;
    #applyLate = false;

    // document: the model; header and mapping: the log's description and how its signals map to the model (as replay maps them);
    // window, stride, horizon, timeStep in seconds; tolerances: { signal: tolerance } for the comparison; engineOptions: how to find
    // the engine. onCycle(cycle, index) is awaited after each cycle; onFailure(error) is called once, as soon as a move fails (the
    // engine refused a command, or stopped), and no move is made after it. trendSpan: how much of the data's time, in seconds, the
    // jumps' trend is read over (an hour by default; at least three moves whatever it is), so the same drift is judged the same way
    // whatever the time between moves; alertAt: how fast the model may drift, as a multiple of the tolerance an hour, before the alarm
    // is raised, or null for no alarm. keepUp: when the data
    // is arriving in real time and the twin falls `maxBehind` strides or more behind it, skip to the newest anchor instead of
    // working through the backlog (the first rung of the window document's degrade ladder: a longer stride, said so in stats()).
    // corrections: { signal: { gain } } (docs/proposals/predictionActualWindow.md, "Other ways to bring the model back in step"): at
    // each move the measured state at the anchor is set to the prediction plus `gain` times the gap to the measurement. 1 (the
    // default) resets it to the measurement; 0 corrects nothing, and the model runs on unaided from the first move (the hold policy,
    // to see how long it stays right on its own); between, it is nudged part of the way, which is gentler on noisy readings and on a
    // state a sudden change would put out of balance with the rest. A state the model computes from others is compared, never set.
    // A correction may instead be { estimate: true, noise } (docs/proposals/stateEstimator.md): the signal's readings, with that
    // noise (a standard deviation; by default read from the readings' own scatter), go to an ensemble Kalman filter, which moves
    // every state that moves with it, measured or not. estimator: { members (32), seed (1), drift: { stateId: how far the model
    // may drift from the truth in an hour, beyond what it says (an estimated measured state: as far over a stride as its readings'
    // noise; any other: 1% of its value at the first move) }, spread: { stateId:
    // how unsure its value is at the first move (10% of it; an estimated measured state, its reading's noise) }, parameters: [the ids
    // of tunable parameters to estimate with the states, as a slowly changing quantity found from the readings: a heat loss that
    // grows, say] }. A parameter estimated is made live in this twin's copy of the model, within its tuning bounds, so each member can
    // run with its own value; its drift defaults to 20% of its value an hour, its spread at the first move to 10% of it.
    // inputForecasts: { signal: { choice, span, damping, period, plan, state } }, how each input is carried past now in the forecast
    // (src/inputForecast.mjs; held at its last reading when not given). The span an average or a trend is read over defaults to the
    // window, the damping to the horizon, the period to a day; `plan` is a plan's programme, by the clock (the source's header gives
    // its epoch); `state` the id of the state the input follows past now with 'model', a controller in the model, which the forecast
    // starts from the input's last reading. With the estimator, each member forecasts with each input moved by a draw of how far its
    // forecasts have been off (its score), so the band takes in what the inputs may do (`estimator.inputUncertainty`, on by default).
    // follow: the ids of the states without a sensor to report and show (src/twinSetup.mjs, followedStateIds); not given, all of them up to
    // followThreshold, and none past it. Changed while running with setFollow.
    constructor({ document, follow, header, mapping, window, stride, horizon, timeStep, tolerances = {}, engineOptions, onCycle = null, onFailure = null, trendSpan = 3600, alertAt = null, keepUp = false, maxBehind = 3, corrections = {}, estimator = {}, inputForecasts = {}, detailedMoves = Infinity, record = null, keepMoves = Infinity, late = {}, arrivalSpeed = 1 }) {
        const timing = timingProblem({ window, stride, horizon, timeStep });
        if (timing) throw new Error(timing);
        if (!(trendSpan > 0)) throw new Error('The drift is judged over a span of time longer than nothing.');
        this.document = document;
        this.header = header;
        this.mapping = mapping;
        this.inputs = mapping.filter((entry) => entry.role === 'input' && entry.parameterId !== null);
        this.outputs = mapping.filter((entry) => entry.role === 'output' && entry.stateId !== null);
        if (!this.outputs.length) throw new Error('Map at least one measured signal to a state, so there is something to compare.');
        for (const [signal, correction] of Object.entries(corrections)) {
            if (correction?.estimate) {
                if (correction.noise !== undefined && correction.noise !== null && !(correction.noise > 0)) throw new Error(`The noise of ${signal}'s readings is a positive standard deviation.`);
                continue;
            }
            if (!(correction?.gain >= 0 && correction.gain <= 1)) throw new Error(`The correction for ${signal} is a gain from 0 (none) to 1 (reset to the measurement), or an estimate.`);
        }
        const members = estimator.members ?? 32;
        if (!(Number.isInteger(members) && members >= 4 && members <= 1000)) throw new Error('The estimator\'s ensemble has from 4 to 1000 members.');
        this.estimator = { members, seed: estimator.seed ?? 1, drift: estimator.drift ?? {}, spread: estimator.spread ?? {}, parameters: [...new Set(estimator.parameters ?? [])], inputUncertainty: estimator.inputUncertainty !== false };
        for (const [signal, setting] of Object.entries(inputForecasts)) {
            if (!forecastChoices.includes(setting?.choice)) throw new Error(`How ${signal} is carried into the forecast is one of ${forecastChoices.join(', ')}.`);
            if (setting.choice !== 'model') continue;
            // A state it may not follow (one written before the engineer's view offered only those it may) is refused in words, before
            // the engine is asked anything.
            const entry = this.inputs.find((candidate) => candidate.signal === signal);
            const state = entry && followableStates(document, { parameterId: entry.parameterId, measured: this.outputs.map((output) => output.stateId), inputParameters: this.inputs.map((input) => input.parameterId) })
                .find((candidate) => candidate.id === setting.state);
            if (!state) throw new Error(`${signal} follows a state of the model past now: name one that is in it.`);
            if (state.why) throw new Error(`${signal} cannot follow ${state.label} past now: ${state.why}. Choose a controller's output in the input's unit, in the engineer's view.`);
        }
        Object.assign(this, { window, stride, horizon, timeStep, tolerances, engineOptions, onCycle, onFailure, trendSpan, alertAt, keepUp, maxBehind, corrections, inputForecasts, detailedMoves: Math.max(1, detailedMoves), record, keepMoves: Math.max(8, keepMoves), late, arrivalSpeed });
        this.estimated = this.outputs.filter((entry) => corrections[entry.signal]?.estimate);
        this.follow = Array.isArray(follow) ? [...follow] : undefined;
        if (this.estimator.parameters.length && !this.estimated.length) throw new Error('A parameter is estimated from readings: choose "estimate" for at least one measured signal.');
        this.#useModel(document);
        for (const entry of [...this.inputs, ...this.outputs]) this.#readings.set(entry.signal, new ReadingSeries());
    }

    // The model this twin runs: its own copy when parameters are estimated with the states, those made live within their tuning
    // bounds so each member of the ensemble can be given its own value; and the states no sensor measures, reported after the
    // measured ones, so a move says what the twin infers of them.
    #useModel(document) {
        const prepared = this.estimator.parameters.length ? structuredClone(document) : document;
        const estimatedParameters = [];
        const parameters = [
            ...(prepared.sharedParameters ?? []),
            ...prepared.edges.flatMap((edge) => edge.parameters ?? []),
            ...prepared.nodes.flatMap((node) => (node.sourceTerms ?? []).flatMap((term) => term.parameters ?? []))
        ];
        for (const parameterId of this.estimator.parameters) {
            const parameter = parameters.find((candidate) => candidate.id === parameterId);
            if (!parameter) throw new Error(`Parameter ${parameterId} is not in the model.`);
            if (parameter.sharedParameterId) throw new Error(`${parameter.name} takes its value from a shared parameter: estimate that one.`);
            if (!parameter.tuning) throw new Error(`Mark ${parameter.name} tunable, with bounds, to estimate it.`);
            parameter.mode = 'live';
            parameter.control = { minimum: parameter.tuning.minimum, maximum: parameter.tuning.maximum, step: (parameter.tuning.maximum - parameter.tuning.minimum) / 1000 };
            estimatedParameters.push({ parameterId, name: parameter.name, value: parameter.value, bounds: { ...parameter.tuning } });
        }
        this.document = prepared;
        this.estimatedParameters = estimatedParameters;
        this.#chooseReported();
    }

    // What the twin infers (docs/proposals/twinFollowedStates.md, step 4): of the states no sensor measures (and no input sets outright,
    // which are that input again), those followed (`follow`, src/twinSetup.mjs); and the states it needs for itself, those an input
    // follows past now. Only these are reported by the engine; it computes every state either way, so the moves are the same.
    #chooseReported() {
        const candidates = statesWithoutSensor(this.document, { outputs: this.outputs.map((entry) => entry.stateId), inputs: this.inputs.map((entry) => entry.parameterId) });
        this.followedStateIds = followedStateIds(candidates, this.follow);
        const needed = Object.values(this.inputForecasts ?? {}).filter((setting) => setting.choice === 'model' && Number.isSafeInteger(setting.state)).map((setting) => setting.state);
        this.inferredStateIds = [...new Set([...this.followedStateIds, ...needed.filter((stateId) => candidates.includes(stateId))])];
    }

    // What is followed, changed while the twin runs: the engine is started again from the latest move, as after a failure, so the moves
    // after it are those it would have made anyway. Its past is what each move kept of it from then on.
    async setFollow(follow) {
        if (follow !== null && !(Array.isArray(follow) && follow.every((id) => Number.isSafeInteger(id)))) throw new Error('What is followed is a list of state ids, or none chosen.');
        let refused = null;
        this.#queue = this.#queue.then(async () => {
            const before = { follow: this.follow, followedStateIds: this.followedStateIds, inferredStateIds: this.inferredStateIds };
            this.follow = follow === null ? undefined : [...follow];
            this.#chooseReported();
            if (!this.#engine || (before.inferredStateIds.length === this.inferredStateIds.length && before.inferredStateIds.every((id, index) => id === this.inferredStateIds[index]))) return;
            try {
                await this.#restart(this.#nextCycle);
            } catch (error) {
                Object.assign(this, before);
                await this.#restart(this.#nextCycle).catch(() => {});
                throw error;
            }
        }).catch((error) => { refused = error; });
        await this.idle();
        if (refused) throw refused;
        return this.followedStateIds;
    }

    // What states were at the start of each move held (`restored`, which has every state), for a state followed only now: its past, a
    // point a move ({ stateId: [{ time, value }] }), with nothing for a state the engine does not have.
    pastOf(stateIds) {
        const order = this.#engine?.stateIds ?? [];
        const moves = this.cycles.filter((cycle) => cycle.restored?.values?.length === order.length);
        return Object.fromEntries(stateIds.filter((stateId) => order.includes(stateId)).map((stateId) => {
            const position = order.indexOf(stateId);
            return [stateId, moves.map((cycle) => ({ time: cycle.restored.time, value: cycle.restored.values[position] }))];
        }));
    }

    // The warning, changed while the twin runs: from the next move on (how fast the model may drift, a multiple of each measured
    // signal's tolerance an hour, or null).
    setAlert(alertAt) {
        if (alertAt !== null && !(alertAt > 0)) throw new Error('The warning is a positive multiple of the tolerance an hour, or none.');
        this.alertAt = alertAt;
    }

    get engine() { return this.#engine; }

    #engineConfiguration() {
        return {
            globalTimeStep: this.timeStep, outputInterval: this.timeStep, checkpointInterval: this.stride,
            reportedStateIds: [...this.outputs.map((entry) => entry.stateId), ...this.inferredStateIds], execution: { backend: 'serial' }
        };
    }

    async #startEngine() {
        this.#engine = await EngineSession.start(JSON.stringify(this.document), this.#engineConfiguration(), this.engineOptions);
        this.#sent.clear();
        await this.record?.begin(this.#engine, this.#engineConfiguration().reportedStateIds, this.outputs.map((entry) => entry.signal));
        // An engine older than the twin would take an input from the model as held, saying nothing: refused, in words, instead.
        const following = Object.entries(this.inputForecasts).filter(([, setting]) => setting.choice === 'model').map(([signal]) => signal);
        if (following.length && !this.#engine.features?.includes('followState')) {
            await this.#engine.close().catch(() => {});
            this.#engine = null;
            throw new Error(`This engine is older than the twin and cannot hand an input to the model past now (${following.join(', ')}): build the engine again, or choose another way to carry ${following.length === 1 ? 'it' : 'them'} into the forecast.`);
        }
    }

    // Takes observations as they arrive; the cycles they make due are run in order, one after another.
    push(observations) {
        if (this.#closed) throw new Error('The session is closed.');
        if (this.#failure) return;
        for (const observation of observations) {
            const readings = this.#readings.get(observation.signal);
            if (!readings) continue;
            if (this.#origin === null) this.#origin = observation.time;
            const time = observation.time - this.#origin;
            if (time < (this.#heldFrom.get(observation.signal) ?? -Infinity)) {
                // An input's is recorded once it has been taken in, or is said not to be: what is brought back for it is as it was before it.
                if (this.inputs.some((entry) => entry.signal === observation.signal) && this.#veryLate.length < mostVeryLate) this.#veryLate.push({ ...observation, time, said: false });
                else this.record?.add(observation.signal, time, observation.value, observation.quality !== 'bad', true);
                continue;
            }
            const before = this.record ? readings.at(time) : null;
            if (readings.put({ time, value: observation.value, quality: observation.quality, revision: observation.revision })) {
                this.#touch(observation.signal, time);
                this.record?.add(observation.signal, time, observation.value, observation.quality !== 'bad', Boolean(before) && before.quality !== 'bad');
            }
            this.#latest = Math.max(this.#latest, time);
        }
        this.#queue = this.#queue.then(() => this.#runDueCycles()).catch((error) => this.#failed(error));
    }

    // A move failed: the first failure is kept (idle() rejects with it) and said at once, and no move is made after it (each would fail
    // the same way, unseen).
    #failed(error) {
        if (this.#failure) return;
        this.#failure = error;
        try {
            this.onFailure?.(error);
        } catch {
            // Saying it must not fail the session a second time.
        }
    }

    // The time of the latest reading, counted from the first.
    get latestTime() { return this.#latest; }

    // The data is complete (a recording played through, a log finished): the last move, whose now is the last reading's time, is
    // made too. Resolves when every move is made.
    async end() {
        this.#ended = true;
        this.#queue = this.#queue.then(() => this.#runDueCycles()).catch((error) => this.#failed(error));
        return this.idle();
    }

    // Resolves when every cycle the data so far makes due has run; rejects if the session failed.
    async idle() {
        await this.#queue;
        if (this.#failure) throw this.#failure;
    }

    #anchor(index) { return index * this.stride; }

    // A move is due once the data has gone past its now, not merely reached it: several signals' readings for the same instant can
    // arrive one after another (an OPC UA server's tags, separate MQTT topics), and a later reading of any signal is what says all
    // of them up to now are in, each source handing its readings on in time order. When the data has ended, reaching it is enough.
    #due(index) {
        const now = this.#anchor(index) + this.window;
        return this.#ended ? now <= this.#latest + 1e-9 : now < this.#latest - 1e-9;
    }

    async #runDueCycles() {
        while (!this.#closed && this.#due(this.#nextCycle)) {
            if (this.keepUp) {
                let newest = Math.floor((this.#latest - this.window) / this.stride + 1e-9);
                if (!this.#due(newest)) newest -= 1;
                if (newest - this.#nextCycle >= this.maxBehind) {
                    // Before the first move the twin has not fallen behind: it starts at the latest of what was already there.
                    if (this.cycles.length) this.#skipped += newest - this.#nextCycle;
                    else this.#passedOver += newest - this.#nextCycle;
                    this.#nextCycle = newest;
                }
            }
            await this.#runCycle(this.#nextCycle);
            this.#nextCycle += 1;
        }
    }

    // A reading of an input that came at or before the last one its engine was given: what the engine was given there may no longer be
    // what the reading is (#changedFrom).
    #touch(signal, time) {
        const entry = this.inputs.find((candidate) => candidate.signal === signal);
        const last = entry && this.#sent.get(entry.parameterId)?.at(-1);
        if (!last || time > last.time) return;
        if (!this.#touched.has(signal)) this.#touched.set(signal, new Set());
        this.#touched.get(signal).add(time);
    }

    // A signal's good readings in time order, up to a time: all of them, so for what is done once, not at every move.
    #goodReadings(signal, upTo = Infinity) {
        return this.#readings.get(signal).goodUpTo(upTo);
    }

    // The latest good reading at or before `now`, if one is within a stride of it: what the forecast starts from.
    #latestReading(signal, now) {
        const reading = this.#readings.get(signal).lastGood(now);
        return reading && now - reading.time <= this.stride + 1e-9 ? reading : null;
    }

    // The measurement at a time: the reading there, or between the readings either side of it; null with none on both sides.
    #measurementAt(signal, time, upTo) {
        const readings = this.#readings.get(signal).goodAround(time, upTo);
        const exact = readings.find((reading) => Math.abs(reading.time - time) < 1e-9);
        if (exact) return exact.value;
        const after = readings.findIndex((reading) => reading.time > time);
        if (after <= 0) return null;
        const value = interpolate(readings.slice(after - 1, after + 1), time);
        return Number.isFinite(value) ? value : null;
    }

    // How each measured state is set at now for the forecast, as at the anchor: toward its latest reading by the signal's gain, from the
    // model's own value at now (the last sample of the run to now). Not for a signal estimated (the estimator's band is its forecast),
    // watched only, computed by the model, or with no reading within a stride of now.
    #correctionsAtNow(replies, now, computed) {
        const samples = replies.flatMap((reply) => reply.samples);
        const atNow = [...samples].reverse().find((sample) => Math.abs(sample.time - now) < 1e-9);
        const result = {};
        this.outputs.forEach((entry, outputIndex) => {
            const model = atNow ? atNow.values[outputIndex] : NaN;
            const reading = this.#latestReading(entry.signal, now);
            const gain = this.corrections[entry.signal]?.gain ?? 1;
            const skip = this.corrections[entry.signal]?.estimate || computed.has(entry.stateId) || gain === 0 || !reading || !Number.isFinite(model);
            result[entry.signal] = { stateId: entry.stateId, model, reading: reading?.value ?? null, applied: skip ? null : model + gain * (reading.value - model) };
        });
        return result;
    }

    // The earliest time at which what this engine was given of an input no longer matches its readings: a reading corrected (a later
    // revision), marked bad, or made good after it was sent, or one that arrived late, before the last sent. null when they match.
    // Every good reading up to the last sent was sent, so only a time a reading has come at since can differ (#touch). Two signals
    // driving one parameter are not what either was sent as, and are compared whole.
    #changedFrom(entry, now) {
        const sent = this.#sent.get(entry.parameterId) ?? [];
        if (!sent.length) return null;
        const upTo = sent.at(-1).time;
        const series = this.#readings.get(entry.signal);
        const alone = this.inputs.every((other) => other === entry || other.parameterId !== entry.parameterId);
        const touched = this.#touched.get(entry.signal) ?? new Set();
        const whole = !alone || now < upTo;
        const known = whole ? new Map(series.goodUpTo(Math.min(now, upTo)).map(({ time, value }) => [time, value])) : null;
        const given = whole ? new Map(sent.map(({ time, value }) => [time, value])) : null;
        const goodAt = (time) => {
            const reading = series.at(time);
            return reading && reading.quality !== 'bad' ? reading.value : undefined;
        };
        const sentAt = (time) => {
            const reading = sent[countBefore(sent, time)];
            return reading?.time === time ? reading.value : undefined;
        };
        let earliest = null;
        for (const time of whole ? new Set([...given.keys(), ...known.keys()]) : touched) {
            const same = whole ? given.get(time) === known.get(time) : goodAt(time) === sentAt(time);
            if (same) {
                if (!whole) touched.delete(time);
            } else if (earliest === null || time < earliest) earliest = time;
        }
        return earliest;
    }

    // The input readings a move with this now needs sent, as commands. New readings are appended. From a reading that changed after it
    // was sent, everything is sent again in place of what the engine holds (`replaceFrom`, which the engine takes as a correction).
    // With `resendFrom`, a run from that time follows (a catch-up, or a rebuild after a late correction): every input is sent again from
    // the reading in force then, since the engine keeps only the readings it still needs for the moves ahead.
    #inputCommands(now, resendFrom = null) {
        const commands = [];
        for (const entry of this.inputs) {
            const good = this.#readings.get(entry.signal).good;
            const known = countUpTo(good, now + 1e-9);
            if (!this.#sent.has(entry.parameterId)) this.#sent.set(entry.parameterId, []);
            const sent = this.#sent.get(entry.parameterId);
            const inForce = resendFrom === null ? null : (good[Math.min(known, countUpTo(good, resendFrom + 1e-9)) - 1] ?? (known ? good[0] : { time: resendFrom })).time;
            const changed = this.#changedFrom(entry, now);
            const from = inForce === null ? changed : changed === null ? inForce : Math.min(inForce, changed);
            const first = from === null ? countUpTo(good, sent.at(-1)?.time ?? -Infinity) : countBefore(good, from);
            const given = good.slice(first, Math.max(first, known));
            if (from === null && !given.length) continue;
            commands.push({ type: 'appendInputSamples', parameterId: entry.parameterId, samples: given.map(({ time, value }) => ({ time, value })), ...(from === null ? {} : { replaceFrom: from }) });
            if (from !== null) sent.length = countBefore(sent, from);
            for (const reading of given) sent.push(reading);
        }
        return commands;
    }

    // What a move does about input readings that changed after they were sent, and the record it keeps of each. A change from where
    // the move's run starts on is simply sent again. One before it changed what the engine holds at that start, a checkpoint taken with
    // the reading as it was: the twin is run again to the move's anchor from the latest state it logged at or before the change, with
    // every input sent again from there and each later move's reset at its anchor made again, so the move starts where it would have
    // had the correction come in time. Not before a refit or a model change, which restarted the twin from a state of its own; and not
    // for a twin with the estimator, whose members' past cannot be run again: there the change is said not to have been applied.
    #correctionPlan(index, previous, estimating) {
        const changes = previous ? this.inputs.flatMap((entry) => {
            const found = this.#changedFrom(entry, this.#anchor(index) + this.window);
            const brought = this.#broughtBack.get(entry.signal) ?? null;
            const time = found === null || brought === null ? found ?? brought : Math.min(found, brought);
            return time === null ? [] : [{ signal: entry.signal, time }];
        }) : [];
        this.#broughtBack.clear();
        const skipping = previous !== null && index !== previous.index + 1;
        const logged = this.#restartFrom ?? previous?.restored ?? null;
        const plan = { origin: null, resendFrom: skipping ? logged.time : null, records: changes.map((change) => ({ ...change, applied: 'resent' })) };
        const start = estimating ? this.#ensemble.anchor : skipping ? logged?.time : this.#anchor(index);
        // What came from before what is held and was not brought back is said as the rest is.
        const notHeld = this.#veryLate.filter((reading) => !reading.said);
        const lost = notHeld.filter((reading) => reading.lost).map(({ signal, time }) => ({ signal, time, applied: null, reason: 'the record of what it needs could not be read' }));
        if (lost.length) this.#veryLate = this.#veryLate.filter((reading) => !reading.lost);
        for (const { signal, time, lost: gone } of notHeld) {
            if (gone) continue;
            const record = plan.records.find((one) => one.signal === signal);
            if (record) record.time = Math.min(record.time, time);
            else plan.records.push({ signal, time, applied: null });
        }
        for (const reading of notHeld) {
            reading.said = true;
            this.record?.add(reading.signal, reading.time, reading.value, reading.quality !== 'bad', true);
        }
        const again = this.#applyLate ? this.#declined : null;
        const earliest = Math.min(...plan.records.map((change) => change.time), again ?? Infinity);
        plan.lost = lost;
        if (!(earliest < start - 1e-9)) return plan;
        if (estimating) {
            this.#veryLate = []; // It never runs its past again, so they are not applied later either.
            plan.records = plan.records.map((record) => (record.time < start - 1e-9
                ? { signal: record.signal, time: record.time, applied: null, reason: 'before the estimator\'s last analysis, which is not run again' } : record));
            return plan;
        }
        if (this.#applyLate || this.#appliesFrom(earliest, start)) {
            this.#applyLate = false;
            this.#declined = null;
        } else {
            // Later than is applied: the engine has the reading for what it runs from here, and the twin goes on from where it is.
            this.#declined = Math.min(this.#declined ?? Infinity, earliest);
            plan.records = plan.records.map((record) => (record.time < start - 1e-9
                ? { signal: record.signal, time: record.time, applied: null, reason: 'later than it applies readings', late: this.#anchor(index) + this.window - record.time, seconds: this.#secondsToRunFrom(record.time, start) } : record));
            return plan;
        }
        if (again !== null && !plan.records.some((record) => record.time <= again)) plan.records.push({ signal: this.inputs[0].signal, time: again });
        // The states the twin logged that it can run again from: since its last restart, if it had one, and that restart's own.
        const madeAfter = Math.max(0, (this.#rebase?.madeAfter ?? 0) - this.#letGo);
        const states = [...(this.#rebase ? [this.#rebase.state] : []), ...this.cycles.slice(madeAfter).map((cycle) => cycle.restored)].sort((a, b) => a.time - b.time);
        const origin = states.filter((state) => state.time <= earliest + 1e-9).at(-1) ?? states[0];
        plan.origin = origin;
        plan.resendFrom = origin.time;
        plan.records = plan.records.map((record) => (record.time < origin.time - 1e-9
            ? { signal: record.signal, time: record.time, applied: 'rebuilt', from: origin.time, reason: 'from the earliest state the twin can run again from: before it, the twin ran on the reading as it was' }
            : { signal: record.signal, time: record.time, applied: 'rebuilt', from: origin.time }));
        return plan;
    }

    // What the forecast assumes of each input past now (src/inputForecast.mjs): its projection by the choice made for it, and every
    // choice's projection, kept to be scored once the horizon has passed. The projections reach the engine only for the forecast run,
    // and are taken out again straight after it, so nothing projected is ever held as a reading.
    #projections(now) {
        const chosen = {};
        const all = {};
        for (const entry of this.inputs) {
            const setting = { span: this.window, ...(this.inputForecasts[entry.signal] ?? {}) };
            // As far back as any choice looks: the span, or a period (a day by default).
            const back = Math.max(setting.span > 0 ? setting.span : this.horizon, setting.period > 0 ? setting.period : 86400);
            const readings = this.#readings.get(entry.signal).goodAround(now - back, now);
            if (!readings.length) continue;
            const parameter = (this.document.sharedParameters ?? []).find((candidate) => candidate.id === entry.parameterId);
            const bounds = parameter?.control ?? parameter?.tuning ?? null;
            const limits = bounds && Number.isFinite(bounds.minimum) && Number.isFinite(bounds.maximum) ? { minimum: bounds.minimum, maximum: bounds.maximum } : null;
            const byChoice = this.#scores[entry.signal] ?? {};
            const score = { projections: Math.max(0, ...Object.values(byChoice).map((tally) => tally.count)), error: Object.fromEntries(Object.entries(byChoice).map(([choice, tally]) => [choice, Math.sqrt(tally.squares / tally.count)])) };
            const context = { now, horizon: this.horizon, timeStep: this.timeStep, limits, resolution: parameter?.control?.step > 0 ? parameter.control.step : 0, score };
            context.clock = this.#clock();
            const last = readings.at(-1).value;
            // From the model: nothing projected here. The engine has the input follow the state past now, which starts there from the
            // input's last reading; what it did is read back from the run (#followed), to draw and to score.
            const projection = setting.choice === 'model'
                ? { choice: 'model', using: 'model', reason: 'the model\'s own controller, from the input\'s last reading', samples: [], follow: setting.state }
                : projectInput(readings, { choice: 'hold', ...setting }, context);
            chosen[entry.signal] = { ...projection, parameterId: entry.parameterId, limits, last };
            const scored = [...pastChoices, ...(setting.plan ? ['plan'] : [])];
            all[entry.signal] = { last, choices: Object.fromEntries(scored.map((choice) => [choice, choice === projection.using && choice !== 'hold' ? projection.samples : projectInput(readings, { ...setting, choice }, context).samples])) };
            if (setting.choice === 'automatic') all[entry.signal].choices.automatic = projection.samples;
        }
        this.#pendingProjections.push({ now, horizon: this.horizon, inputs: all });
        return chosen;
    }

    // The twin's time as seconds since 1970, by the source's clock (its header's epoch, in milliseconds, and the time of the first
    // reading, from which the twin counts); null when the source gives none.
    #clock() {
        const epoch = Number(this.header?.epoch);
        if (!Number.isFinite(epoch) || this.#origin === null) return null;
        const origin = this.#origin;
        return (time) => epoch / 1000 + origin + time;
    }

    // The commands that give the engine the projected inputs for a forecast from `now`, and those that take them out again after it.
    // An input from the model follows its state past now (the engine adds the state's value as its reading at every step) and is let go
    // again after. `shift` moves each projected input by an amount of its own (an estimator member's draw of how far it may be off),
    // a held one too, within its limits: by nothing at now, growing in a straight line to √3 times the draw at the horizon, which is
    // the draw over the horizon as a root mean square (a forecast's error grows from nothing at now; moved by the whole draw from the
    // first step, the house's band held 89% of the later readings where 80% is honest; ramped, 82%).
    #projectionCommands(projections, now, shift = null) {
        const before = [];
        const after = [];
        const clamp = (value, limits) => Math.min(limits?.maximum ?? Infinity, Math.max(limits?.minimum ?? -Infinity, value));
        for (const [signal, projection] of Object.entries(projections)) {
            const by = shift?.[signal] ?? 0;
            if (projection.follow) {
                before.push({ type: 'appendInputSamples', parameterId: projection.parameterId, samples: [], followStateId: projection.follow, followFrom: now, ...(projection.limits ? { followLimits: projection.limits } : {}) });
                after.push({ type: 'appendInputSamples', parameterId: projection.parameterId, samples: [], replaceFrom: now + this.timeStep / 2 });
                continue;
            }
            let samples = projection.samples;
            if (by) {
                const projected = [{ time: now, value: projection.last }, ...projection.samples];
                const every = Math.max(1, Math.ceil(this.horizon / 50 / this.timeStep - 1e-9)) * this.timeStep;
                const times = [...new Set([...Array.from({ length: Math.ceil(this.horizon / every - 1e-9) }, (_, index) => now + (index + 1) * every), ...projection.samples.map((sample) => sample.time)])]
                    .filter((time) => time <= now + this.horizon + 1e-9).sort((a, b) => a - b);
                samples = times.map((time) => ({ time, value: clamp(heldAt(projected, time) + by * Math.sqrt(3) * (time - now) / this.horizon, projection.limits) }));
            }
            if (!samples.length) continue;
            before.push({ type: 'appendInputSamples', parameterId: projection.parameterId, samples });
            after.push({ type: 'appendInputSamples', parameterId: projection.parameterId, samples: [], replaceFrom: samples[0].time });
        }
        return { before, after };
    }

    // What an input that followed a state of the model did past now, read back from the run (the state is among those the twin infers):
    // the projection's samples, to draw and to score.
    #followed(projections, now, inferred) {
        for (const [signal, projection] of Object.entries(projections)) {
            if (!projection.follow) continue;
            // The engine gives the input the state's value within the input's limits; one that went past them is said, since a
            // controller that asks for more than the input can do, or a state that is no controller's output, needs looking at.
            const limits = projection.limits;
            const raw = (inferred[projection.follow] ?? []).filter((sample) => sample.time > now + 1e-9);
            const course = raw.map(({ time, value }) => ({ time, value: Math.min(limits?.maximum ?? Infinity, Math.max(limits?.minimum ?? -Infinity, value)) }));
            const beyond = raw.map((sample, index) => ({ value: sample.value, by: Math.abs(sample.value - course[index].value) })).filter((sample) => sample.by > 0);
            if (beyond.length) {
                const furthest = beyond.reduce((worst, sample) => (sample.by > worst.by ? sample : worst));
                // How much of the forecast the input was held at its limits, and the furthest the state went: the room says it on the
                // input's strip, and in place of "In step" when it is much of the forecast.
                projection.held = { share: beyond.length / raw.length, furthest: furthest.value, limits: { ...limits } };
                projection.reason = `${projection.reason}; held within its limits for ${Math.max(1, Math.round(100 * projection.held.share))}% of the forecast, where the state went to ${Number(furthest.value.toPrecision(4))}`;
            }
            projection.samples = course;
            const pending = this.#pendingProjections.at(-1)?.now === now ? this.#pendingProjections.at(-1).inputs[signal] : null;
            if (pending) pending.choices.model = course;
        }
    }

    // How far each input with a projection may be off, for the estimator's members: the root mean square by which the choice in use has
    // missed so far (0 until it has been scored, or for an input the model follows).
    #inputSpreads(projections) {
        const spreads = {};
        for (const [signal, projection] of Object.entries(projections)) {
            if (projection.follow) continue;
            const tally = this.#scores[signal]?.[projection.using] ?? this.#scores[signal]?.hold;
            if (tally?.count) spreads[signal] = Math.sqrt(tally.squares / tally.count);
        }
        return spreads;
    }

    // The projections whose horizon has passed by `now`, a stride ago (so a reading that arrives late, up to a stride after its time,
    // is counted), scored against what arrived; each input's root mean square error by choice, over every projection scored so far,
    // and how many there have been.
    #scoreProjections(now) {
        const due = this.#pendingProjections.filter((pending) => pending.now + pending.horizon + this.stride <= now + 1e-9);
        this.#pendingProjections = this.#pendingProjections.filter((pending) => !due.includes(pending));
        for (const pending of due) {
            for (const [signal, { last, choices }] of Object.entries(pending.inputs)) {
                const entry = this.inputs.find((candidate) => candidate.signal === signal);
                if (!entry) continue;
                const readings = this.#readings.get(entry.signal).goodAround(pending.now, pending.now + pending.horizon);
                for (const [choice, samples] of Object.entries(choices)) {
                    const error = projectionError(readings, samples, { now: pending.now, horizon: pending.horizon, last });
                    if (error === null) continue;
                    const score = ((this.#scores[signal] ??= {})[choice] ??= { squares: 0, count: 0 });
                    score.squares += error * error;
                    score.count += 1;
                }
            }
        }
        return Object.fromEntries(Object.entries(this.#scores).map(([signal, byChoice]) => [signal, {
            projections: Math.max(0, ...Object.values(byChoice).map((score) => score.count)),
            error: Object.fromEntries(Object.entries(byChoice).map(([choice, score]) => [choice, Math.sqrt(score.squares / score.count)]))
        }]));
    }

    async #runCycle(index) {
        const anchor = this.#anchor(index);
        const now = anchor + this.window;
        const end = now + this.horizon;
        const previous = this.cycles.at(-1) ?? null;
        if (!this.#engine) await this.#startEngine();
        const computed = new Set(this.#engine.algebraicStateIds);
        const overrides = [];
        const jumps = {};
        const corrections = {};
        for (const entry of this.outputs) {
            const measured = this.#measurementAt(entry.signal, anchor, now);
            if (measured === null) {
                corrections[entry.signal] = { applied: null, reason: 'no reading at the anchor' };
                continue;
            }
            const predicted = previous ? interpolate(this.#modelSeries(previous, entry.signal), anchor) : NaN;
            // `over`: the data's time the jump is the drift of, from the move whose prediction it corrects (more than a stride after skipped
            // anchors).
            if (Number.isFinite(predicted)) jumps[entry.signal] = { predicted, measured, jump: predicted - measured, over: anchor - previous.anchor };
            const gain = this.corrections[entry.signal]?.gain ?? 1;
            if (computed.has(entry.stateId)) {
                corrections[entry.signal] = { applied: null, reason: 'computed by the model from other states: compared, not set' };
                continue;
            }
            // The first move starts every measured state at its reading, whatever the gain: there is no prediction yet to correct.
            const value = !Number.isFinite(predicted) ? measured : predicted + gain * (measured - predicted);
            if (Number.isFinite(predicted) && gain === 0) {
                corrections[entry.signal] = { gain, applied: null, reason: 'watched only' };
                continue;
            }
            overrides.push({ stateId: entry.stateId, value });
            corrections[entry.signal] = { gain: Number.isFinite(predicted) ? gain : 1, applied: value };
        }
        const started = performance.now();
        const estimating = this.estimated.length > 0 && this.#ensemble !== null && previous !== null;
        if (previous && !estimating) await this.#recallFor(index);
        const plan = this.#correctionPlan(index, previous, estimating);
        const projections = this.#projections(now);
        const projected = this.#projectionCommands(projections, now);
        this.#memberProjections = projections;
        let replies;
        let analysis = null;
        let forecastFrom = {};
        for (let attempt = 0; ; attempt += 1) {
            try {
                if (!this.#engine) await this.#startEngine();
                // An estimated move starts from the analysis (every state, measured or not), the others from the checkpoint with the
                // measured states replaced.
                if (estimating) analysis = await this.#analyse(anchor, now, previous, corrections);
                const start = estimating
                    ? [...this.#parameterCommands(analysis.mean), { type: 'restoreState', time: anchor, values: analysis.mean.slice(0, this.#engine.stateIds.length), providerStates: previous.restored.providerStates, ...(previous.restored.programMemory ? { programMemory: previous.restored.programMemory } : {}) }]
                    : [...this.#catchUp(index, previous, plan.origin), { type: 'restoreCheckpoint', time: anchor, overrides }];
                // Two checkpoints are taken: the next anchor's, for the next move, and now's, for the forecast to start from.
                const nextAnchor = anchor + this.stride;
                await this.record?.write(this.#engine);
                const recordStream = this.record?.stream || undefined;
                const toNow = await this.#engine.run([
                    ...this.#inputCommands(now, estimating ? null : plan.resendFrom),
                    ...start,
                    { type: 'advanceTo', time: nextAnchor, takeCheckpoints: true, recordStream },
                    ...(now > nextAnchor + 1e-9 ? [{ type: 'advanceTo', time: now - this.timeStep, recordStream }, { type: 'advanceTo', time: now, takeCheckpoints: true, recordStream }] : [])
                ]);
                forecastFrom = this.#correctionsAtNow(toNow, now, computed);
                // A controller the forecast hands an input to starts from what the input was doing: the engine sets its state to the
                // input's value before the step from now (AppendInputSamples' follow), here and in every estimator member's run alike.
                const onward = await this.#engine.run([
                    { type: 'restoreCheckpoint', time: now, overrides: [...Object.values(forecastFrom).filter((entry) => entry.applied !== null).map((entry) => ({ stateId: entry.stateId, value: entry.applied }))] },
                    ...projected.before,
                    { type: 'advanceTo', time: end },
                    ...projected.after,
                    // The estimator's members run the next stride again from this anchor, so they need its input readings.
                    { type: 'retainCheckpointsFrom', time: this.estimated.length ? anchor : nextAnchor }
                ]);
                // The restore at now is not the move's: the move's is the anchor's, the last one before it (after skipped anchors, a
                // catch-up's restore, from an earlier time, comes first).
                replies = [...toNow, { ...onward[0], values: [] }, ...onward.slice(1)];
                break;
            } catch (error) {
                if (!(error instanceof EngineSessionError) || this.#engine?.alive || attempt > 0) throw error;
                await this.#recover(index);
            }
        }
        const wallSeconds = (performance.now() - started) / 1000;
        const checkpointsTaken = replies.reduce((sum, reply) => sum + reply.checkpointsTaken, 0);
        const restored = replies.findLast((reply) => reply.values.length);
        const advances = replies.filter((reply) => reply.samples.length);
        const samples = advances.flatMap((reply) => reply.samples);
        const computeSeconds = replies.reduce((sum, reply) => sum + reply.computeNanoseconds, 0) / 1e9;
        const window = {};
        const forecast = {};
        const model = {};
        this.outputs.forEach((entry, outputIndex) => {
            const series = samples.map((sample) => ({ time: sample.time, value: sample.values[outputIndex] }));
            const inWindow = [{ time: anchor, value: restored.values[this.#engine.stateIds.indexOf(entry.stateId)] }, ...series.filter((sample) => sample.time <= now + 1e-9)];
            window[entry.signal] = this.#readings.get(entry.signal).goodAround(anchor, now).filter((reading) => reading.time >= anchor - 1e-9).map((reading) => {
                const simulated = interpolate(inWindow, reading.time);
                return { time: reading.time, measured: reading.value, simulated, error: simulated - reading.value };
            });
            forecast[entry.signal] = series.filter((sample) => sample.time > now + 1e-9);
            model[entry.signal] = [...inWindow, ...forecast[entry.signal]].filter((sample, position, all) => position === 0 || sample.time > all[position - 1].time);
        });
        // Each unmeasured state's course over the move, from its anchor to the horizon: what the twin infers of it.
        const inferred = Object.fromEntries(this.inferredStateIds.map((stateId, position) => [stateId, [
            { time: anchor, value: restored.values[this.#engine.stateIds.indexOf(stateId)] },
            ...samples.map((sample) => ({ time: sample.time, value: sample.values[this.outputs.length + position] }))
        ].filter((sample, index, all) => index === 0 || sample.time > all[index - 1].time)]));
        this.#followed(projections, now, inferred);
        const cycle = {
            index, anchor, now, jumps, window, forecast, model, inferred,
            // What the forecast assumed of each input past now, and how each choice has done against what arrived.
            projections: Object.fromEntries(Object.entries(projections).map(([signal, { choice, using, reason, samples, held }]) => [signal, { choice, using, reason, samples, ...(held ? { held } : {}) }])),
            inputScores: this.#scoreProjections(now),
            restored: { time: restored.time, values: restored.values, providerStates: restored.providerStates, ...(restored.programMemory ? { programMemory: restored.programMemory } : {}) },
            // The inputs it ran on, from what was in force at the state it started from.
            inputs: Object.fromEntries(this.inputs.map((entry) => [entry.signal, this.#readings.get(entry.signal).goodAround(restored.time, now).map(({ time, value }) => ({ time, value }))])),
            wallSeconds, computeSeconds, checkpointsTaken, corrections,
            // Where the forecast starts, for each measured signal: the model at now, the latest reading, and the value set (null when
            // the signal is watched, estimated, computed or has no recent reading, and the forecast runs on from the model).
            forecastFrom: Object.fromEntries(Object.entries(forecastFrom).map(([signal, { stateId, ...entry }]) => [signal, entry])),
            // A refit applied since the last move: the parameters it changed, and the states it set at that move's anchor.
            ...(this.#refit ? { refit: this.#refit } : {}),
            // Input readings that changed after they were sent (a correction, a reading marked bad or good, one that arrived late):
            // each { signal, time, applied }, applied 'resent', 'rebuilt' (run again from the logged state at `from`), or null with
            // the reason it was not.
            ...(plan.records.length || plan.lost?.length ? { inputCorrections: [...plan.records, ...(plan.lost ?? [])] } : {}),
            // Which states the data reaches: those compared with a measurement, and those the model carries alone, unchecked.
            observed: this.outputs.map((entry) => entry.stateId),
            unobserved: this.#engine.stateIds.filter((stateId) => !this.outputs.some((entry) => entry.stateId === stateId))
        };
        if (this.estimated.length) {
            if (!estimating) this.#startEnsemble(cycle);
            cycle.estimate = await this.#estimateFigures(cycle, analysis);
        }
        // Every measured signal's trend, and the one that matters most on the move itself: one past the warning, else the one
        // leaning furthest for its tolerance, else the first signal's (a twin with one sensor reads as it always has).
        cycle.trends = Object.fromEntries(this.outputs.map((entry) => [entry.signal, this.#trend(cycle, entry.signal)]));
        const share = (trend) => Math.abs(trend.ratePerHour) / (this.tolerances[trend.signal] > 0 ? this.tolerances[trend.signal] : 1);
        const ranked = Object.values(cycle.trends).sort((a, b) => (b.alarm - a.alarm) || ((b.direction !== 'none') - (a.direction !== 'none')) || share(b) - share(a));
        cycle.trend = ranked[0].alarm || ranked[0].direction !== 'none' ? ranked[0] : cycle.trends[this.outputs[0].signal];
        // A model that ran away on the move: a value that is not a number, or a thousand times further from the latest reading than the
        // reading and its tolerance are large (a stiff model stepped too coarsely grows without end). Said, since nothing else in the
        // room would say why its lines left the plot.
        cycle.runaway = this.outputs.flatMap((entry) => {
            const reading = this.#readings.get(entry.signal).lastGood(now);
            if (!reading) return [];
            const limit = 1e3 * (Math.abs(reading.value) + (this.tolerances[entry.signal] > 0 ? this.tolerances[entry.signal] : 0));
            const worst = model[entry.signal].find((sample) => !Number.isFinite(sample.value) || Math.abs(sample.value - reading.value) > limit);
            return worst ? [{ signal: entry.signal, time: worst.time, value: worst.value, reading: reading.value }] : [];
        });
        this.#refit = null;
        this.#restartFrom = null;
        this.#keep(cycle);
        this.record?.addMove?.({ index, anchor: cycle.restored.time, now, applied: this.outputs.map((entry) => corrections[entry.signal]?.applied ?? null), values: cycle.restored.values });
        this.#letGoOfOld(cycle);
        if (this.onCycle) await this.onCycle(cycle, index);
    }

    // A move made: counted, and kept whole until `detailedMoves` later ones are.
    #keep(cycle) {
        this.cycles.push(cycle);
        this.#wallTotal += cycle.wallSeconds;
        this.#wallTimes.splice(countSmaller(this.#wallTimes, cycle.wallSeconds), 0, cycle.wallSeconds);
        const old = this.cycles.length - 1 - this.detailedMoves;
        if (old < 0) return;
        const { index, anchor, now, restored, jumps, corrections, wallSeconds } = this.cycles[old];
        this.cycles[old] = { index, anchor, now, restored, jumps, corrections, wallSeconds };
    }

    // Lets go of the moves before the last `keepMoves`, and of the readings none of those needs, when the record has them: half as many
    // again at a time, so it is not done at every move. Not where a move's state is more than numbers (a program's memory, a provider's),
    // which the record does not have.
    #letGoOfOld(cycle) {
        if (!this.record?.stream || !Number.isFinite(this.keepMoves) || this.cycles.length < 1.5 * this.keepMoves) return;
        if (cycle.restored.providerStates.length || cycle.restored.programMemory?.length) return;
        const dropped = this.cycles.length - this.keepMoves;
        this.cycles.splice(0, dropped);
        this.#letGo += dropped;
        const from = this.cycles[0].restored.time;
        for (const [signal, series] of this.#readings) {
            const input = this.inputs.find((entry) => entry.signal === signal);
            // An input's forecast looks back over its period, a day unless it is given.
            const setting = this.inputForecasts[signal] ?? {};
            const back = Math.max(setting.span > 0 ? setting.span : 0, setting.period > 0 ? setting.period : dayLong, this.horizon, this.window);
            const heldFrom = input ? Math.min(from, cycle.now - back) : from;
            if (!(heldFrom > (this.#heldFrom.get(signal) ?? -Infinity)) || heldFrom <= 0) continue;
            series.letGoBefore(heldFrom);
            this.#heldFrom.set(signal, heldFrom);
            if (!input) continue;
            const sent = this.#sent.get(input.parameterId);
            if (sent && series.good.length) sent.splice(0, countBefore(sent, series.good[0].time));
            for (const time of this.#touched.get(signal) ?? []) if (time < heldFrom) this.#touched.get(signal).delete(time);
        }
    }

    // How long running the model again from a time to where a move starts would take, by how long the moves take.
    #secondsToRunFrom(time, start) {
        const perMove = middleOf(this.#wallTimes);
        return Math.max(0, start - time) * perMove / (this.window + this.horizon);
    }

    // Whether a reading of an input from a time is applied, by running the twin again from before it: as late as was said, never, or, when
    // nothing was said, as late as running again keeps up with the data, which comes a stride a stride's time.
    #appliesFrom(time, start) {
        if (this.late.mode === 'never') return false;
        if (this.late.mode === 'within') return start - time <= this.late.seconds + 1e-9;
        if (!this.keepUp) return true;
        return this.#secondsToRunFrom(time, start) <= this.stride / (this.arrivalSpeed > 0 ? this.arrivalSpeed : 1);
    }

    // Applies, with the next move, what came later than is applied.
    applyLateReadings() {
        if (this.#declined === null && !this.#veryLate.length) return false;
        this.#applyLate = true;
        return true;
    }

    // Before a move: what a change in the inputs needs of what was let go of is brought back from the record, if it is to be applied.
    async #recallFor(index) {
        if (!this.#letGo && !this.#veryLate.length) return;
        const now = this.#anchor(index) + this.window;
        const changes = this.inputs.map((entry) => this.#changedFrom(entry, now)).filter((time) => time !== null);
        const unsaid = this.#veryLate.filter((reading) => !reading.said || this.#applyLate).map(({ time }) => time);
        const earliest = Math.min(...changes, ...unsaid, this.#applyLate ? this.#declined ?? Infinity : Infinity);
        const held = this.cycles[0].restored.time;
        if (!Number.isFinite(earliest) || (earliest >= held && !unsaid.length)) return;
        if (!this.#applyLate && !this.#appliesFrom(earliest, this.#anchor(index))) return;
        try {
            await this.#recall(earliest, held);
        } catch {
            for (const reading of this.#veryLate) reading.lost = true; // Said not to have been applied (#correctionPlan).
            this.#applyLate = false;
            return;
        }
        const waiting = this.#veryLate.filter((reading) => !reading.said || this.#applyLate);
        this.#veryLate = this.#veryLate.filter((reading) => !waiting.includes(reading));
        for (const { signal, time, value, quality, revision, said } of waiting) {
            const series = this.#readings.get(signal);
            const known = series.at(time);
            if (said) this.#broughtBack.set(signal, Math.min(time, this.#broughtBack.get(signal) ?? Infinity));
            if (!series.put({ time, value, quality, revision: Math.max(revision, known?.revision ?? 0) })) continue;
            this.#touch(signal, time);
            if (!said) this.record?.add(signal, time, value, quality !== 'bad', Boolean(known) && known.quality !== 'bad');
        }
    }

    // The moves from the last that started at or before a time, and the readings from there, back from the record. Not the moves from before
    // a restart of the twin's own (a refit, a changed model): it runs again from that restart's state, which is held.
    async #recall(time, held) {
        const limit = this.#rebase?.state.time ?? -Infinity;
        const moves = (await this.record.readMoves({ startTime: limit, endTime: held })).filter((move) => move.anchor < held - 1e-9 && move.index < this.cycles[0].index && move.index > (this.#rebase?.afterIndex ?? -1));
        const first = Math.max(0, moves.findLastIndex((move) => move.anchor <= time + 1e-9));
        const back = moves.slice(first).filter((move) => move.values.length === this.#engine.stateIds.length);
        // It may run again from the restart's own state, before any move since.
        const from = Math.min(back[0]?.anchor ?? held, time, back.length && back[0].anchor <= time + 1e-9 ? Infinity : Math.max(limit, 0));
        for (const entry of [...this.inputs, ...this.outputs]) {
            const series = this.#readings.get(entry.signal);
            if (!(from < (this.#heldFrom.get(entry.signal) ?? -Infinity))) continue;
            // With the two before, which are in force there.
            let readings = [];
            for (let reach = this.window; ; reach *= 8) {
                const startTime = from - reach;
                [{ samples: readings }] = await this.record.readSeries([entry.signal], { startTime, endTime: series.all[0]?.time ?? held, maxPoints: Infinity });
                if (startTime <= 0 || readings.filter((reading) => reading.time < from).length >= 2) break;
            }
            readings = readings.slice(Math.max(0, countBefore(readings, from) - 2));
            const earlier = series.takeBack(readings.map(({ time: at, value }) => ({ time: at, value, quality: 'good', revision: 0 })));
            this.#heldFrom.set(entry.signal, from);
            const sent = entry.parameterId === undefined ? null : this.#sent.get(entry.parameterId);
            if (sent) this.#sent.set(entry.parameterId, [...earlier, ...sent]);
        }
        this.cycles.unshift(...back.map((move) => ({
            index: move.index, anchor: move.anchor, now: move.now, restored: { time: move.anchor, values: move.values, providerStates: [] }, jumps: {},
            corrections: Object.fromEntries(this.outputs.map((entry, place) => [entry.signal, { applied: move.applied[place] }])), wallSeconds: 0
        })));
        this.#letGo -= back.length;
    }

    // The estimator's first move: its members are spread about the state the move started from, each by how unsure it is, and the
    // readings' noise and the model's drift are settled from what is known by then.
    #startEnsemble(cycle) {
        const stateIds = this.#engine.stateIds;
        const computed = new Set(this.#engine.algebraicStateIds);
        if (cycle.restored.providerStates.length) throw new ReplayError('A node program here keeps a state of its own, which the estimator cannot spread into an ensemble yet.');
        for (const entry of this.estimated) {
            const given = this.corrections[entry.signal].noise;
            const read = readingNoise(this.#goodReadings(entry.signal, cycle.now).map((reading) => reading.value));
            const noise = given ?? (read > 0 ? read : (this.tolerances[entry.signal] > 0 ? this.tolerances[entry.signal] / 2 : null));
            if (!(noise > 0)) throw new ReplayError(`The noise of ${entry.signal}'s readings could not be read from them: say what it is.`);
            this.#noise[entry.signal] = noise;
        }
        const values = [...cycle.restored.values, ...this.estimatedParameters.map((parameter) => parameter.value)];
        const scale = (value) => Math.max(Math.abs(value), 1e-6);
        // By default a measured state is trusted over one stride about as much as its sensor (whatever its units or offset), and a
        // state nobody measures to 1% of its value an hour. When parameters are estimated too, the model's errors are theirs to
        // explain, so a measured state is trusted ten times more: left as free as its sensor, it would take every disagreement as
        // its own wandering, and a parameter would learn nothing (a drifting heat loss stayed at the model's value for six hours).
        // A parameter may wander 20% of its value an hour, enough to follow a real drift (a heat loss growing 10% an hour) closely.
        const freedom = this.estimatedParameters.length ? 0.1 : 1;
        this.#drift = stateIds.map((stateId, position) => {
            if (computed.has(stateId)) return 0;
            if (this.estimator.drift[stateId] !== undefined) return this.estimator.drift[stateId];
            const measured = this.estimated.find((entry) => entry.stateId === stateId);
            return measured ? freedom * this.#noise[measured.signal] * Math.sqrt(3600 / this.stride) : 0.01 * scale(values[position]);
        }).concat(this.estimatedParameters.map((parameter) => this.estimator.drift[parameter.parameterId] ?? 0.2 * scale(parameter.value)));
        const spread = stateIds.map((stateId, position) => {
            if (computed.has(stateId)) return 0;
            if (this.estimator.spread[stateId] !== undefined) return this.estimator.spread[stateId];
            const measured = this.estimated.find((entry) => entry.stateId === stateId);
            return measured ? this.#noise[measured.signal] : 0.1 * scale(values[position]);
        }).concat(this.estimatedParameters.map((parameter) => this.estimator.spread[parameter.parameterId] ?? 0.1 * scale(parameter.value)));
        this.#normal = seededNormal(this.estimator.seed);
        this.#ensemble = { anchor: cycle.anchor, members: initialEnsemble(values, spread, this.estimator.members, this.#normal) };
    }

    // The analysis at a move's anchor (docs/proposals/stateEstimator.md, "How it fits the window"): each member runs from the last
    // anchor to this one on the real inputs, is pushed by the model's own uncertainty over that stretch, and is then moved toward
    // the estimated readings by the gain the members' spread implies. Signals left on reset, nudge or watch do that to every member.
    // Answers the members' mean, which the move starts from.
    async #analyse(anchor, now, previous, corrections) {
        const stateIds = this.#engine.stateIds;
        const computed = new Set(this.#engine.algebraicStateIds);
        const from = this.#ensemble.anchor;
        const commands = [...this.#inputCommands(now)];
        const offset = commands.length;
        const each = 3 + this.estimatedParameters.length;
        for (const member of this.#ensemble.members) {
            commands.push(
                ...this.#parameterCommands(member),
                { type: 'restoreState', time: from, values: member.slice(0, stateIds.length), providerStates: previous.restored.providerStates, ...(previous.restored.programMemory ? { programMemory: previous.restored.programMemory } : {}) },
                { type: 'advanceTo', time: anchor, takeCheckpoints: true },
                { type: 'restoreCheckpoint', time: anchor, overrides: [] }
            );
        }
        const replies = await this.#engine.run(commands);
        // Each member's states where the run left them, with the parameter values it ran with.
        const forecast = this.#ensemble.members.map((member, index) => [...replies[offset + each * index + each - 1].values, ...member.slice(stateIds.length)]);
        const hours = (anchor - from) / 3600;
        const pushed = perturb(forecast, this.#drift.map((drift) => drift * Math.sqrt(hours)), this.#normal);
        // Every good reading of an estimated signal since the last anchor, up to this one, each with what every member predicted it
        // would be, read off the member's own run there (its output samples, from its state at the last anchor): a slowly changing
        // quantity, such as a parameter, shows in a stretch of readings far more than in the one at its end.
        const runs = this.#ensemble.members.map((member, index) => replies[offset + each * index + each - 2].samples);
        const observations = this.estimated.flatMap((entry) => {
            const position = stateIds.indexOf(entry.stateId);
            const output = this.outputs.indexOf(entry);
            const series = runs.map((samples, index) => [{ time: from, value: this.#ensemble.members[index][position] }, ...samples.map((sample) => ({ time: sample.time, value: sample.values[output] }))]);
            return this.#readings.get(entry.signal).goodAround(from, Math.min(now, anchor)).filter((reading) => reading.time > from + 1e-9 && reading.time <= anchor + 1e-9).map((reading) => ({
                value: reading.value, noise: this.#noise[entry.signal], signal: entry.signal, time: reading.time,
                predictions: series.map((points) => interpolate(points, reading.time))
            }));
        });
        const bounds = stateIds.map((stateId) => {
            const state = this.document.nodes.flatMap((node) => node.states ?? []).find((candidate) => candidate.id === stateId);
            return state?.tuning ? { minimum: state.tuning.minimum, maximum: state.tuning.maximum } : null;
        }).concat(this.estimatedParameters.map((parameter) => parameter.bounds));
        const updatable = stateIds.map((stateId) => !computed.has(stateId)).concat(this.estimatedParameters.map(() => true));
        const { members: analysed } = analyse(pushed, observations, this.#normal, { updatable, bounds });
        // Which states the readings reached this move, and through which signals: those of whose uncertainty a reading removed more
        // than a twentieth.
        const through = {};
        // A signal reaches a quantity when its readings of the stretch, together, remove more than a twentieth of its uncertainty.
        const reaching = (position) => this.estimated.map((entry) => entry.signal)
            .filter((signal) => explainedShareTogether(pushed, position, observations.filter((observation) => observation.signal === signal)) > 0.05);
        stateIds.forEach((stateId, position) => {
            if (computed.has(stateId)) return;
            const signals = reaching(position);
            if (signals.length) through[stateId] = signals;
        });
        const throughParameters = {};
        this.estimatedParameters.forEach((parameter, index) => {
            const signals = reaching(stateIds.length + index);
            if (signals.length) throughParameters[parameter.parameterId] = signals;
        });
        // The signals not estimated are corrected in every member as in the twin.
        for (const entry of this.outputs.filter((candidate) => !this.estimated.includes(candidate))) {
            const correction = corrections[entry.signal];
            if (correction?.applied === null || correction?.applied === undefined) continue;
            const position = stateIds.indexOf(entry.stateId);
            const measured = this.#measurementAt(entry.signal, anchor, now);
            const gainFor = this.corrections[entry.signal]?.gain ?? 1;
            for (const member of analysed) member[position] += gainFor * (measured - member[position]);
        }
        this.#ensemble = { anchor, members: analysed };
        const { mean } = ensembleStatistics(analysed);
        for (const entry of this.estimated) {
            const readings = observations.filter((candidate) => candidate.signal === entry.signal).length;
            corrections[entry.signal] = readings
                ? { estimate: true, noise: this.#noise[entry.signal], readings, applied: mean[stateIds.indexOf(entry.stateId)] }
                : { estimate: true, applied: null, reason: 'no reading since the last move' };
        }
        return { mean, through, throughParameters };
    }

    // What a move says about the estimate: each state's mean and spread at the anchor; the forecast as a band, the members'
    // 10th to 90th percentile, from each member run on to the horizon; and how many of its last stride's readings fell outside the
    // 10th to 90th percentile of the readings the twin expected (each member's value plus its sensor's noise), which for honest
    // noise and drift settings is about one in five: far fewer says they are too cautious, far more too sure. Two such counts:
    // `outside`, against this move's band behind its now, where the inputs are what was really done, so it is the model's and the
    // readings' uncertainty alone; and `ahead`, against the band each earlier move forecast for that reading, at whatever lead up to
    // the horizon it was, so it is the band as it was drawn ahead of now, the inputs' uncertainty in it (when on). The room shows
    // `ahead`, the band a person reads the forecast by.
    async #estimateFigures(cycle, analysis) {
        const stateIds = this.#engine.stateIds;
        const computed = new Set(this.#engine.algebraicStateIds);
        const members = this.#ensemble.members;
        const { mean, spread } = ensembleStatistics(members);
        const end = cycle.now + this.horizon;
        const each = 2 + this.estimatedParameters.length;
        // The members forecast on the inputs the twin's own forecast assumed, each moved by a draw of how far that input's forecasts
        // have been off, so the band takes in what the inputs may do as well as what the model may.
        const projections = this.#memberProjections ?? {};
        const spreads = this.estimator.inputUncertainty ? this.#inputSpreads(projections) : {};
        this.#inputNormal ??= seededNormal((this.estimator.seed ^ 0x5bd1e995) >>> 0);
        const perMember = members.map(() => this.#projectionCommands(projections, cycle.now, Object.fromEntries(Object.entries(spreads).map(([signal, spread]) => [signal, spread * this.#inputNormal()]))));
        const commands = members.flatMap((member, index) => [
            ...perMember[index].before,
            ...this.#parameterCommands(member),
            { type: 'restoreState', time: cycle.anchor, values: member.slice(0, stateIds.length), providerStates: cycle.restored.providerStates, ...(cycle.restored.programMemory ? { programMemory: cycle.restored.programMemory } : {}) },
            { type: 'advanceTo', time: end },
            ...perMember[index].after
        ]);
        const replies = await this.#engine.run(commands);
        let offset = 0;
        const runs = members.map((_, member) => {
            const run = replies[offset + perMember[member].before.length + each - 1].samples;
            offset += perMember[member].before.length + each + perMember[member].after.length;
            return run;
        });
        cycle.inputSpreads = spreads;
        // The twin goes on with the parameters at their estimate, not at the last member's values.
        await this.#engine.run(this.#parameterCommands(mean));
        const band = {};
        const outside = {};
        this.outputs.forEach((entry, outputIndex) => {
            band[entry.signal] = runs[0].map((sample, sampleIndex) => {
                const values = runs.map((samples) => samples[sampleIndex].values[outputIndex]).sort((a, b) => a - b);
                return { time: sample.time, low: quantile(values, 0.1), high: quantile(values, 0.9) };
            });
            // Each reading is judged once, at the move whose last stride it is in: against the band that move ran from its anchor.
            const readings = this.#readings.get(entry.signal).goodAround(cycle.now - this.stride, cycle.now).filter((reading) => reading.time > cycle.now - this.stride + 1e-9);
            const readingNoiseOf = this.#noise[entry.signal] ?? 0;
            const count = readings.filter((reading) => {
                const expected = runs.map((samples) => interpolate(samples.map((sample) => ({ time: sample.time, value: sample.values[outputIndex] })), reading.time) + readingNoiseOf * this.#normal())
                    .sort((a, b) => a - b);
                return reading.value < quantile(expected, 0.1) || reading.value > quantile(expected, 0.9);
            }).length;
            outside[entry.signal] = { outside: count, total: readings.length };
        });
        const ahead = this.#judgeAhead(cycle.now, runs);
        return {
            members: members.length,
            states: stateIds.flatMap((stateId, position) => (computed.has(stateId) ? [] : [{ stateId, mean: mean[position], spread: spread[position], drift: this.#drift[position] }])),
            parameters: this.estimatedParameters.map((parameter, index) => ({
                parameterId: parameter.parameterId, name: parameter.name, mean: mean[stateIds.length + index], spread: spread[stateIds.length + index], drift: this.#drift[stateIds.length + index]
            })),
            throughParameters: analysis?.throughParameters ?? {},
            noise: { ...this.#noise },
            through: analysis?.through ?? {},
            band, outside, ahead
        };
    }

    // `ahead` above: this move's last stride of readings, each judged against every band an earlier move forecast for it (10th to 90th
    // percentile of each member's value plus a draw of the readings' noise); then this move's own band ahead, kept until its horizon
    // has passed. A move made again at the same now (a correction) replaces the band it made before.
    #judgeAhead(now, runs) {
        this.#aheadNormal ??= seededNormal((this.estimator.seed ^ 0x27d4eb2d) >>> 0);
        const ahead = {};
        this.outputs.forEach((entry) => {
            const readings = this.#readings.get(entry.signal).goodAround(now - this.stride, now).filter((reading) => reading.time > now - this.stride + 1e-9);
            let count = 0;
            let total = 0;
            for (const forecast of this.#forecastsAhead) {
                const band = forecast.bands[entry.signal];
                if (!band || forecast.now >= now) continue;
                for (const reading of readings) {
                    if (reading.time <= forecast.now + 1e-9 || reading.time > forecast.now + this.horizon + 1e-9) continue;
                    total += 1;
                    if (reading.value < interpolate(band.lows, reading.time) || reading.value > interpolate(band.highs, reading.time)) count += 1;
                }
            }
            ahead[entry.signal] = { outside: count, total };
        });
        const bands = {};
        this.outputs.forEach((entry, outputIndex) => {
            const noise = this.#noise[entry.signal] ?? 0;
            const lows = [];
            const highs = [];
            runs[0].forEach((sample, sampleIndex) => {
                if (sample.time < now - 1e-9) return;
                const values = runs.map((samples) => samples[sampleIndex].values[outputIndex] + noise * this.#aheadNormal()).sort((a, b) => a - b);
                lows.push({ time: sample.time, value: quantile(values, 0.1) });
                highs.push({ time: sample.time, value: quantile(values, 0.9) });
            });
            if (lows.length) bands[entry.signal] = { lows, highs };
        });
        this.#forecastsAhead = [...this.#forecastsAhead.filter((forecast) => forecast.now < now - 1e-9 && forecast.now + this.horizon > now - this.stride), { now, bands }];
        return ahead;
    }

    // The commands giving the engine a member's (or the mean's) values of the estimated parameters, which follow its states in it.
    #parameterCommands(vector) {
        const offset = this.#engine.stateIds.length;
        return this.estimatedParameters.map((parameter, index) => ({
            type: 'setParameterValue', parameterId: parameter.parameterId,
            value: Math.min(Math.max(vector[offset + index], parameter.bounds.minimum), parameter.bounds.maximum)
        }));
    }

    // After skipping anchors, the checkpoint at this one was never kept: run to it from the last cycle's logged state (or from the
    // start), on the real inputs, keeping it. With `origin` (an input reading changed before what the engine holds, see
    // #correctionPlan), run to it again from that logged state instead, making each later move's reset at its anchor again on the way.
    #catchUp(index, previous, origin = null) {
        const expected = previous ? previous.index + 1 : 0;
        if (index === expected && !origin) return [];
        // A refit or a model change since that move restarted the twin from a state of its own, which is where to run from.
        const logged = origin ?? this.#restartFrom ?? previous?.restored;
        const from = previous
            ? { type: 'restoreState', time: logged.time, values: logged.values, providerStates: logged.providerStates, ...(logged.programMemory ? { programMemory: logged.programMemory } : {}) }
            : { type: 'restoreCheckpoint', time: 0, overrides: this.outputs.flatMap((entry) => {
                const measured = this.#measurementAt(entry.signal, 0, this.#anchor(index) + this.window);
                return measured === null ? [] : [{ stateId: entry.stateId, value: measured }];
            }) };
        // The measured states each move since set at its anchor, set there again: the values it applied (a nudged state's, worked out
        // from the prediction as it was then).
        const resets = !origin ? [] : this.cycles.slice(Math.max(0, (this.#rebase?.madeAfter ?? 0) - this.#letGo))
            .filter((cycle) => cycle.anchor > logged.time + 1e-9 && cycle.anchor < this.#anchor(index) - 1e-9)
            .flatMap((cycle) => [
                { type: 'advanceTo', time: cycle.anchor, takeCheckpoints: true, discardSamples: true },
                { type: 'restoreCheckpoint', time: cycle.anchor, overrides: this.outputs.flatMap((entry) => {
                    const applied = cycle.corrections[entry.signal]?.applied;
                    return applied === null || applied === undefined ? [] : [{ stateId: entry.stateId, value: applied }];
                }) }
            ]);
        // Only the state it reaches matters: its samples, at every step of what may be hours, are not kept.
        return [from, ...resets, { type: 'advanceTo', time: this.#anchor(index), takeCheckpoints: true, discardSamples: true }];
    }

    // The model's own series for a signal in a cycle, from the restored value at the anchor through the window and the forecast, at
    // the engine's output samples (not at reading times: a bad reading at the next anchor must not move the prediction there).
    #modelSeries(cycle, signal) {
        return cycle.model[signal];
    }

    // What the jumps over the last `trendSpan` of the data say of one measured signal (docs/connectingADataSource.md, "Drift"): how fast
    // the model drifts from the readings, in its unit an hour; whether that leans to one side by more than the jumps' own scatter
    // allows; and the alarm. A jump is the drift over the time since the move before it, so the jumps added up over a span are the
    // drift over that span, whatever the time between moves: two-minute moves make each jump a fifth of a ten-minute move's, and five
    // times as many of them. Judged per move against fixed thresholds, the same drift vanished into a thermostat's scatter when the
    // moves came closer together (the lab vessel's fouling heater, called and withdrawn within a quarter of an hour). The jumps are kept
    // apart from the moves (`#recentJumps`, four spans of them, each with the trend it was judged to have), since old moves are thinned
    // or let go of.
    #trend(cycle, signal) {
        const anchor = cycle.anchor;
        const judged = this.#recentJumps[signal] ??= [];
        if (cycle.jumps[signal]) judged.push({ anchor, jump: cycle.jumps[signal].jump, over: cycle.jumps[signal].over, trend: null });
        while (judged.length > 3 && judged[0].anchor <= anchor - 4 * this.trendSpan + 1e-9) judged.shift();
        const inSpan = judged.filter((entry) => entry.anchor > anchor - this.trendSpan + 1e-9);
        const recent = inSpan.length >= 3 ? inSpan : judged.slice(-3);
        const finish = (trend) => {
            if (judged.at(-1)?.anchor === anchor) judged.at(-1).trend = trend;
            return trend;
        };
        if (recent.length < 3) return finish({ signal, ratePerHour: 0, over: 0, direction: 'none', alarm: false });
        // The drift added up move by move, from the anchor before the first jump (a jump from before `over` was recorded covers a
        // stride), and the rate as the slope of the line through all of it rather than its two ends: most of a jump's scatter is the
        // reading the move resets to, which ends one jump and starts the next and so cancels in the sum but for the first and the last,
        // and read from the ends alone the rate turned with every new reading (by 0.15 K an hour at one-minute moves on the lab vessel).
        const first = recent[0].anchor - (recent[0].over ?? this.stride);
        let total = 0;
        const accumulated = [[0, 0], ...recent.map((entry) => [(entry.anchor - first) / 3600, total += entry.jump])];
        const hours = accumulated.at(-1)[0];
        const ratePerHour = fitLine(accumulated).slope;
        // How sure that rate is, from the jumps themselves: their variance, and how one jump's error carries into the next. Where a
        // reset's reading is remembered past the next move (a vessel of water), that reading ends one jump and starts the next, the two
        // errors cancel in the sum, and the rate scatters by about one jump over the time judged, however many moves that holds
        // (measured on the lab vessel: a jump scatters by 0.1 K at every stride from one to ten minutes, and its hour's sum by under
        // 0.1 K, six jumps or sixty). Where the model forgets it within a move (a motor), each jump's error is its own and they add up.
        // Both are measured about the jumps' trend line, not their mean: when the jumps grow, the growth is the drift, and counting it
        // as scatter would hide the very thing being looked for.
        const residuals = detrended(recent.map((entry) => [entry.anchor / 3600, entry.jump]));
        const variance = residuals.reduce((sum, value) => sum + value * value, 0) / Math.max(1, residuals.length - (residuals.length < 5 ? 2 : 3));
        // How much of one jump's error carries into the next is the system's and the stride's, not the moment's: read from up to four
        // spans of jumps, in runs of at least twenty, each about its own curve (six jumps alone said it so loosely that a motor's
        // tachometer noise was called a lean). Taking each run's own curve away makes neighbours look less alike than they are, by about
        // 3/m for a run of m jumps whose errors are their own (and hardly at all for those that cancel): put back.
        const run = Math.max(20, recent.length);
        let products = 0;
        let squares = 0;
        let length = 0;
        for (let end = judged.length; end >= Math.min(run, judged.length) && end >= 8; end -= run) {
            const part = detrended(judged.slice(Math.max(0, end - run), end).map((entry) => [entry.anchor / 3600, entry.jump]));
            squares += part.reduce((sum, value) => sum + value * value, 0);
            products += part.slice(1).reduce((sum, value, index) => sum + value * part[index], 0);
            length = Math.max(length, part.length);
        }
        const carried = squares > 0 ? Math.min(1, Math.max(-0.5, (products / squares + 3 / length) / (1 - 6 / length))) : 0;
        // The slope is a weighted sum of the jumps (each weighs on the accumulated drift from its own point on), so its scatter follows.
        const meanX = accumulated.reduce((sum, [x]) => sum + x, 0) / accumulated.length;
        const spreadOfX = accumulated.reduce((sum, [x]) => sum + (x - meanX) ** 2, 0);
        const weights = new Array(recent.length);
        for (let index = recent.length - 1, after = 0; index >= 0; index -= 1) weights[index] = (after += accumulated[index + 1][0] - meanX) / spreadOfX;
        const slopeVariance = variance * Math.max(
            weights.reduce((sum, weight) => sum + weight * weight, 0) + 2 * carried * weights.slice(1).reduce((sum, weight, index) => sum + weight * weights[index], 0),
            // never surer than a single jump over the time judged allows
            1 / (hours * hours));
        // A lean must be clear of three times that, and big enough to matter: a drift that would take the model out of its tolerance
        // within the time judged, were nothing put right. Without the second, a model whose every jump is a steady few thousandths (its
        // own step error, with noise-free data) would be called drifting, and so would a model a little off in some stretches and not
        // others (the lab vessel's, by a tenth of a kelvin an hour, with the valve open or after the setpoint changed: no noise, and no
        // drift).
        const tolerance = this.tolerances[signal];
        const floor = tolerance > 0 ? tolerance / hours : 0;
        const threshold = Math.max(3 * Math.sqrt(slopeVariance), floor);
        // Once a lean is called it stays called until the rate falls below half of what called it, or changes side: one jump that happens
        // to land near zero (a thermostat that was off for that stride, say) must not make the call flicker. A new lean is called only
        // when the trend a sixth of the span before leaned the same way too, by at least half of its own threshold: on noisy readings a
        // rate passes its threshold by chance now and then, and the call came and went (a motor's tachometer, every second).
        const side = ratePerHour > 0 ? 'above' : 'below';
        const previous = this.cycles.at(-1)?.trends?.[signal];
        const earlier = judged.findLast((entry) => entry.trend && entry.anchor <= anchor - this.trendSpan / 6 + 1e-9)?.trend;
        const holding = previous?.direction === side && previous.threshold > 0 && Math.abs(ratePerHour) > previous.threshold / 2;
        const clear = Math.abs(ratePerHour) > threshold;
        const confirmed = earlier?.ratePerHour !== undefined && (earlier.ratePerHour > 0 ? 'above' : 'below') === side && Math.abs(earlier.ratePerHour) > (earlier.threshold ?? 0) / 2;
        const leaning = holding || (clear && confirmed);
        const direction = !leaning ? 'none' : side;
        // Past the warning means drifting faster than it: leaning to one side, not jumps that are large but scattered either side of
        // nothing. Once raised, the warning holds until the rate falls below half of it, as the lean does: a rate hovering at the warning
        // must not raise it and drop it move after move.
        const warnAt = this.alertAt !== null && tolerance > 0 ? this.alertAt * tolerance : Infinity;
        const alarm = leaning && (Math.abs(ratePerHour) > warnAt || (previous?.alarm === true && previous.direction === side && Math.abs(ratePerHour) > warnAt / 2));
        // The threshold kept is the one that called the lean, so holding it is judged against what called it.
        return finish({ signal, ratePerHour, over: hours * 3600, carried, direction, alarm, threshold: holding && !clear ? previous.threshold : threshold });
    }

    // After the engine died: a new one is given the state the last cycle restored, the inputs it ran on, and run up to the anchor
    // of the cycle that failed, which leaves it with the same checkpoint there the dead one had.
    async #recover(index) {
        this.#recoveries += 1;
        await this.#restart(index);
    }

    // A new engine for the current document, from a logged state (by default the one a refit last set, or else the last cycle's),
    // run on the real inputs up to the anchor of the cycle with this index.
    async #restart(index, from = null) {
        await this.#engine?.close().catch(() => {});
        await this.#startEngine();
        const last = this.cycles.at(-1);
        if (!last) return;
        const state = from ?? this.#restartFrom ?? last.restored;
        await this.#engine.run([
            ...this.#inputCommands(last.now),
            { type: 'restoreState', time: state.time, values: state.values, providerStates: state.providerStates, ...(state.programMemory ? { programMemory: state.programMemory } : {}) },
            { type: 'advanceTo', time: this.#anchor(index), takeCheckpoints: true, discardSamples: true }
        ]);
    }

    // A refit over the latest window (docs/proposals/predictionActualWindow.md, step 5): the window as a small calibration, to find
    // the tunable parameters, and the tunable initial values at its anchor, that make the window's run match its readings. Returns
    // a plan for the engine's fit (src/dataLogFit.mjs), whose time 0 is the anchor: every state starts where the last move left
    // it there, a measured one at its reading, and the inputs are what was really done. A tunable state's bounds are widened to
    // take in where it starts, as nothing better is known. The fit is run by the caller; applyRefit takes what it found.
    refitPlan({ timeStep = this.timeStep } = {}) {
        const cycle = this.cycles.at(-1);
        if (!cycle) throw new ReplayError('There is no window to refit before the first move.');
        if (cycle.restored.providerStates.length) throw new ReplayError('A node program here keeps a state of its own, which a refit cannot start from yet.');
        const document = structuredClone(this.document);
        const stateIds = this.#engine.stateIds;
        for (const state of document.nodes.flatMap((node) => node.states ?? [])) {
            const position = stateIds.indexOf(state.id);
            if (position < 0) continue;
            state.initialValue = cycle.restored.values[position];
            if (state.tuning) state.tuning = { minimum: Math.min(state.tuning.minimum, state.initialValue), maximum: Math.max(state.tuning.maximum, state.initialValue) };
        }
        const observations = [...this.#readings].flatMap(([signal, readings]) => readings.all.map((reading) => ({ signal, ...reading })));
        const plan = fitPlanFromLog(document, { header: this.header, observations }, this.mapping, { from: cycle.anchor, to: cycle.now, timeStep });
        const tunable = [
            ...(plan.document.sharedParameters ?? []).filter((parameter) => parameter.tuning).map((parameter) => ({ kind: 'parameter', id: parameter.id })),
            ...plan.document.edges.flatMap((edge) => (edge.parameters ?? []).filter((parameter) => parameter.tuning).map((parameter) => ({ kind: 'parameter', id: parameter.id }))),
            ...plan.document.nodes.flatMap((node) => [
                ...(node.states ?? []).filter((state) => state.tuning).map((state) => ({ kind: 'state', id: state.id })),
                ...(node.sourceTerms ?? []).flatMap((term) => (term.parameters ?? []).filter((parameter) => parameter.tuning).map((parameter) => ({ kind: 'parameter', id: parameter.id })))
            ])
        ];
        if (!tunable.length) throw new ReplayError('Mark the parameters, or the initial values of states the data does not reach, as tunable (with bounds) first.');
        return { ...plan, anchor: cycle.anchor, now: cycle.now, cycle: cycle.index, tunable };
    }

    // Takes what a refit found, as the fit reports it: [{ parameterId, value }], where an id is a tunable parameter's (its new value)
    // or a tunable state's (its value at the anchor of the window the fit was run on). `cycle` is the index of the move the refit was
    // planned on. The twin is started again from that move's anchor, with the new parameters and those states, and run on the real
    // inputs to where it has got to, so a twin that moved on while the fit ran takes it as well; the moves already made keep their
    // record as they were made.
    async applyRefit({ values: fitted, cycle }) {
        let refused = null;
        let takesEffect = null;
        this.#queue = this.#queue.then(async () => {
            const target = this.cycles.find((candidate) => candidate.index === cycle);
            if (!target) throw new ReplayError('The move this refit was planned on is not one this twin made.');
            const document = structuredClone(this.document);
            const parameters = [
                ...(document.sharedParameters ?? []),
                ...document.edges.flatMap((edge) => edge.parameters ?? []),
                ...document.nodes.flatMap((node) => (node.sourceTerms ?? []).flatMap((term) => term.parameters ?? []))
            ];
            const stateIdsInModel = new Set(document.nodes.flatMap((node) => (node.states ?? []).map((state) => state.id)));
            const states = {};
            for (const { parameterId, value } of fitted) {
                if (!Number.isFinite(value)) throw new ReplayError(`The refit found no finite value for ${parameterId}.`);
                if (stateIdsInModel.has(parameterId)) {
                    states[parameterId] = value;
                    continue;
                }
                const parameter = parameters.find((candidate) => candidate.id === parameterId);
                if (!parameter) throw new ReplayError(`Parameter ${parameterId} is not in the twin.`);
                parameter.value = value;
            }
            const stateIds = this.#engine.stateIds;
            const values = [...target.restored.values];
            for (const [stateId, value] of Object.entries(states)) {
                const position = stateIds.indexOf(Number(stateId));
                if (position < 0) throw new ReplayError(`State ${stateId} is not in the twin.`);
                values[position] = value;
            }
            const before = this.document;
            this.document = document;
            const from = { time: target.restored.time, values, providerStates: target.restored.providerStates, ...(target.restored.programMemory ? { programMemory: target.restored.programMemory } : {}) };
            try {
                await this.#restart(this.#nextCycle, from);
                if (JSON.stringify(this.#engine.stateIds) !== JSON.stringify(stateIds)) throw new ReplayError('A refit changes values only, not the model\'s states.');
            } catch (error) {
                // The twin goes on with the model it had.
                this.document = before;
                await this.#restart(this.#nextCycle);
                throw error;
            }
            this.#restartFrom = from;
            this.#rebase = { state: from, madeAfter: this.#letGo + this.cycles.length, afterIndex: this.cycles.at(-1).index };
            this.#refit = { fromCycle: target.index, anchor: target.anchor, states };
            // The next move is the first made with the new values; its stretch of the record starts where the latest move ended.
            takesEffect = this.cycles.at(-1).now;
        }).catch((error) => { refused = error; });
        await this.idle();
        if (refused) throw refused;
        return { takesEffect };
    }

    // A changed model (docs/proposals/controlRoom.md, "The engineer's view, and changing the model"), applied from the latest move:
    // the twin starts again from that move's anchor with it, each state that is still in the model carried across by its id, a new
    // one at its initial value, and runs on the real inputs to where it has got to. A mapped state or input parameter the change
    // removed, or a tracked parameter no longer tunable, is refused with the twin going on as it was: the mapping must be fixed
    // in the setup first, rather than part of the change applied. The estimator, if it runs, starts its ensemble again at the next
    // move, since the states it spreads may have changed. Returns what was carried: { carried, added, removed } state ids.
    async applyModel(document) {
        let refused = null;
        let outcome = null;
        this.#queue = this.#queue.then(async () => {
            const target = this.cycles.at(-1);
            if (!target) throw new ReplayError('The twin has made no move to apply a change from yet.');
            const states = new Map(document.nodes.flatMap((node) => (node.states ?? []).map((state) => [state.id, state])));
            const shared = new Set((document.sharedParameters ?? []).map((parameter) => parameter.id));
            const lost = [
                ...this.outputs.filter((entry) => !states.has(entry.stateId)).map((entry) => `${entry.signal} is compared with a state the change removes`),
                ...this.inputs.filter((entry) => !shared.has(entry.parameterId)).map((entry) => `${entry.signal} drives a shared parameter the change removes`)
            ];
            if (lost.length) throw new ReplayError(`The change was not applied: ${lost.join('; ')}. Fix the mapping in the setup first.`);
            const before = { document: this.document, estimatedParameters: this.estimatedParameters, inferredStateIds: this.inferredStateIds };
            const oldIds = this.#engine.stateIds;
            const providerStates = target.restored.providerStates.filter((entry) => document.nodes.some((node) => node.id === entry.nodeId));
            // Version 2 programs' memory: the engine matches it by what it belongs to and by field name, and leaves out what is gone.
            const programMemory = target.restored.programMemory;
            try {
                this.#useModel(document);
                await this.#engine?.close().catch(() => {});
                await this.#startEngine();
                const newIds = this.#engine.stateIds;
                const values = newIds.map((stateId) => {
                    const position = oldIds.indexOf(stateId);
                    return position >= 0 ? target.restored.values[position] : Number(states.get(stateId)?.initialValue ?? 0);
                });
                const from = { time: target.restored.time, values, providerStates, ...(programMemory ? { programMemory } : {}) };
                await this.#engine.run([
                    ...this.#inputCommands(target.now),
                    { type: 'restoreState', time: from.time, values, providerStates, ...(programMemory ? { programMemory } : {}) },
                    { type: 'advanceTo', time: this.#anchor(this.#nextCycle), takeCheckpoints: true, discardSamples: true }
                ]);
                this.#restartFrom = from;
                this.#rebase = { state: from, madeAfter: this.#letGo + this.cycles.length, afterIndex: this.cycles.at(-1).index };
                this.#ensemble = null;
                outcome = { carried: newIds.filter((stateId) => oldIds.includes(stateId)), added: newIds.filter((stateId) => !oldIds.includes(stateId)), removed: oldIds.filter((stateId) => !newIds.includes(stateId)) };
                // Where the twin's record starts with it, as for a refit.
                outcome = { ...outcome, takesEffect: target.now };
                this.#refit = { fromCycle: target.index, anchor: target.anchor, states: {}, model: outcome };
            } catch (error) {
                // The twin goes on with the model it had.
                Object.assign(this, before);
                await this.#restart(this.#nextCycle).catch(() => {});
                throw error instanceof ReplayError ? error : new ReplayError(`The change was not applied: ${error.message}`);
            }
        }).catch((error) => { refused = error; });
        await this.idle();
        if (refused) throw refused;
        return outcome;
    }

    // A run, for the engine's ordinary `run`, that does exactly what a cycle did, from the state it logged: to check the cycle on
    // its own. The inputs become the shared parameters' stored schedules, held between readings.
    freshRunFor(cycle) {
        const document = structuredClone(this.document);
        for (const entry of this.inputs) {
            const parameter = document.sharedParameters.find((candidate) => candidate.id === entry.parameterId);
            // The readings, and past now what the forecast assumed of the input.
            parameter.schedule = { interpolation: 'hold', samples: [...cycle.inputs[entry.signal], ...(cycle.projections?.[entry.signal]?.samples ?? [])].map(({ time, value }) => [time, value]) };
            delete parameter.tuning;
        }
        const stateIds = this.#engine.stateIds;
        return {
            document,
            configuration: {
                globalTimeStep: this.timeStep, outputInterval: this.timeStep, targetTime: cycle.now + this.horizon, execution: { backend: 'serial' },
                startCheckpoint: {
                    time: cycle.restored.time,
                    states: stateIds.map((stateId, position) => ({ stateId, value: cycle.restored.values[position] })),
                    providerStates: cycle.restored.providerStates.map(({ nodeId, payload }) => ({ nodeId, payload: base64(payload) })),
                    ...(cycle.restored.programMemory?.length ? { programMemory: cycle.restored.programMemory } : {})
                }
            }
        };
    }

    // Starts a sandbox from the live state at the last cycle's now, in an engine of its own: it is given the state that cycle
    // restored and the inputs it ran on, and runs its window again to reach now. The live engine is not asked for anything.
    async detach() {
        const last = this.cycles.at(-1);
        if (!last) throw new Error('There is nothing to detach from before the first cycle.');
        return Sandbox.start(this, last);
    }

    stats() {
        const made = this.#letGo + this.cycles.length;
        const modelSeconds = made * (this.window + this.horizon);
        const wallSeconds = this.#wallTotal;
        return {
            cycles: made,
            realTimeFactor: wallSeconds > 0 ? modelSeconds / wallSeconds : Infinity,
            cycleSeconds: { median: middleOf(this.#wallTimes), max: Math.max(0, this.#wallTimes.at(-1) ?? 0) },
            lagSeconds: this.cycles.length ? Math.max(0, this.#latest - this.cycles.at(-1).now) : null,
            recoveries: this.#recoveries,
            skipped: this.#skipped,
            passedOver: this.#passedOver
        };
    }

    async close() {
        this.#closed = true;
        await this.#queue.catch(() => {});
        if (this.#engine?.alive) await this.record?.write(this.#engine, { flush: true });
        await this.#engine?.close();
    }
}

// A detached copy of the live twin: its own engine, started from the live state, with no way back into the live session. Inputs
// set here are what a person tries; they are kept apart from the readings and never reach the live record.
export class Sandbox {
    #engine;
    #session;
    #followed = [];

    static async start(session, cycle) {
        const sandbox = new Sandbox();
        sandbox.#session = session;
        // The measured states, and those followed, so that what is tried is drawn on a followed state's strip too.
        sandbox.#followed = [...(session.inferredStateIds ?? [])];
        sandbox.#engine = await EngineSession.start(JSON.stringify(session.document), {
            globalTimeStep: session.timeStep, outputInterval: session.timeStep, checkpointInterval: session.stride,
            reportedStateIds: [...session.outputs.map((entry) => entry.stateId), ...sandbox.#followed], execution: { backend: 'serial' }
        }, session.engineOptions);
        await sandbox.#engine.run([
            ...session.inputs.filter((entry) => cycle.inputs[entry.signal].length).map((entry) => ({ type: 'appendInputSamples', parameterId: entry.parameterId, samples: cycle.inputs[entry.signal] })),
            { type: 'restoreState', time: cycle.restored.time, values: cycle.restored.values, providerStates: cycle.restored.providerStates, ...(cycle.restored.programMemory ? { programMemory: cycle.restored.programMemory } : {}) },
            { type: 'advanceTo', time: cycle.now, discardSamples: true }
        ]);
        sandbox.time = cycle.now;
        sandbox.tried = [];
        // Each input's value at now, as the sandbox starts from it: what its fields show.
        sandbox.startInputs = Object.fromEntries(session.inputs.map((entry) => [entry.signal, cycle.inputs[entry.signal].at(-1)?.value ?? null]));
        return sandbox;
    }

    // Sets an input from now on, in the sandbox only.
    async setInput(signal, value) {
        const entry = this.#session.inputs.find((candidate) => candidate.signal === signal);
        if (!entry) throw new Error(`${signal} is not an input of this twin.`);
        await this.#engine.appendInputs(entry.parameterId, [{ time: this.time, value }], this.time);
        this.tried.push({ time: this.time, signal, value });
    }

    // Runs ahead, and returns each measured signal's predicted series, and each followed state's as `state:<id>` (as its strip is named,
    // src/twinTabs.mjs): at most about two thousand points of it, however far and however
    // fine the step (every step is computed; every n-th is kept, and the last). An hour of a motor at a millisecond is 3.6 million steps,
    // and keeping them all, then drawing them, froze the app.
    static drawnPoints = 2000;
    async runFor(seconds) {
        const keepEvery = Math.max(1, Math.ceil(seconds / this.#session.timeStep / Sandbox.drawnPoints));
        const reply = await this.#engine.advanceTo(this.time + seconds, { keepEvery });
        this.time = reply.time;
        const series = (position) => reply.samples.map((sample) => ({ time: sample.time, value: sample.values[position] }));
        const measured = this.#session.outputs.length;
        return Object.fromEntries([
            ...this.#session.outputs.map((entry, position) => [entry.signal, series(position)]),
            ...this.#followed.map((stateId, place) => [`state:${stateId}`, series(measured + place)])
        ]);
    }

    async close() {
        await this.#engine.close();
    }
}
