/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A file's bytes, read only when it is a regular file of at most `maximumBytes`, its size taken from the file as opened (not looked up
// beforehand by its name, which another program could replace with a larger file between the look and the read): { bytes, info }, or
// `refuse(info)`'s answer (thrown, if it throws) when the file is not a regular file or is larger. Reads no more than the size the file
// had when opened, so never more than `maximumBytes`, even when the file grows while it is read.

import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { open } from 'node:fs/promises';

// Opened without waiting, so a named pipe given in place of a file is refused rather than waited on (on Windows there is no such flag).
const readWithoutWaiting = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0);

export async function readFileAtMost(path, maximumBytes, refuse) {
    const handle = await open(path, readWithoutWaiting);
    try {
        const info = await handle.stat();
        if (!info.isFile() || info.size > maximumBytes) return refuse(info);
        const buffer = Buffer.alloc(info.size);
        let length = 0;
        while (length < buffer.length) {
            const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
            if (bytesRead === 0) break;
            length += bytesRead;
        }
        return { bytes: buffer.subarray(0, length), info };
    } finally {
        await handle.close();
    }
}

// The same, synchronously, for a reader that must answer at once (src/sspFiles.mjs, a bare .ssd's files).
export function readFileAtMostSync(path, maximumBytes, refuse) {
    const descriptor = openSync(path, readWithoutWaiting);
    try {
        const info = fstatSync(descriptor);
        if (!info.isFile() || info.size > maximumBytes) return refuse(info);
        const buffer = Buffer.alloc(info.size);
        let length = 0;
        while (length < buffer.length) {
            const bytesRead = readSync(descriptor, buffer, length, buffer.length - length, length);
            if (bytesRead === 0) break;
            length += bytesRead;
        }
        return { bytes: buffer.subarray(0, length), info };
    } finally {
        closeSync(descriptor);
    }
}
