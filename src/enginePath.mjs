/* Copyright © 2027 Zenin Easa Panthakkalakath */

// Where the native engine is: KONJUGATE_ENGINE_PATH, else the packaged app's resources, else the checkout's build (out/engine). Its own
// module, with nothing else imported, so the command line's launcher (src/cliLauncher.mjs) finds the engine without loading the app.
import { access } from 'node:fs/promises';
import { join } from 'node:path';

export function engineFileName() {
    return process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine';
}

export async function resolveEnginePath({ applicationPath, resourcesPath, packaged }) {
    const candidates = [
        process.env.KONJUGATE_ENGINE_PATH,
        packaged ? join(resourcesPath, 'engine', engineFileName()) : join(applicationPath, 'out', 'engine', engineFileName()),
        packaged ? join(resourcesPath, 'engine', 'Release', engineFileName()) : null
    ].filter(Boolean);
    for (const candidate of candidates) {
        try {
            await access(candidate);
            return candidate;
        } catch {
            // Try the next supported location.
        }
    }
    return null;
}
