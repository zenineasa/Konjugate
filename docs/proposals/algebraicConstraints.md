---
type: Proposal
title: Algebraic constraints
description: "Conditions that must hold at every instant -- Kirchhoff's current law at a junction, a diode's exponential current, a rigid rod, a fixed sum of fractions -- and instant loops between Model Exchange FMU outputs, solved by one per-stage Newton machinery that generalises the outputs Konjugate already works out at every stage: the instant system (structure from the graph, blocks in dependency order, explicit values evaluated as today, loops and constraints solved by Newton), loops between Model Exchange FMUs first, lifting today's refusal, then a third kind of state whose equation is 0 = the sum of its parts; every method in state-space form with the Stiff Jacobian by the implicit function theorem, events and resets with consistent reinitialisation, checkpoints, sensitivities, stability, the web, code, FMU and SSP export, settling rings solved by Newton on request, higher index refused by name and later reduced; the editor's 0 = left side and plain-word messages; a file marked by requires and a sentinel; tests against OpenModelica, OMSimulator, FMPy and Julia with round trips; a staged plan and open questions with recommendations. Revised 29 December 2026 against master at fbcb1039."
tags: [proposals, engine, numerics, solvers, constraints, dae, fmi, equations, editors]
status: draft
implementation: partial
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Algebraic constraints

**Status: proposed 23 November 2026 (`7c32d017`) and set aside before any recommendation was accepted; revised 29 December 2026 against master at `fbcb1039`. All nine [open questions](#open-questions) were decided on 29 December 2026 as recommended, and a [performance](#performance) section was added the same day: models without constraints must run as fast as before, and a measured checkpoint in stage 2 decides the Stiff form and parallel block evaluation. Stages 1 to 3 are built, as the next paragraphs say, and so is stage 8, the mass-matrix form stage 2's checkpoint committed; the rest is design. The first version was written the morning Rodas4 landed, before Dormand–Prince, Tsit5, Rodas5P, BDF, exact Jacobians, event location, resets, tuning gradients, version 2 programs under every method, the editor's left-side control and FMI Model Exchange existed; this revision keeps what still holds, corrects what does not (two index claims among them), and adds the part the Model Exchange work left open: instant loops between FMU outputs, which today are refused by name. It builds on [Integrators](integrators.md), [Rates and updates](ratesAndUpdates.md), [Update timing](updateTiming.md), [Resets at events](resetAtEvent.md), [Tuning gradients](tuningGradients.md), [Program SDK version 2](programSdkV2.md), [FMI Model Exchange](modelExchange.md) and [One editor for nodes and relationships](unifiedEntityEditors.md). The [open questions](#open-questions) each carry a recommendation.**

**Stage 1 (the instant system and loops between Model Exchange FMUs) is built (29 December 2026).** `engine/src/instantSystem.cpp` compiles the incidence of the outputs worked out at the stages, a maximum matching, the blocks in dependency order (Tarjan) and a greedy tearing; a plan without a ring has no instant system at all and takes today's `applyStageValues` path, so models without loops run the same code. A ring is a Newton block torn at its outputs, its Jacobian I - dh/dy from the FMUs' directional derivatives or central differences of each node, kept with its guess from the last accepted point and refreshed for one solve when Newton contracts slowly; `applyInstantSystem` and `acceptInstantSystem` sit wherever stage values were worked out, the Stiff Jacobian's chains solve (I - H)^-1 through a block (`StageValueBlockSolve`), the stability pass and the Stiff pattern read through it, sensitivities leave a parameter reaching a loop to differences (`modelExchangeLoop`), the result says `modelExchangeLoops` and the run's summary says it in words; `modelExchangeRing` is lifted, and the two failures and the SSP export's line are in all nine languages. Checked by `tests/engine/modelExchangeLoops.mjs` (every new test failed before its fix): a loop of the hand-authored Lag FMU (given an input gain `g` for it) against x = e^-2t under Euler, Runge–Kutta 4 (order 4.24 and 4.12 from steps 0.2, 0.1, 0.05), Dormand–Prince, Tsit5, Rodas4, Rodas5P and BDF (errors 7e-5 for Euler at 2^-10, 1e-8 for Runge–Kutta 4 at 2^-5, 5e-13 to 1.5e-11 for the others at 1e-10); the proposal's plant and controller built by OpenModelica 1.28 as FMI 2.0 and 3.0 Model Exchange FMUs, every method against x = (1 - e^-2t)/2 (the same errors) and within 1.5e-11 of OpenModelica's own simulation of both as one model (IDA at 1e-12); OMSimulator running them as an SSP with KINSOL, its Euler within 1.4e-15 of Konjugate's for x and 2e-12 for the outputs (each tool's loop solver stops within its own tolerance, so not to the bit; since the review's fixes apply every correction, 0 and 2.2e-16), its CVODE at 1e-5 within 1.8e-4 of the exact solution; FMPy running each FMU alone equal to Konjugate's Euler to the bit; a singular ring refused by name; a run continued from a checkpoint across a step event, a time event and OpenModelica state events equal to the uninterrupted run to the bit; the serial and thread-pool backends at 2, 3 and 4 workers giving the same bits; and the objective with sensitivities equal to the one without. Deviations from the text: a ring is singular when a row of I - H cancels to 1e-9 of that row of I and of H (a ring that passes its values straight through has I - H zero only to the rounding of differences), or when a pivot is at or below 1e-9 once its rows and columns are equilibrated (Ruiz), so the units of the tears decide nothing, on the sparse path above 200 tears too, where a matrix the diagonal-pivoting sparse factorisation refuses is factorised densely when it is not singular; `constraints.tolerance` replaces the method's tolerances by that tolerance times each output's size (at least 1); the partitioned backend takes no FMU nodes at all (Model Exchange import's limit), so the bits are checked on the serial and thread-pool backends; a run that is continued keeps the outputs its checkpoint stored rather than solving again at its start. Performance gate, ABBA with an identical-binary control (engine compute time, medians of 16 runs each, this M1): heat exchanger counterflow 40 under Euler node by node 513.4 ms before, 512.8 after (control +0.2 %), under Runge–Kutta 4 66.5 and 66.0 (control -0.3 %), Tsit5 6.3 and 6.3; Lotka–Volterra two nodes 18.4 and 18.4; RC network 5.2 and 5.2; Robertson Rodas4 2.8 and 2.8, BDF 2.6 and 2.6; a Model Exchange FMU's output worked out at the stages with no loop, Euler 145.0 and 144.8, Runge–Kutta 4 140.3 and 140.4; and the large-model set's run step (wall time, medians of 12): 20,000 distinct relationships 773.5 and 768.5 ms (control +0.5 %), 200 fireflies all to all 6,476 and 6,458 ms (control +0.1 %), the same as a relationship array 139 and 139 ms: every difference within the control's. Every bundled example's digest is unchanged. A review of stage 1 found seven gaps, each fixed with a test (`tests/engine/modelExchangeLoops.mjs`, `engine/tests/instantSystemTests.cpp`): a solve whose first correction was under the threshold returned its guess unchanged, so the outputs froze under the Stiff Jacobian's differences (Rodas5P at 1e-3 without directional derivatives erred 6.4e-2, Rodas4 solved 516 times instead of 75; now every correction is applied, 7.3e-5 and 80, and solving again at the point kept, its residual the same to the bit, returns the kept values, so an FMU sees its inputs unchanged); a kept Jacobian could accept a wrong iterate on a small correction alone (now also on the residual, else refreshed); a session's restore with states replaced solved from its latest point (now from the checkpoint's values); an FMU's directional derivatives were checked after the start's Jacobian was kept from them (now before, for a model with a ring); there was no accept after a jump by resets alone (now there is, though an FMU reading what a reset changes takes an event that accepted anyway, and Euler solves at global steps, so no run measured differed); the singularity rule depended on the tears' units and was absent above 200 tears (above); and tests were missing for the Stiff methods without directional derivatives, a session's restore, a wrong derivative in a loop, a reset with a loop, two tears (the Lag fixture's second input `v`) and a ring of three. Each extra correction costs one evaluation of the ring per solve, models without a ring unchanged.

