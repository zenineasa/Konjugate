/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import test from 'node:test';
import { convergenceTraces, estimateText, formatDuration, formatLoss, formatShare, gradientReasonText, gradientText, limitOutcomeText, limitTolerance, noImprovementWindow, summarizeTuning, tuningWarnings } from '../src/renderer/tuningProgress.mjs';

let failedSoFar = 0;
const event = (iteration, loss, bestLoss, { failed = false, elapsed = iteration * 0.5, baseline = iteration === 1 } = {}) => {
    if (failed) failedSoFar += 1;
    return { iteration, loss, bestLoss, failed, failedTrials: failedSoFar, elapsedSeconds: baseline ? 0.8 : elapsed, parameterValues: [iteration], bestParameterValues: [1], baseline };
};
const run = (losses) => {
    failedSoFar = 0;
    let best = Infinity;
    return losses.map((loss, index) => {
        const failed = loss === null;
        if (!failed) best = Math.min(best, loss);
        return event(index + 1, failed ? 1e12 : loss, best, { failed });
    });
};

test('durations read at the size they are', () => {
    assert.equal(formatDuration(0.0004), '1 ms');
    assert.equal(formatDuration(0), '0 s');
    assert.equal(formatDuration(0.85), '850 ms');
    assert.equal(formatDuration(4.26), '4.3 s');
    assert.equal(formatDuration(42.4), '42 s');
    assert.equal(formatDuration(160), '2 min 40 s');
    assert.equal(formatDuration(3900), '1 h 05 min');
    assert.equal(formatDuration(NaN), '—');
    // A loss is written as every shown number is (docs/proposals/numberDisplay.md): the Digits shown setting's digits, 6 by default.
    assert.equal(formatLoss(0.123456789), '0.123457');
    assert.equal(formatLoss(NaN), '—');
});

test('the estimate comes from the starting values\' time, and says only what is known', () => {
    const events = run([5]);
    assert.equal(estimateText([], { simulations: 200 }), '');
    assert.equal(estimateText(events, { simulations: 200 }), 'One simulation takes 800 ms, so up to 200 simulations is about 2 min 40 s.');
    assert.equal(estimateText(events, { simulations: 200, seconds: 60 }), 'One simulation takes 800 ms, so 200 simulations would take 2 min 40 s; your 1 min 00 s limit ends it first.');
    assert.equal(estimateText(events, { seconds: 60 }), 'One simulation takes 800 ms, so about 75 simulations fit in your 1 min 00 s limit.');
    assert.equal(estimateText(events), 'One simulation takes 800 ms.');
});

test('the summary has the numbers beside the plot', () => {
    const events = run([10, 8, 9, 4, 5]);
    const summary = summarizeTuning(events, { simulations: 10 });
    assert.equal(summary.simulations, 5);
    assert.equal(summary.baselineLoss, 10);
    assert.equal(summary.bestLoss, 4);
    assert.ok(Math.abs(summary.improvement - 0.6) < 1e-12, 'Best 4 from a start of 10 is 60% lower.');
    assert.equal(summary.sinceImprovement, 1, 'Only the last simulation was no better than the best.');
    assert.equal(summary.progress, 0.5);
    assert.ok(summary.remainingSeconds > 0);
    assert.equal(summarizeTuning([]), null);
    assert.equal(summarizeTuning(events).progress, null, 'With no limit there is no progress to show.');
    assert.equal(summarizeTuning(events).remainingSeconds, null);
});

test('an improvement of nothing but rounding is not progress', () => {
    const losses = [10, 5, ...Array.from({ length: 60 }, (_, index) => 5 - index * 1e-14)];
    const summary = summarizeTuning(run(losses));
    assert.ok(summary.sinceImprovement >= noImprovementWindow);
    assert.match(tuningWarnings(summary)[0], /No improvement in the last \d+ simulations/);
});

test('warnings appear only when there is something to say', () => {
    assert.deepEqual(tuningWarnings(summarizeTuning(run([10, 8, 6]))), []);
    assert.deepEqual(tuningWarnings(null), []);
    const failing = tuningWarnings(summarizeTuning(run([10, null, 6, null])));
    assert.equal(failing.length, 1);
    assert.match(failing[0], /^2 simulations failed/);
    assert.match(tuningWarnings(summarizeTuning(run([10, null, 6])))[0], /^1 simulation failed/);
});

