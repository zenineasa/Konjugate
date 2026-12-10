/* Copyright © 2026 Zenin Easa Panthakkalakath */

import test from 'node:test';
import assert from 'node:assert/strict';
import { growthMargin, growthRateOf, growthSymbolOf, markIntendedGrowth, normalizeIntendedGrowth, reasonLimit, withIntendedGrowth } from '../src/intendedGrowth.mjs';

// A growth warning as the engine gives one (engine/src/modelValidator.cpp, addWholeModelStability).
const growth = (rate, { variant = 'growsWhateverStep', symbol = 'theta', rated = rate > 0 } = {}) => ({
    code: 'numericsPotentiallyUnstable', severity: 'warning', message: `The model grows at ${rate} per second whatever the step`,
    location: { kind: 'runConfiguration', entityId: '30', field: 'numerics' },
    arguments: [{ name: 'named', text: symbol ? 'true' : 'false' }, { name: 'symbol', text: symbol }, { name: 'variant', text: variant },
        { name: 'rated', text: String(rated) }, { name: 'growthRate', number: rate }]
});
const stiff = { code: 'numericsStiffModel', severity: 'warning', message: 'The model is stiff', location: { kind: 'runConfiguration' }, arguments: [{ name: 'variant', text: 'adaptive' }] };
const reason = 'The stance leg falls forward until each heel strike catches it.';

test('a growth warning gives its rate and state; any other issue gives none', () => {
    assert.equal(growthRateOf(growth(0.987)), 0.987);
    for (const variant of ['fixedGrowsWhateverStep', 'nodeGrowsWhateverStep']) assert.equal(growthRateOf(growth(2, { variant })), 2);
    assert.equal(growthSymbolOf(growth(0.987)), 'theta');
    assert.equal(growthSymbolOf(growth(0.987, { symbol: '' })), '');
    assert.equal(growthRateOf(stiff), null);
    assert.equal(growthRateOf(growth(0.987, { variant: 'fixedSteps' })), null, 'a step too long is advice, not growth');
    assert.equal(growthRateOf(growth(0, { rated: false })), null, 'a growth with no rate cannot be marked');
    // From an engine before growth rates: no rate, so nothing to mark it by.
    const older = growth(0.987);
    older.arguments = older.arguments.filter((argument) => !['rated', 'growthRate'].includes(argument.name));
    assert.equal(growthRateOf(older), null);
});

test('marked, the growth is a note with the reason, and no longer a warning', () => {
    const mark = markIntendedGrowth([growth(0.987), stiff], reason);
    assert.deepEqual(mark, { reason, rate: 0.987 });
    const [shown, other] = withIntendedGrowth([growth(0.987), stiff], mark);
    assert.equal(shown.severity, 'note');
    assert.deepEqual(shown.intendedGrowth, { reason, rate: 0.987, marked: 0.987 });
    assert.equal(other, stiff, 'every other issue as it was');
    assert.deepEqual(withIntendedGrowth([growth(0.987)], null), [growth(0.987)], 'with no mark, nothing changes');
});

test('the warning comes back when the growth is faster than marked by more than the margin', () => {
    assert.equal(growthMargin, 1.25);
    const mark = { reason, rate: 1 };
    const [within] = withIntendedGrowth([growth(1.24)], mark);
    assert.equal(within.severity, 'note', '24% faster is the growth marked');
    const [faster] = withIntendedGrowth([growth(1.26)], mark);
    assert.equal(faster.severity, 'warning', '26% faster is not');
    assert.deepEqual(faster.fasterThanMarked, { rate: 1.26, marked: 1 });
    const [slower] = withIntendedGrowth([growth(0.4)], mark);
    assert.equal(slower.severity, 'note', 'a slower growth is covered');
});

test('a mark with no growth to cover lies dormant', () => {
    const issues = [stiff];
    assert.deepEqual(withIntendedGrowth(issues, { reason, rate: 1 }), issues);
    assert.equal(markIntendedGrowth(issues, reason), null, 'nothing grows, so there is nothing to mark');
});

test('a mark covers the fastest of several growths, each node of a node-by-node model', () => {
    const issues = [growth(0.5, { variant: 'nodeGrowsWhateverStep' }), growth(0.9, { variant: 'nodeGrowsWhateverStep' })];
    const mark = markIntendedGrowth(issues, reason);
    assert.equal(mark.rate, 0.9);
    assert.ok(withIntendedGrowth(issues, mark).every((issue) => issue.severity === 'note'));
});

test('a mark needs a reason of some words, at most the limit', () => {
    assert.equal(markIntendedGrowth([growth(1)], ''), null);
    assert.equal(markIntendedGrowth([growth(1)], '   '), null);
    assert.equal(markIntendedGrowth([growth(1)], 'x'.repeat(reasonLimit + 1)), null);
    assert.deepEqual(markIntendedGrowth([growth(1)], `  ${reason}  `), { reason, rate: 1 }, 'kept without the spaces around it');
    assert.equal(normalizeIntendedGrowth({ reason, rate: 0 }), null);
    assert.equal(normalizeIntendedGrowth({ reason, rate: 'fast' }), null);
    assert.equal(normalizeIntendedGrowth({ rate: 1 }), null);
    assert.equal(normalizeIntendedGrowth('intended'), null);
    // A mark with no reason quiets nothing: the warning is shown as the engine gave it.
    assert.equal(withIntendedGrowth([growth(1)], { reason: '', rate: 1 })[0].severity, 'warning');
});
