/* Copyright © 2026 Zenin Easa Panthakkalakath */

import test from 'node:test';
import assert from 'node:assert/strict';
import { nearestSampleIndex, nodeResultSeries, paddedRange, renderBeforeAfterComparison, renderMeasuredVsSimulatedComparison, ResultPlot, withResetJumps, zoomRangeFromRelayout } from '../src/renderer/resultPlot.mjs';

test('nodeResultSeries produces plot-independent state histories for one node', () => {
    const node = {
        id: 1,
        states: [
            { id: 2, label: 'Temperature', symbol: 'T', unit: 'K' },
            { id: 3, label: 'Pressure', symbol: 'p', unit: 'Pa' }
        ]
    };
    const result = { samples: [
        { time: 0, states: [{ stateId: 2, value: 300 }, { stateId: 4, value: 4 }, { stateId: 3, value: 100 }] },
        { time: 1, states: [{ stateId: 2, value: 310 }, { stateId: 3, value: 120 }] }
    ] };

    assert.deepEqual(nodeResultSeries(result, node), [
        { nodeId: 1, stateId: 2, name: 'Temperature', symbol: 'T', unit: 'K', samples: [{ time: 0, value: 300 }, { time: 1, value: 310 }] },
        { nodeId: 1, stateId: 3, name: 'Pressure', symbol: 'p', unit: 'Pa', samples: [{ time: 0, value: 100 }, { time: 1, value: 120 }] }
    ]);
});

test('nodeResultSeries only attaches branchLabel when the caller actually passes one', () => {
    const node = { id: 1, states: [{ id: 2, label: 'Temperature', symbol: 'T', unit: 'K' }] };
    const result = { samples: [{ time: 0, states: [{ stateId: 2, value: 300 }] }] };
    assert.equal('branchLabel' in nodeResultSeries(result, node)[0], false);
    assert.equal(nodeResultSeries(result, node, 'Baseline')[0].branchLabel, 'Baseline');
});

test('nearestSampleIndex selects the closest result sample', () => {
    const samples = [{ time: 0 }, { time: 0.5 }, { time: 1.5 }];
    assert.equal(nearestSampleIndex(samples, 0.31), 1);
    assert.equal(nearestSampleIndex(samples, 1.4), 2);
    assert.equal(nearestSampleIndex(samples, -1), 0);
    assert.equal(nearestSampleIndex([], 1), -1);
});

test('paddedRange keeps data away from plot boundaries', () => {
    assert.deepEqual(paddedRange([0, 10], 0.1), [-1, 11]);
    assert.deepEqual(paddedRange([5, 5], 0.1), [4, 6]);
    assert.equal(paddedRange([]), undefined);
});

test('result plots expose click-to-toggle legends even for one series', async () => {
    const previousPlotly = globalThis.Plotly;
    let renderedLayout;
    globalThis.Plotly = {
        react: async (element, traces, layout) => { renderedLayout = layout; }
    };
    try {
        await new ResultPlot({}).render([{
            name: 'Temperature', symbol: 'T', unit: 'K', samples: [{ time: 0, value: 300 }]
        }]);
    } finally {
        globalThis.Plotly = previousPlotly;
    }
    assert.equal(renderedLayout.showlegend, true);
    assert.equal(renderedLayout.legend.itemclick, 'toggle');
    assert.equal(renderedLayout.legend.itemdoubleclick, 'toggleothers');
});

test('a single-branch render leaves trace naming and coloring exactly as before branches existed', async () => {
    const previousPlotly = globalThis.Plotly;
    let renderedTraces;
    globalThis.Plotly = { react: async (element, traces) => { renderedTraces = traces; } };
    try {
        await new ResultPlot({}).render([
            { name: 'Temperature', symbol: 'T', unit: 'K', samples: [{ time: 0, value: 300 }] }
        ]);
    } finally {
        globalThis.Plotly = previousPlotly;
    }
    assert.equal(renderedTraces[0].name, 'T');
    assert.equal(renderedTraces[0].line.color, undefined);
});

