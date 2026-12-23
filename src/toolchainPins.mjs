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
    // Zig's community mirrors, tried in a shuffled order before ziglang.org (scripts/packToolchains.mjs, upstreamCandidates), from
    // https://ziglang.org/download/community-mirrors.txt on 24 December 2026. Written here, since reading the list would itself
    // depend on ziglang.org; one that has gone away is passed over. Each serves <mirror>/<file> and <mirror>/<file>.minisig.
    mirrors: [
        'https://pkg.hexops.org/zig', 'https://zigmirror.hryx.net/zig', 'https://zig.linus.dev/zig', 'https://zig.squirl.dev',
        'https://zig.mirror.mschae23.de/zig', 'https://ziglang.freetls.fastly.net', 'https://zig.tilok.dev', 'https://zig-mirror.tsimnet.eu/zig',
        'https://pkg.earth/zig', 'https://fs.liujiacai.net/zigbuilds', 'https://zigmirror.com', 'https://zig.chainsafe.dev',
        'https://zig.savalione.com', 'https://zig.bcr.ist', 'https://zig.vortan.dev/zig', 'https://pkg.alexrp.com/zig'
    ],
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
    executable: { win32: 'zig.exe', default: 'zig' },
    // What it carries from others, for Settings › General › About › Third-party licences (recommendation 19): each component, its
    // licence (SPDX), and its text in thirdPartyLicenses/. Names of software, not translated.
    // i18n-ignore-start: names of software and licences
    notices: [
        { component: 'Zig 0.17.1', licence: 'MIT', file: 'zig.txt' },
        { component: 'LLVM, Clang, LLD, libc++, libc++abi, libunwind', licence: 'Apache-2.0 WITH LLVM-exception', file: 'llvm.txt' },
        { component: 'musl (parts of compiler_rt)', licence: 'MIT', file: 'musl.txt' },
        { component: 'mingw-w64, gdtoa, winpthreads', licence: 'ZPL-2.1, MIT and others', file: 'mingwW64.txt' },
        { component: 'GNU C Library headers', licence: 'LGPL-2.1-or-later', file: 'lgpl2.1.txt' },
        { component: 'GNU C Library notices', licence: 'BSD and others', file: 'glibc.txt' },
        { component: 'macOS headers', licence: 'APSL-2.0 and others', file: 'apsl2.txt' }
    ]
    // i18n-ignore-end
};

