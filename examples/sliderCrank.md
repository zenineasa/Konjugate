<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Slider Crank

## Overview

A slider crank driven by a torque, with every rod rigid and every force in it found. The crank pin and the slider are point masses written in $x$ and $y$; the crank and the connecting rod are relationships that only hold their lengths (the **Rigid rod** template), and the slider's guide holds it on the $x$ axis. The crank's force, the rod's force and the guide's normal force are found states, wired back to the masses as ordinary relationships. Unlike the rigid four bar, whose pin has no mass and is placed where the rods meet, the masses here move under forces, so the lengths are conditions on positions that change through their rates: Konjugate differentiates them twice to reach the forces (index 3) and moves the masses back onto the constraints after every accepted step.

## Model structure

- **Ground pivot A:** the crank's fixed pivot at the origin; its position never moves.
- **Crank pin B:** 0.5 kg, starting at the top of the crank, at rest; the crank's **Crank force** (N) is found.
- **Slider C:** 1 kg on its guide, braked by a damper of 5 N s/m; the connecting rod's **Rod force** and the guide's **Normal force** (N) are found. Its $x$ starts near: the run puts it where the rod meets the guide.
- **Crank:** a rigid rod of 0.1 m from A to B. **Connecting rod:** a rigid rod of 0.3 m from B to C.
- **Crank force, Drive torque, Rod force on B, Rod force on C:** each in $x$ and in $y$. The drive torque of 1 N m acts on the pin as $\tau/r$ across the crank, and it is a live control.

The run configuration is Adaptive at a relative tolerance of $10^{-9}$, 5 s. The **Conditions** list shows three equations reduced at index 3.

## Equations

### The masses

$$m_B\,\dot{\mathbf v}_B = \mathbf F_\text{crank} + \mathbf F_\tau - \mathbf F_\text{rod}, \qquad m_C\,\dot{\mathbf v}_C = \mathbf F_\text{rod} + N\,\hat{\mathbf y} - b\,v_{C,x}\,\hat{\mathbf x}$$

Each rod's force acts along the rod, its found tension times the unit vector between its ends.

### The conditions

$$|P_B - P_A| = r, \qquad |P_C - P_B| = l, \qquad y_C = 0$$

## Expected behaviour

The crank spins up under the torque while the damped slider brakes it, and the speed settles towards where the damper takes all the drive's power. After 5 s the crank turns at about 39.5 rad/s (377 rpm), having made about 32 turns. The rods hold their lengths to within about $5\times10^{-12}$ m and the slider stays on its guide to $10^{-14}$ m. Against the same mechanism written in its crank angle alone (one equation of motion), the crank angle is within about $10^{-7}$ rad and the slider within about $6\times10^{-9}$ m over the whole run, and the connecting rod's found force, which reaches about 507 N, within about $10^{-4}$ N of what that motion needs.

## Simplifications

The rods are massless, the joints frictionless and the guide smooth; the pin and the slider are point masses. The mechanism moves in the plane. The crank is never at a position where the rod and crank line up with the guide such that the slider's position would be undecided; with a connecting rod three times the crank, it never can be. The crank spinning up from rest is growth the model intends, which the validation notes as such.
