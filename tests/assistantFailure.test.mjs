/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import test from 'node:test';
import { assistantFailureActions, claudeLimitReached } from '../src/assistantFailure.mjs';

test('a failure that may pass offers Try again and another model', () => {
    for (const failure of [{ code: 'connectionFailed' }, { code: 'requestTimedOut' }, { code: 'providerHttpError', message: 'The AI provider returned HTTP 529: Overloaded' }, { code: 'providerHttpError', message: 'The AI provider returned HTTP 429: slow down' }]) {
        assert.deepEqual(assistantFailureActions(failure), { kind: 'passing', retry: true, retryReason: '', signIn: false, anotherModel: true, resets: '' }, JSON.stringify(failure));
    }
});

test('a plan\'s limit reached says when it resets and holds Try again until then', () => {
    const limit = assistantFailureActions({ code: 'planLimitReached', message: 'This Claude account\'s usage limit is reached; it resets Dec 2 at 3:30am.' });
    assert.equal(limit.kind, 'limit');
    assert.equal(limit.retry, false);
    assert.equal(limit.resets, 'Dec 2 at 3:30am');
    assert.equal(limit.retryReason, 'The limit resets Dec 2 at 3:30am');
    assert.equal(limit.anotherModel, true);
    assert.equal(assistantFailureActions({ code: 'planLimitReached', message: 'Limit reached.' }).retryReason, 'The limit has not reset yet');
});

test('a sign-in no longer accepted offers Sign in again, not Try again', () => {
    for (const failure of [{ code: 'toolNotSignedIn' }, { code: 'signInExpired' }, { code: 'toolAccountNotFound' }, { code: 'providerHttpError', message: 'The AI provider returned HTTP 401: bad key' }]) {
        const actions = assistantFailureActions(failure);
        assert.equal(actions.signIn, true, JSON.stringify(failure));
        assert.equal(actions.retry, false);
    }
});

test('a failure asking again will not mend offers another model', () => {
    assert.deepEqual(assistantFailureActions({ code: 'planNotEligible' }), { kind: 'other', retry: false, retryReason: '', signIn: false, anotherModel: true, resets: '' });
    assert.equal(assistantFailureActions({ code: 'whatever' }).retry, true);
});

test('Claude Code\'s words for a limit reached give when it resets', () => {
    assert.deepEqual(claudeLimitReached('Claude AI usage limit reached|1764417600', { formatTime: (date) => date.toISOString() }), { resets: '2025-11-29T12:00:00.000Z' });
    assert.deepEqual(claudeLimitReached('5-hour limit reached ∙ resets 3pm'), { resets: '3pm' });
    assert.deepEqual(claudeLimitReached('You\'ve hit your limit · resets Dec 2 at 3:30am (Asia/Calcutta)'), { resets: 'Dec 2 at 3:30am (Asia/Calcutta)' });
    assert.equal(claudeLimitReached('Not logged in · Please run /login'), null);
});

test('a provider\'s failure is said plainly, with its own words kept apart', async () => {
    const { plainAssistantError: plainly } = await import('../src/assistantFailure.mjs');
    // What is said; the key it is said by is checked with the translations (tests/i18n.test.mjs).
    const plainAssistantError = (message) => {
        const { headline, detail } = plainly(message);
        return { headline, detail };
    };
    assert.deepEqual(plainAssistantError('The AI provider returned HTTP 529: Overloaded'), { headline: 'The provider is busy just now.', detail: 'HTTP 529: Overloaded' });
    assert.deepEqual(plainAssistantError('The AI provider returned HTTP 500: {"error":"No model loaded. Try again."}'), { headline: 'The provider had a problem answering.', detail: 'HTTP 500: No model loaded. Try again.' });
    assert.deepEqual(plainAssistantError('The AI provider returned HTTP 401: {"error":{"message":"bad key"}} Check the key in Settings.'),
        { headline: 'The provider did not accept the sign-in or key. Check the key in Settings.', detail: 'HTTP 401: bad key' });
    assert.deepEqual(plainAssistantError('Claude Code is not signed in.'), { headline: 'Claude Code is not signed in.', detail: '' });
});
