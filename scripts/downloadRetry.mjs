// Copyright © 2026 Zenin Easa Panthakkalakath

// Trying a download again when it fails, so a runner that loses the network for a moment does not fail a release. Most tools' own
// retries all fall within a few seconds, or leave out a host name that does not resolve, so these pause for longer.

import { setTimeout as sleep } from 'node:timers/promises';

export const downloadRetryPauses = [10_000, 30_000, 60_000];

// Runs `attempt` until it succeeds, pausing between tries, and throws its last error. An error `worthRetrying` refuses is thrown at
// once. `pause` is the tests' seam.
export async function withRetries(attempt, {
    worthRetrying = () => true, beforeRetry = () => {}, pauses = downloadRetryPauses, pause = (milliseconds) => sleep(milliseconds)
} = {}) {
    for (let tried = 0; ; tried += 1) {
        try {
            return await attempt();
        } catch (error) {
            if (tried >= pauses.length || !await worthRetrying(error)) throw error;
            const cause = error.cause?.code ?? error.cause?.message;
            console.warn(`${error.message}${cause ? ` (${cause})` : ''} Trying again in ${pauses[tried] / 1000} seconds (attempt ${tried + 2} of ${pauses.length + 1}).`);
            await pause(pauses[tried]);
            await beforeRetry();
        }
    }
}

// Fetches `url` and gives what `read` makes of the response, its body being part of what is tried again. Any status but a 408, 429 or
// 5xx is thrown at once, as it will not change. Each try has `timeoutMs` in all.
export function fetchWithRetries(url, {
    what = url, headers, read = (response) => response.arrayBuffer().then((bytes) => Buffer.from(bytes)),
    timeoutMs = 10 * 60 * 1000, fetch: fetchUrl = globalThis.fetch, ...retryOptions
} = {}) {
    return withRetries(async () => {
        const response = await fetchUrl(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
        if (!response.ok) {
            const permanent = response.status < 500 && response.status !== 408 && response.status !== 429;
            throw Object.assign(new Error(`Could not download ${what}: ${response.status} ${response.statusText ?? ''}`.trimEnd()), { permanent });
        }
        return read(response);
    }, { ...retryOptions, worthRetrying: (error) => !error.permanent });
}
