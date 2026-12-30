<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Ideal Gear Drive Train

## Overview

The Modelica Standard Library's drive train example (Modelica.Mechanics.Rotational.Examples.First), with its ideal gear rigid. A motor's rotor, driven by a sine torque, turns inertia2 through a gear of ratio 10, and inertia2 turns a load through a stiff spring. The gear holds the ratio of the two speeds at every instant, a condition listed under **Holds at every instant**, and its torque is a found state: nothing is reflected through the gear by hand. The condition reads only the speeds, which change through their rates, so Konjugate differentiates it once to reach the torque (index 2).

## Model structure

- **Motor inertia:** $\varphi$ and $\omega$, $J$ = 0.1 kg m², driven by **Drive torque**, $10\sin(2\pi\cdot 5\,t)$ N m; the amplitude is a live control.
- **Ideal gear:** no state but its **Torque** (N m), found. **Gear torque on the motor** takes $\tau/i$ from the motor; **Gear torque on inertia 2** passes $\tau$ to inertia2.
- **Ideal gear ratio:** a relationship from the motor to inertia2 that adds nothing and holds $\omega_1 = i\,\omega_2$ with $i$ = 10.
- **Inertia 2:** $J$ = 2 kg m², with a bearing damper of 10 N m s/rad.
- **Load inertia:** $J$ = 2 kg m², joined to inertia2 by a spring of $10^4$ N m/rad.

The run configuration is Adaptive at a relative tolerance of $10^{-9}$, 1 s, as in the Modelica example.

## Equations

### The inertias

$$J_1\dot\omega_1 = M(t) - \frac{\tau}{i}, \qquad J_2\dot\omega_2 = \tau - d\,\omega_2 + c\,(\varphi_3-\varphi_2), \qquad J_3\dot\omega_3 = c\,(\varphi_2-\varphi_3)$$

### The gear

$$\omega_1 = i\,\omega_2 \quad\Rightarrow\quad \dot\omega_1 = i\,\dot\omega_2$$

The second form reads $\tau$, so it gives the gear's torque at every instant. The constraint is linear, so the integrator keeps it to rounding and no projection is needed.

## Expected behaviour

The motor's oscillation drives inertia2 and the load, whose spring rings at its own frequency on top of the drive. Over the 1 s run, every angle and speed of inertia2 and the load is within about $10^{-8}$ (relative to its range) of the exact solution, and within the published Modelica reference result's own accuracy, about $3\times10^{-4}$, of it. The motor turns ten times as fast as inertia2 to within $10^{-14}$ rad/s, and its angle stays ten times inertia2's. The gear's torque reaches about 37.7 N m. The benchmark suite compares this example with the same drive train with its gear removed by hand.

## Simplifications

The gear is ideal: no backlash, no friction and no inertia of its own. The bearing damper is the only loss. Inertia2's flange points opposite to the load's in the Modelica model, which is why the benchmarks read inertia2 with its sign changed.
