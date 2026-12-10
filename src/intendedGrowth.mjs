/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Growth a model is meant to have (docs/proposals/intendedGrowth.md): the author of a model that grows on purpose (a walker's falling
// stance leg, a traffic wave, a population) marks the growth as intended, with a reason, kept in the project as
// `intendedGrowth: { reason, rate }`. A growth warning no faster than the marked rate by more than the margin is then a note, with the
// author's reason, and no longer counts as a warning; a faster one stays a warning and says so. Pure functions, shared by the desktop
// and the web edition (and by the MCP server, when it passes warnings to agents).

// How much faster than the marked rate a growth may be and still be the one marked: wide enough that tuning a parameter or moving a
// starting value a little does not bring the warning back, narrow enough that a wrong sign or a doubled gain does.
export const growthMargin = 1.25;
// The longest reason kept: a sentence or two, for the next person to read in the issues list.
export const reasonLimit = 300;

const growthVariants = new Set(['growsWhateverStep', 'fixedGrowsWhateverStep', 'nodeGrowsWhateverStep']);
const argumentOf = (issue, name) => (issue.arguments ?? []).find((argument) => argument?.name === name);

// The rate of a growth warning, in 1/s, or null when the issue is not one that gives it (another warning, or one from an engine before
// growth rates, which cannot be marked).
export function growthRateOf(issue) {
    if (issue?.code !== 'numericsPotentiallyUnstable' || issue.severity !== 'warning') return null;
    if (!growthVariants.has(argumentOf(issue, 'variant')?.text) || argumentOf(issue, 'rated')?.text !== 'true') return null;
    const rate = Number(argumentOf(issue, 'growthRate')?.number);
    return Number.isFinite(rate) && rate > 0 ? rate : null;
}

// The state a growth warning names as moving fastest, or '' when it names none.
export function growthSymbolOf(issue) {
    return argumentOf(issue, 'named')?.text === 'true' ? String(argumentOf(issue, 'symbol')?.text ?? '') : '';
}

// The mark as a project keeps it, or null for anything else: a reason of some words, at most reasonLimit characters, and a rate.
export function normalizeIntendedGrowth(value) {
    if (!value || typeof value !== 'object') return null;
    const reason = typeof value.reason === 'string' ? value.reason.trim() : '';
    const rate = Number(value.rate);
    if (!reason || reason.length > reasonLimit || !Number.isFinite(rate) || rate <= 0) return null;
    return { reason, rate };
}

// The mark for these issues with this reason: the fastest growth among them, so every growth the author saw is covered. Null when the
// reason is empty or too long, or no issue gives a growth.
export function markIntendedGrowth(issues, reason) {
    const rates = (issues ?? []).map(growthRateOf).filter((rate) => rate !== null);
    if (!rates.length) return null;
    return normalizeIntendedGrowth({ reason, rate: Math.max(...rates) });
}

// The issues as the person is shown them: each growth warning within the margin of the mark a note (severity 'note', with
// `intendedGrowth`: { reason, rate, marked }), each faster one still a warning, with `fasterThanMarked`: { rate, marked }. Every other
// issue, and every issue when there is no mark, as it was. A mark with no growth to cover lies dormant: nothing changes.
export function withIntendedGrowth(issues, mark) {
    const kept = normalizeIntendedGrowth(mark);
    return (issues ?? []).map((issue) => {
        const rate = growthRateOf(issue);
        if (rate === null || !kept) return issue;
        if (rate <= kept.rate * growthMargin) return { ...issue, severity: 'note', intendedGrowth: { reason: kept.reason, rate, marked: kept.rate } };
        return { ...issue, fasterThanMarked: { rate, marked: kept.rate } };
    });
}
