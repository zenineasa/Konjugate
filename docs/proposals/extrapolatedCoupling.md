---
type: Proposal
title: "Extrapolated coupling: the study"
description: "Integrators, Order of work item 5, studied before anything is built: node by node, reading other nodes linearly extrapolated over the global step instead of held at its start, prototyped outside the engine, checked against it, and measured on graphSplit, a stiffly coupled variant and the quarter-car co-simulation against held coupling and Runge–Kutta 4 on the whole model. The coupling error does become second order, but under Euler the error a model shows stays first order, Runge–Kutta 4 reaches an error of 1 % or less with 16 to 2,048 times less work, stability narrows on dissipative couplings, and the quarter car gains 15 %; only Verlet nodes become second order throughout, and their energy still grows without bound across nodes. Recommendation: do not build it."
tags: [proposals, engine, numerics, integrators, coupling, benchmarks, co-simulation]
status: draft
implementation: none
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Extrapolated coupling: the study

[Integrators](integrators.md) left one coupling scheme for later, as Order of work item 5: **extrapolated coupling** for node by node, built only "if the `graphSplit` study and a stiffly coupled variant show its accuracy is worth its narrower stability". Instead of holding a neighbour at its value at the start of the global step, a node would read $x_j(t_n) + \frac{\tau}{H}\,(x_j(t_n) - x_j(t_{n-1}))$ at time $t_n + \tau$ within the step ([What each does to coupling accuracy](integrators.md#what-each-does-to-coupling-accuracy)). This page is that study, made on 5 December 2026. Nothing in the engine or the app changed for it.

## In brief

**Recommendation: do not build it.** The proposal's claim holds: extrapolation makes the coupling error second order, 9 to 150 times smaller on graphSplit and up to 220 times on a stiffly coupled variant. But under Euler, node by node, the coupling error is never alone: each node's own first-order error stays, so the error a model shows stays first order and falls by 1.2 to 3.2 times at the substeps models use (4 and 16). Runge–Kutta 4 on the whole model, already built, removes the coupling error altogether and reaches an error of 1 % or less with 16 to 2,048 times fewer evaluations, and fewer synchronisations too. Extrapolation narrows stability where Konjugate's stiff couplings are (dampers, conductances, exchange: a coupling that dissipates), from every step to 55 ms for stiff dampers alone. The one case where it does what it promises is a model of Verlet nodes: Verlet reads its neighbours in the middle of each substep, so node by node becomes second order throughout, and costs about what Runge–Kutta 4 costs down to an error of 1 %; but Verlet is chosen for its energy, and across nodes the energy still grows at every step, 18 to 300 times more slowly than held, where Runge–Kutta 4 on the whole model loses it slowly instead. Held, that growth is fast: the engine today multiplies the energy of graphSplit without its dampers by 4.6 in 100 s and by $10^{9}$ in 1,000 s. And on the quarter-car co-simulation, the example whose energy error is exactly this effect, it removes 15 % of the error in the power passed between the two simulators, because the model couples through Updates, whose one-step lag no extrapolation of the read can remove.

| Scheme | graphSplit: error at $H = 2^{-6}$, 16 substeps, and its order | Order of the coupling error alone | Stiff variant: error at $H = 2^{-7}$, 16 substeps | First step that grows: graphSplit / stiff / stiff dampers alone / quarter car | Work a step | Evaluations per second for an error of $10^{-3}$: graphSplit / stiff |
| --- | --- | --- | --- | --- | --- | --- |
| Held (the engine today) | 1.43e-2, order 1.00 | 1.00 | 2.48e-1 | 1.43 s / 0.114 s / none / 53.2 ms | $\sum n_i$ evaluations, one synchronisation | 24,576 / not reached |
| Extrapolated | 4.45e-3, order 1.01 | 2.00 | 2.95e-2 | 0.758 s / 0.0527 s / 0.0551 s / 56.8 ms | the same, and a second snapshot | 24,576 / 196,608 |
| Runge–Kutta 4, whole model | 7.40e-8, order 4.00 | none: the split model is the one-node model | 8.16e-5 | 1.15 s / 0.146 s / 0.0736 s / 46.1 ms | four evaluations of every node, four synchronisations | 96 / 1,536 |

## What was measured

**The prototype.** `benchmarks/coupling/graphSplit/coSimulation.mjs` steps a model as the engine's default does: each node integrates its own Rate states over the global step $H$ in $n$ substeps of explicit or semi-implicit Euler and reads what other nodes give it (their states, or values set at the end of the step, such as an Update) from the snapshot taken at the start of the step. Held, it gives the engine's numbers: on graphSplit and the stiff variant, explicit and semi-implicit, with 1 to 16 substeps, and on the undamped variant with Verlet, within $4.5 \times 10^{-15}$; on the quarter car over 4 s, within $3 \times 10^{-12}$ N on forces of thousands of newtons; its Runge–Kutta 4 is the engine's on both graphSplit models within $10^{-15}$. One switch then reads those values extrapolated through the last two snapshots, held on the first step. A node reads at the start of each substep, so with one substep of explicit Euler the two schemes are the same; a Verlet node's speeds read at the middle of each substep, as the engine evaluates them.

**The problems**, each linear, so its exact solution is the matrix exponential and its stability the spectral radius of the map one global step applies:

- **graphSplit as committed** (`benchmarks/coupling/graphSplit`): three damped masses, coupling springs of 2 N/m, over 16 s.
- **A stiffly coupled variant**, new: the same masses joined by springs of 200 N/m, each with a damper of 20 N s/m beside it, built by graphSplit's own `problem.mjs` (`stiffCoupling`), so its fastest mode is 7.5 times graphSplit's (19.4 against 2.6 rad/s) and its coupling dissipates. Two more couplings are measured for stability alone: the dampers without the springs, and the springs without the dampers.
- **An undamped variant**, new: graphSplit without its dampers to the ground, so that every rate reads only the other half of its node's states and its nodes can be integrated with Verlet (`groundDamping: false`); a conserved energy, for runs of up to $10^{4}$ s.
- **The quarter-car co-simulation** (`examples/papers/quarterCarCoSimulation.kjt`, Sadjina, Kyllingstad, Skjong and Pedersen 2017), as committed: the chassis (one substep) reads the suspension force, the suspension and wheel (ten substeps) read the chassis speed, both exchanged as Updates. Measured as the example measures it, by the mean error over 4 s in the power the chassis passes to the suspension against the one model's exact solution; held, the prototype gives the example's 0.121, 1.23 and 14.4 W at 0.1, 1 and 10 ms (the example says 14.5) and its stability limit, a run that dies away at 53.0 ms and grows at 53.5 ms.

**Error** is relative to each state's range over the run, largest over the states and samples, as in the benchmark suite; **the coupling error alone** is the split model's difference from the one-node model run with explicit Euler at the same small step $H/n$, as `graphSplit` defines it. **Work** is node evaluations (one node's rates, once) per simulated second; **the first step that grows** is found with every node's own substep at most $2^{-11}$ s, so only the coupling limits it.

## Results

### Accuracy

graphSplit as committed, error against the exact solution:

| Scheme | $H = 2^{-4}$ | $2^{-5}$ | $2^{-6}$ | $2^{-7}$ | $2^{-8}$ | Order, finest halving |
| --- | --- | --- | --- | --- | --- | --- |
| Held, 4 substeps | 1.01e-1 | 4.62e-2 | 2.21e-2 | 1.08e-2 | 5.36e-3 | 1.02 |
| Extrapolated, 4 substeps | 8.18e-2 | 3.73e-2 | 1.78e-2 | 8.73e-3 | 4.32e-3 | 1.02 |
| Held, 16 substeps | 5.73e-2 | 2.86e-2 | 1.43e-2 | 7.13e-3 | 3.56e-3 | 1.00 |
| Extrapolated, 16 substeps | 2.02e-2 | 9.27e-3 | 4.45e-3 | 2.18e-3 | 1.08e-3 | 1.01 |
| Held, 256 substeps | 5.47e-2 | 2.74e-2 | 1.37e-2 | 6.87e-3 | 3.43e-3 | 1.00 |
| Extrapolated, 256 substeps | 6.58e-3 | 1.78e-3 | 5.47e-4 | 1.92e-4 | 7.62e-5 | 1.33 |
| Runge–Kutta 4, whole model | 1.91e-5 | 1.19e-6 | 7.40e-8 | 4.61e-9 | 2.88e-10 | 4.00 |

The coupling error alone, at 16 substeps (4 and 256 give the same orders): held 5.09e-2 to 3.21e-3, order 1.00; extrapolated 5.61e-3 to 2.16e-5, order 2.00.

The stiff variant, error against the exact solution:

| Scheme | $H = 2^{-5}$ | $2^{-6}$ | $2^{-7}$ | $2^{-8}$ | $2^{-9}$ | Order, finest halving |
| --- | --- | --- | --- | --- | --- | --- |
| Held, 4 substeps | 6.71e-1 | 3.80e-1 | 2.07e-1 | 1.11e-1 | 5.75e-2 | 0.95 |
| Extrapolated, 4 substeps | 7.37e-1 | 2.40e-1 | 1.12e-1 | 5.47e-2 | 2.70e-2 | 1.02 |
| Held, 16 substeps | 7.23e-1 | 4.35e-1 | 2.48e-1 | 1.35e-1 | 7.10e-2 | 0.93 |
| Extrapolated, 16 substeps | 4.71e-1 | 7.01e-2 | 2.95e-2 | 1.39e-2 | 6.78e-3 | 1.03 |
| Held, 256 substeps | 7.47e-1 | 4.53e-1 | 2.60e-1 | 1.43e-1 | 7.52e-2 | 0.92 |
| Extrapolated, 256 substeps | 4.02e-1 | 2.24e-2 | 5.57e-3 | 1.39e-3 | 5.01e-4 | 1.48 |
| Runge–Kutta 4, whole model | 3.47e-2 | 1.55e-3 | 8.16e-5 | 4.68e-6 | 2.80e-7 | 4.06 |

The coupling error alone, at 16 substeps: held 7.22e-1 to 7.10e-2, order 0.93; extrapolated 3.49e-1 to 3.38e-4, order 2.00.

**Multi-rate**, graphSplit as committed with different substeps per node: with 1, 16 and 1 substeps (the middle mass fast), extrapolated is 4 to 5 % better than held at every step; with 16, 1 and 16 it is 1 to 2.4 % worse; with 1, 256 and 1, 4.5 to 5.4 % better. A node with one substep reads only at the start of the step, so it is not changed; the fast node reads slow neighbours, whose held values were nearly right already.

### Verlet nodes

The undamped variant, every node integrated with Verlet, error against the exact solution:

| Scheme | $H = 2^{-3}$ | $2^{-4}$ | $2^{-5}$ | $2^{-6}$ | $2^{-7}$ | $2^{-8}$ | Order, finest halving |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Held, 1 substep | 3.42e-1 | 1.46e-1 | 6.80e-2 | 3.28e-2 | 1.61e-2 | 8.00e-3 | 1.01 |
| Extrapolated, 1 substep | 1.20e-1 | 2.94e-2 | 7.32e-3 | 1.83e-3 | 4.57e-4 | 1.14e-4 | 2.00 |
| Held, 16 substeps | 3.40e-1 | 1.46e-1 | 6.80e-2 | 3.28e-2 | 1.61e-2 | 7.99e-3 | 1.01 |
| Extrapolated, 16 substeps | 7.05e-2 | 1.74e-2 | 4.33e-3 | 1.08e-3 | 2.69e-4 | 6.72e-5 | 2.00 |
| Runge–Kutta 4, whole model | 1.52e-3 | 9.47e-5 | 5.87e-6 | 3.67e-7 | 2.30e-8 | 1.44e-9 | 4.00 |

Its energy over its initial value, one substep (held is the engine today: the engine gives the same 4.558 at 100 s and $8.70 \times 10^{8}$ at 1,000 s):

| $H$ | After | Held | Extrapolated | Runge–Kutta 4, whole model |
| --- | --- | --- | --- | --- |
| $2^{-3}$ | 100 s | 2,059 | 1.308 | 0.9915 |
| $2^{-3}$ | 1,000 s | $2.0 \times 10^{36}$ | 45.45 | 0.9186 |
| $2^{-5}$ | 100 s | 4.558 | 1.005 | 1.000 |
| $2^{-5}$ | 1,000 s | $8.70 \times 10^{8}$ | 1.037 | 0.9999 |
| $2^{-5}$ | 10,000 s | $5.3 \times 10^{92}$ | 1.492 | 0.9992 |

Every mode of a step grows held and extrapolated alike, at any step: the spectral radius exceeds 1 by $3.35 \times 10^{-4}$ held and $1.11 \times 10^{-6}$ extrapolated at $2^{-5}$, and Runge–Kutta 4's falls short of it by $8.6 \times 10^{-11}$.

### Work for an accuracy

The fewest node evaluations per simulated second that reach an error, over $H = 2^{-3}$ to $2^{-10}$ and, node by node, 1 to 1,024 substeps:

| Error at most | graphSplit: held | extrapolated | Runge–Kutta 4 | Stiff variant: held | extrapolated | Runge–Kutta 4 |
| --- | --- | --- | --- | --- | --- | --- |
| $10^{-1}$ | 192 | 192 | 96 | 1,536 | 3,072 | 384 |
| $10^{-2}$ | 1,536 | 1,536 | 96 | not reached | 24,576 | 768 |
| $10^{-3}$ | 24,576 | 24,576 | 96 | not reached | 196,608 | 1,536 |
| $10^{-4}$ | not reached | 196,608 | 192 | not reached | 3,145,728 | 1,536 |

The undamped variant with Verlet nodes (a Verlet substep evaluates each node's rates about once): held 96, 768, 6,144 and not reached; extrapolated 48, 96, 384 and 1,536; Runge–Kutta 4 96, 96, 192 and 192, for $10^{-1}$ to $10^{-4}$.

Runge–Kutta 4's four synchronisations a step do not change this: for $10^{-3}$ on graphSplit it takes $H = 2^{-3}$, 32 synchronisations a second, where held takes 1,024 and extrapolated 64.

### Stability

The first global step at which some mode grows without end:

| Coupling | Held | Extrapolated | Runge–Kutta 4, whole model |
| --- | --- | --- | --- |
| graphSplit as committed (springs, 2 N/m) | 1.43 s, and stable again from 1.8 s | 0.758 s, and stable again from 2.6 s | 1.15 s |
| Stiff variant (springs 200 N/m, dampers 20 N s/m) | 0.114 s, and stable again from 0.40 s | 0.0527 s | 0.146 s |
| Stiff dampers alone (20 N s/m) | none: stable at every step to 4 s | 0.0551 s | 0.0736 s |
| Stiff springs alone (200 N/m) | 0.00624 s, and stable again from 0.38 s | 0.0285 s | 0.148 s |
| Quarter car as committed | 0.0532 s | 0.0568 s | 0.0461 s |
| Quarter car, the chassis with 10 substeps | 0.0532 s | 0.0542 s | 0.0461 s |

Held is stable again at long steps because each step then becomes a relaxation sweep: every node settles to its frozen neighbours, a Jacobi iteration that converges. Extrapolated never does.

### The quarter car

The mean error in the power the chassis passes to the suspension over 4 s, and the largest error in a state (m, m/s):

| Macro step | Held (as committed) | Extrapolated | Extrapolated, the chassis with 10 substeps | Held, both simulators with substeps of 1 µs | Extrapolated, the same | Extrapolated, 1 µs and no Update lag | Runge–Kutta 4, one model |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0.1 ms | 0.121 W, 3.06e-3 | 0.103 W, 3.26e-3 | 0.0826 W, 3.48e-3 | 0.0921 W, 5.90e-4 | 0.0397 W, 3.27e-4 | 0.00542 W, 3.48e-4 | 2.17e-9 W, 1.54e-10 |
| 1 ms | 1.23 W, 3.09e-2 | 1.04 W, 3.27e-2 | 0.832 W, 3.49e-2 | 0.920 W, 6.06e-3 | 0.364 W, 1.64e-3 | 0.0140 W, 4.67e-4 | 2.19e-5 W, 1.54e-6 |
| 10 ms | 14.4 W, 3.37e-1 | 11.6 W, 3.33e-1 | 9.22 W, 3.42e-1 | 10.7 W, 6.88e-2 | 4.01 W, 4.36e-2 | 1.63 W, 4.36e-2 | 0.238 W, 1.65e-2 |

"No Update lag" works the reported force out from the chassis speed at the end of the step instead of its start, which is not what the engine does: an Update reads the start of the step ([Rates and updates](ratesAndUpdates.md)). Held, the same change gives 0.858 W at 1 ms.

## What the numbers say

1. **The coupling error becomes second order, as claimed.** 2.00 on both models, at every number of substeps: on graphSplit 9 times smaller than held at the longest step measured and 150 times at the shortest; on the stiff variant 3 times at its longest step, near extrapolation's stability limit, and up to 220 times at its shortest.
2. **The error a model shows stays first order.** Euler, node by node, keeps each node's own error, $O(H/n)$, and it is the larger part at the substeps models take: at $H = 2^{-6}$ on graphSplit, extrapolation divides the error by 1.2 with 4 substeps, 3.2 with 16 and 25 with 256; on the stiff variant at $2^{-7}$, by 1.8, 8.4 and 47. Even at 256 substeps the order slides from 1.9 back towards 1 as the step falls. A node with one substep, the default, is not changed at all, and in a multi-rate model the slow nodes are those. Verlet is the exception (6).
3. **The whole model at fourth order is cheaper for every accuracy.** At the same step Runge–Kutta 4 is more accurate than extrapolated by 12 times (the stiff variant's longest step, 256 substeps) to five or six orders of magnitude (graphSplit's shortest); it reaches $10^{-2}$ to $10^{-4}$ with 16 to 2,048 times fewer evaluations than the better of held and extrapolated, and with fewer synchronisations. Only at an error of $10^{-1}$ is the margin small, 2 to 4 times.
4. **Stability narrows where Konjugate's stiff couplings are.** A coupling that dissipates (a damper, a thermal conductance, a chemical exchange) is stable held at every step and limited extrapolated, at $H\,c/m \approx 1$: stiff dampers alone go from no limit to 55 ms, the stiff variant from 114 ms to 53 ms with no return. A lightly damped stiff spring is the exception: held, it pumps in energy at $O(H)$ and grows from 6 ms, extrapolated only from 29 ms. The co-simulation literature's caution is the first case; the quarter car, a stiff tyre with moderate damping, sits between (53 ms held, 54 to 57 ms extrapolated).
5. **The quarter car gains little, for two reasons extrapolation cannot reach.** As committed, the power error falls from 1.23 to 1.04 W at 1 ms (0.83 W with the chassis given 10 substeps, so that it reads more than once a step), and the states get no better. Each simulator's own forward Euler is the larger part of the state error (with substeps of 1 µs it falls five-fold), and the model couples through Updates: the force S2 reports is worked out from the speed it held over the step, a lag of one step that is first order whatever the read. With both removed, extrapolation would divide the power error by 61; the engine has neither. Runge–Kutta 4 on the car as one model is $10^{4}$ times more accurate.

6. **With Verlet nodes extrapolation keeps its promise of order, not of energy.** Verlet is second order within a node and reads its neighbours at the middle of each substep, so extrapolated, node by node is second order throughout, even with one substep (2.00), 3 to 120 times more accurate than held; it reaches $10^{-1}$ with half Runge–Kutta 4's work, $10^{-2}$ with the same, and $10^{-3}$ and $10^{-4}$ with 2 and 8 times more. But a person chooses Verlet to keep the energy, and across nodes neither scheme keeps it: every step grows it, held fast (the engine today: ×4.6 in 100 s, ×$10^{9}$ in 1,000 s at $H = 2^{-5}$), extrapolated more slowly, by 300 times a step at $2^{-5}$ and 18 times at $2^{-3}$ (×1.5 in $10^{4}$ s at $2^{-5}$, ×45 in 1,000 s at $2^{-3}$), while Runge–Kutta 4 on the whole model loses 0.08 % over the same $10^{4}$ s. Only a method that takes the whole model, a whole-model Verlet as [Integrators](integrators.md#verlet-node-by-node) plans or Runge–Kutta 4 as built, keeps the energy bounded across nodes.

## Recommendation

**Do not build extrapolated coupling** as a node-by-node option, now or for 2.0.0.

- **Its gain is capped by the nodes' own method.** Under Euler, the default, the option would make a model's error better by a small factor unless its nodes take hundreds of substeps, and not at all where they take one; a person choosing it would mostly see no change, and could not tell from the result why. Under Verlet it does make node by node second order, but leaves the energy growing at every step, which is what Verlet is chosen to prevent.
- **What it was for is built.** The accuracy of the coupling is what Runge–Kutta 4, Adaptive and Stiff on the whole model give, at the method's order and for less work at every accuracy measured, by 16 times or more at 1 % and below. Node by node stays for what it is good at (the default's bits, multi-rate substeps, nodes that are programs of their own), and extrapolation does not improve those cases: multi-rate models gain under 5 %.
- **It costs stability where it matters most.** Konjugate's stiff couplings are mostly dissipative, thermal, chemical and mechanical dampers alike, and there it turns a coupling stable at every step into one limited at $H\,c/m \approx 1$, with no warning short of the stability analysis learning a second amplification map.
- **It does not reach Update coupling.** Co-simulation-style models, the quarter car first, exchange values as Updates, held over the step by design. Extrapolating Updates would change what an Update means, and the proposal's own rule, held for the step after a node's Update changed, would switch it off every step for exactly these models.
- **It is not free in the product.** A second snapshot in every checkpoint's solver state, fallbacks at interventions, live parameter changes and resets, a run-configuration field and its UI, a stability map of its own, and tests for each.

Keep held coupling as the node-by-node scheme, and point to a whole-model method when the coupling's accuracy matters, as [Choosing a method](../choosingAMethod.md) does.

**What would change the answer.** Two things. First, if the whole-model Verlet were dropped for good while models of conservative mechanics split over Verlet nodes turned out to be common: extrapolation limited to Verlet nodes would then be the cheapest partial remedy, second order and with the energy's growth 18 to 300 times slower, though not bounded. Second, a model whose parts cannot take stages, above all FMUs in co-simulation. For FMUs the place is not the engine's snapshot but the FMU's inputs: FMI 2.0 co-simulation lets an importer pass the derivatives of each input to an FMU that declares `canInterpolateInputs` (`fmi2SetRealInputDerivatives`), so the FMU extrapolates them with its own integrator. Konjugate's FMU import does not use it today; if co-simulation with FMUs ever needs the accuracy, that is the study to make, with the same prototype and the quarter car split into two FMUs.

## Reproducing

`npm run benchmark:extrapolatedCoupling` (`benchmarks/coupling/graphSplit/extrapolatedCoupling.mjs`; after `--`, `--engine <path>` for a particular engine build, and `--json <file>` to keep the tables) prints every table on this page in about 100 s. It runs the engine only to check the prototype against it, and it is not part of `benchmark:accuracy`: the suite measures what Konjugate does, and Konjugate does not do this. graphSplit's committed models, results and checks are unchanged by the stiff and undamped variants, which its `problem.mjs` builds only when asked.
