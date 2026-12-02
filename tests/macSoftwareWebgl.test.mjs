/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ensureMacSoftwareWebgl } from '../scripts/macSoftwareWebgl.mjs';

function fakeElectron({ angleLibraries = false } = {}) {
    const root = mkdtempSync(join(tmpdir(), 'konjugate-mac-webgl-'));
    const libraries = join(root, 'Electron.app', 'Contents', 'Frameworks', 'Electron Framework.framework', 'Versions', 'A', 'Libraries');
    mkdirSync(libraries, { recursive: true });
    mkdirSync(join(root, 'Electron.app', 'Contents', 'MacOS'), { recursive: true });
    writeFileSync(join(libraries, 'libvk_swiftshader.dylib'), '');
    if (angleLibraries) writeFileSync(join(libraries, 'libGLESv2.dylib'), '');
    return { root, libraries, executable: join(root, 'Electron.app', 'Contents', 'MacOS', 'Electron') };
}

test('an Electron without a Vulkan loader gets SwiftShader linked in as one, once', (t) => {
    const electron = fakeElectron();
    t.after(() => rmSync(electron.root, { recursive: true, force: true }));
    const loader = join(electron.libraries, 'libvulkan.dylib');
    assert.equal(ensureMacSoftwareWebgl(electron.executable, { platform: 'darwin' }), loader);
    assert.equal(readlinkSync(loader), 'libvk_swiftshader.dylib');
    assert.equal(ensureMacSoftwareWebgl(electron.executable, { platform: 'darwin' }), loader);
});

test('an Electron whose ANGLE carries its own loader, or another system, is left alone', (t) => {
    const electron = fakeElectron({ angleLibraries: true });
    t.after(() => rmSync(electron.root, { recursive: true, force: true }));
    assert.equal(ensureMacSoftwareWebgl(electron.executable, { platform: 'darwin' }), null);
    const other = fakeElectron();
    t.after(() => rmSync(other.root, { recursive: true, force: true }));
    assert.equal(ensureMacSoftwareWebgl(other.executable, { platform: 'linux' }), null);
});
