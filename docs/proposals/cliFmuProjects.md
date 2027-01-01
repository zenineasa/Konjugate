---
type: Proposal
title: FMU projects from the command line
description: "Closed on 2 January 2027, when stage 5 of One command line, in the engine (engineCommandLine.md), which superseded it on 1 January 2027, moved FMU resolution into the engine. Was proposed, design only. A project with an FMU, kept in its file (container version 2) or linked from the library, is refused by the engine binary's command line, which reads container version 1 only and knows no FMU node; the app's --cli runs a kept FMU but starts all of Electron, installs the FMU into the person's own library, cannot build one from its sources and answers with words about cards and dialogs; the example digests run their one FMU project through a third copy of the same steps, on darwin-arm64 only. The proposal: one Electron-free Node layer, shared by the app, its --cli and the tests, that reads the project, unpacks its FMUs into a cache of its own, resolves them exactly as the app does and runs the engine; a headless `konjugate-run` entry point in every desktop package, run by the app's own Electron as plain Node; linked FMUs looked up in the library read-only and refused by name when missing; source builds only with --build-fmus; the engine binary kept free of FMI, with refusals that name the way through; digests of FMU examples on all five CI platforms, with the quarter car exported as FMUs as a new example. An FMU is native code: running a project from the command line trusts it as opening the project in the app and pressing Run does."
tags: [proposals, fmi, fmu, cli, headless, engine, ci, digests, caching, security]
status: draft
implementation: none
---

# FMU projects from the command line

**Status: closed on 2 January 2027.** Superseded on 1 January 2027 by [One command line, in the engine](engineCommandLine.md), whose stage 5 closes it: FMU resolution is in the engine (`engine/src/fmuResolution.cpp`, [Engine CLI](../engineCli.md)), which reverses recommendation 9 below, and the Node layer of option A was not built. What this proposal asked of a command-line run is carried there: `HeatedRoomPid.kjt` runs through the engine alone, giving the app's numbers to the bit; a kept FMU is unpacked into the cache, never the person's library (recommendation 3, with `--cache` for `--fmu-cache`); a linked FMU is read from the library, read-only, and refused with `FMU_NOT_INSTALLED` when missing (recommendation 4, with `--library` for `--fmu-library`); an FMU is built from its sources only with `--build-fmus`, with the app's recipes and cache key, a build made before used without it (recommendation 5); the trust is said in the docs and `--no-fmus` refuses any project with an FMU (recommendation 6); every FMU refusal is `CODE: message` with a `--report` (recommendation 7); and the engine's `resolveFmus` test command writes the document it resolved (recommendation 10). Not carried: the `konjugate-run` entry point (recommendation 2; the engine on its own is stage 6 of that proposal), a `--compiler` flag for builds (the engine chooses the compiler as for programs), and the digests of FMU examples on every platform and the quarter car as FMUs (recommendations 11 and 12), which wait for a proposal of their own.

