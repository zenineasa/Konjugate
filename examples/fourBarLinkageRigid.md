<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Four Bar Linkage Rigid

## Overview

The rigid version of Four Bar Linkage, beside its spring version. The same crank-rocker geometry, the same live-speed crank, but the two rods are exact: the coupler-rocker pin C is placed at every instant where both rods' lengths hold, rather than pulled there by stiff spring-dampers. C's position is two algebraic states (written **0 =** in its card), and each rod is a relationship whose part is the rod's length error, which Konjugate drives to zero by Newton's method at every step. Open both and compare the rods: the spring version's stray by a few percent; these hold to the solve's tolerance.

## Model structure

- **Ground pivot A, Ground pivot D:** fixed, as in the spring version.
- **Crank pin B:** driven by **Crank drive X/Y** about A at the live angular velocity (2 rad/s by default), as in the spring version.
- **Coupler-rocker pin C:** its $x$ and $y$ are algebraic states, with no parts of their own; its velocity states remain on the card but are not used.
- **Coupler rod:** from B to C, into C's $x$: the error $(x_C-x_B)^2+(y_C-y_B)^2-L_c^2$ with $L_c$ = 3 m.
- **Rocker rod:** from D to C, into C's $y$: the error $(x_C-x_D)^2+(y_C-y_D)^2-L_r^2$ with $L_r$ = 2.5 m.

The two rods together make one block of two unknowns, solved at every evaluation. The run configuration is the spring version's (Explicit Euler, 0.002 s), so the comparison is like for like.

## Equations

### The governing equations

A rigid rod holds two points at a fixed distance, which is the constraint the spring version only approximates:

$$|P_C - P_B| = L_c, \qquad |P_C - P_D| = L_r$$

Squared, so that no square root is needed:

$$0 = (x_C-x_B)^2+(y_C-y_B)^2-L_c^2, \qquad 0 = (x_C-x_D)^2+(y_C-y_D)^2-L_r^2$$

### As edge and source-term contributions

Each rod relationship contributes its error as the part of one of C's coordinates: the Coupler rod's to $x_C$, the Rocker rod's to $y_C$. Which coordinate takes which equation does not matter to the solve, since Newton's method finds both together. The crank is as in the spring version:

$$\dot{x}_B=-\omega(y_B-y_A), \qquad \dot{y}_B=\omega(x_B-x_A)$$

## Expected behaviour

Pin B traces its circle about A, and C follows the classic coupler curve, rocking back and forth, as in the spring version. Over a 5 s run, the coupler rod stays within about $3\times10^{-10}$ and the rocker within about $1.4\times10^{-10}$ of their lengths (relative), and C is within about $10^{-9}$ m of where the circles about B and D meet, on the upper branch where it starts. In the spring version, under the same run configuration, the coupler rod strays by up to 2.66 % and the rocker by up to 2.40 %. The rigid version has no stiff springs, so it also has no step limit from them.

## Simplifications

The linkage moves in the plane; $z$ and the orientation states are carried but not used, as in the spring version. C has no mass in the rigid version: it is wherever the rods put it, so the model is kinematic, with no forces in the rods. Newton's method follows the branch C starts on; a linkage driven through a position where the rods line up would have no unique answer there, and this one never reaches it. The crank's slight outward drift under Explicit Euler, reported in the spring version, is present here too, but the rods themselves stay exact.
