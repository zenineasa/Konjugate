/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Compare with original (docs/proposals/fmuImportWorkflow.md, stage 7): an exported FMU's run, as the node it was placed as, against the
// run of the model it was exported from, output by output, by the FMU's output names and the times the two runs share. The comparison
// belongs to that one node (`original.nodeId`): another FMU, or the same FMU placed again, is not compared with a run it did not come
// from, even when its outputs have the same names. Pure, for the project window and a unit test.

// `original` is { modelName, times, outputs: { name: values }, nodeId }; `nodes` the model's nodes; `samples` the run's; `outputName(node,
// output)` an output's FMU name. { title, lines, compared } or null when there is nothing to compare (no comparison, or its node gone).
import { t } from './i18n.mjs';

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
