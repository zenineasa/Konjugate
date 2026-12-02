/* Copyright © 2026 Zenin Easa Panthakkalakath */

import { existsSync, lstatSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';

// The app is driven (interaction tests, exploring, thumbnails) with --disable-gpu, so WebGL comes from SwiftShader, which
// ANGLE reaches through Vulkan. Since Electron 44 ANGLE is linked into Electron's framework and loads a Vulkan loader by
// name (Libraries/libvulkan.dylib) instead of carrying one, and Electron's macOS download ships none: SwiftShader's
// Vulkan driver is there, but nothing loads it, so every canvas fails to get WebGL. SwiftShader's driver library exports
// the Vulkan entry points itself, so a link to it under the loader's name is enough. A machine whose GPU works never
// needs this; only software rendering does.
//
// Returns the link's path when there is one (made now or before), or null when this Electron does not need or allow it.
export function ensureMacSoftwareWebgl(executablePath, { platform = process.platform, log = console.warn } = {}) {
    if (platform !== 'darwin') return null;
    // .../<Name>.app/Contents/MacOS/<Name> -> .../<Name>.app/Contents/Frameworks/Electron Framework.framework/Versions/A/Libraries
    const libraries = join(dirname(dirname(executablePath)), 'Frameworks', 'Electron Framework.framework', 'Versions', 'A', 'Libraries');
    const driver = join(libraries, 'libvk_swiftshader.dylib');
    const loader = join(libraries, 'libvulkan.dylib');
    if (!existsSync(driver)) return null;
    // Electron 43 and older carry the loader inside ANGLE's own libGLESv2.dylib.
    if (existsSync(join(libraries, 'libGLESv2.dylib'))) return null;
    try {
        lstatSync(loader);
        return loader;
    } catch {}
    try {
        symlinkSync('libvk_swiftshader.dylib', loader);
        return loader;
    } catch (error) {
        log(`Software WebGL will not start: could not link ${loader} to SwiftShader (${error.message}).`);
        return null;
    }
}
