/* Copyright © 2026 Zenin Easa Panthakkalakath */

import { messagePart, t } from './i18n.mjs';

// A shared parameter's stored schedule, `{ interpolation: "linear" | "hold", samples: [[time, value], ...] }` (see
// docs/projectSchema.md), as the canvas edits it: written as text, one sample per line, so a column pair pasted from a
// spreadsheet or a CSV file is a schedule as it stands. Pure functions.

export const scheduleInterpolations = Object.freeze(['linear', 'hold']);

// The ways a live parameter can be scheduled, with the number each has in protocol/engineProtocol.proto
// (ParameterScheduleMode). The one list the command encoder, the adapter's checks and the controls read from.
export const scheduleModeNumbers = Object.freeze({ step: 1, ramp: 2, pulse: 3, piecewise: 4, waveform: 5 });

// What the engine could always do, for an engine that does not report its own list (one from before waveforms).
export const originalScheduleModes = Object.freeze(['step', 'ramp', 'pulse']);

// The waveform shapes, with their WaveformShape numbers in the same file, and what each is called on screen.
export const waveformShapes = Object.freeze({
    sine: { number: 1, label: 'Sine' },
    square: { number: 2, label: 'Square' },
    triangle: { number: 3, label: 'Triangle' },
    sawtooth: { number: 4, label: 'Sawtooth' },
    noise: { number: 5, label: 'Noise' }
});

// splitmix64 on BigInts, the same mixing as engine/src/executionPlan.cpp's mixBits(), so noise previews as the engine will draw it.
const bits64 = (1n << 64n) - 1n;
function mixBits(input) {
    let value = (input + 0x9E3779B97F4A7C15n) & bits64;
    value = ((value ^ (value >> 30n)) * 0xBF58476D1CE4E5B9n) & bits64;
    value = ((value ^ (value >> 27n)) * 0x94D049BB133111EBn) & bits64;
    return value ^ (value >> 31n);
}

// A waveform's value `elapsed` seconds after it starts, around `baseValue`. This is a second copy of the engine's
// evaluateParameterSchedule() (engine/src/executionPlan.cpp), which is the truth and is what a run uses: it exists so a
// control can draw the waveform before it is started, and tests/engine/parameterWaveforms.mjs compares the two against a
// real run for every shape, so they cannot drift apart unnoticed. `duration` is how long it lasts, 0 for the rest of the run.
export function waveformValue({ shape, amplitude, frequency, phaseDegrees = 0, dutyCycle = 0, seed = 0, duration = 0 }, baseValue, elapsed) {
    if (elapsed < 0 || (duration > 0 && elapsed >= duration)) return baseValue;
    let unit;
    if (shape === 'noise') {
        const index = BigInt(Math.floor(elapsed * frequency));
        unit = Number(mixBits(BigInt(seed) ^ mixBits(index)) >> 11n) * (2 / 9007199254740992) - 1;
    } else {
        const cycles = elapsed * frequency + phaseDegrees / 360;
        const fraction = cycles - Math.floor(cycles);
        if (shape === 'sine') unit = Math.sin(2 * Math.PI * cycles);
        else if (shape === 'square') unit = fraction < (dutyCycle > 0 ? dutyCycle : 0.5) ? 1 : -1;
        else if (shape === 'triangle') unit = fraction < 0.25 ? 4 * fraction : fraction < 0.75 ? 2 - 4 * fraction : 4 * fraction - 4;
        else unit = 2 * (fraction + 0.5 - Math.floor(fraction + 0.5)) - 1;
    }
    return baseValue + amplitude * unit;
}

