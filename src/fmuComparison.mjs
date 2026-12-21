/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Compare with original (docs/proposals/fmuImportWorkflow.md, stage 7): an exported FMU's run, as the node it was placed as, against the
// run of the model it was exported from, output by output, by the FMU's output names and the times the two runs share. The comparison
// belongs to that one node (`original.nodeId`): another FMU, or the same FMU placed again, is not compared with a run it did not come
// from, even when its outputs have the same names. Pure, for the project window and a unit test.

// `original` is { modelName, times, outputs: { name: values }, nodeId }; `nodes` the model's nodes; `samples` the run's; `outputName(node,
// output)` an output's FMU name. { title, lines, compared } or null when there is nothing to compare (no comparison, or its node gone).
import { t } from './i18n.mjs';
import { instancePorts } from './components.mjs';

export function compareWithOriginal({ original, nodes, samples, outputName }) {
    if (!original || !samples?.length) return null;
    const node = (nodes ?? []).find((candidate) => candidate.id === original.nodeId && !candidate.deleted && candidate.implementation?.kind === 'fmi');
    if (!node) return null;
    const byTime = new Map(original.times.map((time, index) => [Number(time).toPrecision(12), index]));
    const lines = [];
    let largest = 0;
    let compared = 0;
    let where = '';
    for (const output of node.implementation.outputs ?? []) {
        const name = outputName(node, output);
        const reference = original.outputs[name];
        if (!reference) continue;
        let difference = 0;
        let count = 0;
        for (const sample of samples) {
            const index = byTime.get(Number(sample.time).toPrecision(12));
            const value = sample.states.find((state) => state.stateId === output.stateId)?.value;
            if (index === undefined || !Number.isFinite(value)) continue;
            const gap = Math.abs(value - reference[index]);
            if (gap > difference) difference = gap;
            if (gap > largest) { largest = gap; where = t('fmuComparison.where', { name, time: sample.time }); }
            count += 1;
        }
        if (!count) continue;
        compared += count;
        lines.push(difference === 0 ? t('fmuComparison.identicalLine', { name, count }) : t('fmuComparison.line', { name, count, difference: difference.toPrecision(3) }));
    }
    if (!lines.length) {
        lines.push(t('fmuComparison.noneMatched'));
    }
    const title = !compared ? t('fmuComparison.notCompared', { model: original.modelName })
        : largest === 0 ? t('fmuComparison.identical', { model: original.modelName, count: compared })
            : t('fmuComparison.largest', { model: original.modelName, difference: largest.toPrecision(3), where });
    return { title, lines, compared };
}

// Prepares plot-resolution comparison traces and finite-output metadata from a result reader without loading full-resolution samples.
export async function prepareReaderComparison(reader, { modelName, outputs, availableResultTime = Infinity, maxPoints = 4000, batchSize = 2048 } = {}) {
    if (!reader || !outputs?.length) return null;
    const stateIds = [...new Set(outputs.map((output) => Number(output.stateId)).filter(Number.isFinite))];
    if (!stateIds.length) return null;
    const allFinite = new Map(stateIds.map((stateId) => [stateId, true]));
    let sampleCount = 0;
    for await (const batch of reader.seriesBatches(stateIds, { startTime: 0, endTime: availableResultTime, batchSize })) {
        sampleCount += batch.times.length;
        for (const stateId of stateIds) {
            if (!allFinite.get(stateId)) continue;
            const values = batch.columns.get(stateId);
            if (!values) { allFinite.set(stateId, false); continue; }
            for (let index = 0; index < values.length; index += 1) {
                if (!Number.isFinite(values[index])) { allFinite.set(stateId, false); break; }
            }
        }
    }
    if (!sampleCount) return null;
    const validOutputs = outputs.filter((output) => allFinite.get(Number(output.stateId)));
    if (!validOutputs.length) return null;
    const validIds = [...new Set(validOutputs.map((output) => Number(output.stateId)))];
    const series = await reader.readSeries(validIds, { startTime: 0, endTime: availableResultTime, maxPoints });
    const byId = new Map(series.map((item) => [Number(item.signalId), item.samples]));
    const traces = {};
    const stateIdsByOutput = {};
    for (const output of validOutputs) {
        const samples = byId.get(Number(output.stateId));
        if (!samples?.length) continue;
        traces[output.name] = samples;
        stateIdsByOutput[output.name] = Number(output.stateId);
    }
    return Object.keys(traces).length ? { modelName, sampleCount, traces, stateIdsByOutput } : null;
}