test('the plot leaves out failed simulations, whose loss is a stand-in, and draws the best so far for all', () => {
    const traces = convergenceTraces(run([10, null, 6, 7]));
    assert.deepEqual(traces.attempts, { x: [1, 3, 4], y: [10, 6, 7] });
    assert.deepEqual(traces.best, { x: [1, 2, 3, 4], y: [10, 10, 6, 6] });
});

test('no improvement against a start of zero is not a division by zero', () => {
    assert.equal(summarizeTuning(run([0, 0])).improvement, null);
});

test('maximising counts a rise as progress and says so in the numbers', () => {
    const events = [1, 2, 3, 4].map((iteration) => ({ iteration, loss: 10 + iteration, bestLoss: 10 + iteration, failed: false, failedTrials: 0, elapsedSeconds: iteration, parameterValues: [1], bestParameterValues: [1], baseline: iteration === 1 }));
    const maximising = summarizeTuning(events, { simulations: 10, maximize: true });
    assert.equal(maximising.sinceImprovement, 0);
    assert.ok(Math.abs(maximising.improvement - 3 / 11) < 1e-12, 'a rise from 11 to 14 is 27% better');
    const minimising = summarizeTuning(events, { simulations: 10 });
    assert.ok(minimising.improvement < 0 && minimising.sinceImprovement === 3, 'the same values read as worse when minimising');
});

test('each limit is said with its tolerance, whether it holds, and what it came to; a limit passed by more than its tolerance does not hold', () => {
    const atMost340 = [{ relation: '<=', limit: 340 }];
    assert.equal(limitOutcomeText({ finalLimits: [] }, []), '');
    assert.deepEqual(limitTolerance(340), { tolerance: 0.01, decimals: 2 });
    assert.deepEqual(limitTolerance(2), { tolerance: 0.0001, decimals: 4 });
    // The tank tutorial: held to 340 K, ending just inside it.
    assert.equal(limitOutcomeText({ finalLimits: [{ limit: 340, atMost: true, reached: 339.987 }] }, atMost340, () => 'K'),
        ' Limit: stays at most 340 K (±0.01): holds, at 339.99 K.');
    // Past by less than its tolerance is rounding, not a break; past by more is said, with by how much.
    assert.match(limitOutcomeText({ finalLimits: [{ limit: 340, atMost: true, reached: 340.004 }] }, atMost340), /: holds, at 340.00\.$/);
    assert.equal(limitOutcomeText({ finalLimits: [{ limit: 340, atMost: true, reached: 340.1627 }] }, atMost340, () => 'K'),
        ' Limit: stays at most 340 K (±0.01): does not hold, over by 0.16 K, at 340.16 K.');
    assert.equal(limitOutcomeText({ finalLimits: [{ limit: 20, atMost: false, reached: 19 }, { limit: 340, atMost: true, reached: 300 }] }, [{}, {}]),
        ' Limit 1: stays at least 20 (±0.001): does not hold, under by 1.000, at 19.000. Limit 2: stays at most 340 (±0.01): holds, at 300.00.');
    // From an engine that reports only the largest violation.
    assert.equal(limitOutcomeText({ finalViolation: 0 }, atMost340), ' The limit holds.');
    assert.match(limitOutcomeText({ finalViolation: 0.2 }, [{}, {}]), /^ Not every limit holds: the best values pass one by up to 20%\.$/);
    assert.equal(formatShare(0.123), '12%');
    assert.equal(formatShare(0.0523), '5.2%');
    assert.equal(formatShare(0.000294), '0.029%');
});

test('the warning during a search says any limit broken, however little', () => {
    const summary = { failedTrials: 0, sinceImprovement: 0, bestViolation: 0.0003 };
    assert.deepEqual(tuningWarnings(summary), ['The best so far still breaks a limit by 0.03%. Breaking one is penalised, so the search is working to bring it back inside.']);
});

