---
type: Proposal
title: "eFMI export: a model as embedded code"
description: "Deferred until eFMI 1.0.0 is released (decided 25 December 2026; the standard was at Beta 2): proposed 25 December 2026, design only: File › Export › eFMU… writes the model as an eFMU (eFMI, the Modelica Association's FMI for embedded systems; 1.0.0 Beta 2 is the current candidate draft, 7 October 2026, no stable release yet): GALEC Algorithm Code written from the same plan code export uses, C production code Konjugate translates from that GALEC (static memory, the six block functions, no allocation), a Behavioral Model with the Run dialog's run as reference trajectories, and an FMU built from the production code with the eFMU inside it, so any FMI tool runs it and Open it and compare holds it to the engine bit for bit. Euler node by node, Verlet, Runge–Kutta 4 and fixed-step Adaptive and Stiff; BDF, adaptive steps, programs and FMU nodes refused by name. Proved by the round trip, the official compliance checker, and builds for desktop and Arm Cortex-M with Konjugate's own Zig."
tags: [proposals, efmi, fmi, fmu, export, embedded, galec, code-gen, interoperability]
status: draft
implementation: none
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# eFMI export: a model as embedded code

**Status: deferred.** On 25 December 2026 it was decided to come back to this proposal when eFMI 1.0.0 is released, not to build against the Beta 2 candidate draft. When 1.0.0 is out, check this design against the final specification and its tools (the Compliance Checker in particular) before any stage starts.

## In short