async function createSeriesCursor(reader, stateIds, batchSize) {
    const iterator = reader.seriesBatches(stateIds, { batchSize });
    let batch = null;
    let row = -1;
    let done = false;
    const advance = async () => {
        if (done) return false;
        row += 1;
        while (!batch || row >= batch.times.length) {
            const next = await iterator.next();
            if (next.done) {
                batch = null;
                done = true;
                return false;
            }
            batch = next.value;
            row = 0;
        }
        return true;
    };
    await advance();
    return {
        has: () => !done && batch !== null,
        time: () => batch.times[row],
        snapshot: (ids) => {
            const values = new Map();
            for (const id of ids) values.set(id, batch.columns.get(id)?.[row]);
            return values;
        },
        value: (id) => batch.columns.get(id)?.[row],
        advance
    };
}

// Compares an original result reader and an FMU result reader in bounded memory by streaming batches.
export async function compareReadersWithOriginal({ originalReader, fmuReader, modelName, outputs, batchSize = 2048 }) {
    if (!originalReader || !fmuReader) return null;
    const validOutputs = (outputs ?? []).filter((output) => Number.isFinite(Number(output.originalStateId)) && Number.isFinite(Number(output.fmuStateId)));
    const origIds = [...new Set(validOutputs.map((output) => Number(output.originalStateId)))];
    const fmuIds = [...new Set(validOutputs.map((output) => Number(output.fmuStateId)))];
    const stats = validOutputs.map((output) => ({ ...output, difference: 0, count: 0 }));
    let largest = 0;
    let compared = 0;
    let where = '';
    if (origIds.length && fmuIds.length) {
        const keyOf = (time) => Number(time).toPrecision(12);
        const origCursor = await createSeriesCursor(originalReader, origIds, batchSize);
        const fmuCursor = await createSeriesCursor(fmuReader, fmuIds, batchSize);
        while (origCursor.has() && fmuCursor.has()) {
            const origTime = origCursor.time();
            const fmuTime = fmuCursor.time();
            const origKey = keyOf(origTime);
            const fmuKey = keyOf(fmuTime);
            if (origKey === fmuKey) {
                let origValues = origCursor.snapshot(origIds);
                while (await origCursor.advance() && keyOf(origCursor.time()) === origKey) {
                    origValues = origCursor.snapshot(origIds);
                }
                do {
                    const matchedTime = fmuCursor.time();
                    for (const item of stats) {
                        const refValue = origValues.get(Number(item.originalStateId));
                        const fmuValue = fmuCursor.value(Number(item.fmuStateId));
                        if (!Number.isFinite(refValue) || !Number.isFinite(fmuValue)) continue;
                        const gap = Math.abs(fmuValue - refValue);
                        if (gap > item.difference) item.difference = gap;
                        if (gap > largest) { largest = gap; where = t('fmuComparison.where', { name: item.name, time: matchedTime }); }
                        item.count += 1;
                        compared += 1;
                    }
                } while (await fmuCursor.advance() && keyOf(fmuCursor.time()) === origKey);
            } else if (origTime < fmuTime) {
                await origCursor.advance();
            } else {
                await fmuCursor.advance();
            }
        }
    }
    const lines = stats.filter((item) => item.count > 0).map((item) => (
        item.difference === 0
            ? t('fmuComparison.identicalLine', { name: item.name, count: item.count })
            : t('fmuComparison.line', { name: item.name, count: item.count, difference: item.difference.toPrecision(3) })
    ));
    if (!lines.length) lines.push(t('fmuComparison.noneMatched'));
    const title = !compared ? t('fmuComparison.notCompared', { model: modelName })
        : largest === 0 ? t('fmuComparison.identical', { model: modelName, count: compared })
            : t('fmuComparison.largest', { model: modelName, difference: largest.toPrecision(3), where });
    return { title, lines, compared };
}

