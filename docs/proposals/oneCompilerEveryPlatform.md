---
type: Proposal
title: One compiler, every program, every platform
description: "Proposed, design only. Five linked parts. (A) Zig's `zig c++` as Konjugate's own compiler, so C++ programs, FMU export and FMUs built from their sources need no Xcode, Visual Studio or gcc: used when the computer has no compiler of its own, one pinned version checked by SHA-256 and signature, chosen in Settings › Providers. The in-process program boundary is already a C ABI (plain data, no exception crossing it), and Zig-built programs and FMUs were measured on this Mac against Apple clang and the engine: bit for bit on arm64 and on x86_64 under Rosetta, except an FMU under BDF on x86_64, whose last bits move with the optimisation level under Apple clang too; what has to change (an explicit target and minimum OS, hidden symbols, the program cache key, Windows' libm) is listed. (B) FMU export's gaps closed by reusing what code export already writes: Runge–Kutta 4 and Adaptive, programs in the current format and node programs under every method, rollback under Stiff; Python programs refused by name with a short path to a C++ version. (C) An option to put the generated C++ in the FMU's sources/ with FMI 3.0's buildDescription.xml, and an Every platform export cross-compiled with Zig into Windows x64 and arm64, Linux x64 and arm64 and a universal macOS binary, assembled by the existing merge, with a release check on all five CI platforms. (D) Zig and a relocatable CPython 3.14 shipped inside every installer as trimmed archives unpacked on first use, measured at 66–78 MB more per installer and about 0.5 GB once used, Python packages installed on demand into Konjugate's own environment, licences read from the files themselves (LLVM's missing from Zig's release, Berkeley DB trimmed out, the macOS headers for a lawyer), signing and stores per channel, and nothing left to set up but a package a program imports. (E) The snap under strict confinement: snapd's AppArmor template read for what may run and load where, the plugs and Store grants, paths, what is lost against classic, and a strictSnap release check with UTM for the desktop. Twenty-six recommendations to accept or reject one by one, seven stages."
tags: [proposals, fmi, fmu, export, compilers, toolchains, zig, python, cross-compilation, programs, abi, reproducibility, packaging, licences, snap]
status: draft
implementation: none
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# One compiler, every program, every platform

**Status: proposed, design only.** Nothing here is built. The measurements below were taken on 4 December 2026 on an Apple Silicon Mac (macOS 26.7.3, Apple clang 21.0.0) with Zig 0.17.1 and python-build-standalone 20261201, downloaded to a temporary folder outside the repository, and the engine built from master at `1a9d3adb`. Parts D (shipping Zig and Python in the installers) and E (the snap under strict confinement) were added at the user's request the same day. The [Recommendations](#recommendations) are numbered so each can be accepted or rejected on its own.

## In short

