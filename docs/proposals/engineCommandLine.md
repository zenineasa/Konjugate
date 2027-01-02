---
type: Proposal
title: One command line, in the engine
description: "Stages 1 to 8 built (January 2027): every step a run needs is in the engine, FMU resolution included, the app's --cli is a launcher, the engine ships as a download of its own, runs batches in parallel and in slices, and comes with a SLURM example, an Apptainer definition and a pip package; the 10,000-run measurement is recorded and the GPU question waits for a decision. Every step a run needs, from reading a project that keeps files to resolving its FMUs and writing a CSV, moves into the engine and leaves the app, so `konjugate run` means the same thing in the app, in an engine downloaded on its own and in the web edition's engine; the app's --cli becomes a launcher that hands the engine the app's own folders. On that foundation: the engine as a download of its own, batch runs of one project over a table of parameter sets in slices, and cluster and cloud use (a SLURM job array, an Apptainer image, a pip package for notebooks). GPU work waits for a measurement. Supersedes FMU projects from the command line."
tags: [proposals, cli, headless, engine, fmi, fmu, batch, hpc, slurm, cloud, packaging, release]
status: draft
implementation: partial
---

<!-- Copyright © 2027 Zenin Easa Panthakkalakath -->

# One command line, in the engine

**Status: stages 1 to 8 built, 1 and 2 January 2027; the GPU question waits for a decision.** The engine prepares every project the app runs, reads the files it keeps, resolves its plugins and FMUs and finds its toolchains, and the app's `--cli run`, `validate`, `cat` and `describeFmu` launch it with no fallback ([Engine CLI](../engineCli.md)). Each release packs it as a download of its own ([The engine on its own](../engineCli.md#the-engine-on-its-own)); it runs batches in parallel and in slices, with a SLURM example, an Apptainer definition and a pip package. Proposed 1 January 2027; the state below was read from master at `4fa96c35`. The user decided three questions on 1 January 2027, as recommended: FMU resolution moves into the engine (which reverses recommendation 9 of [FMU projects from the command line](cliFmuProjects.md); that proposal is superseded by this one), the MCP server, the push service and code and FMU export stay in the app for now, and the engine's command line speaks English, as the app's `--cli` does today. The open questions below each carry a recommendation.

## In short

- **One place for each step.** Everything a run needs (reading the file, flattening subsystems, resolving plugins and FMUs, finding the toolchains, writing the result) happens in the engine, and the app stops doing it. There is no second copy to keep identical.
- **The same commands everywhere.** `konjugate run`, `validate`, `cat`, `fit`, `infer` and the new `batch` are the engine's commands. The app's `konjugate --cli …` hands the engine the app's library, toolchain and cache folders and passes on its output and exit code.
- **Faster to start, no slower to run.** The engine validates a small project in under 0.01 s warm; the app's `--cli` takes 0.9 s warm and 2.4 s cold, almost all of it Electron starting. The simulation is the same code. Each stage that moves work out of the app's run path is measured before the JavaScript path is removed.
- **The engine on its own.** Once the engine runs every project the app runs, it ships as a download of its own: one binary per platform, no Electron, no Node, Linux builds needing only glibc 2.28.
- **Runs by the thousand.** `konjugate batch` runs one project over a table of parameter sets, or a seeded Latin hypercube, in parallel, and splits the rows into slices so a cluster's job array or a cloud batch service can run them.
- **Clusters and notebooks.** An example SLURM job array, an Apptainer image (clusters forbid Docker), and a pip package bundling the engine, so `pip install konjugate` works in Google Colab and Kaggle.
- **GPU later, if measured.** A GPU does not speed up one run of a lumped model. It could speed up very large ensembles, at the cost of batched integrators written for it. The batch command's measurements decide whether that is worth a proposal.

## Today

What `konjugate --cli run project.kjt` does, step by step (`runCliMode` in `src/main.mjs`, `startEngineRun` in `src/engineAdapter.mjs`):