// ---- Open it and compare (docs/proposals/ssp.md, The round trip) ------------------------------------------------------------------
// A project's run against the run of the SSP it was exported as, opened as a project: states matched by name, at the times both runs
// have. A state's name is its node's and its own, after the components it is in ("Sub.Pass.y"); in the opened project the part
// Konjugate built is one FMU node whose states are named as the original's ("Room.Temperature"), so a state named with a dot is also
// known by that name in the system it stands in.

// Each state of `document` (a project document; components expanded, as the canvas keeps them) by name: Map(name → state id).
export function sspStateNames(document) {
    const subsystems = new Map((document?.subsystems ?? []).map((subsystem) => [subsystem.id, subsystem]));
    const pathOf = (subsystemId) => {
        const names = [];
        for (let current = subsystems.get(subsystemId ?? null); current; current = subsystems.get(current.parentSubsystemId ?? null)) {
            if (current.definitionId != null || current.definitionKey != null) names.unshift(current.name);
        }
        return names;
    };
    const names = new Map();
    const later = [];
    for (const node of document?.nodes ?? []) {
        if (node.deleted) continue;
        const path = pathOf(node.subsystemId);
        for (const state of node.states ?? []) {
            const name = [...path, node.name, state.name].join('.');
            if (!names.has(name)) names.set(name, state.id);
            if (node.implementation?.kind === 'fmi' && String(state.name).includes('.')) later.push([[...path, state.name].join('.'), state.id]);
        }
    }
    for (const [name, id] of later) if (!names.has(name)) names.set(name, id);
    return names;
}

// Other names a state of `document` is known by in an SSP whose components are FMUs of their own (Components as their own FMUs): a
// component instance's port, by its instance's path and the port's name, which is the name of the FMU's output. Map(state id → [names]).
export function sspStateAliases(document) {
    const aliases = new Map();
    const subsystems = new Map((document?.subsystems ?? []).map((subsystem) => [subsystem.id, subsystem]));
    for (const instance of document?.subsystems ?? []) {
        if (instance.definitionId == null || instance.deleted) continue;
        const path = [];
        for (let current = instance; current; current = subsystems.get(current.parentSubsystemId ?? null)) {
            if (current.definitionId != null || current.definitionKey != null) path.unshift(current.name);
        }
        let ports;
        try { ports = instancePorts(document, instance.id); } catch { continue; }
        for (const port of ports) {
            const list = aliases.get(port.stateId) ?? [];
            list.push([...path, port.name].join('.'));
            aliases.set(port.stateId, list);
        }
    }
    return aliases;
}

// A difference in the last bits: the first one a few units in the last place of the state's own size over the run (a value passing
// near zero keeps the size of the values around it), and none grown past a millionth of a millionth of its state's size as it is
// carried through the model. `largestUlps` says how far it went, for a test to hold it closer.
const ulpsOf = (a, b, size) => Math.abs(a - b) / (Number.EPSILON * Math.max(Math.abs(a), Math.abs(b), size));
const lastBits = (a, b, size) => ulpsOf(a, b, size) <= 4;
const carriedLastBits = (a, b, size) => Math.abs(a - b) <= 1e-12 * Math.max(Math.abs(a), Math.abs(b), size);
// Two values the same: equal numbers, both NaN, or the same infinity.
const sameValue = (a, b) => a === b || (Number.isNaN(a) && Number.isNaN(b));
const timeKey = (time) => Number(time).toPrecision(12);
const runSettings = (settings) => settings ? { globalTimeStep: Number(settings.globalTimeStep), outputInterval: Number(settings.outputInterval) } : null;