- **A compiler Konjugate brings.** C++ programs, FMU export and building an FMU from its sources all need a C++ compiler, and today that is whatever the person installed. Zig (`zig c++`, clang 22 with its own libc++ and C runtimes for every target) can be that compiler on every platform with no setup: shipped inside every installer, one version pinned per Konjugate release, checked by SHA-256 and signature, used when the computer has no compiler of its own and chosen in Settings › Providers.
- **The program boundary is already safe for it.** The in-process ABI (`providerInProcessAbi.hpp`) is `extern "C"`, plain data, no exception crosses it, nothing is freed on the other side. A Zig-built program loaded by the real engine ran and gave the engine's numbers to the bit; an exception thrown inside it reached the engine as a status and a message.
- **Measured: the same bits.** Zig and Apple clang gave identical results for a program using `sin`, `tanh`, `exp`, `pow`, `log1p`, `cbrt`, `atan2` and multiply-adds (100,000 evaluations), for its FMU (2000 steps, equal to the engine's run) and for the fidelity fixture's FMU under Euler, Rodas4 and BDF, on arm64 and on x86_64 under Rosetta, with one exception: BDF on x86_64, whose last bits change between `-O1` and `-O2` under Apple clang itself (Zig at `-O1` gives Apple clang's `-O2`). Windows and Linux were not measured; on Windows, Zig's math functions are not the ones the MSVC-built engine uses.
- **What must change first.** Zig must be told the target and minimum OS (it ignored `-mmacosx-version-min=11.0` and stamped macOS 26.7.3), libraries should export only their entry points, and the program cache key must include the compiler: today it is the source and glue only, so changing compiler, to Zig or anything else, silently reuses the old build.
- **FMU export takes what code export already writes.** Runge–Kutta 4 and Adaptive, programs in the current format and node programs under every method, rollback under Stiff. Python programs stay refused, by name, with **Write it in C++** as the way through, not an embedded Python.
- **Sources and every platform.** **Include its C++ sources** puts the generated model, the glue and Konjugate's header in `sources/` with FMI 3.0's `buildDescription.xml` and a short rebuild note; Konjugate's own source import can rebuild it. **Every platform** cross-compiles with Zig into Windows x64 and arm64, Linux x64 and arm64 and a universal macOS binary in one export, assembled by the merge Konjugate already has. Simulink exports one platform's binary plus optional sources and has no merge.
- **Nothing to set up.** Zig and a relocatable CPython 3.14 ship inside every installer as trimmed archives unpacked on first use: measured, 66–78 MB more per installer (about 40 %; +70 MB on the macOS DMG, built here) and about 0.5 GB in the data folder once used. Python packages install on demand into Konjugate's own environment. Licences, read from the files, allow it with notices; LLVM's licence is missing from Zig's release and the macOS headers need a legal look. What a person still does: install a package a program imports, with one click.
- **A strict snap.** With both toolchains inside, the snap no longer needs classic confinement: snapd's own AppArmor template lets it run what it carries and load what it builds in its own folders (not in the home folder, which lacks `m`); plugs, Store grants, paths and a `strictSnap` release check are set out.
- **Claims stay measured.** Bit for bit is said only for the platform and method pairs a release check verifies; elsewhere "the same source, built for each platform", with differences recorded.
- **Web edition.** It has no FMI and no compiler; nothing here changes it.

## Today

### The compiler

Every native build goes through `engine/src/cppToolchain.cpp`. `buildNativeArtifact` compiles a C++ program with its glue (`buildCppProvider` in `engine/src/providerRuntime.cpp`) and an FMU export (`buildSharedLibrary` in `engine/src/main.cpp`, called by `generateFmuPackage` in `src/fmiExport.mjs`) with `-std=c++20 -O1 -ffp-contract=on`, `-shared -fPIC`, Xcode's SDK and `-mmacosx-version-min=11.0` on macOS, `-static` with MinGW on Windows; or `/std:c++20 /O1 /EHsc /MT /LD` with MSVC's environment found from `cl.exe`. `-ffp-contract=on` is there because the engine is built with it (`engine/CMakeLists.txt`): GCC's default fused differently at `-O1` and an FMU differed in the last bit on aarch64 Linux. `buildFmuSources` builds an FMU from its sources with the C driver beside the C++ one ([Building an FMU from its sources](sourceFmuImport.md)).

The app chooses the compiler in `resolveCppCompiler` (`src/main.mjs`): the Settings › Providers override (`toolchains.json`, `src/providerToolchainStore.mjs`), else `autoDetectCppCompiler`: `xcrun -find clang++` on a Mac; on Windows `cl.exe` on `PATH` and then two fixed Visual Studio paths, then `clang++`, `g++`, `c++`; on Linux `c++`. When none runs, the build fails with "C++ compiler executable not found … Please install a C++ compiler (MSVC cl.exe, MinGW g++, or Clang) or configure the toolchain path in Provider Toolchains", and the FMU source build has a message per platform ("Open Terminal, run `xcode-select --install`", "Install Visual Studio Build Tools with 'Desktop development with C++'"). Installing Xcode's command line tools is about 1 GB; Visual Studio Build Tools several.

**The program cache does not know the compiler.** `buildCppProvider` keys a build by `sha256(source + '\0' + glue)` under `konjugateProviders/` in the temporary folder. A new compiler, a compiler update or a changed flag reuses the old library. FMU builds from sources already key by compiler identity and flags (`src/fmuBuilds.mjs`); programs do not.

### The engine, per platform

| Platform | Engine built with (`release.yml`) | Its C++ runtime | Programs built today with |
|---|---|---|---|
| macOS arm64, x86_64 | Apple clang, `RelWithDebInfo` (`-O2`) | the system's libc++ | Apple clang (`xcrun`) |
| Linux x86_64, arm64 | the runner's gcc (Ubuntu 22.04) | libstdc++ | `c++`, normally gcc |
| Windows x64 | MSVC (Visual Studio generator; "MSVC-only on Windows by design") | MSVC's | `cl.exe` if found, else MinGW `g++` with `-static` |

### The program boundary

`engine/include/konjugate/providerInProcessAbi.hpp` says it outright: the library "cannot assume the provider was built with the same C++ ABI/STL as the engine: everything crossing it is POD, and no C++ exception is ever allowed to cross it". Three tables (`KonjugateInProcessProviderV1`, `KonjugateInProcessNodeProviderV1`, and `KonjugateInProcessProgramV2`, which begins with its own size and ABI version) of `extern "C"` function pointers taking integers, doubles, `const char*` and caller-owned buffers. Strings the library returns (`lastError`, the description JSON) stay owned by the library; checkpoints use query-then-fill so nothing is freed across the boundary; the shims catch every exception (`providerInProcessProgramShim.cpp` maps `OutOfDomain` to status 2, any other to status 1 with the message and line). `KONJUGATE_IN_PROCESS_EXPORT` gives `__declspec(dllexport)` on Windows and default visibility elsewhere. A version 2 C++ program is always built as this in-process library (`CppProviderArtifactKind::programSharedLibrary`), whatever the execution mode; version 1 relationship programs may instead be a worker executable over pipes or shared memory, whose messages are hand-encoded protobuf, also language-neutral.

So the boundary is a C ABI. Nothing about it requires the program and the engine to share a compiler or a C++ standard library.

### FMU export: what it writes and what it refuses

FMU export (`generateFmiModel`, `src/fmiCodeGen.mjs`) pastes each program's source into the generated model, inside a namespace, so an FMU never uses the in-process ABI: the whole model, its programs and the glue are one compiled library. It reuses code export's `buildModel`, `collectProviders` and the Stiff stepping (`cppStiffFmuPieces`, `src/codeExport.mjs`). Standalone code export (`generateStandaloneProgram`) already writes every method and programs under every method; FMU export is narrower:

| In the model | Code export (C++) | FMU export |
|---|---|---|
| Euler, node by node | yes | yes |
| Runge–Kutta 4, Adaptive (Dormand–Prince 5(4), Tsit5) | yes | refused: `fmiExport.methodNotWritten` ("which FMU export cannot write yet; choose Euler, node by node or Stiff") |
| Stiff (Rodas4, Rodas5P), BDF | yes | yes, no rollback |
| A term program in the current format (version 2) | every method | Euler only; under Stiff `fmiExport.programUnder` |
| A node program in the current format | every method (refused if its values settle, or with its own `jacobian()` under Stiff) | Euler only; under Stiff `fmiExport.nodeProgramUnder` |
| A C++ term program in the older format (version 1) | Euler, node by node | Euler, node by node, and the FMU declines rollback (`canGetAndSetFMUstate="false"`) |
| A node program in the older format | refused in C++: `codeExport.noCppEquivalent`, which still says "has no C++ equivalent in the engine", though the engine runs C++ node programs in-process; written in Python by a Python export | refused, the same message |
| A Python program | refused: `codeExport.otherLanguage` ("Provider source is never auto-translated") | refused, the same message; never silently dropped |
| A plugin's program | refused: `codeExport.pluginProvider` (no source) | refused |
| An FMU node | refused: `codeExport.fmuNode` | refused |
| Several outputs on a relationship program, a clock on a value term, a node integrated semi-implicitly, Verlet with a node program | refused by name | refused by name |

Rollback (`fmi2Get/SetFMUstate`, `fmi3Get/SetFMUState`, [Code export](../codeExport.md#exporting-as-an-fmu)) is offered when every program is in the current format (its declared memory is carried word by word) and the method is not Stiff, whose controller and BDF table are not in the captured state.

### One platform per export

Each export carries this computer's binary only; "Konjugate never cross-compiles" (`src/fmiExport.mjs`). **Merge platform FMUs…** (`mergeFmuPackages`) joins exports made on several computers, checking they are one model by the deterministic GUID, filing ARM Linux and Windows binaries under their FMI 3.0 tuples and joining two Mac exports into one universal Mach-O (`universalMachO`). `platformDirectory` names the folder. Nothing is ever written to `sources/`.

For comparison, MathWorks Simulink exports one platform's binary, offers its generated sources as an option (`SaveSourceCodeToFMU`), builds a Linux binary from Windows only through WSL 2, and has no merge.

## Measured

Zig 0.17.1 (released 2 November 2026, `clang version 22.1.8`), the macOS arm64 archive checked against the SHA-256 in `ziglang.org/download/index.json` (the minisign signature was downloaded but not checked: `minisign` is not installed here). The program is `examples/providers/conduction.cpp` with transcendental functions, exceptions thrown and caught inside it, `std::vector` and `std::string`; the FMU models are that program on a two-node model and the FMU fidelity fixture (`tests/engine/fixtures/fmuFidelityFixture.mjs`, 11 values). Every build used the engine's own flags (`-std=c++20 -O1 -ffp-contract=on -shared -fPIC`); Zig was given the target and minimum OS and no Xcode SDK, as on a Mac without Xcode. Results were compared as bit patterns (a hash of every value's bits), not printed decimals.

| What | arm64 | x86_64 (Rosetta) |
|---|---|---|
| Program, 100,000 evaluations through `konjugate_in_process_program_v2`, Zig vs Apple clang | identical | identical |
| The same program's out-of-domain exception: status and message through the C table | correct (status 2, message, line 27) | correct |
| The real engine running the model with the program built by Zig, in-process | identical to the Apple clang build | (no x86_64 engine here) |
| Its FMU, built by the engine's `buildSharedLibrary` with each compiler, 2000 steps | identical to each other and to the engine's run | identical, and identical to arm64 |
| Fixture FMU, Euler node by node, 200 steps | identical | identical |
| Fixture FMU, Rodas4 | identical | identical |
| Fixture FMU, BDF | identical | **differs**: Zig `-O1` gives Apple clang's `-O2` bits; Apple clang's `-O1` and `-O2` differ from each other |

The BDF difference is not Zig's: Apple clang alone gives two answers at two optimisation levels on x86_64, so some step of the pasted BDF code is not stable under optimisation there. It is not the CPU baseline (Zig chose `core2`, Apple clang `penryn`; Zig at `penryn` gave the same bits as before) nor the math library (both import libSystem's `pow` and `nextafter`); it is not isolated yet. The release check already compares Stiff FMUs with the engine to a tolerance, not to the bit (`tests/engine/fmi3ExportFidelity.mjs`), and the engine itself is built at `-O2`.

**Found and fixed (recommendation 8, 4 December 2026).** The step is in BDF's coefficients (`BdfCoefficients`, `engine/include/konjugate/integrators/bdf.hpp`): `errorConstant = kappa * gamma + 1 / (order + 1)`. Under `-ffp-contract=on` a compiler may fuse a product and a sum into one rounding or not; an x86_64 without FMA does not fuse at run time, but at `-O2` clang unrolled the loop over the orders and folded the constants, fusing as it folded, so the table held other last bits than at `-O1` (contraction switched off in that constructor alone made `-O1` and `-O2` agree; switching off vectorisation did not; switching off unrolling or contraction did). Arm64 fuses it in hardware at every level. It is now `std::fma(kappa, gamma, 1 / (order + 1))`, fused and rounded once on every processor, at every optimisation level and with every compiler: the fixture's BDF FMU on x86_64 gives the same bits at `-O1`, `-O2`, `-O3` and with contraction off, and on arm64 the FMU and the engine give the bits they gave before. What remains is not an optimisation level: arm64 and x86_64 still differ in the last bits, for Rodas4 by arm64's fused multiply-adds alone (with contraction off both give the same bits) and for BDF also with contraction off, which points at the system's `pow` (BDF's step control raises to non-integer powers); the release check's tolerance covers both.

**Sizes and time.** Download: 54.0 MB (macOS arm64), 59.5 MB (macOS x86_64), 57.4 MB and 53.0 MB (Linux x86_64, arm64), 100.3 MB and 96.1 MB (Windows x64, arm64, zip). Unpacked: 422 MB, of which the `zig` executable is 199 MB and C library headers and sources for every target 170 MB. The first build for a target takes 20 to 60 s while Zig builds that target's libc++ and C runtime into its cache (75 MB for macOS arm64, 405 MB for all six targets of Part C); later builds of a small program take 0.4 s. A Zig-built library carries its own libc++: 673 KB against Apple clang's 82 KB for the program.

**What a Zig library links and exports.** macOS: only `libSystem` (so the system's libm), libc++ and libc++abi statically with hidden symbols; exported are the entry point and `operator new`/`delete`. Linux (`x86_64-linux-gnu.2.28`, cross-built): `libc.so.6`, `libm.so.6` (glibc's libm, as the gcc-built engine uses), `libpthread`, `libdl`, glibc symbols up to 2.16; exported besides the FMI functions are a few libc++ template instances in `std::__1` (no clash with libstdc++'s `std::`) and `operator new`/`delete`. Windows (`x86_64-windows-gnu`, `aarch64-windows-gnu`): `KERNEL32` and the UCRT (`api-ms-win-crt-*`) but **not** `api-ms-win-crt-math`: `sin` and `exp` come from mingw-w64's own math inside the DLL, not the UCRT's that MSVC code calls. arm64 macOS libraries are ad-hoc linker-signed by Zig as by Apple's linker; x86_64 ones are unsigned (as clang's), which Intel Macs accept.

**Two traps found.** Zig ignored `-mmacosx-version-min=11.0` and stamped the library with this Mac's macOS 26.7.3 (it would refuse to load on anything older); `-target aarch64-macos.11.0` stamps 11.0. And the program cache reused builds across compilers (above).

Every target built from this Mac: `aarch64-macos`, `x86_64-macos`, `x86_64-linux-gnu`, `aarch64-linux-gnu`, `x86_64-windows-gnu`, `aarch64-windows-gnu`, the FMU's library included. None but the macOS ones was run.

## Goals

- A person who installs Konjugate sets up nothing to build C++ programs, export FMUs, build FMUs from their sources or run Python programs, on every desktop platform and in every channel, offline included.
- No change in any number for anyone whose compiler works today.
- FMU export writes what code export writes, so choosing a method or writing a program never closes the FMU door.
- One export can carry every platform's binary and, if asked, the sources to rebuild it.
- Every claim of equality is measured, per platform and method.

## Non-goals

- Building the engine with Zig, or changing how the app is built.
- The web edition: it has no FMI and no compiler; unchanged.
- Embedding a Python interpreter in an FMU; translating Python to C++ automatically.
- Model Exchange FMUs, FMI 1.0, SSP, FMUs inside an exported model (an FMU node stays refused).
- 32-bit targets (`win32`, `x86-windows`, 32-bit ARM Linux), musl Linux, BSDs and WebAssembly FMUs.
- Developer ID signing or notarising an FMU, or Authenticode on its DLLs.

## Part A: Zig as Konjugate's compiler

### What it gives

One download per host holds a clang driver, the linker, libc++, libc++abi and libunwind as sources, and C library headers and stubs for every target: glibc versions down to 2.17, mingw-w64 with the UCRT, macOS's libSystem stubs and headers. `zig c++ -target <tuple>` builds for any of them from any host, with no SDK, sysroot or Visual Studio. It is pre-1.0: options and defaults change between minor versions, so a version is pinned and moved deliberately.

### How it reaches the computer

Inside Konjugate's installers, pinned and trimmed, unpacked into the app's data folder the first time a build needs it: [Part D](#part-d-zig-and-python-inside-konjugates-installers) weighs that against downloading on first use, per channel, with measured sizes. A download stays only as the repair path (a damaged or deleted toolchain folder) and for a channel that cannot carry it.

**Pinning and checking.** Each Konjugate release names one Zig version and, per host, the archive's URL, size and SHA-256, written in the source (as `cmake==4.3.4` is pinned in CI). The release build fetches it, checks that SHA-256 and Zig's minisign signature with Zig's public key (also in the source), trims it (Part D) and packs it; the app checks the packed archive's own SHA-256 before unpacking it into `toolchains/zig-0.17.1/` in its data folder, never into the install, and a manifest hash of the unpacked folder once afterwards, not at every use. The repair download, from Konjugate's own release assets, takes the same checks.

**Licence.** In [Part D](#licences-read-from-the-files-themselves), from the licence files in the release itself.

### Which compiler is used

1. The compiler set in Settings › Providers, as today.
2. Else this computer's compiler, found as today (with `vswhere` for MSVC rather than fixed paths), because that is what every existing setup and every measured equality rests on.
3. Else Konjugate's compiler, which every installation carries, so a build never stops for want of a compiler.

Cross-compiling (Part C) always uses Konjugate's compiler, since no other is set up for it.

### Where a person meets it (user first)

- **Nowhere, until they look.** A program builds, an FMU exports, an FMU builds from its sources, with no question asked. The first build on a computer without a compiler of its own says, in the build's own notice, "Preparing Konjugate's compiler (once, about 20 seconds)", then builds.
- **Settings › Providers › C++ compiler.** A plainly named choice: "This computer's (Apple clang 21.0.0)", "Konjugate's compiler (Zig 0.17.1)" or "Another…" (today's path field). The current line says which is used and why ("This computer's: found by xcrun", "Konjugate's: this computer has none").
- **The build record** (a program's and an FMU's) names the compiler and version, so "built with Konjugate's compiler" is visible in About this FMU and in a run's metadata.

### The ABI, per platform

| Engine | A Zig-built program | Works? | What must change |
|---|---|---|---|
| macOS, Apple clang, system libc++ | `aarch64-macos.11.0` / `x86_64-macos.11.0`, its own libc++ statically, hidden | **Yes, measured** in the real engine on arm64 and by a host on both. Two libc++ in one process are fine: the library's are hidden and two-level namespaces keep the engine's apart | pass `-target <arch>-macos.11.0` (Zig ignores `-mmacosx-version-min`); drop Xcode's `-isysroot` |
| Linux, gcc, libstdc++ | `<arch>-linux-gnu.2.28`, libc++ statically, glibc dynamically | expected yes (not run): only C crosses; libc++ lives in `std::__1`, libstdc++ in `std::`, so names never collide; the exported `operator new`/`delete` resolve to one pair | `-fvisibility=hidden` and a linker list exporting only the entry points, so nothing but the C table is visible; check on both Linux runners |
| Windows, MSVC | `<arch>-windows-gnu`: mingw-w64 with the UCRT, libc++ statically | expected yes (not run): the x64 and arm64 Windows calling conventions are one each; the table is plain C; `KONJUGATE_IN_PROCESS_EXPORT` already exports it; each side has its own heap and nothing is freed across | nothing for the ABI. Numbers: mingw-w64's math differs from the UCRT's, so results may differ from an MSVC build in the last bits |

Zig's `windows-msvc` target is not an option: it needs Microsoft's import libraries and headers, which Zig cannot ship.

**Exceptions** stay inside the library: thrown and caught by its own libc++abi (measured: `OutOfDomain` reached the engine as status 2 with its message and line). Nothing changes in the ABI.

### Numbers

- **macOS.** Measured equal to Apple clang and the engine on arm64 for everything tried, and on x86_64 but for BDF. Konjugate's compiler can be offered on a Mac with no claim weakened.
- **Linux.** Same libm (glibc's, dynamically), same LLVM family as clang, but not gcc: a gcc-built engine and a clang-built program may round differently wherever the compilers contract or order differently. **Measured and fixed (5 December 2026).** The release check's table showed linux-arm64 differing in 6 of 16 cases (ThermalEquilibrium, SpringMassDamper, HeatedRoom, FMI 2.0 and 3.0; up to 4.7e-13 relative) where the runner's own gcc export and the build from sources matched the engine to the bit. The cause is contraction: under `-ffp-contract=on`, clang, and so Zig, fuses `a*b+c` written as one expression into one `fmadd` on arm64, while gcc before 14 treats `on` as `off` (gcc 11.4, the release runners' compiler, emits `fmul` and `fadd` for it at `-O1` under `on`, `off` and even `fast`; it fuses only at `-O2`), so the Linux engine has never fused. x86-64 without FMA rounds the same either way, and the macOS engine is AppleClang, which fuses as Zig does. Rebuilt with `-ffp-contract=off`, the 16 cross-built FMUs ran in a linux/arm64 container against CI's arm64 engine equal to the runner's gcc export in every case, the three models equal to the engine to the bit, and so did the same FMUs built again from their sources by Zig. So contraction now follows how the engine for each target is built (`fpContractFlag` in `engine/src/cppToolchain.cpp`, the one place every Zig build goes through, the engine's own CMake and the Konjugate FMUs' source-build recipe following it): within an expression on macOS, never on Linux or Windows (MSVC 19.52, the Windows engine's compiler, generates no contractions under its default `/fp:precise` since Visual Studio 2022).
- **Windows.** The math functions differ by construction (mingw-w64 vs UCRT). Programs and FMUs that call `sin`, `exp`, `pow` and friends may differ from the MSVC-built engine in the last bits; pure arithmetic should not. This is why this computer's MSVC stays first where it exists.
- **Flags stay the engine's.** `-O1`, and contraction as the engine for the target is built (Linux, above: `-ffp-contract=on` on macOS, `off` elsewhere); the BDF finding says one more thing must be fixed or accepted: x86_64 code whose bits change with the optimisation level.

## Part B: programs in FMU export

Code export already writes each of these, and FMU export already reuses code export's model and the Stiff stepper, so closing the gaps is mostly calling what exists from `doStep`:

| Gap | Proposed |
|---|---|
| Runge–Kutta 4 and Adaptive refused | An FMU steps each global step inside `doStep` with the same pasted integrator headers code export uses (`rungeKutta4GlobalStep`, the Dormand–Prince and Tsit5 controllers), a `cppExplicitFmuPieces` beside `cppStiffFmuPieces`. Adaptive's controller memory lives in the model's members |
| Programs in the current format under Stiff, Runge–Kutta 4, Adaptive | Written as code export writes them: `evaluate()` at every stage, `advance()` once per accepted step, memory in the FMU state. A program's own `jacobian()` under Stiff stays refused, as in code export |
| Node programs in the current format under those methods | The same; a node program whose values settle stays refused, as in code export |
| Rollback under Stiff and Adaptive | The FMU state gains the solver's memory (Rodas4's and the explicit pairs' step controller, BDF's history table, the switching latches), so `canGetAndSetFMUstate` is true for these methods too; checked by restoring mid-run and continuing to the bit, as `tests/engine/fmiStateRestore.mjs` does for Euler |
| Node programs in the older format (C++) | Written under Euler, node by node, as the engine runs them (one `NodeProvider` instance per node, its `evaluate` per substep), rollback declined as for older term programs. Under whole-model methods, refused with words that say what to do: "Node "Controller" is a program in the older format, which an FMU cannot step under Runge–Kutta 4; convert it to the current format", with the Run dialog's **Convert … to version 2 ›** offered beside it. `codeExport.noCppEquivalent`'s "no C++ equivalent in the engine" is corrected either way |
| Python programs | See below |
| Plugin programs, FMU nodes | Stay refused; out of scope |

### Python programs

| Option | For | Against |
|---|---|---|
| **Refuse by name, with Write it in C++ (recommended)** | Small; exact; the FMU stays one self-contained library; the person ends with a C++ program they can read, test and keep | A Python author has to accept a C++ version |
| Embed CPython in the FMU | Runs the program as written | 11–23 MB compressed per platform (Part D, measured), about 90 MB for Every platform's six, one interpreter per process clashes with hosts that embed their own (Simulink, Dymola's Python), the GIL across FMU instances, NumPy and other packages per platform, a Python build per target for Every platform (python-build-standalone), and bit identity with the engine's worker gone at the first library difference |
| Call a Python on the host machine from the FMU | Small FMU | Needs Python and Konjugate's SDK installed on every computer the FMU runs on; fails in exactly the places FMUs go (a customer's Simulink) |
| Translate a Python subset to C++ | No work for the person when it fits | A second compiler to maintain, refusing anything outside the subset; code export already says "provider source is never auto-translated" for good reason |

Konjugate shipping its own Python in the app (Part D) does not change this: an FMU runs in someone else's host, where none of it is.

**Write it in C++** opens the code editor's new C++ program beside the Python one ([Code editor](codeEditor.md)), its ports declared from the Python program's (names, units, memory), and the assistant offered to draft the body; the Test panel runs both on the same inputs and says whether every output agrees, and **Use the C++ program** swaps the node's or term's implementation, keeping the Python one in the project's history. The refusal itself: "The Damper force term is a Python program, and an FMU is one compiled library. Write it in C++ to export an FMU, or export the model as a Python program."

## Part C: sources, and every platform from one computer

### C1. The FMU's sources

**Include its C++ sources** in the export dialog, off by default, with the line "Lets anyone rebuild this FMU for another computer. Your model's equations can be read in them." When on:

```
sources/
  buildDescription.xml       FMI 3.0 §2.4.10, also read by FMI 2.0.4 importers
  model.cpp                  the generated model, its programs and integrators pasted in
  fmiGlue.cpp | fmi3Glue.cpp the FMI functions over SimulationModel
  konjugate/simulationModel.hpp
  README.txt                 how to rebuild, and the licence of Konjugate's files
```

- **The standard's headers, not Konjugate's reduced copies.** Both standards leave the FMI headers out of `sources/` and have the importer supply them; a source FMU's functions are prefixed with the model identifier through `FMI2_FUNCTION_PREFIX` / `FMI3_FUNCTION_PREFIX`. The glue moves to the full published headers (already in `engine/include/fmiStandard/` for source import), so built by an importer it gets the prefix, and built by Konjugate (with the override macro) the unprefixed names, as now.
- **`buildDescription.xml`**: one `<BuildConfiguration modelIdentifier>` with no platform, one `<SourceFileSet language="C++20">` naming `model.cpp` and the glue, `<IncludeDirectory name=".">`. FMI 2.0 exports also list both files in `<CoSimulation><SourceFiles>`. No `compilerOptions`: they are compiler-specific (MSVC refuses `-ffp-contract=on`).
- **`README.txt`**: the commands that give Konjugate's numbers, for clang and gcc (`c++ -std=c++20 -O1 -ffp-contract=off -shared -fPIC -DFMI3_OVERRIDE_FUNCTION_PREFIX -I<FMI headers> -I. model.cpp fmi3Glue.cpp -o <modelIdentifier>.so`; on a Mac, `-ffp-contract=on`), MSVC and `zig c++`, and that another compiler or flags may change the last bits.
- **Licence.** `simulationModel.hpp`, the glue and the pasted integrator code are Konjugate's, MPL-2.0; each keeps its header and the README says so, and that the model's own parts (equations, programs) are the author's, under the project's ownership notice ([Model ownership](modelOwnership.md)). An FMU's binary already contains this code; carrying its source is what MPL-2.0 asks of a distributed binary anyway.
- **No CMake.** The standard suggests CMake as a template, and Konjugate's own importer never runs it; the README's one command is enough.
- **Proof.** An exported FMU with sources and its binaries removed, imported by Konjugate ([Building an FMU from its sources](sourceFmuImport.md)), builds and gives the exported binary's numbers bit for bit on every CI platform; FMPy's `build_platform_binary` builds it too.

### C2. Every platform from one computer

**Platforms** in the export dialog: "This computer (macOS, Apple Silicon)" as today, or **Every platform** (Windows x64 and arm64, Linux x64 and arm64, macOS universal), with the note "Built with Konjugate's compiler for each platform. Checked by Konjugate on: macOS, Linux and Windows on x64 and arm64 (see what is checked)".

| Binary | Zig target | Folder (FMI 2.0 / 3.0) |
|---|---|---|
| Windows x64 | `x86_64-windows-gnu` | `win64` / `x86_64-windows` |
| Windows arm64 | `aarch64-windows-gnu` | `aarch64-windows` (both) |
| Linux x64 | `x86_64-linux-gnu.2.28` | `linux64` / `x86_64-linux` |
| Linux arm64 | `aarch64-linux-gnu.2.28` | `aarch64-linux` (both) |
| macOS | `x86_64-macos.11.0` and `aarch64-macos.11.0`, one universal file | `darwin64` / `x86_64-darwin` and `aarch64-darwin` |

- **Assembly reuses the merge.** Each target's build becomes a one-platform package in memory with `platformDirectory` taking the target instead of `process.platform`, and `mergeFmuPackages` joins them: it already checks the GUID, files ARM binaries under their tuples and makes the universal Mach-O. `libraryExtension` likewise takes the target.
- **The FMU's own computer's binary.** For the computer exporting, its native compiler's build is used when this computer's compiler is chosen, so the binary that the export notice's **Try it as a node** and **Compare with original** check is the one people already trust; the other platforms are Zig's. With Konjugate's compiler chosen, all six are Zig's.
- **glibc 2.28** (RHEL 8, Ubuntu 18.10 and later) and **macOS 11** are the floors, said in the dialog's details. FMI 3.0's §2.5.1.4 asks for `RPATH=$ORIGIN` on ELF, which the Linux link sets.
- **macOS signing.** arm64 macOS will not load unsigned code; Zig's linker ad-hoc signs it, as Apple's does (measured). An ad-hoc signature identifies nothing: a host that enforces library validation (a hardened, notarised app such as some commercial tools) refuses any library not signed by a Developer ID, Konjugate's native exports included. Konjugate claims "ad-hoc signed, as a locally built library is", nothing more; **Merge platform FMUs…** keeps whatever signature each slice carried. Downloaded FMUs get the quarantine attribute from the browser; hosts that extract them deal with it as with any FMU.
- **Windows.** DLLs are unsigned, as today's; SmartScreen does not judge DLLs loaded by a host. They need only Windows' own DLLs and the UCRT, present on Windows 10 and later.
- **Time and space.** The first Every platform export builds six runtimes, 2 to 6 minutes, into a cache of about 400 MB (shown in Settings › Providers with **Clear**); later ones take seconds per platform. Progress shows per platform, with Cancel.
- **Sources** (C1) can be included as well; then a platform not listed can still be built.

**What Konjugate can claim.** "One source, built for each platform." Bit for bit with the engine only where the release check (below) shows it, per platform and method; the export's details list which those are, read from a table the release check maintains. Konjugate cannot claim bit identity across compilers and math libraries in general: Windows' math differs (Part A), x86_64 BDF moves with optimisation, and an importing host on another processor computes in its own way anyway. A difference found is recorded with its size in the release's notes for the export.

### The release check

A new job in `release.yml`, `crossBuiltFmus`:

1. On `ubuntu-22.04` (first `macos-latest`, but a release's other jobs take four macOS runners and the dry run left this one waiting until it was cancelled; Zig's output does not depend on the computer it runs on), with the pinned Zig: export the [FMI compatibility](../../examples/fmi/README.md) examples, the fidelity fixture under Euler, Runge–Kutta 4, Rodas4 and BDF, and the program model of [Measured](#measured), each as FMI 2.0 and 3.0 with **Every platform** and **Include its C++ sources**; upload them.
2. In `releaseChecks`, on each of the five runners (`macos-latest`, `macos-15-intel`, `ubuntu-22.04`, `ubuntu-22.04-arm`, `windows-latest`), after `make engine`: download them, import each with Konjugate (Add › FMU… as `tests/engine/fmuSourceImport.mjs` does) and with FMPy, run, and compare every output at every communication point with the engine's own run on that runner, and with that runner's native export: bit for bit where the native export already is, to the Stiff checks' tolerance otherwise, every difference printed with its size. Strip the binaries and rebuild from sources there, and compare again.
3. Write the table of what matched, per platform and method, as an artifact, which the release copies into the app for the export dialog's "what is checked".

Windows arm64 is built but run by no runner today; it is listed as "built, not checked" until a `windows-11-arm` runner is added.

## Part D: Zig and Python inside Konjugate's installers

The aim: a person installs Konjugate and sets up nothing, whatever they write programs in. This part measures what shipping Zig and a Python runtime inside every installer costs, reads the licences from the files themselves, and decides, per component and per channel, between shipping and downloading.

### Python today

Konjugate never ships Python. Python programs (terms, node programs, tuning objectives) and add-ons' Python providers run with the interpreter set in Settings › Providers (`toolchains.json`, `python.interpreterPath`), else `python3` or `python` found on `PATH` (`resolvePythonInterpreter` in `src/main.mjs`); `engineAdapter.mjs` passes it to the engine with the SDK folder (`engine/sdk/python`) on `PYTHONPATH`. The SDK itself uses only the standard library; a person's programs may import anything (NumPy, SciPy), and a launcher add-on can declare up to eight modules, which `launcherHost.mjs` checks by importing them in the chosen Python and names when missing. On a Mac without developer tools, `python3` on `PATH` is Apple's stub that offers to install them; on Windows it can be the Store's alias stub (both noted in `engineAdapter.mjs`). No add-on in `registry/` uses Python today. The web edition runs Python with Pyodide and is not touched here.

### Python: which runtime

[python-build-standalone](https://github.com/astral-sh/python-build-standalone) (Astral, MPL-2.0 build scripts) publishes relocatable CPython builds for all five platforms, `install_only_stripped` archives with a `SHA256SUMS` file per release; release `20261201` carries CPython 3.12.16, 3.13.18, 3.14.10 and 3.15.2. Its documentation (`docs/running.rst`, Licensing) says it builds against libedit rather than readline and disables `_gdbm`, so that no GPL code is linked. Measured here: all five 3.13.18 archives matched `SHA256SUMS`; the macOS arm64 and x86_64 (Rosetta) builds ran from a copy with no setup (`ssl`, `sqlite3`, `lzma`, `bz2`, `ctypes`, `decimal`, `venv` all import; OpenSSL 3.5.10, SQLite 3.54.1); `python -m venv` took 3.5 s with pip and 0.06 s without; `pip install numpy scipy` into that venv worked (NumPy 2.5.5, SciPy 1.18.1, 132 MB).

**Version.** CPython 3.14: the newest with a year of wheels behind it (3.15 is two months old), supported upstream until October 2030. The archives measured were 3.13's; 3.14's are within 1.8 MB of them on every platform (the release's own asset list).

**Packages.** NumPy and SciPy alone are 132 MB installed, so nothing beyond pip is shipped. Konjugate keeps one virtual environment of its own in its data folder, made from the shipped Python the first time a Python program runs (3.5 s). When a program imports a module that is missing, the program's check and the Run dialog say so by name with **Install numpy** (pip from PyPI, its download size shown), and **Install from a file…** takes a wheel for an offline computer. A project lists the packages its programs import (`python.packages`, name and version, written when one is installed for it), so opening it elsewhere offers "Install the 2 packages this project's programs use". Settings › Providers › Python offers "Konjugate's Python (3.14)", "Another…" (a person's own Python or conda environment, as today) and **Python packages**, listing what Konjugate's environment holds, with Remove.

### Sizes, measured

Every archive below was downloaded, checked and unpacked here on 4 December 2026. Downloads and compressed sizes are in MB (10⁶ bytes); sizes on disk are as `du` reports them (MiB). "Trimmed" removes what Konjugate does not use, and was checked by use: the trimmed Zig built the FMU fixture's model with its glue for all six targets of Part C, and C, from an empty cache; the trimmed Pythons ran.

| Zig 0.17.1 for | Download | Unpacked | Trimmed | Trimmed, xz -6 | of which the `zig` executable |
|---|---|---|---|---|---|
| macOS arm64 | 54.0 MB | 422 MB | 352 MB | 51.1 MB | 190 MB |
| macOS x86_64 | 59.5 MB | 429 MB | 362 MB | 57.1 MB | 200 MB |
| Windows x64 | 100.3 MB (zip) | 410 MB | 343 MB | 55.6 MB | 181 MB |
| Linux x64 | 57.4 MB | 422 MB | 339 MB | 54.7 MB | 192 MB |
| Linux arm64 | 53.0 MB | 393 MB | 326 MB | 49.8 MB | 164 MB |

Zig's trim keeps the executable, its standard library and `compiler_rt` (needed to build any target), clang's headers, libc++, libc++abi and libunwind, and the C library parts for Konjugate's six targets (`any-darwin-any`, `darwin`, `any-linux-any`, `generic-glibc`, `aarch64-linux-*`, `x86-linux-*`, `glibc`, `any-windows-any`, `mingw`); it drops musl, WASI, the BSDs, the other 60-odd architectures, ThreadSanitizer and the docs. It saves only about 70 MB because the executable (LLVM, clang and LLD inside) is half the folder; Windows' headers are a further 70 MB, kept for building Windows binaries from any computer. Building for a target fills Zig's cache once: 75 MB for one target, 337 MB for all six, measured from empty.

| CPython 3.13.18 for | Download | Unpacked | Trimmed | Trimmed, xz -6 |
|---|---|---|---|---|
| macOS arm64 | 25.5 MB | 66 MB | 56 MB | 16.5 MB |
| macOS x86_64 | 25.3 MB | 66 MB | 57 MB | 16.7 MB |
| Windows x64 | 22.4 MB | 69 MB | 43 MB | 10.8 MB |
| Linux x64 | 35.7 MB | 104 MB | 93 MB | 23.4 MB |
| Linux arm64 | 29.7 MB | 85 MB | 74 MB | 18.8 MB |

Python's trim drops Tcl/Tk and `tkinter`, IDLE, `turtledemo`, the test suites and man pages, and on Linux the `_dbm` module (see licences); it keeps pip, `ensurepip`, `venv` and the C headers, so packages install.

**Into an installer.** How much an installer grows depends on its compression, so the macOS figures were measured by building disk images with `hdiutil` in the release's own format (UDZO, zlib):

| macOS arm64 DMG (UDZO) | Grows by |
|---|---|
| Trimmed Zig, unpacked in the app | 142.7 MB |
| Trimmed Zig and Python, unpacked in the app | 171.9 MB |
| The same two as `.tar.xz` archives in the app, unpacked on first use | 70.0 MB |

zlib barely compresses the 199 MB executable; LZMA-based formats (NSIS's, a deb's xz, a snap's squashfs) do about as well as `xz -6`, so for them the unpacked and the archived figures are both about the xz column. Unpacking the archives on first use took 17.6 s (Zig) and 10.3 s (Python) on this Mac.

| Platform | Today: installer (2.3.1) | Today: installed | + Zig | + Zig + Python | Installed, then data folder on first use |
|---|---|---|---|---|---|
| macOS arm64 | 169.8 MB DMG | 361 MB (2.3.0 app, measured) | 220.9 MB (archive) or 312.5 MB (unpacked) | 239.8 MB (archives, measured) or 341.7 MB (unpacked, measured) | +69 MB in the app; +352 MB Zig, +56 MB Python, +75 MB Zig cache |
| macOS x86_64 | 177.2 MB DMG | not measured | about 234 MB (archive) | about 251 MB (archives) | +74 MB; +362 MB, +57 MB, +75 MB |
| Windows x64 | 169.1 MB setup, MSIX | not measured (the MSIX artifact did not finish downloading here) | about 225 MB | about 235 MB | +66 MB; +343 MB, +43 MB, +75 MB |
| Linux x64 | 189.5 MB AppImage, 152.4 MB deb | 477 MB (deb `Installed-Size`) | about 244 / 207 MB | about 268 / 231 MB | +78 MB; +339 MB, +93 MB, +75 MB |
| Linux arm64 | 189.3 MB AppImage, 147.1 MB deb | 480 MB (deb `Installed-Size`) | about 239 / 197 MB | about 258 / 216 MB | +69 MB; +326 MB, +74 MB, +75 MB |

"About" rows add the measured xz sizes of the trimmed archives to today's measured installer; only the macOS arm64 rows were built whole. Shipping both adds 66–78 MB to each installer (about 40 %), and, once used, about 0.5 GB to the data folder (0.75 GB once every platform has been built for).

### Licences, read from the files themselves

From the Zig 0.17.1 release's own files (its `LICENSE`, `lib/libcxx/LICENSE.TXT`, `lib/libc/mingw/COPYING`, `lib/libc/musl/COPYRIGHT`, `lib/libc/glibc/LICENSES`, the headers' own comments) and python-build-standalone's `downloads.json` and `LICENSE.*.txt` files:

| Component | Licence | Redistribute in an installer? | Notice Konjugate must ship |
|---|---|---|---|
| Zig: compiler, standard library, `compiler_rt` | MIT (`LICENSE`); parts of `compiler_rt` ported from LLVM's compiler-rt and from musl, said in each file | yes | Zig's MIT notice |
| LLVM, Clang, LLD, linked into the `zig` executable | Apache-2.0 WITH LLVM-exception | yes | the licence text; **Zig's release carries none for them**, so Konjugate adds LLVM's `LICENSE.TXT` itself (the same text as `lib/libcxx/LICENSE.TXT`) |
| libc++, libc++abi, libunwind (sources) | Apache-2.0 WITH LLVM-exception | yes | their `LICENSE.TXT` |
| mingw-w64: CRT, headers, math, `gdtoa`, winpthreads | ZPL 2.1 overall (`COPYING`); 31 of 32 CRT files public domain; math 68 of 87 public domain, the rest permissive; `gdtoa` the netlib notice ("the above copyright notice appear in all copies and … supporting documentation"); winpthreads MIT | yes | `COPYING`, the `gdtoa` and winpthreads notices |
| glibc headers and ABI lists | LGPL-2.1-or-later, with the notices in `LICENSES` ("be sure to include this file along with any binary distributions") | yes; only headers and symbol lists are shipped, and programs link the target system's own glibc | `LICENSES`, and the LGPL-2.1 text, which the release does not include |
| macOS headers (`any-darwin-any`), `libSystem.tbd`, `SDKSettings.json` | per file: Apple Public Source License 2.0 (455 of 574 headers), BSD or Apache in others; no licence file in the release | APSL 2.0 §2.1 allows distributing unmodified source with the licence; **the files come from Apple's SDK, and whether Apple's SDK agreement adds terms beyond the files' own licences is a question for a lawyer, not settled here** | the APSL 2.0 text |
| musl, WASI libc, BSD headers, ThreadSanitizer | MIT, Apache/MIT, BSD, Apache-LLVM | yes | none: trimmed out |
| CPython | PSF-2.0 (with CNRI's) | yes | `LICENSE.txt` (in the archive) |
| OpenSSL 3.5, SQLite, libffi, expat, mpdecimal, xz, bzip2, zlib, zlib-ng, zstd, libedit, ncurses, uuid | Apache-2.0, public domain, MIT, MIT, BSD-2-Clause, 0BSD, bzip2-1.0.6, Zlib, Zlib, BSD-3-Clause, BSD-3-Clause, X11, BSD-3-Clause | yes | each text (python-build-standalone's `LICENSE.*.txt`, also inside its full archives) |
| Tcl, Tk, Tix, libX11, libXau, libxcb | TCL, MIT | yes | none: trimmed out |
| Berkeley DB 6.0.19 (Linux `_dbm` only, confirmed in the module's strings) | Sleepycat: anyone distributing software that uses it must offer that software's complete source | Konjugate's sources are public (MPL-2.0), but a person's programs are not; **removed by the trim** | none once removed |
| pip and what it vendors | MIT, with Apache-2.0, BSD and MIT parts | yes | its `licenses/` folder |

Konjugate's `ThirdPartyNotices.md` and `thirdPartyLicenses/` gain these entries, and Settings › About's licences screen lists them under "Konjugate's compiler" and "Konjugate's Python".

**What a person's built code carries.** A program built and run on the person's own computer is not distributed, so nothing applies. An FMU is distributed: a Zig-built binary contains libc++, libc++abi and libunwind (the LLVM exception waives the notice for "portions … embedded into an Object form"), parts of Zig's `compiler_rt` (MIT, with musl-derived parts, MIT), and on Windows mingw-w64's CRT and maths, `gdtoa` when the code formats or parses numbers, and winpthreads when it uses threads. glibc and macOS's libSystem are linked dynamically from the system and add nothing. So every FMU Konjugate builds with its compiler gets `documentation/licenses/` (the folder FMI 3.0 defines for this, and a plain folder in FMI 2.0) with Zig's MIT notice, musl's, and for Windows binaries mingw-w64's `COPYING`, the `gdtoa` notice and winpthreads'; a few kilobytes, and the export's details say so. FMUs built with this computer's own compiler are as today.

### macOS headers: what we ship and why

This section is written for the legal review of recommendation 21. It sets out facts, measured or read from primary sources on 4 December 2026, and the question; it draws no legal conclusion.

**What is shipped.** The Zig 0.17.1 release as ziglang.org publishes it (for macOS arm64, `zig-aarch64-macos-0.17.1.tar.xz`, SHA-256 `75f1bc7a…dd8d`, checked against Zig's minisign signature), trimmed by leaving files out and modifying none (Part D). Of what concerns macOS, it carries three things: `lib/libc/include/any-darwin-any/`, 574 header files, the C library headers for macOS (this release has no per-architecture macOS header folder; the one folder serves `aarch64-macos` and `x86_64-macos`); `lib/libc/darwin/libSystem.tbd`, a text "stub" naming the symbols `/usr/lib/libSystem.B.dylib` exports, which the linker reads in place of the library; and `lib/libc/darwin/SDKSettings.json`, whose whole content is `{"Version":"27.0"}`. It carries no framework headers or framework stubs, no Apple binaries and no SDK (`MacOSX.sdk`).

**Their licence headers.** Each header carries its own. Of the 574, 455 name the Apple Public Source License, 85 contain the word BSD and 23 the word Apache (a file can contain several). Of the 194 that Konjugate's builds actually read (below): 176 APSL 2.0, such as `Availability.h` ("This file contains Original Code and/or Modifications of Original Code as defined in and that are subject to the Apple Public Source License Version 2.0 (the 'License'). You may not use this file except in compliance with the License."), `AvailabilityInternal.h` and `AvailabilityVersions.h`; 13 BSD-style, such as `_locale.h`, `_wchar.h`, `__wctype.h` and `_wctype.h`; one public domain, `machine/limits.h`; and four with an Apple copyright line and no licence text in the file: `arm/_limits.h` ("Copyright (c) 2004-2007 Apple Inc. All rights reserved."), `arm/_types.h` ("Copyright (c) 2000-2007 Apple Inc. All rights reserved."), `arm/signal.h` ("Copyright (c) 2000-2009 Apple, Inc. All rights reserved." and "Copyright (c) 1992 NeXT Computer, Inc.") and `stdint.h` ("Copyright (c) 2000-2010 Apple Inc."). `libSystem.tbd` and `SDKSettings.json` carry no notice. Konjugate ships the APSL 2.0 text as `thirdPartyLicenses/apsl2.txt`.

**Where the four come from.** Each was found in Apple's own open-source releases, compared on 4 December 2026 against the newest tags Apple has published (no later tag exists; none is marked as the source of SDK 27.0), and against each repository's main branch with the same result. Three are byte for byte the files Apple publishes: `arm/_limits.h` is xnu's [`bsd/arm/_limits.h`](https://github.com/apple-oss-distributions/xnu/blob/xnu-12377.121.6/bsd/arm/_limits.h) and `arm/signal.h` is xnu's [`bsd/arm/signal.h`](https://github.com/apple-oss-distributions/xnu/blob/xnu-12377.121.6/bsd/arm/signal.h), both at tag `xnu-12377.121.6`, and `stdint.h` is Libc's [`include/stdint.h`](https://github.com/apple-oss-distributions/Libc/blob/Libc-1752.120.2/include/stdint.h) at tag `Libc-1752.120.2`. The fourth, `arm/_types.h`, is xnu's [`bsd/arm/_types.h`](https://github.com/apple-oss-distributions/xnu/blob/xnu-12377.121.6/bsd/arm/_types.h) at `xnu-12377.121.6` less 10 lines: its `#if defined(KERNEL)` branch through `#else` and the matching `#endif`, keeping the lines between them that hold when `KERNEL` is not defined; running `unifdef -UKERNEL` on xnu's file gives Zig's byte for byte. That is the step xnu's build applies when it installs public headers, read in the same tag: [`bsd/arm/Makefile`](https://github.com/apple-oss-distributions/xnu/blob/xnu-12377.121.6/bsd/arm/Makefile) lists `_types.h`, `signal.h` and `_limits.h` in `DATAFILES`, installed as `INSTALL_MD_LIST`; [`makedefs/MakeInc.rule`](https://github.com/apple-oss-distributions/xnu/blob/xnu-12377.121.6/makedefs/MakeInc.rule#L349) installs that list through `unifdef` with `$(SINCFRAME_UNIFDEF)`; and [`makedefs/MakeInc.def`](https://github.com/apple-oss-distributions/xnu/blob/xnu-12377.121.6/makedefs/MakeInc.def#L1460) defines that as including `-UKERNEL`. `_limits.h` and `signal.h` have no `KERNEL` sections, so the same step leaves them unchanged. Both repositories carry the Apple Public Source License 2.0 at their root ([xnu's `APPLE_LICENSE`](https://github.com/apple-oss-distributions/xnu/blob/xnu-12377.121.6/APPLE_LICENSE), [Libc's `APPLE_LICENSE`](https://github.com/apple-oss-distributions/Libc/blob/Libc-1752.120.2/APPLE_LICENSE), the same file); it is the 2003 text naming Apple Computer, Inc., while `thirdPartyLicenses/apsl2.txt` is Apple's later edition, which notes the 2007 change of name and has the same terms. SHA-256 of Zig's copies: `arm/_limits.h` `b64325f6…3478`, `arm/signal.h` `de0bc923…d8c6`, `arm/_types.h` `4f0bde85…24fa`, `stdint.h` `9d070aad…ed3c`.

**What Konjugate's builds use (measured).** Every kind of C++ Konjugate builds (version 1 relationship and node programs and version 2 programs, loaded in-process; a version 1 program as a worker executable; FMU exports for FMI 2.0 and 3.0 with a program) was built with the packed Zig alone for `aarch64-macos.11.0` and `x86_64-macos.11.0`, recording every header each compile read. They read 194 headers from `any-darwin-any`, the rest from libc++, libc++abi and clang's own headers inside Zig, and Konjugate's own; none from Xcode, the Command Line Tools or `/usr/include`. No command had `-isysroot`, `--sysroot` or `-framework`, and no generated code, glue, SDK header or link line of Konjugate's names a framework (CoreFoundation, Accelerate or any other). Every library and executable links `/usr/lib/libSystem.B.dylib` alone (through `libSystem.tbd`) and says macOS 11.0 as its oldest system.

**How Zig obtains them.** Zig's tool `tools/fetch_them_macos_headers.zig` ([Codeberg](https://codeberg.org/ziglang/zig/src/branch/master/tools/fetch_them_macos_headers.zig), [GitHub mirror](https://github.com/ziglang/zig/blob/master/tools/fetch_them_macos_headers.zig)) compiles a C file against a macOS SDK on a Mac (`-isysroot`, the SDK found on the machine or given with `--sysroot`) and copies exactly the headers named in the compiler's dependency list: the SDK's C library headers that the C standard headers reach. Zig's [0.7.0 release notes](https://ziglang.org/download/0.7.0/release-notes.html#macOS-libc-headers): "Zig now provides libc headers for macOS, and therefore it is possible to cross-compile C code, targeting macOS." Its [0.8.0 release notes](https://ziglang.org/download/0.8.0/release-notes.html#macOS-Support): "Zig provides libc header files for macOS, for both x86_64-macos and aarch64-macos, using the experimental fetch-them-macos-headers project."

**The question for review.** May Konjugate redistribute, inside its installers and unmodified, a Zig release (MIT licensed) that contains these libc header files and the libSystem stub, as Zig's own releases and the redistributors below already do? This is distinct from redistributing Apple's SDK, its frameworks or Apple binaries, none of which Konjugate does. A narrower part of it: whether each file's own licence (APSL 2.0 for most, BSD-style for some; for the four with no licence text, the APSL 2.0 of the xnu and Libc repositories Apple publishes them in, above) is what governs it, or whether the terms of the SDK the files were copied from, Apple's [Xcode and Apple SDKs Agreement](https://www.apple.com/legal/sla/docs/xcode.pdf) (document EA2002), also reach these files.

**Who redistributes them today.** Each checked on 4 December 2026:

- **ziglang.org**: every Zig binary release since 0.7.0 contains them; 0.17.1's has the 574 files above.
- **Homebrew** ([formula `zig`](https://formulae.brew.sh/formula/zig), homebrew-core): builds 0.17.1 from Zig's source tarball `https://ziglang.org/download/0.17.1/zig-0.17.1.tar.xz`, which contains `lib/libc/include/any-darwin-any`, and distributes the built bottles (licence field: MIT).
- **PyPI** ([`ziglang`](https://pypi.org/project/ziglang/) 0.17.1): Python wheels of about 100 MB per platform, made by Zig's own [`zig-pypi`](https://codeberg.org/ziglang/zig-pypi) project, which "Repackage[s] official Zig downloads as Python wheels".
- **conda-forge** ([`zig-feedstock`](https://github.com/conda-forge/zig-feedstock)): builds Zig from its source with patches of its own; the installed contents were not inspected here.
- **Linux and other distributions**: Repology lists Zig in 79 repositories, among them Arch, Fedora, Alpine, Gentoo, openSUSE, Nix, Ubuntu (25.10 and later), FreeBSD, MacPorts, Scoop and Chocolatey ([repology.org/project/zig](https://repology.org/project/zig/versions)). Checked in one: [Arch Linux's `extra/zig`](https://archlinux.org/packages/extra/x86_64/zig/) lists 613 entries under `usr/lib/zig/libc/include/any-darwin-any` and `usr/lib/zig/libc/darwin/libSystem.tbd`. The others' contents were not inspected.
- **Uber's [`hermetic_cc_toolchain`](https://github.com/uber/hermetic_cc_toolchain)** (a Bazel C/C++ toolchain built on Zig) does not host Zig: every build downloads the official release from `https://ziglang.org/download/{version}/…` (`toolchain/private/zig_sdk.bzl`).

**For contrast, projects that go further.** [`mitchellh/zig-build-macos-sdk`](https://github.com/mitchellh/zig-build-macos-sdk) redistributes parts of the macOS SDK itself, frameworks included, stating "All files in this repository are distributed in an unmodified state, per section 2.2.A, paragraph (ii) of the Xcode and Apple SDKs Agreement" and asking its users to agree to that agreement. [`hexops/mach-system-sdk`](https://github.com/hexops/mach-system-sdk) (last changed in 2022) has its build script clone pinned SDK repositories and "even prompt for XCode license agreement in the case of macOS SDKs". Konjugate needs no framework, so neither approach applies to it.

**An alternative not adopted: [`Jarred-Sumner/xmac`](https://github.com/Jarred-Sumner/xmac).** It downloads the Command Line Tools' SDK sub-package (about 55 MiB) from Apple's software-update CDN on each machine, after `--accept-license`, "and nothing redistributed"; its README says it is used in Bun's CI to cross-compile macOS binaries. It avoids redistribution, but the agreement's §2.2.A grants a licence to "Install a reasonable number of copies of the Apple Software on Apple-branded computers that are owned or controlled by You", so installing the SDK on Windows or Linux sits against that wording, a point on which projects differ. Konjugate does not adopt it: its builds need only the libc headers above. It could become an opt-in, on a Mac, only if Apple frameworks were ever needed.

**If the review says no.** One switch, `shipDarwinHeaders` in `src/toolchainPins.mjs` (or `--no-darwin-headers` when packing), leaves out `any-darwin-any` and `lib/libc/darwin`, and nothing else changes: on a Mac with Xcode or the Command Line Tools, Konjugate builds with that computer's compiler and SDK, as it does today (or Zig given that SDK with `--sysroot`); on a Mac without them, C++ programs and FMU export wait for those tools; and "Every platform" built on Windows or Linux leaves the macOS binary out.

### Signing, scanning and stores

- **macOS.** Konjugate is ad-hoc signed today, not notarised. Under a Developer ID with the hardened runtime, every Mach-O it ships must be signed with a timestamp: `zig`, `python3.14`, `libpython`, and Python's two extension modules. Spawning `zig` and `python` is allowed under the hardened runtime; what needs an entitlement is loading code built here: the engine (which `dlopen`s programs and FMUs) and Python (which imports pip-installed modules) need `com.apple.security.cs.disable-library-validation`, as the engine already would today for programs and FMUs. Notarisation does not look inside a `.tar.xz`, so binaries inside the archives are signed before packing, and what the app unpacks carries no quarantine attribute (the app does not set `LSFileQuarantineEnabled`), so Gatekeeper does not judge it again. Not tried here: no Developer ID exists yet.
- **Windows.** SmartScreen judges files carrying the mark of the web; a compiler inside the installer, or unpacked by the app, carries none. Defender scans every file written: the first unpack writes about 20,000 files, which may take far longer than the 18 s measured on a Mac (not measured). Compiler output (fresh, unsigned DLLs) can draw heuristic false positives, as MSVC's and MinGW's builds can today. The Store's 10.2.2 forbids "dynamic inclusion of code" that changes the described functionality ("download a remote script and subsequently execute that script"); a compiler the listing describes is arguably within it, and shipping it in the package removes the question.
- **Chocolatey and Homebrew** wrap the same installer and DMG; Chocolatey's VirusTotal step sees a larger installer with a compiler in it, so a false positive there is somewhat likelier. **The apt repository** is Konjugate's own, so Debian's rule against bundled copies does not apply. **Flathub** would need the toolchain as pinned sources in its manifest; it is further from ready for other reasons ([Package manager distribution](../packageManagerDistribution.md#flathub)).
- **Updates.** Every channel but the Store, the snap and AppImageUpdate downloads the whole installer for each release, so every update grows by the 66–78 MB too. The Store's MSIX block map, snap deltas and AppImage's zsync reuse blocks that did not change, which holds while the pin does not move: the archives are byte-identical between releases that share a pin, which the release build checks.

### The choice: bundled, bundled as archives, or downloaded on first use

Three ways to put the same pinned, trimmed toolchains on a computer, with this Mac's measured numbers (macOS arm64; other platforms in the tables above):

| | A. Bundled, unpacked in the app | B. Bundled as archives, unpacked on first use | C. Downloaded on first use |
|---|---|---|---|
| DMG download for everyone (today 169.8 MB) | 341.7 MB (+171.9, measured) | 239.8 MB (+70.0, measured) | 169.8 MB (+0) |
| Other installers (today 147–189 MB) | about +66–78 MB (LZMA-type compression does as well as xz) | about +66–78 MB | +0 |
| Installed app (today 361 MB) | +408 MB (352 Zig + 56 Python) | +69 MB, then +408 MB in the data folder once used | +0, then +408 MB once used |
| Network at first use | none | none | 67.6 MB (51.1 + 16.5), once; the official, untrimmed archives would be 79.5 MB |
| Time at first use | none (the first build of a target still takes 20–60 s, in every option) | about 28 s to unpack | the download, then about 28 s |
| Offline lab, air-gapped computer | works | works | needs **Get it from a file…** and a second file carried in |
| Every update (full-installer channels) | +172 MB each time | +70 MB each time | +0; a new download only when the pin moves |
| People who never write a program | pay the full size | pay 70 MB | pay nothing |
| Microsoft Store 10.2.2 | no question | no question | arguable: code fetched after install, though the listing describes it |
| Strict snap | fits (read-only, `mrklix`) | unpacking into `$SNAP_USER_COMMON` is allowed but pointless; the snap is compressed already | allowed technically (`mrkix` there), and the Snap Store's reviewers see a snap that fetches executables |
| macOS notarisation | everything signed and notarised in place | signed before packing; not notarised, never quarantined | signed by Zig and Astral, not by Konjugate; not notarised, not quarantined |
| What can fail at first use | nothing new | a full disk | a full disk, a proxy, a firewall, GitHub or ziglang.org down |
| Matches "set up nothing" | yes | yes | yes, with a wait and the network |

B costs everyone 70 MB per download for a working compiler and Python on the first click, offline included; C costs nothing up front and 68 MB plus a wait for those who use it, and depends on the network at exactly the moment a person tries a program; A costs 2.5 times B for nothing B lacks, except notarisation in place. Which matters more, the 40 % larger download for everyone or the first-use download for some, is the user's call; the recommendation below takes B because offline use, the Store and the snap all favour shipping, and because the people who download a simulation tool are the ones who will write a program.

### Ship or download, per component and channel

| Channel | Zig | Python | How |
|---|---|---|---|
| DMG, Homebrew tap | ship | ship | the trimmed `.tar.xz` archives in `Contents/Resources/toolchains/`, unpacked into the data folder on first use (+70 MB, measured, instead of +172 MB unpacked) |
| Windows setup, Chocolatey | ship | ship | the archives beside the engine, unpacked on first use (+66 MB) |
| Microsoft Store | ship | ship | the archives in the package, unpacked into the package's data folder; nothing downloaded, so 10.2.2 never arises |
| AppImage, deb | ship | ship | the archives (+69–78 MB), unpacked into `~/.local/share/Konjugate/toolchains` on first use |
| Snap | ship unpacked | ship unpacked | inside the read-only snap, used where they are; no unpack step, see Part E |
| Any, as repair | download | download | when the unpacked folder fails its manifest check and the archive is missing, from Konjugate's release assets, checked against the pinned SHA-256 |

Recommended: B everywhere but the snap. Downloading on first use is better nowhere as the main path: every channel can carry 66–78 MB, and offline labs, the Store's 10.2.2 and the strict snap all favour shipping. It stays as the repair path.

### What a person still sets up

With both shipped: **nothing** to build and run C++ programs, export FMUs for this computer or every platform, build FMUs from their sources, or run Python programs and tuning objectives that use the standard library. What remains:

- **Python packages** a program imports: one click per package, **Install numpy**, needing the network once (or a wheel file offline).
- **On the snap**: connecting `joystick` and `alsa` for gamepads and MIDI, and `removable-media` for USB drives, unless the Store grants them automatically (Part E).
- **Not new, unchanged by this**: macOS's first-open steps and Windows' SmartScreen prompt for an installer that is not signed, until Konjugate signs; Open MPI and OpenMP for code export's parallel modes, which run outside Konjugate.

## Part E: Snap under strict confinement

### Why the snap is classic, and why that reason goes away

`distribution/snap/snapcraft.yaml` is `confinement: classic` because programs run the host's `g++`/`clang++` and `python3`; under strict confinement the snap's root is its base (`core24`), so a host compiler is not there to find, and with `system-files` AppArmor still refused executing host binaries. The Snap Store rejects every revision until classic is granted, and its reviewer (forum topic 54041, 30 November 2026) said classic is for mature, well-known applications. With Zig and Python inside the snap, nothing on the host is needed, and strict confinement is enough.

### What strict confinement allows, from snapd's source

snapd's default AppArmor template (`interfaces/apparmor/template.go`, `canonical/snapd` master at `75cd6dd565`, 3 December 2026):

| Path | Rule | What Konjugate does there |
|---|---|---|
| `$SNAP/**` (the snap) | `mrklix`: read, map executable, lock, link, run | runs `zig`, its clang and LLD (Zig re-runs its own executable), `python3`, the engine |
| `$SNAP_USER_DATA/**` (`~/snap/konjugate/<revision>`) | `mrkix` and `wl` | the app's data folder (Electron's user data): installed FMUs and add-ons, Konjugate's Python environment |
| `$SNAP_USER_COMMON/**` (`~/snap/konjugate/common`) | `mrkix` and `wl` | Zig's cache and the program builds, shared across revisions so a refresh does not rebuild |
| `/tmp/**` (private to the snap) | `mrwlkix` | the engine's temporary builds (`konjugateProviders`, FMU export), as today |
| `/{dev,run}/shm/snap.konjugate.**` | `mrwlkix` | shared memory: only names with that prefix, so the shared-memory program transport's segment names need the prefix under a snap (to check) |

So building a library or executable in `$SNAP_USER_COMMON` or `/tmp` and then `dlopen`ing or running it is allowed (`m` and `ix`). **The `home` interface is different**: it grants `rwkl` plus `ix` (`interfaces/builtin/home.go`, with `###HOME_IX###` filled in `interfaces/apparmor/backend.go`) but not `m`, so a library in the person's home cannot be mapped executable. Konjugate must never build into a project's folder or load a library from there under the snap, and a person's own conda or venv Python in `~` would start but fail to import compiled modules; Konjugate's own Python, in `$SNAP` with its environment in `$SNAP_USER_DATA`, has no such limit. `/media/*/**` and `/mnt/**` are `mrwklix` under `removable-media`.

### Plugs

| Plug | Why | Connected |
|---|---|---|
| `desktop`, `desktop-legacy`, `wayland`, `x11`, `opengl`, `gsettings` | an Electron window, GPU drawing, the file chooser through `xdg-desktop-portal` | automatically |
| `home` | projects, recordings and FMUs in the home folder | automatically on desktop systems |
| `network` | MQTT, Modbus, OPC UA sources, the assistant's providers, PyPI, update checks | automatically |
| `network-bind` | the push service's server, the assistant's sign-in loopback, the live twin's listener | automatically |
| `browser-support` (without `allow-sandbox`) | what Chromium needs to run in a snap; Chromium's own sandbox stays off, see below | automatically |
| `password-manager-service` | `safeStorage` keeps assistant keys in the keyring (`aiConfigurationStore.mjs`) | manual, or granted by the Store |
| `joystick` | gamepads and joysticks ([Steering a model by hand](humanInputBinding.md)) | manual (`deny-auto-connection: true`) |
| `alsa` | MIDI controllers (Web MIDI reads the ALSA sequencer) | manual |
| `removable-media` | recordings and FMUs on USB drives | manual |

Not needed: `audio-playback` (the app plays no sound), `serial-port` (no serial sources), `camera`. **Granting** `joystick`, `alsa`, `removable-media` and `password-manager-service` automatically is a request on the snapcraft forum's store-requests category, judged per snap; until granted, the app says on the gamepad and MIDI screens "In the snap, allow Konjugate to read gamepads: Settings › Apps › Konjugate, or `snap connect konjugate:joystick`".

**No `allow-sandbox`.** Chromium's own sandbox needs user namespaces, which `browser-support` gives a snap only with `allow-sandbox: true`; snapd's base declaration denies it, and the Snap Store grants it only to vetted publishers, mostly real browsers, while Electron apps are told to use `--no-sandbox` and rely on strict confinement. Asking for it was the only reason the Store's automated review held revision 9 (v2.3.5) for a person's review. So the snap does not ask for it: `launch.sh` always starts Electron with `--no-sandbox` and the strict confinement is the boundary, as for most Electron snaps (the AppImage keeps its own kernel check, `packaging/linux/AppRun`). Revisit if Konjugate becomes a verified publisher.

### Environment and paths

`launch.sh` sets, before starting Electron: `ZIG_GLOBAL_CACHE_DIR` and `ZIG_LOCAL_CACHE_DIR` to `$SNAP_USER_COMMON/zig-cache`; the engine's program build directory (`providers.buildDirectory`) to `$SNAP_USER_COMMON/programs`; `PYTHONNOUSERSITE=1`; Konjugate's Python environment at `$SNAP_USER_DATA/python-env` (per revision, so a refresh that changes Python's minor version starts a fresh one, rebuilt from the project's package list). The engine finds Zig at `$SNAP/usr/lib/konjugate/resources/toolchains/zig/zig` and Python at `…/toolchains/python/bin/python3`, as the app's own paths, not `PATH`. `TMPDIR` stays the snap's private `/tmp`. FMU export, FMUs built from their sources and Every platform write there and in `$SNAP_USER_COMMON`, never next to the project.

### What a strict snap loses against classic

- **The host's compilers, SDKs and libraries**: a program that includes a system header (`/usr/include/opencv4`, Eigen from apt) or links a system library cannot see it. Mitigation: Konjugate's compiler with headers kept next to the project or anywhere in the home folder (readable), and a program's **Include folders** setting; header-only libraries work, compiled system libraries do not.
- **The host's Python and its packages**, and a home-folder conda or venv Python's compiled modules (no `m` in home, above). Mitigation: Konjugate's own Python environment, with packages installed into it.
- **Files outside the home folder and removable media**, and hidden top-level folders in home (`~/.something`), except through the file chooser's portal, which grants a chosen file.
- **Running other host programs**, which Konjugate does not do once both toolchains are inside.

### Testing it

- **Build** the strict snap with `snapcraft pack --destructive-mode` in an `ubuntu:24.04` container (Docker on this Mac works for that, as it did for the classic snap). Docker cannot test confinement here: Docker Desktop's Linux VM (`linuxkit`) has no AppArmor (`/sys/module/apparmor/parameters/enabled` does not exist in an `ubuntu:24.04` container; checked).
- **A release check on GitHub Actions**, `strictSnap`, on `ubuntu-24.04` and `ubuntu-24.04-arm` (snapd and AppArmor enforcing; the first run prints `aa-status` and `snap version` to prove it): `snap install --dangerous` the strict snap, connect its manual plugs, then run inside the snap's confinement through `snap run --shell konjugate`, the check's commands given on its standard input (the engine under the app's own profile): a model with a C++ program in-process; an FMU export, then the FMU run by the engine; an FMU built from its sources; Every platform, its Linux binary run; a Python program importing NumPy installed into Konjugate's environment from PyPI; and the app itself started under Xvfb for one headless run (`--cli validate`, then a window opened, checked to have started with `--no-sandbox`, and closed). It runs on every release, beside `releaseChecks`; for now it only reports (the release does not wait on it) until it has passed on GitHub's runners, then it joins the release job's `needs`.
- **Publishing**: `snapRelease` is back, to the Store's `edge` channel on each version tag, gated on `strictSnap` per architecture: it uploads exactly the snap `strictSnap` built, installed and checked there (published only when every check passed on that architecture), and the release does not wait on either. `stable` follows the Store's review of the auto-connection request and the UTM pass.
- **Multipass** (`multipass launch 24.04`) is the local real-VM way to repeat the check by hand.
- **The UTM virtual machine** (Ubuntu 26.04 arm64, which has no `g++`, the honest case): installing from the Store's edge channel, the desktop session (Wayland, the file portal, the keyring), a gamepad and a MIDI controller passed through over USB, and the interaction tests' smoke run. UTM is used wherever a real desktop is the right tool. Its step-by-step checklist is in [Package manager distribution](../packageManagerDistribution.md#snap) ("In a real desktop"); the check's commands are `tests/snap/insideStrictSnap.mjs`.

## Risks

- **Zig moves fast.** Minor versions change flags and defaults (`-mmacosx-version-min` was ignored). Mitigation: one pinned version, the measurement checks above run in CI before a pin moves.
- **Windows numbers.** mingw-w64's math vs the UCRT's. Mitigation: MSVC stays first where installed; the difference is measured and said.
- **Installers 40 % larger, and every update with them.** Mitigation: the archives, not unpacked folders (70 MB instead of 172 MB in a DMG); delta-capable channels reuse unchanged archives while the pin holds.
- **The macOS headers' provenance.** Zig takes them from Apple's SDK; their own notices are APSL 2.0 or BSD, but Apple's SDK agreement is not settled here. Mitigation: a legal review before the first release that ships them (recommendation 21).
- **Defender and first unpack on Windows.** 20,000 files scanned on first use; not measured. Mitigation: unpack once, in the background, with progress; measure on the Windows runner.
- **Store grants for the snap.** Auto-connection is granted per snap by people (`allow-sandbox` is not asked for, above). Mitigation: everything works with manual connections, which the app explains where they matter.
- **Sources reveal the model.** Off by default, and the checkbox says so in its own words.
- **A host refusing ad-hoc signed libraries.** Not new; said in the help.

## Recommendations

1. **Ship Zig inside every installer**, pinned and trimmed, as a `.tar.xz` archive unpacked into the data folder on first use (unpacked inside the snap); not downloaded on first use.
2. **Check it at both ends**: the release build checks Zig's SHA-256 and minisign signature, pinned in Konjugate's source; the app checks the packed archive's SHA-256 before unpacking and the folder's manifest once after; a repair download from Konjugate's release assets with the same checks.
3. **Order of choice**: the Settings compiler, else this computer's, else Konjugate's; Konjugate's always for cross-compiling.
4. **Entry points**: no question asked; "Preparing Konjugate's compiler (once)" in the first build's notice; a C++ compiler choice in Settings › Providers naming what is used and why.
5. **Key program builds by compiler too**: the compiler's identity and version, the target and the full flags join the source and glue in the cache key. Needed whether or not Zig is accepted.
6. **Call Zig with an explicit target and minimum OS** (`<arch>-macos.11.0`, `<arch>-linux-gnu.2.28`, `<arch>-windows-gnu`), the engine's flags (`-O1 -ffp-contract=on`), and libraries exporting only their entry points.
7. **Keep the in-process ABI as it is.** It is already C; Zig-built programs need no change to it. Verify on Linux and Windows runners before relying on Zig there.
8. **Find and fix the x86_64 BDF bits that move with optimisation**, or record them as a tolerance, before claiming anything for BDF on Intel.
9. **FMU export under Runge–Kutta 4 and Adaptive**, from code export's steppers.
10. **Programs in the current format, term and node, under every method an FMU exports**, as code export writes them.
11. **Rollback under Stiff and Adaptive**, with the solver's memory in the FMU state.
12. **Older-format C++ node programs** written under Euler, node by node (no rollback), refused under whole-model methods with words saying how to convert; correct the `noCppEquivalent` message.
13. **Python programs refused by name in FMU export, with Write it in C++**; no embedded Python in an FMU, no translator.
14. **Include its C++ sources**, off by default, with `buildDescription.xml`, the FMI 2.0 `<SourceFiles>`, the glue on the standard headers, a README with the exact commands and the MPL-2.0 note, no CMake.
15. **Every platform** export with Zig: Windows x64 and arm64, Linux x64 and arm64 (glibc 2.28), macOS universal (11.0), assembled by `mergeFmuPackages`, ad-hoc signed on macOS, nothing else claimed.
16. **A release check** that imports the cross-built FMUs on all five runners, compares them with each runner's engine and native export, rebuilds them from sources, and publishes what matched, which the export dialog shows.
17. **Ship CPython 3.14 inside every installer**, from python-build-standalone, pinned by SHA-256, trimmed (no Tcl/Tk, IDLE, tests, and no `_dbm` on Linux), the same way as Zig.
18. **Python packages on demand, none bundled**: Konjugate's own environment made on first use; **Install numpy** where a program needs a missing module, **Install from a file…** offline; the project lists its programs' packages; a person's own Python stays available in Settings.
19. **Notices from the files**: add LLVM's licence (Zig's release carries none for the LLVM inside it), the LGPL-2.1 text for glibc's headers, APSL 2.0 for the macOS headers, mingw-w64's, and every Python component's, to `ThirdPartyNotices.md`, `thirdPartyLicenses/` and the licences screen.
20. **Notices in FMUs Konjugate's compiler builds**: `documentation/licenses/` with Zig's and musl's MIT notices, and for Windows binaries mingw-w64's, `gdtoa`'s and winpthreads'.
21. **A legal review of shipping the macOS headers** (Apple SDK provenance) before the release that first ships Zig; if it says no, ship Zig without `any-darwin-any`, use Xcode's SDK on a Mac that has one, and leave the macOS binary out of Every platform elsewhere.
22. **macOS signing when a Developer ID exists**: sign `zig`, Python and its libraries before packing; `disable-library-validation` for the engine and Python; nothing unpacked is quarantined.
23. **Strict confinement for the snap**, with both toolchains inside, the plugs listed in Part E; withdraw the classic request once the strict snap passes its release check, keeping classic only as the fallback if that check finds a blocker.
24. **Ask the Store** to auto-connect `joystick`, `alsa`, `removable-media` and `password-manager-service`. Not `browser-support`'s `allow-sandbox`, granted only to vetted publishers: the snap's launcher always starts Electron with `--no-sandbox`, its strict confinement being the boundary.
25. **Under the snap, build into `$SNAP_USER_COMMON` and the private `/tmp` only**, never the project's folder (home has no `m`); Zig's cache and program builds in `$SNAP_USER_COMMON`, the Python environment in `$SNAP_USER_DATA`; shared-memory names checked against the `snap.konjugate.` prefix.
26. **A `strictSnap` release check** on `ubuntu-24.04` and `ubuntu-24.04-arm`, installing the strict snap and running a C++ program, FMU export, a source build, Every platform, a Python program with NumPy and a headless start inside its confinement; Multipass for local repeats; the UTM virtual machine for the desktop session, gamepads and MIDI.

## Stages

Stages 1, 2 and 6 are independent of each other; 3 needs nothing from Zig; 4 needs 1 and 3; 7 needs 1 and 6.

1. **The program cache key and Konjugate's compiler, shipped.** Recommendations 5, 1–4, 6, 7, 19–22. The key change ships first (no number changes; old builds rebuild once). Then the release build fetching, checking, trimming and packing Zig per platform; the app unpacking it on first use with its checks; the repair download; the Settings choice; `cppToolchain.cpp` taught Zig's driver (target, no Xcode SDK, visibility); `buildFmuSources` using `zig cc` for C; the notices. Tests: a damaged archive, a damaged folder, the repair path against a fake server; the program and FMU measurements above as an engine check (`npm run test:zigToolchain`) on every runner, bit for bit against the native compiler where it is today, differences printed elsewhere; the installer size reported by the release.
2. **FMU export's gaps.** Recommendations 9–12, and 8. `cppExplicitFmuPieces`; programs under every method; solver memory in the FMU state; older node programs under Euler; the refusals' words. Tests: `fmiExportFidelity`, `fmi3ExportFidelity` and `fmiStateRestore` extended to Runge–Kutta 4, Adaptive and programs under each method, compared with the engine and with code export's program.
3. **Sources in the FMU.** Recommendation 14. The glue on the standard headers (its binaries compared byte for byte with today's builds where the compiler is the same, and every fidelity check unchanged), the `sources/` layout, `buildDescription.xml`, README. Tests: export with sources, strip binaries, import with Konjugate and build with FMPy, bit for bit; FMPy's validation of the description.
4. **Every platform and its release check.** Recommendations 15, 16 and 20. The dialog choice, per-target `platformDirectory` and `libraryExtension`, assembly through the merge, the progress notice, the FMU's `documentation/licenses/`; the `crossBuiltFmus` job and the matched table in the app.
5. **Write it in C++.** Recommendation 13. The refusal's words and the action; the code editor's side-by-side Test; the swap with the Python program kept in history.
6. **Konjugate's Python, shipped.** Recommendations 17 and 18. Packing and unpacking as for Zig; the environment; **Install …** in the program check and the Run dialog, from PyPI and from a file; the project's package list; Settings › Providers › Python. Tests: a Python program importing NumPy on a runner with no Python of its own (the Windows runner with its Python removed from `PATH`), installed through the app's path; the add-on module check against Konjugate's Python.
7. **The strict snap.** Recommendations 23–26. `snapcraft.yaml`: `confinement: strict`, the plugs, the toolchains unpacked under `usr/lib/konjugate/resources/toolchains/`; `launch.sh`: the cache and build paths, `PYTHONNOUSERSITE`, `--no-sandbox` always; the app's messages for unconnected plugs; the `strictSnap` job, then a UTM pass; the Store requests; `snapRelease` restored to `edge`, gated on `strictSnap` per architecture, `stable` after the Store's review; [Package manager distribution](../packageManagerDistribution.md#snap) updated.

## Not in this proposal

Building the engine with Zig; WebAssembly FMUs; Model Exchange; FMUs inside an exported model; plugin programs in an FMU; signing FMUs with a Developer ID or Authenticode; Python in an FMU; 32-bit and musl targets.
