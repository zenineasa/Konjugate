---
type: Architecture
title: Provider execution transports
description: Process models and IPC transports for executing user-authored C++ and Python simulation providers.
tags: [providers, ipc, execution, pyodide]
status: stable
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Provider execution transports

A relationship or source term can be programmable: instead of an equation, it runs inline C++ or Python source the user authors in the Provider Editor. See [Project schema](projectSchema.md) for the `implementation` field's JSON shape and `engine/include/konjugate/relationshipProvider.hpp` for the C++ authoring API (`RelationshipProvider::describe()`/`evaluate()`). This document covers a different axis from [Parallel execution](parallelExecution.md): that document is about how node work is *scheduled*; this one is about how one programmable contribution's code actually *runs* relative to the engine process, once it has been scheduled.

## Programs under a whole-model method

Under a whole-model method ([Integrators](proposals/integrators.md)) a version 1 program cannot take part in the method's stages, because nothing says it keeps no memory between calls: a term written as a program is evaluated once per global step, at its start, with the global step as its step size, and held through the stages, and a node that is a program of its own is stepped on its own, as under Euler. The Run dialog names them before the run and the result after it. [Program SDK version 2](proposals/programSdkV2.md) is where a program becomes able to take stages, its purity following from its shape. Under Euler node by node, the default, nothing about a program changes.

## Two warnings that change no number

A program in today's format has two hazards that are kept, because changing them could change the numbers of saved models ([Program SDK version 2](proposals/programSdkV2.md), decision 8), and are now said. **An input with no binding reads 0**: when the engine starts a program it compares the inputs its `describe()` declares with the inputs bound to it, and names each one left unbound in the result (`programWarnings`, `{ code: "inputUnbound", language, entityIds: [the edge, source term or node], port }`). **One Python object serves every node running the same source**: when such a program, serving more than one node, returns a non-empty `checkpoint()`, which says it keeps memory, the run names the nodes once (`{ code: "sharedCheckpoint", language, entityIds }`); they share that memory. Validation never compiles or starts a program, so it cannot see either; the app lists them with the model's warnings, in plain words naming the program, its node or relationship and the port, and on the canvas, for as long as the program and its bindings are as they were when the run found them (`src/programWarnings.mjs`). Every transport reports the declared inputs: the pipe and shared-memory workers in their handshake, the in-process libraries through their ABI, the web edition's Python bridge in its reply to initialisation. A missing output still counts as 0 without a word, as the proposal keeps it for this format.

## Modes

`ProviderExecutionMode` (`engine/include/providerRuntime.hpp`) selects how `cppProvider` contributions are dispatched. Python providers always use `pipeWorker`; neither faster transport below has a story for an interpreted language.

| Mode | Mechanism | Isolation | Relative speed |
| --- | --- | --- | --- |
| `pipeWorker` | Each unique provider source runs as its own process; the engine exchanges framed protobuf messages over its stdin/stdout pipe. | Full: a crash or hang only takes down that provider's process. | Baseline (slowest) |
| `sharedMemoryWorker` | Same worker process as `pipeWorker`, but the hot evaluate path uses a shared-memory mailbox plus a pair of named POSIX semaphores instead of the pipe. Handshake/initialize/shutdown still go over the pipe. | Full, same as `pipeWorker`. | A few times faster, more for models with many instances sharing one provider |
| `inProcess` | The provider is compiled to a shared library and `dlopen()`/`LoadLibrary()`'d directly into the engine process; calls go straight through a C ABI vtable, no IPC at all. | **None.** A crash, hang, or stack overflow in the provider's own code takes the whole engine process down. | Close to equation-mode speed |

`sharedMemoryWorker` is POSIX-only (the cross-process semaphore mechanism has no portable Windows equivalent used here); `inProcess` is available on every platform, since `LoadLibrary`/`GetProcAddress` carry none of that portability concern. `ProviderRuntime` resolves the requested mode per provider process with a fallback chain — `inProcess` falls back to `sharedMemoryWorker` (POSIX only) which falls back to `pipeWorker` — so a single unsupported/misconfigured host never blocks a whole run; a fallback logs to stderr but does not fail the run.

Because `inProcess` gives up isolation entirely, it is meant to stay an explicit choice for provider code the user already trusts, never a silent default.

## Choosing a mode

A user can change the default in **Settings** (⚙ in the titlebar, or ⌘,), under **Providers**, in **Advanced › How C++ code runs**; selecting **In-process (fastest, experimental)** shows an inline warning about the isolation tradeoff. The setting is a machine-local preference stored alongside the compiler/interpreter overrides (`providerToolchainStore.mjs`), not a per-project setting.

Precedence, from `engineAdapter.mjs`'s `startEngineRun()`:

