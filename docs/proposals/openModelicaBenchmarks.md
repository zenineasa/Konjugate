---
type: Proposal
title: "OpenModelica as a timed peer in the benchmarks"
description: Design for timing OpenModelica natively beside Konjugate, its exported C++ and Julia, in place of SciPy, from OpenModelica 1.28, its first macOS build since 1.16.1; the next results are published once 1.28.0 is released, or against the latest beta and saying so; OpenModelica in Docker and its results are removed.
tags: [proposals, benchmarks, openmodelica, reproducibility]
status: draft
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# OpenModelica as a timed peer in the benchmarks

## Why

Two things are wrong with the comparisons as they stand.

- **SciPy is the wrong peer for the headline.** SciPy's `solve_ivp` calls back into Python for every evaluation of the right-hand side, so it is 20 to 200 times slower than Konjugate in every row of the README's table. Nobody choosing a simulation tool for an engineering model weighs Konjugate against SciPy; a table it loses by a hundredfold in every row says little and reads as chosen to flatter. The tools a modeller weighs Konjugate against are Julia's DifferentialEquations.jl, already in the table, and a Modelica tool, of which OpenModelica is the open one anyone can install.
- **OpenModelica is measured but not timed fairly.** It has had no macOS build, so it runs in its Linux image under Docker, afterwards and on its own, while the other tools run natively on macOS. Its times are labelled "Linux container, background services running, not timing-comparable", and they cannot go in a table beside the others.

OpenModelica is coming back to macOS. Its last released macOS build was 1.16.1, for Intel, around 2020. Since December 2026 its build server has made daily universal builds for Apple silicon and Intel, macOS 13 or newer: of the 1.28 beta (`v1.28.0-dev.beta.1`, 4 December 2026) and of 2.0-dev. OpenModelica's 1.27.0 notes say that 1.28.0 "is planned to be released at the end of 2026". With a macOS build, every tool in the comparisons runs natively on the same computer, timed alike, and OpenModelica takes SciPy's place: in the README's table and in the comparisons themselves.

## What is true today

- `npm run benchmark:performance` times three parts natively on macOS: `problems` (20 min), `scaling` (1 h 50 min) and `comparisons` (2 h 30 min, Konjugate, its C++ export, SciPy and Julia, interleaved in five rounds). Its preflight refuses to start while Docker is running.
- `npm run benchmark:setup` installs pinned tools into `~/.konjugate-benchmarks`: uv, a standalone Python with `comparisons/requirements.lock`, and Julia with `comparisons/julia/Manifest.toml`, each checked against its SHA-256. It also pulls OpenModelica's image (`openmodelica/openmodelica:v1.27.1-minimal`, pinned by digest in `comparisons/tools.mjs`) when Docker is running.
- `npm run benchmark:openmodelica` runs OpenModelica afterwards, in a container it starts for the session. It translates each model once with a symbolic Jacobian, runs DASSL and CVODE at each tolerance, and takes the solve time from OpenModelica's own timer (`-lv=LOG_STATS`) and the wall time around the executable inside the container.
- OpenModelica's macOS builds are at `build.openmodelica.org/omc/builds/mac/binaries/`: the 1.28 beta in `rust-1.28/`, 2.0-dev in `latest/`. Each build is named by version and commit (`OpenModelica-CLI-v1.28.0-dev.beta.1-29-g92298d6d33-macos-universal.zip`, 262 MB, the command-line tools only). The oldest still listed is about ten days old, and no checksums are published. The builds are unsigned.
- These builds use OpenModelica's new compiler, written in Rust, which turns a model into C. The solvers that run the simulation (DASSL, IDA, CVODE, `gbode`) are OpenModelica's C runtime, as in every release. On macOS the generated C is compiled with Apple clang from the Xcode command-line tools, the same compiler as Konjugate's engine and its C++ export.

## The proposal

### OpenModelica native on macOS

`npm run benchmark:setup` installs OpenModelica's command-line build into the tools directory beside Julia and Python. It downloads the zip of the version pinned in `comparisons/tools.mjs`, checks it against the SHA-256 recorded there and unpacks it into `openmodelica/<version>/`.

A file downloaded by a script rather than a browser carries no quarantine attribute, so macOS does not refuse it and nothing has to be cleared by hand; stage 1 confirms that on both processors. Setup checks that the Xcode command-line tools are installed (they already are wherever the engine builds) and runs `omc --version` to prove the install, as it does for Julia.

The pin is the 1.28.0 release, once it is out. Until then the pin is the latest 1.28 beta build. A session records the version it ran, and a report of a session that ran a beta names the build (`v1.28.0-dev.beta.1-29-g92298d6d33`, for example) and says that it is a beta, at its top and in every table and plot that shows OpenModelica.

**Publishing.** The next benchmark results are published only once OpenModelica 1.28.0 is released, or, if that waits too long, against the latest beta, saying so in the report and in both READMEs.

