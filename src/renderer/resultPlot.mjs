/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// branchLabel is undefined for every caller comparing nothing (the overwhelmingly common single-
// branch inspector view) -- it only matters to ResultPlot.render's branch-coloring path below,
// which only activates once more than one distinct label is actually present in a render() call.
export function nodeResultSeries(result, node, branchLabel) {
    if (!result?.samples?.length || !node?.states?.length) return [];
    const samplesByState = new Map(node.states.map((state) => [state.id, []]));
    result.samples.forEach((sample) => {
        sample.states.forEach((state) => samplesByState.get(state.stateId)?.push({
            time: Number(sample.time),
            value: Number(state.value)
        }));
    });
    return node.states.map((state) => ({
        nodeId: node.id,
        stateId: state.id,
        name: state.label,
        symbol: state.symbol,
        unit: state.unit ?? '',
        samples: samplesByState.get(state.id) ?? [],
        ...(branchLabel !== undefined ? { branchLabel } : {})
    })).filter((series) => series.samples.length);
}

// A result's resets (docs/proposals/resetAtEvent.md): each { time, resetId, stateId, round, before, after }, from its event list (the first
// thousand events of a whole-model run, or the first thousand resets under Euler, node by node); and whether more fired than it lists.
export function resetEvents(result) {
    return [...(result?.integration?.eventList ?? []), ...(result?.resetsAtSubsteps?.eventList ?? [])].filter((event) => event.resetId !== undefined);
}

export function resetsBeyondList(result) {
    const fired = Number(result?.integration?.resets ?? result?.resetsAtSubsteps?.fired ?? 0);
    return fired > resetEvents(result).length;
}

// A state set by resets drawn with its jumps: at each reset's instant its value just before and just after, so the line goes straight up or
// down there instead of across the jump from one sample to the next. Each series also carries its reset instants (`resetTimes`), drawn as
// faint ticks on the time axis, and whether the list ran out (`resetsBeyondList`): past it the plot shows the samples alone.
export function withResetJumps(series, result) {
    const events = resetEvents(result);
    if (!events.length) return series;
    const byState = new Map();
    for (const event of events) {
        const key = Number(event.stateId);
        if (!byState.has(key)) byState.set(key, []);
        byState.get(key).push(event);
    }
    for (const list of byState.values()) list.sort((left, right) => left.time - right.time || (left.round ?? 0) - (right.round ?? 0));
    const beyond = resetsBeyondList(result);
    return series.map((item) => {
        const jumps = byState.get(Number(item.stateId));
        if (!jumps) return item;
        const minTime = item.samples[0]?.time ?? -Infinity;
        const maxTime = item.samples.at(-1)?.time ?? Infinity;
        const samples = [];
        let next = 0;
        while (next < jumps.length && jumps[next].time < minTime) next += 1;
        const shownResetTimes = [];
        for (const sample of item.samples) {
            while (next < jumps.length && jumps[next].time <= sample.time) {
                shownResetTimes.push(jumps[next].time);
                samples.push({ time: jumps[next].time, value: Number(jumps[next].before) }, { time: jumps[next].time, value: Number(jumps[next].after) });
                next += 1;
            }
            samples.push(sample);
        }
        const resetTimes = [...new Set(shownResetTimes.length ? shownResetTimes : jumps.filter((jump) => jump.time >= minTime && jump.time <= maxTime).map((jump) => jump.time))];
        return { ...item, samples, resetTimes, ...(beyond ? { resetsBeyondList: true } : {}) };
    });
}

// Same field-reading convention as nodeResultSeries() above, but keyed directly by an explicit
// list of state ids rather than one node's states -- useful when the states of interest span
// multiple nodes, as a digital-twin tuning CSV's mapped columns generally do.
export function resultSeriesForStateIds(result, stateIds) {
    const samplesByState = new Map(stateIds.map((id) => [id, []]));
    if (!result?.samples?.length) return samplesByState;
    result.samples.forEach((sample) => {
        sample.states.forEach((state) => samplesByState.get(state.stateId)?.push({
            time: Number(sample.time),
            value: Number(state.value)
        }));
    });
    return samplesByState;
}

export function nearestSampleIndex(samples, time) {
    if (!samples.length) return -1;
    let low = 0;
    let high = samples.length - 1;
    while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (Number(samples[middle].time) < time) low = middle + 1;
        else high = middle;
    }
    if (low === 0) return 0;
    return Math.abs(Number(samples[low].time) - time) < Math.abs(Number(samples[low - 1].time) - time)
        ? low : low - 1;
}

