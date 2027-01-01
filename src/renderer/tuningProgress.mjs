/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// What the Parameter tuning card shows while a fit runs (docs/proposals/parameterTuningObjectives.md): the numbers, the estimate, the
// warnings and the convergence plot, all worked out from the progress events the engine sends (one per simulation; see
// FittingProgressEvent in protocol/engineProtocol.proto). Pure functions, so they are checked without a window.

import { t } from '../i18n.mjs';
import { formatStateNumber } from './valueFormat.mjs';

export const noImprovementWindow = 50;

// "850 ms", "12.4 s", "2 min 40 s", "1 h 05 min": as short as is still readable at that size.
export function formatDuration(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '—';
    // Nothing at all is 0 s (a live twin's first window starts there); anything more, however little, is at least 1 ms.
    if (seconds === 0) return '0 s';
    if (seconds < 1) return `${Math.max(1, Math.round(seconds * 1000))} ms`;
    if (seconds < 60) return `${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)} s`;
    const rounded = Math.round(seconds);
    const minutes = Math.floor(rounded / 60);
    if (minutes < 60) return `${minutes} min ${String(rounded % 60).padStart(2, '0')} s`; // i18n-ignore: unit symbols (min, s, h), the same in every language
    return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`; // i18n-ignore: unit symbols (min, s, h), the same in every language
}

// A loss as every shown number is written (docs/proposals/numberDisplay.md), or "—" when it is not a number.
export function formatLoss(value) {
    return Number.isFinite(value) ? formatStateNumber(value) : '—';
}

// A share as a percentage, with as many figures as it needs to be more than nothing: 12%, 5.2%, 0.029%.
export function formatShare(fraction) {
    const percent = fraction * 100;
    if (percent >= 10) return `${percent.toFixed(0)}%`;
    if (percent >= 0.1) return `${percent.toFixed(1)}%`;
    return `${Number(percent.toPrecision(2))}%`; // number-display: a share
}

// The tolerance a limit is judged to: four significant figures of the limit (340 is judged to ±0.01, 2 to ±0.0001), so that a value
// that only rounding takes past it is not called a break, and how many decimals a value judged against it is written with.
export function limitTolerance(limit) {
    const size = Math.abs(Number(limit));
    const tolerance = size > 0 && Number.isFinite(size) ? 10 ** (Math.floor(Math.log10(size)) - 4) : 1e-4;
    return { tolerance, decimals: Math.max(0, -Math.floor(Math.log10(tolerance) + 1e-9)) };
}

// What an objective's review says about its limits, one sentence for each: what it is, to what tolerance, whether it holds and what it
// came to ("Limit: stays at most 340 K (±0.01): holds, at 339.99 K."), from the engine's report of each limit (`finalLimits`:
// { limit, atMost, reached }, in the limits' order). `unitOf(index)` gives a limit's unit, when what it limits has one. Without that
// report (an engine from before it), from the largest relative violation alone.
export function limitOutcomeText(report, constraints = [], unitOf = () => '') {
    if (!constraints.length) return '';
    const limits = report?.finalLimits ?? [];
    if (limits.length === constraints.length) {
        return limits.map((outcome, index) => {
            const { tolerance, decimals } = limitTolerance(outcome.limit);
            const unit = unitOf(index) ? ` ${unitOf(index)}` : '';
            const excess = outcome.atMost ? outcome.reached - outcome.limit : outcome.limit - outcome.reached;
            const reached = Number.isFinite(outcome.reached) ? `${outcome.reached.toFixed(decimals)}${unit}` : t('tuning.notFinite');
            const verdict = Number.isFinite(excess) && excess <= tolerance ? t('tuning.limitOutcome.holds')
                : t('tuning.limitOutcome.doesNotHold', { side: outcome.atMost ? 'over' : 'under', by: Number.isFinite(excess) ? `${excess.toFixed(decimals)}${unit}` : t('tuning.limitOutcome.notFiniteAmount') });
            return ` ${t('tuning.limitOutcome.line', { number: limits.length > 1 ? String(index + 1) : 'only', bound: outcome.atMost ? 'atMost' : 'atLeast', limit: `${formatLoss(outcome.limit)}${unit}`, tolerance: tolerance.toFixed(decimals), verdict, reached })}`;
        }).join('');
    }
    const violation = report?.finalViolation ?? 0;
    if (!(violation > 0)) return ` ${t('tuning.limitOutcome.allHold', { count: constraints.length })}`;
    return ` ${t('tuning.limitOutcome.notAll', { share: formatShare(violation) })}`;
}

// The cost of one simulation is how long the starting values took, which the engine reports as the first event. `limits` are what the
// person chose: at most `simulations`, and/or `seconds`. Says only what is known: with no limit it does not guess an end.
export function estimateText(events, { simulations = null, seconds = null } = {}) {
    const first = events[0];
    if (!first?.baseline) return '';
    const each = first.elapsedSeconds;
    const one = formatDuration(each);
    if (simulations > 0) {
        const total = each * simulations;
        return seconds > 0 && seconds < total
            ? t('tuning.estimate.timeLimitFirst', { one, count: simulations, total: formatDuration(total), limit: formatDuration(seconds) })
            : t('tuning.estimate.upTo', { one, count: simulations, total: formatDuration(total) });
    }
    if (seconds > 0) return t('tuning.estimate.fitIn', { one, count: Math.max(1, Math.round(seconds / Math.max(each, 1e-9))), limit: formatDuration(seconds) });
    return t('tuning.estimate.one', { one });
}

// Everything the numbers beside the plot need.
// `maximize` flips what counts as better: the values are always the objective as written, so they rise when maximising.
export function summarizeTuning(events, { simulations = null, seconds = null, maximize = false } = {}) {
    if (!events.length) return null;
    const first = events[0];
    const last = events.at(-1);
    const baselineLoss = first.loss;
    const bestLoss = last.bestLoss;
    // Simulations since the best last got meaningfully better: a tiny wobble in the last digits is not progress.
    const direction = maximize ? -1 : 1;
    let sinceImprovement = 0;
    for (let index = events.length - 1; index > 0; index -= 1) {
        const before = events[index - 1].bestLoss;
        if (direction * (before - events[index].bestLoss) > Math.abs(before) * 1e-9) break;
        sinceImprovement += 1;
    }
    const finiteBaseline = Number.isFinite(baselineLoss) && baselineLoss !== 0;
    const progress = simulations > 0 ? Math.min(1, last.iteration / simulations) : seconds > 0 ? Math.min(1, last.elapsedSeconds / seconds) : null;
    const remaining = progress !== null && progress > 0 && progress < 1 && last.iteration > 2
        ? (last.elapsedSeconds * (1 - progress)) / progress : null;
    return {
        simulations: last.iteration,
        failedTrials: last.failedTrials,
        elapsedSeconds: last.elapsedSeconds,
        simulationsPerSecond: last.elapsedSeconds > 0 ? last.iteration / last.elapsedSeconds : 0,
        baselineLoss,
        bestLoss,
        // How much better the best is than where it started, as a fraction (0.38 is 38% lower, or higher when maximising); null when it started at nothing.
        improvement: finiteBaseline && Number.isFinite(bestLoss) ? (direction * (baselineLoss - bestLoss)) / Math.abs(baselineLoss) : null,
        sinceImprovement,
        progress,
        remainingSeconds: remaining,
        bestParameterValues: last.bestParameterValues,
        // The most any limit is broken by in the best simulation so far, relative to the limit (0 when none is, or there are none).
        bestViolation: last.bestViolation ?? 0
    };
}

// Plain sentences for what a person should know about, nothing when all is well.
export function tuningWarnings(summary) {
    if (!summary) return [];
    const warnings = [];
    if (summary.failedTrials > 0) {
        warnings.push(t('tuning.warning.failed', { count: summary.failedTrials }));
    }
    if (summary.bestViolation > 0) {
        warnings.push(t('tuning.warning.breaksLimit', { share: formatShare(summary.bestViolation) }));
    }
    if (summary.sinceImprovement >= noImprovementWindow) {
        warnings.push(t('tuning.warning.noImprovement', { count: summary.sinceImprovement }));
    }
    return warnings;
}

// The two traces of the convergence plot: a dot per simulation (failed ones are left out, since they score a stand-in value) and the
// best so far as a line. x is the simulation number.
export function convergenceTraces(events) {
    const scored = events.filter((event) => !event.failed);
    return {
        attempts: { x: scored.map((event) => event.iteration), y: scored.map((event) => event.loss) },
        best: { x: events.map((event) => event.iteration), y: events.map((event) => event.bestLoss) }
    };
}

// The methods a reason may name, by the names the Run dialog gives them (proper names, said as they are in every language).
const METHOD_NAMES = { nodeByNode: 'Euler', rungeKutta4: 'Runge–Kutta 4', dormandPrince54: 'Dormand–Prince 5(4)', tsit5: 'Tsit5', rodas4: 'Rodas4', rodas5p: 'Rodas5P', bdf: 'BDF' };
const GRADIENT_REASONS = new Set(['methodNotDifferentiated', 'updates', 'nodeProgram', 'termProgram', 'semiImplicit', 'verlet', 'latched', 'notDifferentiable',
    'jacobianByDifferences', 'readsTime', 'stepped', 'programObjective', 'requested', 'resets', 'programMemory', 'programUnderStiff', 'updateRing',
    'modelExchangeEvents', 'modelExchangeStart', 'modelExchangeDiscrete', 'modelExchangeLoop', 'constraints', 'constraintsUnderStiff']);

// Why a fit's gradient is differences, said as a clause: the engine's code (GradientLimitation, engine/include/sensitivities.hpp).
// modelExchangeLoop and constraints are no longer given (algebraicConstraints.md, stage 4 follows both); kept for fits saved before.
export function gradientReasonText(code, method = '') {
    if (!GRADIENT_REASONS.has(code)) return t('tuning.gradientReason.other');
    return t(`tuning.gradientReason.${code}`, { method: METHOD_NAMES[method] ?? method });
}

// What the search is and which gradient it takes, in a sentence or two (docs/proposals/tuningGradients.md, "Where a person meets it"):
// from the report, or from a fit's first progress event while it runs, which carries the same fields. `nameOf(id)` names a backend.
// Empty for a search that takes no gradient and was not chosen for the person.
export function gradientText(info, nameOf = (id) => id) {
    if (!info) return '';
    const { backend = '', backendChoice = '', gradient = '', gradientReason = '', gradientReasonMethod = '', gradientNote = '' } = info;
    const name = nameOf(backend);
    const reason = gradientReasonText(gradientReason, gradientReasonMethod);
    // Some parameters exact, the rest differenced: how many of how many (a uint64 in the report, so read as a number).
    const exact = Number(info.gradientExactParameters ?? 0);
    const count = Number(info.gradientParameters ?? 0);
    const sentences = [];
    if (backendChoice === 'leastSquares') sentences.push(t('tuning.choice.leastSquares', { name }));
    else if (backendChoice === 'leastSquaresMixed') sentences.push(t('tuning.choice.leastSquaresMixed', { name, exact, count, reason }));
    else if (backendChoice === 'exactGradient') sentences.push(t('tuning.choice.exactGradient', { name }));
    else if (backendChoice === 'mixedGradient') sentences.push(t('tuning.choice.mixedGradient', { name, exact, count, reason }));
    else if (backendChoice === 'noExactGradient') sentences.push(t('tuning.choice.noExactGradient', { name, reason }));
    else if (gradient === 'exact') sentences.push(t('tuning.gradient.exact'));
    else if (gradient === 'mixed') sentences.push(t('tuning.gradient.mixed', { exact, count, reason }));
    else if (gradient === 'differences') sentences.push(t('tuning.gradient.differences', { reason }));
    if (gradientNote === 'switchesNotLocated' && (gradient === 'exact' || gradient === 'mixed')) sentences.push(t('tuning.gradient.switchesNotLocated'));
    return sentences.join(' ');
}
