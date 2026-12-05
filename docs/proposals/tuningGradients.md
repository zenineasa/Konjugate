---
type: Proposal
title: Analytic gradients for tuning
description: "Accepted 5 December 2026 and being built; recommendation 1 (honest differences) is built. Parameter tuning's gradients are central differences today: every gradient costs two full simulations per tuned parameter, they are not counted against the trial limit, and their probes step outside a parameter's bounds and can be reported as the answer (measured). This proposal fixes the differences first (inside the bounds, counted, run in parallel), then adds forward sensitivities built on the analytic Jacobians integrators.md stage 4 already compiles (∂f/∂x from differentiateExpression, ∂f/∂p the same way), differentiating each method's own steps so the gradient is the computed loss's own; with events as jumps at located instants, programs and FMUs by local differences of their columns or whole-run differences when they cannot be called twice, and the objective's measures differentiated, so fitting gets a residual Jacobian and Levenberg–Marquardt. Adjoints and automatic differentiation are deferred with reasons; complex step is rejected. Every forward run stays bit for bit; the card says which gradient was used. Nine recommendations, four stages."
tags: [proposals, tuning, optimisation, gradients, sensitivities, jacobians, integrators, programs, fmi]
status: draft
implementation: partial
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Analytic gradients for tuning

**Status: accepted, being built.** All nine recommendations were accepted on 5 December 2026 (8 is for later, by need; 9 is not taken up). Built so far: recommendation 1, the differences made honest: every probe stays inside its parameter's bounds (a second-order one-sided difference at a bound, still two probes per parameter), a probe is never reported as the best values, and the trial limit counts every simulation, probes included, so the limit, the estimate and the progress are true (`tests/engine/tuningGradients.mjs`: Motor-4 under SLSQP now reports the torque constant as 2, and MMA on Motor-6 with a limit of 300 runs 301 simulations, the starting values and 300, where it ran 3,901). The measurements below were taken on 5 December 2026 on an Apple M1 (8 cores, macOS 26.7.3) with the engine binary of the main checkout, built from master that morning; no fitting, integrator or Jacobian code has changed since. The [Recommendations](#recommendations) are numbered so each can be accepted or rejected on its own.

## In short

[Integrators](integrators.md) stage 4 differentiates every equation once from its MathJSON (`differentiateExpression`, `engine/src/jacobianAssembly.cpp`) for Rodas4, BDF, the stability analysis and FMU export, and left tuning out as a separate piece of work. This is that piece. Tuning's gradients today are central differences of whole simulations, used only by the three gradient optimisers (SLSQP, MMA, CCSAQ); the default, BOBYQA, uses none. On the shipped tuning cases a gradient optimiser takes fewer steps than BOBYQA but runs up to 16 times as many simulations, so nobody gains from choosing one. The differences also have three faults worth fixing whatever else is decided: their simulations do not count against the trial limit (a limit of 300 ran 3,901 simulations), their probes leave a parameter's bounds and the best probe is reported as the answer (a torque constant bounded at 2 reported as 2.0002), and they run one after another on one core.

The proposal: fix the differences first; then add **forward sensitivities**, integrating $S = \partial x / \partial p$ beside the states with the Jacobian the engine already compiles and $\partial f / \partial p$ from the same differentiation, so one run gives the loss, its gradient and, for fitting, the residual Jacobian that lets a small Levenberg–Marquardt of Konjugate's own converge in a handful of runs. Adjoints wait for a case with tens of parameters; automatic differentiation is not taken up; complex step is rejected.

## Today

