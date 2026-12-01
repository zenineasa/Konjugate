/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What a result visualizer's readSeries gives (docs/addonDevelopment.md), read from the result's file: the whole of it, or any stretch of
// it in full, and of a run still going what it has so far.

import { thinnedSeries } from './signalEnvelope.mjs';

const everySo = (samples, points) => {
    const stride = Math.max(1, Math.ceil(samples.length / points));
    return stride === 1 ? samples : samples.filter((_sample, index) => index % stride === 0 || index === samples.length - 1);
};

// `signals`: the session's, with what is said of each. `reader`: the result's. `latest`: for a run still going, the last samples it gave,
// which its file may not have yet. Thinned evenly, every signal has the same times, as add-ons that draw one against another need;
// as an envelope (`thinning`), each has its own lowest and highest.
export async function readVisualizerSeries({ signals, reader, latest = [] }, signalIds, { startTime = 0, endTime = Infinity, maxPoints = 4000, thinning = 'even' } = {}) {
    const requested = new Set(signalIds);
    const asked = signals.filter(({ signalId }) => requested.has(signalId));
    const points = Math.max(2, Number(maxPoints) || 0);
    const inFile = await reader.readSeries(asked.map(({ signalId }) => signalId), { startTime, endTime, maxPoints: points, thinning });
    const fileEnd = reader.endTime ?? -Infinity;
    const newer = latest.filter(({ time }) => time > fileEnd && time >= startTime && time <= endTime);
    return asked.map((signal, place) => {
        let { samples } = inFile[place];
        if (newer.length) {
            const end = newer.flatMap(({ time, states }) => {
                const state = states.find(({ stateId }) => stateId === signal.signalId);
                return state ? [{ time: Number(time), value: Number(state.value) }] : [];
            });
            samples = [...samples, ...end];
            if (samples.length > points) samples = thinning === 'even' ? everySo(samples, points) : thinnedSeries(samples, points);
        }
        return { ...signal, samples };
    });
}
