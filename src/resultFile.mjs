/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A result's file, whichever version it is, read the same way (docs/proposals/growingResults.md, "Reading it").

import { open } from 'node:fs/promises';
import { openGrowingResult } from './growingResultReader.mjs';
import { openIndexedResult } from './indexedResultReader.mjs';

export async function openResult(path, options) {
    const handle = await open(path, 'r');
    const magic = Buffer.alloc(4);
    try {
        await handle.read(magic, 0, 4, 0);
    } finally {
        await handle.close();
    }
    return magic.toString('latin1') === 'KJR\x03' ? openGrowingResult(path, options) : openIndexedResult(path, options);
}