export function paddedRange(values, paddingRatio = 0.08) {
    const finiteValues = values.map(Number).filter(Number.isFinite);
    if (!finiteValues.length) return undefined;
    const minimum = Math.min(...finiteValues);
    const maximum = Math.max(...finiteValues);
    const span = maximum - minimum;
    const padding = span
        ? span * paddingRatio
        : Math.max(Math.abs(minimum) * paddingRatio, 1);
    return [minimum - padding, maximum + padding];
}


import { t } from '../i18n.mjs';
import { digitsShown, plotSeparators } from './valueFormat.mjs';
import { plotColors } from '../plotColors.mjs';
import { isPhoneLayout } from './phoneLayout.mjs';

// A value in a plot's tooltip as every shown number is written (docs/proposals/numberDisplay.md): the Digits shown setting's digits,
// and the language's decimal separator, for the tooltips and the axes alike.
const hoverFormat = () => `.${digitsShown()}g`;

// Whether a plot is a phone's: on a phone a legend of a node's nine states, laid out as it is for a desktop, fills the whole plot, and the
// toolbar's buttons are bigger than the curves they sit on. Asked of the layout, not of the plot's width: a desktop's node card is
// 440 px wide, and a plot narrower than some width taken for a phone's lost its legend and its extra axes' scales on every desktop (a
// car's speed, its axis unlabelled, read as drawn against the position's).
export function isNarrowPlot() {
    return isPhoneLayout();
}

const axisKey = (id) => (id === 'y' ? 'yaxis' : `yaxis${id.slice(1)}`);

// One y axis per unit, so a curve is only ever read against its own unit's scale. The first unit's axis is `base` (the plot's own,
// on the left); each further unit's overlays it on the right, the next ones a little further in, numbered from `firstExtra`. `axis` is
// what every one of them has, `ranges` (unit → [low, high]) a range for a unit's axis, `titled` whether each says its unit.
// Returns each unit's axis id (for a trace's `yaxis`) and the layout's entries for them.
export function unitAxes(units, { base = 'y', firstExtra = 2, axis = {}, ranges, titled = true } = {}) {
    const ids = new Map();
    const layout = {};
    units.forEach((unit, index) => {
        const id = index ? `y${firstExtra + index - 1}` : base;
        ids.set(unit, id);
        layout[axisKey(id)] = {
            ...axis,
            ...(titled && unit ? { title: { text: unit, standoff: 4 } } : {}),
            ...(ranges?.get(unit) ? { range: ranges.get(unit) } : {}),
            // tickmode 'auto': each unit's axis picks its own round ticks (plotly 4 otherwise syncs an overlaying axis to the first one's grid).
            ...(index ? { overlaying: base, side: 'right', anchor: 'free', position: Math.max(.74, 1 - (index - 1) * .08), tickmode: 'auto', gridcolor: 'rgba(0,0,0,0)' } : {})
        };
    });
    return { ids, layout };
}

// The right margin for `count` units' axes: room for the outermost extra axis's ticks and title, and more for each one further in.
const unitAxesRightMargin = (count) => (count > 1 ? 56 + 42 * (count - 2) : 18);

// Lays `layout` and `config` out for a phone: the legend is left to chips under the plot (a legend of a node's nine states, laid out by
// Plotly in a plot this narrow, is a column that fills it); dragging pans (a finger is not a mouse's box-select); the toolbar is left off;
// and the extra y axes (one per unit, drawn on the right) keep their curves but not their tick labels, which at a phone's width pile on
// top of one another.
export function fitPlotToNarrowScreen(layout, config) {
    layout.showlegend = false;
    layout.margin = { ...layout.margin, t: 12, b: 38, r: 14 };
    layout.dragmode = 'pan';
    config.displayModeBar = false;
    for (const key of Object.keys(layout)) {
        if (/^yaxis[2-9]$/.test(key)) layout[key] = { ...layout[key], showticklabels: false, title: undefined };
    }
}

// One chip per curve under a narrow plot: its colour, its name, and a tap that shows or hides the curve.
const chipColors = ['#1f77b4', '#ff7f0e', '#2ca02c', '#d62728', '#9467bd', '#8c564b', '#e377c2', '#7f7f7f', '#bcbd22', '#17becf'];

// Extracts an x-axis zoom/pan range ([min, max]) or zoom reset (null) from a Plotly relayout event, or undefined when the
// event did not change the x-axis range (for example, moving the cursor shape).
export function zoomRangeFromRelayout(event) {
    if (!event || typeof event !== 'object') return undefined;
    if (event['xaxis.autorange'] === true) return null;
    const range = Array.isArray(event['xaxis.range']) ? event['xaxis.range']
        : ('xaxis.range[0]' in event && 'xaxis.range[1]' in event) ? [event['xaxis.range[0]'], event['xaxis.range[1]']] : null;
    if (!range || range.length < 2) return undefined;
    const start = Number(range[0]);
    const end = Number(range[1]);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return undefined;
    return start <= end ? [start, end] : [end, start];
}

