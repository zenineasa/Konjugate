---
type: Guide
title: Release packaging
description: CMake packaging configuration, bundled dependencies, and Electron installer generation for desktop releases.
tags: [packaging, release, electron, cmake]
status: stable
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Release packaging

Release packaging uses the same pinned, METIS-required engine configuration as development. CMake installs the executable and its required runtime libraries into `out/packageResources/engine`; Electron packages that install layout rather than the complete CMake build tree.

Electron Packager copies the app into an asar archive, leaving out what is never read at run time: build files, tests, and dependencies' TypeScript, source maps and documentation (`scripts/packageElectron.mjs`). Then `scripts/bundlePackagedApp.mjs` works on that copy, never on the source tree. It bundles and minifies the main process and the two modules it starts on their own (the importer worker and the push service process) with esbuild, each into the place its source had, so paths resolved from `import.meta.url` still land where they did. It minifies the modules the renderer pages reach in place, since the pages load files by path through their import maps. It then removes whatever nothing reaches any more: the dependencies only the main process used, which are inside its bundle now, and the web edition's modules and dependencies. Code splitting stays off: with it, esbuild loses the named exports of a CommonJS package loaded with `import()` (`@peculiar/x509`), which plain Node keeps.

The package verifier starts the installed engine, reads its `capabilities` response and requires an available METIS version. It also verifies the tracked METIS attribution and Apache 2.0 text. A package therefore fails if the METIS runtime cannot load, even when a library file happens to be present.

Run the host package with:

```bash
npm run package
```

Electron's download is tried up to four times, pausing between tries (`scripts/downloadRetry.mjs`). The release workflow downloads a pinned `appimagetool` and checks its checksum; to move to a newer one, change its version and both checksums in `release.yml`.

Additional host tools are currently required:

- macOS uses `rsvg-convert` and the platform `hdiutil` utility. Konjugate writes its ICNS container directly from the generated PNG sizes to avoid depending on version-sensitive `iconutil` iconset validation.
- Windows uses Python 3 for icon generation and requires NSIS (`makensis`) on `PATH` to build the installer, plus a Make-compatible shell for the packaging recipes. `make distributable` produces a signed-shortcut, Add/Remove Programs-registered `*-setup.exe` from `packaging/windows/installer.nsi`; `make distributableWindowsPortable` still produces the plain ZIP for users who want an install-free copy.
- Linux uses `rsvg-convert` and requires `appimagetool` for an AppImage. The binary downloaded from the official releases page is named after its architecture (e.g. `appimagetool-x86_64.AppImage`), not `appimagetool` — the Makefile looks for `appimagetool` on `PATH`, so rename it or symlink it (`ln -s appimagetool-x86_64.AppImage appimagetool`) into a directory on `PATH`, and make sure it's executable (`chmod +x`). The AppImage is named `Konjugate-<version>-<arch>.AppImage` with the architecture as `uname -m` spells it (e.g. `x86_64`) and no platform in the name, per AppImage convention. It embeds update information pointing at the latest GitHub release, and `make distributable` writes the matching `.zsync` file next to it so AppImageUpdate-style tools can do delta updates; this needs `zsyncmake` (the `zsync` package) on `PATH`, and both files must be published together. Pass `appImageUpdateInformation=` to build without update information. The AppImage links the build machine's glibc and libstdc++, so it only runs on distributions at least as new as the one it was built on — release builds are therefore pinned to the oldest Ubuntu LTS still in standard support (see `release.yml`), not `ubuntu-latest`.

The NSIS script only stages files already produced by `packageWindows` (the electron-packager output plus the CMake-installed engine and METIS runtime) — it does not itself decide what ships, so the packaging notice verifier continues to run against the same `packageWindows` output before `distributableWindows` ever invokes `makensis`.

The Windows Make dependency is a packaging limitation, not a development requirement. Packaging orchestration should move to cross-platform Node scripts before the Windows release workflow is considered final.

## Konjugate's compiler in the installers

