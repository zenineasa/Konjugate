/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The toolchains Konjugate carries, pinned (docs/proposals/oneCompilerEveryPlatform.md, Part D). Each pin names one upstream
// version and, per platform (`${process.platform}-${process.arch}`), the archive's URL, size and SHA-256; the minisign public key when
// upstream signs its archives; what is kept of it (`keep`, `drop`) and its optional parts. src/packedToolchains.mjs does the rest.
// Moving a pin is a deliberate change: the measurements of tests/engine/zigToolchain.mjs run before one moves.

// Whether the packed Zig carries the macOS headers and libSystem stubs (lib/libc/include/any-darwin-any, lib/libc/darwin), which
// Zig takes from Apple's SDK. Recommendation 21: a legal review decides; until it clears them, nothing ships in a release. This one
// switch (or `--no-darwin-headers` on scripts/packToolchains.mjs) leaves them out, and nothing else changes: the packed Zig then
// says so in its descriptor, builds for macOS use Xcode's SDK when the Mac has one, and Every platform leaves macOS out elsewhere.
export const shipDarwinHeaders = true;

export const zigPin = {
    name: 'zig',
    version: '0.17.1',
    // From https://ziglang.org/download/ ("minisign -Vm <file> -P <key>").
    minisignPublicKey: 'RWSGOq2NVecA2UPNdBUZykf1CCb147pkmdtYxgb3Ti+JO/wCYvhbAb/U',
    signatureSuffix: '.minisig',
    sources: {
        'darwin-arm64': { url: 'https://ziglang.org/download/0.17.1/zig-aarch64-macos-0.17.1.tar.xz', size: 54001240, sha256: '75f1bc7a1e9852f17ec9a0c1895f767c4ec56d46bc8a834920eece1d0359dd8d' },
        'darwin-x64': { url: 'https://ziglang.org/download/0.17.1/zig-x86_64-macos-0.17.1.tar.xz', size: 59496824, sha256: '9af07b20319fbd0c92ee46ad23e81d6a782b1aaea2cfb8dcbff35f1d2c7ddbb7' },
        'win32-x64': { url: 'https://ziglang.org/download/0.17.1/zig-x86_64-windows-0.17.1.zip', size: 100343666, sha256: 'b03f477a1943673e02aca0f570e8030dffd536ce1f45cbc4d3326ec31159562e' },
        'win32-arm64': { url: 'https://ziglang.org/download/0.17.1/zig-aarch64-windows-0.17.1.zip', size: 96063469, sha256: '4789895bdb1e312a2ea73b2a7c0a0cc8d2ab62ba6976e834a7c54cf443377c15' },
        'linux-x64': { url: 'https://ziglang.org/download/0.17.1/zig-x86_64-linux-0.17.1.tar.xz', size: 57411036, sha256: '3581863e3cbcfd0fce0efc682ce7e9e93da96668a977791d356a26d2a7e9b17a' },
        'linux-arm64': { url: 'https://ziglang.org/download/0.17.1/zig-aarch64-linux-0.17.1.tar.xz', size: 52977364, sha256: 'a1546d5646eb184437918d6635ca6b762a0e889eac09cef720ee7a1ed3fe7795' }
    },
    // What building for Konjugate's six targets needs (checked by building each, from an empty cache): the executable, the standard
    // library and compiler_rt (built for any target), clang's headers, libc++, libc++abi and libunwind, and the C library parts of
    // macOS, glibc Linux and mingw-w64 Windows on x86-64 and arm64. Dropped: musl, WASI, the BSDs, other architectures, ThreadSanitizer,
    // the docs.
    keep: [
        'zig', 'zig.exe', 'LICENSE', 'lib/*.zig', 'lib/*.h',
        'lib/std', 'lib/compiler', 'lib/compiler_rt', 'lib/c', 'lib/include', 'lib/libcxx', 'lib/libcxxabi', 'lib/libunwind',
        'lib/libc/*.*', 'lib/libc/glibc', 'lib/libc/mingw', 'lib/libc/darwin',
        'lib/libc/include/any-darwin-any', 'lib/libc/include/any-linux-any', 'lib/libc/include/any-windows-any', 'lib/libc/include/generic-glibc',
        'lib/libc/include/aarch64-linux-any', 'lib/libc/include/aarch64-linux-gnu', 'lib/libc/include/x86-linux-any', 'lib/libc/include/x86-linux-gnu'
    ],
    drop: [],
    parts: {
        darwinHeaders: { paths: ['lib/libc/include/any-darwin-any', 'lib/libc/darwin'], ship: shipDarwinHeaders }
    },
    executable: { win32: 'zig.exe', default: 'zig' }
};

export const toolchainPins = { zig: zigPin };

// The platform key of this process, or of a platform and architecture given (as Electron Packager names them).
export const platformKey = (platform = process.platform, arch = process.arch) => `${platform}-${arch}`;

// The packed archive's file name for a pin and platform, the same in the app's resources and in the release's assets.
export const packedFileName = (pin, platform) => `${pin.name}-${pin.version}-${platform}.tar.zst`;
