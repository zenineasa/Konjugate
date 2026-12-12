/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Signing the macOS app with a Developer ID (scripts/signMacApp.mjs): which entitlements each piece of code gets, and that they ask
// for no more than the app needs. The signing itself needs a Developer ID, so it is checked by the release, not here.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { appEntitlements, engineEntitlements, entitlementsFor } from '../scripts/signMacApp.mjs';

const keysOf = async (file) => [...(await readFile(file, 'utf8')).matchAll(/<key>([^<]+)<\/key>\s*<true\/>/g)].map((match) => match[1]);

test('the engine gets its own entitlements, and every other piece of code the app\'s', () => {
    assert.equal(entitlementsFor('/x/Konjugate.app/Contents/Resources/engine/konjugateEngine'), engineEntitlements);
    for (const file of ['/x/Konjugate.app/Contents/MacOS/Konjugate', '/x/Konjugate.app/Contents/Frameworks/Konjugate Helper (Renderer).app/Contents/MacOS/Konjugate Helper (Renderer)',
        '/x/Konjugate.app/Contents/Resources/engine/libmetis.dylib', '/x/Konjugate.app/Contents/Resources/app.asar.unpacked/node_modules/bufferutil/prebuilds/darwin-arm64/bufferutil.node']) {
        assert.equal(entitlementsFor(file), appEntitlements, file);
    }
});

test('the app asks only for the JIT, and the engine only to load code no team signed', async () => {
    assert.deepEqual(await keysOf(appEntitlements), ['com.apple.security.cs.allow-jit']);
    assert.deepEqual(await keysOf(engineEntitlements), ['com.apple.security.cs.disable-library-validation']);
});