export class ResultPlot {
    constructor(element, { onSeek, onZoom, zoomDebounceMs = 120 } = {}) {
        this.element = element;
        this.onSeek = onSeek;
        this.onZoom = onZoom;
        this.zoomDebounceMs = zoomDebounceMs;
        this.zoomTimer = null;
        this.isRendering = false;
        this.rendered = false;
    }

    // branchColors: Map<branchLabel, hex> -- only consulted when more than one distinct
    // branchLabel is present across series (the N-way branch comparison overlay); a single-branch
    // render (every existing caller) is byte-identical to before this parameter existed, since
    // series items with no branchLabel never populate more than one entry in branchLabels below.
    // `traces` as Plotly was given them; none removes the chips.
    drawChipLegend(traces) {
        this.chips?.remove();
        this.chips = null;
        if (!traces.length || !this.element.parentNode) return;
        const chips = document.createElement('div');
        chips.className = 'plotChips';
        traces.forEach((trace, index) => {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'plotChip';
            chip.setAttribute('aria-pressed', 'true');
            const swatch = document.createElement('i');
            swatch.style.background = trace.line?.color ?? chipColors[index % chipColors.length];
            chip.append(swatch, trace.name);
            chip.addEventListener('click', () => {
                const shown = chip.getAttribute('aria-pressed') !== 'true';
                chip.setAttribute('aria-pressed', String(shown));
                globalThis.Plotly.restyle(this.element, { visible: shown }, [index]);
            });
            chips.append(chip);
        });
        this.element.after(chips);
        this.chips = chips;
    }

    async render(series, currentTime = 0, { branchColors, xRange = null } = {}) {
        if (!globalThis.Plotly) throw new Error('Plotly.js is unavailable.');
        const unitOf = (item) => item.unit || t('results.plot.value');
        const units = [...new Set(series.map(unitOf))];
        const ranges = new Map(units.map((unit) => [unit, paddedRange(series
            .filter((item) => unitOf(item) === unit)
            .flatMap((item) => item.samples.map((sample) => sample.value)))]));
        const axes = unitAxes(units, { axis: { gridcolor: plotColors.grid, zerolinecolor: plotColors.zeroLine }, ranges });
        const times = series.flatMap((item) => item.samples.map((sample) => sample.time));
        const branchLabels = new Set(series.map((item) => item.branchLabel).filter(Boolean));
        const colorByBranch = branchLabels.size > 1 ? branchColors : null;
        const traces = series.map((item) => ({
            type: 'scatter',
            mode: 'lines',
            name: colorByBranch ? `${item.symbol} (${item.branchLabel})` : item.symbol,
            x: item.samples.map((sample) => sample.time),
            y: item.samples.map((sample) => sample.value),
            yaxis: axes.ids.get(unitOf(item)),
            line: { width: 2, ...(colorByBranch ? { color: colorByBranch.get(item.branchLabel) } : {}) },
            hovertemplate: `${item.name}${colorByBranch ? ` (${item.branchLabel})` : ''}<br>%{y:${hoverFormat()}} ${item.unit}<br>t = %{x:${hoverFormat()}} s<extra></extra>`
        }));
        const layout = {
            autosize: true, separators: plotSeparators(),
            margin: { l: 48, r: unitAxesRightMargin(units.length), t: 42, b: 38 },
            paper_bgcolor: 'rgba(0,0,0,0)',
            plot_bgcolor: plotColors.plotBackground,
            font: { color: plotColors.label, family: 'system-ui, sans-serif', size: 9 },
            hovermode: 'x unified',
            showlegend: true,
            legend: {
                orientation: 'h', x: 0, y: 1.08, yanchor: 'bottom',
                tracegroupgap: 8,
                itemclick: 'toggle',
                itemdoubleclick: 'toggleothers'
            },
            xaxis: { title: { text: t('results.plot.time') }, range: xRange ?? paddedRange(times, 0.04), gridcolor: plotColors.grid, zerolinecolor: plotColors.zeroLine },
            ...axes.layout,
            shapes: [this.cursorShape(currentTime)]
        };
        // Each reset's instant, a faint tick on the time axis (withResetJumps); and, past the event list's first thousand, a word that the
        // rest are drawn from the samples.
        const resetTimes = [...new Set(series.flatMap((item) => item.resetTimes ?? []))];
        this.tickShapes = resetTimes.map((time) => ({
            type: 'line', x0: time, x1: time, y0: 0, y1: 0.04, yref: 'paper', layer: 'below',
            line: { color: plotColors.zeroLine, width: 1 }
        }));
        layout.shapes.push(...this.tickShapes);
        if (series.some((item) => item.resetsBeyondList)) {
            layout.annotations = [{ text: t('results.plot.resetsBeyondList'), xref: 'paper', yref: 'paper', x: 1, y: 0, xanchor: 'right', yanchor: 'bottom',
                showarrow: false, font: { size: 9, color: plotColors.label } }];
        }
        const config = { responsive: true, displaylogo: false, scrollZoom: true, modeBarButtonsToRemove: ['lasso2d', 'select2d'] };
        if (isNarrowPlot()) {
            // With the axes' labels gone, the unit is what says which axis a curve is read against.
            if (units.length > 1) traces.forEach((trace, index) => { trace.name = `${trace.name} (${unitOf(series[index])})`; });
            fitPlotToNarrowScreen(layout, config);
        }
        this.isRendering = true;
        try {
            await globalThis.Plotly.react(this.element, traces, layout, config);
        } finally {
            this.isRendering = false;
        }
        this.drawChipLegend(isNarrowPlot() ? traces : []);
        this.element.removeAllListeners?.('plotly_click');
        this.element.on?.('plotly_click', (event) => {
            const time = Number(event.points?.[0]?.x);
            if (Number.isFinite(time)) this.onSeek?.(time);
        });
        this.element.removeAllListeners?.('plotly_relayout');
        this.element.on?.('plotly_relayout', (event) => {
            if (this.isRendering || !this.onZoom) return;
            const range = zoomRangeFromRelayout(event);
            if (range === undefined) return;
            if (this.zoomTimer !== null) clearTimeout(this.zoomTimer);
            this.zoomTimer = setTimeout(() => {
                this.zoomTimer = null;
                this.onZoom?.(range);
            }, this.zoomDebounceMs);
        });
        this.rendered = true;
    }

