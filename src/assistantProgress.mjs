/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What the assistant panel says while a request is under way, from the progress snapshot the provider
// registry publishes. Plain data in, plain strings out; nothing here is HTML, because the text can
// include what the model wrote.

import { t } from './i18n.mjs';

const slowStartSeconds = 15;

// `attemptElapsedSeconds` is how long the current attempt has been going; the wait for a first reply is
// judged by that, not by the whole request, so a repair attempt does not start out "still waiting".
// Elapsed time as a person reads it: seconds under a minute, then minutes and seconds (1:52).
export function formatElapsed(seconds) {
    const whole = Math.max(0, Math.floor(seconds));
    return whole < 60 ? `${whole} s` : `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

// `fixingProblems`: the request is the model fixing the problems the engine found in its last proposal (repairReason says which).
export function describeAssistantProgress(progress, elapsedSeconds, attemptElapsedSeconds = elapsedSeconds) {
    const { attempt = 1, attempts = 1, phase = 'sending', outputCharacters = 0, thinking = '', repairReason = '', fixingProblems = false } = progress ?? {};
    const retry = attempt > 1 ? t('assistant.progress.attempt', { attempt, attempts }) : '';
    let headline;
    if (phase === 'validating') headline = t('assistant.progress.checking');
    else if (outputCharacters > 0) headline = fixingProblems ? t('assistant.progress.fixing') : t('assistant.progress.writing');
    else if (thinking) headline = t('assistant.progress.thinking');
    else headline = t('assistant.progress.waiting');
    const lines = [];
    if (fixingProblems && repairReason) lines.push(t('assistant.progress.fixingProblems', { reason: repairReason }));
    else if (attempt > 1 && repairReason) lines.push(t('assistant.progress.askedAgain', { reason: repairReason }));
    // A hosted model can queue a request for a while before it sends its first word; without a word on that,
    // a long silence looks like a hang.
    if (phase !== 'validating' && !outputCharacters && !thinking && attemptElapsedSeconds >= slowStartSeconds) {
        lines.push(t('assistant.progress.slowStart'));
    }
    return { headline: `${retry}${headline} · ${formatElapsed(elapsedSeconds)}`, notes: lines };
}
