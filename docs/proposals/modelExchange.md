---
type: Proposal
title: FMI Model Exchange
description: "Importing an FMI 2.0 or 3.0 Model Exchange FMU as a node whose equations Konjugate integrates -- its continuous states as the node's Rate states, its derivatives evaluated at every stage without advancing it, its event indicators handed to Konjugate's event location, its events and state jumps applied at the instant through the reset machinery resetAtEvent built, its directional derivatives in the stiff methods' Jacobian, its FMU state in checkpoints, SSP's Model Exchange components run instead of kept as placeholders -- and exporting a Konjugate model as a Model Exchange FMU whose derivatives are the engine's own right-hand side, Updates kept on the global step as time events and resets as event updates; verification against FMPy, a round trip, validators and the benchmark suite; a staged plan, risks, and open questions with recommendations. Revised 29 December 2026 against master at 7dc7d4c2."
tags: [proposals, fmi, fmu, ssp, import, export, integrators, events, engine]
status: draft
implementation: none
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# FMI Model Exchange

**Status: proposed 26 November 2026 and set aside before it was committed; revised 29 December 2026 against master at `7dc7d4c2`, and its five open questions decided the same day as recommended. Stage 1 (continuous import) is built (`f032fb24`); stage 2 (events, with jumps) is built as below, with these deviations from the text: an input event under Euler, node by node, is a discrete input or parameter that changed (an input reading a Rate state changes at every substep and is not an event there), and under the whole-model methods the instant that takes inputs changed at a global step opens the next step, so a sample at a global step's end shows what was taken at the step's start; an FMU's states are read back after every event, since OpenModelica's `reinit` changes them without setting `valuesOfContinuousStatesChanged`; an FMU's own indicators are latched as they read after its update, so a ball rising from the floor it was put on is no event of its own, while an indicator that changes again (OpenModelica's relation $h \le 0$) is one, as CVODE sees it; BDF with no state to integrate takes the FMUs' time events at their instants. Stage 3 (SSP and source builds) is built, with these deviations: the Model Exchange identifier and `<ModelExchange><SourceFiles>` live in `src/fmuBuildInformation.mjs` and `src/fmuBuilds.mjs` (`src/fmuSourceBuild.mjs` needed no change), and a build is made for the interface the node runs and kept per modelIdentifier, so an FMU whose interfaces name different identifiers keeps both; a component asking for Model Exchange whose FMU does not offer it becomes a placeholder (`noModelExchange`), one asking for Scheduled Execution stays one, and an FMU offering only Model Exchange with neither binaries nor sources is refused as unreadable, as a Co-Simulation one is; the declared Rate or Update kinds of a Model Exchange node's outputs were fixed (they are Rates, as the engine reads an output worked out at the stages), which stage 1 left wrong for a model that says kinds, such as an SSP with root ports; OpenModelica 1.28's `sundials_util.c` joined the CVODE files its recipe leaves out; and OMSimulator's CVODE fails on the Reference FMUs at a relative tolerance of 1e-6 or tighter, so its comparison is at 1e-5 and the exact one is Euler, bit for bit. The rest is design. The user's decisions on the first version are carried forward ([Decisions already made](#decisions-already-made)): Model Exchange export is offered after all, in Format entries of its own, Co-Simulation staying the default; FMI 1.0 and Scheduled Execution stay out; and FMU outputs that depend instantly on their inputs, connected in a ring, are refused by name, since [Algebraic constraints](algebraicConstraints.md) is deferred and not scheduled. It builds on [Integrators](integrators.md) (whole-model methods, event location, exact Jacobians, checkpoints with solver state), [Resets at events](resetAtEvent.md) (built since the first version: the instant, rounds, crossings, kicks, Euler at substep ends), [Program SDK version 2](programSdkV2.md), [Rates and updates](ratesAndUpdates.md), [The FMU round trip](fmuImportWorkflow.md), [SSP](ssp.md), [Building an FMU from its sources](sourceFmuImport.md) and today's Co-Simulation import and export ([Code export](../codeExport.md)). The [open questions](#open-questions) each carry a recommendation.**

## What changed since the first version

The first version was written before most of the FMI and event work it leans on existed. Read against master now:

- **State jumps no longer wait on anything.** [Resets at events](resetAtEvent.md) is accepted and its stages 1 to 3 are built: the instant ("The instant", steps 1 to 6), rounds and the cascade limit, crossings, additive kicks, Euler at substep ends, and the whole-model hook `events.reset(time, states)` (`engine/include/konjugate/integrators/events.hpp`, `resetAtEvent`, beside `acceptedStep`), with the shared logic in `engine/include/konjugate/integrators/resets.hpp`. The first version's stage 3 ("build the jump hook as resetAtEvent's first slice") and its open question 2 are moot: an FMU's jump uses the hook that exists, and events with and without jumps become one stage.
- **The FMU workflow is built** ([The FMU round trip](fmuImportWorkflow.md), all nine stages): Add › FMU… and canvas drop (`packageAddFmu`, `src/main.mjs:3042`), the node built from the FMU, its card's About this FMU naming the interface ("FMI {version} Co-Simulation", `nodeProgram.about.kind`), FMUs kept in the project (container version 2, `requires: ["fmuAttachments"]`), Jacobi coupling with its one-step delay stated, Try it as a node and Compare with original (`src/fmuComparison.mjs`). The first version's card and entry-point design is replaced by "add the interface choice to what exists".
- **The stage-1 work-in-progress patch** (`modelExchange-stage1-wip-konjugate-61.patch`, set aside with the first version) contains no Model Exchange code. It added an Import FMU button and `fmuImport` handler, `findInstalledFmu`, `fmuNodePlan` and unit reading from `<TypeDefinitions>`. All of it is obsolete: Add › FMU…, `installOrReuseFmu` (`src/fmuPackage.mjs:272`), the node built from the FMU and units (`parseUnitDefinitions`, `variableDetails` in `src/fmiModelDescription.mjs`) were built in other forms. Nothing in it should be applied.
- **Once-per-process and execution-tool checks exist** for Co-Simulation (`src/fmiResolver.mjs:521-543`, `:303`; `src/main.mjs:3078`). The first version said they were missing. Model Exchange reads the same flags from its own element.
- **The full FMI headers are in the repository.** Source FMU import brought the standard's own FMI 2.0.4 and 3.0 headers to `engine/include/fmiStandard/`, which declare every Model Exchange type. The import driver still includes the Co-Simulation-only subset (`engine/include/fmi2/`, `engine/include/fmi3/`, which say "no Model Exchange" in their header comment; included from `engine/include/konjugate/fmiDynamicLoad.hpp:5-6`). The plan switches the driver to `fmiStandard` instead of adding typedefs to the subset.
- **SSP import and export are built** ([SSP](ssp.md), stages 0 to 4). An SSP component that asks for `implementation="ModelExchange"` or `"ScheduledExecution"`, or whose FMU offers only Model Exchange, becomes a placeholder component (`src/sspImport.mjs:168`, `:632-640`, `:648-650`, `:1503`; `src/main.mjs:3230-3236`); SSP export writes every FMU node as `implementation="CoSimulation"` (`src/sspExport.mjs:891`, `:918`), and its "same numbers" promise rests on Konjugate's Jacobi coupling. Both are new dependencies of this proposal.
- **FMU export runs every method.** FMU export now steps Runge–Kutta 4, Adaptive and Stiff inside `fmi2DoStep`/`fmi3DoStep` (`cppExplicitFmuPieces`, `src/codeExport.mjs:3759`; `cppStiffFmuPieces`, `:3601`), but refuses resets under a whole-model method (`codeExport.resets`, `src/codeExport.mjs:1388`; relationship resets at `:1193`, `:1583`). Model Exchange export reuses the same stage code and can carry resets, which map directly onto event mode.
- **The FMI tools listing is live.** [modelica/fmi-standard.org#947](https://github.com/modelica/fmi-standard.org/pull/947) was merged on 25 November 2026, listing Konjugate with `"fmuImport": ["CS"]` and `"fmuExport": ["CS"]`, FMI 2.0 and 3.0. Changing it now takes a new pull request.
- **Project requirements are a module.** `requires` names are listed in `src/projectRequirements.mjs:10` and checked by the engine (`engine/src/projectContainer.cpp:342-349`, `checkRequiredFeatures` in `engine/src/wholeModelIntegration.cpp`), as [Larger projects](largerProjects.md) recommendation 4 set out. A new `fmiModelExchange` name joins that list.
- **Line references** in the first version had all moved: `ProviderEvaluator::declaredPure` is now `engine/include/executionPlan.hpp:431` and `suppliesJacobian` `:463`; the stepped-node rule `engine/src/wholeModelIntegration.cpp:441-451`; the ME refusal `src/fmiModelDescription.mjs:67-71` (thrown at `:180` and `:257`); the export glue's refusals `engine/src/fmiGlue.cpp:84` and `engine/src/fmi3Glue.cpp:129-133`, `:404-414`; "Model Exchange is deliberately not offered" `docs/codeExport.md:108`; the driver classes `engine/include/konjugate/fmiImportedNode.hpp:183` (base), `:361` (FMI 2.0), `:499` (FMI 3.0); `LoadedLibrary` `engine/include/konjugate/fmiDynamicLoad.hpp:30`; the export pieces `cppStageLambdas` `src/codeExport.mjs:3127`, `stageReadsOf` `:3185`, `cppExactJacobianLines` `:3372`, `cppSwitchingLines` `:3498`; the FMU-node refusal is `refuseFmuNodes` (`src/codeExport.mjs:2586`, called from `src/fmiCodeGen.mjs:391`).
- **The engine is built by Zig** ([Zig engine](zigEngine.md)), and so is the generated FMU driver, as every in-process C++ provider is. Nothing in this design depends on the compiler; the bit-level comparisons below are made with the shipped toolchain.

## The problem, and why now

Konjugate runs FMUs only in Co-Simulation, both ways, FMI 2.0 and 3.0. An FMU that offers only Model Exchange is refused when it is added: "This FMU offers only Model Exchange. Konjugate runs FMUs in Co-Simulation, where the FMU integrates its own equations, so it cannot run this one." (`fmiModelDescription.modelExchangeOnly`, `src/fmiModelDescription.mjs:67-71`). The parser already records whether an FMU also offers Model Exchange (`modelExchange`, `:230` and `:308`), but nothing reads it.

Four things make this worth doing now:

- **Refused FMUs and placeholders.** Many FMUs in the wild, above all those Modelica tools export for use inside another solver, are Model Exchange only. Add › FMU… refuses them, and SSP import turns them into placeholders that can only be replaced by hand. The public listing says `"fmuImport": ["CS"]`.
- **The solvers exist.** Konjugate has Runge–Kutta 4, Adaptive (Dormand–Prince 5(4), Tsit5), Stiff (Rodas4, Rodas5P, BDF), event location on every whole-model method, resets at located instants, and exact Jacobians ([Integrators](integrators.md), [Resets at events](resetAtEvent.md)). Model Exchange is the interface made for that: the FMU gives $\dot x = f(t, x, u)$, event indicators and directional derivatives, and the importer integrates.
- **A Co-Simulation FMU is the weakest coupling in a whole-model run.** It can only be told to step, so under every whole-model method it is stepped on its own, "coupled to the rest at first order" (`engine/src/wholeModelIntegration.cpp:441-451`; [Integrators, Nodes that cannot take stages](integrators.md#nodes-that-cannot-take-stages-fmus-and-stateful-node-providers), which already notes "An FMU imported for Model Exchange could take part in stages"). Its outputs reach other nodes a step late (Jacobi, stated in the app and in [SSP](ssp.md)). The same FMU imported for Model Exchange takes every stage.
- **Export now has a natural shape for events.** Whole-model FMU export refuses resets because a host cannot see an instant inside `fmi2DoStep`. Model Exchange hands the host the indicators and the event update, so a model with resets can be exported where today it cannot.

## Decisions already made

These were decided on the first version and stand, except where noted.

1. **Import first, then export.** (Accepted.)
2. **An imported Model Exchange FMU is a node whose continuous states are Rate states Konjugate integrates**, evaluated at stage values without advancing it, its indicators joining event location. (Accepted.)
3. **Co-Simulation stays the default** for an FMU that offers both, and for every saved file; Model Exchange is chosen on the node and suggested where it helps (first version's question 1, (a); accepted).
4. **The engine gains a generic node interface with events, not FMI knowledge.** FMI code stays in the driver header. (Accepted.)
5. **Model Exchange export is offered**, in separate Format entries, "FMU (FMI 2.0 Model Exchange)" and "FMU (FMI 3.0 Model Exchange)"; Co-Simulation stays the default and byte-for-byte unchanged (first version's question 8, (a); the user reversed "not offered"). One FMU carrying both interfaces stays a later option.
6. **Every method in stage 1**, Stiff by finite differences (question 3, (b); accepted). **Euler, node by node, takes part**, events at substep ends (question 6, (a); accepted, and now the same rule resets use).
7. **Updates in export are time events on the global step** (question 4, (a)); **programs in export**: pure evaluation and clocked memory, memory advanced once per accepted step refused by name (question 5, (a)). (Accepted.)
8. **FMI 2.0 and 3.0 together**, through the existing two-driver split (question 9, (a); accepted).
9. **Jumps at events** (question 2): the user had chosen to stop after stage 2 until reset-at-event was settled. It is settled and built, so this is **moot**: jumps are applied through resetAtEvent's hook in the events stage, and no stage waits.
10. **Algebraic loops** (new since the first version, the user's direction): FMU outputs that depend instantly on their inputs, connected in a ring, are refused by name in the first version. [Algebraic constraints](algebraicConstraints.md) is deferred and is not scheduled here.
11. **Out of scope**: FMI 1.0, FMI 3.0 Scheduled Execution, clocks, arrays, structural parameters that change the number of states, adjoint derivatives. FMUs on the web stay out ([Web edition](webEdition.md): FMU import is desktop-only).

## Import

### What the node is

```
            Konjugate's method (Euler node by node, RK4, Adaptive, Stiff)
  ┌───────────────────────────────────────────────────────────────────┐
  │ stage values x_s, t_s ──► setTime(t_s)                            │
  │ inputs u(x_s)         ──► set inputs                              │
  │                       ──► setContinuousStates(x_fmu)              │
  │                       ◄── getDerivatives ─► rates of Rate states  │
  │                       ◄── getEventIndicators ─► switching g = z   │
  │                       ◄── outputs (question 1)                    │
  │ accepted step         ──► completedIntegratorStep  (advance)      │
  │ event located / time  ──► enterEventMode, update loop, new x      │
  │   event / step event       (resetAtEvent's instant), relatch,     │
  │                            enterContinuousTimeMode                │
  └───────────────────────────────────────────────────────────────────┘
```

- **Continuous states become the node's Rate states.** Each FMI continuous state (FMI 2.0: a `Real` listed under `<ModelStructure><Derivatives>` through its derivative's `derivative` attribute; FMI 3.0: a `<ContinuousStateDerivative>`) becomes one Rate state of the node, named by the FMU variable, including states that are not outputs. The FMU owns them: their start values come from the FMU after initialization (`fmi2GetContinuousStates` / `fmi3GetContinuousStates`), and the node's states show them as set by the FMU, as the card already shows outputs ("Each of its outputs is a state of this node, set by the FMU", `cards.node.eachOfItsOutputs`). No other term and no reset may land on them, refused by name, as resetAtEvent already refuses resets on a node that owns its states ([Resets at events, Methods](resetAtEvent.md#methods), "Stepped nodes and held programs").
- **An output that is itself a continuous state** (the same value reference, as BouncingBall's `h` or VanDerPol's `x0`) is bound to that Rate state, so other nodes read it at stage values and the coupling is the method's, with no delay.
- **An output that is not a state** (Feedthrough's outputs, a Modelica model's derived quantities) is the open choice of [question 1](#open-questions): held as an Update, as every derived quantity in Konjugate is today, or worked out at every stage in the order its declared dependencies give, with a ring of such outputs refused by name (decision 10).
- **Inputs are set at every evaluation** from the stage's values, through the binding transforms the node already has (unit conversions, `src/fmiResolver.mjs`, `generateTransformWrapper`). An input that jumps at a global step (an Update replaced, a live parameter set, a schedule's corner, a reset of the state it reads) is a discontinuity: as FMPy does for its input events, the FMU enters event mode at that instant, takes the input and runs its update loop, because a discrete input may change only in event mode.
- **Parameters** keep today's rules ([Code export, Importing an FMU](../codeExport.md), "As the standard orders it"): fixed ones set once in initialization mode, tunable ones in event mode when they change, a change of a fixed one stopping the run in words, as `fmiImportedNode.hpp` already does.

### Evaluating without advancing

Both standards let the importer set time, inputs and continuous states and read derivatives, indicators and outputs as often as it likes in continuous-time mode; the FMU may only cache in between. That is version 2's `evaluate()` contract, so the node answers **pure** to the planner (`ProviderEvaluator::declaredPure`, `engine/include/executionPlan.hpp:431`) and is not classed stepped (`engine/src/wholeModelIntegration.cpp:441-451`). It takes every stage of Runge–Kutta 4, Adaptive and Stiff, every retaken step of event location and every rejected step, with no rollback. Only three things change the FMU: an accepted step (`completedIntegratorStep`), an event, and a checkpoint restore.

**Per method:**

- **Euler, node by node.** At each substep start the FMU is evaluated against the snapshot, $x \mathrel{+}= h\,\dot x$, and `completedIntegratorStep` is called. Its indicators are read at the substep's end, and a sign change is handled there, up to a substep late, exactly as resets are applied under Euler ([Resets at events, Methods](resetAtEvent.md#methods)) and as FMPy's `ForwardEuler` handles events (`fmpy/simulation.py`, class `ForwardEuler`, in FMPy 0.3.21: step, then compare indicators). The run's summary names it in the line resets already have ("applied at substep ends, up to 1 ms late; under Runge–Kutta 4, Adaptive or Stiff they are located exactly"), with **Use Runge–Kutta 4** one click away. Semi-implicit and Verlet do not apply to an FMU's states, which have no position/speed split Konjugate can see; such a node is explicit. Under Euler every node reads other nodes from the snapshot, so the coupling delay stays; only the whole-model methods remove it.
- **Runge–Kutta 4, Adaptive, Stiff.** The node joins the stage machinery like a node of equations: one `setTime` / set inputs / `setContinuousStates` / `getDerivatives` per stage, in plan order, so every backend gives the same bits. As built (stage 1) the calls may come from the engine's pool threads, one call at a time per loaded library: FMI forbids concurrent calls on one instance, not calls from different threads, so this is allowed. `completedIntegratorStep` is called once per **accepted** step, through `acceptedStep` (`events.hpp`), the hook version 2's `advance()` uses.

### Events

```
 continuous-time mode ──(z crosses 0, located)──► step retaken to t*
        ▲                                               │
        │                       resetAtEvent's instant: │
        │                       step accepted, advance()│
        │                                   enterEventMode
        │                     ┌─ update loop: fmi2NewDiscreteStates /
        │                     │  fmi3UpdateDiscreteStates until no more needed
        │                     │   · valuesOfContinuousStatesChanged → x jumps
        │                     │   · nextEventTime → a breakpoint
        │                     │   · terminateSimulation → node frozen
        └── enterContinuousTimeMode ◄─┘  every condition read again, fresh derivative
```

- **State events.** Each event indicator $z_j$ becomes one switching function of the event plan (`EventPlan`, `engine/include/eventLocation.hpp:83`, compiled in `compileEventPlan`), $g = z_j$ with the comparison `switchingGreater`: a state event is a change of $z_j$'s domain between $z_j > 0$ and $z_j \le 0$. The FMU freezes its relations in continuous-time mode as Konjugate latches its own conditions through a step, so the location already built (bisection on the dense output or the Hermite interpolant), arming, the chattering guard and simultaneous crossings in plan order apply unchanged. Indicators are read by setting the interpolated time and states and calling `getEventIndicators`. Their latches and armed flags go into `solver_state` as every switching function's do (`protocol/engineProtocol.proto:293`).
- **Time events.** `nextEventTime` is a breakpoint known in advance. Today breakpoints are computed per global step from schedules (`scheduleBreakpoints`, `engine/src/wholeModelIntegration.cpp:228`; passed to Adaptive and Stiff in `engine/src/simulationRunner.cpp` around `:4735-4739` and `:4814-4817`). The list gains each FMU's next event time, refreshed after each event; Runge–Kutta 4 cuts its step there as at a located event and returns to its grid.
- **Step events.** `completedIntegratorStep` asking for event mode starts the update loop at the accepted step's end. An FMU that says it needs no such call (FMI 2.0 `completedIntegratorStepNotNeeded="true"`; FMI 3.0 `needsCompletedIntegratorStep="false"`) is not called.
- **Jumps at the instant.** The update loop is run inside resetAtEvent's instant (steps 3 to 6): after the step ending at $t^*$ is accepted and `advance()` has run, each FMU with an event runs its update loop with its inputs at $t^{*-}$; when it sets `valuesOfContinuousStatesChanged`, its new continuous states are read and written into the state vector together with the resets that fire at that instant, through `events.reset(time, states)` (`events.hpp`, `resetAtEvent`). Every condition, the FMU's indicators included, is then read again, and the next step starts from $x(t^{*+})$ with a fresh derivative (Rodas4 recomputes its Jacobian, BDF restarts its table), as after any reset. A reset of Konjugate's that changes an FMU's input makes that FMU take an event in the next round of the same instant, under the rounds and cascade limit that exist ([Resets at events, Cascades](resetAtEvent.md#cascades)). Under Euler the jump is applied at the substep end, which a node may do to its own states.
- **Discrete states** live inside the FMU and change only in its update loop; Konjugate does not mirror them. They are carried by its FMU state (below). Konjugate's own Updates still change only at global steps.
- **The update loop at one instant** runs until the FMU reports no more needed (`newDiscreteStatesNeeded` / `discreteStatesNeedUpdate`), with a guard of 100 iterations that stops the run in words.
- **`terminateSimulation`** freezes the node: its rates are zero and its outputs hold from then on, and the engine's log says so, as Co-Simulation import does today (`docs/codeExport.md`, "Events and the end of a simulation").

### Jacobians for Stiff

The node supplies Jacobian columns through the interface version 2's `jacobian()` uses (`ProviderEvaluator::suppliesJacobian`, `engine/include/executionPlan.hpp:463`; assembled in `engine/src/jacobianAssembly.cpp`):

- **The structure** is the FMU's own: FMI 2.0's `<Derivatives>` `dependencies` and FMI 3.0's `<ContinuousStateDerivative dependencies=…>`. Missing dependencies mean a dense block over the FMU's states and inputs.
- **Exact columns from directional derivatives** when the FMU provides them (FMI 2.0 `providesDirectionalDerivative`, FMI 3.0 `providesDirectionalDerivatives`), seeded with the colouring `engine/include/konjugate/integrators/stiffSystem.hpp` already computes. Columns for an input bound to another node's Rate state go through the binding (and its transform). Inputs bound to Updates or parameters add no column.
- **Otherwise, coloured finite differences**, the fallback any term without derivatives gets today, so Stiff works on day one. The run configuration's `jacobian: "check"` compares the FMU's derivatives with differences (`engine/src/simulationRunner.cpp`, around `:1615-1628`).
- **Nominals.** Each FMU state's absolute tolerance is $\text{rtol} \cdot \text{nominal}$ (`fmi2GetNominalsOfContinuousStates` / `fmi3GetNominalsOfContinuousStates`), which is what FMPy gives CVODE (`fmpy/sundials/__init__.py`, lines 94-97 in 0.3.21), unless the person set the state's own absolute tolerance (`absoluteToleranceByState`). `nominalsOfContinuousStatesChanged` re-reads them at the event.
- **Tuning gradients, sensitivities and the stability analysis** take the same columns. Until directional derivatives are wired (stage 4), a gradient that needs an ME node is refused by name, as a stepped node is today (`tuning.gradientReason.stepped`).

### Checkpoints, rollback and the twin

A checkpoint is taken at a global step. The Rate states already hold the FMU's continuous states; what continuing to the bit also needs is its opaque internal state, so the node's checkpoint payload is the serialized FMU state, as Co-Simulation import already writes it (`checkpoint()` and `restore()`, `engine/include/konjugate/fmiImportedNode.hpp:250-280`; `captureState` at `:459` and `:605`). Restoring deserializes it, then sets time and continuous states from Konjugate's values, which are authoritative, and reads the indicators again without firing, as resetAtEvent's rule for a restored run. A live twin's restore with states replaced ([Live engine session](liveEngineSession.md), `Restore { time, stateOverrides }`) is an external event: the FMU enters event mode, takes the new states, runs its update loop and returns to continuous-time mode.

No rollback is needed for stages, rejected steps or retaken steps, because evaluating changes nothing. `completedIntegratorStep`'s `noSetFMUStatePriorToCurrentPoint` is passed true, except in a live session that keeps checkpoints to restore. An FMU without `canGetAndSetFMUstate` and `canSerializeFMUstate` runs, but checkpoints, continuation and restore are refused for the model by name, as they are for such a Co-Simulation FMU (`savesState` in the generated spec).

### Several instances

Two nodes may use one FMU, each its own instance from the one loaded library (`LoadedLibrary`, `engine/include/konjugate/fmiDynamicLoad.hpp:30`). `canBeInstantiatedOnlyOncePerProcess` and `needsExecutionTool` are read from the `<ModelExchange>` element and refused as the Co-Simulation checks already refuse them. As built (stage 1), instances may be called from the engine's pool threads, one call at a time per loaded library, which FMI allows (it forbids concurrent calls on one instance, not calls from different threads).

### FMI 2.0 and 3.0

The driver keeps today's split (`ImportedFmuBase`, `ImportedFmu2`, `ImportedFmu3` in `engine/include/konjugate/fmiImportedNode.hpp`; their API tables `Fmi2Api` and `Fmi3Api` in `fmiDynamicLoad.hpp:96` and `:149`). The Model Exchange driver is a second pair beside them, over the full headers in `engine/include/fmiStandard/`, so the Co-Simulation driver and its digests are untouched. The differences that matter:

| | FMI 2.0 | FMI 3.0 |
| --- | --- | --- |
| Instantiate | `fmi2Instantiate(..., fmi2ModelExchange, ...)` | `fmi3InstantiateModelExchange` |
| Binary name | `<ModelExchange modelIdentifier>`, which may differ from Co-Simulation's | the same rule |
| Derivatives | `fmi2GetDerivatives` | `fmi3GetContinuousStateDerivatives` |
| Update loop | `fmi2NewDiscreteStates(fmi2EventInfo*)` | `fmi3UpdateDiscreteStates(…six out-arguments)` |
| Indicator count | `numberOfEventIndicators` attribute | `<EventIndicator>` elements; `fmi3GetNumberOfEventIndicators` |
| Step-call flag | `completedIntegratorStepNotNeeded` | `needsCompletedIntegratorStep` |

The binary row is new: `src/fmiModelDescription.mjs` keeps only the Co-Simulation `modelIdentifier`, and the binary chosen (`src/fmiBinary.mjs`) and the one built from sources (`src/fmuSourceBuild.mjs:99`) are named by it. The parser gains a `modelExchange` object (identifier, capability flags, `<SourceFiles>` for FMI 2.0) beside `coSimulation`, and both modules take the identifier of the interface the node runs.

### Which interface, and the app

An FMU that offers both runs in Co-Simulation unless the node's implementation says `interface: "modelExchange"`. About this FMU names the interface ("FMI 3.0 Co-Simulation" today), and the card gains the choice in plain words: "Integrated by the FMU (Co-Simulation)" or "Integrated by Konjugate with the model (Model Exchange)". Under a whole-model method, the Run dialog's line for stepped nodes (`run.participation.stepped`) and the result's (`results.execution.stepped`) gain **Use Model Exchange** for an FMU that offers it. A Model Exchange-only FMU is added by Add › FMU… and canvas drop, and its card says the only way it runs; the refusal `fmiModelDescription.modelExchangeOnly` is retired for import and kept for what still cannot run it (the web). The Run dialog's step checks (`src/fmuSteps.mjs`) do not apply to an ME node, which has no communication step.

In the file, `interface: "modelExchange"` is written only when chosen, together with `requires: ["fmiModelExchange"]`, a new name in `src/projectRequirements.mjs` and the engine's known requirements; a Konjugate that knows `requires` but not this name refuses by name instead of running the FMU in Co-Simulation with different numbers. Absent means Co-Simulation, so every saved model runs to the bit as before.

**Engine shape.** The resolver turns an FMU into a generated `kind: "cpp"` version 1 node provider (`generateGlue`, `src/fmiResolver.mjs:237`; `resolveFmiSource`, `:284`) loaded in-process (`engine/src/providerInProcessNodeShim.cpp`). Model Exchange needs more than that shape: Rate states the node owns, switching functions, an event callback that may set its own states, breakpoints, Jacobian columns and opaque state. So the engine gains one internal, FMI-agnostic **node with events** interface, touching:

- `engine/include/konjugate/relationshipProvider.hpp` (beside `konjugate::sdk::v1::NodeProvider`, `:139`) for the C++ interface the driver implements, and `engine/include/konjugate/providerInProcessAbi.hpp` with `engine/src/providerInProcessNodeShim.cpp` for a POD table found by its own optional symbol, as `konjugate_in_process_node_initial_outputs_v1` and `konjugate_in_process_node_ports_v1` already are;
- `engine/include/executionPlan.hpp` (`ProviderEvaluator`: purity, owned Rate states, indicators, event update, next event time, Jacobian columns) and its implementation in `engine/src/providerRuntime.cpp`;
- `engine/src/wholeModelIntegration.cpp` (not stepped; owned states integrated) and `engine/include/eventLocation.hpp` / `engine/src/eventLocation.cpp` (indicators as switching functions);
- `engine/src/simulationRunner.cpp` (Euler's node path at substep ends, breakpoints, the instant's update, checkpoints) and `engine/src/jacobianAssembly.cpp`.

Version 2's declared crossings, left for later in [Program SDK version 2](programSdkV2.md), can use the same interface. The engine still has no FMI knowledge.

### SSP

Once ME import runs, SSP import stops making placeholders for Model Exchange:

- A component whose FMU offers only Model Exchange (`src/main.mjs:3230-3236`, `src/sspImport.mjs:648-650`) becomes an FMU node with `interface: "modelExchange"`.
- A component that asks for `implementation="ModelExchange"` (`src/sspImport.mjs:168`, `:632-640`, `:1503`) becomes one too, since that is what its author asked for. `ScheduledExecution` stays a placeholder.
- A placeholder already in a saved project (`sspOrigin.kind: "placeholder"`, reason `"modelExchangeOnly"` or `"implementation"`, [Project schema](../projectSchema.md)) is offered **Replace with its FMU** as now; its notice changes from "export a Co-Simulation FMU" to running the FMU it came from.
- SSP export writes an ME node with `implementation="ModelExchange"` ([question 3](#open-questions)), and the export's report says its "same numbers" promise, which rests on Jacobi coupling, does not cover those components.

### The web edition

Unchanged: the web edition has no FMUs (`src/webEngineAdapter.mjs:17-20`; [Web edition](webEdition.md) decided FMU import is desktop-only). A model with an ME FMU node opened on the web refuses to run and names the node, as with Co-Simulation.

## Export

### What the FMU is

```
 Host's solver ──setTime/setContinuousStates──► generated model (the engine's RHS)
               ◄──getDerivatives───────────────  stage code: every node, Updates held
               ◄──getEventIndicators───────────  switching functions g = a − b, crossings
               ──enterEventMode / update loop──► resets applied, Updates replaced
                                                 (time event every H), latches re-read
               ◄──getDirectionalDerivative─────  exact Jacobian (when every column is exact)
```

- **Continuous states are the model's integrated Rate states** (`WholeModelPlan::integrated`), each with its derivative variable and `<Derivatives>` / `<ContinuousStateDerivative>` dependencies from the Jacobian's structure (`stageReadsOf`, `src/codeExport.mjs:3185`).
- **Derivatives are the engine's right-hand side**: the stage evaluation whole-model FMU export already writes (`cppStageLambdas`, `src/codeExport.mjs:3127`, used by `cppExplicitFmuPieces` and `cppStiffFmuPieces`), reading every Update held since the last global step. Node-by-node structure (substeps, semi-implicit, Verlet) does not apply under a host's solver; the dialog says so and does not refuse.
- **Switching conditions and crossings are event indicators** (`cppSwitchingLines`, `src/codeExport.mjs:3498`). In continuous-time mode the equations read the latches; in event mode every latch is re-read, Konjugate's mode rule.
- **Resets are event updates.** A reset's condition is an indicator; at the event the FMU applies the resets that fire, in resetAtEvent's rounds, and sets `valuesOfContinuousStatesChanged`, with the code C++ export already writes for resets (`cppResetDeclarations`, `cppNodeResetPieces` and the lines after them in `src/codeExport.mjs`). This lifts, for Model Exchange, the refusal whole-model Co-Simulation export has (`codeExport.resets`, `:1388`) ([question 4](#open-questions)).
- **Updates are time events on the global step** (decision 7): `nextEventTime` $= t_n + H$; in event mode the update phase, with settling where asked, then the next. Schedules' corners are time events too.
- **Programs** (decision 7): version 2 `evaluate()` in `getDerivatives`; clocked memory at its ticks; memory advanced once per accepted step refused by name. Version 1 programs, Python programs and FMU nodes are refused as Co-Simulation export refuses them (`refuseFmuNodes`, `src/codeExport.mjs:2586`; `fmiExport.olderNodeProgramUnder` in `src/fmiCodeGen.mjs`).
- **Directional derivatives** from the exact Jacobian (`cppExactJacobianLines`, `src/codeExport.mjs:3372`); `providesDirectionalDerivative="true"` only when every column is exact.
- **FMU state**: states, parameters, Updates, latches, resets' held flags and program memory, as Co-Simulation's capture is; no solver memory, which is the host's.
- **FMI 2.0 and 3.0**, through `engine/src/fmiGlue.cpp` and `engine/src/fmi3Glue.cpp`. FMI 3.0's ME entry points are stubs today (`fmi3Glue.cpp:129-133`, `:404-414`); FMI 2.0's glue refuses any type but Co-Simulation (`fmiGlue.cpp:84`) and has no ME functions at all. Both are implemented over a new interface beside `SimulationModel` (`engine/include/konjugate/simulationModel.hpp`), which the generated class implements for an ME export.

**Co-Simulation export stays byte for byte as it is.** ME is its own Format entry; its generated source differs, so its guid or instantiation token differs, and the existing fidelity digests prove the Co-Simulation path unchanged. The dialog says in one line what the person gives up: "The host integrates this FMU with its own solver, so its numbers are the host's, not Konjugate's. Its derivatives are Konjugate's exactly." `docs/codeExport.md:108` ("Model Exchange is deliberately not offered") and the matching lines in [Integrators](integrators.md) ("Code export, FMI export…") and [Resets at events](resetAtEvent.md) ("Export, FMUs and the web") are rewritten when stage 5 ships.

## Verification

**Import.**

- The [FMI Reference FMUs](https://github.com/modelica/Reference-FMUs) 0.0.42, which already carry Model Exchange beside Co-Simulation (BouncingBall, Dahlquist, VanDerPol, Stair, Feedthrough, Resource; the cases in `tests/engine/fixtures/referenceFmus/cases.json` and the FMUs in `benchmarks/fmi/referenceFmus/fmus/`), imported for ME in both FMI versions and compared with FMPy two ways:
  - **Fixed-step Euler, to the bit**: Konjugate's Euler, node by node, one substep $h = 2^{-10}$, against FMPy's `solver='Euler'` with the same step; both handle events at the step's end, so states, outputs and event times must be equal bit for bit.
  - **Adaptive and Stiff, to tolerance**: Tsit5 and Rodas5P against FMPy's CVODE, both at `rtol` $10^{-10}$ with atol $= \text{rtol} \cdot \text{nominal}$, and against exact solutions where they exist (Dahlquist's exponential, BouncingBall's bounce times and heights).
- **The case for the feature, measured**: a model coupling an ME FMU to Konjugate nodes under Runge–Kutta 4 at several steps shows the method's order (four), where the same FMU in Co-Simulation shows one.
- Jumps and resets at one instant: BouncingBall in ME beside a Konjugate reset on a neighbour, against the analytic result; a reset that changes an FMU's input, taken in the next round.
- Checkpoint and continue to the bit across an event; a live session's restore with an FMU state replaced; `jacobian: "check"` on VanDerPol; two instances; refusals in words (once-per-process, an algebraic ring, a Konjugate term or reset on an FMU-owned state).
- SSP: OMSimulator's and FMPy's systems with an ME component (`test:sspImport`, `test:sspOmsimulator`, `test:sspFmpy`) give the master's numbers within tolerance once that component is integrated by Konjugate.

**Export.**

- **The right-hand side to the bit**: the exported FMU's derivatives and event indicators at chosen $(t, x)$, read through FMPy's `FMU2Model` / `FMU3Model`, equal the engine's stage evaluation at the same point (an engine command dumps it).
- **Simulated in FMPy**: the fidelity fixture and the [FMI compatibility](../../examples/fmi/README.md) examples under CVODE against Konjugate's Adaptive within tolerance; the Bouncing Ball example (resets) against its exact bounces.
- **Round trip**: export ME, add it back, import it for ME, run it under Runge–Kutta 4, Tsit5 and Rodas4; equal to the engine's run of the original, bit for bit for Runge–Kutta 4 and Adaptive, and for Stiff within the Jacobian's rounding. Compare with original ([The FMU round trip](fmuImportWorkflow.md)) offers the same check in the app.
- **Validators**: FMPy's `validate`, and `modelDescription.xml` against the FMI 3.0 XSD FMPy ships, with `xmllint`. VDMCheck and `fmusim` are not runnable here, so the release notes say which validators ran.

**Benchmarks and release checks.** `benchmarks/fmi/referenceFmus` already compares against FMPy's Model Exchange with CVODE (`generateReference.py`). It gains ME import rows (accuracy in CI, timing locally) and the coupled order problem. `npm run test:fmiModelExchangeImport` and `test:fmiModelExchangeExport` become release checks beside `test:fmi3ExportFidelity`. Every existing FMI and SSP check and digest stays unchanged.

## Staged plan

Each stage ships with its tests, its entry point in the app, and every existing digest unchanged.

1. **Continuous ME import.** Parse `<ModelExchange>` (identifier, states, dependencies, flags) in `src/fmiModelDescription.mjs`; take the ME identifier in `src/fmiBinary.mjs`; the node-with-events interface without events (purity, owned Rate states, outputs, checkpoints) across the files listed under [Engine shape](#which-interface-and-the-app); the ME driver for FMI 2.0 and 3.0 over `engine/include/fmiStandard/`; outputs as question 1 decides, with algebraic rings refused by name; every method, Stiff by finite differences; checkpoints by FMU state; `requires: ["fmiModelExchange"]`. In the app: the card's interface choice, **Use Model Exchange** in the stepped-node lines, ME-only FMUs added by Add › FMU… and drop. FMUs with event indicators are refused by name, and a time event stops the run in words, until stage 2. Tests: Dahlquist and VanDerPol, Euler to the bit against FMPy and Adaptive against CVODE; the coupled order study.
2. **Events, with jumps.** Indicators into the event plan, time events into the breakpoints, step events, the update loop inside resetAtEvent's instant with jumps through `events.reset`, rounds shared with Konjugate's resets, input events at global steps, Euler at substep ends with the summary line, `terminateSimulation`, the live session's restore as an event. Tests: Stair, Feedthrough, Resource, BouncingBall (Euler to the bit, exact bounces), resets and FMU events at one instant, checkpoint across an event.
3. **SSP and sources.** SSP import runs ME components instead of placeholders; existing placeholders' notices; SSP export writes `implementation="ModelExchange"` with its report line; FMI 2.0 ME `<SourceFiles>` and identifier in `src/fmuSourceBuild.mjs` and `src/fmuBuildInformation.mjs`. Tests: the SSP suites with an ME component; a source-only ME FMU.
4. **Directional derivatives and nominals** in Stiff, tuning gradients, sensitivities and the stability analysis; `jacobian: "check"`. This stage also resolves what stage 1 accepted as interim: a node with outputs that are not states is worked out twice per stage (once ordering its outputs, once in the executor), any such output makes Stiff take every Jacobian column by finite differences, and sensitivities and gradients are refused whenever an ME node takes part. **Then**, with a release that has stages 1 to 4, a pull request to the tools listing for `"fmuImport": ["CS", "ME"]` (question 5).
5. **ME export, equations and resets.** RHS, states, indicators, resets as event updates, Updates as time events, schedules' corners, FMI 2.0 and 3.0, the dialog's Format entries and line, `docs/codeExport.md` rewritten; FMPy, the XSD and the round trip.
6. **ME export, the rest.** Version 2 programs (pure evaluation, clocks), directional derivatives, FMU state. **Then** `"fmuExport": ["CS", "ME"]`.

## Risks and costs

- **Third-party FMUs vary.** Some misbehave when time is set back for a retaken step or evaluated at many stage points, which the standard allows; some need `completedIntegratorStep` when they say they do not. Errors are reported in the FMU's own words through the run-failure path that exists (`src/runFailure.mjs`), and `jacobian: "check"` and the Reference FMUs catch the common faults, but every vendor's FMU cannot be tested.
- **The engine change is larger than Co-Simulation's was.** It touches the whole-model plan, event location, Euler's node path, the in-process ABI and checkpoints. The reset machinery being built removes the largest unknown the first version had; the node-with-events interface is the cost, and it pays again for version 2's crossings.
- **Outputs that are not states** either couple at first order (held) or need a stage-order evaluation that is new to the engine and refuses rings (question 1). Users comparing with a Modelica tool will notice either the lag or the refusal; the run summary names the outputs concerned.
- **SSP's "same numbers" promise** holds only for Co-Simulation components; an SSP with ME components gives the master's numbers only within tolerance. The report says so per component.
- **Export changes a public promise.** `docs/codeExport.md` says ME export is deliberately not offered, and users will ask why a host's run differs from Konjugate's. The dialog line and the RHS-to-the-bit check answer that. Updates as a time event every global step make hosts restart their solver often, which is slow for a small global step; the documentation says to choose the global step as the Updates' own period.
- **Cost**, roughly: stage 1 the largest (the interface, the driver, the tests), 2 medium (smaller than the first version estimated, since resets exist), 3 small to medium, 4 small, 5 medium (the stage and reset code generation exists), 6 small to medium.

## Open questions

All five were decided on 29 December 2026: the user accepted every recommendation, (b) for 1 and (a) for 2 to 5. They are kept below as asked, with the options considered.

1. **Outputs that are not continuous states.** Options: (a) held as Updates, read at the update instant as every Konjugate derived quantity is: no algebraic loop can arise, but such an output reaches other nodes a global step late, as Co-Simulation's do today; (b) worked out at every stage, in the order the FMU's declared output dependencies give (FMI 2.0 `<Outputs>` `dependencies`, FMI 3.0 `<Output dependencies>`; none declared means every input), so readers see them at stage values with no delay, and a ring of outputs that depend instantly on inputs is refused by name, naming the FMUs and the connections ("The outputs of 'PlantA' and 'PlantB' depend instantly on each other's inputs, a loop Konjugate cannot solve yet; run one of them in Co-Simulation, or connect them through a state"); (c) (a) by default, (b) chosen per node. **Recommendation: (b)**. It is what makes the delay go away, which is the reason to build ME import, and the refusal is the decision already made for algebraic loops. It needs a stage-order evaluation of these outputs in the engine, which is explicit (no solve) and confined to ME nodes, so it does not open the algebraic-constraints work.
2. **FMU events and Konjugate's resets at one instant.** Options: (a) one round: every FMU's update loop and every reset read $x(t^{*-})$ and are applied together, with what they change taken in the next round, resetAtEvent's rule; (b) FMUs first, then resets reading the FMUs' new states; (c) resets first. **Recommendation: (a)**. It keeps the order of work out of the result, as Updates and resets already do, and needs nothing new beyond treating an FMU's jump as one more reset of its own states.
3. **SSP export of an ME node.** Options: (a) write `implementation="ModelExchange"`, so the system says what the model does, and the report says the "same numbers" check does not cover it; (b) write `"CoSimulation"` when the FMU offers it, keeping SSP export's promise but changing the model's meaning in another tool; (c) refuse SSP export of a project with an ME node. **Recommendation: (a)**. A round trip back into Konjugate gives the same numbers, and the master's numbers are as close as its solver makes them.
4. **Resets in ME export.** Options: (a) carried, as indicators and event updates, lifting for ME the refusal whole-model Co-Simulation export has; (b) refused by name as whole-model Co-Simulation export refuses them; (c) carried only for a node's own resets, relationship resets refused. **Recommendation: (a)**. Model Exchange is the interface in which a host sees the instant, so this is where resets export cleanly; the C++ export already writes the reset code.
5. **When to change the tools listing.** PR #947 is merged, saying CS both ways. Options: (a) a new pull request as soon as ME import is merged on master; (b) a pull request once a release carries ME import (after stage 4), and another for export after stage 6; (c) one pull request when both ship. **Recommendation: (b)**. The listing should describe what a released Konjugate does, and import is useful on its own.
