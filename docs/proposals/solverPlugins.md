---
type: Proposal
title: "OpenFOAM and OpenMC as nodes: plugins for external solvers"
description: "Accepted; stage 0 spike, stage 1 (plugin node programs with settings) stage 2 (declined checkpoints, Stop reaching the process tree), stage 5 (plugins in results) and recommendations 7 and 8 (suites, importers that use their suite's plugin) done. A researcher's OpenFOAM case and OpenMC model become nodes of a Konjugate model, each through a package of its own (a plugin that runs the solver, a launcher that sets it up), exchanging a few numbers with the rest of the model once per global step, while fields stay with the solvers. Konjugate already calls a node program once per global step and can couple it at the step boundary; what it lacks is checked here against the code: a plugin cannot provide a node program today, a node program is given no settings (no case folder), a node that cannot save its state stops the run at the first checkpoint, Stop does not reach processes a program starts, results do not record plugins, suites are not built and importers build only equation models. OpenFOAM is coupled through its own externalCoupled file interface, so no coupling library is needed; OpenMC runs in-process through openmc.lib on a slower clock of its own. Explicit coupling only: strong coupling, field coupling and real-time CFD are out of scope."
tags: [proposals, plugins, launcher, cosimulation, openfoam, openmc, cfd, monte-carlo, providers, checkpoints]
status: draft
implementation: none
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# OpenFOAM and OpenMC as nodes: plugins for external solvers

