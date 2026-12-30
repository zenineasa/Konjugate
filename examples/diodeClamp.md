<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Diode Clamp

## Overview

The smallest model that needs a condition holding at every instant. A 5 V, 50 Hz sine source drives a junction through a resistor R1; a diode runs from the junction to ground, and a second resistor R2 from the junction to a capacitor. The junction holds no charge, so its voltage is not something that changes at a rate: it is whatever value makes the currents into it sum to zero, at every instant. The diode's exponential current means that value cannot be written as "voltage = …", so the junction's voltage is a balance (written **0 =** in its card, "the sum of what reaches it is zero") that Konjugate finds by Newton's method at every step. It opens ready to run.

## Model structure

- **Junction** (drawn as a dot): one state, its voltage $V$, marked **0 =**. Its own part is the source branch's current through R1 minus the diode's current.
- **Capacitor**: one state, its charge $q$ in coulombs; its voltage is $q/C$.
- **Resistor** (R2): one two-way relationship from the junction to the capacitor, the current $(V - q/C)/R_2$. Running both ways, it is added to the capacitor's charge and subtracted from the junction's balance, which is Kirchhoff's current law at the junction.

The run configuration is Stiff (Rodas5P) over five cycles (0.1 s), with the charge given its own absolute tolerance because it is around $10^{-5}$ C. **Amplitude** is a live parameter, so you can change the source while it runs.

## Equations

### The governing equations

Kirchhoff's current law at the junction, with Shockley's diode equation for the diode's current:

$$0 = \frac{A\sin(2\pi f t) - V}{R_1} - I_s\left(e^{V/V_T} - 1\right) - \frac{V - q/C}{R_2}$$

The capacitor charges with the current through R2:

$$\dot{q} = \frac{V - q/C}{R_2}$$

### As edge and source-term contributions

The junction's own part is the first two terms (source branch minus diode), and the Resistor relationship's part $(V - q/C)/R_2$ is subtracted from it at the junction and added to the capacitor's charge. Konjugate sums these parts into the junction's equation and solves it for $V$ at every evaluation; the capacitor's charge is integrated as any Rate state is.

## Expected behaviour

On each positive half-wave the diode conducts and holds the junction near 0.69 V, however much the source rises above it; on each negative half-wave the diode is off and the junction follows the source, through the divider of R1 and R2 with the capacitor, down to about −2.9 V. The capacitor charges negative over the first cycles, down to about −1.4 V, so the clamp's output settles lower than it starts. The junction's equation holds to about $10^{-11}$ A at every sample, and the run agrees with an independent reference (Runge–Kutta 4 at a microsecond step with Newton at every stage) to about $10^{-8}$ V. Raise **Amplitude** while it runs and the positive peaks barely move, while the negative ones follow it.

## Simplifications

The diode is Shockley's ideal equation with a fixed thermal voltage: no series resistance, no junction capacitance, no breakdown and no temperature dependence. The source is ideal and the resistors are linear. The tutorial "A condition that holds at every instant" starts from this model with the junction's voltage left as a Rate and walks you through choosing **0 =**.