**Former status: proposed, design only.** Nothing here is built. The state below was read from master at `0783a0d5` on 4 December 2026. It builds on [The FMU round trip](fmuImportWorkflow.md) (stage 8 keeps an FMU in the project), [Building an FMU from its sources](sourceFmuImport.md) and [One compiler, every program, every platform](oneCompilerEveryPlatform.md) (Konjugate's own compiler, Every platform export). The [Recommendations](#recommendations) are numbered so each can be accepted or rejected on its own.

## In short

- **Today.** The engine binary refuses every project with an FMU: a kept one by its container version, a linked one by its node's kind. The app's `--cli` runs a kept FMU, but only as the whole Electron app, writing into the person's library, and it cannot build an FMU from its sources or say so in command-line words. The example digests and two tests repeat the app's steps by hand, and the one FMU example's digest holds on darwin-arm64 only.
- **Proposed.** One Electron-free Node layer (`src/headlessRun.mjs`) that the app's `--cli`, the digests and the tests all call: read the project, unpack its FMUs into a cache of its own, resolve them with the app's own `resolveInstalledFmus`, run the engine. A `konjugate-run` entry point in every desktop package runs it with the app's own Electron as plain Node: no window, no Chromium.
- **Clear refusals.** A linked FMU that is not in the library, an FMU with no binary for this computer, one that needs its exporting tool: each refused by name, with a stable code and the one thing to do, in command-line words.
- **Same numbers as the app.** The same resolver, glue, compiler choice and engine, so the same bits; a test holds the two paths to it.
- **Same trust as the app.** An FMU is native code. Running a project from the command line runs its FMUs as pressing Run in the app does, with no sandbox; building one from its sources needs `--build-fmus`, as the app needs a confirmation.
- **The engine binary stays free of FMI.** Teaching it container version 2, unzipping, model descriptions, glue and source builds would copy about 2,300 lines of JavaScript into C++ and keep two resolvers bit-identical forever. Its refusals name `konjugate-run` instead.
- **Digests everywhere.** FMU examples get a digest per CI platform, and the quarter car, exported as two Every platform FMUs with their sources, becomes the example that proves it.

## Today

### Where an FMU node is turned into something the engine runs

The engine knows no FMU node. Before every validate and run, `src/engineAdapter.mjs` passes the document through `resolveInstalledFmus` (`src/fmiResolver.mjs:394`), which drops a switched-off node's FMU, refuses an FMU that may load once per process used by two nodes, turns each FMU node into a C++ program (`resolveFmiSource`, line 171: `kind: "cpp"` with generated glue that loads the FMU's binary, its outputs `setsValue`, values given in the file set once at the start) and takes `fmuStartValues` and `fmuAttachments` off `requires`, since applying start values and installing kept FMUs are the host's work (`src/nodeProgram.mjs:169–176`). The glue is then compiled by the engine's provider runtime (`engine/src/cppToolchain.cpp`) with the compiler the app chose, so **every FMU run needs a C++ compiler** (the computer's or Konjugate's own).

A kept FMU's archive travels in the project file after the results (container version 2, `src/projectFile.mjs:14–18`, written only when there is an attachment), checked against the SHA-256 in the header as it is read, and installed by `installProjectAttachments` (`src/fmuPackage.mjs:216`) into a library's `fmus/<guid>/<version>/`. A linked FMU (`implementation.fmuLink`) is looked up there by id and version. A build from sources lives in the same folder's `fmuBuilds/<key>/` (`src/fmuBuilds.mjs`). None of these modules imports Electron; the compiler choice does (`resolveCppCompiler` and `engineOptions` in `src/main.mjs:4648`).

### Each command-line path, and what it says

| Path | Kept FMU (container v2) | Linked FMU, in the library | Linked FMU, missing | No binary for this computer |
|---|---|---|---|---|
| Engine binary, `konjugateEngine <inspect\|validate\|run\|session\|fit> <project.kjt>` | Refused (exit 3) | Refused (exit 2) | Refused (exit 2) | Refused (exit 2) |
| App, `konjugate --cli <run\|validate> <project.kjt>` | Runs | Runs | Refused (exit 1) | Refused (exit 1), even with sources |
| Example digests, `tests/engine/exampleDigests.mjs` | Runs, own copy of the steps | (no example) | (no example) | Recorded as "does not run alone" |

**The engine binary** (`engine/src/main.cpp`). `readProject` refuses any container but version 1 (`engine/src/projectContainer.cpp:49`): `UNSUPPORTED_VERSION: The Konjugate container version is not supported.`, exit 3. A version 1 file with a linked FMU fails validation, since a node's implementation must be a program (`engine/src/modelValidator.cpp:1152`): `validate` reports `nodeProviderKindInvalid`, "Computational-node provider implementation kind must be python or cpp." (exit 2), and `run` stops with `MODEL_INVALID: The model must pass validation before it can run.` (exit 2). Where validation passes (the FMU node switched off), `checkRequiredFeatures` (`engine/src/wholeModelIntegration.cpp:401`) refuses `fmuStartValues` with `requiresUnknownFeature`: "This model requires "fmuStartValues", which this version of Konjugate does not know; open it in a newer version", which sends the person to the wrong remedy. [The engine CLI](../engineCli.md) says all this and points to the app's `--cli`.

