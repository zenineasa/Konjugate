/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// What the twin window's setup, control room and engineer's view share: finding elements, showing numbers, small drawings, and
// reading the model the twin runs.

import { plotColorProperties, plotColors } from '../plotColors.mjs';
import { currentLanguage, formatTime, localizedMessage, t } from '../i18n.mjs';
import { exactNumberText, formatStateNumber, plotSeparators } from '../renderer/valueFormat.mjs';

export { exactNumberText };

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
// A reason put inside a sentence ("… cannot be pressed: <reason>"): its closing punctuation dropped, and in English its first letter
// made small ("No model is open." → "no model is open"). Other languages keep it as written: a German noun keeps its capital.
export const reasonInSentence = (text, language = currentLanguage()) => {
    const reason = text.trim().replace(/[.:…]+$/, '');
    return language.split('-')[0] === 'en' ? reason.replace(/^[A-Z](?=[a-z])/, (first) => first.toLowerCase()) : reason;
};
// A choice's label put inside a sentence ("input · ahead: hold the average"): in English its first letter made small; other languages
// keep it as written, so a German noun keeps its capital ("Mittelwert halten").
export const labelInSentence = (label, language = currentLanguage()) => (language.split('-')[0] === 'en' ? label.replace(/^[A-Z](?=[a-z])/, (first) => first.toLowerCase()) : label);
export const cleanError = (error) => localizedMessage(error).replace(/^(ReplayError|ENGINE_FAILURE): /, '');
// A value read across a room: four figures.
// A reading or a value, as every shown number is written (docs/proposals/numberDisplay.md): the Digits shown setting's digits.
export const readable = (value) => (Number.isFinite(value) ? formatStateNumber(value) : '—');
export const shown = readable;
export const clock = (date) => formatTime(date, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
// A time in the data, in the unit that reads at its size: seconds for a motor's, minutes, hours for a tank's or a house's.
export const dataClock = (seconds) => (Math.abs(seconds) < 60 ? `${Number(seconds.toFixed(1))} s`
    : Math.abs(seconds) < 3600 ? `${Number((seconds / 60).toFixed(1))} min` : `${Number((seconds / 3600).toFixed(2))} h`);
// A span as the timing message gives it: milliseconds under a second, then seconds, minutes, hours.
export const formatSpan = (seconds) => (seconds < 1 ? `${Number((seconds * 1000).toPrecision(3))} ms` : seconds < 60 ? `${Number(seconds.toPrecision(3))} s` // number-display: a duration
    : seconds < 3600 ? `${Number((seconds / 60).toPrecision(3))} min` : `${Number((seconds / 3600).toPrecision(3))} h`); // number-display: a duration
export const timingText = ({ window, stride }) => t('twin.common.timing', { window: formatSpan(window), stride: formatSpan(stride) });
// How fast the model drifts is said per the unit of time that suits the span it is judged over (src/windowSession.mjs, trendSpan): an
// hour for a tank's or a vessel's, a minute, a second for a motor's half minute. `seconds` is that unit, `word` how it reads after a
// rate ("0.48 °C an hour").
export const rateUnit = (trendSpan) => (trendSpan >= 3600 ? { seconds: 3600, word: t('twin.common.perHour') }
    : trendSpan >= 60 ? { seconds: 60, word: t('twin.common.perMinute') } : { seconds: 1, word: t('twin.common.perSecond') });
// The span the drift is judged over, as the room says it: "the last hour", "the last 30 s".
export const spanText = (trendSpan) => (Math.abs(trendSpan - 3600) < 1e-9 ? t('twin.common.lastHour') : t('twin.common.lastSpan', { span: formatSpan(trendSpan) }));
export const dataTime = (seconds) => t('twin.common.dataTime', { time: dataClock(seconds) });
export const plural = (count, word, many = `${word}s`) => `${count} ${count === 1 ? word : many}`;

export function element(tag, properties = {}, ...children) {
    const made = Object.assign(document.createElement(tag), properties);
    made.append(...children.filter((child) => child !== null && child !== undefined && child !== false));
    return made;
}

// A small line of a series' course, scaled to fit.
// `minSpan`: the least height it is drawn to, in the values' units, so a movement too small to count (trendOf's floor) is drawn small,
// not stretched to the full height of the line by its scale alone.
export function sparkline(values, color = '#42c9bc', { minSpan = 0 } = {}) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 100 26');
    svg.setAttribute('preserveAspectRatio', 'none');
    const finite = values.filter(Number.isFinite);
    if (finite.length < 2) return svg;
    const middle = (Math.min(...finite) + Math.max(...finite)) / 2;
    const span = Math.max(Math.max(...finite) - Math.min(...finite), minSpan) || 1;
    const low = middle - span / 2;
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    path.setAttribute('points', finite.map((value, index) => `${(index / (finite.length - 1)) * 100},${24 - ((value - low) / span) * 22}`).join(' '));
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', color);
    path.setAttribute('stroke-width', '1.5');
    path.setAttribute('vector-effect', 'non-scaling-stroke');
    svg.append(path);
    return svg;
}

export const plotLayout = (extra = {}) => ({
    separators: plotSeparators(), paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: plotColors.plotBackground, font: { color: plotColors.label, size: 11 }, showlegend: false,
    xaxis: { gridcolor: plotColors.grid, zeroline: false }, yaxis: { gridcolor: plotColors.grid, zeroline: false }, ...extra
});

