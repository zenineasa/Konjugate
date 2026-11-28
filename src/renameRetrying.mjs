// Copyright © 2026 Zenin Easa Panthakkalakath

import { rename } from 'node:fs/promises';

// rename(), tried again while Windows refuses it for a moment: it answers EPERM, EACCES or EBUSY while another handle has the file
// open (a reader, an antivirus scan, another rename onto it), as two FMU builds at once met in 2.1.3's release checks and the assistant's
// history, writing a conversation over itself, met in 2.1.4's. Ten tries, the waits doubling from `delayMs` to about a second in all; any
// other failure, or one that lasts, is thrown. `rename` is a test's seam.
const transientRenameCodes = new Set(['EPERM', 'EACCES', 'EBUSY']);
export async function renameRetrying(from, to, { rename: renameFile = rename, attempts = 10, delayMs = 2 } = {}) {
    for (let attempt = 1; ; attempt += 1) {
        try {
            return await renameFile(from, to);
        } catch (error) {
            if (!transientRenameCodes.has(error.code) || attempt >= attempts) throw error;
            await new Promise((done) => setTimeout(done, delayMs * 2 ** (attempt - 1)));
        }
    }
}