- **What it is for.** A controller, a virtual sensor or a plant model drawn in Konjugate, taken onto an embedded controller (an ECU, a microcontroller) as code an embedded team can review, build with their own compiler and test against reference results, without anyone retyping the equations. FMI does not do this: an FMU is one binary for a desktop operating system, with an API (`fmi2DoStep`, `fmi2SetReal`) that embedded code does not use. eFMI is the Modelica Association's standard for exactly this step.
- **One entry point**: **File › Export › eFMU…**, beside FMU and SSP. It writes an `.efmu` and, by default, an `.fmu` with the same eFMU inside it, which any FMI tool runs (decision 2).
- **What Konjugate writes**: the four parts of an eFMU that a modelling tool can stand behind.
  - **Algorithm Code**: the model as a GALEC block (eFMI's small, guarded language: fixed sizes, bounded loops, no recursion), written from the same plan the C++ export and the FMU use.
  - **Production Code**: portable C (C99, static memory, one struct per instance, eFMI's six block functions), which **Konjugate translates from its own GALEC**, so the tests that check the C also check the GALEC.
  - **Behavioral Model**: the Run dialog's run as reference trajectories in eFMI's CSV form, with tolerances, so another production-code generator's output (a 32-bit build, a TargetLink build) can be tested against Konjugate's numbers.
  - **An FMU** built from that production code with Konjugate's compiler: the software-in-the-loop form eFMI defines (the eFMU under `extra/org.efmi-standard`).
- **Same numbers.** On the desktop, the production code built by Konjugate's own Zig gives the engine's results bit for bit, under every method it accepts; **Open it and compare** says so after each export. On another target with another math library, the Behavioral Model's tolerances apply.
- **What it refuses, by name**: BDF and adaptive steps (the work per sample is not bounded, which embedded code must be), programs (C++ and Python), FMU nodes, and the few things the FMU export already refuses. Euler node by node, Verlet, Runge–Kutta 4, and Adaptive and Stiff with fixed steps are written.
- **Proved by** the round trip (Konjugate → eFMU → Konjugate, identical), the MAP eFMI Compliance Checker on every export in the tests (its use needs approval first: it is third-party code), and the production code compiled with Zig, clang and GCC, warnings as errors, and for Arm Cortex-M as a freestanding object.
- **No engine change.** All of it is host-side generation and the FMU build that already exists.
- **Caution**: eFMI 1.0.0 is not final (Beta 2 is the current candidate draft), and the only tools that consume an eFMU are commercial (Dymola, Software Production Engineering, TargetLink, TPT). The proposal writes to Beta 2 and keeps the version in one place, so the step to 1.0.0 is a small change (see "Risks").

## What eFMI is

eFMI ("FMI for embedded systems") came out of the ITEA 3 project EMPHYSIS and is a Modelica Association Project ([efmi-standard.org](https://www.efmi-standard.org/)). The standard is at **1.0.0 Beta 2, a candidate draft of 7 October 2026**; the site says "there exists no current stable release yet" and that a Voting Candidate comes before 1.0.0 ([eFMI resources](https://www.efmi-standard.org/resources/)). Read for this proposal: the Beta 2 specification (HTML and XSD schemas) and the official example eFMU (test case M04, a drivetrain torque controller, written for Alpha 4).

**The container.** An eFMU is a folder (or a ZIP with the extension `.efmu`) with `__content.xml` and `schemas/` at its root, and one folder per **model representation**, each with its own `manifest.xml` ([Beta 2, chapter 2](https://www.efmi-standard.org/standard/)). `__content.xml` lists every representation with its kind, its manifest's GUID and the manifest's SHA-1; each manifest lists its files with their SHA-1, and points to the manifests it was derived from (`ManifestReference`, with that manifest's checksum, and `ForeignVariableReference` per variable). The same folder can also sit inside an FMU at `extra/org.efmi-standard`, with `activeFMU` in `__content.xml` naming the representation the FMU's binary was built from (Beta 2, chapter 2, the third package format).

**The representations**:

| Kind | What it holds | How many |
| --- | --- | --- |
| Algorithm Code | the block in GALEC (`.alg`), causal and discretized (the integration method is in the code), with its manifest: clock, variables with causality, units, error signals | exactly one |
| Production Code | C or C++ for a target, with its manifest describing the actual C interface (it need not follow GALEC's), the language standard and the guidelines it claims (MISRA C:2012, :2023, :2025, CERT C) | any number |
| Binary Code | object code for a named target and compiler | any number |
| Behavioral Model | test scenarios: reference trajectories as CSV (RFC 4180, ASCII, CRLF), linked to the GALEC block's variables, with relative and absolute tolerances | any number |

**GALEC** (Guarded Algorithmic Language for Embedded Control) is a small imperative language: `Real`, `Integer` and `Boolean` with no implicit conversions, arrays of fixed size, `if` statements and expressions, `for` loops with constant bounds (no `while`, `break` or `return`), functions with no recursion, IEEE 754 arithmetic with error signals (`NAN`, `SOLVE_LINEAR_EQUATIONS_FAILED`, and others) that the caller must handle (Beta 2, chapter 3). A block has inputs, outputs, tunable and dependent parameters, constants, states and locals, and exactly six public functions, called in this order: `InitializeConstants`, `InitializeTunableParameters`, `InitializeDependentParameters`, `InitializeInputs`, `InitializeStatesAndOutputs`, then `DoStep` once per sample (Beta 2, §3.4). Its built-in functions are the usual elementary ones (`sin` … `tanh`, `exp`, `ln`, `lg`, `sqrt`, `atan2`, `absolute`, `rmin`, `rmax`, `sign`, rounding and division in each rounding mode), safe forms (`sqrtSafe`, `divisionSafe`, …), interpolation in one to three dimensions, `solveLinearEquations` and `solveUnivariatePolynomial` (Beta 2, §3.11). Inverse hyperbolic functions and `erf` are not among them; a local function can wrap a C function (`external "C"`).

**Who reads and writes it.** Dymola writes Algorithm Code, has had production code generation built in since 2026x Refresh 1 (April 2026), checks eFMUs with eFMPy, and added STM32 and Arm Cortex-M support in 2027x (November 2026) ([Dymola 2026x Refresh 1](https://www.3ds.com/assets/invest/2026-04/dymola-2026x-refresh-1-1.pdf), [Dymola 2027x](https://www.3ds.com/assets/invest/2026-11/dymola-2027x.pdf)). Software Production Engineering (Dassault Systèmes) and TargetLink (dSPACE) generate production code from GALEC; TPT (PikeTec) tests production code against Behavioral Models; the 2025 tutorial shows production code brought into Simulink and exported as an Arduino sketch ([eFMI tutorial 2025](https://www.efmi-standard.org/resources/)). MAP eFMI publishes three open tools under BSD-3: the crosscheck test cases (Modelica), the Container Manager (C#, last release 2022, for Alpha 4) and the Compliance Checker (Python, last change November 2025) ([github.com/modelica](https://github.com/modelica/efmi-compliancechecker)). Whether the Compliance Checker reads Beta 2 is checked in stage 0.

## Why Konjugate, and what this is not

**Why it fits.** The hard part of eFMI for a modelling tool is the step from equations to a causal, discretized, bounded algorithm. Konjugate takes that step already: its models are causal (each state has its rate or its update), its integrators are its own code with fixed operations per step, and code export writes each method exactly as the engine steps it, proved bit for bit by `test:codeExportFidelity` and the FMU fidelity checks ([Exporting a simulation as standalone code](../codeExport.md)). The FMU export builds compiled code on every platform with Konjugate's own Zig. An eFMU is a narrower target for the same plan (no `std::vector`, no exceptions, no heap), plus manifests and reference data, which Konjugate's runs give for free.

**Why it is worth building.** Controllers and virtual sensors are what eFMI is for, and Konjugate's examples already include them (the heated room's PI controller, the position-controlled joint). Today such a model leaves Konjugate as a desktop FMU; an embedded team must re-implement it, and the re-implementation is untested against the model. An eFMU gives them code and the test that it is right.

**Not proposed**:

- **Importing an eFMU.** An eFMU with a Production Code container for a desktop is already an FMU in its third package format, which Konjugate's FMU import runs; an eFMU without one needs a GALEC compiler, which this proposal builds only for the GALEC Konjugate writes. Import is left until someone asks for it.
- **Binary Code containers.** They are for a named target and its compiler; the embedded team builds the production code for theirs. The FMU's binaries stay where FMI puts them.
- **Claiming a qualified toolchain.** Konjugate is not a qualified tool under ISO 26262 or DO-178C, and the export says nothing that suggests it. The production code claims a coding guideline only when a check in the release checks holds it (decision 6).
- **Model Exchange.** eFMI blocks are sampled with their method inside, as Konjugate's FMUs are; this matches the FMU export's reasons for Co-Simulation only.

## Entry point and choices

**File › Export › eFMU…**, beside FMU… and SSP…, with a one-line explanation under its name: "Code for an embedded controller, with the tests that show it is right." The dialog's choices:

- **Sample period**: one or more of the model's global steps per `DoStep`, as a whole number (default 1). Shown as a time ("every 10 ms") beside the step count.
- **Save as**: **eFMU and FMU** (default: two files, `Name.efmu` and `Name.fmu`, the second with the eFMU inside), or **eFMU only**.
- **Reference scenario**: the Run dialog's run (start, stop, the in ports' values), on by default; its tolerances, relative 10⁻⁶ and absolute 10⁻⁹ by default, editable (decision 5).
- **Interface**: when the project declares ports at the top level ([Ports at the top level](rootPorts.md)), the block's inputs and outputs are those ports and nothing else, as for an FMU; otherwise each live parameter is an input and every state an output, as for an FMU, and the dialog suggests declaring ports ("An embedded controller usually has a few inputs and outputs: declare them as ports ›").
- **Ownership** goes into every manifest's `description` and the production code's header comment, as the FMU export writes it ([Model ownership](modelOwnership.md)).

A model the export refuses says why before the dialog's Export button is enabled, by name, each with the way out where there is one ("Runge–Kutta 4 writes this model: change Method in the Run dialog ›").

After an export, the result offers **Open it and compare**: the FMU is placed beside the model as an FMU node fed the same inputs, run, and compared, as after an FMU or SSP export ([The FMU round trip](fmuImportWorkflow.md)); the comparison says identical, or names the first state and time that differ.

## What the eFMU holds

```
Name.efmu
  __content.xml                  every representation, its manifest's GUID and SHA-1
  schemas/                       the eFMI XSDs, as the standard ships them
  AlgorithmCode/                 manifest.xml, block.alg
  ProductionCode/                manifest.xml, Name.c, Name.h, efmi_konjugate_math.c/.h, README.md
  BehavioralModel/               manifest.xml, Run.csv
Name.fmu
  modelDescription.xml, binaries/…, sources/… (when Include its C sources is on)
  extra/org.efmi-standard/       the same folders, activeFMU="ProductionCode"
```

- **Names** are tool-chosen in eFMI except `__content.xml` and `schemas/`; Konjugate's are fixed as above, so two exports of one model differ only where the model or the generation time does.
- **GUIDs** are made from a hash of the model and the export's choices, as the FMU's `instantiationToken` is, so exporting the same model twice gives the same manifests, apart from `generationDateAndTime`.
- **Checksums**: SHA-1 of each file's bytes as written, and of each manifest in `__content.xml` and in the manifests that point to it, as Beta 2 §2.3.5 has them.
- **The FMU** is FMI 2.0 or 3.0 Co-Simulation (the FMU export's own choice), built from the production code with a small glue file (`fmiGlue` for a C block: set inputs, `DoStep` per sample, get outputs, the FMU state as the struct's bytes), so the FMU that **Open it and compare** runs is the production code, not the C++ export.

## The block: Konjugate to GALEC

| Konjugate | In the GALEC block |
| --- | --- |
| In port | `input Real`, its state's start as `start`, its unit |
| Out port, or in and out | `output Real` (an in-and-out port is an output, as in an FMU) |
| Without ports: a live parameter / a state | `input Real` / `output Real` |
| A parameter (exposed, or every one without ports) | `parameter Real` (tunable), `start` its stored value |
| A state not at a port | a block state (`protected Real`), its initial value set in `InitializeStatesAndOutputs` |
| Time | an `Integer` step counter (a block state); `t = real(step) * h`, as the engine computes it |
| Global time step, substeps | the clock's period is the sample period; a node's substeps are a `for` loop with a constant bound |
| A stored parameter schedule (held or linear) | a constant table and the engine's own lookup and interpolation, written out |
| A relationship array | arrays of fixed size and `for` loops from the pattern, as the C++ export writes them ([Relationship arrays](../relationshipArrays.md)) |
| A condition (`Which`), `=` and `≠` within a tolerance | `if` expressions; `absolute(a - b) <= tolerance` ([Equality in conditions](equalityTolerance.md)) |
| Resets at events, Updates | `if` statements at the step, in the order the C++ export applies them |
| Units | eFMI `Unit` with SI base exponents (m, kg, s, A, K, mol, cd, rad) and factor and offset, from Konjugate's unit catalogue (`src/units.mjs`), which keeps the same eight; a unit it does not know is written with no base unit and listed in the export's report |

**The six functions.** `InitializeConstants` sets the tables and constants; `InitializeTunableParameters` the parameters' stored values; `InitializeDependentParameters` is empty (Konjugate has no values computed from parameters alone that it keeps between steps, so none are invented); `InitializeInputs` the inputs' starts; `InitializeStatesAndOutputs` the states' initial values and the step counter; `DoStep` one sample: the model's global steps for the sample period, then the outputs.

**Expressions**, operator by operator:

| Konjugate | GALEC |
| --- | --- |
| `+ − × ÷`, `^`, `Sqrt`, `Exp`, `Ln`, `Sin` … `Tanh` (and inverses), `Arctan2`, `Floor`, `Ceil` | the operator or built-in (`roundDown`, `roundUp` for floor and ceiling) |
| `Abs`, `Min`, `Max`, `Sign` | written out as the engine computes them (`if` expressions), not GALEC's `absolute`, `rmin`, `rmax`, `sign`, so a NaN or a tie gives the engine's answer |
| `Log` with a base, `Sec`, `Csc`, `Cot` | as the engine computes them: `ln(x) / ln(b)`, `1.0 / cos(x)`, … |
| `Arsinh`, `Arcosh`, `Artanh`, `Erf` | local functions wrapping C99's `asinh`, `acosh`, `atanh`, `erf` (`external "C"`), which the engine calls |
| `True`, `False`, `And`, `Or`, `Not`, comparisons | GALEC's `Boolean` and its operators |

The rule throughout: **where a GALEC built-in and the engine could disagree on a corner** (NaN, a tie, GALEC's limited forms), **the export writes the engine's definition out in GALEC**, so the numbers are the engine's and no built-in's implementation is relied on beyond the elementary functions that C's `math.h` gives.

**Multiply-adds** are rounded as the engine rounds them: the production code opens with `#pragma STDC FP_CONTRACT OFF` (standard C99) and is built with contraction off, so a target compiler that would fuse `a * b + c` does not; the FMU's `test:multiplyAddRounding` check is extended to the eFMU's FMU.

## Methods

| Run dialog's Method | Exported | Why |
| --- | --- | --- |
| Euler, node by node (default), with substeps | yes | fixed work per sample |
| Verlet, node by node | yes | fixed work per sample |
| Semi-implicit, node by node | refused | refused by the FMU export today |
| Runge–Kutta 4 | yes | fixed work per sample |
| Adaptive (Dormand–Prince 5(4), Tsit5) with fixed steps | yes | fixed work per sample |
| Adaptive with error control | refused, with "Use fixed steps ›" | the steps per sample are not bounded |
| Stiff (Rodas4, Rodas5P) with fixed steps | yes, stage 3 | `solveLinearEquations` on the exact Jacobian, fixed work per sample |
| Stiff with error control, BDF | refused | the steps and the Newton iterations per sample are not bounded |
| Located switches (Runge–Kutta 4, Adaptive, Stiff) | stage 3, if the engine's bound on location rounds holds as a constant loop bound; refused otherwise | GALEC has only bounded loops |

**Stiff with fixed steps.** The engine's Rodas4 and Rodas5P take fixed steps when asked (`fixedSteps`, as the FMU export writes them). In GALEC the Jacobian is written out as the engine's analytic Jacobian is ([Integrators](integrators.md)), and each stage solves with `solveLinearEquations`. Konjugate's production code implements that built-in with the engine's own `linearSolve.hpp` algorithm (the same pivoting, in C), so its bits match the engine's; another generator's implementation is free, and the Behavioral Model's tolerances apply. A singular matrix raises `SOLVE_LINEAR_EQUATIONS_FAILED`, which `DoStep` returns.

## Production code

- **C99** (`languageStandard` ISO/IEC 9899:1999), the oldest C with `asinh`, `erf` and `#pragma STDC FP_CONTRACT`, so it builds with the oldest embedded compilers that matter.
- **One struct per instance** holding every block variable; the six functions take a pointer to it, as Beta 2's examples sketch (§3.4, E-1). Several instances need no change; `Name.h` is the whole interface, described in the Production Code manifest.
- **Static memory only**: no `malloc`, no recursion, no `stdio`, no `errno`; `math.h` and `stdint.h` are the only headers. Array sizes and loop bounds are constants.
- **64-bit floating point** (`double`), as Konjugate computes today; a 32-bit build is decision 4.
- **Error signals**: each function returns a bit set of GALEC's signals (`NAN`, `SOLVE_LINEAR_EQUATIONS_FAILED`, …). A NaN carries on in the outputs, as it does in the engine; the FMU wrapper says so through the host's logger and continues, as Konjugate's FMUs do (decision 7).
- **Readable**: variables named by their GALEC names (`Room_Temperature`), one equation per statement, a comment naming the node or relationship each block of statements comes from. An embedded team reads this code; it should look written for them.
- **Translated from the GALEC**, not from the C++ export: a translator for the subset of GALEC Konjugate writes (stage 1) turns `block.alg` into the C. So when the C is right (bit for bit with the engine), the GALEC is right, and a bug in the GALEC cannot hide behind a C writer that was right on its own.

## The Behavioral Model

- **One scenario by default**: the Run dialog's run, on an equidistant time grid at the sample period, from the start time to the stop time. Its CSV has the time first, then each input (every input must be linked, Beta 2 §5.2), then each output, every value written as a GALEC literal that reads back to the same double (17 significant digits), US-ASCII, CRLF line endings, a final CRLF, as Beta 2 §5.2 requires.
- **Inputs over the run**: an in port holds its start value unless a schedule feeds it, so the scenario's inputs are the values the run used at each sample; when in ports gain test signals ([Ports at the top level](rootPorts.md), a later stage), they appear here with no change to this proposal.
- **Tolerances**: per output, relative and absolute, from the dialog (decision 5). Konjugate's own production code meets zero tolerance on the desktop; the tolerances are for other generators and other targets.
- **More scenarios** (stage 4): **Add a scenario from a CSV** of inputs (the person's own recorded inputs, a step test), run in Konjugate to make its reference outputs.

## Same numbers as Konjugate

The promise, and where it stops:

- **Desktop, Konjugate's build**: the FMU inside the export is the production code built by Konjugate's Zig, with the same math library the engine uses on that platform ([The engine built by Zig](zigEngine.md), "The math library"), contraction off. Its results equal the engine's bit for bit, under every method the export accepts. **Open it and compare** shows it in the app; the tests hold it.
- **Another compiler, the same platform**: the same bits where the compiler keeps IEEE 754 and contraction off, and the platform's math library is the engine's; the tests build with clang and GCC and compare (see "Tests").
- **Another target**: a different math library can differ by an ulp in `sin`, `exp` and the rest; the Behavioral Model's tolerances are the check, as eFMI intends.

## The round trip

As in the SSP work, the round trip is the acceptance test of every stage:

- **Konjugate → eFMU → Konjugate**: export, **Open it and compare**, identical. The FMU is Konjugate's production code, so this checks GALEC, translator, C, glue and build together.
- **The eFMU checks itself**: the Behavioral Model's scenarios are run against the production code (compiled by Konjugate, outside any FMU) by a small test harness written for the tests, which reads the manifest, feeds the CSV's inputs through the six functions and compares the outputs within the scenario's tolerances (zero for Konjugate's build). This is the harness an embedded team would write, so it also shows the C interface is usable as described.
- **Export twice, same files**: two exports of the same model give byte-identical eFMUs apart from the generation date.

## Interoperability checks

- **MAP eFMI Compliance Checker** (Python, BSD-3) on every exported eFMU in the tests, once stage 0 has confirmed it reads Beta 2. It is third-party code, so it is installed and run only with the user's approval, as FMPy and OMSimulator were, in a virtual environment, with how to repeat it on the [FMI compatibility page](../../examples/fmi/README.md).
- **Compilers**: the production code built with Zig, Apple clang and GCC (Linux), with `-std=c99 -Wall -Wextra -Wpedantic -Werror`, and each build's harness run compared with the engine; MSVC on the Windows machine by hand at stage 4.
- **Embedded**: compiled for Arm Cortex-M4 (`thumbv7em-none-eabihf`) with Konjugate's Zig as a freestanding object (`-c -ffreestanding`), which fails on any header or call an embedded target would not have. Linking and running on a board stay with the embedded team; a run under QEMU is decision 8.
- **Coding guideline**: Cppcheck's MISRA C:2012 addon run on the production code in the release checks, every finding fixed or written down as a deviation in the production code's README (decision 6).
- **Commercial tools** (Dymola, Software Production Engineering, TargetLink, TPT): none are run here. If a person with one of them tries an export, what they report is recorded on the FMI compatibility page; nothing in the release depends on it.

## The file

Nothing new in the project. The dialog starts from its defaults each time, as the FMU export's does; a project is the same bytes whether or not it has been exported as an eFMU.

## Engine impact

None. Generation and the FMU build are host-side, using the plan code export already builds (`buildModel` in `src/codeExport.mjs`) and the engine's existing `buildSharedLibrary` command.

## Tests

Each stage's brief requires the round trip, not only unit tests:

- **Bit for bit**: `test:efmiExportFidelity`, a release check beside `test:fmi3ExportFidelity`: the fixture of `test:codeExportFidelity` (cross-node reads, schedules, a bidirectional edge, substeps, every operator), the FMI compatibility page's three models, the heated room's PI controller, a relationship array, a model with resets and a condition with a tolerance, each under every method the export accepts; each exported, its FMU run and compared with the engine bit for bit, and its Behavioral Model run through the harness at zero tolerance.
- **Refusals**: every refused case (BDF, adaptive steps, programs, FMU nodes, semi-implicit) refused by name, with its way out, in unit tests and once in the interaction suite.
- **The files**: every manifest and `__content.xml` validated against Beta 2's XSDs; every checksum recomputed; the CSV's bytes checked against Beta 2 §5.2 (ASCII, CRLF, literals that read back exactly); two exports compared byte for byte.
- **GALEC**: the translator's input is checked against Beta 2's static rules for the subset Konjugate writes (types and no implicit conversions, the assignment rules of each block function, constant loop bounds, no recursion, every signal handled), with a deliberately broken block for each rule.
- **In the app**: an interaction scenario: the heated room's PI controller as a project with ports, **File › Export › eFMU…**, **Open it and compare**, identical.
- **Compilers and the Compliance Checker**, as above.

## Staged plan

0. **Read and decide**: the Beta 2 schemas vendored under `src/efmi/schemas/`; whether the Compliance Checker reads Beta 2 (with approval to install it); the engine's bound on event location rounds measured; a hand-written eFMU of the PI controller validated by the XSDs and the checker, as the target every later stage writes.
1. **The block and its C, Euler node by node**: GALEC from the plan (ports, parameters, states, time, substeps, schedules, every operator), the translator to C99, the struct and the six functions, the harness, bit for bit with the engine; no manifests yet beyond what the harness needs.
2. **The eFMU and the entry point**: `__content.xml`, the four manifests, checksums, GUIDs; the Behavioral Model from the run; the FMU around the production code with the eFMU inside; **File › Export › eFMU…** with its choices and refusals; **Open it and compare**; the round trip and the Compliance Checker in the tests.
3. **The other methods**: Verlet, Runge–Kutta 4, Adaptive with fixed steps, Stiff with fixed steps (`solveLinearEquations` with the engine's pivoting), relationship arrays, resets and Updates; located switches if stage 0 found their bound.
4. **For the embedded team**: Add a scenario from a CSV; the Cortex-M freestanding build and the clang and GCC builds in the tests; Cppcheck's MISRA check and the README's deviations; MSVC by hand.
5. **The person's side**: a tutorial ("Take a controller onto an embedded board": the heated room's PI as a component with ports, exported, compared, the C opened); an example eFMU beside the PID example; docs (a section in [Exporting a simulation as standalone code](../codeExport.md), the FMI compatibility page, the ReadMe's FMI line); the strings in the nine languages.

## Risks

- **The standard is not final.** Beta 2 is a candidate draft; 1.0.0 may change schemas or rules. The eFMI version, the XSDs and the few version-specific rules sit in one module (`src/efmi/`), and the export writes the version it follows into every manifest. When 1.0.0 is released, a stage of its own moves to it, with the same tests.
- **Tooling lags the standard.** The open Container Manager targets Alpha 4 and the Compliance Checker predates Beta 2; if the checker cannot read Beta 2, the XSDs and Konjugate's own rule checks carry stage 2, and the checker joins when it catches up.
- **No free consumer.** Nobody outside Konjugate reads its GALEC in the tests. The translator makes Konjugate its own first consumer, so the GALEC is executed; the static-rule checks keep it within the language. A commercial tool's report, when one comes, is the outside check.
- **NaN in conditions.** GALEC raises `NAN` on a comparison with a NaN, where the engine's comparison is simply false. The production code follows the engine (the comparison is false) and also raises the signal; stage 0 checks this against Beta 2 §3.10 and the Compliance Checker.
- **Small audience, high expectations.** The people who need eFMI work under processes (MISRA, ISO 26262) that a modelling tool cannot satisfy for them. The export says plainly what it checks and what it does not (decisions 6 and 9).
- **Size of the generated code.** A large model unrolled into a block is large code; relationship arrays stay loops, and the export reports the production code's size and the struct's bytes so a team can judge the target fit.

## Decisions

1. **Build eFMI export, export only.** **Recommended: yes**, import left until asked for.
2. **What Export writes**: an `.efmu` and an `.fmu` with the eFMU inside by default, with **eFMU only** as the choice. **Recommended: as stated**: the FMU lets anyone run the export at once (and makes Open it and compare possible), the `.efmu` is what eFMI tools expect.
3. **Konjugate writes Production Code itself**, translated from its own GALEC, rather than Algorithm Code alone. **Recommended: yes**: GALEC-to-C tools are all commercial, so Algorithm Code alone would leave most people unable to use the export and leave Konjugate unable to test it.
4. **Floating point**: 64-bit only at first; a 32-bit production code later, tested against the Behavioral Model's tolerances. **Recommended: 64-bit first**, as Konjugate computes in 64 bits today; a choice of precision is expected per component later, not as a global switch, and a 32-bit production code would follow it.
5. **Default tolerances** of the reference scenario: relative 10⁻⁶, absolute 10⁻⁹, editable. **Recommended: as stated**; Konjugate's own build is held to zero in the tests whatever the setting.
6. **MISRA**: write the production code to MISRA C:2012's rules, check it with Cppcheck's MISRA addon in the release checks, and write deviations down; **do not** put `MISRA C:2012` in the manifest's `guidelines` attribute, which states compliance, unless you decide a Cppcheck check is enough for that claim. **Recommended: check and document, no claim**.
7. **A NaN or a failed solve in the FMU**: logged and continued, as Konjugate's FMUs do, rather than ending the step with an error. **Recommended: as stated**, for the same numbers as the engine; the production code always returns the signals.
8. **Running on an emulated board** (QEMU for Cortex-M) in the tests. **Recommended: not now**: the freestanding build catches what an embedded target would refuse; QEMU is third-party, needs your approval, and adds little until a user asks.
9. **What the export says about safety**: a line in the dialog and the production code's README: "Generated by Konjugate, which is not a qualified tool for ISO 26262 or similar; review and test this code as your process requires." **Recommended: yes.**
10. **eFMI version written**: 1.0.0 Beta 2 now, moved to 1.0.0 in its own stage when released. **Recommended: as stated.**