export function valueAt(series, time) {
    if (!series.length) return NaN;
    if (time <= series[0].time) return series[0].value;
    for (let index = 1; index < series.length; index += 1) {
        if (series[index].time >= time) {
            const [a, b] = [series[index - 1], series[index]];
            return a.value + (b.value - a.value) * ((time - a.time) / (b.time - a.time || 1));
        }
    }
    return series.at(-1).value;
}

// How a quantity has moved over the last `span` seconds of its history ([[time, value]], in time order): rising or falling, else
// steady. The movement is the slope of a straight line fitted through the span's points (so an estimate that scatters from move to
// move is read by where it goes, not by its last two points), and counts when it is larger than the scatter about that line, than a
// tenth of how far the quantity moved over the whole history given (what its sparkline shows), and than a thousandth of its size (so a
// level settled to the millimetre is steady). Nothing is judged against the value's size alone: a temperature in kelvin is large, so a
// day's fall outdoors from 8 °C to below freezing would read as steady. The span is the caller's: a few of the twin's windows, its own
// time scale (an hour for a tank, five seconds for a motor). `change` is how far it moved, at the fitted rate, over the span.
// The least movement trendOf counts, in the quantity's units: a thousandth of its size (its latest value, or its range near zero).
export function trendFloor(points) {
    const values = points.map(([, value]) => value);
    return 0.001 * Math.max(Math.abs(values.at(-1) ?? 0), Math.max(...values) - Math.min(...values));
}

export function trendOf(points, span = 3600) {
    if (points.length < 2) return { word: '—', kind: '' };
    const latestTime = points.at(-1)[0];
    const recent = points.filter(([time]) => time >= latestTime - span - 1e-9);
    if (recent.length < 2 || latestTime - recent[0][0] < 1e-9) return { word: '—', kind: '' };
    const meanTime = recent.reduce((sum, [time]) => sum + time, 0) / recent.length;
    const meanValue = recent.reduce((sum, [, value]) => sum + value, 0) / recent.length;
    const spread = recent.reduce((sum, [time]) => sum + (time - meanTime) ** 2, 0);
    const slope = spread > 0 ? recent.reduce((sum, [time, value]) => sum + (time - meanTime) * (value - meanValue), 0) / spread : 0;
    const scatter = Math.sqrt(recent.reduce((sum, [time, value]) => sum + (value - meanValue - slope * (time - meanTime)) ** 2, 0) / recent.length);
    const change = slope * span;
    const perHour = slope * 3600;
    const values = points.map(([, value]) => value);
    const range = Math.max(...values) - Math.min(...values);
    const size = Math.max(Math.abs(points.at(-1)[1]), range);
    if (!(size > 0) || Math.abs(change) <= Math.max(scatter, 0.1 * range, trendFloor(points))) return { word: t('twin.common.trend.steady'), kind: 'steady', perHour, change, span };
    return { word: t(`twin.common.trend.${change > 0 ? 'rising' : 'falling'}`), kind: change > 0 ? 'rising' : 'falling', perHour, change, span };
}

// A change made at once within the last `span` seconds of data (an hour by default; the twin's window), as an input or a heater's heat
// flow makes one: { time, from, to, change }, or null.
// A rate (rising, falling) is the wrong word for one: "steady" an hour after a heater went off, while the line shows it going off, reads
// as a mistake. It counts when one step between two neighbouring points makes most of the movement over the hour, and is more than a
// twentieth of the value's size. The point just before the hour is included, so a step at the hour's very edge is not missed.
export function stepOf(points, span = 3600) {
    if (points.length < 2) return null;
    const latestTime = points.at(-1)[0];
    const first = Math.max(0, points.findIndex(([time]) => time >= latestTime - span - 1e-9) - 1);
    const recent = points.slice(first);
    let largest = null;
    let movement = 0;
    for (let index = 1; index < recent.length; index += 1) {
        const change = recent[index][1] - recent[index - 1][1];
        movement += Math.abs(change);
        if (!largest || Math.abs(change) > Math.abs(largest.change)) largest = { time: recent[index][0], from: recent[index - 1][1], to: recent[index][1], change };
    }
    const values = recent.map(([, value]) => value);
    const scale = Math.max(Math.abs(points.at(-1)[1]), Math.max(...values) - Math.min(...values));
    if (!largest || !(scale > 0) || Math.abs(largest.change) < 0.05 * scale || Math.abs(largest.change) < 0.8 * movement) return null;
    return largest;
}

// How long ago a time in the data was, in words: "just now", "20 s ago", "12 min ago", "1 h ago", "1.5 h ago". "Just now" is under a
// sixtieth of the twin's time scale (`span`, its window): a minute for a tank's hour, a tenth of a second for a motor's five seconds.
export function ago(seconds, span = 3600) {
    if (seconds < span / 60) return t('twin.common.justNow');
    if (seconds < 60) return t('twin.common.ago', { span: `${Math.round(seconds)} s` });
    if (seconds < 3570) return t('twin.common.ago', { span: `${Math.round(seconds / 60)} min` });
    return t('twin.common.ago', { span: `${Number((seconds / 3600).toFixed(1))} h` });
}

// The plots' colours for what is drawn in HTML (swatches, the legend, an input's edge).
plotColorProperties();