**Stage 2 (algebraic states, index 1, every method, and the performance checkpoint) is built (29 December 2026).** A state of kind `"algebraic"` is never integrated: its parts (the node's own terms, relationships' at either end of a two-way one, version 2 programs' outputs) form a residual the instant system solves by Newton wherever the model is evaluated, implicit blocks untorn, with exact Jacobians from the differentiated parts, dense up to 200 unknowns and a sparse LU with a kept analysis above; the start's damped solve, re-solves after resets, live sets and restores (a state given back to a session consistent is kept to the bit, one given back inconsistent is found again), Euler's blocks within one node at its substeps, and the implicit-function-theorem Jacobian for Rodas4, Rodas5P, BDF and the stability pass. The file says `requires: ["algebraicStates"]` with a sentinel per top-level subsystem, so v1.4.15 and v2.3.5 refuse it by name; the structural findings (`algebraicStateEmpty`, `constraintUndetermined`, `constraintRedundant`, `constraintIndexTooHigh`, `constraintThroughHeldPart`, `constraintUnitsDiffer`, `algebraicStartTuned`, `constraintBlockLarge`), every export's refusal by name and gradients left to differences (`constraints`, `constraintsUnderStiff`) are in place, in nine languages; the editor has $0 =$, the state line, "solved together with ›" (worked out before a run as the engine does, relationship arrays' members and Model Exchange FMUs' outputs included), the canvas mark, and the Run dialog's line and summary. Checked: the diode clamp under every method against an independent reference, Runge–Kutta 4 of order 3.97 with the rest algebraic against 0.97 as an Update, the rigid four-bar against the closed form, Robertson as a DAE, the RLC told by relationships, a mixed loop of a Model Exchange FMU and a native gain written as an algebraic state, checkpoints and sessions to the bit, every backend to the bit, the file round trip byte-identical, the web engine within 6e-14 (relative) of the desktop's under every method (`tests/engine/webAlgebraicConstraints.mjs`), and, at relative tolerance 1e-10 against one reference, Konjugate's Rodas5P 7.0e-11 and BDF 6.3e-11, OpenModelica 1.28's IDA 2.7e-9 and DASSL 2.2e-9, Julia's Rodas5P 3.7e-9 and FBDF 2.3e-10 with a singular mass matrix; the bundled examples' digests are unchanged and models without algebraic states time within the identical-binary control's noise. **The checkpoint** (`benchmarks/comparisons`: problems `diodeClamp`, `fourBar` and `diodeLadder500`, the last a resistor–capacitor–diode ladder of 500 algebraic junctions and 500 capacitors with time constants from 10 ms to 1 µs, `benchmarks/electrical/algebraicCircuits/ladder.mjs` with its `DiodeLadder500.mo` and a Julia Radau IIA reference; solve times on this Mac, two rounds): on the diode clamp Konjugate is on a par, Rodas5P at error 6.2e-7 in 4.1 ms against OpenModelica DASSL's 7.9e-7 in 4.8 ms and Julia Rodas5P's 1.3e-6 in 2.7 ms, and at 3e-9 in 7.8 ms against DASSL's 2.2e-9 in 10.5 ms and Julia FBDF's 2.3e-10 in 14.2 ms; on the four-bar 0.9–1.7 ms against Julia's 0.8–1.2 ms (OpenModelica solves it to rounding in 0.6 ms, the angles depending on the crank's alone). On the ladder Konjugate's best Stiff method is about seven times slower than Julia at the same accuracy: Rodas5P 2.54 s at error 2.3e-5 against Julia Rodas5P's 0.37 s at 1.8e-5 and FBDF's 0.35 s at 3.0e-5, and 7.3 s at 1.3e-8 against FBDF's 1.0 s at 2.0e-8 (Konjugate's BDF is slower still, 10.6 s at 3.2e-4); OpenModelica failed it at every tolerance under DASSL and IDA, its torn system of 500 junction voltages going to NaN. Where the time goes (ladder, Rodas5P, sampled): the inner block solves take 4–7 % of the run and the reduced Jacobian $dw/dx$ another 7–12 %, but in state-space form Rodas' matrix is the reduced Jacobian, which is dense (each charge reaches every junction through the block), so factorising it takes 48 % and analysing its dense pattern once 29 % at 1,000 junctions, and the run grows with the cube of the size (500 junctions 3.4 s, 1,000 21 s, 2,000 198 s at 1e-6), where the mass-matrix form keeps the ladder's tridiagonal sparsity. Iterations per solve are 1.8 with absolute tolerances at the junctions' own scale and 2.5–5.4 at tight ones (the diode clamp's charge needs 1e-5 times the relative); a stopping rule accepting a solve by its contraction without the last residual cut them by 10–13 % but lost accuracy (the ladder's error at 1e-6 from 3e-7 to 1.8e-5), so it was not kept, and the solve is unchanged. **The decision, by the triggers as written:** the inner solves do not take a third of the run, but Konjugate's best Stiff method is more than twice as slow as the faster of OpenModelica and Julia on the large circuit, so the mass-matrix form in Rodas4, Rodas5P and BDF is a committed stage, built right after stage 2; under the partitioned backend (four workers, four partitions) the serial block solve takes 5.8 % of the main thread under Rodas5P and 6.6 % under BDF, far under a third, so evaluating large blocks on the executor's workers is not triggered.

**Stage 3 (the way in) is built (30 December 2026), with no engine change.** The component library has two sections, **Acausal electrical** (Ground, Junction, Resistor, Capacitor, Inductor, Voltage source, Current source, Diode) and **Hydraulic network** (Junction, Resistive pipe with Darcy–Weisbach and Colebrook–White, Tank, Pump curve), listed under their own headings (`section` in `assets/componentLibrary/*.json`); a junction's or ground's voltage, a tank's pressure, an element's current are algebraic states, and a junction is drawn as a dot (shape `dot`). A two-terminal element is a bundle with a node of its own (`node` in a bundle template, checked by `src/componentTemplate.mjs`): placing a Resistor between two junctions makes its node at their midpoint, its four pins and their parts, numbered names and the kinds said, as one undo step. Each pin is two directed relationships rather than one relationship with two parts, since a relationship with several equations only sets Update values (`relationshipOutputNotAlgebraic`). The examples **Diode Clamp** (`examples/diodeClamp.kjt`, opens ready to run under Stiff) and **Four Bar Linkage Rigid** (beside the spring version, whose guide now points to it) have guides in every language and recorded digests; the rigid rods hold their lengths within 3e-10 at every sample where the spring rods stray 2.66 % and 2.40 % (`tests/engine/constraintExamples.mjs`). The tutorial "A condition that holds at every instant" starts from the diode clamp with the junction a Rate (`examples/constraints/diodeClampToSolve.kjt`): open the junction, choose 0 =, run, plot. `constraintsMakeStiff` (`src/constraintsStiffness.mjs`) says the engine's stiffness findings in the constraints' words, naming the Rate states they meet, with **Use Stiff** (one undo step), where the model has algebraic states, the method is explicit and the state moving fastest is one the constraints meet. The MSL benchmark has the Cauer filter with algebraic rates (`cauerLowPassAcausal`): each node's rate found by Kirchhoff's current law, each capacitor between nodes a two-way relationship, no inverted matrix; it agrees with the hand-inverted graph to 1.9e-15 under Runge–Kutta 4, keeps order 4.0, and runs under Stiff; it is also a comparison problem (`cauer`) written as flat equations for OpenModelica and Julia. Built from the library's capacitors instead, C1, C2 and C3 form a loop of capacitors (index 2), which the engine refuses by name, so the benchmark uses the algebraic-rates form the proposal describes.

**Stage 8 (the mass-matrix form under Stiff, committed by stage 2's checkpoint) is built (30 December 2026).** Rodas4, Rodas5P and BDF take $M\dot y = F(y, t)$ with $M = \operatorname{diag}(I, 0)$: the algebraic states are integrated beside the Rate states, their rows carry the residuals, and the stage matrix ($M - h\gamma J$ in Rodas, $M/c - J$ in BDF) keeps the model's sparsity, the shift added on the Rate states' rows only. Where the design left a choice, standard practice: in Rodas (Hairer and Wanner VI.4) an algebraic row's right-hand side is its residual plus $h\,d_i\,g_t$, with no coupling to the earlier stages, $M$ being zero there; in BDF (as DASSL and IDA) an algebraic row's Newton correction is its residual, and a fresh table's first difference for an algebraic state is the step times $z' = -g_z^{-1}(g_x \dot x + g_t)$, solved with the order-one matrix; the error estimate includes the algebraic states with their own tolerances, as RODAS, DASSL and IDA do by default (leaving them out was measured: the 500-junction ladder's error at 1e-6 rose from 2.4e-6 to 3.5e-5); the initial step is taken from the Rate states alone. Evaluations give residuals and solve nothing; consistency is kept as before: the instant system is solved at every accepted point and global step end, so samples, checkpoints and restores see consistent values, and at an event after landing, its resets and the re-solve, the method restarting from the solved values when any moved. The same holds at a schedule's corner (revised after review, 30 December 2026): a schedule read by an algebraic state's part or a condition is a breakpoint, as one read by a rate always was, the algebraic states are found again on the step landing there and at a global step starting on one, and a corner within a rounding of a global step's boundary is read on its own side of it, so no step sees a jump that belongs to the next; Rodas4 and Rodas5P now stop after a hundred refused steps in a row, as BDF does, where a step forced onto a sliver of a landing could otherwise be refused for ever. The Jacobian's algebraic rows are the residuals' exact derivatives (`constraintRowDerivatives`), by differences for program parts. **The rule:** `constraints.form` in the run configuration is `"automatic"` (the default), `"stateSpace"` or `"massMatrix"`; automatic takes the mass-matrix form when every Newton block is algebraic states alone (a loop of Model Exchange FMU outputs keeps the state-space form) and the mass-matrix stage pattern has fewer entries than the state-space one, whose reduced Jacobian is dense wherever a block couples many states. Small blocks (the diode clamp, the four-bar, Robertson, the RLC) therefore stay in state-space form, to the bit, and the ladder takes the mass matrix from about ten junctions (five stay in state-space form); the run's constraints summary says which form ran. The exports still refuse constraints until stage 5; their C++ copies and Python ports carry the change, inert. Checked (`tests/engine/algebraicConstraints.mjs`, "The mass-matrix form under Stiff"): the 500-junction ladder under all three methods against its reference, its stage matrix sparse (1,000 unknowns, no dense fallback); both forms agreeing and an unknown form refused; the diode clamp forced into the form; a rerun, a continued checkpoint, the thread-pool and partitioned backends, restoreCheckpoint and restoreState to the bit (restoreState under Rodas5P, the one method that gives its memory back in either form); the bundled examples' digests unchanged and models without constraints within the identical-binary control's time. **Measured** (`benchmarks/comparisons`, solve times, two rounds; the larger ladders added by `KONJUGATE_LADDER_SIZES` against Julia Radau IIA references made the same way): on the 500-junction ladder Konjugate's Rodas5P went from 2.81 s at error 2.3e-5 to 0.37 s at 2.4e-6 and its BDF from 11.7 s at 3.2e-4 to 0.59 s at 1.0e-5, which at matched accuracy is faster than Julia's Rodas5P (0.56 s at 2.9e-6) and on a par with FBDF (0.43 s at 5.0e-6; Konjugate's BDF 0.82 s at 6.7e-7 against FBDF's 0.60 s at 4.4e-7). At 1,000 junctions Rodas5P takes 2.2 s at 6.1e-7 against Julia Rodas5P's 1.7 s at 1.2e-6 and 2.8 s at 1.5e-7, and BDF 3.2 s at 3.0e-6 against FBDF's 2.1 s at 2.6e-6; at 2,000 junctions Rodas5P takes 8.7 s at 3.7e-5 against Julia Rodas5P's 5.9 s at 5.6e-5 and FBDF's 4.1 s at 8.5e-5 (FBDF at 1e-7 and looser did not finish in 25 minutes, in a sparse QR fallback; the 2,000-junction reference agrees with its Rodas5P check to 7.6e-6). Both forms reach the same error at the same tolerance (1,000 junctions, Rodas5P at 1e-6: 7.1e-5 in state-space form, 5.0e-5 in mass-matrix form), and the cost now grows about linearly with the size: Rodas5P at 1e-6 takes 0.37 s, 0.68 s and 1.41 s for 500, 1,000 and 2,000 junctions, where the state-space form took 2.8 s, about 21 s and about 250 s (whole runs for the last two). OpenModelica again gave no result on the ladder at any tolerance. Where the time goes now (1,000 junctions at 1e-9, sampled): the residual evaluations take 44 % under Rodas5P, the solves at accepted points 27 % (48 % under BDF, one per step), the exact Jacobian 12 %, the sparse substitutions 7 % and the factorisations under 1 %; about 40 % of all samples are allocation and freeing inside the instant solver built for each evaluation, the next lever if the ladder needs to be faster. Rodas5P at 1e-3 stops with a step too small on the 1,000- and 2,000-junction ladders, as Julia's Rodas5P does already at 500 (it stops as unstable). The diode clamp and the four-bar run as before, to the bit and in the same time.

**Revised 30 December 2026: conditions are separate from found states.** After stage 3 the app showed what decision 3 costs: a rigid rod's length equation was filed under one of pin C's positions, as if X belonged to the Coupler rod, beside a box inviting "this node's own term" that a pin cannot have. A condition is a different kind of equation from a state's equation or a term a relationship adds, so it now has its own place: a state may be **found** (an unknown with no equation of its own), and a **condition** (left = right, holding at every instant) belongs to the node or relationship that owns it. The balance "0 = sum of what reaches it" stays a kind of state, because there the sum really is the node's. The engine already treats the state an equation is written on as bookkeeping, so its instant system, matching and Newton blocks are unchanged; what changes is the file, the validator's counting, the editor, the canvas, the messages and the entry points. [Conditions and found states](#conditions-and-found-states) gives the design; the mockup was reviewed and accepted the same day. Algebraic states were never in a release (v3.1.3 predates stage 2), so no file needs converting.

## What changed since the first version

Read against master now:

- **Every method the first version planned is built**, and more: Euler node by node (explicit, semi-implicit, Verlet), Runge–Kutta 4, Adaptive (Dormand–Prince 5(4), Tsit5), Stiff (Rodas4, Rodas5P, BDF), chosen in `engine/src/wholeModelIntegration.cpp` (`nodeByNode`, `rungeKutta4`, `dormandPrince54`, `tsit5`, `rodas4`, `rodas5p`, `bdf`). Their headers in `engine/include/konjugate/integrators/` are pasted byte for byte into C++ export. BDF is no longer "planned".
- **Konjugate's own linear algebra exists**: `engine/include/konjugate/integrators/linearSolve.hpp` (`colourColumns`, `DenseLu`, `minimumDegreeOrder`, `SparseLu`) and `stiffSystem.hpp` (`makeStiffSystem`, dense up to `stiffDenseLimit = 200` states, sparse above). The Newton solve below reuses them as they are.
- **Exact Jacobians exist**: every equation is differentiated symbolically once (`differentiateExpression`, `engine/include/jacobianAssembly.hpp`, mirrored operation for operation by `src/expressionDerivative.mjs` for export), with coloured differences for the rest and `jacobian: "check"`. The first version made higher index wait for this; it no longer has to.
- **Outputs worked out at every stage exist.** Model Exchange import built the explicit half of what this proposal needs: an FMU output that is not a state is a *stage value* (`NodeProviderOutputBinding::stageValue`, `engine/include/executionPlan.hpp`), never integrated, worked out before the nodes reading it at every stage, every interpolated point event location asks for (`Simulation::withStageValues`, `switchingValues` in `engine/src/simulationRunner.cpp`) and at every global step's end (`Simulation::afterGlobalStep`), in an order from the FMUs' declared dependencies (`stageValueOrder`, `applyStageValues`, `engine/src/executionPlan.cpp`). A ring of them is refused at compile: `CodedError("modelExchangeRing", "The outputs of 'PlantA' and 'PlantB' depend instantly on each other's inputs, a loop Konjugate cannot solve yet; run one of them in Co-Simulation, or connect them through a state.")`, said in the app as `engine.failure.modelExchangeRing`. [FMI Model Exchange](modelExchange.md) decision 10 refused it because this proposal was deferred.
- **The Stiff Jacobian follows stage values** (`StageValueChain`, `StageValueLink`, `compileJacobianPlan`), with an FMU's directional derivatives (`ProviderEvaluator::nodeJacobian`; the driver's `jacobian()` in `engine/include/konjugate/fmiModelExchangeNode.hpp` gives the derivative of every output, the outputs that are not states included, by every continuous input) or central differences (`nodeDerivativesAt`), and the automatic fallback when they disagree (`checkFmuDerivatives` → `compareNodeDerivatives`, `modelExchangeDerivativesDiffer`). A per-stage memo in the driver (keyed by time and the inputs' bits) lets the stage values and the executor ask the FMU once.
- **Resets and FMU events are one instant**, in rounds (`Simulation::applyInstant`, `instantHook`, `ExchangeEvents`; `engine/include/konjugate/integrators/resets.hpp`, `events.hpp`'s `resetAtEvent`): this is where consistent reinitialisation after a jump goes.
- **Tuning gradients are forward sensitivities under every method** (`engine/src/sensitivities.cpp`, discretise then differentiate), refused in words where not followed (`GradientLimitation`: `updateRing` for a settling ring, `programUnderStiff`, `modelExchangeEvents` and others). A constraint needs one more rule, the implicit function theorem.
- **Settling grew**: settling node programs (`requires: ["settlingNodePrograms"]`), subsystems that settle, the Previous step component that cuts a ring, the validator's `updatesRing` and the run's `ringDidNotSettle` finding (`UnsettledRing`, `SettleGroup` in `executionPlan.hpp`). A ring of settling Updates is still swept, up to its limit (1000 by default), and carries on with the last sweep's values when it does not settle.
- **The editor's left side exists**: `stateOrderControl` in `src/renderer/renderer.mjs` offers $x =$ ("its value, set each step"), $\frac{dx}{dt} =$ ("how fast it changes") and a greyed $\frac{d^2x}{dt^2} =$ (`cards.node.kind.*`). The constraint is one more line in that control.
- **`requires` and sentinels exist**: names in `src/projectRequirements.mjs` (`knownProjectRequirements`), checked by the engine (`checkRequiredFeatures`, `engine/src/wholeModelIntegration.cpp`), each with a row in `tests/releasedVersions.test.mjs` saying what v1.4.15 and v2.3.5 do with it; `sentinelEdge` makes every released app refuse a file at open, as relationship arrays and chunked models do. The first version's "accept that 1.4 integrates the residual as a rate" is no longer necessary.
- **Model Exchange export exists** (`src/fmiModelExchangeCodeGen.mjs`, `engine/include/konjugate/modelExchangeModel.hpp`, `engine/src/fmi2ModelExchangeGlue.cpp`, `fmi3ModelExchangeGlue.cpp`), so constraints must say what they do in an exported ME FMU, and [SSP](ssp.md) export writes ME components as such.
- **Stiff already serves part of the old motivation.** A realistic (stiff) capacitance or spring now runs under Rodas4 or Rodas5P without Euler's step limit. Measured in this revision on the four-bar linkage (`examples/fourBarLinkage.kjt`, 5 s): the rod-length error is the penalty model's, not the method's, 2.60 % and 2.33 % under Runge–Kutta 4, Rodas4 and Rodas5P alike (2.66 % and 2.40 % under Euler). With the rods 100 times stiffer it is 0.27 % and 0.24 %, and 10,000 times stiffer 0.027 % and 0.024 %, at 32,661 Rodas4 steps (4,535 for Rodas5P) where the shipped rods take 2,540. Stiffer springs shrink the error; they never remove it, and stiffness and damping stay knobs with no physical meaning.
- **Two index claims were wrong.** Incompressible continuity among pipes *with inertia* (the pump suction line) is index 2, not 1: the flows are Rate states and the junction pressure appears in no constraint, only in the flows' equations, as a cut set of inductors does in a circuit. And a four-bar whose crank is driven is index 1 *in its positions*: the coupler pin's position is found from the two rod lengths at every instant, with no forces needed. Both are corrected below, and the second means the four-bar's rods can be exact before any index reduction is built.

## The problem

A Konjugate state is a **Rate**, $\frac{dx}{dt} = \sum$, or an **Update**, $x^{+} = \sum$ ([Rates and updates](ratesAndUpdates.md)); an FMU in Model Exchange adds outputs worked out from the stage's values. All three are *explicit*: each says what a value is from things already known. Much of engineering is written instead as **conditions that hold at every instant**, with an unknown that has no equation of its own:

- the currents into a circuit's junction sum to zero, and the junction's voltage is whatever makes them;
- a diode's current is $I_s(e^{V/V_T} - 1)$, so the junction voltage beside it cannot be put on the left of anything;
- a rod keeps two points a fixed distance apart, and a driven linkage's free pin is wherever both its rods allow;
- the fractions of a mixture sum to one;
- two FMUs each pass part of their input straight to their output, connected in a ring, and their outputs are whatever agrees with both.

Each is $0 = g(x, z, t)$ with unknowns $z$ beside the Rate states' $\dot x = f(x, z, t)$: a **differential-algebraic equation (DAE)**. Modelica tools are built around them, and the audience comparing Konjugate with OpenModelica will notice their absence. Konjugate's examples and benchmarks show the cost today: the four-bar's rods drift 2 to 3 %; the pump suction line gives every junction an artificial capacitance and damping that its own investigation found about ten times the real pipe friction; the [Modelica Standard Library benchmark](../../benchmarks/modelica/standardLibrary/benchmark.json) says "Konjugate has no acausal network solver or index reduction", the Cauer filter's capacitance matrix inverted and the drive train's ideal gear removed by hand; and two Model Exchange FMUs with direct feedthrough in a ring do not run at all.

## Decisions in brief

These are the recommendations; the choices among them that matter are listed in [Open questions](#open-questions).

1. **One instant system.** Every value found at an instant from the Rate states -- the stage values Model Exchange already has, and the new algebraic states -- is one structure: residuals, unknowns, a matching, and blocks in dependency order (Tarjan's strongly connected components). A block of one explicit value is evaluated exactly as `applyStageValues` evaluates it today, so every model that runs today runs to the bit; a block that is a ring, or holds an implicit residual, is solved by Newton's method.
2. **Loops between Model Exchange FMUs first** (stage 1). The ring `stageValueOrder` refuses is a block of explicit outputs; solving it needs no new kind, no file change and no editor work, lifts a refusal people meet now, and proves the Newton core against OMSimulator and an exact solution before anything is written in a file.
3. **A third kind of state, "algebraic"** (revised 30 December 2026: [conditions and found states](#conditions-and-found-states) take the equations that are not balances off the states), whose equation is $0 = \sum$ (stage 2): every part reaching it summed into a residual kept at zero. One equation per state keeps the system square by construction, and a two-way relationship's part, added at one end and subtracted at the other, is Kirchhoff's current law with no new mechanism.
4. **Every method, in state-space form.** Wherever a method evaluates the Rate states' derivatives, the instant system is solved first at the same time and Rate states, so every method integrates $\dot x = f(x, z(x, t), t)$ and keeps its order. The integrators' headers are not touched. Under Stiff the Jacobian of that system is assembled by the implicit function theorem, $J = f_x - f_z\, g_z^{-1} g_x$, from the residuals' derivatives, never by differencing through a solve. A mass-matrix form inside Rodas and BDF is kept for later, if measured.
5. **Euler node by node takes part**: blocks are solved where stage values are today, at each global step's end and held through the next step, and a block within one node also at that node's substeps.
6. **Semi-explicit index 1 first; higher index refused by name**, then reduced by differentiation (the symbolic differentiation now exists) and projection after each accepted step. Linear constraints on Rate states (cut sets of inductors, incompressible continuity among inertial pipes, rigid gears) come first within that stage.
7. **Consistent at every instant**: at the start, after every jump (resets, FMU events, Updates replaced, a live parameter set, a twin's states replaced), the instant system is solved again from the values just before. Rate states' start values are fixed; an algebraic state's start value is a guess.
8. **Settling rings may be solved by Newton**, on request, keeping their once-a-step timing (stage 6); swept rings stay the default, so no saved file changes.
9. **The file changes only where a constraint is used**: `kind: "algebraic"` on the state, `requires: ["algebraicStates"]`, and a sentinel relationship so 1.x and 2.x refuse the file at open rather than integrate a residual as a rate.

## What needs implicit constraints

### Engineering cases

| Domain | Example | Constraint | Unknown it finds | Index |
| --- | --- | --- | --- | --- |
| Electrical | A resistor network between capacitors and inductors; an RLC filter drawn as its schematic | Kirchhoff's current law at each junction | the junction's voltage | 1 |
| Electrical | A diode across a junction (the diode clamp below) | Current balance with $I_s(e^{V/V_T} - 1)$ | the junction's voltage, implicitly | 1 |
| Electrical | Capacitors joined through junctions (the MSL Cauer filter, whose capacitance matrix the benchmark inverts by hand) | $C\,\dot u$ coupled across capacitors: an implicit ODE | the capacitors' rates, as algebraic states | 1 |
| Electrical | Two capacitors in parallel, a capacitor across a voltage source; inductors in series with a current source or meeting at a junction | A loop of capacitors, a cut set of inductors | none at the instant | 2 |
| Hydraulic | Resistive pipework (no inertia) between tanks; Hardy Cross networks; Colebrook–White friction | Continuity at each junction; the friction factor's implicit law | the junction's pressure; the friction factor | 1 |
| Hydraulic | Incompressible pipes *with* inertia (the pump suction line without artificial capacitance) | Continuity on the pipes' flows, which are Rate states | the junction's pressure, a multiplier | 2 |
| Thermal | A wall surface with negligible heat capacity | The heat flows into it sum to zero | its temperature | 1 |
| Chemical | Robertson's kinetics with $y_3 = 1 - y_1 - y_2$; charge neutrality (pH); fast equilibria | Mass conservation; equilibrium relations | the fast species | 1 |
| Process | A flash drum; a mixture's fractions | Vapour–liquid equilibrium; $\sum_i x_i = 1$ | a temperature or a fraction | 1 |
| Mechanical | A four-bar or slider-crank whose crank is driven (kinematics) | Rod lengths, from the driven pin to the free one | the free pin's position | 1 |
| Mechanical | A pendulum in Cartesian coordinates; a linkage whose motion comes from forces (the four-bar's dynamics, MSL `MultiBody.Examples.Loops`) | Fixed distances | the rods' forces (multipliers) | 3 |
| Mechanical | Two inertias joined rigidly or by an ideal gear (MSL `Rotational.Examples.First`) | Proportional angles or speeds | the torque between them | 2 or 3 |
| Co-simulation | Two Model Exchange FMUs with direct feedthrough in a ring; a plant and a controller each passing its input to its output | Each output equals what its FMU makes of the other's | the FMUs' outputs | 1 |

### What Updates, settling, stage values and Stiff already serve, and what they cannot

**Already served, staying as they are:** derived quantities read by no Rate within the step (an Update reading the Rate states at $t + h$ is exact at every sample); causal chains settled within a step (the Robotics Toolbox's articulated-body method); rings that are contractions (settling sweeps them to their fixed point); discrete-time logic that means "once a step"; FMU outputs without a ring (stage values, at every stage); and compliance written on purpose, now under Stiff when it is stiff.

**Not served:**

- **Rings that do not settle.** Sweeping is a fixed-point iteration; a resistor network with a source, or a nonlinear ring (a diode, quadratic losses), may converge slowly, not at all, or diverge. Today the run carries on with the last sweep's values and says `ringDidNotSettle`.
- **Unknowns that cannot be put on the left**: the diode's junction voltage, Colebrook's friction factor, a flash drum's temperature.
- **Accuracy under a whole-model method.** An Update is held through every stage ([Integrators, Updates and settling](integrators.md#updates-and-settling)), so a Rate reading even an exact derived value, $y_3 = 1 - y_1 - y_2$, couples at first order whatever the method. An algebraic state is found at each stage from the stage's Rate states and keeps the method's order.
- **No natural direction.** A resistor is one component whichever end decides its current; an Update must pick a direction.
- **Positions held by rods**: no Update makes a rod's length hold, and the penalty spring, even under Stiff, leaves an error that shrinks only as fast as the stiffness grows (measured above).
- **FMU rings**: refused.

## One instant system

### What exists, and what it becomes

Today a Model Exchange FMU's output that is not a state is worked out by `applyStageValues` at the time and states of every evaluation, in `stageValueOrder`'s topological order, before the nodes reading it; it is never integrated (`buildWholeModelPlan` leaves it out of `WholeModelPlan::integrated`) and is written into its state at every accepted step's end. That is a **block lower triangular** solve of an instant system whose every block has one explicit unknown.

This proposal makes it general. The **instant system** of a compiled plan holds:

- **unknowns**: every stage-value output, and every algebraic state;
- **equations**: for a stage-value output $y$, $y - h(\text{inputs})$, with $h$ its FMU's evaluation (explicit: it can be evaluated on its own); for an algebraic state, its residual, the sum of every part reaching it (implicit).

It is compiled once, beside `stageValueOrder` (a new `engine/src/instantSystem.cpp` with `engine/include/instantSystem.hpp`, called from `compileExecutionPlan`):

1. **Incidence.** A row per equation, a column per unknown, an entry where the equation reads that unknown at the instant: through a binding of an equation part (the compiled bindings already list them), a version 2 program's declared dependencies (without them, every input), or an FMU output's `dependsOn` (FMI 2.0 `<Outputs>` dependencies, FMI 3.0 `<Output dependencies>`; none declared means every input). Reads through another unknown are not expanded: they are entries.
2. **Matching.** A maximum matching of equations to unknowns (augmenting paths, in state order, so it is the same every time). An explicit output is matched to itself. A perfect matching means the system is structurally non-singular: index 1.
3. **Blocks.** The strongly connected components of the matched graph (Tarjan's algorithm), in dependency order. A block of one explicit output is evaluated as today, by the same `evaluateNode` call in the same order, so **a model without a ring or an algebraic state gets exactly today's plan and bits**; the new code is not reached. Every other block is a **Newton block**.
4. **Tearing**, for blocks of explicit outputs only: the fewest outputs (in state order, greedily) whose removal leaves the rest in an order; Newton iterates on those, the others evaluated in order inside each residual, as OpenModelica tears its loops. Blocks with implicit residuals are not torn in the first stages.

`applyStageValues` becomes `applyInstantSystem` (the old name kept as its path for explicit blocks), called everywhere `applyStageValues` is called today: `withStageValues`, `switchingValues`, `afterGlobalStep`, `applyInstant`'s `stagedOf`, the sensitivity tracker's `stageValuesMoved`, `evaluateExactJacobian`'s callers. Nothing else in a step changes.

### Newton blocks

- **Residual**: for a torn explicit block, $r = y_t - h_t(y_t)$ over the tear outputs, the others evaluated in order; for an implicit block, the residuals' sum of parts, each part evaluated as the stage executor evaluates it (an equation by its compiled program, a version 2 program by `evaluate()`, an FMU by its driver).
- **Jacobian of the block**, $\partial r / \partial z$: exact where every part reading a column gives derivatives (an equation by `differentiateExpression`, a version 2 program by its `jacobian()`, an FMU by its directional derivatives of outputs by inputs, taken through each binding's transform as `StageValueLink` does), else central differences of the part alone (`nodeDerivativesAt`'s rule, step $\sqrt[3]{\varepsilon}\max(|v|, 1)$). An FMU whose derivatives `compareNodeDerivatives` found wrong at the run's start (`distrustNodeJacobian`) is differenced here too.
- **Linear solve**: `DenseLu` up to `stiffDenseLimit` unknowns, `SparseLu` with `minimumDegreeOrder` above, worked out once per block at compile; a pivot that is zero or not finite is a singular block, said by name.
- **Guess and Jacobian kept from the last accepted point.** Each solve starts from the block's values at the last accepted step (at a global step, the values in the state vector, which a checkpoint holds) and uses the block's Jacobian factorised there, refreshed only through the accepted-step hook (`acceptedStep` in `events.hpp`), which only accepted steps reach. So every solve is a pure function of its time, its Rate states and the last accepted point: the extra evaluations a run with sensitivities, `jacobian: "check"`, the stability pass or event location's bisection makes cannot change what any other evaluation gives, and a run with sensitivities keeps the bits of one without, as [Tuning gradients](tuningGradients.md) requires. If Newton contracts too slowly with the kept Jacobian (a ratio above 0.5 between successive corrections), the Jacobian is refreshed at the iterate for that solve only, and not kept.
- **Converged** when the correction's weighted root-mean-square norm, each unknown scaled by its absolute tolerance plus the relative tolerance times its size, is below 0.01 under Adaptive and Stiff (so the solve's error stays two orders under the step's), or with relative $10^{-10}$ and each state's own absolute tolerance (else $10^{-10}\max(1, |z|)$) under Euler and Runge–Kutta 4; a run configuration may set `constraints: { tolerance, iterationLimit }`.
- **The last evaluation is at the accepted iterate**, so the values written are the parts' values at that point, and the FMU driver's memo, which keeps the last point it was asked at, holds it: the executor's evaluation of the FMU's rates at the same inputs asks the FMU nothing more.
- **Limits**: 50 iterations a solve, 200 at a start or after a jump, with a backtracking line search at a start and after a jump.
- **Failure**: under Adaptive and Stiff a solve that fails throws `StageRejected` (`rodas4.hpp`), and the method rejects the step and tries a smaller one, as for a program's `OutOfDomain`; at a step's start, or under a fixed-step method, the run stops, keeping the samples it has, with a failure naming the block. A run never carries on with an unmet constraint.

### Determinism and backends

Blocks are solved on the calling thread before the stage's executor runs, exactly where `applyStageValues` runs now, with every sum in a fixed order; so the serial, thread-pool and partitioned backends at every worker count give the same bits, as they do for stage values. FMU calls keep the rule Model Exchange import set (one call at a time per loaded library). Evaluating a large block's residual parts on the executor's workers is left for later, if a large network shows the serial solve dominating.

## Loops between Model Exchange FMUs

### What is solved

The ring `stageValueOrder` refuses today is a Newton block of explicit outputs. With the instant system:

- **Matching and tearing** as above: a plant with feedthrough and a proportional controller with feedthrough, in a ring, is one block torn at one output (the plant's, the first in state order), the controller's output evaluated from it inside the residual.
- **The block's Jacobian** is $I - \partial h / \partial y$ through the tear, from each FMU's directional derivatives of outputs by inputs (the driver's `jacobian()` already gives these rows), else differences of each FMU's evaluation. FMI allows an importer to set continuous inputs and read outputs as often as it likes in continuous-time mode and in event mode, so every iterate is a permitted call.
- **The Stiff Jacobian** extends `StageValueChain`: a chain whose output lies in a block gets its columns from the block, $\partial y / \partial x = (I - h_y)^{-1} h_x$, solved with the block's factorisation, exact when every FMU in the block gives derivatives.
- **Discrete outputs** (variability discrete) change only in event mode; between events they are constants and add no entry, so a loop through one is solved only at events (below).
- **Under Euler node by node**, a ring is solved where its outputs are worked out today: at each global step's end in `afterGlobalStep`, held through the next step.

Lifting the refusal changes no file's numbers: no saved model with such a ring has ever run.

### Events, initialisation and checkpoints

- **At an instant** (`applyInstant`), each round first solves the instant system at the round's states, so every FMU's update loop reads inputs that agree with the others' outputs; an FMU whose update changes a discrete output or a state makes the next round solve again, under the existing rounds and cascade limit (`modelExchangeEventsEndless`). This is [FMI Model Exchange](modelExchange.md) question 2's one-round rule, with the loop solved at the start of each round.
- **At the start**, an FMU is in event mode right after `exitInitializationMode`, so the ring is solved there, by the start's damped Newton, before the first indicators are read. Solving it inside initialization mode, which some FMUs do not answer well, is not attempted.
- **Checkpoints** hold the outputs as states, as now; the guess and the factorisation are rebuilt from the restored point, so a continued run gives the uninterrupted run's bits. Nothing joins `solver_state`.

### What stays as it is

A Co-Simulation FMU or a version 1 program can only be stepped or held ([Integrators, Nodes that cannot take stages](integrators.md#nodes-that-cannot-take-stages-fmus-and-stateful-node-providers)): its outputs are constants within a step, so a loop through one is closed once a step (Jacobi), as today, and is never a Newton block. Where such a part is the only route from a constraint to its unknown, the model is refused by name (`constraintThroughHeldPart`, below), offering **Use Model Exchange** for an FMU that offers it and **Convert to version 2** for a program.

### Messages

| Code | When | What it says (example) |
| --- | --- | --- |
| `modelExchangeLoop` (run summary line) | a model has a loop of FMU outputs | "The outputs of 'Plant' and 'Controller' depend instantly on each other; Konjugate solves them together at every stage (1.4 tries each on average)." |
| `modelExchangeLoopDidNotConverge` (run failure) | Newton did not solve a loop within its limit | "At t = 1.20 s the outputs of 'Plant' and 'Controller' could not be made to agree: 'Plant'.y was still 0.003 off after 50 tries. The FMUs may have no consistent outputs here; try smaller steps, or run one of them in Co-Simulation." |
| `modelExchangeLoopSingular` (run failure) | the loop's matrix cannot be factorised | "The outputs of 'A' and 'B' pass each other's values straight through, so nothing decides them (at t = 0 s). Put a gain, a state or another FMU in the loop, or run one of them in Co-Simulation." |

`engine.failure.modelExchangeRing` is retired with its message, kept in the locale files for older results.

## Writing a constraint on the graph

### The choices, weighed

| | A third kind of state, $0 = \sum$ (recommended) | A constraint relationship | A free-standing equation |
| --- | --- | --- | --- |
| Where the unknown lives | it is the state the equation is written on | nowhere: a multiplier must be added | nowhere: unknowns named separately |
| Square system | by construction | only by counting | only by a global count, with "too many equations" as a new error |
| Conservation at a junction | the two-way rule already gives it | a new summing rule | the sum written out at every junction |
| More than two nodes | yes | no: a relationship has two ends | yes |
| One equation per state | yes: a new left side | no | no |
| Engine and file | one new value of `kind` | a new relationship kind | a new top-level entity |

**Recommendation: a third kind of state.** Everything in Konjugate is "a state, and the sum of what reaches it"; an algebraic state keeps that shape and changes only what the sum means.

### A third kind of state

A state with `kind: "algebraic"` is an unknown; its equation is $0 = \sum_j f_{ij} + s_i$, every part reaching it (its node's own part, each relationship's part with its sign at either end of a two-way relationship, a version 2 program's output, an FMU output bound to it) summed into its residual. **The state an equation is written on is bookkeeping, not causality**: a capacitor's current $i_C$ may carry $0 = v_p - v_n - u_C$, which does not contain $i_C$; the matching decides which unknown each residual determines. Writing each residual on a state guarantees the counts agree and gives every residual a home on the canvas, a name in a message and a column in the results. **The residual's unit is its parts' unit**: a junction's voltage (V) carries a residual in amperes; the validator says so where parts disagree.

### Conditions and found states

Revised 30 December 2026, superseding the bookkeeping of the section above for every equation that is not a balance.

- **Three things, never on one row.** A *state's equation* ($x =$, $\frac{dx}{dt} =$, or the balance $0 = \sum$ of what reaches it), a *term* a relationship adds to its nodes' equations, and a *condition*: an equation $\text{left} = \text{right}$ that holds at every instant, owned by a node or a relationship.
- **A found state** (`kind: "found"`) is an unknown with no equation and no parts: the conditions around it pick its value. Its row reads "X position · found by 2 conditions ›", the link listing them. Parts reaching a found state are refused (`foundStateHasParts`), since parts belong in a balance.
- **A balance state** keeps `kind: "algebraic"` and its $0 = \sum$, as built in stage 2: a junction's voltage, a pressure node, a force balance.
- **A condition** is `{ "id", "name", "left", "right" }` in a node's or a relationship's `conditions` list, its two sides written with the same equation editor as every other equation in the app. A relationship's condition reads both its ends' states and its own parameters; a node's reads what its own equations may read. Its residual is $\text{left} - \text{right}$, and the validator checks the two sides' units agree.
- **Counting.** Unknowns are the found and balance states; residuals are the balances and the conditions. The matching and blocks are stage 1's. The structural findings now name owners: too few conditions ("Pin C has 2 found states but 1 condition: add one, or give a state its own equation"), too many ("… 3 conditions: Coupler rod, Rocker rod and Slider rail"), a condition that moves nothing found, a found state nothing can move. Run-time messages name the condition: "Coupler rod's length condition could not be met at t = 1.2 s".
- **Where they are added and listed**: every node and relationship card's Equations tab has two groups, each with its own add button: "States" (**+ State**) and "Holds at every instant" (**+ Condition**) on a node; "Adds to its nodes' equations" (**+ Term**) and "Holds at every instant" (**+ Condition**) on a relationship. **+ Condition** shows, before it is added, whether the counts will balance. The top bar gets **Conditions** beside Nodes and Relationships: every condition, grouped by what is solved together, each group with its count ("2 found · 2 held ✓"); a row opens its owner's card. On the canvas, right-click a node or relationship › **Add a condition…**, and Add › **Condition…** puts one on the selection or asks where. Relationships with conditions are marked "holds · …" and found states "found" before any run. Library parts (the rigid rod, the acausal and hydraulic components) come with their conditions.
- **The left side's control** offers $x =$, $\frac{dx}{dt} =$, **found** ("by conditions elsewhere") and $0 = \sum$ ("the sum of what reaches it is zero"). Choosing either of the last two adds `requires` and the sentinel as before; so does a model's first condition.
- **The examples, library and tutorial** are rewritten so every equation that is not a balance is a condition on its owner: the four-bar's rods hold their lengths, a source holds its voltage across its pins, a capacitor's current is found by its voltage condition. Their digests must stay to the bit or within the recorded error where the reordering of a residual changes rounding.

### The diode clamp

A source $V_s = A\sin(2\pi f t)$ through $R_1$ into a junction $V$, a diode from the junction to ground, and $R_2$ from the junction to a capacitor $u_C$:

| Node | State | Kind | Equation |
| --- | --- | --- | --- |
| Junction | $V$ | algebraic | $0 = \frac{V_s - V}{R_1} - I_s\left(e^{V/V_T} - 1\right) - \frac{V - u_C}{R_2}$ |
| Capacitor | $u_C$ | Rate | $\frac{du_C}{dt} = \frac{V - u_C}{R_2 C}$ |

The junction's own part is the first two terms (the source branch and the diode); the third is $R_2$'s relationship, running both ways between Junction and Capacitor, subtracted at the junction and added, divided by $C$ through its second part, at the capacitor. One residual, one unknown, a block of one with a nonlinear residual: Newton at every stage, usually one or two iterations from the last accepted $V$. OpenModelica 1.28 reports exactly this structure for the same model ("torn nonlinear Equationsystem", one residual variable, $V$), checked in this revision.

### Kirchhoff on the graph

A source $V(t)$ driving a resistor and a capacitor in series, drawn as its schematic: Junction 1 and 2 carry voltages $v_1$, $v_2$ (algebraic, balances of the currents reaching them); Ground carries $v_0$ and $i_0$ ($0 = v_0$ and its balance); the Source carries $i_S$ with $0 = v_1 - v_0 - V(t)$; the Capacitor carries $u_C$ (Rate) and $i_C$ with $0 = v_2 - v_0 - u_C$. The resistor is one two-way relationship whose part $\frac{v_1 - v_2}{R}$ enters Junction 2's balance and leaves Junction 1's. A pin is a relationship with two parts ([Rates and updates, Terms](ratesAndUpdates.md#terms)): the component's current into the junction's balance, the junction's voltage into the component's equation; it is Modelica's `connect()` drawn as an edge. Six residuals, six unknowns, a perfect matching: index 1. The library's Ground, Voltage source, Resistor, Capacitor and Inductor templates hide this bookkeeping.

### A driven linkage, rigid

The four-bar with its crank driven: the crank pin $B$ moves on its circle (Rate states, as now), the coupler-rocker pin $C$ carries $x_C$, $y_C$ as algebraic states, with residuals $(x_C - x_B)^2 + (y_C - y_B)^2 - L_{BC}^2$ and $(x_C - x_D)^2 + (y_C - y_D)^2 - L_{DC}^2$. Two residuals, two unknowns, non-singular away from the linkage's dead points (a crank-rocker driven by its crank has none): index 1. The rods then hold to the solve's tolerance, where they drift 2.6 % today. Newton keeps to the assembly branch the start values choose (the example's start is on its branch to $10^{-4}$). What this does not give is the rods' forces or a pin with mass moved by them; that is the index-3 dynamics, after reduction.

### A fixed sum of fractions, and implicit rates

A mixture with Rate states $x_1$, $x_2$ and an algebraic $x_3$ whose own part is $1 - x_1 - x_2 - x_3$: index 1, found at each stage, so a reaction reading $x_3$ keeps the method's order where an Update would hold it. A body with a configuration-dependent mass matrix, or capacitors coupled through junctions (the Cauer filter), is written with an algebraic state $a$ for each rate: $\dot v = a$ as a Rate, $0 = M(x)\,a - F$ on $a$, index 1 while $M$ is non-singular; this replaces the benchmark's hand-inverted capacitance matrix.

## In the app

### The editor

`stateOrderControl` gains one line, between the Rate and the greyed second derivative:

- $x =$ "its value, set each step"
- $\frac{dx}{dt} =$ "how fast it changes"
- $0 =$ "found at every instant so that this holds" (revised 30 December 2026: **found** and $0 = \sum$, see [conditions and found states](#conditions-and-found-states))
- $\frac{d^2x}{dt^2} =$, greyed until the engine has it

Choosing it makes the state's equation read $0 = \frac{V_s - V}{R_1} - I_s(e^{V/V_T} - 1) \;\boxed{-\,R_2}$, the own part typed in and every other part a chip, as for the other kinds. The closed state line reads "Voltage · V · found at every instant, starts near 0.6 V"; under the equation one line names its block when it has others: "solved together with 3 others ›", which highlights the block on the canvas. Choosing $0 =$ in a file that says no kinds makes it say every state's kind, in one undoable step, as choosing either kind does now, and adds `requires` and the sentinel in the same step; removing the last algebraic state takes both out. A state set by a program or an FMU shows its "set by program ›" line as now; a program's output may land on an algebraic state's residual as a part (a chip), never set it.

### On the canvas

Algebraic states are marked "0 =" on a node's state list, as the other kinds are by their left sides. A library junction is drawn as a small dot; a hand-made node keeps its shape. A block is shown on request (from "solved together with ›" or a finding) by highlighting its nodes and relationships, as a settling ring is highlighted now.

### Entry points

- **The left side's $0 =$**, the one place a constraint is written by hand, in every node's Equations tab (revised 30 December 2026: **+ Condition** on every node and relationship card, the top bar's **Conditions** list, right-click and Add › Condition…, as [conditions and found states](#conditions-and-found-states) says).
- **The library** (stage 3): an "Acausal electrical" section (Ground, Junction, Resistor, Capacitor, Inductor, Voltage source, Current source, Diode) and a "Hydraulic network" section (Junction, Resistive pipe with Darcy–Weisbach and Colebrook–White, Tank, Pump curve); placing a Resistor between two junctions makes it, its pins and their parts in one undo step.
- **Examples** (stage 3): "Diode clamp", the smallest model that needs a constraint, opening ready to run; and the four-bar linkage with rigid rods beside its spring version, its guide giving both rods' errors.
- **A tutorial**, "A condition that holds at every instant", built on the diode clamp: write $0 =$, run, read the junction's voltage.
- **Findings with an action**: `ringDidNotSettle` offers **Solve the ring at once** (stage 6, below); `constraintsMakeStiff` offers **Use Stiff**; `constraintIndexTooHigh` names the rewrite.
- **FMU loops need no entry point**: they simply run, and the run's summary says so.

### The Run dialog and the run's summary

Under Method, a model with algebraic states shows one line: "This model has conditions found at every instant. Every method meets them at each step; Stiff is usually fastest for circuits." The run's summary gains a Constraints line (`results.execution.constraints`): blocks, the largest, Newton iterations per solve, and refreshed Jacobians.

## Structural analysis and diagnostics in plain words

At compile, with no evaluation, the instant system's incidence and matching (above) find, under the native validator (`engine/src/modelValidator.cpp`), on the flat graph after subsystems and components are expanded:

- **an empty residual** (nothing reaches an algebraic state);
- **undetermined unknowns** (no residual can reach them: a circuit without ground);
- **redundant or inconsistent residuals** (no unknown left for them: two voltage sources in parallel);
- **higher index**: an unmatched residual is differentiated structurally, each Rate state it reads replaced by what reaches that state (its equation is the explicit sum of its parts); if that reaches an unknown, index 2; once more, 3. This uses only the bindings.

Structural non-singularity is necessary, not sufficient: a block can be singular at particular values (a dead point), found at run time when the factorisation fails.

| Code | When | What it says (example) |
| --- | --- | --- |
| `algebraicStateEmpty` | nothing reaches an algebraic state | "Junction 3's voltage is found from its equation, but nothing is in it. Connect something to Junction 3, or give voltage a value or a rate." |
| `constraintUndetermined` | unknowns no residual decides | "Nothing decides the voltages of Junction 3 and Junction 4: they reach the rest of the circuit only through each other. Is a ground missing?" |
| `constraintRedundant` | residuals no unknown is left for | "Source A and Source B both fix the voltage between Junction 1 and Ground, so their equations can only both hold if they agree. Remove one, or put a resistance between them." |
| `constraintIndexTooHigh` | index above 1, until reduction is built | "Rod length fixes Bob's x and y, but only a force changes a position, and only through a speed: nothing at an instant can make this equation true. Write the pendulum in its angle, or drive the linkage so its positions are found from its rods." |
| `constraintThroughHeldPart` | the only route from a residual to its unknown is a version 1 program or a Co-Simulation FMU | "Junction 2's balance reaches its voltage only through Pump.fmu, which steps on its own and is held through the step: its output cannot follow the voltage. Use Model Exchange for Pump.fmu." (or "Convert Pump to the current program format.") |
| `constraintUnitsDiffer` | parts of one residual in different units | "Junction 2's balance adds amperes (Resistor) to volts (Capacitor's pin)." |
| `resetOnAlgebraicState` | a reset sets an algebraic state | "Junction 3's voltage is found at every instant, so a reset cannot set it. Reset a state it depends on instead." |
| `algebraicStartTuned` | tuning lists an algebraic state's start | "Junction 3's voltage is found at every instant; its start value is only where the search begins. Tune what it depends on instead." |
| `constraintBlockLarge` (information) | a block of more than a few hundred unknowns | "Junctions 1 to 400 are solved together as one system of 400 equations at every stage; this is the run's largest cost." |
| `constraintStartFailed` (run failure) | the start's solve did not converge | "Konjugate could not find Junctions 1–4's voltages at the start: Junction 3's balance was still 0.02 A off after 200 tries. Check the start values, which are where the search begins." |
| `constraintDidNotConverge` (run failure, or a rejected step under Adaptive and Stiff) | Newton did not meet a block | "At t = 2.31 s Junctions 1–4 could not be found: Junction 3's balance was still 0.02 A off after 50 tries. The circuit may have no solution here, or it may need smaller steps." |
| `constraintSingular` (run failure) | a block's matrix could not be factorised | "At t = 0.84 s the linkage's equations stopped deciding Pin C's position: the linkage is at a point where it can move without anything moving it (a dead point)." |
| `constraintsMakeStiff` (run finding) | an explicit method's steps are limited by what the constraints leave | "This model is stiff where its constraints meet its capacitors: Runge–Kutta 4 needs very small steps here." with **Use Stiff** |

Each finding names states, nodes and relationships by their names, never ids, highlights them, and shows the block. Every code has a locale key with its values as arguments, as the existing findings do, drafted in the nine languages and marked unreviewed.

## Methods

### The rule

**The instant system is solved wherever the Rate states' derivatives are evaluated**, at the same time and Rate states, so every Rate reads unknowns consistent with what it reads of the Rate states. Updates are held through the step to both, as they are to Rates now. Within a global step from $t$ to $t + h$: every state is read at $t$, the unknowns consistent there; the Rate states are integrated, the system solved at every stage; at $t + h$ it is solved from the Rate states reached; the Updates are replaced, reading Rate states and unknowns at $t + h$; and the system is solved once more with the new Updates (as `afterGlobalStep` works out stage values again after the Updates, `restage`). These values are sampled, checkpointed and read by the next step.

### Per method

| Method | How it takes constraints | Order | Built in |
| --- | --- | --- | --- |
| **Euler, node by node** (explicit, semi-implicit, Verlet) | blocks solved at each global step's end and held through the next step, as stage values are; a block whose unknowns and readers all lie in one node also at that node's substeps; Verlet and semi-implicit apply to the node's Rate states only, an algebraic state being no position or speed | first, as today | stage 1 (FMU loops), stage 2 |
| **Runge–Kutta 4** | solved at every stage: RK4 applied to $\dot x = f(x, z(x, t), t)$ | 4, with the solve's tolerance below the step's error | stages 1, 2 |
| **Dormand–Prince 5(4), Tsit5** | solved at every stage; the error estimated on Rate states only (unknowns are functions of them); a failed solve rejects the step; the last stage's solve at $t + h$ is reused by the next step (first same as last) | 5 | stages 1, 2 |
| **Rodas4, Rodas5P** | state-space form: the method sees an ODE whose Jacobian is $f_x - f_z g_z^{-1} g_x$, assembled by the implicit function theorem from exact or differenced parts, and $f_t - f_z g_z^{-1} g_t$ for its time derivative where `exactTime` holds; the pattern (`makeStiffSystem`'s reads) expanded through blocks, as `stageReads` already expands through stage values | 4, 5 (Rosenbrock methods keep their order on an ODE with an exact Jacobian; the solve's tolerance two orders under the step's) | stages 1, 2 |
| **BDF** | state-space form, its Newton on the Rate states with the same reduced Jacobian, kept across steps as now while it converges | variable, 1 to 5 | stages 1, 2 |

**No method is refused for index 1.** What can be unsuitable is method and model: removing a fast time constant often leaves a stiff model, and an explicit method then takes tiny steps; `constraintsMakeStiff` says so with **Use Stiff**.

### State-space form or mass matrix

| | State-space form (recommended first) | Mass-matrix form in Rodas and BDF |
| --- | --- | --- |
| Idea | Newton for $z$ inside every evaluation; every method sees an ODE | algebraic rows enter the factorised matrix $M/(h\gamma) - J$ with $M = \mathrm{diag}(I, 0)$; no inner Newton |
| Integrators | untouched, so exported headers and every number they give stay as they are | Rodas4, Rodas5P and BDF changed, with their exported C++ and Python ports |
| Cost | an inner Newton at every stage (usually 1 or 2 iterations from the last accepted point, one for a linear block) | one larger factorisation a step, none inside stages |
| Every method alike | yes | Stiff only; explicit methods still need the inner solve |
| Robustness | a stage whose inner solve fails rejects the step | Rodas was designed for index 1 in this form; no inner failure |
| What other tools do | Modelica tools' exported ME FMUs (solved inside the FMU) | DASSL, IDA, Julia's Rodas with a mass matrix |

**Recommendation (accepted): state-space form for every method**, with the mass-matrix form decided by the measured checkpoint in stage 2 ([Performance](#performance)), not left open. It keeps one rule for every method, leaves the integrators and their exported copies byte for byte, and makes the bit-identity of existing models a matter of not reaching new code. Julia's Rodas5P with a singular mass matrix serves as an independent check of the numbers (below).

## Events and resets

- **Switching conditions reading an unknown** are evaluated with the instant system solved at the point event location asks for (the step's interpolant gives the Rate states; `switchingValues` solves in its own copy, as it works stage values out now). Unknowns are never interpolated.
- **Resets may read unknowns** and may not set them (`resetOnAlgebraicState`).
- **Consistent reinitialisation after a jump.** In `applyInstant`, each round's resets read the states and the unknowns just before it; after the round's resets and FMU updates are applied, the instant system is solved from the new Rate states, with the values just before as the guess and the start's damped Newton; the next round, and the indicators read again after the instant, see consistent values. At index 1 there is no choice to make: $z$ is a function of $x$, so a jump of $x$ moves $z$. Under Euler, node by node, the same at a substep's end for a block within the node, and at the global step for the others.
- **Rounds and cascades**: an unknown that changes in a round counts as a change of what conditions read, under the existing limit.
- **Crossings** ($x \nearrow 1$) on an unknown fire along the flow only, as on any value; a jump of an unknown caused by a reset is a jump, not a crossing, as for a Rate state.
- **After reduction** (stage 7), a reset that jumps a constrained Rate state (a pendulum's speed) is followed by projection onto the hidden constraints, which is what an impact does.
- **Structure that changes at events** (ideal diodes and switches) stays out.

## Consistent initialisation

**Index 1.** Before the first step, with every Rate state at its start value, every Update at its, and every FMU in event mode after initialization, the instant system is solved block by block with damped Newton, each algebraic state's stored `initialValue` its first guess. An algebraic state's start value is a guess, as a settling Update's stored value is now. If the solve fails, the run does not start (`constraintStartFailed`). Rate states' start values are fixed; no constraint moves them at index 1.

**Several solutions.** A quadratic constraint can be met in more than one way (the four-bar's two assembly modes, a tunnel diode). Newton finds the one nearest its guess and follows it; the help says so, and the start values choose the branch.

**After reduction** (stage 7), hidden constraints restrict Rate states too ($x v_x + y v_y = 0$ for the pendulum), so a Rate state may be marked **starts near** (`initialValueFixed: false`, written only when false) and moved the least distance that meets them, the run saying how far (`constraintStartAdjusted`); fixed values that cannot meet them are refused (`constraintStartInconsistent`), never quietly moved.

## Checkpoints, continue, the live session and the twin

- **Checkpoints**: unknowns are states, so `ResultCheckpoint` holds them; the guess and factorisation are rebuilt from the restored point, nothing joins `solver_state`, and a run continued from a checkpoint gives the uninterrupted run's bits (`tests/engine/checkpointBudget.mjs`'s rule). A restore without state overrides solves nothing: the stored values are the uninterrupted run's.
- **A live parameter set or a schedule's corner** lands at a global step, after which the system is solved again; a change that leaves it unsolvable stops the run naming the parameter.
- **A twin's restore with states replaced** (`Restore { time, stateOverrides }`, `applyRestoreEvent`) is a jump: the system is solved again, measured Rate states fixed. An override of an algebraic state is refused by name: it is found, not set.
- **The state estimator** corrects Rate states only; unknowns are found again after each correction.

## Sensitivities and tuning gradients

For a solved block, the implicit function theorem gives the unknowns' sensitivities from the Rate states': $S_z = -g_z^{-1}(g_x S_x + g_p)$, one solve with the block's factorisation per tuned parameter at each stage. The rates' tangent then reads $f_x S_x + f_z S_z + f_p$, which is what [Tuning gradients](tuningGradients.md) differentiates under each method. The gradient is exact for the solution the solve converged to, within its tolerance.

| Method | Built in | Meanwhile |
| --- | --- | --- |
| Euler node by node, Runge–Kutta 4, Dormand–Prince 5(4), Tsit5, BDF | stage 4 (FMU loops and algebraic states alike) | `sensitivitiesUnsupported` gives the new reason `constraints` ("Some values are found at every instant, which the gradient does not follow yet"), or `modelExchangeLoop` for an FMU loop, and the fit differences those parameters, as today for a settling ring (`updateRing`) |
| Rodas4, Rodas5P | not before a model needs it | a Rosenbrock step's tangent needs the Jacobian's own derivative, here through $z(x)$ the second derivatives of every residual; left to differences with the reason `constraintsUnderStiff`, as `programUnderStiff` leaves an FMU under Rosenbrock today |

A parameter reaching a block through an FMU follows the FMU rules that exist (`nodeProgramRule`: events, discrete outputs, start). A jump at an instant re-solves the system; the tangent across it follows the reset rules already built, with the unknowns' tangent found again from the new $S_x$.

## Stability analysis

The whole-model pass (`assessWholeModelStability`, and `assessStabilityWithFmus` at a run's start with FMUs) takes the reduced Jacobian from the same assembly the stiff methods use, so its eigenvalues are those of the dynamics the constraints leave, and it reports when the constraints are what makes the model stiff (`constraintsMakeStiff` before a run). The node-by-node pass reduces each node's local Jacobian by the blocks within the node; a block spanning nodes is held, as other nodes' states are. Built with the Jacobian: stage 1 for FMU loops, stage 2 for algebraic states.

## Programs and FMUs

- **A version 2 program** is pure in `evaluate()`, so it may be called at every Newton iteration and differenced; its memory changes only in `advance()` after an accepted step. Its declared dependencies sharpen the incidence; its `jacobian()`, when given, is used.
- **A version 1 program** is held under the whole-model methods and evaluated once a substep node by node; it is a constant within every solve and adds nothing to the incidence (`constraintThroughHeldPart` where it is the only route).
- **A Co-Simulation FMU** likewise; **a Model Exchange FMU** takes part fully, as above.
- **A node program cannot set an algebraic state**; its outputs may add parts to a residual.
- **A fitted part in use as its equations** is equations, and takes part as any.

## The web edition

The web engine is the same C++ built with Emscripten (`out/engineWeb/konjugateEngine.js`, `src/webEngineAdapter.mjs`), so the instant system, Newton and the LU need nothing new there; algebraic states run on the web from stage 2. FMUs are desktop-only, so FMU loops do not arise on the web; a model with one is refused there as any FMU node is.

## Code export, FMU export and SSP export

**C++ and Python export** reproduce the engine's arithmetic or refuse by name. The Newton block becomes a plain C++ header beside the integrators, `engine/include/konjugate/integrators/instantSolve.hpp` (block order, residual callbacks, the kept-Jacobian rule, the stopping rule), pasted in with `linearSolve.hpp` as the stiff methods paste theirs, with a line-for-line Python port; the residuals are written from the same compiled parts (`cppStageLambdas` gains the solve before the rates). Until stage 5, a model with algebraic states is refused by name (`codeExport.constraints`: "This model has values found at every instant (Junction 1's voltage); exporting them as code comes in a later version."). The existing `codeExport.algebraicCycle` message, which means setsValue terms, is reworded to say Updates, so "algebraic" means one thing to a reader. FMU nodes stay refused in exported code (`refuseFmuNodes`), so FMU loops never reach export.

**Co-Simulation FMU export** runs the same solve inside `fmi2DoStep` / `fmi3DoStep`; algebraic states may be outputs (a junction's voltage, a linkage pin's position); a changed parameter makes the next step solve first; the FMU state holds the unknowns, which are the next solve's guess. Refused by name until stage 5 (`fmiExport.constraints`).

**Model Exchange FMU export** (`generateFmiModelExchangeModel`) keeps the continuous states the integrated Rate states; the unknowns are solved inside the generated model before every derivative, indicator and output it gives, which is what an exported Modelica FMU does with its loops. Its directional derivatives use the reduced Jacobian through the implicit function theorem, `providesDirectionalDerivative` only when every column is exact; event updates solve the system again after their resets. Refused by name until stage 5.

**SSP export** (`src/sspExport.mjs`) has two forms. With the Konjugate project inside, nothing changes. With each component its own FMU: a block lying within one component is solved inside that FMU; a block spanning components would leave an algebraic loop between FMUs for the host to solve, which OMSimulator can and most hosts cannot, so in stage 5 it is refused by name (`sspExport.constraintAcrossComponents`, naming the block and the components), and the project-inside form offered. A ring of Model Exchange components (stage 1) is written as it is, since that is the system's meaning, with a report line: "The outputs of 'Plant' and 'Controller' depend instantly on each other: a tool running this system must solve that loop (OMSimulator does)."

## Higher index: refuse first, then reduce

**Refuse first.** A higher-index model given to an index-1 solve does not fail cleanly: the block is singular, or the method loses its order, or a constraint drifts. `constraintIndexTooHigh`, saying why and what to write instead, ships with index 1.

**Reduce later (stage 7).** Pantelides' algorithm, specialised to the semi-explicit form, finds which residuals to differentiate and how often. The total time derivative of a residual, $\dot g = g_x \dot x + g_t$, is built from `differentiateExpression`'s partial derivatives and the Rate states' equations, so it needs no new differentiation code, only expression composition; a residual whose part is a program, or reaches the unknown only through an FMU, cannot be differentiated and is refused (`constraintNotDifferentiable`). Two ways to integrate what results:

| | Differentiate and project (recommended) | Dummy derivatives (Mattsson and Söderlind) |
| --- | --- | --- |
| Idea | integrate the index-1 system of the most-differentiated residuals; after each accepted step, move the Rate states the least distance, weighted by their tolerances, back onto every original and intermediate constraint | keep every constraint and derivative; demote as many states to algebraic as there are extra equations, chosen dynamically |
| Choices | none | which states to demote, changing as the system moves (an event with reinitialisation) |
| Where it acts | at accepted steps, through the accepted-step hook; deterministic | inside every step |
| Drift | removed at every accepted step | none |
| Order | kept (coordinate projection; Hairer, Lubich and Roche; Ascher and Petzold) | kept |

**Recommendation: differentiate and project**, with dummy derivatives only if the MSL comparisons find a model projection handles badly. Baumgarte stabilisation is not proposed: its gains are knobs and make the system stiff, the faults of the penalty spring.

**Linear constraints on Rate states come first within stage 7**: a cut set of inductors, a loop of capacitors, incompressible continuity among inertial pipes, a rigid gear at the speed level. Their derivative is linear and exact, and every Runge–Kutta and Rosenbrock method preserves linear invariants to rounding, so projection is only a safeguard there. This covers the incompressible pump suction line and the MSL drive train's gear before the nonlinear mechanics of the Cartesian pendulum and a linkage driven by forces.

## Settled Updates solved by Newton

A ring of settling Updates is the instant system of the update phase: $u = F(u)$, solved once a global step. Sweeping it is the default and stays so, since changing it would change the numbers of every saved model with a ring. On request, a node or subsystem that settles may **solve its rings at once**: the ring (`SettleGroup` with `ring`) becomes a Newton block on $u - F(u) = 0$ in `applyUpdates`, with the same machinery, timing unchanged (once a step, at the update instant). The Numerics tab's "Settle within the step" gains "Solve rings at once (finds them together where sweeping may never settle)"; the file says `numerics.settleRings: "solve"` only when chosen, with `requires: ["solvedSettlingRings"]` (v2.3.5 refuses at run; 1.x sweeps, which the released-versions table records). `ringDidNotSettle` offers it as **Solve the ring at once**, one undoable step that says the numbers change. A ring through a version 1 program or a Co-Simulation FMU cannot be solved so, and the option says why. Its gradient follows by the implicit function theorem too (lifting `updateRing` for such rings, stage 6).

This is deliberately not "make them constraints": an Update means once a step, and a ring of discrete-time values that does not settle wants its fixed point at the instant, not a value found at every stage. A person who wants the latter chooses $0 =$.

## File format and backwards compatibility

The hard rule: every file a released version wrote opens and gives the same numbers to the bit; a file this version writes without the new features is byte for byte what the version before wrote; new fields are written only when used. A model with no algebraic state and no FMU loop compiles to today's plan: the instant system has only explicit blocks and takes today's path.

| Change | Written when | Older files here | This version's files in v2.3.5 | In v1.4.15 |
| --- | --- | --- | --- | --- |
| A state's `kind: "algebraic"` | only on an algebraic state | absent | refused at open by the sentinel (and by `stateKindInvalid` and `requires`) | refused at open by the sentinel |
| `requires: ["algebraicStates"]` and a sentinel relationship first in `edges` (`sentinelEdge`) | while any algebraic state is in the model | absent | refusedAtOpen | refusedAtOpen |
| A state's `kind: "found"`, and `conditions` on a node or relationship (revised 30 December 2026) | only where used | absent | refused at open by the sentinel | refused at open by the sentinel |
| A Rate state's `initialValueFixed: false` (stage 7) | only when false | absent: fixed | covered by the sentinel | covered by the sentinel |
| A run configuration's `constraints: { tolerance, iterationLimit }` | only when set | absent: defaults | ignored | ignored |
| A node's or subsystem's `numerics.settleRings: "solve"` (stage 6) | only when chosen | absent: swept | refused at run (`requires: ["solvedSettlingRings"]`) | runs swept, as recorded |
| An FMU loop | nothing is written | refused before | refused at run (`modelExchangeRing`) | no Model Exchange |

**Why a sentinel.** Without it, v1.4.15, which reads no `requires` and no `kind`, would integrate a residual as a rate and give wrong numbers silently; arrays and chunked models already use the sentinel for the same reason. Each new name gets its row in `tests/releasedVersions.test.mjs` and `knownProjectRequirements`, and the engine's `knownRequirements`.

**Pasting and components**: content with algebraic states pasted into a file adds the kinds, `requires` and the sentinel in the same undoable step.

**Results**: algebraic states are recorded as states; older versions open such a result and play it, and a continued run is refused by the model's sentinel. The execution summary's constraints and the new findings are skipped as unknown fields.

## Performance

The engine has to stay fast. Three rules follow, each a gate every stage passes before it is committed.

### Models without constraints: no slower, to the bit

Nearly every model today has no constraint and no FMU loop; for them the instant system must cost nothing measurable. Structurally it does not: the incidence, matching, blocks and tearing are compiled once per run in `compileExecutionPlan`, and at run time a plan whose blocks are all single explicit values calls exactly today's `applyStageValues` path, with one branch on a flag the plan sets at compile. Because "should" is not enough, it is measured: **every stage times the engine's own benchmarks before and after** (`benchmarks/performance.mjs` and the large-model set in `benchmarks/largeModels`), at least one whole-model model and one node-by-node model, with ABBA ordering so a warm or throttled machine does not decide the result, and identical-binary controls to bound the session's noise. A difference beyond that noise is a regression and the stage is not committed until it is gone. The digests keep the bits.

### Models with constraints: cost per evaluation, and steps saved

Each evaluation of a model with a block solves that block first. With the kept Jacobian and the last accepted point as the guess, a block typically takes one to three residual evaluations and no new factorisation, so an evaluation costs roughly two to three times what it did; the run's summary counts the iterations per solve, so this is visible in every run, not assumed. Against that, the workarounds constraints replace are slow: the four-bar's penalty rods made 10,000 times stiffer still drift 0.027 % and take 13 times Rodas4's steps (measured above), while a constraint lets the step follow the motion. Gradients reuse the block's factorisation (the implicit function theorem needs the same matrix), so they add little. The equations' interpreter cost (about 14 ns a term, measured in the grid profile) is paid once more per Newton iteration, which is why the exact symbolic Jacobians, not differences, are the default for every part that has them.

### The nested solve under Stiff, and the measured checkpoint

State-space form puts a Newton solve inside every evaluation. Rodas4 and Rodas5P have no Newton iteration of their own, so they pay one inner solve per stage. BDF does have its own Newton, so under BDF the inner solve runs inside each of BDF's iterations, and on a large stiff circuit that nesting multiplies the cost; DASSL, IDA and Julia's Rodas with a mass matrix avoid it by solving states and constraints in one factorised system. OpenModelica's default (DASSL, with algebraic loops torn and solved inside each function evaluation) uses the nested form this proposal starts with, so the start is on a par with the tool this audience compares against, but it is not the fastest design for very large stiff models.

That is decided by measurement in **stage 2**, not left open:

- **Benchmarks**, added to the benchmark suite with their references: the diode clamp, the rigid four-bar, the FMU plant–controller loop (stage 1), and a **large stiff circuit** of several hundred to a few thousand junctions (a resistor–capacitor–diode ladder generated by `benchmarks/generateModels.mjs`, with its OpenModelica model), each timed in Konjugate (Rodas5P and BDF), in OpenModelica 1.28 (DASSL) and in Julia (Rodas5P with a singular mass matrix, and FBDF), at matched accuracy against a tight reference.
- **The trigger**: if on the large circuit the inner solves take more than a third of Konjugate's run time, or Konjugate's best Stiff method is more than twice as slow as the faster of OpenModelica and Julia at the same accuracy, the mass-matrix form in Rodas4, Rodas5P and BDF becomes a committed stage, built right after stage 2, with its exported C++ and Python ports and the integrators' bit-identity for models without constraints kept.
- **Parallel blocks**: blocks are solved on the calling thread so every backend gives the same bits. If the same benchmark under the partitioned backend shows the serial block solve taking more than a third of the run, evaluating a large block's residual parts on the executor's workers (in a fixed summation order, so the bits stay the same at every worker count) becomes a committed stage too.

The measured numbers and the decision are written into this proposal's status when stage 2 ends.

## Verification

Every check runs against the [benchmark suite](../../benchmarks/README.md)'s rules (committed models, exact or independent references, thresholds in each `benchmark.json`), and each stage adds its tests to `scripts/engineTestScripts.mjs` (`npm run test:modelExchangeLoops`, `npm run test:algebraicConstraints`) and the release checks.

### Unchanged, to the bit

Every bundled example's digest and every benchmark threshold; the Logistics and Robotics Toolboxes' engine runs recorded and hashed before and after each stage; every Model Exchange test (`fmiModelExchangeImport`, `fmiModelExchangeEvents`, `fmiModelExchangeJacobians`, `fmiModelExchangeExport`, `sspModelExchange`); a file saved without the features byte-identical to the previous version's; a run with sensitivities equal to one without.

### Against other tools

- **The ME FMU loop** (stage 1): a plant with feedthrough, $\dot x = -x + u$, $y = x + \tfrac12 u$, and a proportional controller with feedthrough, $u = 2(r - y)$, each built as a Model Exchange FMU (FMI 2.0 and 3.0) by native OpenModelica (`KONJUGATE_OPENMODELICA_HOME`), connected in a ring. Its exact solution is $y = (x + r)/2$, $\dot x = r - 2x$, $x = \tfrac r2(1 - e^{-2t})$. Konjugate under every method against the exact solution, with Runge–Kutta 4's order measured at 4; against OpenModelica simulating the same equations as one model (which tears the loop); against OMSimulator running the two FMUs as an SSP with its loop solver (`--algLoopSolver=kinsol`, `KONJUGATE_OMSIMULATOR_PYTHON`); and the singular ring (two Reference FMU Feedthroughs, $y = u$) refused by `modelExchangeLoopSingular`. FMPy, which does not solve loops, checks each FMU's outputs alone. A mixed loop (stage 2) closes the ring through a native gain written as an algebraic state.
- **The diode clamp** (stage 2): against OpenModelica 1.28 at tolerance $10^{-12}$ with IDA (a first reference made in this revision with DASSL at $10^{-10}$: $u_C(0.1\,\text{s}) = -2.0258465876658$ V, OpenModelica solving $V$ as a torn nonlinear system of size 1); against Julia (`~/.konjugate-benchmarks/julia-1.13.4`, `benchmarks/comparisons/julia`) running Rodas5P with a singular mass matrix, an independent check that the state-space form gives the mass-matrix numbers; and the method's order observed (Runge–Kutta 4 between 3.9 and 4.1).
- **The rigid four-bar, kinematic** (stage 2): pin C against the closed form (the intersection of two circles), the rod lengths at every sample within the solve's tolerance against the spring version's 2.60 % and 2.33 %, and against OpenModelica on the same planar equations.
- **Robertson as a DAE** ($y_3$ algebraic): against `benchmarks/chemistry/robertson`'s reference to $t = 10^{11}$ under Rodas4, Rodas5P and BDF, equal to the ODE form within tolerance.
- **The acausal RLC and Cauer circuits** (stages 2 and 3): `benchmarks/electrical/rlcCircuits` drawn as schematics, equal to the causal models within tolerance with every balance below tolerance at every sample; the MSL Cauer filter with algebraic rates in place of the hand-inverted matrix, against the Modelica Association's published reference the benchmark already holds.
- **Updates against algebraic states**: the fraction sum as an Update and as an algebraic state under Runge–Kutta 4, the Update's coupling of order 1 and the algebraic state's order 4.
- **Higher index** (stage 7): the pendulum in Cartesian coordinates against `benchmarks/mechanical/pendulum`'s reference and against OpenModelica's own index reduction of the same Cartesian model, with $x^2 + y^2 - L^2$ and $x v_x + y v_y$ below tolerance at every sample; the incompressible pump suction line against a SciPy Radau reference of its index-1 form (`benchmarks/reference/generateReferences.py`) and OpenModelica; the MSL drive train with its ideal gear against the published reference; Andrews' squeezing mechanism (IVP Test Set) as the stress case.

### Round trips

- **The file**: a model with algebraic states saved, reopened and saved again, byte-identical, running to the same bits; v1.4.15 and v2.3.5 refusing it at open (`tests/releasedVersions.test.mjs`); removing the last algebraic state taking `requires` and the sentinel out, the file then byte-identical to one never given them.
- **Checkpoints**: a run to $T$ equal to a run to $T/2$ continued, across an event with a re-solve, under every method, with an FMU loop and with algebraic states.
- **Code export** (stage 5): C++ and Python export of the diode clamp, the acausal RLC and the rigid four-bar reproducing the engine's samples to the bit, under every method, as `test:multiplyAddRounding` and the fidelity checks already require.
- **FMU export and back** (stage 5): the diode clamp exported as a Co-Simulation FMU, added back and run, equal to the engine's run (`test:fmiRoundTrip`'s rule); exported as a Model Exchange FMU, validated and simulated by FMPy (`KONJUGATE_FMPY_PYTHON`, CVODE) and by OMSimulator, and imported back for Model Exchange, equal to the engine's run of the original to the bit under Runge–Kutta 4, Tsit5 and Rodas4 with the absolute tolerance equal to the relative, as the Model Exchange round trip does now; its directional derivatives against the engine's reduced Jacobian through `rateProbe`.
- **SSP and back**: the FMU loop as an SSP opened by OMSimulator and by Konjugate, both equal to the engine within tolerance and Konjugate's to the bit; an SSP export refusing a block across components by name.
- **The web**: the diode clamp and the rigid four-bar in the web engine against native, as the web edition's existing checks compare runs.

### Determinism, the editor and messages

Bits identical across serial, thread-pool and partitioned backends at several worker counts with an FMU loop and the acausal RLC; each structural case as a unit test with its message text (no ground, two sources in parallel, a capacitor across a source and the Cartesian pendulum refused by index, a resistor ladder of blocks of one, a mesh as one block); interaction scenarios for choosing $0 =$ in the Equations tab, the block shown from "solved together with ›", the diode clamp example running, "Use Stiff" from the finding, and (stage 6) "Solve the ring at once" from `ringDidNotSettle`, each checked from the user's seat by screenshot.

## Staged plan

Each stage ships on its own with its tests, its entry point, every existing digest unchanged, and the [performance](#performance) gate passed: models without constraints no slower, measured with ABBA timing.

1. **The instant system and FMU loops.** `engine/src/instantSystem.cpp` (incidence, matching, blocks, tearing), Newton blocks with the kept-Jacobian rule, `applyInstantSystem` in every place `applyStageValues` is called, the block-aware `StageValueChain` for Stiff and the stability pass, loops solved in each round of an instant and after initialization, Euler at global steps; `modelExchangeRing` lifted, the loop messages, the run summary line, SSP export's report line. Gradients through a loop left to differences (`modelExchangeLoop`). Tests: the plant–controller loop against its exact solution, OpenModelica and OMSimulator; the singular ring; checkpoints across events with a loop.
2. **Algebraic states, index 1, every method, and the performance checkpoint.** `kind: "algebraic"` in the codec, the validator and the engine, `requires` and the sentinel; residuals as Newton blocks with equation and program parts; the structural findings, `constraintIndexTooHigh` included; the start's solve; re-solves after jumps, Updates, live sets and restores; the reduced Jacobian for Rodas4, Rodas5P and BDF and the stability pass; the web; the editor's $0 =$, the state line, "solved together with ›", canvas marks, the Run dialog's line and summary; every export refused by name; gradients left to differences (`constraints`). Tests: the diode clamp, the rigid four-bar (kinematic), Robertson, the acausal RLC, the fraction-sum order study, the mixed FMU loop, the file round trip.
3. **The way in.** The acausal electrical and hydraulic library sections, junctions as dots, the Diode clamp example and the four-bar's rigid version with their guides, the tutorial, `constraintsMakeStiff` with **Use Stiff**, the acausal Cauer filter in the MSL benchmark.
4. **Gradients.** The implicit function theorem in the sensitivities of Euler, Runge–Kutta 4, Dormand–Prince 5(4), Tsit5 and BDF, for FMU loops and algebraic states; `constraintsUnderStiff` under Rosenbrock. Tests: tuning gradients against whole-run differences on the diode clamp and the FMU loop, and a fit round trip.
5. **Export.** The pasted Newton header and its Python port; C++, Python, Co-Simulation and Model Exchange FMU export; SSP export's rule for blocks across components. Tests: the export and FMU round trips above, FMPy and OMSimulator on the exported FMUs.
6. **Settling rings solved by Newton.** `numerics.settleRings: "solve"`, its Numerics line, `ringDidNotSettle`'s action, its gradient.
7. **Higher index.** Structural differentiation into reduced residuals, projection at accepted steps, starts near, projection after jumps; linear constraints on Rate states first (the incompressible pump suction example beside its artificial-compressibility version, the MSL gear), then the Cartesian pendulum, a linkage driven by forces with its rods' forces, "Rigid rod" and "Revolute joint" templates, Andrews' squeezing.
8. **Decided by stage 2's measurement** ([Performance](#performance)): the mass-matrix form in Rodas and BDF and residual parts of large blocks evaluated on the executor's workers, each built right after stage 2 if its trigger is met. **Only if measured later**: tearing of implicit blocks; gradients under Rosenbrock; dummy derivatives.

### What is built when, and refused by name meanwhile

| Area | FMU loops | Algebraic states | Meanwhile |
| --- | --- | --- | --- |
| Euler, Runge–Kutta 4, Adaptive, Stiff | 1 | 2 | `modelExchangeRing` until 1 |
| Events, resets, reinitialisation | 1 | 2 | -- |
| Checkpoints, continue, live, twin | 1 | 2 | -- |
| Stability analysis | 1 | 2 | -- |
| Sensitivities, tuning gradients | 4 | 4 | reasons `modelExchangeLoop`, `constraints` (differences); `constraintsUnderStiff` under Rosenbrock until measured |
| Web edition | no FMUs on the web | 2 | -- |
| C++ and Python export | FMU nodes not exported | 5 | `codeExport.constraints` |
| Co-Simulation and Model Exchange FMU export | FMU nodes not exported | 5 | `fmiExport.constraints` |
| SSP export | 1 (written, with a report line) | 5 (within a component; across components refused) | `sspExport.constraints` until 5, then `sspExport.constraintAcrossComponents` |
| Settling rings by Newton | -- | 6 | rings swept, `ringDidNotSettle` |
| Higher index | -- | 7 | `constraintIndexTooHigh` |
| Version 1 programs, Co-Simulation FMUs as the only route | held | held | `constraintThroughHeldPart`, for good |

## Risks and costs

- **Inner Newton at every stage costs** evaluations, FMU calls above all. The kept Jacobian and the last accepted point as the guess keep most solves to one or two iterations; the summary counts them, and stage 2's measured checkpoint decides the mass-matrix form ([Performance](#performance)).
- **FMUs vary.** Some misbehave when their inputs are set many times at one time point, which the standard allows; their errors come back in their own words through the run-failure path, and the Reference FMUs and OpenModelica FMUs cover the common cases.
- **Branches and dead points.** Newton follows the nearest solution, and a linkage at a dead point is singular; both are said by name, and the start values choose.
- **A larger plan.** The instant system touches compile, every place stage values are worked out, the Jacobian assembly and later the sensitivities; the rule that explicit blocks take today's path, and the digests, keep it from moving any existing number.
- **Higher index is a large stage**, and the MSL mechanics and the pump suction line wait for it; the kinematic linkage, the circuits and the FMU loops do not.
- **Cost**, roughly: stage 1 medium (the structure and Newton, on the Model Exchange machinery), 2 the largest (the kind across codec, validator, engine and editor), 3 small to medium, 4 medium, 5 medium, 6 small, 7 large.

## Not in this proposal

- **Structure that changes at events**: ideal diodes and switches, clutches, contact; they need reinitialisation of a changed system on top of this.
- **Fully implicit DAEs** $F(\dot y, y, t) = 0$; the semi-explicit form covers them through an algebraic state per implicit rate.
- **Loops through Co-Simulation FMUs or version 1 programs** solved at the instant: they can only be stepped or held.
- **Optimisation constraints** (inequalities on a design), which belong to [Toolbox mechanisms and design optimisation](toolboxMechanismsAndDesignOptimisation.md).
- **Symplectic constrained integrators** (SHAKE, RATTLE).
- **Multipliers owned by relationships** (a rod's force on the rod): nodes only, with templates making the small joint node; to be reconsidered with relationships of more than two nodes.

## Open questions

All nine were accepted as recommended on 29 December 2026; question 2's fallback is now decided by the measured checkpoint in [Performance](#performance).

1. **What to build first.** Loops between Model Exchange FMUs as stage 1, before algebraic states, or algebraic states first with the loops after. *Recommendation: FMU loops first*, because they need no file or editor change, lift a refusal people already meet, and prove the Newton core against an exact solution and OMSimulator before anything is written in a file.
2. **How Stiff takes constraints.** Newton inside every evaluation for every method (state-space form), or a mass matrix inside Rodas and BDF. *Recommendation: state-space form first*, because the integrators and their exported copies stay untouched and every method follows one rule; the mass matrix only if a large circuit shows the inner solve dominating.
3. **Marking new files.** `requires: ["algebraicStates"]` plus a sentinel relationship that makes 1.x and 2.x refuse at open, or `requires` alone. *Recommendation: both*, because 1.x would otherwise integrate a residual as a rate and give wrong numbers without a word.
4. **Words.** `kind: "algebraic"` in the file, "found at every instant" and "constraint" on screen, and the engine's internal names that use "algebraic" for Updates renamed. *Recommendation: as written*, because "algebraic" is the term Modelica users know, while people reading the app see plain words.
5. **Euler node by node.** Allow constraints, solved at each global step and held (as FMU outputs are now), or require a whole-model method. *Recommendation: allow*, since Euler is the default and first order either way; the stiffness finding offers Stiff when it helps.
6. **Settling rings that do not settle.** Add an opt-in "Solve rings at once" (Newton, once a step) offered from `ringDidNotSettle`, or point people to $0 =$ instead. *Recommendation: add the opt-in*, because it keeps what an Update means and fixes exactly the problem the finding reports; constraints stay one click away in the editor.
7. **A fixed-step solve that fails.** Stop the run keeping its samples, or carry on with the last values and a warning. *Recommendation: stop*, since every number after an unmet constraint is wrong with nothing to show it.
8. **Higher index.** Refuse by name with index 1, then reduce by differentiation and projection, linear constraints first; dummy derivatives only if measured. *Recommendation: as written*, because the rigid four-bar (kinematic), circuits and FMU loops need only index 1, and projection needs no state selection, where Modelica tools differ most.
9. **Start values.** Rate states' start values fixed and an algebraic state's a guess, with "starts near" only when reduction needs it. *Recommendation: as written*, so a result always starts where the file says.