On Linux, OpenModelica's build server has the same command-line builds as zips, for x64 and arm64 (`linux/openmodelicaup/rust-1.28/OpenModelica-CLI-<version>-aarch64-linux.zip`), so setup installs them the same way, with no administrator rights; it needs `unzip`, and says so when it is missing.

### OpenModelica in the rounds

OpenModelica joins the comparisons' interleaved rounds in SciPy's place. In each round it runs in turn with Konjugate, its C++ export and Julia, every configuration once untimed and once timed, so that drift falls on all alike. `benchmark:openmodelica` as a separate command goes, and so does its "not timing-comparable" label. The preflight's rule that Docker is not running stays.

Each problem's model is translated and compiled once per session, as today. It uses OpenModelica's default C target and `-jacobian=coloredSymbolical`, the counterpart of the exact Jacobians the other tools are given. Its times are counted as the others' are:

- **Solve time:** OpenModelica's own simulation timer (`LOG_STATS`), as today.
- **Wall time:** the executable's whole run.
- **Apart:** translation and C compilation, reported separately, as Julia's compilation is.

The runner that drives the container today (`comparisons/openmodelica/openmodelica.mjs`) keeps its interface, build a problem and run it with a solver and a tolerance, and runs `omc` and the built executables natively instead.

### Every family of methods

OpenModelica's methods widen so that it appears in every family, not only BDF:

- **BDF:** IDA and CVODE. DASSL is left out: 1.28 deprecates it ("will be removed in OpenModelica 2.0.0. Use ida instead").
- **Adaptive:** `gbode` with Dormand–Prince 4(5) (`dopri45`) and Tsit5 (`tsit5`), the methods of Konjugate's Adaptive.
- **Stiff:** `gbode` with Radau IIA of order 5 (`radauIIA5`) and ESDIRK of order 4 (`esdirk4`). `gbode` has no Rosenbrock method (`rodas4` is refused as unknown), so OpenModelica's stiff family is its implicit Runge–Kutta methods, beside Konjugate's and Julia's Rodas4 and Rodas5P.

Stage 1 found these in the 1.28 beta: each name is checked by the executable, which refuses an unknown one, and setup runs every method once on a small model with the symbolic Jacobian in use. Failures stay results: a method that stops at a tolerance is listed with its message.

### When the pinned build is gone

OpenModelica's build server keeps builds for only about ten days, and a release's macOS build may not be kept either. The SHA-256 in `tools.mjs` keeps a vanished build from being replaced unnoticed. When the pinned file can no longer be downloaded, setup says so, names the newest build of the same version, and leaves the pin to be moved by a commit, as any pin is. A session then times the newly pinned build; one already published stays tied to the build it named.

There is no Docker fallback: OpenModelica in Docker is removed (below).

### SciPy leaves the comparisons

SciPy leaves the timed comparisons and every report from now on:

- `comparisons/scipyRunner.py` and SciPy's place in `compare.mjs`, `runnerServer.mjs`, `report.mjs` and `performance.mjs` are removed, and so are SciPy's rows, plots and columns in the reports.
- `comparisons/requirements.in` and its lock keep only what the session still needs. If nothing in a session needs Python any more, setup stops installing it for the comparisons.
- SciPy stays where it made reference data: the problems' `generateReference.py` scripts and the committed references they wrote, among them Robertson's (Radau at rtol 1e-12). Those are references a result is checked against, not a tool being compared, and they are not regenerated in a session.
- Sessions already in `benchmarks/results/` are left as they are, SciPy included, as the record of what was timed then; the combine rule already lists them as superseded once a newer session is timed.

### OpenModelica in Docker leaves

As the native route lands, OpenModelica in Docker goes, with its results:

- `npm run benchmark:openmodelica`, the image pin in `comparisons/tools.mjs`, setup's image pull and the container code in `comparisons/openmodelica/openmodelica.mjs`.
- The OpenModelica sessions in `benchmarks/results/macbookair10-1-apple-m1-darwin/sessions/` (`2026-12-01T23-32-13-openmodelica`, `2026-12-12T02-43-30-openmodelica`, `2026-12-12T14-26-38-openmodelica` and `2026-12-12T14-26-53-openmodelica`), their place in the combined report and the published site, and the combine rule's exception for OpenModelica-only sessions, which no longer arise.
- Docker's mentions in the benchmarks README, apart from the preflight's rule that Docker is not running during a session.

### What is kept

- **Problems and scaling** are unchanged: native, on the engine the app ships.
- **The accuracy checks** (`benchmark:accuracy`) need no OpenModelica. They run natively and in CI as today.

### The README's table

The main README's table becomes **Konjugate | Julia | OpenModelica**, with the same rule: each tool's fastest solve whose error is at most 1e-6, with the method that achieved it, ★ for the fastest in each row. A tool with no run at that error in a row shows "—" with its best error in small print.

