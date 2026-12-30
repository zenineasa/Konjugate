/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The incompressible pump suction line (examples/pumpSuctionIncompressible.kjt, the example as it ships): three inertial pipes in series
// from a tank to a reciprocating pump, the two junctions' and the pump's pressures balances of the pipes' flows, so continuity holds on
// Rate states alone and is differentiated once (index 2; docs/proposals/algebraicConstraints.md, Higher index). The pump draws
// Q(t) = Q_mean π min(1, t / t_ramp) max(0, sin(2π f t)), so every flow is Q(t) and every pressure what the pipes' momentum equations need:
//   I1 Q' = P_tank + S1 − F1(Q) − P_manifold,  I2 Q' = P_manifold − F2(Q) − P_branch,  I3 Q' = P_branch − F3(Q) − P_pump
// References: SciPy's Radau on the index-1 form (benchmarks/reference/generateReferences.py, reference.json) and OpenModelica's own index
// reduction of the same equations written in Modelica (benchmarks/reference/openModelicaReferences.mjs, openModelica.json).
// Compared: the three flows, the three found pressures, the tank's pressure and the NPSH readouts at every sample over 20 s; continuity
// held at every sample (the flows apart); what the run reports it reduced.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { errorMetrics } from '../../lib/metrics.mjs';
import { loadModel, trajectory } from '../../lib/engine.mjs';
import { createChecks, engineRun, linePlot, referenceAgreement, referenceData, resultRow, series } from '../../lib/study.mjs';

export const directory = import.meta.dirname;
export const modelPath = join(directory, '..', '..', '..', 'examples', 'pumpSuctionIncompressible.kjt');
// The example is benchmarked as it ships: no model of the problem's own.
export const models = {};

const methodKey = (variant) => ({ dormandPrince54: 'Adaptive', rodas5p: 'Stiff', rungeKutta4: 'RungeKutta4' })[variant.method];

// The compared states, in reference.json's columns: q1, q2, q3, manifold, branch and pump pressures, tank, npshHead, pressureAveraged, npshDesign.
async function stateIds() {
    const document = await loadModel(modelPath);
    const id = (name, symbol) => document.nodes.find((node) => node.name === name).states.find((state) => state.symbol === symbol).id;
    return [
        id('Suction Line 1', 'flowRate'), id('Suction Line 2', 'flowRate'), id('Suction Line 3', 'flowRate'),
        id('Suction Manifold Junction', 'pressure'), id('Branch Junction', 'pressure'), id('Pump', 'pressure'),
        id('Tank', 'pressure'), id('Pump', 'npshHead'), id('Pump', 'pressureAveraged'), id('Pump', 'npshDesign')
    ];
}

const groups = { flows: [0, 1, 2], pressures: [3, 4, 5, 6], readouts: [7, 8, 9] };
const columns = (samples, indexes) => samples.map((row) => indexes.map((index) => row[index]));

export async function evaluate({ engine, config }) {
    const { add, checks } = createChecks(config.thresholds);
    const rows = [];
    const plots = [];
    const data = referenceData(directory);
    if (!data) throw new Error('fluid/pumpSuction needs its reference.json (benchmarks/reference/generateReferences.py fluid/pumpSuction).');
    const radau = data.cases.radau;
    const openModelicaPath = join(directory, 'openModelica.json');
    const openModelica = existsSync(openModelicaPath) ? JSON.parse(readFileSync(openModelicaPath, 'utf8')) : null;
    const ids = await stateIds();
    const run = engineRun(config.run);
    const traces = {};
    for (const variant of config.variants) {
        const result = await engine.run(modelPath, variant, run);
        if (result.times.length !== radau.times.length || result.times.some((t, k) => Math.abs(t - radau.times[k]) > 1e-9)) throw new Error('fluid/pumpSuction: the samples are not at the reference\'s times.');
        const numeric = trajectory(result, ids);
        traces[methodKey(variant)] = numeric;
        const key = methodKey(variant);
        for (const [group, indexes] of Object.entries(groups)) {
            const errors = errorMetrics(columns(numeric, indexes), columns(radau.states, indexes));
            rows.push(resultRow({ caseName: `Incompressible pump suction: ${group} against SciPy Radau`, model: 'pumpSuctionIncompressible', variant, run, errors, work: result.work,
                unit: { flows: 'm³/s', pressures: 'Pa', readouts: 'm, Pa, m' }[group] }));
            add(`${group}${key}`, errors.relativeError, `Incompressible pump suction, ${group}: Konjugate against SciPy Radau on the index-1 form, largest error relative to range, ${result.integration?.method ?? variant.method}`);
        }
        const apart = Math.max(...numeric.map((row) => Math.max(Math.abs(row[0] - row[1]), Math.abs(row[1] - row[2]))));
        const flowRange = Math.max(...radau.states.map((row) => row[2]));
        add(`continuity${key}`, apart / flowRange, `Incompressible pump suction: the three pipes' flows apart at any sample, relative to the largest flow (continuity held), ${variant.method}`);
    }
    if (openModelica) {
        const againstRadau = referenceAgreement(openModelica.states, radau.states);
        add('openModelicaAgainstRadau', againstRadau, `OpenModelica (${openModelica.provenance.openModelica}, IDA at ${openModelica.tolerance}, its own index reduction) against SciPy Radau, relative to each column's magnitude`);
        const errors = errorMetrics(traces.Adaptive, openModelica.states);
        rows.push({ ...resultRow({ caseName: 'Incompressible pump suction: Konjugate (Adaptive) against OpenModelica', model: 'pumpSuctionIncompressible', variant: config.variants[0], run, errors, unit: 'm³/s, Pa, m' }), note: 'OpenModelica\'s own index reduction of the same equations, IDA at 1e-10' });
        add('openModelicaAdaptive', errors.relativeError, 'Incompressible pump suction: Konjugate (Adaptive) against OpenModelica, largest difference relative to range, every compared state');
    }
    const window = radau.times.map((t, k) => [t, k]).filter(([t]) => t >= 16 - 1e-9).map(([, k]) => k);
    const npsh = window.map((k) => radau.states[k][7]);
    plots.push(linePlot({
        id: 'pumpSuctionPressure', title: 'Incompressible pump suction: the pump\'s pressure', subtitle: 'Found at every instant from continuity, differentiated once; SciPy Radau on the index-1 form beside Konjugate',
        xLabel: 'Time (s)', yLabel: 'Pump suction pressure (Pa)',
        series: [series('SciPy Radau (index-1 form)', 'reference', radau.times, radau.states.map((row) => row[5])), series('Konjugate, Adaptive', 'dormandPrince54', radau.times, traces.Adaptive.map((row) => row[5]))]
    }));
    return {
        rows, checks, plots,
        notes: [
            `The pump's demand has corners (the ramp's end at 1 s and each half-wave's start and end), where the pressures jump: the run locates them as events, and the reference integrates between them. Settled (16–20 s), npshHead ranges ${Math.min(...npsh).toFixed(2)}–${Math.max(...npsh).toFixed(2)} m, its mean ${(npsh.reduce((a, b) => a + b, 0) / npsh.length).toFixed(2)} m.`,
            'The flows of an incompressible line with a prescribed demand are the demand itself; what the index reduction must get right is the pressures, found from the flows\' accelerations, and projection keeps continuity to rounding.'
        ]
    };
}