Every installer can carry Zig as Konjugate's own C and C++ compiler ([One compiler, every program, every platform](proposals/oneCompilerEveryPlatform.md), Part D). `scripts/packToolchains.mjs` (`npm run toolchains:pack`) downloads the Zig archive pinned in `src/toolchainPins.mjs` for the platform it runs on, checks its size, SHA-256 and Zig's minisign signature against the key pinned there, keeps what building for Konjugate's six targets needs, and writes `out/packageResources/toolchains/zig-<version>-<platform>.tar.zst` with its descriptor (`.json`), which `scripts/packageElectron.mjs` carries into the app's resources whenever that folder exists. The app unpacks it into its data folder the first time a build needs it (`src/packedToolchains.mjs`, `src/appToolchains.mjs`).

**Two switches.** The release's build jobs pack it, and attach the archive to the release for the app's repair download, only when the repository variable `SHIP_KONJUGATE_TOOLCHAINS` is `true`; until then nothing ships. Whether the packed Zig carries the macOS headers and libSystem stubs, which Zig takes from Apple's SDK and whose distribution waits on a legal review (recommendation 21), is `shipDarwinHeaders` in `src/toolchainPins.mjs` (or `--no-darwin-headers`): without them the descriptor says so, the app leaves macOS builds to Xcode's tools, and nothing else changes. The release checks pack Zig on all five runners whatever the variable says and compare it with each runner's own compiler (`npm run test:zigToolchain`), without shipping anything.

**The Every platform FMUs' check.** An FMU exported for every platform carries binaries Zig built on one computer for five others ([One compiler, every program, every platform](proposals/oneCompilerEveryPlatform.md), recommendation 16), so each release runs them where they run, in three jobs the release does not wait on: they only report. `crossBuiltFmus` builds, once on Linux (ubuntu-22.04) with the pinned Zig, the FMI compatibility examples, the FMU fidelity fixture under Euler, Runge–Kutta 4, Rodas4 and BDF, and the digital PID program, each as FMI 2.0 and 3.0 with its C++ sources (`npm run fmus:crossBuild`). On each of the five runners `crossBuiltFmuChecks` simulates them with FMPy and compares every output at every communication point with that runner's engine, its own export by its own compiler, and the same FMU built there from its sources (`npm run test:crossBuiltFmus`): a case matches when the cross-built binary gives the engine's numbers to the bit wherever the runner's own export does, and within a relative 1e-6 where it does not. Zig's output does not depend on the computer it runs on (the same FMUs built on Linux and on macOS had identical code sections for all six targets, differing only in embedded build paths and timestamps), and Linux runners are the ones a release does not run short of: on a Mac, in the dry run, the job waited behind the four other macOS jobs and was cancelled. `crossBuiltFmuSummary` puts the table in the run's summary and uploads the `src/everyPlatformChecks.mjs` it wrote as the `every-platform-checks` artifact; paste the table into the release notes (where the dialog sends anyone whose platform differed) and commit that file after the release, and the export dialog of the next version says which platforms that release checked and what matched. Until a release has committed one, the dialog says no release has checked these builds on each platform yet. The summary only reports: when no runner reported (the FMUs were not built, or no check started) it says so, writes nothing and succeeds.

**Signing (macOS).** Konjugate is ad-hoc signed today. With a Developer ID, `--mac-sign-identity <identity>` signs every Mach-O file of the toolchain with the hardened runtime and a timestamp before it is packed, since notarisation does not look inside the archive; what the app unpacks carries no quarantine attribute, so Gatekeeper does not judge it again. The Makefile signs the engine with `packaging/macos/engine.entitlements` (`com.apple.security.cs.disable-library-validation`), so the engine still loads the programs and FMUs built on the person's computer, which no team signs.

**Verified and not.** Packing, the signature check, unpacking and building with the unpacked Zig were run on macOS arm64 only (55.1 MB packed, 328 MiB unpacked, 13 s to unpack and check the first time, 0.3 s afterwards). The packing on Windows (from Zig's zip, with `fflate`) and on Linux (with the system's `tar`), the release attachment and the repair download from a real release, signing with a real Developer ID and notarisation have not been run.
