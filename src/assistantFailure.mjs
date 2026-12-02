/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What the assistant's panel offers when a request fails (docs/aiAssistantGuide.md, "When a request fails"), from the failure's
// code and message: Try again (the same request, the same model and account), Ask with another model (another of the person's
// models, or another of the tool's accounts), and Sign in again (the account or provider no longer signed in). A plan's limit
// reached says when it resets, where the provider said, and Try again waits for that; it is never retried on its own, and
// Konjugate never moves to another account or model unasked.

import { englishText, formatDateTime, t } from './i18n.mjs';

const signInCodes = new Set(['toolNotSignedIn', 'signInExpired', 'credentialRequired', 'toolAccountNotFound']);
const limitCodes = new Set(['planLimitReached', 'usageLimitReached']);
// Failures where asking again, unchanged, may well work: the connection, the provider busy or briefly unavailable, a stalled
// or malformed answer.
const passingCodes = new Set(['connectionFailed', 'requestTimedOut', 'planTemporarilyUnavailable', 'invalidProviderResponse', 'responseTooLarge', 'providerError']);
// Failures that asking again, unchanged, will not mend.
const lastingCodes = new Set(['planNotEligible', 'unsupportedCapability', 'toolNotInstalled', 'emptyRequest']);

// `{ kind: 'signIn' | 'limit' | 'passing' | 'other', retry, retryReason, signIn, anotherModel, resets }`.
export function assistantFailureActions({ code = '', message = '' } = {}) {
    const text = String(message ?? '');
    const status = Number(/\bHTTP (\d{3})\b/.exec(text)?.[1]) || 0;
    if (signInCodes.has(code)) return { kind: 'signIn', retry: false, retryReason: t('assistant.failure.signInFirst'), signIn: true, anotherModel: true, resets: '' };
    if (limitCodes.has(code)) {
        const resets = /\breset(?:s)?\s+(?:at\s+|on\s+)?([^.;\n]+)/i.exec(text)?.[1]?.trim() ?? '';
        return { kind: 'limit', retry: false, retryReason: resets ? t('assistant.failure.limitResets', { when: resets }) : t('assistant.failure.limitNotReset'), signIn: false, anotherModel: true, resets };
    }
    if (lastingCodes.has(code) || status === 400 || status === 404) return { kind: 'other', retry: code !== 'planNotEligible' && code !== 'toolNotInstalled', retryReason: '', signIn: false, anotherModel: true, resets: '' };
    if (passingCodes.has(code) || status === 429 || status >= 500) return { kind: 'passing', retry: true, retryReason: '', signIn: false, anotherModel: true, resets: '' };
    if (status === 401 || status === 403) return { kind: 'signIn', retry: false, retryReason: t('assistant.failure.signInFirst'), signIn: true, anotherModel: true, resets: '' };
    return { kind: 'other', retry: true, retryReason: '', signIn: false, anotherModel: true, resets: '' };
}

// Claude Code's own words for a plan's limit reached ("Claude AI usage limit reached|1764417600", "5-hour limit reached ∙
// resets 3pm", "You've hit your limit · resets Dec 2 at 3:30am"): when it resets, in the person's time where Claude Code gave
// a moment, or in its own words; null when the text is not about a limit.
export function claudeLimitReached(text, { formatTime = (date) => formatDateTime(date, { dateStyle: 'medium', timeStyle: 'short' }) } = {}) {
    const said = String(text ?? '');
    if (!/\b(usage limit|limit reached|hit your limit|rate limit)\b/i.test(said)) return null;
    const epoch = /\|(\d{10})\b/.exec(said)?.[1];
    if (epoch) return { resets: formatTime(new Date(Number(epoch) * 1000)) };
    return { resets: /\bresets?\s+(?:at\s+)?([^·∙|\n.]+)/i.exec(said)?.[1]?.trim() ?? '' };
}

// A failure said plainly ({ headline, detail }): what happened, in the person's words, and the provider's own words for it, when
// they say more (an HTTP status and the provider's JSON, say), to show folded away. A message already plain is the headline.
export function plainAssistantError(message = '') {
    const text = String(message ?? '').trim();
    const http = /^The AI provider returned HTTP (\d{3})(?::\s*([\s\S]*))?$/.exec(text);
    if (!http) return { headline: text, detail: '' };
    const status = Number(http[1]);
    let rest = (http[2] ?? '').trim().replace(/^\.$/, '');
    // The provider's JSON, then any hint Konjugate added after it ("Check the key in Settings…").
    let said = rest;
    let hint = '';
    if (rest.startsWith('{') && rest.includes('}')) {
        const end = rest.lastIndexOf('}') + 1;
        said = rest.slice(0, end);
        hint = rest.slice(end).trim().replace(/^\.\s*/, '');
        try {
            const body = JSON.parse(said);
            said = String(body.error?.message ?? body.error ?? body.message ?? body.detail ?? said);
        } catch { /* the provider's words as they came */ }
    }
    const key = status === 529 || status === 503 ? 'assistant.failure.http.busy'
        : status === 429 ? 'assistant.failure.http.tooMany'
            : status === 401 || status === 403 ? 'assistant.failure.http.notAccepted'
                : status === 404 ? 'assistant.failure.http.unknownModel'
                    : status === 400 ? 'assistant.failure.http.badRequest'
                        : status === 413 ? 'assistant.failure.http.tooLarge'
                            : status >= 500 ? 'assistant.failure.http.providerProblem'
                                : 'assistant.failure.http.refused';
    const headline = englishText(key, { status });
    // A hint Konjugate added is one of its own messages, so it is shown translated too.
    const hintKey = knownHints.find((candidate) => englishText(candidate) === hint) ?? '';
    return { headline: hint ? `${headline} ${hint}` : headline, detail: said ? `HTTP ${status}: ${said}` : `HTTP ${status}`, key, values: { status }, hint, hintKey };
}

const knownHints = ['assistant.remote.geminiOldKey'];

// The headline in the language in use, for the panel.
export function localizedHeadline(plain) {
    if (!plain?.key) return plain?.headline ?? '';
    return [t(plain.key, plain.values), plain.hintKey ? t(plain.hintKey) : plain.hint].filter(Boolean).join(' ');
}
