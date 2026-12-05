---
type: Guide
title: Choosing a method
description: When to use each integration method, from the signs a run shows, with the benchmark behind each. Written from src/integrationMethods.mjs (methodGuide), which the Run dialog's "?" shows.
tags: [integration, methods, help, in-app]
status: stable
---

# Choosing a method

<!-- Written by scripts/writeMethodGuide.mjs from src/integrationMethods.mjs (methodGuide); edit it there. -->

Start with Euler, node by node. Change the method when you see one of these signs.

## Signs

* **Halving the global step changes the results you care about.** Use Runge–Kutta 4, or Adaptive to have the steps chosen for you. Evidence: [Convergence order](../benchmarks/verification/convergenceOrder).
* **Energy grows in an oscillator that should keep it: a spring, a pendulum, an LC circuit.** On the node's Numerics tab, set Integration to Semi-implicit Euler, or Verlet for second order. Evidence: [Harmonic oscillator](../benchmarks/mechanical/harmonicOscillator), [Pendulum](../benchmarks/mechanical/pendulum).
* **Energy grows across Verlet nodes coupled to each other without damping, or the model check says so.** Verlet is for a node on its own or weakly coupled. Each node reads the others a step late, which adds energy at every step across nodes strongly coupled without damping: use Runge–Kutta 4 for the run. Semi-implicit Euler grows it faster. Evidence: [Graph split](../benchmarks/coupling/graphSplit).
* **Results jump or lag at a switch: a PWM, a thermostat, a contact.** Use Runge–Kutta 4, Adaptive or Stiff: each finds the instant a condition switches and steps to it. Evidence: [Switched circuits](../benchmarks/electrical/switchedCircuits), [Bouncing ball](../benchmarks/mechanical/bouncingBall).
* **Tightly coupled nodes need many substeps, or disagree with the same model built as one node.** Use Runge–Kutta 4, Adaptive or Stiff, which step every node together. Evidence: [Graph split](../benchmarks/coupling/graphSplit).
* **The model check says the model is stiff, or Adaptive takes tiny steps and rejects many.** Use Stiff. Evidence: [Robertson](../benchmarks/chemistry/robertson), [Van der Pol](../benchmarks/oscillators/vanDerPol), [Prothero–Robinson](../benchmarks/verification/protheroRobinson).
* **A stiff model needs a tight tolerance, 1e-6 or tighter, and is slow under Stiff.** Under Stiff, choose Rosenbrock, fifth order: it takes far fewer steps for the same accuracy. Stiff chooses it for you when the relative tolerance is tighter than 1e-6, unless the run already names its solver. Evidence: [Robertson](../benchmarks/chemistry/robertson).
* **A stiff model with thousands of states is slow under Stiff.** Under Stiff, try the BDF solver, which factorises less often. Keep Rosenbrock if the model switches often. Evidence: [Stiff network](../benchmarks/scaling/stiffNetwork).

## The methods

* **Euler, node by node**: The default. Each node steps on its own: quick, and fine for a first look. A node's Integration can be Explicit, Semi-implicit or Verlet.
* **Semi-implicit Euler and Verlet**: For a node that oscillates: its energy stays bounded instead of growing. Verlet is second order. Both are for a node on its own or weakly coupled: across strongly coupled nodes without damping, use Runge–Kutta 4.
* **Runge–Kutta 4**: Smooth models, accurate at a step you choose.
* **Adaptive**: An accurate answer without choosing the step: it keeps the error within a tolerance. Its solver is Tsit5.
* **Adaptive, Dormand–Prince**: The classic pair (MATLAB's ode45, SciPy's RK45), Adaptive's method before Tsit5: about the same work for a somewhat larger error.
* **Stiff, Rosenbrock**: Models with very fast and very slow parts together. Best for most stiff models.
* **Stiff, Rosenbrock, fifth order**: The same at a tight tolerance, and chosen for you tighter than 1e-6: far fewer steps than Rosenbrock for the same accuracy, each a little dearer.
* **Stiff, BDF**: Large stiff models, thousands of states, that switch rarely: it factorises less often than Rosenbrock, which pays where factorising is slow.

## Precision

Konjugate currently computes in 64-bit floating point (IEEE 754 double, about 16 significant digits), the same on the desktop, in the browser (the same engine, built to WebAssembly) and from the command line. An FMU's variables declared 32-bit (FMI 3.0 Float32) are converted to 64-bit at the FMU's boundary: read as doubles, and rounded to 32 bits when a value is set into one. A relative tolerance tighter than about 1e-14 asks for more digits than 64 bits hold, and the run cannot meet it: it takes more steps for no better answer, or stops because its step became too small to take. Such a tolerance is still run, with a warning beside it in the Run dialog, in the model check and on the command line.