**The search.** `fit` (`engine/src/parameterFitting.cpp`, `runParameterFit`) hands an `OptimizerBackend` (`engine/include/optimizerBackend.hpp`) a black-box `LossFunction`; the only backend is NLopt (`engine/src/nloptBackend.cpp`) with nine algorithms: BOBYQA (the card's default, `src/renderer/renderer.mjs`), COBYLA, Nelder–Mead, PRAXIS, Sbplx and ISRES without gradients, and SLSQP, MMA and CCSAQ with them. L-BFGS is left out because NLopt's needs its LGPL Luksan code. Limits (constraints) are penalties added to the score ([Parameter tuning objectives](parameterTuningObjectives.md)), not NLopt constraints.

**A trial.** Each loss evaluation copies the project's property tree, writes the trial's values into it, runs a complete `runSimulation` with the active run configuration's method (integrators decision 8) into a scratch KJR file, reads it back, and asks the objective's `RunMeasure` (`engine/include/runMeasure.hpp`) for a number: `SquaredErrorMeasure` against a CSV, `ExpressionMeasure` (summaries `final`, `max`, `min`, `mean`, `integral` over the run, `engine/include/fittingObjective.hpp`), or `ProgramMeasure`, a person's C++ or Python program given the whole run ([Tuning editors and programs](tuningEditorsAndPrograms.md)).

**The gradient.** `finiteDifferenceGradient` (`engine/src/finiteDifferenceGradient.cpp`) takes central differences with a step of $10^{-4}|p|$, floored at $10^{-8}$: $2n$ extra simulations for $n$ tuned parameters at every point the optimiser asks for. Its header says it plainly: "the only gradient available anywhere in the engine". Each probe passes through the same `score` as a real trial, so a probe can become the best values, and the probes are not clamped to the bounds. `FittingOptions::maxIterations` is handed to NLopt's `set_maxeval`, which counts the optimiser's calls, not the probes inside them, so the trial limit, the time estimate ("one simulation takes 0.8 s, so 200 trials is about…") and the progress count all understate a gradient optimiser by a factor of $2n+1$.

**What exists to build on.** `differentiateExpression` differentiates with respect to any symbol an equation binds, parameters included; `compileJacobianPlan` and `evaluateExactJacobian` assemble exact columns and leave the rest coloured finite differences (`stiffSystem.hpp`); version 2 programs may supply `jacobian()` through their ports and declare dependencies ([Program SDK v2](programSdkV2.md)); `addExactDerivatives` serves the stability analysis; event location (`engine/include/eventLocation.hpp`) finds switching instants under every whole-model method; checkpoints carry the method's state. Code export mirrors the differentiation in `src/expressionDerivative.mjs`. FMU export declares `providesDirectionalDerivatives="false"`, and FMU import has no directional-derivative call.

## Measured

Two real cases: **Tank** is `examples/tankCalibration.kjt` fitted to its CSV, the case the Tank Calibration guide and `tests/engine/objectiveFit.mjs` use (2 parameters, 48 steps). **Motor** is `examples/dataSources/dcMotor.kjt` with its voltage held at 12 V and 2, 4 or 6 of its parameters tuned so that `integral((speed - 20)^2) + 0.001·integral(current^2)` is least over 2 s at 1 ms (2,000 steps, node by node). Each was run through `fitWithEngine` with a limit of 300; *simulations* counts every trial the engine ran, probes included; *steps* is the optimiser's own evaluations.

| Case | BOBYQA: simulations, time, loss | SLSQP: steps / simulations, time | MMA: steps / simulations, time |
| --- | --- | --- | --- |
| Tank, 2 parameters | 49, 0.05 s, 0.572530 | 32 / 153, 0.13 s | 64 / 321, 0.25 s |
| Motor, 2 parameters | 29, 0.19 s, 31.4006 | 3 / 16, 0.12 s | 4 / 21, 0.18 s |
| Motor, 4 parameters | 125, 0.73 s, 4.49571 | 20 / 125, 0.83 s | 39 / 352, 2.14 s |
| Motor, 6 parameters | 244, 1.41 s, 0.943343 | 46 / 431, 2.62 s | 300 (the limit) / 3,901, 22.6 s |
| Motor, 4, Dormand–Prince 5(4) | 84, 0.80 s, 4.57224 | 14 / 103, 0.99 s | |
| Motor, 4, Rodas4 | 83, 1.03 s, 4.57224 | 22 / 127, 1.41 s | |
| Motor, 4, BDF | 87, 1.00 s, 4.57224 | 14 / 103, 1.15 s | |

What this says. A simulation costs about 0.8 ms for Tank, almost all of it the fixed cost of a trial (copying the project, building the plan, writing and reading the file), and 6 ms (node by node) to 12 ms (Rodas4) for Motor. SLSQP needs 1.5 (Tank) to 10 (Motor-2) times fewer steps than BOBYQA needs evaluations, and lose that advantage to the $2n$ probes: with a gradient that cost about one run, SLSQP would have needed 20 runs where BOBYQA needed 125 on Motor-4, and 46 where it needed 244 on Motor-6. The gradient optimisers also reach a slightly lower loss, by sitting exactly on a bound, which is also where they leave it: SLSQP's Motor-4 answer gives the torque constant as **2.0002, outside its bounds of 0.05 to 2**, because the best trial was a probe. MMA on Motor-6 stopped at the "300" limit after 3,901 simulations. On these smooth, small models the differences were not noisy, so today's case for exact gradients is cost and robustness, not accuracy; the accuracy case is the stiff and switching models below. Every case runs in under a few seconds, so the payoff is in models whose run takes seconds and in tunings of more than a handful of parameters, which the [toolbox proposal](toolboxMechanismsAndDesignOptimisation.md) says today "suits a handful of variables and short runs".

## What a tuning gradient must be

1. **The gradient of the loss the engine computes,** not of the exact solution: differentiate each method's own discrete steps (discretise, then differentiate), so it agrees with differences of the same runs to the differences' own accuracy, and an optimiser's line search sees a consistent slope.
2. **The forward run unchanged, bit for bit.** Sensitivities are extra arrays beside the states; they never enter the error norm, the step control, event location or the result file, so a run with them gives the same KJR as one without.
3. **Deterministic.** The same model, data and settings give the same gradient on every run and thread count.
4. **Honest about where it is exact.** A parameter's gradient is labelled exact only when every term its effect passes through is differentiated; otherwise it says what was differenced and why.

## Options

### A. Forward sensitivities (recommended)

For $\dot x = f(t, x, p)$, $S_k = \partial x / \partial p_k$ obeys $\dot S_k = J S_k + \partial f / \partial p_k$, with $S_k(0) = 0$, or the unit vector when $p_k$ is a state's initial value (tuning already tunes those, `tunable.state`). $J$ is the plan `compileJacobianPlan` builds; $\partial f / \partial p_k$ is `differentiateExpression` at the parameter's symbol, summed over every term that binds it (a shared parameter is bound by several). One run of the augmented system gives the states, every $S_k$, and from them the loss and its exact gradient; for fitting, the residuals' Jacobian $\partial r_i / \partial p = S(t_i)$ at the CSV rows. The cost grows with $n$, but as $n$ extra linear systems in one run, with no per-trial overhead and with $J$ evaluated once per stage for all $k$. The residual Jacobian is what makes it worth more than an adjoint for fitting: Gauss–Newton with Levenberg–Marquardt damping typically converges in 5 to 20 runs on a least-squares fit, against BOBYQA's 49 to 244 here. NLopt has no Levenberg–Marquardt; it is about 150 lines of Konjugate's own (with box bounds by projection), as Konjugate's integrators are its own.

### B. Adjoint sensitivities (deferred)

One forward run, then one backward run of $\dot\lambda = -J^\top \lambda - (\partial g / \partial x)^\top$, gives the whole gradient at a cost that does not grow with $n$: the right method for tens or hundreds of parameters. It needs the forward trajectory on the way back (checkpoints, which the engine has, and a re-run of each segment), a transposed Jacobian, adjoint versions of each method's step (node by node's ordering included), adjoint event jumps, and a backward pass through any program, which no SDK offers. It yields a gradient, not the residual Jacobian. No tuning in the app today has more than a few parameters; the cases that would need it (design optimisation in a toolbox, per-component learning in the paused [Neural Toolbox](neuralToolbox.md)) do not exist yet. Revisit when one does; the forward stages build most of what it needs ($J$, $\partial f / \partial p$, differentiated measures).