// What to draw for a waveform before it is started: its values over the window that shows it best (the duration if it has
// one, otherwise a couple of periods, or a few dozen draws of noise), the same window for the time axis, and the lowest
// and highest the waveform can reach. Returns null while the waveform is not a sound one.
export function waveformPreview(waveform, baseValue, pointCount = 240) {
    if (waveformProblem(waveform)) return null;
    const { shape, frequency, duration = 0 } = waveform;
    const natural = shape === 'noise' ? 24 / frequency : frequency > 0 ? 2 / frequency : 1;
    const window = duration > 0 ? duration : natural;
    const values = Array.from({ length: pointCount }, (_, index) => {
        const time = (window * index) / (pointCount - 1);
        // Just inside the end of the window, which the waveform has already left by then.
        return waveformValue(waveform, baseValue, Math.min(time, window * (1 - 1e-9)));
    });
    return { window, values, low: baseValue - waveform.amplitude, high: baseValue + waveform.amplitude };
}

// A waveform as a person sets it: a shape, a peak deviation from the parameter's value, how often it repeats (Hz) and
// where in its cycle it starts (degrees); square also a duty cycle and noise a seed (so the same run can be repeated).
// Returns what is wrong with it, or null.
export function waveformProblem(schedule) {
    if (!(schedule?.shape in waveformShapes)) return t('parameterSchedule.waveform.shape');
    const { amplitude, frequency, phaseDegrees = 0, dutyCycle = 0, seed = 0, duration = 0 } = schedule;
    if (!Number.isFinite(amplitude) || amplitude < 0) return t('parameterSchedule.waveform.amplitude');
    if (!Number.isFinite(frequency) || frequency < 0) return t('parameterSchedule.waveform.frequency');
    if (schedule.shape === 'noise' && !(frequency > 0)) return t('parameterSchedule.waveform.noiseFrequency');
    if (!Number.isFinite(phaseDegrees)) return t('parameterSchedule.waveform.phase');
    if (!Number.isFinite(dutyCycle) || dutyCycle < 0 || dutyCycle >= 1) return t('parameterSchedule.waveform.dutyCycle');
    if (!Number.isSafeInteger(seed) || seed < 0) return t('parameterSchedule.waveform.seed');
    if (!Number.isFinite(duration) || duration < 0) return t('parameterSchedule.waveform.duration');
    return null;
}

// "time, value" per line; a comma, semicolon, tab or spaces between the two. Blank lines are skipped, and so is a first
// line that is not two numbers (a header). Returns { samples } or { error, line }.
export function parseScheduleText(text) {
    const samples = [];
    const lines = String(text ?? '').split(/\r?\n/);
    for (const [index, raw] of lines.entries()) {
        const line = raw.trim();
        if (!line) continue;
        const parts = line.split(/\s*[,;\t]\s*|\s+/).filter(Boolean);
        const numbers = parts.map(Number);
        const isSample = parts.length === 2 && numbers.every(Number.isFinite);
        if (!isSample) {
            if (!samples.length && index === lines.findIndex((candidate) => candidate.trim())) continue;
            return { error: t('parameterSchedule.lineNotSample', { line: String(index + 1), text: line }), line: index + 1 };
        }
        samples.push(numbers);
    }
    return { samples };
}

export function scheduleText(samples = []) {
    return samples.map(([time, value]) => `${time}, ${value}`).join('\n');
}

// Why a schedule cannot be stored, or '' when it can: the engine's own rules (parameterScheduleInvalid).
export function scheduleError(schedule) {
    const problem = scheduleProblem(schedule);
    return problem ? t(problem.messageKey, problem.values) : '';
}

// The same, as a message part (src/i18n.mjs) for a message that says it in its own language, or null.
export function scheduleProblem(schedule) {
    if (!scheduleInterpolations.includes(schedule?.interpolation)) return messagePart('parameterSchedule.chooseInterpolation');
    const samples = Array.isArray(schedule.samples) ? schedule.samples : [];
    if (!samples.length) return messagePart('parameterSchedule.addSample');
    for (const [index, sample] of samples.entries()) {
        if (!Array.isArray(sample) || sample.length !== 2 || !sample.every(Number.isFinite)) return messagePart('parameterSchedule.sampleNotPair', { sample: String(index + 1) });
        if (index && !(sample[0] > samples[index - 1][0])) return messagePart('parameterSchedule.timesIncrease', { sample: String(index + 1), time: String(sample[0]), previous: String(index), previousTime: String(samples[index - 1][0]) });
    }
    return null;
}