| Step | Where | Size |
|---|---|---|
| Start Electron | the app | about 0.9 s warm, 2.4 s cold |
| Read a project in container version 1 (indented, compact, chunked, encrypted) | the engine | built |
| Read a project that keeps files (container version 2, a zip holding FMU archives) | `src/fmuPackage.mjs` `installProjectAttachments` | 341 lines; it installs into the person's own library |
| Check the project's requirements | `src/main.mjs` | small |
| Flatten subsystems and take out components' traces | `src/subsystems.mjs` `executionProjectDocument` (with `src/components.mjs`) | 192 lines, and parts of 1,539 |
| Take out relationship groups, pack relationship arrays, mark algebraic states | `src/edgeGroups.mjs` `engineDocument` | 179 lines |
| Pick a run configuration by name or id | `src/main.mjs` `matchRunConfiguration` | small |
| Resolve installed plugins (solver plugins, providers) | `src/engineAdapter.mjs` `resolveInstalledPlugins` | moderate |
| Resolve FMUs: unpack, read the model description, pick a binary, compile the glue, build from sources | `src/fmiResolver.mjs`, `fmuBuilds.mjs`, `fmuSourceBuild.mjs`, `fmiModelDescription.mjs`, `fmuBuildInformation.mjs`, `fmiBinary.mjs`, `fmuLibrary.mjs`, `fmuInterface.mjs` | about 2,800 lines |
| Unpack the Python and Zig toolchains when a program needs them | `src/engineAdapter.mjs` `preparePython`, `withCompilerReady`; `src/pythonToolchain.mjs` | 317 lines and more |
| Build the providers' configuration (compiler, interpreter, Python path) | `buildProvidersConfiguration` | small |
| Simulate | the engine | built |
| Write the result as CSV, or the project with its result | `src/resultExport.mjs` `resultSignalsToCsv`, `encodeProjectFile` | small to moderate |