### C. Automatic differentiation of the generated code (not taken up)

The engine does not run generated code; it interprets compiled MathJSON, which is already differentiated symbolically, and code export differentiates the same way operation for operation. AD would matter only for people's C++ programs: operator overloading needs the SDK's types templated on the scalar, an incompatible SDK change, and source transformation (Enzyme) is an LLVM plugin the [one-compiler](oneCompilerEveryPlatform.md) toolchain does not ship. Programs get exactness by supplying derivatives (below), and differences otherwise.

### D. Smarter differences (stage 1, whatever else is decided)

Keep the probes inside the bounds (a one-sided difference at a bound), keep them out of "best so far" (they score but are not candidates), count them as trials so the limit, the estimate and the progress are true, and run the $2n$ probes of one point in parallel on the engine's task executor, each with its own scratch result held in memory rather than a file (the probes are independent and each is deterministic, so the gradient is the same on any number of cores). Forward differences halve the cost and lose half the digits; not by default. **Complex step** (exact to rounding, one run per parameter) is rejected: it needs complex arithmetic through every integrator, every compiled expression and every program and FMU, and comparisons, `Abs`, `Min` and `Max`, which the switching models use, have no complex meaning. Differences remain the fallback in every later stage, for the columns nothing else can give.

## By method

Each method's step is differentiated as written, with the forward run's step sizes, stages and accepted steps held fixed (the sensitivities are not part of the error control, decision 2):

