<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Andrews Squeezer

## Overview

Andrews' squeezing mechanism, a classic test problem for constrained mechanical systems: seven rigid bodies in a plane, a motor driving one of them and a spring pulling another, joined into closed loops. It comes from the IVP Test Set of Mazzia and Magherini, with its reference solution, and the example reproduces it at the test set's time. The bodies are written in their seven angles, the equations of motion are the test set's own, and the loops close at every instant through six conditions whose six multipliers, the joints' forces, are found. The conditions read only the angles, which change through their rates, so Konjugate differentiates them twice to reach the multipliers (index 3).

## Model structure

One node, **Squeezer**, holds the whole mechanism:

- **The angles** $\beta, \theta, \gamma, \varphi, \delta, \omega, \varepsilon$ (rad), started at the test set's consistent values.
- **Their rates** (rad/s), started at zero.
- **Their accelerations**, algebraic states: each found by its row of the equations of motion, $0 = M(q)\,\dot w + G(q)^\mathsf{T}\lambda - f(q, w)$.
- **The multipliers** $\lambda_1, \dots, \lambda_6$, found.
- **Six conditions**, loop 1 to loop 3, each in $x$ and in $y$: the closure $g(q) = 0$.

The motor's torque, 0.033 N m, is a parameter; the masses, inertias, lengths and the spring are the test set's, written into the equations. The run configuration is Adaptive at a relative tolerance of $10^{-10}$ over the test set's interval, 0.03 s.

## Equations

### Equations of motion

$$M(q)\,\ddot q = f(q, \dot q) - G(q)^\mathsf{T}\lambda, \qquad g(q) = 0, \qquad G = \frac{\partial g}{\partial q}$$

The accelerations and the multipliers are found together, one block of 13, from the seven rows above and from the closures differentiated twice.

## Expected behaviour

The motor turns the crank $\beta$ about two and a half turns in 0.03 s. At $t$ = 0.03 s the seven angles agree with the test set's reference to about 9.5 significant digits (the largest relative difference about $3\times10^{-10}$), and the loops stay closed to within about $10^{-13}$ m at every sample. The benchmark suite runs the same comparison under Adaptive, Stiff and Runge–Kutta 4.

## Simplifications

None of its own: the model is the test set's, including its constants. The mechanism keeps accelerating under its motor with nothing to limit it, which the validation notes as growth the model intends; the test set's interval of 0.03 s is the comparison that matters.