// Konjugate's Python (recommendation 17): a relocatable CPython 3.14 from python-build-standalone (Astral), its install_only_stripped
// archive per platform, checked against the release's SHA256SUMS (it publishes no signatures). The trim drops Tcl/Tk and tkinter,
// IDLE, turtledemo, the test suites and the manual pages, and the `_dbm` module, which on Linux links Berkeley DB (Sleepycat licence:
// software using it must offer its whole source; elsewhere `dbm` keeps its SQLite backend), and the compiled bytecode; pip, ensurepip, venv and the C headers
// stay, so packages install. src/pythonToolchain.mjs makes Konjugate's environment from it; tests/engine/konjugatePython.mjs checks
// what the trim keeps.
const pythonRelease = '20261201';
const pythonSource = (triple, size, sha256) => ({
    url: `https://github.com/astral-sh/python-build-standalone/releases/download/${pythonRelease}/cpython-3.14.10%2B${pythonRelease}-${triple}-install_only_stripped.tar.gz`,
    size, sha256
});
export const pythonPin = {
    name: 'python',
    version: '3.14.10',
    upstreamRelease: pythonRelease,
    sources: {
        'darwin-arm64': pythonSource('aarch64-apple-darwin', 26931442, '3106ec6408d5b9ebbb759ca09a1206e5191223d571af57de5fb34fe8c30fa703'),
        'darwin-x64': pythonSource('x86_64-apple-darwin', 27072869, '644e71fbc22f61118444e0efaa3a20ef1d427c4ebe345916acded7f02f44d8ad'),
        'win32-x64': pythonSource('x86_64-pc-windows-msvc', 23711089, '9da2532eff1a9e6615487c342e62dfc023ade01e7c1d55e87ad68b2a034599d3'),
        'linux-x64': pythonSource('x86_64-unknown-linux-gnu', 36872459, '5fb0ad8fb10728de5e0edc7d70b816263cbeed6760cea9d0bcd9846fd2039589'),
        'linux-arm64': pythonSource('aarch64-unknown-linux-gnu', 30820528, 'c621a9b25eeca6cd6f5d0d7c5b555c3a5d6035703986b0e14625cc181e83a34c')
    },
    keep: null,
    drop: [
        // Compiled bytecode: packing sets every file's time to 0, so a shipped .pyc no longer matches its source and Python would write
        // it again inside the checked folder, which would then fail its check at every start. Python writes its own once instead.
        '**/__pycache__',
        // macOS and Linux (lib/python3.14/...).
        'lib/python3.*/test', 'lib/python3.*/idlelib', 'lib/python3.*/tkinter', 'lib/python3.*/turtledemo', 'lib/python3.*/turtle.py',
        'lib/python3.*/__phello__', 'lib/python3.*/lib-dynload/_tkinter*', 'lib/python3.*/lib-dynload/_test*',
        'lib/python3.*/lib-dynload/xxlimited*', 'lib/python3.*/lib-dynload/_xxtestfuzz*', 'lib/python3.*/lib-dynload/_dbm*',
        'lib/tcl*', 'lib/tk*', 'lib/itcl*', 'lib/thread*', 'lib/Tix*', 'lib/libtcl*', 'lib/libtk*', 'lib/pkgconfig/tcl*', 'lib/pkgconfig/tk*',
        'include/tcl*', 'include/tk*', 'include/X11', 'share/man', 'bin/idle*',
        // Windows (Lib/, DLLs/).
        'Lib/test', 'Lib/idlelib', 'Lib/tkinter', 'Lib/turtledemo', 'Lib/turtle.py', 'Lib/__phello__', 'tcl',
        'DLLs/_tkinter.pyd', 'DLLs/tcl*.dll', 'DLLs/tk*.dll', 'DLLs/_test*.pyd', 'DLLs/xxlimited*.pyd', 'DLLs/_dbm*.pyd', 'Scripts/idle*'
    ],
    parts: {},
    executable: { win32: 'python.exe', default: 'bin/python3' },
    // What Settings › General › About › Third-party licences lists under Konjugate's Python, each text in thirdPartyLicenses/ (and the
    // whole in ThirdPartyNotices.md, "Konjugate's Python"). Component names and licence identifiers are not translated.
    notices: [
        { component: 'CPython 3.14.10', licence: 'PSF-2.0', file: 'python/cpython.txt' },
        { component: 'pip 26.3', licence: 'MIT', file: 'python/pip.txt' },
        { component: 'OpenSSL 3.5.10', licence: 'Apache-2.0', file: 'python/openssl.txt' },
        { component: 'SQLite 3.54.1', licence: 'blessing', file: 'python/sqlite.txt' },
        { component: 'libffi', licence: 'MIT', file: 'python/libffi.txt' },
        { component: 'Expat 2.11.0', licence: 'MIT', file: 'python/expat.txt' },
        { component: 'mpdecimal 4.0.0', licence: 'BSD-2-Clause', file: 'python/mpdecimal.txt' },
        { component: 'XZ Utils (liblzma)', licence: '0BSD', file: 'python/liblzma.txt' },
        { component: 'bzip2', licence: 'bzip2-1.0.6', file: 'python/bzip2.txt' },
        { component: 'zlib', licence: 'Zlib', file: 'python/zlib.txt' },
        { component: 'zlib-ng', licence: 'Zlib', file: 'python/zlibNg.txt' },
        { component: 'Zstandard', licence: 'BSD-3-Clause', file: 'python/zstd.txt' },
        { component: 'libedit', licence: 'BSD-3-Clause', file: 'python/libedit.txt' },
        { component: 'ncurses', licence: 'X11', file: 'python/ncurses.txt' },
        { component: 'libuuid', licence: 'BSD-3-Clause', file: 'python/libuuid.txt' }
    ]
};

export const toolchainPins = { zig: zigPin, python: pythonPin };

// The platform key of this process, or of a platform and architecture given (as Electron Packager names them).
export const platformKey = (platform = process.platform, arch = process.arch) => `${platform}-${arch}`;

// The packed archive's file name for a pin and platform, the same in the app's resources and in the release's assets.
export const packedFileName = (pin, platform) => `${pin.name}-${pin.version}-${platform}.tar.zst`;