test('a multi-branch render colors and labels traces by branch, from the supplied branchColors map', async () => {
    const previousPlotly = globalThis.Plotly;
    let renderedTraces;
    globalThis.Plotly = { react: async (element, traces) => { renderedTraces = traces; } };
    const branchColors = new Map([['Baseline', '#3987e5'], ['Fork at 2 s', '#d95926']]);
    try {
        await new ResultPlot({}).render([
            { name: 'Angle', symbol: 'θ', unit: 'rad', samples: [{ time: 0, value: 1 }], branchLabel: 'Baseline' },
            { name: 'Angle', symbol: 'θ', unit: 'rad', samples: [{ time: 0, value: 1.5 }], branchLabel: 'Fork at 2 s' }
        ], 0, { branchColors });
    } finally {
        globalThis.Plotly = previousPlotly;
    }
    assert.deepEqual(renderedTraces.map((trace) => trace.name), ['θ (Baseline)', 'θ (Fork at 2 s)']);
    assert.deepEqual(renderedTraces.map((trace) => trace.line.color), ['#3987e5', '#d95926']);
});

// Calls `draw` with a stand-in Plotly and gives back what it was asked to draw.
async function drawnWith(draw) {
    const previousPlotly = globalThis.Plotly;
    const drawn = {};
    const record = async (element, traces, layout, config) => Object.assign(drawn, { traces, layout, config });
    globalThis.Plotly = { react: record, newPlot: record };
    try {
        await draw();
    } finally {
        globalThis.Plotly = previousPlotly;
    }
    return drawn;
}

const car = [
    { name: 'Position', symbol: 'x', unit: 'm', samples: [{ time: 0, value: 0 }, { time: 10, value: 120 }] },
    { name: 'Speed', symbol: 'v', unit: 'm/s', samples: [{ time: 0, value: 5 }, { time: 10, value: 14 }] }
];

test('each unit is read against its own y axis, titled with that unit', async () => {
    // A desktop node card's plot (the card is 440 px wide): no phone, so the desktop layout.
    const { traces, layout } = await drawnWith(() => new ResultPlot({ clientWidth: 420 }).render(car));
    assert.deepEqual(traces.map((trace) => trace.yaxis), ['y', 'y2']);
    assert.equal(layout.yaxis.title.text, 'm');
    assert.equal(layout.yaxis2.title.text, 'm/s');
    assert.equal(layout.yaxis2.overlaying, 'y');
    assert.equal(layout.xaxis.title.text, 'Time (s)');
    // The speed's axis shows its own scale: a curve without one reads as drawn against the position's.
    assert.notEqual(layout.yaxis2.showticklabels, false);
    assert.deepEqual(layout.yaxis.range.map(Math.round), [-10, 130]);
    assert.ok(layout.yaxis2.range[1] < 20, 'The speed axis spans the speeds, not the positions.');
    assert.equal(layout.showlegend, true);
    assert.ok(layout.margin.r >= 42, 'The right axis has room for its ticks.');
});

test('states of one unit share an axis, whatever order the units come in', async () => {
    const { traces, layout } = await drawnWith(() => new ResultPlot({ clientWidth: 420 }).render([car[1], car[0], { ...car[1], symbol: 'w' }]));
    assert.deepEqual(traces.map((trace) => trace.yaxis), ['y', 'y2', 'y']);
    assert.equal(layout.yaxis.title.text, 'm/s');
    assert.equal(layout.yaxis2.title.text, 'm');
    assert.equal(layout.yaxis3, undefined);
});

test('a tuning\'s before and after reads each unit against its own axis', async () => {
    const entries = [
        { name: 'x', unit: 'm', times: [0, 1], before: [0, 10], after: [0, 12] },
        { name: 'v', unit: 'm/s', times: [0, 1], before: [5, 6], after: [5, 7] }
    ];
    const { traces, layout } = await drawnWith(() => renderBeforeAfterComparison({}, entries));
    assert.deepEqual(traces.map((trace) => trace.yaxis ?? 'y'), ['y', 'y', 'y2', 'y2']);
    assert.equal(layout.yaxis.title.text, 'm');
    assert.equal(layout.yaxis2.title.text, 'm/s');
    assert.equal(layout.yaxis2.overlaying, 'y');
});