    cursorShape(time) {
        return {
            type: 'line', x0: time, x1: time, y0: 0, y1: 1, yref: 'paper',
            line: { color: '#62e1d5', width: 1.5, dash: 'dot' }
        };
    }

    setCursor(time) {
        if (!this.rendered) return;
        globalThis.Plotly.relayout(this.element, { shapes: [this.cursorShape(time), ...(this.tickShapes ?? [])] });
    }

    clear() {
        if (this.zoomTimer !== null) {
            clearTimeout(this.zoomTimer);
            this.zoomTimer = null;
        }
        this.element.removeAllListeners?.('plotly_relayout');
        if (this.rendered) globalThis.Plotly?.purge(this.element);
        this.drawChipLegend([]);
        this.rendered = false;
    }
}

// Konjugate's own validated categorical slots 1 (blue) and 2 (orange) -- see the dataviz skill's
// reference palette, dark-mode column, passed through the palette's six-check validator against
// this app's real panel surface (#111d27): worst adjacent CVD Delta E 9.4, normal-vision 26.5,
// both >= 3:1 contrast. A same-hue lighten/darken pair was tried first and, in real use, wasn't
// distinguishable enough -- two genuinely different hues read far more clearly at a glance.
const simulatedColor = plotColors.model;
const measuredColor = plotColors.measured;