| Method | Sensitivity step | Notes |
| --- | --- | --- |
| Euler, node by node (the default) | $S \leftarrow S + h\,(J_{\text{read}} S + \partial f / \partial p)$ per node, with the same split as the states: a node's own states as of its substep, other nodes' as of the global step's start, Updates as of the global step's start | The exact derivative of the default scheme, including its lag between nodes; an Update's sensitivity is replaced at the step's end as its value is |
| Runge–Kutta 4, Tsit5 and Dormand–Prince fixed | Each stage differentiated: $K_i^S = J(Y_i) Y_i^S + f_p(Y_i)$ | One $J$ per stage, shared by all $k$ |
| Adaptive (Dormand–Prince 5(4), Tsit5) | As above on the accepted mesh, with the step sizes frozen | The gradient ignores how the mesh would move with $p$, which is the smooth choice; differences see the mesh move and are noisier at loose tolerances |
| Stiff, Rodas4 and Rodas5P | The stages differentiated: the stage equations' derivative needs $\partial J / \partial x \cdot S$ and $\partial J / \partial p$, second derivatives | `differentiateExpression` returns a compiled expression, so it applies twice; the W-matrix's LU is reused for every $k$. Columns differenced in $J$ (programs) are differenced again for the second derivative |
| Stiff, BDF | After each converged step, the sensitivity equations are linear: one solve per $k$ with the step's own Newton matrix $(I - h\gamma J)$, re-evaluated at the converged point (the staggered direct method) | Exact for the discrete BDF step when $J$ is exact; the factorisation is already there |

## Events

Under the whole-model methods a located event at $\tau$ where $g(x, p) = 0$ moves with $p$, and the sensitivities jump there: $\partial\tau / \partial p = -(g_x S^- + g_p) / (g_x f^-)$ and $S^+ = S^- + (f^- - f^+)\,\partial\tau / \partial p$, with $g_x$ and $g_p$ from `differentiateExpression` on the condition's two sides (`SwitchingFunction`'s `left` and `right`). A reset ([Resets at events](resetAtEvent.md), not built) adds its own $\partial R / \partial x$ and $\partial R / \partial p$ terms when it is. Where $g_x f^- = 0$ (a grazing contact) the gradient does not exist; the gradient is marked unreliable for that trial and the optimiser is given differences for it. Under Euler node by node a condition switches at a substep end, not located: the computed loss is piecewise constant in where the switch lands, and its exact derivative ignores the switch. The card says so for a model with conditions under Euler ("switches are not located under Euler, node by node; Runge–Kutta 4 gives a gradient that sees them"), rather than pretend.

## Programs, FMUs and objectives

**Programs.** A version 2 program's `evaluate()` is pure, so its columns of $J S$ are directional differences inside the run: $(f(x + \epsilon S_k) - f(x)) / \epsilon$, one extra evaluation per parameter per stage, narrowed by its declared dependencies; a program that supplies `jacobian()` is exact. A parameter a program reads is differenced the same way, locally; an optional `parameterJacobian()` in the SDK can make it exact later (recommendation 8). A version 1 program keeps hidden memory and cannot be evaluated twice at a stage, so the parameters whose effect passes through one fall back to **whole-run** differences for their columns, which is still correct, only no faster.

**FMUs.** A Co-Simulation FMU is a step map held over the global step. An FMI 3.0 FMU with `providesDirectionalDerivatives` gives output-by-input derivatives at a communication point, which covers its direct feedthrough but not its internal states; one that can get and set its state allows local differences of its step map (one extra `doStep` per parameter per global step, rolled back); otherwise its parameters fall back to whole-run differences. Konjugate's own FMU export could later declare directional derivatives from the same differentiation, for other tools' optimisers; not part of this work.

**Objectives.** Each `RunMeasure` gains a derivative: `SquaredErrorMeasure` gives residuals and their Jacobian; `ExpressionMeasure` differentiates its expression with the summaries' rules ($\partial\,\text{final}(e) = e_x S(t_{\text{end}})$, $\partial\,\text{integral}(e)$ by the same trapezoid on $e_x S$, mean likewise, max and min at the sample that attains them, a subgradient); `ProgramMeasure`, a black box over the whole run, gets directional differences along each $S_k$: the program is asked for the run moved by $\pm\epsilon S_k$, which costs $2n$ program calls and no simulation. `ReportMeasure` (limits read from a program) comes with it. Limits with gradients can then be passed to SLSQP as real constraints instead of penalties (recommendation 7).

## Accuracy, determinism and bit identity