**The app's `--cli`** (`runCliMode`, `src/main.mjs:4694`). It reads the bundle, installs every kept FMU with `installProjectAttachments` into `<userData>/packages`, **the person's own library**, where it stays after the batch job, and runs through the engine adapter, so a kept or installed FMU runs with the app's numbers (`tests/cliMode.e2e.mjs:137`, `HeatedRoomPid.kjt` bit for bit). What it cannot do:

- a linked FMU absent from this computer's library: `FMU {guid} version {version} is not installed.` (`fmiResolver.notInstalled`), exit 1, naming neither the node nor a remedy;
- an FMU with sources but no binary or cached build here: `fmiResolver.needsBuild`, "… Run the model to be asked, or press Build from its sources on its card." There is no card and nobody to ask, and no flag to build;
- an FMU with neither: `fmiResolver.platformMissing`, which points to "Merge platform FMUs" in the code export dialog;
- start without Electron: it is the whole app, so on Linux it needs GTK and its companions, and the release check runs it under `xvfb-run` (`.github/workflows/release.yml`). There is no way to name a library or cache folder, and `validate` alone writes a machine-readable report.

**The digests and tests.** `tests/engine/exampleDigests.mjs` (`runWithAttachments`, line 61) does not use the engine binary for a version 2 project: it repeats `runCliMode`'s steps with a library of its own and `startEngineRun`. Only one bundled project holds an FMU, `examples/pidController/HeatedRoomPid.kjt` (requires `fmuStartValues` and `fmuAttachments`); its digest is under `recordedLater` with `platform: "darwin-arm64"` in `tests/engine/expected/exampleDigests.json` and skipped elsewhere ("its digest was recorded on darwin-arm64, where its FMU's binary runs"); `PidController.fmu` has no Windows binary, so `tests/cliMode.e2e.mjs` skips it there too. `tests/cliMode.e2e.mjs:169` and `tests/engine/pidControllerExample.mjs:156` strip the two requirements by hand. That makes three copies of "read, install, resolve, run" outside the app's own, each free to drift. `examples/papers/quarterCarCoSimulation.kjt` holds no FMU; the FMUs in `examples/fmi/` and `examples/tutorialFmus/` are files, not projects.

**The web edition** has no FMI ("FMUs run in the desktop app only") and is not changed by anything here.

## Goals

- Run and validate any project the desktop app can run, FMUs included, with no window and no display: on a laptop, in a batch over many files, in CI on all five platforms, on a lab server.
- The app's numbers, bit for bit, for the same project, platform, compiler and engine.
- Every refusal says which FMU and node, why, and the one thing to do, in command-line words, with a stable code and exit status.
- Nothing written into the person's library or settings unless they ask.
- Digests for FMU examples on every platform that can run them, and a recorded refusal on one that cannot.

## Non-goals

- FMI in the web edition, or in the engine binary on its own.
- Downloading a missing FMU, from anywhere.
- Sandboxing an FMU's code, or claiming to.
- `fit` and `session` over FMU projects from the command line (later, on the same layer), Model Exchange, and a server package without Electron (decided after stage 2).
- Changing the project file format.

## Options

| | A. Shared Node layer (recommended) | B. The C++ engine reads container v2 and runs FMUs | C. A pre-step that extracts FMUs and rewrites links |
|---|---|---|---|
| What runs | The app's own resolver, then the engine binary | The engine binary alone | A Node step writing a version 1 file of resolved programs, then the engine binary |
| New code | One module moved out of `main.mjs`, an entry point | About 2,300 lines of JS rewritten in C++ (`projectFile`, `fmuPackage`, `fmiModelDescription`, `fmiBinary`, `fmiResolver`, `fmuBuilds`, `fmuSourceBuild`, `fmuRecipes`), kept out of the WebAssembly build | The layer of A plus a writer |
| Same bits as the app | By construction: one code path | Only while two resolvers and two glues agree | Yes, from the same resolver |
| Needs | Node, which every desktop package carries inside Electron | Nothing more | Node for the step; the file it writes holds this computer's absolute paths |
| Weak point | Not one self-contained binary | Every FMU fix made twice, forever | A second file that goes stale and does not travel |

