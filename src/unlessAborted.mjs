/* Copyright © 2026 Zenin Easa Panthakkalakath */

// `work` (a promise) awaited unless `signal` is aborted first, which rejects at once with the signal's reason (an AbortError). Cancel on an
// export's building notice then ends it at once, also while Konjugate's compiler is still being prepared for it (unpacked and warmed: about a
// minute the first time), and the preparation is left to finish for the next export.
export function unlessAborted(work, signal) {
    return new Promise((resolve, reject) => {
        if (signal.aborted) {
            reject(signal.reason);
            return;
        }
        const onAbort = () => reject(signal.reason);
        signal.addEventListener('abort', onAbort, { once: true });
        work.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
    });
}
