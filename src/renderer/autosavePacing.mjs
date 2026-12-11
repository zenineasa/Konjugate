/* Copyright © 2026 Zenin Easa Panthakkalakath */

// How long the web edition's autosave waits, after looking at the project, before it looks again without a change from the model's
// history. Ten times what the look cost (a model of a million values takes seconds to look at), so looking never takes more than a tenth
// of the page's time, a run's included; never less than the 5 s poll, and never more than 30 s, so what changes without passing through
// the model's history (a tuning or twin setup, a result arriving) is still kept soon.
export const autosaveLookMinimum = 5000;
export const autosaveLookMaximum = 30000;

export function autosaveLookWait(lookMilliseconds) {
    const cost = Number.isFinite(lookMilliseconds) && lookMilliseconds > 0 ? lookMilliseconds : 0;
    return Math.min(autosaveLookMaximum, Math.max(autosaveLookMinimum, 10 * cost));
}