// A one-shot, static comparison for the digital-twin tuning review step: measured versus
// simulated (with the just-fitted parameter values applied) for each mapped signal, plus a
// residual (simulated - measured) sub-trace on its own subplot underneath. Deliberately a plain
// function rather than a ResultPlot method -- ResultPlot's
// seek/cursor interaction exists for the main live-run view, which this static, review-only
// comparison does not need. Its axes are the same as the live view's, though: each unit its own
// (unitAxes), in the plot and in the residual, so mapped signals of different units are never
// read against one scale.
//
// Color now carries *measured vs. simulated* (fixed blue/orange, consistent across every entry),
// not which signal -- reinforcing the dotted/solid distinction rather than a separate per-signal
// identity. That's a deliberate trade: with more than one mapped entry, color no longer
// disambiguates *which* signal is which (every entry's simulated line is blue, every measured
// line is orange) -- the legend/hover still do, via each label carrying the entry's name (see
// labelFor) whenever there's more than one entry, but two entries plotted close together are only
// told apart by that label, not by hue. Revisit with small multiples if that turns out to matter
// in practice; today's real usage is one mapped signal at a time.
//
// entries: [{ name, unit, times: number[], measured: number[], simulated: number[], tolerance? }] -- times,
// measured and simulated must already be the same length and index-paired per entry. An entry with a
// `tolerance` (a replayed data log's) also draws it either side of zero on the residual, so the
// stretches where the model was out of step can be seen. `simulatedLabel` names the model's line.
// `measuredLabel` and `residualLabel` name the other line and the difference.
export async function renderMeasuredVsSimulatedComparison(element, entries, { simulatedLabel = t('results.compare.simulated'), measuredLabel = t('results.compare.measured'), residualLabel = t('results.compare.residual') } = {}) {
    if (!globalThis.Plotly) throw new Error('Plotly.js is unavailable.');
    const labelFor = (entry, kind) => (entries.length > 1 ? `${entry.name}: ${kind}` : kind);
    const units = [...new Set(entries.map((entry) => entry.unit ?? ''))];
    const axis = { gridcolor: plotColors.grid, zerolinecolor: plotColors.zeroLine, automargin: true };
    const plotAxes = unitAxes(units, { base: 'y', firstExtra: 3, axis: { ...axis, domain: [0.32, 1] } });
    const residualAxes = unitAxes(units, { base: 'y2', firstExtra: 2 + units.length, axis: { ...axis, domain: [0, 0.2] }, titled: false });
    const traces = entries.flatMap((entry) => {
        const unitSuffix = entry.unit ? ` ${entry.unit}` : '';
        const plotAxis = plotAxes.ids.get(entry.unit ?? '');
        const residualAxis = residualAxes.ids.get(entry.unit ?? '');
        const span = entry.times.length ? [entry.times[0], entry.times.at(-1)] : [];
        const band = entry.tolerance > 0 ? [entry.tolerance, -entry.tolerance].map((level) => ({
            type: 'scatter', mode: 'lines', name: t('results.compare.tolerance', { name: entry.name }), showlegend: false, hoverinfo: 'skip',
            x: span, y: span.map(() => level), xaxis: 'x2', yaxis: residualAxis,
            line: { width: 1, dash: 'dash', color: measuredColor }
        })) : [];
        return [
            ...band,
            // Simulated is listed first and Measured second so Plotly, which draws traces in
            // array order (later = on top), draws the dotted measured line on top of the solid
            // simulated one -- with the reverse order the solid line was covering the dots
            // wherever the two nearly overlapped. legendrank keeps the legend itself reading
            // Measured-then-Simulated (ground truth first) independent of this draw order.
            {
                type: 'scatter', mode: 'lines', name: labelFor(entry, simulatedLabel), legendrank: 2,
                x: entry.times, y: entry.simulated, yaxis: plotAxis,
                line: { width: 2, color: simulatedColor },
                hovertemplate: `${entry.name}: ${simulatedLabel}<br>%{y:${hoverFormat()}}${unitSuffix}<br>t = %{x:${hoverFormat()}} s<extra></extra>`
            },
            {
                type: 'scatter', mode: 'lines', name: labelFor(entry, measuredLabel), legendrank: 1,
                x: entry.times, y: entry.measured, yaxis: plotAxis,
                line: { width: 2, dash: 'dot', color: measuredColor },
                hovertemplate: `${entry.name}: ${measuredLabel}<br>%{y:${hoverFormat()}}${unitSuffix}<br>t = %{x:${hoverFormat()}} s<extra></extra>`
            },
            {
                type: 'scatter', mode: 'lines', name: `${entry.name}: ${residualLabel}`, showlegend: false,
                x: entry.times, y: entry.times.map((_, sampleIndex) => entry.simulated[sampleIndex] - entry.measured[sampleIndex]),
                xaxis: 'x2', yaxis: residualAxis,
                line: { width: 2, color: simulatedColor },
                hovertemplate: `${entry.name}: ${residualLabel}<br>%{y:${hoverFormat()}}${unitSuffix}<br>t = %{x:${hoverFormat()}} s<extra></extra>`
            }
        ];
    });
    const allTimes = entries.flatMap((entry) => entry.times);
    const layout = {
        autosize: true, separators: plotSeparators(),
        margin: { l: 48, r: unitAxesRightMargin(units.length), t: 34, b: 34 },
        paper_bgcolor: 'rgba(0,0,0,0)',
        plot_bgcolor: plotColors.plotBackground,
        font: { color: plotColors.label, family: 'system-ui, sans-serif', size: 9 },
        hovermode: 'x unified',
        showlegend: true,
        legend: { orientation: 'h', x: 0, y: 1.14, yanchor: 'bottom', tracegroupgap: 12 },
        xaxis: { range: paddedRange(allTimes, 0.04), gridcolor: plotColors.grid, zerolinecolor: plotColors.zeroLine, anchor: 'y', automargin: true },
        xaxis2: { matches: 'x', gridcolor: plotColors.grid, zerolinecolor: plotColors.zeroLine, anchor: 'y2', automargin: true },
        ...plotAxes.layout,
        ...residualAxes.layout,
        // A horizontal paper-referenced annotation instead of a rotated yaxis2.title: a rotated
        // title needs vertical room along its own axis span to draw, and this subplot's domain
        // (20% of a container that's already only ~250px of actual plotting area) isn't tall
        // enough for one -- confirmed by screenshot, the title silently never rendered at any
        // margin setting. A horizontal label has no such constraint and reads better here anyway.
        annotations: [{
            text: residualLabel, xref: 'paper', yref: 'paper', x: 0, y: 0.2,
            xanchor: 'left', yanchor: 'bottom', showarrow: false,
            font: { color: plotColors.label, size: 9 }
        }]
    };
    await globalThis.Plotly.newPlot(element, traces, layout, {
        responsive: true,
        displaylogo: false,
        scrollZoom: true,
        modeBarButtonsToRemove: ['lasso2d', 'select2d']
    });
}

