---
type: Guide
title: Development setup
description: Prerequisites, platform toolchains, CMake configuration, and developer workflows for building Konjugate.
tags: [setup, development, cmake, compiler]
status: stable
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Development setup

Konjugate uses Node.js for Electron and CMake with a pinned vcpkg baseline for the native engine dependencies. The engine and those dependencies are built by Zig, the same pinned Zig the app ships for programs and FMUs ([The engine built by Zig](proposals/zigEngine.md)), which setup downloads into `.tools/zig/`. The normal development build requires METIS; it never silently substitutes the built-in partitioner.

## Platform prerequisites

- **macOS:** Node.js 24.19 or newer, CMake 3.20 or newer, Git and the Xcode Command Line Tools (`xcode-select --install`).
- **Windows:** Node.js 24.19 or newer, CMake 3.20 or newer and Git. The engine needs no compiler of its own; the build uses Ninja, which vcpkg fetches. Visual Studio 2022 Build Tools with **Desktop development with C++** are needed only for `npm run build:engine -- --system-compiler` and for the checks that build FMUs with MSVC.
- **Linux:** Node.js 24.19 or newer, CMake 3.20 or newer, Git, `make`, `perl` (OpenSSL's build) and the desktop libraries required by Electron. On Debian or Ubuntu, install `build-essential`, `cmake`, `git`, `curl`, `zip`, `unzip`, `tar`, `xz-utils` and `pkg-config` before following the common procedure.

## Common procedure

From the repository root:

```bash
npm ci
npm run setup
npm run dev
```

`npm run setup` downloads vcpkg into the ignored `.tools/` directory, checks out the revision recorded by `vcpkg.json`, installs every dependency `vcpkg.json` lists (currently Boost.PropertyTree, Eigen3, METIS, NLopt, OpenSSL, Protobuf and Zlib) then configures `out/engine`, all built by the pinned Zig, which it downloads first (its size, SHA-256 and signature checked). It does not install an operating-system SDK: on macOS, Apple's SDK and linker come from the Xcode Command Line Tools. A folder that another compiler configured before is configured again for Zig; `npm run build:engine -- --system-compiler` builds with this computer's own compiler (Apple clang, GCC or MSVC) into `out/engine-system/`, the `system` preset. Downloading and bootstrapping vcpkg is tried up to four times, pausing between tries, so a brief network failure does not end the setup. Configuring is tried again the same way, but only when vcpkg's log says a download failed; packages already installed are kept. The Emscripten SDK's download is too.

Later development sessions normally require only `npm run dev`. Run setup again after `vcpkg.json`, the vcpkg baseline or native build configuration changes.

## Windows build performance

The Zig build uses Ninja on Windows (the Visual Studio generator builds only with MSVC). Exclude the project's `out/` and `.tools/` directories from real-time antivirus / Windows Defender scanning to avoid I/O bottlenecks during object writes. The `system` preset still builds with MSVC and `/MP`; run it from a Visual Studio Developer PowerShell or Command Prompt.

## Web build (experimental)

See [Konjugate Web](proposals/webEdition.md) for the design and current scope. This is a separate, opt-in toolchain the normal desktop setup never touches -- but it is not fully independent in the other direction: the web CMake presets pull the same portable C++ dependencies (Eigen, Boost.PropertyTree, METIS, ...) through vcpkg that the native desktop preset does, just cross-compiled, so `npm run setup:web` also bootstraps vcpkg (shared with `npm run setup` above via `scripts/developmentEnvironment.mjs`'s `ensureVcpkgBootstrapped()`) if it isn't already. Running `npm run setup` first is not required -- `setup:web` alone is enough for a truly fresh checkout.

```bash
npm run setup:web
```

This installs the Emscripten SDK (a pinned version, matching `vcpkg.json`'s own pinned-baseline convention) into the ignored `.tools/emsdk` directory, and vcpkg into `.tools/vcpkg` if not already present, via `scripts/setupWebBuild.mjs`. It requires `cmake`, `git` and `python3` on `PATH` in addition to the platform prerequisites above. `make setupWeb` runs the same script from the Makefile. With it installed, `npm test` also runs the C++ provider bridge's tests (`tests/webCppProviderBridge.test.mjs`), which build their stand-in providers with its clang into `out/testFixtures`; without it they are skipped, saying so.

```bash
npm run build:web
```

Builds the engine (the real, complete `konjugateEngine` target -- no source changes needed) via the `web` CMake preset (`engine/CMakePresets.json`), producing `out/engineWeb/konjugateEngine.js`/`.wasm` -- an ES module exporting a `createKonjugateEngine()` factory (`-sMODULARIZE=1 -sEXPORT_ES6=1`), not an auto-running script. `make buildWeb` runs `setupWeb` first, then this.

Its memory grows as a model needs it, up to 4 GB (`-sMAXIMUM_MEMORY` in `engine/CMakeLists.txt`), the most a 32-bit WebAssembly module can address: the Spiking Neuron Network example (a thousand neurons, 999,000 synapses each with its own weight) needs more than the 1 GB it had, which it passed while validating, and runs its second within 1.9 GB of Chrome's memory.

Same `validate`/`run`/etc. CLI contract as the desktop engine (see [Engine CLI contract](engineCli.md)), just driven explicitly instead of via `process.argv`: instantiate the module, write input files into its exported virtual filesystem (`Module.FS`), invoke a command with an argv array (`Module.callMain([...])`), then read output files back out the same way. Verified to produce byte-for-byte identical output to the desktop CLI, both under plain Node and in a real Chromium renderer (Electron) -- not just Node, since a real browser has no filesystem passthrough to lean on:

```js
import createKonjugateEngine from './out/engineWeb/konjugateEngine.js';

const Module = await createKonjugateEngine();
Module.FS.writeFile('/model.kjt', modelBytes);           // Uint8Array
Module.FS.writeFile('/runConfig.json', configBytes);
Module.callMain(['run', '/model.kjt', '--configuration', '/runConfig.json', '--output', '/result.bin']);
const resultBytes = Module.FS.readFile('/result.bin');   // decode with src/engineProtocol.mjs, same as the desktop result
```

```bash
npm run build:webShell
npm run serve:webShell
```

Assembles `out/webShell/` -- the phase-3 "minimal shell" (see [Konjugate Web](proposals/webEdition.md)): the real desktop renderer (`src/renderer/renderer.mjs`, unmodified) served as a static site against `src/renderer/webShims/*` instead of `src/preload.mjs`'s Electron IPC bridge, using the `build:web` output above. `scripts/buildWebShell.mjs` requires `out/engineWeb/` to already exist. `scripts/serveWebShell.mjs` then serves that directory over local HTTP (`http://localhost:4173/` by default, `PORT` to override) -- also a reasonable stand-in for what a static host serves. `make buildWebShell`/`make serveWebShell` run the same scripts from the Makefile.

```bash
npm run build:web:threads
npm run build:webShell:threads
npm run serve:webShell:threads
```

The phase-6 pthread-enabled variant, entirely separate from everything above: a second CMake preset (`web-threads`) and vcpkg triplet (`vcpkgOverlays/triplets/wasm32-emscripten-threads.cmake`, a tracked overlay beside the one for the plain `wasm32-emscripten` triplet, which copies vcpkg's own; both compile every dependency with `-fwasm-exceptions`, as the engine is, so that METIS's `setjmp`/`longjmp` are wasm's own) build `konjugateEngine` with `-pthread`, producing `out/engineWebThreads/` and, via the same shell-assembly script, `out/webShellThreads/`. This is what makes the `threadPool`/`partitioned` execution backends (see [Parallel execution](parallelExecution.md)) actually work in a browser instead of aborting. `serveWebShell.mjs` always sends `Cross-Origin-Opener-Policy`/`Cross-Origin-Embedder-Policy` response headers (harmless for the default build, required here for `SharedArrayBuffer` to exist at all). The default `web`/`webShell` build clamps an explicit `threadPool`/`partitioned` request to a clear error and quietly downgrades an automatic selection to `serial` instead of aborting (`engine/src/simulationRunner.cpp`, `#if defined(__EMSCRIPTEN__) && !defined(__EMSCRIPTEN_PTHREADS__)`) -- use the threads variant to actually exercise parallel execution.

```bash
npx playwright install chromium
npm run test:interaction:web
```

Runs the exact same scenario definitions `npm run test:interaction` runs against the desktop Electron app (`tests/interactionRunner.mjs`), but against `out/webShellThreads` in a real headless Chromium instead, via [Playwright](https://playwright.dev) (a real `devDependency`, not part of the desktop build). See `tests/drivers/electronWindowDriver.mjs`/`playwrightWebDriver.mjs` and `interactionRunner.mjs`'s own top-of-file comment for how one set of scenarios drives either target; scenarios exercising a genuinely desktop-only capability (multi-window, native file dialogs, FMU export, the AI-provider credential vault, provider-toolchain execution-mode selection, add-on windows, C++ providers) skip themselves under this driver rather than failing, each with its own stated reason. `npx playwright install chromium` only needs to be run once per machine (downloads a real, standalone Chromium -- not the one Electron embeds, deliberately: see the top-level feedback note on why this project verifies web-edition behavior in a real browser, not Electron's `BrowserWindow`). `npm run test:interaction:web` builds `web-threads`/`webShellThreads` first, matching what the portable subset of these scenarios (in particular, the live-run pause/resume core) actually needs to mean anything -- the default, non-threads build is not exercised by this command.

### Deployment

`.github/workflows/webEdition.yml` builds `out/webShell/` and uploads it as the `webShell` artifact; it deploys nothing itself. A manual `workflow_dispatch` run builds it for inspection. On a `v*` version tag, `release.yml` calls it as its `webBuild` job, alongside the desktop builds, and its `webDeploy` job deploys the artifact to GitHub Pages (`actions/upload-pages-artifact@v5`, `actions/deploy-pages@v5`) only after the `release` job has published the GitHub release, which needs every platform to have built and passed its checks. So the web edition never goes out with a version some platform failed to build, and a failed web build does not hold back the desktop release (the site keeps the previous web edition). `webDeploy` also writes `release.json` beside the app (`scripts/webReleaseJson.mjs`): the release's installers, which the website's Download panel reads instead of GitHub's API. It skips the deploy, with a notice, for a tag older than the release the site already names. See [Konjugate Web](proposals/webEdition.md)'s hosting-provider decision for which host applies to which build variant (GitHub Pages for the default `web`/`webShell` build, deployed by `release.yml`; a COOP/COEP-capable host for `web-threads`/`webShellThreads` specifically, since GitHub Pages cannot set the response headers `SharedArrayBuffer` needs -- that variant is not deployed).

One remaining manual, one-time step this workflow cannot do on its own: GitHub Pages must be enabled under this repository's Settings > Pages, with "GitHub Actions" selected as the source. Until that's done, the `deploy` job fails with a clear permissions/environment error rather than deploying nothing silently.

## Verification

Run the JavaScript and native suites with:

```bash
npm run test:all
```

That is the unit tests, the interaction suite, and the command line run end to end (`tests/cliMode.e2e.mjs`, also `npm run test:cli`). The interaction suite runs every scenario and lists the ones that failed at the end, so one run finds them all; it exits with an error if any did. To run some scenarios only, set `KONJUGATE_INTERACTION_ONLY` to part of a scenario's name (several separated by `||`). To stop at the first failure instead, as when looking at one, set `KONJUGATE_INTERACTION_STOP_ON_FAILURE=1`. A scenario checks what it is about by ids, data attributes and state, and words only where the words are the point (see the top of `tests/interactionRunner.mjs`).

The suite never sees the computer's own AI tools (Claude Code, the GitHub Copilot CLI, the Antigravity CLI) or who they are signed in as, so a scenario neither depends on them nor shows them: a driven run looks for those tools only in the folders named in `KONJUGATE_INTERACTION_TOOL_PATH` (none unless a scenario names one, as the one with a fake Copilot CLI does), not on the PATH or where their installers put them, and runs them with a home folder of the run's own.

### Scenarios that need the screen

The suite keeps the app's windows off the screen, so it can run while someone uses the computer: no window appears, none comes to the front, and the application in front keeps the keyboard ([Driving the App from a Script](drivingTheApp.md), "Off the screen", says how and what differs). On CI (`CI` set) the windows are on the screen as before; `KONJUGATE_INTERACTION_DISPLAY=visible` puts them there anywhere, and `KONJUGATE_INTERACTION_DISPLAY=hidden` keeps them off it on CI too. A scenario that cannot run off the screen is marked `needsScreen: '<why>'` in `tests/interactionRunner.mjs`, and while the windows are off the screen it is skipped, saying why, unless the screen is given to the run: `KONJUGATE_INTERACTION_SCREEN=1` runs those scenarios with the windows brought onto the screen for each and taken off again after it (on a Mac only while it is unlocked: one on a locked Mac is skipped, saying so), and `KONJUGATE_INTERACTION_SCREEN=only` runs just them. So the whole suite runs off the screen without asking anyone, and only the few scenarios that need the screen wait for a time when nobody is using the computer. Mark a new scenario `needsScreen` only for what the system alone does on the screen (a minimized window's page stopping drawing, say), and say what in its reason.

A scenario waits on the window's own word that it has finished, not on a time limit, so a slow machine only takes longer. The window hands out a promise for each piece of its own work (`window.__debugSettle` in `renderer.mjs`: validation finished, a frame drawn, the camera still with a frame drawn after it, the labels left out where they would overlap worked out on a still camera), which `settle()` and `waitForCanvasAtRest()` in the runner await; what limit is left only ends a hang. Gestures defined by how long they last (pressing and holding a node or a relationship, a steered control coming to rest) run on the interface clock (`src/renderer/interfaceClock.mjs`), which a scenario stops and moves on itself (`window.__debugClock`), so a press is held for exactly as long as the scenario says, however late the window takes the events. A run that a scenario acts on while it is going is started paused and moved on by its own time (`window.__debugRun.advanceTo(time)`, a pause held until that time, then resumed), so the run waits at that step for the scenario instead of racing it to its end; only the scenarios that watch a run going in real time (the first run, the steering tutorial, and the long run some result views are checked against) are left to the clock. Where a click on the canvas is not what a scenario is about, it acts on the element directly (a node's or a relationship's label) rather than aiming at a point on the screen.

Each scenario's line says how long it took, and the run ends with the ten slowest: the suite is meant to cover as much as it can in as little time as it can, and a scenario that waits for what the engine tests already prove (a twin playing hours of a recording at its own pace to reach a drift, say) is a candidate to speed up, by playing it faster or looking at the move where it happened, not to drop. 

A watchdog keeps a leak from taking the computer with it: every process of the app is looked at every two seconds, and one past `KONJUGATE_INTERACTION_MEMORY_LIMIT_MB` (2500 by default) stops the run, saying which. `KONJUGATE_INTERACTION_MEMORY_LOG=1` also prints the app's memory every fifteen seconds between the scenarios' lines, and what the main process holds (its heap, the engine results it keeps, the jobs, the live twins with their windows and moves, the windows): a collection that keeps growing is then seen by name. With `KONJUGATE_INTERACTION_REPORTS` set to a folder, the main process writes Node's report of itself there (with the JavaScript stack) when it dies of a fatal error, and when the watchdog sees it past 70% of the limit. That is how a twin left running with another project's timing, whose catch-ups kept millions of samples, was found.

### Coverage

```bash
npm run coverage
```

Measures what the tests run, the JavaScript and then the C++ engine, and writes the coverage page from both: `coverage:js`, `coverage:engine` and `coverage:page` below, one after the other. Each can be run alone. The whole run takes as long as all the suites together and needs the memory the interaction suite does, so while working on one side, run that side's step. On Windows the engine's step is skipped and the page shows the JavaScript alone.

```bash
npm run coverage:js
```

Runs the unit tests and the interaction suite with V8's coverage on and writes `out/coverage/report.txt`: for each file under `src/`, the share of its lines of code the unit tests run, the interaction tests run, either runs, and how many neither runs (each such line is listed in `notRun.json`). `node scripts/coverageReport.mjs out/coverage` reports again from what is there. It is a map for deciding what to test next, not a target, and nothing passes or fails on it. It measures every window the scenarios open (each project window, the twin's, the example guide, the provider editor), the command line, and the web edition's suite in Chromium, whose shell it assembles again first so it serves today's `src/` (it is counted against a `src/` file only where the shell serves that file unchanged, so a shell left from before would read as code not run). That needs a web engine as new as the engine's sources (`npm run build:web:threads`, which takes minutes, so it is not built here); without one, the report says so and leaves the web edition out. What it does not see: the web engine's worker, the add-on launcher's own process, the push service's process, and the provider editor's renderer (its window is opened, but its code does not reach the report yet), so those read as not run even where a scenario exercises them. `npm run coverage:js -- --without-interaction` runs the unit tests alone, which takes minutes and far less memory. Beside the report it writes `summary.json`, the totals and each file's counts that the coverage page reads.

```bash
npm run coverage:engine
```

Measures the C++ engine the same way, with Clang's source-based coverage (not on Windows, where it is skipped). It builds the engine with the `coverage` preset into `out/engine-coverage/` (Clang and `-fprofile-instr-generate -fcoverage-mapping`, plus `KONJUGATE_COVERAGE`, so the engine writes its profile before it leaves through `std::_Exit`; see `engine/include/konjugate/processExit.hpp`), runs `ctest` and every engine test script (the list in `scripts/engineTestScripts.mjs`, which `npm run test:engine` also runs), then the release checks (`scripts/runReleaseChecks.mjs`: code and FMU export fidelity, the FMU round trip, FMU import, the accuracy benchmarks; what they skip for a missing C++ compiler, Python or FMPy goes unmeasured, and the coverage workflow installs FMPy and Open MPI so nothing is skipped there), merges the profiles with `llvm-profdata` and reports with `llvm-cov` into `out/coverage/engine/`: `report.txt` and `summary.json`, with lines, functions and branches for each file under `engine/src`, `engine/include` and `engine/sdk` (the FMI standard's headers left out). A test that fails is reported and the run carries on. Source files no executable the tests run has built in (those compiled when a model runs, or only for the web engine) are listed apart, not counted as not run. It takes as long as the engine suite and the release checks together. `node scripts/engineCoverage.mjs --report-only` reports again from the profiles there. With `--zig` (as the coverage workflow runs it, after `node scripts/packToolchains.mjs --toolchain zig`), the scripts and release checks build with Konjugate's own compiler, Zig, as the app does on a computer without one: `KONJUGATE_CXX` points the engine at it (the compiler the engine uses when nothing names one), `CXX` at a `zig c++` wrapper for what a script compiles itself, and code export's OpenMP mode is skipped, said as such, since Zig has no OpenMP. `KONJUGATE_LLVM_PROFDATA` and `KONJUGATE_LLVM_COV` name the tools when they are not found beside the compiler (on macOS they come through `xcrun`).

```bash
npm run coverage:page
```

Turns both summaries, or whichever is there, into the coverage page in `out/coverageSite/`: `index.html`, with `javascript.json` and `engine.json` beside it. The coverage workflow (`.github/workflows/coverage.yml`) runs both reports on Ubuntu, started by hand from the Actions tab, and builds this page as its `coverageSite` artifact. The release workflow runs it with each release and publishes the page at [web.konjugate.com/coverage/](https://web.konjugate.com/coverage/) with the web edition. If coverage fails, the release still deploys, without the page, and warns. The web edition's service worker leaves `coverage/` to the network, so the page is always the one last published.

### Dead code

```bash
npm run lint:deadcode
```

Runs [knip](https://knip.dev) over `src/`, `scripts/`, `tests/` and `evals/` and lists files nothing imports, exports nothing uses, dependencies nothing imports, and imports of packages `package.json` does not list. It is a development tool, not a CI gate. It needs no build and takes seconds. Its configuration is `knip.json`. Code the app loads without an import (the windows' `renderer.mjs` from their HTML pages, the preloads, the workers, the web edition's `webShims/`) is listed there as an entry. Packages loaded only through a `<script>` tag, a path into `node_modules` or the web build (Plotly, occt-import-js, Pyodide, Wasmer, scrypt-js) are listed under `ignoreDependencies`. A new window, worker or package loaded that way needs adding there, or knip reports it as unused. An export used only by the tests counts as used. A finding is a lead to check, not proof: delete the code if nothing really reaches it. If something does reach it in a way knip cannot follow, teach `knip.json` about it rather than keeping the code around for knip's sake.

The same command then matches the desktop app's IPC channels (`scripts/checkIpcChannels.mjs`), which knip cannot see, since a channel is a name in a string: one handled in the main process (`ipcMain.handle` or `on`) that no window's preload asks for, one a preload asks for that nothing handles, one sent to windows (`webContents.send`) that no preload listens for, one listened for that nothing sends, and one asked for with `invoke` but handled with `on` (or the other way round). A channel passed in a variable is reported as one it cannot read, unless it goes through a small wrapper whose own calls name it, as `invokePlainly` in `preload.mjs` and `tellProjectWindows` in `main.mjs` do.

Last, it looks one step further, at what each window's preload offers its page (`scripts/checkPreloadApis.mjs`): a member of an object the preload exposes (`window.engine.cancel`) that nothing the window loads uses, its page's modules and everything they import. Such a member keeps its IPC channel looking used, so it often hides a dead handler behind it. Pages pass these objects around under other names, so a member counts as used wherever its name is read as a property or named in braces: an unused member with a common name can be missed, a used one is never reported. An object several windows expose with the same members is one interface, used if any of them uses it. The preloads for add-ons' pages (`addonPreload.cjs`, `launcherPreload.cjs`) are interfaces for code outside this repository, and are not checked.

### Testing a packaged build

The suites above run against `out/engine/` and a plain `electron .` launch. Some failures only appear once the app is packaged: a missing bundled library, a resource path that only resolves in the packaged layout, or a code-signing side effect. To catch those, run the same suites against a real package:

```bash
npm run test:package
```

This packages the app for the host platform (as `npm run package` does), then runs the engine suite, the command-line tests (`tests/cliMode.e2e.mjs`, with the package's own executable instead of `electron .`) and the interaction suite against that package. It builds a fresh package each time, so it is a check before a release rather than part of the everyday loop. `make verifyPackagedEngine`, `make verifyPackagedCli` or `make verifyPackagedInteraction` runs one of them (each also builds the package first); with a package already built, `node scripts/testPackagedCli.mjs` runs the command-line tests alone, as the release workflow does.

`make verifyPackagedInteraction` packages the app with the interaction-test runner bundled inside (a package for users leaves it out), so `out/package/` holds that build afterwards: run `make packageApp` again before shipping it. A scenario that fails is run once more, alone or, if it belongs to a group, with the members of its group before it. Every scenario either sets itself up (an example loaded fresh with `freshExample()`, an empty project with `clean()`, or a project of its own), so it runs the same alone as in the whole suite, or carries on from the one before it and is listed in a group in `scenarioGroups` (tests/interactionRunner.mjs). A new scenario should set itself up unless it truly continues another; the runner stops if a group names a scenario it no longer has. Failing twice fails the run; passing the second time is reported as flaky without failing it, so a scenario that keeps showing up there needs its timing fixed. `KONJUGATE_INTERACTION_RETRY=0` turns the second pass off, as when the failure itself is being looked at. A scenario still running after 15 minutes fails (`KONJUGATE_INTERACTION_SCENARIO_MINUTES`), and a pass still running after 60 is stopped (`KONJUGATE_INTERACTION_PASS_MINUTES`), so a hang is named instead of using up a CI job's six hours. The interaction tests' project window is 1920×1050 whatever the screen, since a CI runner's 1024×768 screen leaves too little canvas beside an open editor card; `KONJUGATE_INTERACTION_WINDOW_SIZE=1024x674` (either suite) runs them at another size, as when reproducing a runner's failure. The release workflow runs this on every platform it builds, as its last step. For now a failure there does not stop the release (nor does a failure of `npm run test:interaction` fail the cross-platform workflow): the job summary lists each failed and flaky scenario with what it said, and the `interaction-<os>-<arch>` artifact holds the log and a screenshot of every window at each failure. This lasts until the suite is robust on slow runners; then a failure will stop the release again. With `KONJUGATE_INTERACTION_ARTIFACTS=<folder>` either runner keeps that log and those screenshots locally too.

To drive the app from a script of your own (to explore it, reproduce a bug, or take screenshots), use `node scripts/exploreApp.mjs <script.mjs>`: it launches the app as the interaction suite does, with every native dialog answered by the driver. [Driving the App from a Script](drivingTheApp.md) covers it, how a script answers the app's native dialogs, and the rules for a shared computer: one driven run at a time, and never while the screen is locked.

The README's tour (`assets/ForReadme/konjugateTour.webp`, an animated WebP, and `konjugateTour.png`, its still for those who ask for reduced motion) is made the same way: `npm run generate:readmeTour` records each scene by driving the app off the screen (`scripts/readmeTour/record.mjs`), then composes the slides and encodes them (`scripts/readmeTour/compose.mjs`, with Playwright's Chromium, ffmpeg and img2webp: the WebP is encoded from the full-colour frames, as a GIF's 256 colours and dithering would cost either sharpness or size). Re-run it when the interface has changed enough that the tour no longer matches the app; `npm run generate:readmeTour -- --compose-only` composes the footage already recorded in `out/readmeTour/frames` again, after a change to a caption or a crop.

### Release checks

```bash
npm run test:release
```

Builds the engine, then checks that what Konjugate exports gives the engine's own numbers, and that the accuracy benchmarks still meet their thresholds (`scripts/runReleaseChecks.mjs`): code export in C++ (serial, OpenMP, `std::thread` and MPI) and Python, under Euler, Verlet, Runge–Kutta 4 and Adaptive (Dormand–Prince 5(4)) (`npm run test:codeExportFidelity`), the FMU driven by FMPy, an independent FMI simulator (`npm run test:fmiExportFidelity`), the FMU driven by the engine's own FMI driver (`npm run test:fmiRoundTrip`), the example FMUs of the [FMI compatibility page](../examples/fmi/README.md) against their reference results, validated and simulated by FMPy (`npm run test:fmiExamples`), the export of once-per-step Updates and value-setting relationships, an FMU's saved and restored state, its identity and its reasons for a refusal, each kind of C++ program the engine compiles and loads into itself built with every C++ compiler there is (on Windows `cl.exe`, which Konjugate finds first, and `c++`; `tests/engine/inProcessProviderLoading.mjs`), FMU import (Konjugate's own exports and the FMI Reference FMUs against FMPy, from t = 0, in FMI 2.0 and 3.0, and their start values), FMUs built from their sources on import, the declared-ports export, test signals for in ports, the OpenModelica controller example, and `npm run benchmark:accuracy`. It ends with a summary of each check: passed, failed or skipped, why, and how long it took; it exits with an error if any failed. It takes about ten minutes on an Apple Silicon Mac once the engine is built: about six for the accuracy benchmarks and three for compiling and running the exported C++. Run it before tagging a release, and after a change to code export, FMU export or the engine's numerics.

It needs a C++ compiler that takes GCC/Clang-style flags (`CXX`, by default `c++`) with OpenMP (on macOS, `brew install libomp`), and `python3` (`PYTHON`). The FMU fidelity check needs FMPy (`pip install fmpy`), and the MPI modes need Open MPI's `mpic++` and `mpirun` and, for Python, `pip install mpi4py`. FMUs built from their sources need a C compiler (on Windows, MSVC). Without one of these, what needs it is skipped and the summary says so (a check that runs nothing says `(skipping <why>)` and counts as skipped, never as passed); `--require mpi,fmpy` (as `node scripts/runReleaseChecks.mjs --require mpi,fmpy`) makes a missing one fail instead. `--engine <path>` checks another engine build.

The release workflow runs these checks in a job of its own (`releaseChecks`) on each runner it builds on (macOS arm64 and Intel, Linux x64 and ARM, Windows), beside the builds rather than in them: it builds just the engine and runs the checks, while each build packages the app and runs the interaction tests for far longer, so the release waits no longer for them, and the release is published only if both pass. Linux installs Open MPI and requires it, so the MPI modes are checked on every release; macOS skips them and says so. On Windows the runner's MinGW-w64 g++ is `c++`, so the checks that compile with GCC/Clang-style flags themselves (C++ code export, and the FMI 3.0 import check's fixture FMU) run there too, and the FMUs the checks export are compiled with it; MSVC builds the engine and the Reference FMUs from their sources (OpenModelica's `PidController.fmu`, whose C MSVC refuses, is built with MinGW-w64's gcc). On a Windows computer with MSVC only, the GCC/Clang-style checks are skipped, each named with why in the summary and the run's notices. Each job's summary page shows the table of checks, and the end of a failed check's output.

The dependency-free partitioner remains an intentionally separate test path:

```bash
npm run build:engine:noMetis
cd engine
ctest --preset development-no-metis
```

## Building a release

```bash
make
```

`make` (or `make build`) installs missing dependencies, generates the application and web icons, packages Electron and writes the installer for the host platform to `out/release/`: a DMG on macOS, an installer (`*-setup.exe`) on Windows, and an AppImage on Linux. The packaged application folder is kept in `out/package/`. `make distributableWindowsPortable` also builds a portable ZIP on Windows, and `make clean` removes the dependencies, the lockfile, generated icons, caches and every build output.

Windows needs NSIS (`makensis`) on `PATH`, and Linux needs `appimagetool`. Every package includes `ThirdPartyNotices.md` and the license texts under `thirdPartyLicenses/`, and packaging fails without them. [Release packaging](releasePackaging.md) covers each platform's host tools and the checks run on the packaged app.
