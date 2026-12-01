/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What a twin's setup says it follows besides the measured states (src/twinWindow/follow.mjs): a few states by name, more by count.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { followSummary } from '../src/twinWindow/follow.mjs';

const states = (count) => Array.from({ length: count }, (_, index) => ({ id: index + 1, label: `Mass ${index + 1} · Temperature`, unit: 'K' }));

test('a few states without a sensor are named, more are counted', () => {
    assert.equal(followSummary(states(1), undefined), 'Mass 1 · Temperature is followed.');
    assert.equal(followSummary(states(3), undefined), 'Mass 1 · Temperature, Mass 2 · Temperature and Mass 3 · Temperature are followed.');
    assert.equal(followSummary(states(3), [2]), 'Mass 2 · Temperature is followed, of the 3 states without a sensor.');
    assert.equal(followSummary(states(1), []), 'The one state without a sensor is not followed.');
    assert.equal(followSummary(states(10), undefined), 'All 10 states without a sensor are followed.');
    assert.equal(followSummary(states(38), undefined), '38 states have no sensor. None is followed yet: add the few you want to see, or none.');
    assert.equal(followSummary(states(38), [1, 2]), '2 states of 38 without a sensor followed.');
    assert.equal(followSummary([], undefined), 'Every state has a sensor: there is nothing else to follow.');
});