// Two runs compared state by state (Compare live and fitted): a panel per state, each with its own scale, and under it the difference on a
// scale of its own. One axis per unit put a state and its standard deviation (k-effective near 0.97, its deviation near 0.002, both without
// a unit) on one scale, where both read as flat. Colour and dash say which run, as in renderMeasuredVsSimulatedComparison; each panel says
// its state. entries: [{ name, unit, times, measured, simulated }], index-paired; `measuredLabel` names the first run (dotted),
// `simulatedLabel` the second (solid), `residualLabel` second minus first. The element is made tall enough for every panel.
export async function renderComparisonPanels(element, entries, { simulatedLabel, measuredLabel, residualLabel, panelHeight = 190 }) {
    if (!globalThis.Plotly) throw new Error('Plotly.js is unavailable.');
    const count = Math.max(1, entries.length);
    const titleRoom = 22;
    const legendRoom = 30;
    const bottomRoom = 34;
    const inner = count * (panelHeight + titleRoom);
    element.style.height = `${legendRoom + bottomRoom + inner}px`;
    const axis = { gridcolor: plotColors.grid, zerolinecolor: plotColors.zeroLine, automargin: true, exponentformat: 'e' };
    const allTimes = entries.flatMap((entry) => entry.times);
    // Domains are fractions of the area inside the margins: the legend sits in the top margin, the time axis in the bottom one.
    const slot = 1 / count;
    const title = titleRoom / inner;
    const layout = {
        autosize: true, separators: plotSeparators(), margin: { l: 56, r: 14, t: legendRoom, b: bottomRoom }, paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: plotColors.plotBackground,
        font: { color: plotColors.label, family: 'system-ui, sans-serif', size: 9 }, hovermode: 'x unified', showlegend: true,
        legend: { orientation: 'h', x: 0, y: 1, yanchor: 'bottom' }, annotations: []
    };
    const traces = [];
    entries.forEach((entry, index) => {
        const unitSuffix = entry.unit ? ` ${entry.unit}` : '';
        const top = 1 - index * slot - title;
        const bottom = 1 - (index + 1) * slot + 0.35 * title;
        const span = top - bottom;
        const plot = 2 * index + 1;
        const difference = plot + 1;
        const name = (number) => (number === 1 ? '' : String(number));
        layout[`xaxis${name(plot)}`] = { ...axis, anchor: `y${name(plot)}`, showticklabels: false, ...(index ? { matches: 'x' } : { range: paddedRange(allTimes, 0.04) }) };
        layout[`xaxis${name(difference)}`] = { ...axis, anchor: `y${name(difference)}`, matches: 'x', showticklabels: index === entries.length - 1,
            ...(index === entries.length - 1 ? { title: { text: t('results.plot.time'), standoff: 4 } } : {}) };
        layout[`yaxis${name(plot)}`] = { ...axis, anchor: `x${name(plot)}`, domain: [bottom + 0.34 * span, top], ...(entry.unit ? { title: { text: entry.unit, standoff: 4 } } : {}) };
        layout[`yaxis${name(difference)}`] = { ...axis, anchor: `x${name(difference)}`, domain: [bottom, bottom + 0.26 * span], zeroline: true, nticks: 3 };
        layout.annotations.push(
            { text: entry.name, xref: 'paper', yref: 'paper', x: 0, y: top, xanchor: 'left', yanchor: 'bottom', showarrow: false, font: { color: plotColors.label, size: 10 } },
            { text: residualLabel, xref: 'paper', yref: 'paper', x: 1, y: bottom + 0.26 * span, xanchor: 'right', yanchor: 'bottom', showarrow: false, font: { color: plotColors.label, size: 8 } }
        );
        const xPlot = `x${name(plot)}`;
        const yPlot = `y${name(plot)}`;
        traces.push(
            { type: 'scatter', mode: 'lines', name: simulatedLabel, legendgroup: 'simulated', showlegend: index === 0, legendrank: 2, x: entry.times, y: entry.simulated, xaxis: xPlot, yaxis: yPlot,
                line: { width: 2, color: simulatedColor }, hovertemplate: `${entry.name}: ${simulatedLabel}<br>%{y:${hoverFormat()}}${unitSuffix}<br>t = %{x:${hoverFormat()}} s<extra></extra>` },
            { type: 'scatter', mode: 'lines', name: measuredLabel, legendgroup: 'measured', showlegend: index === 0, legendrank: 1, x: entry.times, y: entry.measured, xaxis: xPlot, yaxis: yPlot,
                line: { width: 2, dash: 'dot', color: measuredColor }, hovertemplate: `${entry.name}: ${measuredLabel}<br>%{y:${hoverFormat()}}${unitSuffix}<br>t = %{x:${hoverFormat()}} s<extra></extra>` },
            { type: 'scatter', mode: 'lines', name: `${entry.name}: ${residualLabel}`, showlegend: false, x: entry.times,
                y: entry.times.map((_, sample) => entry.simulated[sample] - entry.measured[sample]), xaxis: `x${name(difference)}`, yaxis: `y${name(difference)}`,
                line: { width: 1.5, color: simulatedColor }, hovertemplate: `${entry.name}: ${residualLabel}<br>%{y:${hoverFormat()}}${unitSuffix}<br>t = %{x:${hoverFormat()}} s<extra></extra>` }
        );
    });
    await globalThis.Plotly.newPlot(element, traces, layout, { responsive: true, displaylogo: false, scrollZoom: true, modeBarButtonsToRemove: ['lasso2d', 'select2d'] });
}