// One line saying what a schedule does, for showing beside it.
export function scheduleSummary(schedule) {
    const samples = schedule?.samples ?? [];
    if (!samples.length) return t('parameterSchedule.summary.none');
    const values = samples.map((sample) => sample[1]);
    return t(schedule.interpolation === 'hold' ? 'parameterSchedule.summary.held' : 'parameterSchedule.summary.linear', {
        count: samples.length, n: String(samples.length), first: String(samples[0][0]), last: String(samples.at(-1)[0]), low: String(Math.min(...values)), high: String(Math.max(...values))
    });
}

// A stored schedule's value at a time, as the engine reads it (docs/projectSchema.md, `schedule`): the nearest sample's before the first
// and after the last; between two, the earlier one's for `hold`, and interpolated for `linear`.
export function scheduleValueAt({ interpolation, samples }, time) {
    const next = samples.findIndex(([at]) => at > time);
    if (next === 0) return samples[0][1];
    if (next < 0) return samples.at(-1)[1];
    const [from, value] = samples[next - 1];
    if (interpolation === 'hold') return value;
    const [to, following] = samples[next];
    return value + (following - value) * ((time - from) / (to - from));
}

// The part of an engine command that holds it until the run reaches `applyAt` (EngineCommand.apply_at), checked: nothing when it is
// not given, so the command is carried out at once.
export function heldUntil(applyAt) {
    if (applyAt === undefined || applyAt === null) return {};
    if (!Number.isFinite(applyAt) || applyAt < 0) throw new Error('A change can only be held until a time that is a finite, non-negative number.'); // i18n-ignore: the model passed validation before this: a bug if a person ever meets it
    return applyAt > 0 ? { applyAt } : {};
}

// The engine command that starts a schedule on a live parameter during a run, checked first: the same for the desktop's engine process
// (src/engineAdapter.mjs) and the web edition's (src/webEngineLiveShim.mjs), so a schedule one refuses the other refuses too.
export function parameterScheduleCommand(parameterId, schedule) {
    if (!(schedule?.mode in scheduleModeNumbers)) throw new Error('Unsupported parameter schedule mode.'); // i18n-ignore: the model passed validation before this: a bug if a person ever meets it
    const startTime = Number(schedule.startTime ?? 0);
    const duration = Number(schedule.duration ?? 0);
    const targetValue = Number(schedule.targetValue ?? 0);
    const baseValue = Number(schedule.baseValue ?? 0);
    if (![startTime, duration, targetValue, baseValue].every(Number.isFinite)) {
        throw new Error('A parameter schedule requires finite numeric fields.'); // i18n-ignore: the model passed validation before this: a bug if a person ever meets it
    }
    const samples = schedule.mode === 'piecewise' ? (schedule.samples ?? []).map((sample) => ({
        time: Number(sample.time), value: Number(sample.value)
    })) : undefined;
    if (schedule.mode === 'piecewise') {
        if (samples.length < 2) throw new Error('A piecewise parameter schedule requires at least two samples.'); // i18n-ignore: the model passed validation before this: a bug if a person ever meets it
        if (!samples.every((sample) => Number.isFinite(sample.time) && Number.isFinite(sample.value))) {
            throw new Error('A piecewise parameter schedule requires finite numeric samples.'); // i18n-ignore: the model passed validation before this: a bug if a person ever meets it
        }
    }
    const waveform = schedule.mode === 'waveform' ? schedule.waveform : undefined;
    if (schedule.mode === 'waveform') {
        const problem = waveformProblem({ ...waveform, duration });
        if (problem) throw new Error(problem);
    }
    return { type: 'scheduleParameterValue', parameterId, mode: schedule.mode, startTime, duration, targetValue, baseValue, samples, waveform };
}
