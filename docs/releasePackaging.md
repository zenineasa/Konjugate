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