// The runs a fit read and the chosen candidate's fit, against one varied input (docs/proposals/fittedParts.md, Fitting): each run a dot,
// with its standard deviation either side when the fit is weighted; the fit a line over the input when only one input varies, and
// otherwise a ring at each run, since the runs do not lie along one curve. chart: fitAgainstInput's { runs, line }.
export async function renderFitChart(element, chart, { inputLabel, outputLabel, unit = '', runsLabel, fitLabel, fitAtRunsLabel }) {
    if (!globalThis.Plotly) throw new Error('Plotly.js is unavailable.');
    const unitSuffix = unit ? ` ${unit}` : '';
    const { runs, line } = chart;
    const weighted = runs.some((run) => Number.isFinite(run.deviation));
    const axis = { gridcolor: plotColors.grid, zerolinecolor: plotColors.zeroLine, automargin: true, exponentformat: 'e' };
    const fit = line
        ? { type: 'scatter', mode: 'lines', name: fitLabel, x: line.x, y: line.y, line: { width: 2, color: simulatedColor },
            hovertemplate: `${fitLabel}<br>${inputLabel} = %{x:${hoverFormat()}}<br>${outputLabel} = %{y:${hoverFormat()}}${unitSuffix}<extra></extra>` }
        : { type: 'scatter', mode: 'markers', name: fitAtRunsLabel, x: runs.map((run) => run.x), y: runs.map((run) => run.fitted),
            marker: { size: 9, symbol: 'circle-open', line: { width: 2 }, color: simulatedColor },
            hovertemplate: `${fitAtRunsLabel}<br>${inputLabel} = %{x:${hoverFormat()}}<br>${outputLabel} = %{y:${hoverFormat()}}${unitSuffix}<extra></extra>` };
    const points = {
        type: 'scatter', mode: 'markers', name: runsLabel, x: runs.map((run) => run.x), y: runs.map((run) => run.value),
        marker: { size: 6, color: measuredColor },
        ...(weighted ? { error_y: { type: 'data', array: runs.map((run) => run.deviation ?? 0), visible: true, thickness: 1.2, width: 3, color: measuredColor },
            customdata: runs.map((run) => run.deviation) } : {}),
        hovertemplate: `${runsLabel}<br>${inputLabel} = %{x:${hoverFormat()}}<br>${outputLabel} = %{y:${hoverFormat()}}${weighted ? ' ± %{customdata:.3g}' : ''}${unitSuffix}<extra></extra>`
    };
    const xs = [...runs.map((run) => run.x), ...(line?.x ?? [])];
    await globalThis.Plotly.newPlot(element, [fit, points], {
        autosize: true, separators: plotSeparators(), margin: { l: 56, r: 12, t: 28, b: 38 }, paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: plotColors.plotBackground,
        font: { color: plotColors.label, family: 'system-ui, sans-serif', size: 9 }, showlegend: true, hovermode: 'closest',
        legend: { orientation: 'h', x: 0, y: 1.02, yanchor: 'bottom' },
        xaxis: { ...axis, title: { text: inputLabel, standoff: 4 }, range: paddedRange(xs, 0.04) },
        yaxis: { ...axis, title: { text: `${outputLabel}${unitSuffix}`, standoff: 4 } }
    }, { responsive: true, displaylogo: false, modeBarButtonsToRemove: ['lasso2d', 'select2d'] });
}