Proof of accuracy is agreement with differences on every shipped tuning case and method: the analytic gradient within a relative $10^{-5}$ of central differences at three points per case, with the differences' own step checked by halving it. Determinism: sensitivities are summed in a fixed order per state and parameter, the parallel probes of stage 1 are combined by index, and the gradient method chosen is recorded in the report. Bit identity: with sensitivities on, every forward run's KJR hashes the same as without, across the examples and the benchmarks; the derivative-free backends' fits (BOBYQA and the rest) give the same numbers to the last digit as today, which `objectiveFit.mjs` and `fitProgress.mjs` already check. Only fits with a gradient optimiser change, as intended, and stage 1's bound and best-probe fixes change those already.

## Where a person meets it

Nothing new to set up: tuning gets faster and stops reporting values outside the bounds. The review and the progress line say which gradient was used, in one plain line: "Gradients: exact" / "Gradients: exact for 3 of 4 parameters; differences for Mixer gain (its program gives no derivatives)" / "Gradients: differences". With exact gradients available, the automatic optimiser choice parameterTuningObjectives.md still lists as to do picks Levenberg–Marquardt for **Match measured data**, SLSQP for an objective with limits, and BOBYQA when no gradient is exact, said in words ("Fitting with exact gradients, because every tuned parameter is in an equation"), with the backend under Advanced as today. The trial count and the estimate count simulations, probes included.

## Recommendations

1. **Fix the differences now:** probes inside the bounds, never reported as the best values, counted as trials in the limit, the estimate and the progress; one-sided at a bound.
2. **Run each point's probes in parallel** on the task executor, results held in memory, combined by index; no change to any number.
3. **Forward sensitivities in the engine**, discretise-then-differentiate for every method as in the table, the forward run untouched, behind the `OptimizerBackend`'s loss as an optional gradient (`LossFunction` gains a variant that returns value and gradient).
4. **$\partial f / \partial p$ from `differentiateExpression`**, and exactness by column: equations exact, version 2 programs by local directional differences (exact with `jacobian()`), version 1 programs and FMUs without rollback by whole-run differences for their parameters.
5. **Event jumps at located events** for every whole-model method; under Euler node by node, say that switches are not located.
6. **Derivatives of the measures:** squared error with its residual Jacobian, expressions with the summaries' rules, programs by directional differences along $S$.
7. **A Levenberg–Marquardt backend of Konjugate's own** for Match measured data, and limits passed to SLSQP as constraints when their gradients are exact.
8. **Later, by need:** `parameterJacobian()` in the Program SDK, directional derivatives in FMU export, adjoints when a tuning has tens of parameters.
9. **Not taken up:** automatic differentiation of programs and complex-step differences, for the reasons above.

## Staged plan

1. **Honest, parallel differences** (recommendations 1, 2). *Proof:* a test that a fit with a parameter at its bound never reports a value outside it (Motor-4 under SLSQP today reports 2.0002); the trial limit caps simulations (MMA on Motor-6 with a limit of 300 runs at most 300); the probes' gradient identical, bit for bit, on 1 and 8 threads; derivative-free fits unchanged to the last digit; SLSQP's wall time on Motor-6 measured before and after.
2. **Forward sensitivities for equations under every method, with events** (3, 4 for equations, 5, 6 for squared error and expressions). *Proof:* each method's gradient within $10^{-5}$ of central differences on Tank, Motor and a switching model (a thermostat under Runge–Kutta 4 and Rodas4), at three points each; event jumps checked against the exact contact times of the bouncing-ball benchmark (`benchmarks/mechanical/bouncingBall`); every forward run's KJR hash unchanged with sensitivities on, across the examples and benchmarks; SLSQP's runs per fit equal to its steps (20 on Motor-4, 46 on Motor-6, against 125 and 431 simulations today) and its wall time below BOBYQA's.
3. **Levenberg–Marquardt and the card** (7, the UI line, the automatic choice). *Proof:* Tank's fit and a CSV fit of Motor-4 (data generated from known values) reach today's loss to $10^{-6}$ relative in fewer runs than BOBYQA's 49 (target: under 15); the Tank Calibration tutorial passes unchanged with the new default; the card's gradient line shown for exact, mixed and differenced fits.
4. **Programs, FMUs and constraints** (4 for programs and FMUs, 6 for programs, SLSQP constraints). *Proof:* a version 2 program with and without `jacobian()`, a version 1 program and a Reference FMU each give gradients within $10^{-5}$ of whole-run differences and are labelled as such; `objectiveProgram.mjs`'s settling-time objective tuned with directional differences along $S$, reaching the same fit; a limit passed as an SLSQP constraint holds exactly where the penalty settled past it (340.16 K in parameterTuningObjectives.md).
