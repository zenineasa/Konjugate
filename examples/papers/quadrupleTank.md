<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Quadruple Tank

## Overview

Four water tanks and two pumps, a laboratory rig built by Karl Henrik Johansson (2000) to teach multivariable control. Each pump fills one lower tank directly and, through its valve, the upper tank on the other side, which drains into the other lower tank. Two PI controllers hold the two lower levels. Set the valves one way and the rig is easy to control; set them the other way and the same rig has a right-half-plane zero: push one pump harder and the level it feeds first rises, then falls, and a controller tuned for the easy setting gives up.

## Model structure

- **Tank 1, Tank 2 (lower), Tank 3, Tank 4 (upper):** one node per tank, each with one state, its level $h$ in cm. Each drains through the hole in its bottom.
- **Pump 1, Pump 2:** one node per pump with its PI controller. Each keeps two states: the level its controller reads ($m$, through a level sensor with a 1 s lag) and the integral of its error (`integral`).
- **Eight relationships:** each pump into its lower tank (the valve's share $\gamma$ of its flow) and into the upper tank on the other side (the rest, $1-\gamma$); Tank 3 draining into Tank 1 and Tank 4 into Tank 2; and each level sensor, Tank 1 → Pump 1 and Tank 2 → Pump 2.
- **Shared parameters:** every constant in one place in the Parameters table. The two valves, the two pumps' manual voltages, the two setpoints and the two controllers' on switches are **Live**, so in the desktop app they can be changed while the run goes. Tank 1's setpoint steps up 2 cm after 100 s. At 300 s the two valves turn from 0.70 and 0.60 to 0.43 and 0.34, also on a schedule; remove the valves' schedules in the Parameters table to keep the rig at P−, or to set it to P+ from the start.
- **Run configuration "2000 seconds":** Adaptive (Dormand–Prince) with a relative tolerance of 1e-8, a sample every second. Run it for 2000 s. Units are cm, s and V, as in the paper.

## Equations

### The governing equations

The rig's equations, as Johansson writes them (2000, eq. 1), with $q_i = a_i\sqrt{2 g h_i}$ the outflow of tank $i$ and $v_1$, $v_2$ the pump voltages:

$$A_1\dot{h}_1 = -q_1 + q_3 + \gamma_1 k_1 v_1, \qquad A_2\dot{h}_2 = -q_2 + q_4 + \gamma_2 k_2 v_2$$

$$A_3\dot{h}_3 = -q_3 + (1-\gamma_2) k_2 v_2, \qquad A_4\dot{h}_4 = -q_4 + (1-\gamma_1) k_1 v_1$$

Each pump's voltage is its manual value plus a PI controller on its lower tank's level, measured in volts by a sensor of gain $k_c$:

$$v_i = \max\left(0,\ v_{0,i} + K_i k_c \left(r_i - m_i + \frac{1}{T_{i,i}}\int (r_i - m_i)\,dt\right)\right)$$

Linearised about an operating point, the two finite zeros of the rig's transfer matrix are the roots of

$$(1 + sT_3)(1 + sT_4) - \frac{(1-\gamma_1)(1-\gamma_2)}{\gamma_1 \gamma_2} = 0$$

with $T_i = (A_i/a_i)\sqrt{2h_i/g}$. One of them is in the right half-plane, and the rig non-minimum phase, when $\gamma_1 + \gamma_2 < 1$ (the paper's section III).

### As edge and source-term contributions

- Each tank's own source term gives $-a_i\sqrt{2 g \max(h_i, 0)}/A_i$.
- Pump $i$ → its lower tank gives $\gamma_i k_i v_i / A$, and → the upper tank on the other side $(1-\gamma_i) k_i v_i / A$, with $v_i$ worked out from the pump's own states as above.
- Tank 3 → Tank 1 and Tank 4 → Tank 2 give $a\sqrt{2 g \max(h, 0)}/A$ of the tank above to the tank below.
- Each sensor gives $(h - m)/\tau_s$ to its pump's measured level, and each pump's own source term integrates $r - m$ while its controller is on.

**Parameters**: tank areas (`area1` to `area4`) 28, 32, 28 and 32 cm²; outlet areas (`a1` to `a4`) 0.071, 0.057, 0.071 and 0.057 cm²; `g` 981 cm/s²; sensor gain `kc` 0.5 V/cm, sensor lag `tauS` 1 s. At the minimum-phase operating point P−: pump gains `k1`, `k2` 3.33 and 3.35 cm³/(V s), valves `gamma1`, `gamma2` 0.70 and 0.60, pump voltages `v1`, `v2` 3.00 V, controllers `kp1` 3.0 with `ti1` 30 s and `kp2` 2.7 with `ti2` 40 s. At the non-minimum-phase point P+ the paper's settings are `k1`, `k2` 3.14 and 3.29, `gamma1`, `gamma2` 0.43 and 0.34, `v1`, `v2` 3.15 V, and `kp1` 1.5 with `ti1` 110 s and `kp2` −0.12 with `ti2` 220 s.

## Expected behaviour

The example starts at P− with both controllers on: at 3.00 V on both pumps the levels rest at 12.26, 12.78, 1.63 and 1.41 cm (the paper's operating point: 12.4, 12.7, 1.8 and 1.4 cm). After 100 s Tank 1's setpoint steps up 2 cm, 1 V at the sensor. Tank 1 follows it with a small overshoot, peaking at 7.19 V, and both levels are within 0.05 V of their setpoints 46 s after the step and within 0.02 V after 70 s; Tank 2 moves by at most 0.15 cm. Pump 1 jumps from 3.00 to 6.00 V and settles at 3.52 V, and pump 2 drifts down to 2.74 V. The paper's figure 10 shows the same step in its own simulation of the rig: Tank 2 up by about 0.08 V and back, pump 1 from 3 to 6 V and back to about 3.5 V, pump 2 down to about 2.7 V.

At P+ with the paper's P+ settings the same step takes about 2,400 s to settle within 0.05 V. Tank 2 swings up by 3 cm on the way, 1.50 V at the sensor, highest 265 s after the step; pump 1 jumps from 3.15 to 4.65 V and falls slowly to 2.75 V, and pump 2 climbs to 3.79 V. The paper's figure 11 shows Tank 2 swinging up about 1.5 V and taking most of the 4,000 s plotted to come back, pump 1 from about 3.1 to 4.5 V and down to about 2.65 V, and pump 2 climbing to about 3.8 V; the paper calls the settling time about ten times that at P−. Without the controllers, at P+, raising pump 1 by 0.5 V and lowering pump 2 by 0.5 V makes Tank 1 rise 0.27 cm in the first 27 s, then fall below where it started after 70 s and settle 0.90 cm lower: the right-half-plane zero at $s = +0.013$ s⁻¹. At P− the same change raises Tank 1 steadily by 1.13 cm.

At 300 s the schedules turn Valve 1 to 0.43 and Valve 2 to 0.34 while the P− controllers run, and they give up: about three minutes later pump 2 is at 0 V and stays there, Tank 3 is empty, and Tank 2, fed through Tank 4 by pump 1, rises past 20 cm and settles at 38.9 cm, while Tank 1 holds its setpoint. With the controllers set to the paper's P+ settings at the same moment, both levels hold, Tank 2 swinging by 3.9 cm, and settle within 0.05 V after about 2,500 s. Linearised at the paper's levels, the model's time constants are 62.7, 90.3, 23.9 and 30.0 s at P− and 63.2, 91.4, 39.0 and 56.1 s at P+ (the paper: 62, 90, 23, 30 and 63, 91, 39, 56 s), its static gains 2.6, 1.5, 1.4 and 2.8 at P− and 1.5, 2.5, 2.6 and 1.6 at P+ (the paper: 2.6, 1.5, 1.4, 2.8 and 1.5, 2.5, 2.5, 1.6), its zeros −0.058 and −0.017 s⁻¹ at P− and −0.056 and +0.013 s⁻¹ at P+ (the paper: −0.060, −0.018 and −0.057, 0.013), and its relative gain 1.40 at P− and −0.64 at P+ (the paper: 1.40 and −0.64).

## Simplifications

- The constants are those of the paper's own rig. The levels the model rests at, worked out from them, differ from the paper's operating points by up to 0.17 cm.
- A pump cannot run backwards and a tank cannot hold less than nothing, but nothing stops a tank from overfilling: the paper's tanks are 20 cm tall, so they would overflow long before 38.9 cm.
- The controllers have no protection against integrator windup, so one that is saturated keeps winding up its integral.
- The level sensors' 1 s lag is ours; the paper gives none.
- The paper's figures 10 and 11 are read by eye, to about 0.05 V; the model is compared with the paper's own simulation in them (dashed), not with its identified linear model or the measured rig.

## Sources

- K. H. Johansson (2000), [The quadruple-tank process: a multivariable laboratory process with an adjustable zero](https://doi.org/10.1109/87.845876), IEEE Transactions on Control Systems Technology 8, 456–465: the rig, its model, constants and operating points, its time constants, transfer matrices, zeros and relative gains, its PI controllers and their step responses.