test('measured against simulated gives each unit its own axis, in the plot and in the residual', async () => {
    const entries = [
        { name: 'x', unit: 'm', times: [0, 1], measured: [0, 10], simulated: [0, 11] },
        { name: 'v', unit: 'm/s', times: [0, 1], measured: [5, 6], simulated: [5, 6.5] }
    ];
    const { traces, layout } = await drawnWith(() => renderMeasuredVsSimulatedComparison({}, entries));
    const axisOf = (name) => traces.filter((trace) => trace.name.startsWith(name) || trace.name.startsWith(`${name}:`)).map((trace) => trace.yaxis ?? 'y');
    const [x, v] = [axisOf('x'), axisOf('v')];
    // Simulated, measured, residual per entry.
    assert.equal(x[0], x[1]);
    assert.equal(v[0], v[1]);
    assert.notEqual(x[0], v[0], 'Position and speed share no axis.');
    assert.notEqual(x[2], v[2], 'Their residuals share no axis.');
    const layoutOf = (id) => layout[id === 'y' ? 'yaxis' : `yaxis${id.slice(1)}`];
    assert.equal(layoutOf(x[0]).title.text, 'm');
    assert.equal(layoutOf(v[0]).title.text, 'm/s');
    assert.equal(layoutOf(v[0]).overlaying, x[0]);
    assert.equal(layoutOf(v[2]).overlaying, x[2]);
    assert.deepEqual(layoutOf(x[2]).domain, [0, 0.2]);
});

test('one unit alone is drawn as before: a single y axis', async () => {
    const entries = [{ name: 'x', unit: 'm', times: [0, 1], measured: [0, 10], simulated: [0, 11] }];
    const { traces, layout } = await drawnWith(() => renderMeasuredVsSimulatedComparison({}, entries));
    assert.deepEqual([...new Set(traces.map((trace) => trace.yaxis ?? 'y'))].sort(), ['y', 'y2']);
    assert.equal(layout.yaxis3, undefined);
});

test('zoomRangeFromRelayout parses zoom/pan and reset events while ignoring cursor relayouts', () => {
    assert.deepEqual(zoomRangeFromRelayout({ 'xaxis.range[0]': 5, 'xaxis.range[1]': 2 }), [2, 5]);
    assert.deepEqual(zoomRangeFromRelayout({ 'xaxis.range': [1.5, 4.5] }), [1.5, 4.5]);
    assert.equal(zoomRangeFromRelayout({ 'xaxis.autorange': true }), null);
    assert.equal(zoomRangeFromRelayout({ shapes: [] }), undefined);
});

test('ResultPlot debounces zoom relayouts, preserves xRange, and filters reset jumps to the visible range', async () => {
    const previousPlotly = globalThis.Plotly;
    const listeners = new Map();
    const element = {
        clientWidth: 420,
        on: (event, fn) => listeners.set(event, fn),
        removeAllListeners: (event) => listeners.delete(event)
    };
    let lastLayout = null;
    globalThis.Plotly = {
        react: async (_el, _traces, layout) => { lastLayout = layout; },
        relayout: () => {},
        purge: () => {}
    };
    const zooms = [];
    const plot = new ResultPlot(element, {
        zoomDebounceMs: 15,
        onZoom: (range) => zooms.push(range)
    });
    try {
        await plot.render(
            [{ name: 'x', symbol: 'x', unit: 'm', samples: [{ time: 2, value: 1 }, { time: 4, value: 3 }] }],
            2,
            { xRange: [2, 4] }
        );
        assert.deepEqual(lastLayout.xaxis.range, [2, 4]);
        const relayout = listeners.get('plotly_relayout');
        relayout({ shapes: [] });
        relayout({ 'xaxis.range[0]': 1, 'xaxis.range[1]': 3 });
        relayout({ 'xaxis.range[0]': 2, 'xaxis.range[1]': 2.5 });
        await new Promise((resolve) => setTimeout(resolve, 40));
        assert.deepEqual(zooms, [[2, 2.5]]);
        relayout({ 'xaxis.autorange': true });
        await new Promise((resolve) => setTimeout(resolve, 40));
        assert.deepEqual(zooms, [[2, 2.5], null]);
    } finally {
        plot.clear();
        globalThis.Plotly = previousPlotly;
    }

    const zoomed = withResetJumps(
        [{ stateId: 7, samples: [{ time: 5, value: 10 }, { time: 6, value: 12 }] }],
        { integration: { eventList: [{ resetId: 1, stateId: 7, time: 1, before: 0, after: 1 }, { resetId: 2, stateId: 7, time: 5.5, before: 10, after: 20 }] } }
    );
    assert.deepEqual(zoomed[0].samples, [
        { time: 5, value: 10 },
        { time: 5.5, value: 10 },
        { time: 5.5, value: 20 },
        { time: 6, value: 12 }
    ]);
    assert.deepEqual(zoomed[0].resetTimes, [5.5]);
});