The note below the table names OpenModelica's version, and says so when it is a beta. The translations follow through `scripts/readmeTranslations.mjs`, as for every README change.

The benchmarks README's "Comparisons with established tools" and "Reproduce these results" are rewritten for the three tools in the rounds and for OpenModelica's install by setup.

## Considered: everything in Docker

The first draft of this proposal ran the whole timed suite in one Linux image under Docker, so that every tool would be timed in the same environment while OpenModelica had no macOS build. It was set aside for the native route:

- **The virtual machine.** On macOS, Docker Desktop runs a Linux virtual machine, and its cost falls unevenly. Konjugate starts a process and writes its result on every run, which is where a virtual machine costs most, while the other tools stay running between rounds. Measuring that would have needed a native control session, and the virtual machine would have needed 6 GB of the documented machine's 8 GB.
- **The engine published.** The numbers would have described the Linux engine in a virtual machine, not the macOS engine the Mac app ships.

## Risks

- **1.28.0 ships late.** The results can then be published against the latest beta, saying so, and updated when the release comes.
- **1.28.0 ships without a macOS build, or the macOS builds stop.** The pinned beta stays usable while it can be downloaded; past that, OpenModelica has to be dropped from the timed comparisons on macOS until a build returns, and the README's table says so. The all-in-Docker design above is the way back, if the user wants it then.
- **A new compiler.** OpenModelica's Rust compiler is new in these builds. A model it translates wrongly shows up as an error against the reference, as any tool's would. Its translation time is reported apart and never mixed into solve times.

## Decisions

Settled by the user, 17 December 2026:

- OpenModelica runs natively, from 1.28; Docker is removed from the benchmarks entirely, with OpenModelica's sessions in it (17 December 2026, later the same day: no cross-check against the Docker runner; the native runner's errors were compared with the last Docker session's instead).
- SciPy leaves the comparisons and every future report.
- The next results are published once 1.28.0 is released, or against the latest beta, stated as such.
- OpenModelica's methods widened to every family: `gbode`'s Dormand–Prince 4(5) and Tsit5, Radau IIA 5 and ESDIRK 4, beside IDA and CVODE.

## Order of work

1. **Native install.** Setup downloads the pinned 1.28 beta's command-line build, on macOS and on Linux, checks its SHA-256, unpacks it and proves `omc` translates a model and runs it with every method. Built 17 December 2026 and proven on Apple silicon; Linux and Intel Macs are still to be run (on an Apple-silicon Mac, Rosetta cannot stand in for an Intel Mac: `omc` running as x86_64 passes `-mfpmath=sse` to a clang running as arm64).
2. **Native runner.** `comparisons/openmodelica/openmodelica.mjs` runs natively, with the wider methods. Built 17 December 2026. Its CVODE errors on Robertson agree in magnitude with the last Docker session's (1.27.1; both diverge at 1e-3, as before), and 1.28's CVODE no longer fails from 1e-7. Its solve time is OpenModelica's timers' total (which leaves out reading its XML files) less pre-initialisation, initialisation and writing its result: the Docker runner had taken the "simulation" timer, which is only what is left of the total once the other timers are taken away (the time in the model's code, without the solver's work), and so understated OpenModelica several times over.
3. **The rounds.**
   - `compare.mjs` drives OpenModelica in its interleaved rounds, with Konjugate, its C++ export and Julia. Built 17 December 2026.
   - SciPy leaves the rounds, setup and the reports. Built 17 December 2026, with uv, Python and their pins: nothing else in a session used them. Robertson's reference, which SciPy computed at every session, is committed instead (`comparisons/references/robertson.json`), made once by `comparisons/robertsonReference.mjs` with Julia's Radau IIA of adaptive order at rtol 1e-14 (Radau IIA of order 5 at 1e-12 was 3.6e-9 from the committed checkpoints; this is 6.5e-13 from them and 1.1e-13 from SciPy's). Konjugate's and Julia's errors against it match those against SciPy's to four figures.
   - OpenModelica in Docker leaves: the command, the image, its sessions and the combine exception. Built 17 December 2026; the PID controller example's generator, which makes its FMU's Linux binaries in OpenModelica's image, keeps its own pin of the image.
   - A beta build is named as a beta in every report that shows it. Built 17 December 2026.
4. **Published run and READMEs.** When 1.28.0 is out (its build pinned, setup proven from an empty tools directory), or earlier against the latest beta, the user runs the full session with everything else closed. The benchmarks README, the main README's table (Konjugate, Julia, OpenModelica) and its translations are updated from it.

Each stage keeps `npm test` and the benchmark harness's own tests passing. Each also adds tests that run without OpenModelica installed (the command lines, the pins, the beta's labels), and one that translates and runs a small problem, skipped where OpenModelica is not installed.