// What tuning towards an objective changed, for the states the objective names: the run with the starting parameter values (dotted) and with
// the tuned ones (solid). entries: [{ name, unit, times, before, after }], each index-paired.
export async function renderBeforeAfterComparison(element, entries) {
    if (!globalThis.Plotly) throw new Error('Plotly.js is unavailable.');
    const labelFor = (entry, kind) => (entries.length > 1 ? `${entry.name}: ${kind}` : kind);
    const units = [...new Set(entries.map((entry) => entry.unit ?? ''))];
    const axis = { gridcolor: plotColors.grid, zerolinecolor: plotColors.zeroLine, automargin: true };
    const axes = unitAxes(units, { axis });
    const traces = entries.flatMap((entry) => {
        const unitSuffix = entry.unit ? ` ${entry.unit}` : '';
        const yaxis = axes.ids.get(entry.unit ?? '');
        return [
            { type: 'scatter', mode: 'lines', name: labelFor(entry, t('results.compare.beforeTuning')), legendrank: 1, x: entry.times, y: entry.before, yaxis, line: { width: 2, dash: 'dot', color: measuredColor }, hovertemplate: `${entry.name}: ${t('results.compare.beforeTuning')}<br>%{y:${hoverFormat()}}${unitSuffix}<br>t = %{x:${hoverFormat()}} s<extra></extra>` },
            { type: 'scatter', mode: 'lines', name: labelFor(entry, t('results.compare.afterTuning')), legendrank: 2, x: entry.times, y: entry.after, yaxis, line: { width: 2, color: simulatedColor }, hovertemplate: `${entry.name}: ${t('results.compare.afterTuning')}<br>%{y:${hoverFormat()}}${unitSuffix}<br>t = %{x:${hoverFormat()}} s<extra></extra>` }
        ];
    });
    await globalThis.Plotly.newPlot(element, traces, {
        autosize: true, separators: plotSeparators(), margin: { l: 48, r: unitAxesRightMargin(units.length), t: 34, b: 34 }, paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: plotColors.plotBackground,
        font: { color: plotColors.label, family: 'system-ui, sans-serif', size: 9 }, hovermode: 'x unified', showlegend: true,
        legend: { orientation: 'h', x: 0, y: 1.14, yanchor: 'bottom' }, xaxis: { ...axis, title: { text: t('results.plot.time'), standoff: 4 } }, ...axes.layout
    }, { responsive: true, displaylogo: false, scrollZoom: true, modeBarButtonsToRemove: ['lasso2d', 'select2d'] });
}

// A candidate's residuals against one input (docs/proposals/fittedParts.md, Fitting): each run's held-out prediction minus what the part
// gave, over the input's value, with zero drawn across. points: [{ x, residual }].
export async function renderResidualChart(element, points, { inputLabel, residualLabel, unit = '' }) {
    if (!globalThis.Plotly) throw new Error('Plotly.js is unavailable.');
    const unitSuffix = unit ? ` ${unit}` : '';
    const xs = points.map((point) => point.x);
    const axis = { gridcolor: plotColors.grid, zerolinecolor: plotColors.zeroLine, automargin: true };
    await globalThis.Plotly.newPlot(element, [
        { type: 'scatter', mode: 'markers', name: residualLabel, x: xs, y: points.map((point) => point.residual), marker: { size: 6, color: simulatedColor },
            hovertemplate: `${inputLabel} = %{x:${hoverFormat()}}<br>${residualLabel}: %{y:${hoverFormat()}}${unitSuffix}<extra></extra>` }
    ], {
        autosize: true, separators: plotSeparators(), margin: { l: 52, r: 12, t: 12, b: 38 }, paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: plotColors.plotBackground,
        font: { color: plotColors.label, family: 'system-ui, sans-serif', size: 9 }, showlegend: false,
        xaxis: { ...axis, title: { text: inputLabel, standoff: 4 }, range: paddedRange(xs, 0.04), exponentformat: 'e' },
        yaxis: { ...axis, title: { text: `${residualLabel}${unitSuffix}`, standoff: 4 }, zeroline: true, exponentformat: 'e' }
    }, { responsive: true, displaylogo: false, modeBarButtonsToRemove: ['lasso2d', 'select2d'] });
}
