/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Signs a packaged Konjugate.app with a Developer ID, so it can be notarized and opens without a warning (docs/releasePackaging.md,
// "Signing (macOS)"). Every piece of code in the bundle is signed from the inside out with the hardened runtime and a timestamp, by
// @electron/osx-sign, which knows Electron's frameworks and helpers; `codesign --deep` does not sign nested code in the order Apple
// requires, nor give each its own entitlements.
//
//   node scripts/signMacApp.mjs <path to Konjugate.app> --identity "Developer ID Application: Name (TEAMID)"
//
// The engine gets packaging/macos/engine.entitlements: it loads programs and FMUs built on the person's computer, which no team signs.
// Everything else gets packaging/macos/app.entitlements: Electron's JavaScript engine needs to write code it runs (V8's JIT).

import { sign } from '@electron/osx-sign';
import { spawnSync } from 'node:child_process';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
export const appEntitlements = resolve(root, 'packaging/macos/app.entitlements');
export const engineEntitlements = resolve(root, 'packaging/macos/engine.entitlements');

export function entitlementsFor(filePath) {
    return basename(filePath) === 'konjugateEngine' ? engineEntitlements : appEntitlements;
}

export async function signMacApp(app, identity) {
    await sign({
        app,
        identity,
        platform: 'darwin',
        // Signs with what is asked, and nothing added: no provisioning profile, no team id written into Info.plist.
        preAutoEntitlements: false,
        optionsForFile: (filePath) => ({ hardenedRuntime: true, entitlements: entitlementsFor(filePath) })
    });
    // What Gatekeeper and the notary service check first: every nested signature valid, and nothing in the bundle left unsigned.
    const verified = spawnSync('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app], { encoding: 'utf8' });
    if (verified.status !== 0) throw new Error(`${app} is not validly signed:\n${verified.stderr}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const [app] = process.argv.slice(2).filter((arg, index, args) => !arg.startsWith('--') && args[index - 1] !== '--identity');
    const identity = process.argv[process.argv.indexOf('--identity') + 1];
    if (!app || !process.argv.includes('--identity') || !identity) {
        console.error('Usage: node scripts/signMacApp.mjs <path to Konjugate.app> --identity "Developer ID Application: Name (TEAMID)"');
        process.exit(2);
    }
    try {
        await signMacApp(resolve(app), identity);
        console.log(`Signed ${app} as ${identity}.`);
    } catch (error) {
        console.error(error.message);
        process.exit(1);
    }
}