**Status: accepted in full (28 December 2026); stage 0 (the spike), stage 1 (plugin node programs with settings), stage 2 (checkpoints that may be declined, and Stop), stage 5 (plugins in results) and recommendations 7 and 8 (suites, and importers that use their suite's plugin) done; the two packages (stages 3 and 4) are next.** What the spike found, and what it changes in the design, is in [As built](#as-built). The state below was read from master at `9c7be0c0` on 27 December 2026, and each statement about Konjugate names the file it was read from; the two that matter most were also tried with the engine (see [Today](#today)). Facts about OpenFOAM and OpenMC are from their documentation and repositories as of the same date, and those stage 0 checked are marked so in As built. The [Recommendations](#recommendations) are numbered as they were accepted.

## In short

- **The person.** A researcher with a working OpenFOAM case, and perhaps an OpenMC model, who wants them inside a system model: pumps, pipes, heat exchangers, controllers and transients around the high-fidelity parts. They should not write coupling code.
- **The shape.** One package per solver, each a plugin (the node program that runs the solver) and a launcher (the window that sets it up), released in its own repository as the toolboxes are. Konjugate gains the general pieces any external-solver plugin needs; nothing in Konjugate knows OpenFOAM or OpenMC.
- **The coupling.** A few numbers cross each global step: patch averages and totals for OpenFOAM, tally results with their uncertainty for OpenMC. Fields stay with the solvers and are looked at in their own tools. Coupling is explicit: each node reads the others as they were at the start of the step.
- **OpenFOAM** through its own `externalCoupled` file interface: no coupling library, nothing to install beyond OpenFOAM. **OpenMC** through `openmc.lib`, in the node program's own Python process, on a clock slower than the global step.
- **What Konjugate needs** (all checked against the code): plugins that provide node programs, settings for a node program (a case folder), ports that follow those settings, a node program that may decline checkpoints without stopping the run, Stop reaching the processes a program starts, plugin provenance in results, suite packages, and importers that may use their suite's plugin.
- **Out of scope:** coupling fields through Konjugate, repeating a step until both sides agree (strong coupling), CFD in real time, and running the solvers on another computer.

## The researcher's workflow

1. They install the OpenFOAM package (and the OpenMC one) from Extensions, as one item each. OpenFOAM, OpenMC and OpenMC's nuclear data stay on their own computer, installed their own way; the launcher checks them and says what is missing.
2. In the OpenFOAM launcher they choose the case folder. The launcher reads the case's boundary and field files, lists the patches, and lets them choose what crosses: "inlet: temperature and velocity, set by the model", "outlet: area-averaged temperature, mass flow", "heated wall: total heat flow". It checks the case can be coupled (below) and says why not when it cannot.
3. The launcher builds a component: a node running the case, with those quantities as its ports. They place it in their plant model from the library, as any component, and connect it.
4. They do the same in the OpenMC launcher: the model folder, the cell groups whose temperature or density the model sets, the tallies it reports (each with its standard deviation as a second port), the clock ("every 10 s of simulated time") and the relaxation.
5. They press Run. Each global step the OpenFOAM node advances the case by one coupling window and the OpenMC node, at each of its ticks, runs a Monte Carlo calculation with the latest temperatures; the canvas plots the exchanged values live, as for any run. Stop stops the solvers too.
6. Afterwards the result records which plugins, at which versions, ran the run; the solvers' own output (OpenFOAM's time folders, OpenMC's statepoints) stays in the run folder the plugin made, for ParaView and OpenMC's own tools.

## Today

What exists, and what each step above needs that does not.

### What exists

- **A node program is called once per global step.** A node's `numerics.substepsPerGlobalStep` defaults to 1 (`engine/src/executionPlan.cpp:2637`), and a node program's `evaluate()` is called once per substep of its node with `stepSize` that substep's length (`engine/src/executionPlan.cpp:4248`, the substep loop at `:4315`); under a whole-model method such a node is stepped on its own, never at the method's stages ([Integrators](integrators.md#nodes-that-cannot-take-stages-fmus-and-stateful-node-providers)). Tried on 27 December 2026: a Python node program with a global step of 0.25 s and a target time of 1 s was called four times, at 0, 0.25, 0.5 and 0.75 s, each with a step of 0.25 s. This is how an imported FMU is driven: its `evaluate()` calls `doStep` (`engine/include/konjugate/fmiImportedNode.hpp:222`).
- **Reading the others at the step's start** is how node by node couples every node ([Parallel execution](../parallelExecution.md#numerical-semantics)): a node program's inputs from other nodes come from the step's synchronization snapshot ([Plugin development](../pluginDevelopment.md#computational-node-provider)).
- **Outputs that set a value**: a node program's output may set its state's value each substep instead of adding a rate (`outputs[].setsValue`, [Project schema](../projectSchema.md)), as an FMU's outputs do; a coupled solver's averages are such values.
- **A version 1 node program may do anything**: start processes, read and write files, load libraries. A version 2 program may not do I/O in `advance()`, since a fork repeats it ([Programs](../programs.md)), so an external solver is a version 1 program.
- **Plugins** contribute relationship providers and component templates; a plugin's provider is resolved to an ordinary C++ or Python program before the run (`src/pluginResolver.mjs`). Installing one shows the permissions its manifest declares (`src/main.mjs:2806`); they are not enforced when its code runs: a provider process "does not create a security sandbox" ([Interaction providers](../interactionProviders.md#native-external-process)), and nothing reads a plugin's permissions when its program starts (`src/pluginResolver.mjs`).
- **Launchers** have a window of their own, importers that build a model from chosen files in a worker, scenarios, headless baseline runs, Open in canvas, and `checkPython(modules)`, which says whether the providers' Python can import the modules named (`src/launcherHost.mjs:461`). They never receive a path: an importer is given the chosen files' texts ([Launcher add-ons](launcherAddons.md#host-actions)).
- **Components**: a project with ports is a component; Component from file… and My library place it linked, and a linked instance follows its file, found by its path relative to the project first ([Subsystems](../subsystems.md#linked-components)).
- **Python**: the interpreter for every Python program is one machine-wide choice, Konjugate's Python, this computer's, or Another… (a conda or virtual environment) ([Programs](../programs.md)); Konjugate's own environment installs packages from PyPI.

### What is missing

1. **A plugin cannot provide a node program.** Plugin references are resolved on nodes' source terms, relationships and relationship arrays only (`implementationsOf`, `src/pluginReferences.mjs`), and the engine accepts a node's `implementation` only of kind `python` or `cpp` with inline source (`engine/src/modelValidator.cpp:1414–1421`). [Plugin development](../pluginDevelopment.md#computational-node-provider) shows the node declaration a plugin would use as proposed, and its capability table says "inline source only".
2. **A node program is given no settings.** Its `initialize()` receives only an instance id (`InitializationContext`, `engine/include/konjugate/relationshipProvider.hpp:38`; the same in Python), and its bindings are states, shared parameters or numbers (`kind: "value"`). A number can carry a period or a particle count; nothing can carry a case folder.
3. **Its ports are fixed by its source.** `describe()` is answered once, from the source alone, so ports cannot follow a case's patches.
4. **A node that cannot save its state stops the run.** Every checkpoint asks every version 1 node program for its state (`captureProviderStates`, `engine/src/simulationRunner.cpp:2829`), and a program that refuses fails the run. Tried on 27 December 2026: a Python node program whose `checkpoint()` raises stopped the run with exit 5, "Provider process checkpoint failed", before its first step. An OpenFOAM run's state is gigabytes of fields on disk; an honest program cannot always give it.
5. **Stop does not reach the processes a program starts.** Provider workers are started with `fork` and `execvp` in no process group of their own and ended by closing their input, waiting 200 ms and killing the worker alone (`engine/src/childProcess.cpp:87`, `:133–146`); the app stops the engine with a stop command, then after 1.5 s `SIGTERM` and after another second `SIGKILL` (`shutdown` in `src/engineAdapter.mjs`). A solver started by a program, and its MPI ranks, are left running unless the program ends them, and a program busy in a long call cannot.
6. **Results do not name the plugins that ran.** Listed as not done in [Plugin development](../pluginDevelopment.md#computational-node-provider) ("identify its provider API, package version and artifact hash in results"); the result format has no such field ([Result file format](../resultFileFormat.md)).
7. **A package is one type.** `packageType` is `addon` or `plugin` (`src/packageArchive.mjs:257`); the suite of [Launcher add-ons](launcherAddons.md#part-3-package-suites), part 3, is not built, so a launcher and its plugin install, enable and version separately.
8. **Importers build equation models only.** As built, the models an importer builds have "no dependency on any plugin" ([Launcher add-ons](launcherAddons.md#as-built)); whether an importer's model keeps a `component` block, so that it can be saved as a component, has not been checked.

## Goals

- A researcher couples an OpenFOAM case or an OpenMC model to a Konjugate model without writing code, through windows that say what will cross and why a case cannot be coupled.
- Konjugate gains general pieces (plugin node programs, settings, checkpoints that may be declined, process control, provenance), usable by any external-solver plugin, and nothing solver-specific.
- Stop, Pause and a crashed solver behave as a person expects: nothing left running, the solver's last words shown.
- What a run cannot do is said, not faked: a node that cannot be continued is named, and so is the coupling's order.

## Non-goals

- **Fields through Konjugate.** Konjugate's edges carry numbers; coupling OpenMC's power density into OpenFOAM cell by cell belongs to the two codes (as Cardinal and ENRICO do), not to Konjugate.
- **Strong coupling.** Repeating a global step until both sides agree, as preCICE's implicit schemes do, needs every node to save and restore within a step; the engine cannot repeat a step, and the [extrapolated coupling study](extrapolatedCoupling.md) declined the cheaper alternative.
- **CFD in real time.** A live twin needs a reduced model trained on CFD runs, which an imported FMU already covers.
- **Remote solvers** on a cluster or another computer, and OpenFOAM anywhere but Linux, where it is at home; the package supports Linux only, and a container elsewhere is the person's choice.
- **Packaging the solvers.** Konjugate and the plugins ship neither OpenFOAM, OpenMC, their libraries nor nuclear data.

## OpenFOAM

### How it couples

| | A. `externalCoupled` (recommended) | B. preCICE and its OpenFOAM adapter | C. Restart the case every window |
|---|---|---|---|
| What runs | The solver with OpenFOAM's own function object; the plugin exchanges files with it | The solver with the adapter; the plugin as a preCICE participant through pyprecice | The solver from the latest time for one window, again and again |
| To install | OpenFOAM | OpenFOAM, preCICE, the adapter, pyprecice | OpenFOAM |
| Coupling | Explicit | Explicit or implicit (implicit needs a step Konjugate cannot repeat) | Explicit |
| Cost per window | Two small files each way | Sockets | The whole start of the solver, mesh read included |
| Weak point | File exchange; OpenCFD's releases have the function object, the Foundation's have the boundary condition form (to check) | Three more things to install and match; the adapter is GPL-3.0, preCICE LGPL-3.0 | Far too slow for any real case |

**A** asks nothing of the researcher beyond OpenFOAM. The function object, configured in `system/controlDict`, writes the chosen fields of chosen patch groups to `<commsDir>/<region>/<patchGroup>/<field>.out`, removes its lock file `OpenFOAM.lock` to hand control to the external program, and waits; the external program writes `<field>.in` and puts the lock back, and OpenFOAM reads them and goes on, every `calcFrequency` time steps. The patches' geometry is written as `patchPoints` and `patchFaces` (the `createExternalCoupledPatchGeometry` utility makes them), from which the plugin computes face areas for area-weighted averages and totals. The lock is waited on every `waitInterval` seconds, for up to `timeOut` (by default 100 waits) ([externalCoupled](https://doc.openfoam.com/2212/tools/post-processing/function-objects/field/externalCoupled)). **B** is the route if strong coupling is ever wanted; nothing here precludes it.

### What the plugin does

- **A run folder, never the case.** At the run's start the plugin makes a run folder beside the project's results (where, is open question 2), copying the case's `system` and `0` folders and linking its mesh, and writes the coupling into the copy: the function object's entry, `endTime` at or after the run's target time, and `writeInterval` as chosen.
- **One window per global step.** The global step must be a whole number of the case's fixed time step; the plugin sets `calcFrequency` to that number and refuses a case with `adjustTimeStep` on, saying why (the window would no longer end on the global step). Each `evaluate()` writes the inputs, gives OpenFOAM the lock, waits for it back, reads the outputs and returns them as set values.
- **Ports** are what the researcher chose: an input sets a uniform value on a patch group (a profile across the patch is later work); an output is an area-weighted average, a total over the faces (a heat flow, a mass flow), a minimum or a maximum, computed from the `.out` values and the faces' areas.
- **Processes.** The plugin starts the solver, decomposed and under `mpirun` when the researcher asks for more than one process, in a process group of its own, ends it in `shutdown()`, and watches its own parent so that the solver is ended even when the worker is killed. `timeOut` is set long enough for a paused run (a pause holds OpenFOAM at the lock), and the run says so when OpenFOAM gives up waiting.
- **Checkpoints.** The plugin declines them (recommendation 4): a fork or a continuation of the run is refused, naming the node. Restarting from the case's written time folders is later work, possible because OpenFOAM restarts from them.
- **A crash** of the solver stops the run with the last lines of its log, which the plugin keeps in the run folder.

## OpenMC

### How it couples

`openmc.lib`, OpenMC's Python bindings to its C API, loads the model into the process, sets cell temperatures and material densities in memory, runs, and reads tallies, without starting OpenMC again between calculations ([openmc.lib](https://docs.openmc.org/en/stable/pythonapi/capi.html)). The node program is a Python program, so it runs `openmc.lib` in its own worker process. OpenMC is MIT-licensed; it is installed from conda-forge or from source, and is not on PyPI (checked 27 December 2026), so Konjugate's own Python cannot install it, and the researcher chooses a conda environment holding it as Another… Python.

### What the plugin does

- **A clock.** The node runs a Monte Carlo calculation at its ticks (every N seconds of simulated time, a number binding) and holds its outputs between them, counting the time in the program. A calculation takes seconds to hours; a tick a step is rarely what is meant.
- **Inputs** set the temperature or density of a declared group of cells (the same value on each); **outputs** are tally results (total power, a peaking factor, k-effective), each with its standard deviation as a second output, so the model and its plots can show the noise.
- **Noise in a loop.** A tally's mean moves from one calculation to the next even with nothing changed; fed straight back into temperatures it can make a loop oscillate. The node offers under-relaxation (each new value a fraction of the way from the last) and its particle count, and the launcher says what each costs.
- **Data.** Temperature feedback needs cross sections at the temperatures reached (OpenMC's temperature interpolation or windowed multipole data); the launcher checks `OPENMC_CROSS_SECTIONS` and the data's temperature range.
- **One OpenMC node per model.** `openmc.lib` holds one model per process, and a version 1 Python program serves every node running the same source from one object ([Provider execution](../providerExecution.md#two-warnings-that-change-no-number)); a second node is refused by name.
- **Checkpoints are honest here:** the state is the held outputs, the time of the last tick and the random-number position, so a fork or a continuation works. Whether a calculation repeats exactly for the same seed and particle count, and across thread counts, is checked in stage 0.

## Physics the person must be told

- **Explicit coupling has a limit.** Weakly coupled boundaries (a CFD component in a plant loop, a slowly varying power) are fine; strongly coupled ones (fluid and structure with added mass, conjugate heat transfer where both sides store similar heat) can lose accuracy or diverge at any step. The launchers say so, and a run whose exchanged values oscillate from step to step is the sign.
- **The global step is the coupling window.** Shorter is more accurate and slower; the launchers show the window and what one costs, measured on the first windows.
- **Hours, not seconds.** A coupled run is as slow as its slowest solver; the plugins report progress per window.

## Licences

- **OpenFOAM** is GPL-3.0. Option A links nothing of it: the plugin is a separate program exchanging files with it, so the plugin keeps its own licence. An example case derived from an OpenFOAM tutorial is GPL-3.0 and lives in the plugin's repository with that licence, never in Konjugate's.
- **OpenMC** is MIT. `openmc.lib` is loaded by the person's own Python at run time; the plugin ships none of it.
- **preCICE** (option B, not recommended now) is LGPL-3.0, its Python bindings and FMI runner too, and its OpenFOAM adapter GPL-3.0 ([preCICE licence](https://precice.org/fundamentals-license)).
- Konjugate ships nothing of any of them.

## Recommendations

In Konjugate, general and solver-free:

1. **Plugins provide node programs.** `kind: "plugin"` resolved on a node's `implementation` as on source terms and relationships (`src/pluginReferences.mjs`), with the declaration [Plugin development](../pluginDevelopment.md#computational-node-provider) already shows (`providerKind: "computationalNode"`), and the engine given the resolved program as it is given an inline one.
2. **Settings for a node program.** A plugin's manifest declares a node provider's settings (text, number, choice, file, folder); a node's `implementation.settings` holds their values; the node's card shows them; `describe()` and `initialize()` receive them. A file or folder is kept as a component link is, relative to the project's folder first and absolute second, and a missing one is said before the run, naming the node.
3. **Ports from settings.** `describe(settings)` answers the ports for those settings; the app shows and binds them as it does an FMU node's, the engine checks the model's bindings against them, and a change of settings that removes a bound port asks, as a linked component's interface change does.
4. **A node program may decline checkpoints.** Its description says so (`checkpoints: false`); the run goes on, its checkpoints carry no state for that node, and continuing, forking or extending from them is refused, naming the node, in the Run dialog before the run as well as at the attempt. The same answer for an FMU that cannot save its state, whose behaviour today is to be checked in stage 1.
5. **Stop reaches the whole process tree.** Provider workers start in a process group of their own (a job object on Windows), and ending a worker ends its group; the engine ends its workers when it is asked to stop, before the app's `SIGTERM`, and a test holds that a program's own child process is gone after Stop and after Cancel.
6. **Plugins in results.** A run's result names each plugin, its version and the SHA-256 of the program it ran, and Run details shows them.
7. **Suites,** as [Launcher add-ons](launcherAddons.md#part-3-package-suites), part 3, designs them: a launcher and its plugin installed, enabled and versioned as one.
8. **Importers that use their suite's plugin.** An importer may build a model, or a component, whose nodes reference its own suite's plugin at its own version, and nothing else outside equations; the launcher offers Save as component for what it built.

In the two packages, each in its own repository:

9. **The OpenFOAM package couples through `externalCoupled`** (option A): a run folder per run, one window per global step with a fixed time step, uniform inputs on patch groups, outputs as area-weighted averages, totals and extremes, the solver in its own process group, checkpoints declined, the log kept and its last lines shown on a crash.
10. **The OpenMC package runs `openmc.lib` in-process**, on a clock of its own, with each tally's standard deviation as an output, under-relaxation, checks of the interpreter and the nuclear data in the launcher, one node per model, and honest checkpoints.
11. **Each launcher checks before it builds**, saying in plain words what stops a case: no OpenFOAM or OpenMC found, a case with an adjustable time step, a global step that is not a whole number of time steps, a patch with no chosen field, data without the temperatures needed.

## Stages

Stage 0 needs nothing from Konjugate; stages 1 and 2 stand alone; 3 and 4 need 1, 2 and the parts of 7 and 8 they use; 5 can come at any point after 1.

0. **The spike.** Inline Python node programs, with the case folder written into the source and a placeholder checkpoint, on a Linux computer with OpenFOAM and OpenMC: a heated-channel case coupled to a small loop through `externalCoupled`, and an OpenMC pin cell feeding a coolant loop. It settles which OpenFOAM releases have the function object and how a pause holds up against `timeOut`, the cost of a window, whether OpenMC repeats a calculation exactly, and whether explicit coupling holds on both. What it finds may change this proposal before anything is built.
1. **Plugin node programs with settings.** Recommendations 1, 2 and 3. Tests: a plugin node program resolved, run and its result equal to the same program inline, bit for bit; settings reaching `describe()` and `initialize()`; ports following settings; a folder setting found after the project and its folder move; a missing folder refused before the run; a project with plugin node settings saved, opened and saved again unchanged (round trip).
2. **Checkpoints that may be declined, and Stop.** Recommendations 4 and 5. Tests: a declining program runs to the end, and a continuation from its result is refused naming the node; a program that starts a child process (a sleeping one, in the tests) leaves nothing running after Stop, after Cancel and after the engine is killed; on all three desktop platforms.
3. **The OpenMC package**, with recommendations 7 and 8 as it needs them. Recommendations 10 and 11. Tests in its repository: the program against a stand-in for `openmc.lib` in CI; against OpenMC itself on a computer that has it, a pin cell's power within its standard deviation of a direct OpenMC run.
4. **The OpenFOAM package.** Recommendations 9 and 11. Tests in its repository: the program against a stand-in that speaks the `externalCoupled` files and lock in CI; against OpenFOAM itself on Linux, a heated channel's outlet temperature against the same case run alone with the same inlet history.
5. **Provenance.** Recommendation 6. Tests: a run with a plugin node records the plugin, its version and the program's hash, and a run without one records none.

## As built

### Stage 0: the spike (28 December 2026)

Inline Python version 1 node programs, run by the engine as a node's `implementation`, with the case or model folder written into the source and a placeholder checkpoint; OpenMC 0.16.0 with ENDF/B-VIII.0 on the Mac (arm64), OpenCFD's OpenFOAM v2512 from its apt repository on Ubuntu 26.04 (arm64, 4 cores) with the engine of 23 December.

OpenMC:

- `openmc.lib` runs in the node program's own worker: `init()` in `initialize()`, `finalize()` in `shutdown()`, a calculation per tick with the latest temperature set through `cells[...].set_temperature()`, and the outputs held between ticks as set values. A node reading another node's state through its binding (`kind: "state"` with that node's `nodeId`) gets it from the step's snapshot, as designed.
- A calculation of a UO2 pin cell (30 batches of 5,000 particles) takes about 6 s on one thread and 1.5 s on four; loading the nuclear data at temperatures for interpolation takes 40 to 60 s at the start of a run, once.
- With `hard_reset()` before each calculation, the same seed, particle count and inputs give the same k-effective and tallies bit for bit on one thread; on four threads they differ in the 14th digit from one repeat to the next (the order of summation). A continuation from a checkpoint holding the held outputs, the next tick's time and the count of calculations matched an uninterrupted run bit for bit on one thread. So recommendation 10's honest checkpoints hold, exactly on one thread and to rounding on more; the package says which.
- A fixed seed is correlated sampling: k-effective at 900 K and 1200 K differed by 0.0100 (about 3.3 pcm/K) smoothly, though each had a standard deviation of 0.003. The package keeps the seed fixed by default, which damps the noise in a feedback loop that the proposal feared, and says that the noise between calculations then understates the true uncertainty.

OpenFOAM:

- OpenCFD's v2512 has the `externalCoupled` function object (its tutorials `externalCoupledSquareBendLiq` and `externalCoupledHeater` use it); whether the Foundation's releases can serve (open question 1) is left open, and the package supports OpenCFD's releases.
- The protocol as it runs: the external program writes `<patchGroup>/<field>.in` (for a `mixed` patch, a reference value, gradient and value fraction per face) and creates `OpenFOAM.lock` containing `status=openfoam`; OpenFOAM reads them, advances `calcFrequency` time steps, writes `<field>.out` (for temperature: area, a temperature, heat flux and heat transfer coefficient per face), removes the lock and waits. With `initByExternal`, the first handback comes at time 0 with no `.out`.
- **Every window costs at least one second.** OpenFOAM removes the lock, finds it absent at once (it has just removed it) and sleeps `waitInterval`, which is a whole number of seconds with a floor of 1 (`externalFileCoupler.C`). A 1,800-cell case took 1.0 to 1.1 s a window, all of it that sleep. The launcher says so and shows the cost with the window; the lever is more time steps per window (`calcFrequency`), not a faster external side.
- **A pause longer than `timeOut` kills the solver**, with "Wait time exceeded timeout": the plugin writes `timeOut 0`, which OpenFOAM reads as no limit, and watches for its own parent instead.
- **Stopping:** `action=writeNow` (or `noWriteNow`) in the lock ends the run only after one more time step and one more handback; answering that handback with the same action ends it with exit 0 within about a second, its fields written. `status=done` ends the coupling but not the solver, which runs on to its end time. A plugin that does neither leaves OpenFOAM waiting until it times out.
- Coupled through Konjugate to a lumped wall, one window per global step of 0.01 s (5 time steps), the run went to its end with nothing left running. The case's first window carries its start-up transient (a heat flow of -57 kW whatever wall temperature was written), and a wall light enough that window times hA over its heat capacity exceeded 2 (0.3 J/K) jumped by about 1,900 K and stopped OpenFOAM on a floating-point trap; at 30 J/K the same kick settled. Both are what the launcher must say about explicit coupling. A crash's last log lines were a stack trace: the plugin shows OpenFOAM's `FOAM FATAL` message instead.
- The `.out` file's second column for temperature, which OpenFOAM heads `Tfluid`, moved in steps (300 K, then 320 K) rather than with the wall's heating; what it is will be read from the source in stage 4 before it is offered as an output.

### Stage 1: plugin node programs with settings (28 December 2026)

Recommendations 1, 2 and 3 are built as written. A plugin's contribution of `providerKind: "computationalNode"` declares its settings (text, number, choice, file, folder), checked when the plugin is installed; a node's `implementation` of `kind: "plugin"` names it, pinned to the plugin's version, with its settings' values, and is resolved before validation and runs as the older format ([Plugin development](../pluginDevelopment.md#computational-node-provider)). The engine gives each node's settings to its program in Python (`konjugate.program_settings()`, `context.settings`) and C++ (`programSettings()`, `InitializationContext::settings`, through two optional entry points of the in-process node ABI), each distinct set in a worker or library object of its own; the handshake now carries the ports' names and units, and `describeNodeProgram` answers them for the settings given ([Engine command line](../engineCli.md)). The node's card has Program › Plugin program, the settings' fields, Choose… for a file or folder (kept as a linked document is), and the node wired to the described ports as an FMU's node is, asking before a change of settings takes away a port the node uses.

Tests: `tests/engine/nodeProgramSettings.mjs` (settings through `describe()` and `initialize()` in Python and C++, ports following them, a plugin's Python and C++ programs resolved from an installed plugin, a folder found from the project's folder after the absolute path went away, and the results equal to the same programs inline, every sample bit for bit); `tests/pluginResolver.test.mjs` (defaults, a folder found relative first and absolute second, a missing folder and a required setting refused naming the node, a node provider only for a node); the desktop scenario "a plugin's node program" (installed from a .kjp, chosen on a node's card, a folder chosen, ports following a count, Cancel keeping settings that would drop used outputs, a run reading its folder, a project naming a plugin not installed kept as written); and `tests/fixtures/pluginNode/pluginNodeSettings.kjt` in the round trip of every project file.

What building it found, each fixed with it: a C++ program given by its file's path (as the resolver gives every plugin program) was compiled as if the path were its source, so no C++ plugin program could have built; a Python program could not import a module beside it in its plugin, since its folder was not searched; a plugin not installed was said as a file not found (`ENOENT` on its manifest), for relationships as well as nodes, and is now "is not installed", as the web edition says it; and a model whose validation ended in such an error never counted as validated to anything waiting for it (`validationSettled` in the renderer), so a window holding one could not be closed by the test driver.

### Stage 2: checkpoints that may be declined, and Stop (28 December 2026)

Recommendations 4 and 5 are built as written. A node program declines checkpoints in its description (`checkpoints=False` in Python, `description.checkpoints = false` in C++, carried in the handshake's ports as `"checkpoints":false` only when declined, so every other program answers as before); the engine asks it for no state, its checkpoints keep none, and a run started from one is refused with `nodeProgramNoCheckpoints`, naming the node, wherever it starts from a checkpoint (Continue, a fork, an extension, a restore within a run). The Run dialog says the same when Continue or a fork opens it, naming every such node, and refuses Start while it stands; an agent's fork is refused before it starts. An imported FMU that cannot get, set and serialize its state now declines the same way: before, it reached `fmi2GetFMUstate` at the first checkpoint, which every run takes, and stopped there. Its generated program gains one argument only when it declines, so the program, and the build cache keyed by it, is unchanged for every FMU that can save its state.

Each program's worker is started as the leader of a process group of its own on macOS and Linux and in a job object of its own on Windows (started suspended, put in the job, then resumed, so nothing it starts escapes it). Ending a worker ends its group or job: it is given 200 ms to leave after its input closes, is not reaped until its group has been sent `SIGKILL` (so the group's id cannot have passed to another), and on Windows its job is ended. The engine keeps its live groups where a signal handler can read them and ends them all when it leaves at once (`exitImmediately`) and when it is sent `SIGTERM`, `SIGINT` or `SIGHUP` (unless started ignoring it), then stops as the signal asks. A Python worker whose engine was killed outright reads the end of its input and sends its own group `SIGTERM` as it leaves; on Windows the jobs close with the engine. A C++ node program runs inside the engine, so what it starts is its own to end, in `shutdown()`; the app does not stop the engine's whole process group, since a run engine detached from the app's terminal would outlive a person's Ctrl-C there.

Building it found that a version 1 node program had no owner name in the execution plan (only a version 2 program's memory needed one), so the refusal first named no node; every node program is now named.

Tests: `tests/engine/programProcessTree.mjs` (a declining program runs to its end, its checkpoints keep no state for it and a run from one is refused naming its node; a program that starts a sleeping Python leaves nothing running after its run ends, after the engine's `SIGTERM` and `SIGKILL`, and after the app's Stop and Cancel through `startEngineRun`; on every platform CI runs the engine's checks on); `tests/fmiResolver.test.mjs` (an FMU that cannot save its state declines in its program, one that can is generated as before). Against the released engine the same program left its sleeping child running.

### Stage 5: plugins in results (28 December 2026)

Recommendation 6 is built as written. When a run starts, the engine reads, from the resolved model it is given, every program a plugin gives (a node's, a term's, a relationship's, a relationship array's; a plugin reference keeps its `pluginId`, `pluginVersion` and `providerId` beside its program's path when resolved) and the SHA-256 of each program's file as it is about to run it, and writes them into the result's metadata as `plugins`, one entry per distinct program with what ran it ([Result file format](../resultFileFormat.md)); a run that runs none writes what it always wrote. The run's execution summary lists them under Plugin programs it ran: the plugin and its version, the program by the name the installed plugin gives it, what ran it, and the hash in full. The hash is of the program's entry file, as the recommendation says, so a result tells which program ran even when that file was changed after the plugin was installed; modules the program imports from beside it are not in the hash, and a change to one after installation is not seen in the result.

Building it found that the execution summary named nodes from a field the canvas's nodes do not have (`name`, where they keep `title`), so every node it named (those stepped on their own, those holding terms) came out as "Node 7"; it now names them, as it does the plugins' programs. It also found that a C++ plugin program's file was opened with a narrow path, which Windows reads in the system's code page, so a plugin under a user folder with a name outside it could not have been built; it is now opened as UTF-8, as the FMU loader does.

Tests: `tests/engine/nodeProgramSettings.mjs` (a run of a plugin's Python and C++ programs records both, each with the SHA-256 of its file and its node; the same programs inline record none; two nodes running one program are one entry used by both, and a switched-off node is not named); the desktop scenarios "a plugin's node program" (its run details name the program by its plugin's name for it, the node and the hash of its file) and "the Run dialog's Method runs Runge–Kutta 4" (a run with no plugin program lists none).

### Recommendations 7 and 8: suites, and importers that use their suite's plugin (28 December 2026)

Recommendation 7 builds part 3 of [Launcher add-ons](launcherAddons.md#part-3-package-suites): a suite is one `.kjp` with `"packageType": "suite"`, its plugin in `plugin/` and its launcher in `addon/`, each half checked as it would be alone, both with the suite's id and version, the add-on half a launcher (`src/packageInspection.mjs`). It is a `.kjp` rather than a new extension, since it carries native code and a new extension would need registering in every installer format. Lockstep is by construction: the halves cannot have versions of their own, so the add-on states no plugin version, where part 3 has it declare one. Installing writes each half as the ordinary plugin or add-on the resolver and the add-on host already load, its `package.json` naming its suite, and the suite's own files (its `package.json`, its signature, a licence) under `suites/`, all three put in place or none (`src/packageArchive.mjs`). A half cannot be installed over or removed alone; Extensions lists the suite once, under Add-ons and Plugins, with one switch (which sets the suite's key and both halves') and one Uninstall; the review names both halves and lists their permissions together; and the host refuses to open the launcher unless its plugin, at the suite's version, is installed, switched on and compatible, naming why. Registry entries take `"packageType": "suite"`, the update check and installs from the registry need nothing else, signatures cover the archive as before, and the web edition refuses a suite, saying its plugin needs the desktop app.

Recommendation 8: an importer's model (and every component it holds) may run its own suite's plugin at the suite's version and nothing else besides equations; any other program, plugin or version is refused when the importer returns, naming the part (`importedProgramProblem` in `src/launcherImport.mjs`, on the desktop and in the web edition, where no launcher is in a suite). The question this proposal left open is settled: an importer's `component` block was already kept, since the host carries the importer's document as it is into Open in canvas and its runs. A new launcher permission, `component.save`, gives the window `saveComponent()`, which writes the imported model, refusing one without ports, as a component file the person chooses (`launcherSaveComponent` in `src/launcherHost.mjs`; downloaded in the web edition); the component's file name is its block's name.

Tests: `tests/packageArchive.test.mjs` (a suite's halves judged as alone, each refusal; install as three folders, listed once with both halves' permissions, a half refused alone, an update replacing all three, one uninstall; the launcher's plugin check; signing and the higher API version of the two halves; a registry entry of type suite), `tests/registryClient.test.mjs` (a suite installed from a registry entry), `tests/webPackageStore.test.mjs`, `tests/launcherHost.test.mjs` (the importer rule for a suite's plugin, another version, another plugin, a Python program, a launcher not in a suite, a program inside a held component; Save as component's file name), `tests/launcherHandlers.test.mjs` (a suite's launcher building on its plugin and saving the component, refused without ports and without the permission), `tests/webLauncher.test.mjs`, and the desktop scenario "a suite installs as one package naming both its halves, switches and goes as one, and its launcher opens only with its plugin on".

### Folder roles for the suites' importers (28 December 2026)

A case or a model is a folder, so an importer file role may now be one (`"folder": true`, `requires: ["folderInputs"]`, [Add-on development](../addonDevelopment.md)): the person chooses the folder, and the importer is given the files in it that the role's `include` patterns match (an OpenMC model's `*.xml`, an OpenFOAM case's `system/*` and `constant/*` dictionaries, never its results), each carrying the folder's path, which the importer writes into the plugin node's folder setting. At most 400 files and 64 MB are read; a folder with none of the files is refused, naming the patterns. The validation is `validateLauncherManifest` in `src/addonHost.mjs`, the matcher `folderPathMatcher` in `src/launcherImport.mjs` and the reading `readFolderRole` in `src/launcherHost.mjs`; a folder sample in the package is checked at install (`src/packageInspection.mjs`). The web edition does not offer `folderInputs`, so it refuses such a launcher, as it does a suite. Tests: `tests/launcherHost.test.mjs` (validation, the matcher, the session keeping the folder), `tests/launcherHandlers.test.mjs` (a chosen folder read by its patterns and given to the importer, Reload, a folder with nothing or too much refused, Clear, a sample folder) and `tests/packageArchive.test.mjs` (a folder sample at install).

## Open questions

1. Whether the OpenFOAM Foundation's releases, which have the `externalCoupledMixed` boundary condition, offer what the function object does, or the package supports OpenCFD's releases only (stage 0).
2. Where a run folder lives: beside the project, in Konjugate's data folder, or where the researcher says; and when it is removed.
3. Whether the launchers need a live view of their own (the solver's residuals as it runs), which a launcher cannot have today, or the canvas's live plots and the kept log are enough.
4. Whether a plugin should be able to name the Python it needs, rather than every Python program using the one machine-wide choice.

## Not in this proposal

Coupling fields through Konjugate; repeating a step for strong coupling; preCICE (kept open as option B); real-time CFD and reduced models; solvers on another computer; OpenFOAM on Windows and macOS; restarting OpenFOAM from its time folders for a fork; non-uniform inputs on a patch; more than one OpenMC node in a model.

## Sources

- [OpenFOAM: externalCoupled function object](https://doc.openfoam.com/2212/tools/post-processing/function-objects/field/externalCoupled), and its [API header](https://api.openfoam.com/2412/externalCoupled_8H_source.html)
- [OpenFOAM Foundation: externalCoupledMixed boundary condition](https://cpp.openfoam.org/v12/externalCoupledMixedFvPatchField_8H_source.html)
- [OpenMC: openmc.lib](https://docs.openmc.org/en/stable/pythonapi/capi.html), [quick install guide](https://docs.openmc.org/en/stable/quickinstall.html) and [licence](https://github.com/openmc-dev/openmc/blob/develop/LICENSE)
- [preCICE: licence](https://precice.org/fundamentals-license) and [OpenFOAM adapter support](https://precice.org/adapter-openfoam-support)