// The two runs compared: { status, title, lines, compared, values, mismatches, largest, largestUlps, first, identical, lastBitsOnly,
// notInExport, timesDiffer, settingsDiffer }. `original` and `opened` are each { document, samples, settings? } (settings: the run's
// { globalTimeStep, outputInterval }); `modelName` names the original. The FMU Konjugate builds rounds each equation as Konjugate's own
// run does (src/codeExport.mjs, KONJUGATE_AS_INTERPRETED), so the two are expected to be identical; a difference in the last bits only
// is said to be that, with no cause named. Every state of the original found in the opened project is compared at every time of the original's run: a value
// missing there, or not a number where the original has one, is a difference, and so are runs at different times or with other
// settings. A state the opened project does not show (inside the FMU Konjugate built) is listed, and the title says the comparison
// left it out.
// `addedDelays`: the one-step delays the export added (Components as their own FMUs: a cut at each connection at a component's port), so
// differences are expected: the title says how many, that differences of that order are expected, and the largest; a state missing or
// not a number is still a difference none expected.
export function compareSspRuns({ original, opened, modelName, addedDelays = 0 }) {
    const originalNames = sspStateNames(original.document);
    const originalAliases = addedDelays > 0 ? sspStateAliases(original.document) : new Map();
    const openedNames = sspStateNames(opened.document);
    const originalSamples = original.samples ?? [];
    const openedSamples = opened.samples ?? [];
    const openedByTime = new Map(openedSamples.map((sample) => [timeKey(sample.time), sample]));
    const originalTimes = new Set(originalSamples.map((sample) => timeKey(sample.time)));
    const timesDiffer = openedSamples.length !== originalSamples.length || openedSamples.some((sample) => !originalTimes.has(timeKey(sample.time)));
    const settingsBefore = runSettings(original.settings);
    const settingsAfter = runSettings(opened.settings);
    const settingsDiffer = Boolean(settingsBefore && settingsAfter) && (settingsBefore.globalTimeStep !== settingsAfter.globalTimeStep || settingsBefore.outputInterval !== settingsAfter.outputInterval);
    const valueIn = (sample, id) => sample?.states?.find((state) => state.stateId === id)?.value;
    // A project's port is the SSP's system connector of the same name, which the opened project keeps as its port: a state that is a
    // port is also found by its port's name (the FMU Konjugate built names a port's output after the port).
    const originalPortOf = new Map((original.document?.component?.ports ?? []).map((port) => [port.stateId, port.name]));
    const openedPortState = new Map((opened.document?.component?.ports ?? []).map((port) => [port.name, port.stateId]));
    let largest = 0;
    let largestAt = null;
    let largestUlps = 0;
    let first = null;
    let values = 0;
    let mismatches = 0;
    let firstMismatch = null;
    let allLastBits = true;
    const compared = [];
    const notInExport = [];
    for (const [name, originalId] of originalNames) {
        const openedId = openedNames.get(name) ?? openedPortState.get(originalPortOf.get(originalId))
            ?? (originalAliases.get(originalId) ?? []).map((alias) => openedNames.get(alias)).find((id) => id !== undefined);
        if (openedId === undefined) { notInExport.push(name); continue; }
        let size = 0;
        for (const sample of originalSamples) { const value = valueIn(sample, originalId); if (Number.isFinite(value)) size = Math.max(size, Math.abs(value)); }
        for (const sample of originalSamples) {
            values += 1;
            const a = valueIn(sample, originalId);
            const b = valueIn(openedByTime.get(timeKey(sample.time)), openedId);
            if (typeof a === 'number' && typeof b === 'number' && sameValue(a, b)) continue;
            if (!Number.isFinite(a) || !Number.isFinite(b)) {
                mismatches += 1;
                if (!firstMismatch || sample.time < firstMismatch.time) firstMismatch = { name, time: sample.time, original: a ?? null, opened: b ?? null };
                continue;
            }
            const gap = Math.abs(a - b);
            if (!carriedLastBits(a, b, size)) allLastBits = false;
            largestUlps = Math.max(largestUlps, ulpsOf(a, b, size));
            if (gap > largest) { largest = gap; largestAt = { name, time: sample.time }; }
            if (!first || sample.time < first.time) first = { name, time: sample.time, original: a, opened: b, lastBits: lastBits(a, b, size) };
        }
        compared.push(name);
    }
    const lines = [];
    const notComparedLine = notInExport.length ? t('sspComparison.notInExport', { count: notInExport.length, names: notInExport.slice(0, 8).join(', ') + (notInExport.length > 8 ? ', …' : '') }) : null;
    const exact = values > 0 && largest === 0 && mismatches === 0 && !timesDiffer && !settingsDiffer;
    const identical = exact && !notInExport.length;
    const lastBitsOnly = values > 0 && largest > 0 && mismatches === 0 && !timesDiffer && !settingsDiffer && allLastBits && first.lastBits;
    let status;
    let title;
    if (!values) {
        status = 'notCompared';
        title = t('sspComparison.notCompared', { model: modelName });
    } else if (settingsDiffer) {
        status = 'settingsDiffer';
        title = t('sspComparison.settingsDiffer', { model: modelName, step: settingsBefore.globalTimeStep, output: settingsBefore.outputInterval, openedStep: settingsAfter.globalTimeStep, openedOutput: settingsAfter.outputInterval });
    } else if (timesDiffer) {
        status = 'timesDiffer';
        title = t('sspComparison.timesDiffer', { model: modelName, count: originalSamples.length, openedCount: openedSamples.length });
    } else if (mismatches) {
        status = 'missing';
        title = t('sspComparison.missing', { model: modelName, count: mismatches, name: firstMismatch.name, time: firstMismatch.time });
    } else if (addedDelays > 0 && !exact) {
        status = 'delays';
        title = t('sspComparison.delays', { model: modelName, count: addedDelays, difference: largest.toPrecision(3), name: largestAt.name, time: largestAt.time });
        lines.push(t('sspComparison.first', { name: first.name, time: first.time, original: first.original, opened: first.opened }));
    } else if (exact) {
        status = identical ? 'identical' : 'identicalPartial';
        title = identical ? t('sspComparison.identical', { model: modelName, states: compared.length, count: values })
            : t('sspComparison.identicalPartial', { model: modelName, states: compared.length, count: values, left: notInExport.length });
    } else if (lastBitsOnly) {
        status = notInExport.length ? 'lastBitsPartial' : 'lastBits';
        title = t('sspComparison.lastBits', { model: modelName, difference: largest.toPrecision(3), name: largestAt.name, time: largestAt.time });
        lines.push(t('sspComparison.lastBitsRounding'));
    } else {
        status = 'different';
        title = t('sspComparison.largest', { model: modelName, difference: largest.toPrecision(3), name: largestAt.name, time: largestAt.time });
        lines.push(t('sspComparison.first', { name: first.name, time: first.time, original: first.original, opened: first.opened }));
    }
    if (addedDelays > 0 && exact) lines.push(t('sspComparison.delaysNone', { count: addedDelays }));
    if (status !== 'notCompared' && status !== 'different' && status !== 'delays' && status !== 'lastBits' && status !== 'lastBitsPartial' && largest > 0 && first) lines.push(t('sspComparison.first', { name: first.name, time: first.time, original: first.original, opened: first.opened }));
    if (notComparedLine) lines.push(notComparedLine);
    if (values && !identical) lines.push(t('sspComparison.counted', { states: compared.length, count: values }));
    return { status, title, lines, compared: compared.length, values, mismatches, largest, largestUlps, first, identical, lastBitsOnly, notInExport, timesDiffer, settingsDiffer };
}