**A** keeps one source of truth and is mostly a move: the modules it needs are already Electron-free, and `exampleDigests.mjs` already proves the shape. **B** buys a single binary at the price of a second FMI implementation that every later FMU change must match to the bit; the engine already loads FMU binaries for its export check (`runFmu`), but that is a narrow validator, not import. **C** is A's middle step written to disk; it is useful to look at when a run surprises someone, so A offers it as a debugging switch, not as a workflow.

### Where unpacked FMUs and builds go

A per-user cache, not the library: `<cache>/konjugate/fmus/` (`~/Library/Caches` on macOS, `$XDG_CACHE_HOME` or `~/.cache` on Linux, `%LOCALAPPDATA%` on Windows), laid out as the library is so the resolver reads it unchanged, a kept FMU unpacked once per archive SHA-256 and checked against it before every use; builds in its `fmuBuilds/` with the key [the source import](sourceFmuImport.md#caching) already uses (archive, compiler, target, flags, recipe, headers). `--fmu-cache <dir>` names another (a CI cache, a container volume). The person's library is read, never written, and only for linked FMUs.

### Linked FMUs that are not here

Looked up in `--fmu-library <dir>`, by default the app's library on this computer. Missing, the run stops before the engine starts: `FMU_NOT_INSTALLED: Node 'Controller' links FMU PidController ({guid}) 1.0, which is not in the library at <dir>. Keep the FMU in the project (its card, in the app) or pass --fmu-library.` A linked FMU is never fetched.

### No binary for this computer

With sources and a cached build, the build runs, as in the app. With sources and no build, `--build-fmus` builds it with the plan, recipes and checks of [the source import](sourceFmuImport.md#trust-and-safety), using `--compiler <path>`, else the computer's compiler, else Konjugate's (`oneCompilerEveryPlatform.md`, recommendation 3); without the flag, `FMU_NEEDS_BUILD` names it. With no sources, `FMU_PLATFORM_MISSING` names the platforms the FMU has. A platform no FMU can serve is a refusal, never a skip.

### Parity with the app

The layer is the app's run, not a likeness of it: `applyRootPortSignals`, `executionProjectDocument`, `stripEdgeGroups`, `resolveInstalledFmus` (start values, bindings, given values, once-per-process), the run configuration's pacing set to fastest, the same program cache. The compiler choice moves out of `main.mjs` with it, so both paths pick the same compiler in the same order, and the compiler belongs in the program cache key (`oneCompilerEveryPlatform.md`, recommendation 5), so a different compiler can never reuse a build. Bit for bit is then claimed per platform and compiler, as the source import claims it.

### Trust

An FMU's binary, and a library built from its sources, is native code that runs with the rights of whoever runs the command. Running a project with `konjugate-run` trusts its FMUs exactly as opening it in the app and pressing **Run** does, which the app's `--cli` already does today without asking; nothing is checked, signed or sandboxed, and `--help` and [the engine CLI](../engineCli.md) say so in those words. Compiling needs `--build-fmus`, the command-line form of the app's confirmation. `--no-fmus` refuses any project with an FMU, for a service that runs files it did not write; on a server, run as an unprivileged user or in a container.

## Recommendations

1. **Option A: one Electron-free module, `src/headlessRun.mjs`**, doing read, unpack, resolve and run, called by the app's `--cli`, `tests/engine/exampleDigests.mjs`, `tests/cliMode.e2e.mjs` and `tests/engine/pidControllerExample.mjs`, whose hand-stripped `requires` go.
2. **A `konjugate-run` entry point in every desktop package**: a small launcher that runs the layer with the app's own Electron as plain Node (`ELECTRON_RUN_AS_NODE`), with `run` and `validate`, the flags and exit codes of `konjugate --cli`, which becomes the same thing; on Linux, measured to start with no display and no Xvfb.
3. **Its own cache, never the person's library**: kept FMUs unpacked into the per-user cache by SHA-256, builds beside them, `--fmu-cache <dir>`; the app's `--cli` stops installing into the library too.
4. **Linked FMUs read from the library, read-only**, `--fmu-library <dir>` to name one; a missing one refused before the run with `FMU_NOT_INSTALLED`, naming the node, the FMU and both remedies; never downloaded.
5. **Building from sources only with `--build-fmus`**, with the source import's plan, recipes and cache key and the compiler order of `oneCompilerEveryPlatform.md`; a cached build used without it; `FMU_NEEDS_BUILD` and `FMU_PLATFORM_MISSING` otherwise.
6. **Say the trust plainly**: same as opening the project in the app and pressing Run, no sandbox, in `--help` and the docs; `--no-fmus` for services.
7. **Command-line words for every FMU refusal**: the resolver's codes (`FMU_NOT_INSTALLED`, `FMU_NEEDS_BUILD`, `FMU_PLATFORM_MISSING`, `FMU_NEEDS_TOOL`, `FMU_ONCE_PER_PROCESS`) on stderr as `CODE: message`, with sentences that name flags rather than cards and dialogs, and a `--report <file.json>` for `run` as `validate` has, holding the code and its values.
8. **Parity by construction**: the compiler choice moved into the layer, the compiler in the program cache key, and a test holding the headless run, the engine adapter's run and an off-screen app run of the same project to the same digest.
9. **Keep the engine binary free of FMI** (option B declined), but make its refusals point the right way: container version 2 says the project keeps files and names `konjugate-run`; a node of kind `fmi` gets its own validation issue saying the same; `fmuStartValues` and `fmuAttachments` in `requires` no longer say "open it in a newer version".
10. **No pre-step workflow** (option C declined); `--write-resolved <file>` writes the document the engine was given, for debugging only.
11. **Digests of FMU examples on every platform**: `exampleDigests.mjs` runs them through the layer and keeps one `recordedLater` entry per platform, recorded on its CI runner; a platform that cannot run one records the refusal's code as its digest, so a change there is caught too.
12. **The quarter car as FMUs, a new example**: `quarterCarCoSimulation`'s body and wheel exported as Every platform FMUs with their sources, kept in one project and connected, with digests on all five runners.

## Stages

Stage 1 comes first; 2, 3 and 4 then stand alone; 5 needs 1 and, for the quarter car, the Every platform export (built, `f925e1dc`).

1. **The shared layer.** Recommendations 1, 3, 8 and 10. Tests: `HeatedRoomPid.kjt`'s digest and the `cliMode` comparison unchanged; unit tests over a temporary cache (a kept FMU unpacked once and reused, a damaged cached copy refused and unpacked again, two archives with one id and version kept apart, the library folder byte-for-byte untouched after a run); the parity test of recommendation 8 on macOS and Linux.
2. **`konjugate-run` and its words.** Recommendations 2, 4, 6 and 7. Tests: the packaged launcher runs `HeatedRoomPid.kjt` on every release runner, on Linux with no `DISPLAY` and no Xvfb; each refusal (a linked FMU removed from the library, a binary removed, `needsExecutionTool`, two nodes on a once-per-process FMU, `--no-fmus`) gives its code, its exit status and its report.
3. **Building from sources.** Recommendation 5. Tests: a project keeping `PidController.fmu` stripped of its binaries is refused without `--build-fmus`, built with it by Konjugate's compiler on a runner with no compiler of its own, then run from the cache without rebuilding; its build key and numbers equal the app's build of the same FMU on that computer.
4. **The engine binary's refusals.** Recommendation 9. Tests: engine checks for the three messages and their codes; `docs/engineCli.md` updated.
5. **Digests everywhere, and the quarter car.** Recommendations 11 and 12. Tests: `exampleDigests.mjs` on all five CI runners with per-platform entries; the quarter-car project's digests there, its headless run equal to the app's bit for bit on each, and its result against the original `quarterCarCoSimulation.kjt` within a tolerance recorded in the example, since splitting a model into co-simulated FMUs changes when its parts exchange values.

## Not in this proposal

FMI in the web edition; Model Exchange; `fit` and `session` over FMU projects from the command line; a server package without Electron; downloading FMUs; sandboxing them; a C++ FMI importer in the engine.
