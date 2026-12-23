---
type: Proposal
title: The engine built by Zig
description: "All four stages built; waiting on the release workflow's first run with it. The engine and its vcpkg dependencies compiled by Zig, Konjugate's own compiler, on every platform, so the engine and the programs and FMUs it builds share one compiler and one way of rounding. Measured: bit for bit with Apple clang, GCC and MSVC on ten models under every method and backend (models with sin, cos, exp, log or tan differ by about one ulp on Linux and Windows, where Zig brings its own versions); on macOS the same speed and memory, once the engine uses macOS's own libc++ and Apple's linker; on Windows 3 to 37 per cent faster than MSVC; on Linux faster on most models and 25 per cent slower than GCC on one. Programs and FMUs now build with Zig first too. Found on the way: v2.3.5 ships a METIS built for macOS 26, and the result file was written in 4 KiB pieces with macOS's libc++."
tags: [proposals, engine, compilers, toolchains, zig, build, performance, reproducibility, macos, linux, windows, metis, libm]
status: draft
implementation: partial
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# The engine built by Zig

## In short

Konjugate ships Zig 0.17.1 as its own compiler for C++ programs and FMUs ([One compiler, every program, every platform](oneCompilerEveryPlatform.md)), but the engine itself is built by three other compilers: Apple clang on macOS, GCC 11 on Linux and MSVC on Windows. This proposal builds the engine and its vcpkg dependencies with that same Zig on every platform. What it gives: one compiler and one floating-point contraction rule for the engine and everything it builds; a Linux engine that runs on any distribution from glibc 2.28 on (the GCC build needs glibc 2.34 and the build machine's libstdc++); a Windows engine built without Visual Studio; and, in a later stage, Zig first in the automatic compiler choice for programs and FMUs, which removes today's MinGW GCC failure on folders named outside ASCII.

The plan is staged, each stage measured before the next: 0, macOS; 1, Linux and Windows; 2, the release and CI workflows switched, the toolbox bit-identity recordings made again; 3, Zig first for programs and FMUs. Windows is the stage that can stop it: if a MinGW-ABI engine is clearly slower than MSVC's, that is decided before going on.

## How it is built

`engine/cmake/zig/zigToolchain.cmake` is a CMake toolchain, chain-loaded by vcpkg (`VCPKG_CHAINLOAD_TOOLCHAIN_FILE`) for the engine and every dependency. It names wrappers beside it as the compilers, archiver and ranlib (`zig-cc`, `zig-c++`, `zig-ar`, `zig-ranlib`, with `.cmd` versions for a Windows host), which read two variables: `KONJUGATE_ZIG`, the zig executable, and `KONJUGATE_ZIG_TARGET`, the target (`aarch64-macos.15.0`, `x86_64-macos.15.0`, `aarch64-linux-gnu.2.28`, `x86_64-linux-gnu.2.28`, `x86_64-windows-gnu`). The vcpkg triplets `arm64-osx-zig`, `x64-osx-zig`, `arm64-linux-zig`, `x64-linux-zig` and `x64-mingw-zig` in `vcpkgOverlays/triplets` build every dependency static, release only, through the same toolchain. vcpkg keys a built package to the toolchain file's text but not to the wrappers', so the toolchain carries a revision line that changes whenever a wrapper changes what it builds.

Every wrapper turns off the UBSan that Zig adds to a build with no `-O`: CMake's compiler checks compile without optimisation, and the sanitizer's runtime comes only from Zig's own linker.

On Linux, Zig links an optimised build with `--gc-sections`, where GCC's toolchain keeps every section; LLD then drops the section behind protobuf's `__start_`/`__stop_linkarr_upb_AllExts` and its plugins fail to link. The toolchain links with `--no-gc-sections`, as GCC did. It also compiles everything `-fPIE` and links a position-independent executable (`-pie`), as Ubuntu's GCC does by default and Zig does not for glibc, so the engine is loaded at a random address; measured on the VM, the same bits and the same speed within noise.

On Windows, MSVC's linker merged `engine/konjugateEngine.manifest` (UTF-8 as the engine's code page) into the executable; with any other linker CMake leaves a `.manifest` source out without a word, and the first Zig engine ran in the computer's code page and could not open a project in a folder named outside it (found by the "Folders named outside ASCII" check on the Windows computer). `engine/konjugateEngine.rc` puts the same manifest in as a resource, which `zig c++` compiles. The Zig engine has the same ASLR, high-entropy and DEP flags as MSVC's, and needs no DLL of its own (MSVC's carried six).

vcpkg builds OpenSSL, the one make-based dependency, with its own MSYS2 tools, which it puts on PATH just before Windows' System32 rather than first. GitHub's Windows runners name Git for Windows' bash and a MinGW before System32, so OpenSSL's configure ran Git's bash, which turned its install paths into Windows paths, and its Makefile took that MinGW's ranlib: the install failed there and nowhere else (the Windows computer's PATH has System32 near the front). `scripts/engineZig.mjs` now puts System32 first for the Zig build on Windows, which puts vcpkg's MSYS2 tools ahead of whatever else a computer has; OpenSSL built on the Windows computer with the runner's order then installs.

### macOS: Zig compiles, Apple links

Zig compiles every source on macOS too, but three things differ from the other platforms.

- **The C++ library is macOS's own.** Zig builds its own libc++ into every C++ program it links. Such a program defines `operator new` and `delete`, and dyld then rewrites every system library in the shared cache that calls them as the program starts. Measured on a hello world: 0.92 MB peak memory and 2.3 ms to start with Apple clang, 8.6 MB and 5.7 ms with Zig. On the engine, 10.3 ms against 7.3 ms to start and about 7 MB more at its peak. The app starts the engine often (every validation, every run), so `zig-c++` compiles against the SDK's libc++ headers (`-nostdinc++ -I<sdk>/usr/include/c++/v1`) and links `/usr/lib/libc++.1.dylib`, as Apple clang does. Measured after: 2.69 MB peak against Apple clang's 2.67 MB.
- **Apple's linker links.** Zig's own Mach-O linker fails on that combination (resolving a GOT load of libc++'s `bad_function_call` vtable in Abseil: "failed to resolve relocations and write atoms: Overflow"), and it ignores `-fuse-ld`. So `zig-c++` hands a link to Apple's clang driver with only objects Zig compiled; a compile-and-link in one step (as CMake's checks do) compiles each source with Zig first. The build needs the Mac's SDK anyway, for CoreFoundation (Abseil's time zones), so this adds no requirement.
- **Apple's frameworks come from the SDK** (`KONJUGATE_ZIG_SDK` or `xcrun --show-sdk-path`): its headers, frameworks and libraries. Clang 22 refuses a form of enum declaration the SDK's CoreFoundation headers use (`-Welaborated-enum-base`), which Apple's clang allows, so that diagnostic is off.

### METIS

On macOS the engine has linked Homebrew's METIS dylib from the build computer, which Homebrew builds for that computer's macOS. The v2.3.5 DMG for Apple silicon carries a `libmetis.dylib` whose minimum macOS is 26.0, beside an engine built for 11.0, in an app whose Info.plist then said 13.0 and whose Homebrew cask said 11. The oldest macOS Konjugate supports is 15 (since 57b81f13 the Info.plist and the cask say so), and dyld is expected to refuse a library built for a newer macOS than it runs on. `KONJUGATE_VCPKG_METIS` makes macOS link vcpkg's METIS statically, as Linux and Windows already do, built by the same toolchain for the engine's own target. The CMake refusal of a static METIS on macOS (August 2026, "corrupted the live simulation event stream") is kept for the Apple clang build; this stage checks the live stream with the static METIS before relying on it.

## Measured

### Stage 0: macOS (Apple M1, macOS 26)

Zig 0.17.1 (clang 22.1.8) against Apple clang, both `-O2 -g`, `-ffp-contract=on`, the same sources. All 77 vcpkg packages built with Zig in 9.5 to 10.5 minutes; the engine itself in 2 minutes; all 17 engine test programs (`ctest`) pass.

Ten models, each run by both engines in ABBA order four times after a warm-up, each sample's time and every state's value hashed (`same` is every run of both engines giving the same hash). Ratios are Zig over Apple clang, medians of the paired runs; *compute* is the engine's own step-loop time, *cycles* and *instructions* are from `/usr/bin/time -l`.

| Model | Same bits | Wall | Compute | Cycles | Instructions |
| --- | --- | --- | --- | --- | --- |
| Lotka–Volterra, one node, explicit Euler, 524,288 steps | yes | 0.972 | 0.944 | 0.960 | 0.967 |
| Lotka–Volterra, two nodes (node by node) | yes | 0.945 | 0.937 | 0.943 | 0.971 |
| Counterflow heat exchanger, 40 segment nodes, explicit | yes | 0.997 | 0.994 | 0.963 | 0.971 |
| Van der Pol μ = 10, Runge–Kutta 4 | yes | 1.013 | 1.007 | 1.013 | 0.989 |
| Van der Pol μ = 10, Tsit5 at 1e-10 | yes | 0.983 | 0.978 | 0.989 | 0.983 |
| Robertson, Rodas4 at 1e-10 | yes | 0.998 | 0.997 | 1.001 | 0.996 |
| Thermal grid, 10,000 nodes, Euler, serial | yes | 1.023 | 1.027 | 1.004 | 0.987 |
| The same on the thread pool, 4 workers | yes | 0.996 | 0.982 | 0.994 | 0.988 |
| Thermal grid, 1,600 nodes, BDF at 1e-8 | yes | 1.016 | 1.014 | 1.011 | 1.005 |
| The same under Rodas4 | yes | 1.004 | 0.994 | 1.007 | 1.007 |

The engine built by Zig gives the same bits under every method and backend, at the same speed: cycles from 6 per cent fewer to 1 per cent more, instructions mostly 1 to 3 per cent fewer, peak memory within 5 per cent. (Measured with the engine and its dependencies targeting macOS 11.0, before the target moved to 15.0.)

Moving the target to macOS 15.0, the oldest macOS Konjugate supports, at first cost the 10,000-node grid 5 per cent more instructions and 15 per cent more wall time; the step loop itself was not slower. The time was in `write` calls: for a target of macOS 12.3 or later, libc++'s headers leave `basic_filebuf` to the system's `libc++.1.dylib` (an explicit instantiation the dylib has had since then), whose `overflow` hands the stream's 4 KiB buffer to `fwrite` each time it fills, so the 36 MB result file went out in about 9,000 writes (a target of 11.0 compiles the headers' own copy, which writes large blocks). The engine now sets a 1 MiB buffer on the result file's stream before opening it (`atomicWrite` in `simulationRunner.cpp`, `convertToVersion2` in `resultWriter.cpp`), on every platform. After the change the grid is back level with Apple clang: instructions 0.99, cycles 1.01 serial and 1.03 on the thread pool, the same bits.

### What did not help

- **`-O3`** in place of `-O2`, the engine alone: the same bits, instructions within 1 per cent, wall time within noise either way (from 2 per cent faster to 4 per cent slower). The engine's time goes to its expression interpreter's per-term work, which `-O3`'s extra vectorisation and unrolling do not reach. It stays at `-O2`.
- **Profile-guided optimisation** with Zig: Zig 0.17 ships no profiling runtime, so `-fprofile-instr-generate` builds and runs but writes no profile.
- **Link-time optimisation** on macOS: Apple's linker cannot read the bitcode of Zig's LLVM 22. On Linux, where Zig links by itself, it is still to be measured.

### Stage 1: Linux and Windows

Built with no source changes on either: all 77 vcpkg packages and the engine, and all 17 engine test programs pass (two of them need `KONJUGATE_CXX` pointing at Zig on a computer with no C++ compiler of its own). The `pid_t` shim expected to collide with MinGW's own did not: the Windows build needs nothing of its own.

**Linux arm64** (Ubuntu 22.04 VM on the M1, 3 GB) against the CI's engine, built by GCC 11.4 at `-O2`. Six ABBA rounds; wall time over the GCC engine, compute for the heat exchanger.

| Model | Same bits | Zig / GCC |
| --- | --- | --- |
| Lotka–Volterra, one and two nodes | yes | 0.97 |
| Counterflow heat exchanger, 40 nodes | yes | 1.27 wall, 1.25 compute |
| Van der Pol μ = 10, RK4 and Tsit5 | yes | 0.97 |
| Robertson, Rodas4 | yes | 1.01 |
| Thermal grid, 10,000 nodes, serial | yes | 0.74 |
| The same on the thread pool | yes | 0.78 |
| Thermal grid, 1,600 nodes, BDF | yes | 0.97 |
| The same under Rodas4 | yes | 0.94 |

The heat exchanger is the one model clearly slower, and it is the model whose time is almost all the expression interpreter (`runInstructions`, inlined into `evaluateTask`): sampled with gdb, clang's version of that loop takes about 2.25 times GCC's samples, and every other function is within noise. Both compile its dispatch to one indirect branch. Two rewrites of the loop were measured on the Mac and did not help (splitting its operand vectors, 2 per cent more instructions; computed-goto dispatch, 7.5 per cent more cycles), nor did `-fno-math-errno` on Linux (no change). The Linux engine built by Zig needs glibc 2.27 symbols and no libstdc++; the GCC one needs glibc 2.34 and libstdc++.

**Windows x64** (8 cores) against the CI's engine, built by MSVC. Four ABBA rounds.

| Model | Same bits | Wall | Compute |
| --- | --- | --- | --- |
| Lotka–Volterra, one node | yes | 0.63 | 0.68 |
| Lotka–Volterra, two nodes | yes | 0.72 | 0.81 |
| Counterflow heat exchanger, 40 nodes | yes | 0.75 | 0.75 |
| Van der Pol μ = 10, RK4 | yes | 0.64 | 0.71 |
| Van der Pol μ = 10, Tsit5 | yes | 0.70 | 0.74 |
| Robertson, Rodas4 | yes | 0.72 | 0.72 |
| Thermal grid, 10,000 nodes, serial | yes | 0.79 | 0.93 |
| The same on the thread pool | yes | 0.81 | 1.02 |
| Thermal grid, 1,600 nodes, BDF | yes | 0.87 | 0.90 |
| The same under Rodas4 | yes | 0.97 | 1.02 |

Windows is not slower: the stop condition of stage 1 is clear. Zig links the same C runtime as MSVC (UCRT, `api-ms-win-crt-*`).

### The math library

On Linux and Windows, Zig's `compiler_rt` defines `sin`, `cos`, `exp`, `log` and `tan`, and its linker takes them ahead of glibc's or UCRT's; `pow`, `sinh`, `tanh`, `erf` and the rest still come from the system. On macOS, where Apple's linker links, all come from the system's libm. A model built only of arithmetic, `sqrt` and those the system supplies gives the same bits as before on every platform; one that uses the five differs in a few values by about one ulp: measured on a model of every transcendental function, 802 values, 1 to 4 differ on Linux (at most 1.33 ulp) and 2 on Windows (at most 0.9 ulp). It is also about 12 per cent faster on that model. Programs and FMUs that Zig builds already use the same `compiler_rt` functions, so the engine then agrees with them. The alternative was to link the system's versions ahead of Zig's, which keeps today's bits exactly. **Decided (23 December 2026): Zig's versions.** The heat exchanger's 25 per cent on Linux is accepted the same day.
## Stages

0. **macOS, measured.** Done, above. The static METIS's live stream is checked (the engine test scripts' METIS stdout isolation check passes with it), and the engine test scripts all pass with the Zig engine.
1. **Linux and Windows, measured.** Done, above: Windows faster, Linux faster except on the heat exchanger, which is accepted; Zig's math functions kept.
2. **The switch.** The `development` preset (out/engine) and `development-no-metis` build with Zig, so `npm run build:engine`, `make engine` and every workflow that runs them do; `configureEngine` (scripts/developmentEnvironment.mjs) first downloads the pinned Zig from `src/toolchainPins.mjs` into `.tools/zig/<version>/` and sets its environment (scripts/engineZig.mjs), on Windows with vcpkg's Ninja, and drops a CMake cache another compiler left in the folder. The computer's own compiler stays as the `system` preset (`npm run build:engine -- --system-compiler`, out/engine-system), and builds `sanitize`, `coverage` and the web builds, as Zig ships no sanitizer or profiling runtime. macOS 15 everywhere the app is built (presets, `MACOSX_DEPLOYMENT_TARGET`); programs and FMUs keep their macOS 11 target. The toolbox recordings, made again on macOS with the Apple clang engine and the Zig one: all 62 Logistics runs and 74 Robotics runs give the same bits. **Contraction, decided (23 December 2026): the rule stays per platform**, within an expression on macOS and never on Linux and Windows, for the engine, programs, FMUs and exported code alike. Measured first: never fusing on macOS costs no speed (cycles within 4 per cent either way) but changes the last bits on 8 of 12 test models; it would make the Mac's engine give Linux arm64's bits on 5 of 7 runs (the two others adaptive, whose step control calls `pow` from each system's libm).
3. **Zig first for programs and FMUs.** Built: in the automatic choice (`chooseCppCompiler`, src/konjugateCompiler.mjs) Konjugate's Zig comes first when the installation carries it, on every platform, without looking for the computer's compiler; the computer's compiler is used when it does not, and can still be chosen in Settings. Settings says why in all nine languages. The "Folders named outside ASCII" check runs with Zig, which must pass, and then with each compiler the computer has, each reported: GitHub's Windows runner's MinGW-w64 GCC cannot write its object files in such a folder ("can't create …\\naïve ?? Müller\\temp\\cc….o: Invalid argument", release run 51256797808), which is reported rather than failed, as it matters only when that compiler is chosen.
