/* Copyright © 2026 Zenin Easa Panthakkalakath */

// An .ssp or a bare .ssd read from disk for the main process (docs/proposals/ssp.md, stage 1), and the tokens a window names a file
// by. A bare .ssd's files are read from beside it, never from outside that folder: packagePath refuses ".." and absolute sources
// before this is asked, and here the file found is resolved through any links and must still lie inside the folder (resolved the
// same way), be a plain file, and be no larger than a file in an .ssp may be. Node only (src/main.mjs and the tests).

import { createHash, randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';
import { readFileAtMost, readFileAtMostSync } from './readFileAtMost.mjs';
import { bareSsdPackage, readSspArchive, sspLimits } from './sspPackage.mjs';
import { SspError } from './sspModel.mjs';

// `readFile(relativePath)` for a bare .ssd in `folder`: the bytes, or null when the file is missing, outside the folder (through a
// link, too), not a plain file, or over the limit.
export function bareSsdFileReader(folder, { maximumBytes = sspLimits.fileBytes } = {}) {
    let realFolder = null;
    return (relativePath) => {
        try {
            realFolder ??= realpathSync(folder);
            const real = realpathSync(join(folder, ...String(relativePath).split('/')));
            if (!real.startsWith(`${realFolder}${sep}`)) return null;
            // Checked and read through one open file, so a file put in its place after the check is not read.
            const read = readFileAtMostSync(real, maximumBytes, () => null);
            return read ? new Uint8Array(read.bytes) : null;
        } catch {
            return null;
        }
    };
}

// The package at `path`: an .ssp read whole (refused unread when over the archive limit), or a bare .ssd with its folder.
export async function sspPackageAtPath(path) {
    const fileName = basename(path);
    const ssp = /\.ssp$/i.test(path);
    const read = await readFileAtMost(path, ssp ? sspLimits.archiveBytes : sspLimits.fileBytes, () => {
        throw new SspError('ssp.tooLarge', { file: fileName }, 'SSP_LIMIT');
    });
    const bytes = new Uint8Array(read.bytes);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const pkg = ssp ? readSspArchive(bytes, { fileName }) : bareSsdPackage(bytes, { fileName, readFile: bareSsdFileReader(dirname(path)) });
    pkg.sha256 = sha256;
    return pkg;
}

// Paths a window names by token: each token is taken once, lapses after `lifetimeMs`, and only the newest `maximum` are kept.
export function createTokenStore({ maximum = 16, lifetimeMs = 30 * 60 * 1000, now = () => Date.now() } = {}) {
    const entries = new Map();
    const prune = () => {
        const time = now();
        for (const [token, entry] of entries) if (entry.expires <= time) entries.delete(token);
        while (entries.size > maximum) entries.delete(entries.keys().next().value);
    };
    return {
        put(value) {
            const token = randomUUID();
            entries.set(token, { value, expires: now() + lifetimeMs });
            prune();
            return token;
        },
        // The value a token names, left in place (a password asked again names it once more).
        peek(token) {
            prune();
            return entries.get(String(token ?? ''))?.value ?? null;
        },
        take(token) {
            prune();
            const key = String(token ?? '');
            const entry = entries.get(key);
            entries.delete(key);
            return entry ? entry.value : null;
        },
        get size() { prune(); return entries.size; }
    };
}