The other `--cli` commands: `validate` (the same preparation, then the engine's `validate`), `cat` (`src/projectCat.mjs`, a project as text for Git diffs, 250 lines), `mcp` (the MCP server) and `push` (the push service). The engine binary's own commands (`docs/engineCli.md`) are `capabilities`, `inspect`, `validate`, `run`, `infer`, `fit`, `fitTable`, `convert`, `session`, `describeProgram` and `checkProgram`. Its `run` writes the app's internal result segments, not a file a person reads, and it refuses a project in container version 2 (`UNSUPPORTED_VERSION`) and any FMU node.

Start-up, measured on an Apple M1 under macOS 26 with `examples/thermalEquilibrium.kjt`: the engine's `validate` took 0.03 s on its first call and under 0.01 s on the next two; `electron . --cli validate` took 2.43 s, then 0.92 s and 0.91 s.

## Goals

1. Every command a person or a script uses from the command line is an engine command, with the same arguments and the same answers in the app's `--cli`, in the engine downloaded on its own and, where it applies, in the web edition's engine.
2. Each step of preparing a run exists once, in the engine. A step moved into the engine is removed from the app's run path in the same stage.
3. No run is slower in the app, and none gives different numbers: the example digests stay identical, and each stage passes a measured checkpoint.
4. The engine ships on its own, and runs many parameter sets of one project in parallel and in slices, on a laptop, a cluster or a cloud service.

## Non-goals

- Moving the MCP server, the push service or code and FMU export into the engine. They are servers and code generators, not simulation commands; they can call the engine, and that is a later decision for each.
- Translating the command line. The engine's messages are English and carry their values, as its validation issues already do; the app's wrapper could translate them later.
- Live inputs (BACnet, Modbus, MQTT, game controllers) in the engine. They belong to the app and to the live session, which already takes readings from outside.
- FMUs in the web edition. The WebAssembly engine is built without FMI.
- GPU integrators, and single runs split across a cluster's nodes (MPI).
- A "run in the cloud" button in the app.

## Options

**A. The Node layer of [FMU projects from the command line](cliFmuProjects.md).** One Electron-free JavaScript module (`src/headlessRun.mjs`) prepares every run, launched as plain Node by the app's own Electron. It keeps FMI out of the engine, but every command-line run still needs Node and the app's JavaScript, so an engine downloaded on its own, a cluster and a notebook could not run a project with FMUs. Declined.

**B. Everything in the engine, the MCP server, the push service and export included.** One binary for everything, but it copies two network servers and about 2,700 lines of code generation into C++ for little gain now. Declined for now.

**C. Every simulation command and every step of preparing a run in the engine; the servers and export in the app.** Recommended, and decided.

The earlier proposal declined putting FMI in the engine because two resolvers, one in JavaScript and one in C++, would have to stay bit-identical forever. Under option C there is one resolver, in the engine, and the app asks the engine what it needs to know about an FMU, as it already asks it to describe a program (`describeProgram`). The reason goes away; the size of the work does not, which is why FMU resolution is the last stage of the move.

## Design

### The commands

The engine's command line, as a person or a script uses it:

```text
konjugate run <project.kjt> [--configuration <name|id|file.json>] [--target-time <s>] [--record-array-parts] [--output-csv <file>] [--output-kjt <file>] [--report <file.json>]
konjugate validate <project.kjt> [--report <file.json>]
konjugate cat <project.kjt>
konjugate batch <project.kjt> (--parameters <table.csv> | --design latin-hypercube --ranges <ranges.json> --samples <n> --seed <n>) --output-dir <dir> [--slice <i>/<n>] [--jobs <k>] [--summary <outputs>]
konjugate batch-merge <dir>... --output-dir <dir>
konjugate fit | fitTable | infer | inspect | convert | capabilities | session | describeProgram | checkProgram   (as today)
konjugate toolchains install [--python] [--zig]
konjugate describeFmu <file.fmu> --report <file.json>
```

`run` keeps its low-level form (`--configuration run.json --output result.bin --event-stream protobuf --control-stream protobuf`), which the app uses for live runs; a run with `--output-csv` or `--output-kjt`, or with a configuration given by name, is the portable form. Every refusal is written to stderr as `CODE: message`, with a stable code, and to `--report` as JSON holding the code and its values. Exit codes are those of `docs/engineCli.md` and today's `--cli`.

### The app's `--cli` as a launcher

`konjugate --cli <command> …` (and the `konjugate` command the installers put on PATH) finds the engine inside the app, adds `--library <dir> --toolchains <dir> --cache <dir>` for the app's own folders, starts the engine with the same standard input, output and error, and exits with its exit code. It does not start Electron's windows, and as the stages complete it no longer loads the app's preparation code at all. `--cli mcp` and `--cli push` stay the app's.

### Folders

- **Library**: installed plugins and FMUs, read-only for the engine. Installing, updating and checking signatures stay in the app, which owns the registry and the keys.
- **Toolchains**: the unpacked Python and Zig. The app passes its own; the engine on its own uses a per-user folder, filled by `konjugate toolchains install`, which downloads the release's toolchain archives and checks them against the release's signed manifest, as the app does.
- **Cache**: unpacked FMUs by SHA-256, FMU builds, compiled programs. Never the person's library: a run from the command line does not install anything.

Each has a per-user default that the app and the engine share, so an FMU unpacked by one is not unpacked again by the other.

### FMUs in the engine

The engine reads the zip of a project that keeps files and of an FMU (zlib is already a dependency; a small reader on top of it, or minizip), reads `modelDescription.xml` (pugixml, from vcpkg), picks the binary for this computer, compiles the glue it already ships, and builds an FMU from its sources only with `--build-fmus`, as the app asks for confirmation. Trust is said plainly, as today: running a project runs its FMUs as pressing Run in the app does, with no sandbox; `--no-fmus` refuses every FMU node. The app's cards (ports, About this FMU, Every platform) get what they show from `describeFmu`, and the JavaScript resolver goes. The WebAssembly build compiles FMI out.

The import-side refusals keep the codes the earlier proposal chose (`FMU_NOT_INSTALLED`, `FMU_NEEDS_BUILD`, `FMU_PLATFORM_MISSING`, `FMU_NEEDS_TOOL`, `FMU_ONCE_PER_PROCESS`), worded for the command line, naming flags rather than cards.

### The engine on its own

Per platform, `konjugate-engine-<version>-<platform>.tar.gz` (a `.zip` on Windows) beside the app's downloads: the `konjugate` binary, its licence and a short README, with a SHA-256 checksum in the release's signed manifest. The macOS binary is signed and notarized as the app is; the Windows binary is signed when the app's is. The Linux binaries need glibc 2.28 (the floor the Zig-built engine already has), so they run on clusters with older distributions than the AppImage needs. The toolchains are not bundled: `konjugate toolchains install` fetches them, or a cluster administrator unpacks them once into a shared folder named with `--toolchains`.

### Batch runs

`konjugate batch` runs one project once per row of a parameter table and writes one result per row.

- **The table.** A CSV whose header names parameters as `fit` names them (a shared parameter by its name, a node's or a relationship's by `Owner.symbol`), and optionally start values, as `Owner.state`; each row is one run. Or a design: `--design latin-hypercube` with ranges and a seed, the same seeded generator and corners-first order as the fitted-version sampling (`src/fittedSampling.mjs`), ported so the same seed gives the same inputs in the app and the engine. The rows are written beside the results, so a design is always recorded as a table.
- **Setting values.** Each run is a copy of the document with the values set, as `fit` sets a trial's (`engine/src/parameterFitting.cpp`); nothing is parsed again per row.
- **Parallel and in slices.** `--jobs` runs that many rows at once (one per core by default, each run itself serial unless the configuration says otherwise). `--slice i/n` runs rows i, i+n, i+2n, …, so `n` independent processes, on one computer or on a cluster, cover the table with no coordination; `batch-merge` puts their outputs together.
- **Results.** One CSV per row (the run's outputs, as `run --output-csv` writes them), a `summary.csv` with one line per row (the row's values, its status, and the outputs `--summary` names at their last sample, or their minimum, maximum or mean), and a `batch.json` with the project's hash, the engine's version and every row's status. A row that fails is recorded with its code and does not stop the others; rerunning a batch into the same folder runs only the rows not yet there.

### Clusters and cloud

- **SLURM.** An example job script runs `konjugate batch … --slice $SLURM_ARRAY_TASK_ID/$SLURM_ARRAY_TASK_COUNT`, then one dependent job runs `batch-merge`. The same pattern serves PBS, LSF, AWS Batch array jobs and Kaggle's parallel notebooks.
- **Apptainer.** A definition file building an image from the Linux engine and the toolchains, since clusters run Apptainer (Singularity) and forbid Docker.
- **pip.** A `konjugate` package with one wheel per platform holding the engine binary (`manylinux_2_28` for Linux, the same glibc floor), and a small Python API over the command line: `konjugate.run(project, …)` and `konjugate.batch(project, table, …)`, returning results as tables (pandas when it is installed). Google Colab and Kaggle run Linux x86-64 notebooks, so `pip install konjugate` is all they need.

### GPU

The engine has no GPU code, and none is proposed here. One run of a lumped model is a sequence of small steps that a GPU does not speed up. Very large ensembles stepped in lockstep could be, with integrators written for it, which is an engine project of its own. Once `batch` exists, a sweep of 10,000 runs of a representative model is timed on cluster CPUs; a proposal for GPU ensembles follows only if that is too slow for real use.

## Performance checkpoints

Before a stage removes a JavaScript step from the app's run path, the app's run and validation of these projects are timed before and after, in ABBA order with the same binary run as a control, so a change in the machine's state is not taken for a change in the code:

- a large model from the graph scalability benchmark (`benchmarks/`), for the document's preparation;
- `examples/pidController/HeatedRoomPid.kjt`, a project keeping an FMU, for FMU resolution (stage 5);
- a project with a Python and a C++ program, for the toolchains (stage 3).

A stage passes when none is slower beyond the measurement's noise and every example digest is unchanged.

Measured on an Apple M1 with 8 GB: the app's validation and run, medians in ABBA order, the outputs' digests identical and the same binary against itself within the noise. Each row is before → after.

| Stage | Project | Before → after |
| --- | --- | --- |
| 2 | 10,000-node grid | 4372 → 3396 ms |
| 2 | the same grid in a component | 4929 → 5468 ms; after the fix in 4d539496, 4745 → 3996 ms (the plain grid 4044 → 2919 ms) |
| 3 | 10,000-node grid | 2927 → 2948 ms |
| 3 | a Python and a C++ program | 142.1 → 171.2 ms; after the probe cache in 57eb4390, 136.6 → 136.4 ms |
| 3 | `HeatedRoomPid.kjt` | 83.8 → 93.3 ms; after 57eb4390, 77.4 → 75.8 ms (the grid 2886 → 2813 ms) |
| 5 | `HeatedRoomPid.kjt` | 78.2 → 66.5 ms |
| 5 | a Python and a C++ program | 130.4 → 128.1 ms |
| 5 | 10,000-node grid | 2827 → 2755 ms |

## Recommendations

1. **Option C**: every simulation command and every step of preparing a run in the engine; the MCP server, the push service and export in the app.
2. **One place for each step**: a step moved into the engine leaves the app's run path in the same stage, checked by the example digests and a parity test against the app's run of the same project.
3. **The app's `--cli` as a launcher** that adds the app's folders and passes on the engine's output and exit code.
4. **Library, toolchains and cache folders**, the library read-only, the cache never the person's library, shared defaults with the app.
5. **Refusals as `CODE: message`** on stderr and as JSON in `--report`, in English with their values.
6. **FMU resolution in the engine, last**, with `describeFmu` for the app's cards, `--build-fmus` and `--no-fmus`, and FMI compiled out of the WebAssembly build.
7. **The engine as a download of its own**, signed where the app is, its checksums in the signed manifest, toolchains fetched by `konjugate toolchains install`.
8. **`konjugate batch`** over a table or a seeded Latin hypercube, in parallel and in slices, with per-row results, a summary and resumable folders; `batch-merge` to combine slices.
9. **A SLURM example, an Apptainer definition and a pip package**, `manylinux_2_28` on Linux.
10. **GPU only after a measurement** of a 10,000-run sweep on cluster CPUs.

## Stages

Stage 1 comes first. Stages 2 to 5 follow in order, each widening the projects the engine takes and the launcher covers; until stage 5 the launcher falls back to today's path for a project the engine refuses. Stage 6 can follow stage 1 (an engine that refuses FMU projects by name is already useful), stage 7 needs stage 2, and stage 8 needs stages 6 and 7.

1. **Portable results and the launcher.** `run` writes `--output-csv` and `--output-kjt`, takes a configuration by name or id and `--target-time`, and refuses with codes; `validate` writes `--report` in the same form. The app's `--cli run` and `--cli validate` launch the engine for a project in container version 1 without plugins or FMUs. Tests: `tests/cliMode.e2e.mjs` gives the same CSV through both paths, byte for byte; the engine's refusals each with their code and exit status; the start-up of `--cli validate` measured.
2. **The document's preparation.** Container version 2 is read (attachments listed, FMU archives left for stage 5), and subsystem flattening, group stripping, array packing and algebraic marking move into the engine; the app sends the project as it is. `executionProjectDocument` and `engineDocument` leave the run and validation paths. Tests: every example digest unchanged; a parity test that the engine's prepared document equals today's JavaScript one for every example and for the subsystem, group and array fixtures; the performance checkpoint.
3. **Plugins and toolchains.** The engine reads installed plugins from the library and finds the toolchains in their folder; `konjugate toolchains install`. `resolveInstalledPlugins`, `preparePython` and `withCompilerReady` leave the run path. Tests: a project with a Python and a C++ program and one with a solver plugin run through the engine alone; the toolchain archive checked against the manifest and refused when damaged; the performance checkpoint.
4. **`cat` in the engine.** Tests: `cat` gives byte for byte what `src/projectCat.mjs` gives for every example and fixture, then the JavaScript goes.
5. **FMUs in the engine.** Recommendation 6. The launcher covers every project, its fallback goes, and [FMU projects from the command line](cliFmuProjects.md) is closed. **Built 2 January 2027** (`engine/src/fmuResolution.cpp`, with a zip reader on zlib, `engine/src/zipReader.cpp`, and an XML reader of its own, `engine/src/xmlDocument.cpp`, in place of pugixml, since the glue must be the JavaScript resolver's to the byte and that resolver read descriptions as fast-xml-parser reads them, quirks included): `tests/engine/fmuResolution.mjs` holds the engine's resolution and `describeFmu` to the JavaScript resolver's, kept as `tests/engine/fixtures/fmiResolverReference.mjs`; `--no-fmus` refuses any project with an FMU node (`FMU_NOT_ALLOWED`); a kept FMU is unpacked into the cache; a build from sources goes into the cache's `fmuBuilds`; the app's cards read `describeFmu` (`src/fmuDescription.mjs`), while the card's Build button still builds through `src/fmuBuilds.mjs`. Tests: `examples/pidController/HeatedRoomPid.kjt` and every FMU example's digest unchanged; the FMI checks (`npm run test:fmiExamples`, the Model Exchange import, events, Jacobians and loops checks, the SSP checks) pass through the engine's resolver; each FMU refusal with its code; the library folder byte for byte untouched after a run; the performance checkpoint.
6. **The engine on its own.** Recommendation 7. Tests: the release workflow builds, signs and checks the archives on every runner; each archive's binary runs `capabilities`, `validate` and `run` on an example on a clean runner with no app installed; on Linux, on a container with glibc 2.28. **Built 2 January 2027** ([Release packaging](../releasePackaging.md#the-engine-on-its-own)): `make engineArchive` (`scripts/packEngineArchive.mjs`) packs the installed engine as `konjugate-engine-<version>-<platform>.tar.gz` (`.zip` on Windows), the binary named `konjugate` beside the SDK headers and sources, the FMI standard's headers and the Python SDK it needs for programs and FMU glue, with Konjugate's licence, the notices and a README (`packaging/engine/README.md`), reproducibly; on macOS signed with the Developer ID and the hardened runtime and notarized as the app is, on Windows unsigned as the app's installer is (open question 4). `scripts/signUpdateManifest.mjs` lists each archive with its size, SHA-512 and SHA-256 in the signed manifest (`tests/updateManifest.test.mjs`). `scripts/smokeTestEngineArchive.sh` unpacks an archive into a fresh folder and runs `capabilities`, `validate`, `run` (to a CSV and a project) and `cat` with no Node on `PATH`, and on macOS and Linux a project with a C++ and a Python program and `HeatedRoomPid.kjt` with its FMU; on Linux it also refuses any symbol newer than glibc 2.28. `release.yml` packs and checks the archive in each build job, runs the check again on clean runners in `engineArchiveChecks` (Linux also inside AlmaLinux 8, glibc 2.28), which the release waits for, and links the archives in the release notes. Run here on macOS arm64 (7.8 MB packed); signing with the Developer ID, notarization, the Windows and Linux archives and the glibc 2.28 container run first in the release workflow.
7. **Batch runs.** Recommendation 8. Tests: a table of 100 rows gives the same per-row results as 100 separate `run` calls, bit for bit; the same seed gives the same Latin hypercube in the engine as `src/fittedSampling.mjs`; four slices merged equal one unsliced batch; a failing row is recorded and the others finish; a rerun runs only the missing rows. **Built 2 January 2027** ([Batch runs](../engineCli.md#batch-runs-batch-and-batch-merge)): `konjugate batch` (`engine/src/batchRuns.cpp`) over a `--parameters` table or `--design latin-hypercube` (`engine/src/samplingDesign.cpp`, the port of `samplingPoints`), `--jobs` on threads, or on processes of the engine for a project with programs or FMUs (a process that ends fails only its row, `RUN_CRASHED`), `--slice i/n`, `--summary` (last, `min`, `max`, `mean`), per-row CSVs, `parameters.csv`, `summary.csv` and `batch.json`, resumable folders, and `batch-merge`; the app's `--cli batch` and `--cli batch-merge` launch it. `tests/engine/batchRuns.mjs` holds 90 designs to `src/fittedSampling.mjs` number for number, 100 rows to 100 separate `run` calls byte for byte (and every kind of value a column sets), `--jobs 8`, rows in processes, a project with programs on three processes, four slices merged, three merged and completed, and a batch killed and run again to the bytes of one batch run once; `scripts/smokeTestEngineArchive.sh` runs a batch and two slices merged from the archive.
8. **Clusters and notebooks.** Recommendation 9. Tests: the SLURM example run on a local SLURM in a container; the Apptainer image built and run in CI; the wheels installed and `konjugate.run` called on every platform, and in a manylinux_2_28 container. Then the measurement of recommendation 10. **Built 2 January 2027** ([Engine CLI](../engineCli.md#clusters-slurm-and-other-job-arrays)): `examples/cluster/slurm` (`submit.sh` submits `batch.sbatch` as a job array `--array=1-<n>`, each task `--slice $SLURM_ARRAY_TASK_ID/$SLURM_ARRAY_TASK_COUNT` on its cores, and `merge.sbatch` as a job after the array, `afterany`, running `batch-merge`), with the same pattern written out for PBS, LSF and AWS Batch (whose index counts from 0); `packaging/apptainer/konjugate.def` (AlmaLinux 8, the Linux archive unpacked into `/opt/konjugate/engine`, Konjugate's Zig and Python fetched by `konjugate toolchains install` at build time and kept in place beside the engine's folder, so the read-only image builds programs and FMUs with no internet and no compiler); and the pip package `konjugate` (`packaging/python`, `scripts/packEngineWheel.mjs`): one `py3-none` wheel per platform (`macosx_15_0_arm64`, `macosx_15_0_x86_64`, `manylinux_2_28_x86_64`, `manylinux_2_28_aarch64`, `win_amd64`) carrying the engine's staged archive folder unchanged, `konjugate.run`, `validate`, `batch` and `batch_merge` returning pandas DataFrames (read with round-trip float parsing) or `konjugate.Table`, `KonjugateError` with the engine's codes, the `konjugate` command on `PATH`, and the program SDK importable from the same package. Tests: `scripts/checkSlurmExample.sh` runs the example on a one-node SLURM in an `ubuntu:24.04` container (`--start-slurm`) or with an `sbatch` of its own (`--simulate`), three tasks merged against one batch byte for byte; `engineArchiveChecks` builds the image from each Linux archive and runs the archive's check in it, and `apptainerImage`, after the release, builds it with the published toolchains and runs programs and an FMU in it; `packaging/python/tests` (11 tests: every result against the engine's own bytes, refusals, slices merged, the design against `designPoints`, resuming, pandas and plain tables) runs against each wheel installed with no index on its clean runner and, for Linux, in a `manylinux_2_28` container with its oldest Python (`scripts/smokeTestEngineWheel.sh`); `scripts/verifyPackagingNotices.mjs --wheel` checks each wheel's notices, licence and `RECORD`. Run here on macOS arm64: the wheel (7.8 MB, the same SHA-256 packed twice), its tests in a fresh Python 3.9 environment, a project with programs run and batch-run through it, the SLURM example simulated (bash 3.2 too), the image's in-place toolchain layout; the other wheels, the containers, a real SLURM and Apptainer run first in the release workflow. Nothing is uploaded to PyPI: the name (open question 3) and a token are the maintainer's to set up.

    **The measurement (recommendation 10), 2 January 2027**, on the development Mac (Apple M1, 8 cores, 4 performance and 4 efficiency, 8 GB), not on cluster CPUs, with other work running (load 2 to 14), the engine on its own from the stage 6 archive:

    | Model | Rows | Jobs | Wall time | Per run | Memory (peak) | Output |
    | --- | ---: | ---: | ---: | ---: | ---: | ---: |
    | `thermalEquilibrium` (2 nodes, 10 s, 101 samples) | 10,000 | 8 | 4.5 s | 0.45 ms | 43 MB | 119 MB |
    | the same | 1,000 | 1 | 1.4 s | 1.4 ms | 17 MB | |
    | `lorenz96Ring` (40 nodes, Dormand–Prince rtol 1e-8, 30 s, a sample each 0.5 s) | 200 | 1 | 41.8 s | 209 ms | 37 MB | 94 KB a row |
    | the same | 5,694 of 10,000 | 8 | 369 s | 47 to 72 ms | small | 94 KB a row |
    | the graph benchmark's grid (10,000 nodes, 39,600 relationships, 1 s, 21 samples) | 1 (`run`) | 1 | 5.4 s | | 1.34 GB | 4.4 MB |
    | the same | 8 | 1 | 39.0 s | 4.72 s | 1.35 GB | 4.4 MB a row |
    | the same | 8 | 2 | 26.7 s | 3.2 s | 1.87 GB | |
    | the same | 8 | 4 | stopped | | | |

    The `lorenz96Ring` sweep of 10,000 was stopped three times by the computer's memory pressure reaching "warn" (the rule for heavy runs here; the batch itself held tens of MB, and the pressure stayed at "warn" with the batch gone, from other work on the computer), after 375, 2,215 and 3,104 more rows; each time it was resumed it ran only the missing rows, slower as the other work grew (55, 57 and 72 ms a row), and its rate projects 10,000 runs at about 9 to 12 minutes on this computer (2,090 core-seconds at one job). The grid at four jobs was stopped the same way before a row finished: each further job adds about 0.5 GB (its copy of the prepared document and the run's state), so on 8 GB two jobs are the most. Per row of the grid, the batch spends about 0.5 s beyond the simulation (4.72 s against the 4.2 s a `run` spends after reading and preparing, which a batch does once, 1.24 s): the document's copy, its validation and the CSV, about a tenth. Two jobs gave 1.46 times one job's throughput on the grid, where memory bandwidth, not arithmetic, limits.

    For the GPU question, the maintainer's to decide with these numbers: lumped models of tens of nodes run 10,000 times in seconds to minutes on a laptop's CPUs (and, scaled by cores, in under a minute on one 64-core cluster node); only models of thousands of nodes make a 10,000-run sweep long (the grid: about 47,000 core-seconds, 13 core-hours, and 44 GB of per-row CSVs), and there what limited this computer was memory per job, the output's size and memory bandwidth, not the arithmetic a GPU would add. The cluster run the proposal names (the same sweeps on cluster CPUs, with `examples/cluster/slurm`) has not been done: no cluster was at hand. No GPU work was started.

## Risks

- **Bit-identical numbers through the move.** The document the engine prepares must equal today's to the bit, or digests change. Each stage's parity test compares the documents themselves, not only the results.
- **The engine grows.** An XML reader, a zip reader and the FMU resolver add to the binary and to the time to build it; the WebAssembly build leaves FMI out. Sizes are recorded at each stage.
- **Two paths during the move.** Until stage 5, the launcher's fallback keeps the old path for projects the engine refuses. Each stage deletes the JavaScript it replaces, so the overlap shrinks rather than lingers.
- **Trust.** A command-line run executes FMUs and programs as the app does. `--no-fmus` and `--build-fmus` keep the choice explicit, and the docs say so.
- **Toolchains on clusters.** Compute nodes often have no internet; `toolchains install` on a login node into a shared folder, or the Apptainer image, covers that.

## Open questions

1. **The engine's command name.** The engine on its own and the app both put a `konjugate` command on PATH. Recommendation: both are `konjugate`, since they give the same answers; the app's packages and the engine's say they provide the same command, so a computer has one or the other first on PATH, and `konjugate capabilities` says which it is.
2. **The batch result format.** Recommendation: CSV per row and a CSV summary first; Parquet when a user's sweep is too large for CSV.
3. **The pip package's name.** Recommendation: reserve `konjugate` on PyPI as soon as this is accepted, before stage 8.
4. **Windows signing of the engine on its own.** Recommendation: sign it when the app's Windows build is signed, with the same certificate; until then ship it unsigned with its checksum in the signed manifest, as the app's Windows installer is today.

## Not in this proposal

The MCP server, the push service and code and FMU export in the engine; translated command-line messages; FMUs in the web edition; GPU integrators; MPI runs of one model across a cluster's nodes; a "run in the cloud" button in the app; remote execution services run by Konjugate.
