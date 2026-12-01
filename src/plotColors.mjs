/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The colours result plots are drawn in, for the project window and the twin's (docs/proposals/twinFollowedStates.md, "The plots'
// colours"): the review of a tuning's measured against simulated pair, the results palette and the plots' own background, grid and
// labels, chosen with a check for colour blindness against a panel's surface. One place, so the two windows draw a comparison alike.

export const plotColors = Object.freeze({
    measured: '#d95926',
    model: '#3987e5',
    input: '#9085e9',
    // What the forecast assumed of an input past now, and what was tried in a sandbox: the input's violet, fainter and lighter.
    inputAssumed: '#6f6aa6',
    tried: '#c9c1ff',
    // The estimator's band, and the window a move ran over: the model's blue, faint.
    band: 'rgba(57,135,229,.18)',
    window: 'rgba(57,135,229,.10)',
    plotBackground: 'rgba(7,15,21,.52)',
    grid: '#1d303a',
    zeroLine: '#2b414c',
    label: '#8297a1'
});

// Runs and series drawn together, in order.
export const resultPalette = Object.freeze(['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#008300', '#9085e9', '#e66767']);

// The same as CSS custom properties (--plot-measured and the rest), for swatches and legends drawn in HTML.
export function plotColorProperties(target = globalThis.document?.documentElement) {
    if (!target) return;
    for (const [name, value] of Object.entries(plotColors)) target.style.setProperty(`--plot-${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`, value);
}