1. An explicit `configuration.providers.executionMode` (not set by anything in the app today, but available to callers/tests).
2. The `KONJUGATE_PROVIDER_EXECUTION_MODE` environment variable — a developer's session-scoped override.
3. The user's saved choice in the Settings dialog.
4. If the model has any `cpp`-kind computational-node provider, `inProcess` — the only mode a node-shaped provider supports at all (see `providerRuntime.cpp`'s "no worker-process fallback exists" note under "Build artifacts" below); otherwise `sharedMemoryWorker`.

The engine itself reads a top-level `providers.executionMode` string in the run configuration JSON (`""`/absent, `"pipeWorker"`, `"sharedMemoryWorker"`, or `"inProcess"`; anything else is treated as absent) — this is the field every layer above ultimately writes into before invoking `konjugate run`.

## Build artifacts

`buildCppProvider()` compiles an inline C++ provider's source once per `(source hash, glue file content hash, artifact kind)` pair, cached under the same hash-named directory regardless of mode. Folding the glue file's own content into the cache key (not just the user's source text) means a Konjugate upgrade that changes the glue itself -- a shim bug fix, an SDK change -- invalidates a previously-compiled artifact instead of silently reusing code built against the old glue forever, since the underlying OS temp directory this caches under is not itself versioned by Konjugate's own version number. The SDK's headers are in the key the same way (`sdkHeadersDigest`, a digest of every file in the SDK's include folder, the folder's place left out): a program is compiled with them, an imported FMU's whole driver (`fmiImportedNode.hpp`) among them, so a Konjugate whose headers changed builds it again.

- `pipeWorker`/`sharedMemoryWorker`: the source is paired with `providerWorker.cpp` and compiled to a standalone executable (`provider`/`provider.exe`).
- `inProcess`, relationship-shaped: the source is paired with `providerInProcessShim.cpp` and compiled to a shared library (`provider.dylib`/`provider.so`/`provider.dll`) with `-shared -fPIC` (or MSVC `/LD`).
- `inProcess`, computational-node-shaped (`cpp` node providers only run this way -- no worker-process fallback exists): the source is paired with `providerInProcessNodeShim.cpp` instead, driving a distinct ABI (`KonjugateInProcessNodeProviderV1`) with N named outputs and checkpoint/restore, rather than the relationship shim's single-output, stateless one. Each bound node instance gets its own freshly constructed `NodeProvider` object inside the shim, even when multiple nodes share one compiled artifact (identical source), so their state is never accidentally shared.

Each glue file marks its entry points `KONJUGATE_IN_PROCESS_EXPORT` (`providerInProcessAbi.hpp`): `__declspec(dllexport)` on Windows, where MSVC's `cl.exe` and clang targeting MSVC export nothing a DLL does not mark (MinGW-w64's g++ exports everything when nothing is marked, which is why a library built with it loaded and one built with `cl.exe` did not, up to 2.1.4), and default visibility elsewhere. `node tests/engine/inProcessProviderLoading.mjs` compiles and loads one of each kind with every C++ compiler it finds (on Windows, `cl.exe` and `c++`), and is a release check.

On Windows the engine's code page is UTF-8 (`engine/konjugateEngine.manifest`, Windows 10 1903 and later), so every narrow string it hands Windows or gets from it is UTF-8: its own command line, a path turned into text, one read from a project. It starts compilers and workers with `CreateProcessW` and loads programs and FMUs with `LoadLibraryW`, both from UTF-8, and an FMU it loads opens its files in UTF-8 too. An FMI 2.0 FMU's resource URI keeps letters outside ASCII as UTF-8 there rather than as percent escapes: FMUs on Windows turn it into a path with `PathCreateFromUrlA` (the Reference FMUs do), which makes each escape a letter of its own, and one that decodes the escapes itself gets the same bytes either way. A folder named outside the computer's code page (a user name, and so the temp folder where programs are built) works as any other; up to 3.0.9 the compiler could not be started there ("error 267") and the engine could not open its project. `node tests/engine/foldersOutsideAscii.mjs` runs Reference FMUs installed, programs built and an FMU exported in a folder named "naïve 中文 Müller", bit for bit against a plain folder (FMI 2.0's and 3.0's Resource FMU among them, each reading a file from its resources), and is a release check. It runs with Konjugate's compiler, Zig, which must pass, and then with each compiler the computer has, reporting each: MinGW-w64's GCC cannot write its object files in such a folder on Windows, one reason Zig is the automatic choice there and everywhere.

All three glue files, plus the public SDK header, ship under `include/konjugate/`/`src/` in a packaged build (see the `install()` rules in `engine/CMakeLists.txt`) so `buildCppProvider()` can find them at the same layout in dev and packaged builds. `konjugateProviderWorker`, `konjugateProviderInProcessShim`, and `konjugateProviderInProcessNodeShim` are compile-check-only CMake targets — they catch a broken glue file during the ordinary build; the actual per-provider compile always happens at run time, outside CMake.

## The in-process C ABI

`engine/include/konjugate/providerInProcessAbi.hpp` defines the boundary the engine's dlopen'd call crosses. It is POD-only and never lets a C++ exception cross the boundary — the engine and a user's provider library are not guaranteed to share a C++ ABI/STL, and even on the same toolchain, throwing across a `dlopen()` boundary is not something to depend on. Every function that can fail returns a `bool`/`nullptr` instead, with `lastError()` carrying the message; the shim (`providerInProcessShim.cpp`) catches the user's `RelationshipProvider::evaluate()` internally and translates any exception into that error path.

`InProcessProviderBackend` still serializes calls with a mutex, exactly like the other two backends, even though there is no IPC left to serialize: a real provider implementation may hold mutable member state across calls, so the concurrency guarantee those two backends already gave such code is preserved rather than silently imposing a new thread-safety requirement.

## Benchmarking

Two tools, at different levels:

```text
npm run benchmark:providers
```

Drives the real `konjugateEngine` CLI (project file → run configuration → decoded result), the same way the app does, comparing equation mode against all three `ProviderExecutionMode`s on identical trivial arithmetic. This is the integrated, whole-path measurement — it is what caught a real bug (see below).

```text
../out/engine/providerBatchingBenchmark   # from engine/tests, after building the engine target
```

An engine-internal microbenchmark that hand-constructs execution-plan objects and calls `ProviderRuntime` directly, isolating per-call transport cost from everything else (process startup, project parsing, the per-synchronization-step loop). Useful for measuring a transport change in isolation; not representative of end-to-end wall time on its own.

Neither tool is a regression baseline — like the `parallelExecution.md` benchmark, treat results as observations for the current machine, not thresholds to assert against.

## A cautionary note on verifying performance work

An early version of `inProcess` mode left `simulationRunner.cpp`'s run-configuration parser only recognizing `"sharedMemoryWorker"` as a non-default string; `"inProcess"` silently fell through to `pipeWorker`. Every JSON/CLI-driven run that requested it — including interaction tests run with `KONJUGATE_PROVIDER_EXECUTION_MODE=inProcess` — was actually exercising the pipe transport the whole time, just computing correct results more slowly, which made the bug invisible to a correctness check alone. The engine-level unit tests for `InProcessProviderBackend` stayed valid throughout (they set the C++ enum directly, bypassing the string parser), but nothing outside that suite could reach the backend at all until `npm run benchmark:providers` measured a real run and the numbers didn't match the isolated microbenchmark's prediction. The lesson: a transport-level change needs a whole-path benchmark before its numbers are trusted, not just a functional test — a mode that is silently never selected still produces correct output.

## Version 2 programs

A program written against [version 2 of the program SDK](programs.md) (`providerApiVersion: 2`) is served by its own backend, chosen by its process key (`cpp2:` or `py2:` and its source): one object per instance; its inputs reordered from the file's binding order into the program's declaration order, defaults filled in for optional inputs left unbound, and units converted at the port; its outputs checked (every one set, every one a finite number) and converted into its states' units; every failure named with the program, what it belongs to, the time, the stage and the inputs; each instance's first evaluation made twice and compared. Its memory is the engine's: a buffer per instance, saved in every checkpoint (`ResultCheckpoint.program_memory`) and restored by field name, with no call into the program.

A C++ version 2 program is compiled with `src/providerInProcessProgramShim.cpp` and loaded in-process through `konjugate_in_process_program_v2`, whatever the execution mode (it has no worker transport yet, as C++ node programs have none): a table that begins with its own size and an ABI version, so later fields are appended, a JSON description of the program (its ports with kind, unit and default, its outputs' declared dependencies, its memory fields, its clock), and calls that return a status (done, failed, out of domain, not provided) with the message and the line, the engine passing each instance's memory by pointer. A Python version 2 program runs in the same worker as a version 1 one (`python -m konjugate`, which serves it with `konjugate/v2/_wire.py` when the source imports from `konjugate.v2`): the handshake asks for API version 2 and its answer carries the same JSON description, and the messages are `ProgramInitializeRequest`, `ProgramEvaluateRequest`, `ProgramAdvanceRequest`, `ProgramSetMemoryRequest` and `ProgramJacobianRequest`, each answered by one `ProgramResponse` whose outcomes carry the status, the outputs and, after initialize and every advance, the instance's whole memory, so the engine's copy is always exact. `protocol/relationshipProvider.proto` is the source of truth for both.

Calls into one program are serialized with a mutex, as for every version 1 transport ([Program SDK version 2](proposals/programSdkV2.md), decision 6); evaluating instances concurrently is left for when it is measured.

## Current limits

`sharedMemoryWorker` is excluded from the Windows build entirely (the shared-memory backend class is behind a `#ifndef _WIN32` guard, matching the POSIX-only claim above) — there is no "compiles but unverified" middle state for it on Windows, only the `pipeWorker` fallback. The worker-process spawn mechanism both `pipeWorker` and `sharedMemoryWorker`'s own handshake share (`ProviderControlChannel::spawn()`, which both backends use to launch and initialize the worker before `sharedMemoryWorker` switches its hot path to shared memory) does compile and run on Windows, including its PYTHONPATH-passing branch (`std::getenv`, then `SetEnvironmentVariableW` in the child's environment) mirroring the POSIX `getenv`/`setenv` one — but that Windows-specific branch has no automated test coverage yet. `inProcess`'s `LoadLibrary`/`GetProcAddress` path is similarly implemented-but-unverified on Windows, though it is a much smaller surface (no cross-process synchronization primitive) than the shared-memory transport.