test('the result says what searched and with which gradient: the automatic choice and its reason, or the gradient a chosen optimizer took', () => {
    const name = (id) => ({ 'konjugate-levenberg-marquardt': 'Levenberg–Marquardt', 'nlopt-slsqp': 'SLSQP', 'nlopt-bobyqa': 'BOBYQA' })[id] ?? id;
    assert.equal(gradientText({ backend: 'konjugate-levenberg-marquardt', backendChoice: 'leastSquares', gradient: 'exact' }, name),
        'Fitting by Levenberg–Marquardt with exact gradients, because every tuned parameter is in an equation.');
    assert.equal(gradientText({ backend: 'nlopt-slsqp', backendChoice: 'exactGradient', gradient: 'exact' }, name),
        'Searching by SLSQP with exact gradients, because every tuned parameter is in an equation.');
    assert.equal(gradientText({ backend: 'nlopt-bobyqa', backendChoice: 'noExactGradient', gradient: 'none', gradientReason: 'methodNotDifferentiated', gradientReasonMethod: 'bdf' }, name),
        'Searching by BOBYQA, which needs no gradient, because the model runs BDF, whose steps are not differentiated yet.');
    assert.equal(gradientText({ backend: 'nlopt-slsqp', gradient: 'differences', gradientReason: 'programObjective' }, name),
        'Gradients: differences, because the objective is a program, which gives no derivatives.');
    assert.equal(gradientText({ backend: 'nlopt-mma', gradient: 'exact', gradientNote: 'switchesNotLocated' }, name),
        'Gradients: exact. Switches are not located under Euler, node by node, so the gradient does not see them; Runge–Kutta 4 gives a gradient that sees them.');
    // Some parameters exact and the rest differenced, because their influence reaches a program or an FMU: how many of how many.
    assert.equal(gradientText({ backend: 'nlopt-slsqp', backendChoice: 'mixedGradient', gradient: 'mixed', gradientReason: 'nodeProgram',
        gradientExactParameters: 1, gradientParameters: 2 }, name),
        'Searching by SLSQP with exact gradients for 1 of 2 parameters and differences for the rest, because a node is a program or an FMU, which gives no derivatives.');
    assert.equal(gradientText({ backend: 'konjugate-levenberg-marquardt', backendChoice: 'leastSquaresMixed', gradient: 'mixed', gradientReason: 'termProgram',
        gradientExactParameters: 2, gradientParameters: 3 }, name),
        'Fitting by Levenberg–Marquardt with exact gradients for 2 of 3 parameters and differences for the rest, because a term is a program, which gives no derivatives.');
    assert.equal(gradientText({ backend: 'nlopt-mma', gradient: 'mixed', gradientReason: 'termProgram', gradientExactParameters: 3, gradientParameters: 4 }, name),
        'Gradients: exact for 3 of 4 parameters; the rest by differences, because a term is a program, which gives no derivatives.');
    assert.equal(gradientReasonText('programMemory'), 'a program keeps memory, which its derivatives do not follow');
    assert.equal(gradientReasonText('updateRing'), 'Updates settle in a ring, which is not differentiated yet');
    assert.equal(gradientReasonText('programUnderStiff'), "a program's part in the stiff method's steps is not differentiated yet");
    assert.equal(gradientReasonText('modelExchangeEvents'), "an FMU has event indicators, whose events' instants are not differentiated yet");
    assert.equal(gradientReasonText('modelExchangeStart'), 'an FMU works out its states at the start, from its own values and its inputs, which is not differentiated');
    assert.equal(gradientReasonText('modelExchangeDiscrete'), "an FMU's discrete output changes at its events, whose jumps are not differentiated yet");
    assert.equal(gradientReasonText('modelExchangeLoop'), "FMUs' outputs depend instantly on each other, a loop the gradient does not follow yet");
    // A search that takes no gradient, chosen by the person, says nothing more; an unknown reason is said generally.
    assert.equal(gradientText({ backend: 'nlopt-bobyqa', gradient: 'none' }, name), '');
    assert.equal(gradientReasonText('somethingNew'), 'the model does not allow exact ones');
    assert.equal(gradientText(undefined), '');
});
