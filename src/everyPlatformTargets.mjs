/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What an Every platform export builds for (docs/proposals/oneCompilerEveryPlatform.md, Part C2, recommendation 15): each platform with
// the target Konjugate's own compiler, Zig, is given, its oldest supported system included (glibc 2.28, macOS 11). The two macOS builds
// become one universal binary in the merge. It imports nothing, so the release check's summary (scripts/everyPlatformChecks.mjs) runs
// on a runner that has built no engine.
export const everyPlatformTargets = Object.freeze([
    { platform: 'win32', arch: 'x64', zig: 'x86_64-windows-gnu' },
    { platform: 'win32', arch: 'arm64', zig: 'aarch64-windows-gnu' },
    { platform: 'linux', arch: 'x64', zig: 'x86_64-linux-gnu.2.28' },
    { platform: 'linux', arch: 'arm64', zig: 'aarch64-linux-gnu.2.28' },
    { platform: 'darwin', arch: 'x64', zig: 'x86_64-macos.11.0' },
    { platform: 'darwin', arch: 'arm64', zig: 'aarch64-macos.11.0' }
]);
