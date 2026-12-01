/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A live twin's events as text for its window (src/twinEventText.mjs): read back as they were, numbers that are not finite included.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eventFromText, eventText } from '../src/twinEventText.mjs';

test('an event read back from its text is the event, NaN and the infinities included', () => {
    const update = { type: 'cycle', cycle: { now: 20, window: { a: [{ time: 1, measured: 2, simulated: Number.NaN, error: Number.NaN }] }, runaway: [{ value: Infinity }], jumps: {} }, stats: { realTimeFactor: Infinity, lag: -Infinity, cycles: 3, note: null } };
    const back = eventFromText(eventText(update));
    assert.deepEqual(back, update);
    assert.ok(Number.isNaN(back.cycle.window.a[0].simulated));
    assert.equal(back.stats.lag, -Infinity);
});

test('text with no number that is not finite is read as it is, and an object that only looks tagged is left alone', () => {
    const update = { type: 'note', message: 'fine', detail: { $number: 'NaN', other: 1 } };
    assert.deepEqual(eventFromText(eventText(update)), update);
    assert.equal(eventText({ value: 1 }), '{"value":1}');
});
