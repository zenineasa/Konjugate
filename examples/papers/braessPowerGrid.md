<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Braess's Paradox in a Power Grid

## Overview

Eight machines on a small power grid, four generators and four consumers joined by ten transmission lines: the grid Dirk Witthaut and Marc Timme (2012) built to show Braess's paradox in a power grid. Every machine turns with the grid's 50 Hz, and the grid works as long as they all stay in step, each at its own fixed phase. With every line able to carry 1.03 times the power one machine makes, they do. Build a second line beside one of the lines, more capacity and nothing taken away, and the grid can no longer stay in step: it falls apart into two halves turning at different speeds, a blackout on a real grid.

## Model structure

- **Generator 2, 3, 4, 7 and Consumer 1, 5, 6, 8:** one node per machine, numbered as in the paper, each with two states: its phase $\varphi$ in rad, measured against the grid's 50 Hz, and its frequency deviation $\omega$ in rad/s, zero while it runs in step. A generator feeds the power $P$ into the grid, a consumer takes it out, and each is damped by $\alpha$.
- **Ten transmission lines, twenty relationships:** lines 1–2, 1–7, 2–3, 7–3, 3–4, 4–5, 4–8, 5–6, 8–6 and 6–1, each two relationships, one into the machine at each end. A line carries power by the sine of the phase difference across it, at most its capacity $K$.
- **Shared parameters:** every constant in one place in the Parameters table. The line capacity and the upgrade of line 3–4 are **Live**, so in the desktop app they can be changed while the run goes. The upgrade follows a schedule: 0, the grid as the paper starts it, until 100 s, then 1.03, a second line built beside line 3–4. Remove the schedule in the Parameters table to keep the grid as the paper starts it.
- **Run configuration "200 seconds":** Adaptive (Dormand–Prince) with a relative tolerance of 1e-8, a global step of 0.01 s and a sample every 0.1 s, run for 200 s. Powers and capacities are in the paper's units, with $P = 1$. A run as it comes shows the grid settle into step, take the upgrade at 100 s and fall apart.

## Equations

### The governing equations

The paper's model of a power grid (Witthaut and Timme 2012, eq. 1): each machine $j$'s phase against the grid's reference is driven by its power, damped, and pulled by every line to it,

$$\ddot{\varphi}_j = P_j - \alpha\,\dot{\varphi}_j + \sum_i K_{ij} \sin(\varphi_i - \varphi_j)$$

with $P_j = +P$ for a generator and $-P$ for a consumer, $K_{ij} = K$ for each line and $K_{34} = K + \Delta K$ for line 3–4. The grid runs in step when every $\dot{\varphi}_j = 0$: each line then carries a fixed power $K_{ij}\sin(\varphi_i - \varphi_j)$ and the powers balance at every machine. A line carries at most $K_{ij}$, and around every loop of lines the phase differences must add up to a whole number of turns, since every machine has one phase. In this grid, with $\Delta K = 0$, such a state exists only when

$$K \geq K_c = P$$

(the paper's eq. 2). For a small upgrade the paper works out how the critical capacity rises (eq. 8): with $K_c = (1 + \delta) P$ and $K_c + \Delta K = (1 + \epsilon) P$,

$$\epsilon = 2\delta + \frac{1}{2}\left[2\delta + \left(2 + \sqrt{6}\right)\sqrt{\delta}\right]^2$$

### As edge and source-term contributions

- Each machine's own source terms give $\dot{\varphi} = \omega$ and $\dot{\omega} = \pm P - \alpha\,\omega$, $+P$ for a generator and $-P$ for a consumer.
- Each line $i$–$j$ gives $K \sin(\varphi_i - \varphi_j)$ to $\omega_j$ and $K \sin(\varphi_j - \varphi_i)$ to $\omega_i$; line 3–4 gives $(K + \Delta K)$ times the sine.

**Parameters**: `power` $P$ 1 s⁻², `damping` $\alpha$ 1 s⁻¹, `capacity` $K$ 1.03 s⁻² and `upgrade` $\Delta K$ 0 s⁻², scheduled to 1.03 s⁻² from 100 s: the paper's figure 1, $K = 1.03\,P$ and $\alpha = P$, with every machine starting at $\varphi = \omega = 0$.

## Expected behaviour

From rest the grid locks in step: every frequency deviation is within 0.01 rad/s of zero after 7.9 s. Six lines then carry 1.0 each, 97 % of their capacity: from generators 2 and 7 into consumer 1 and on to consumer 6, and from generator 3 through generator 4 into consumers 5 and 8. Lines 2–3, 7–3, 5–6 and 8–6 carry nothing. The five machines on the left, consumer 1 and generators 2, 3, 4 and 7, make 3 more than they use, and consumers 5, 6 and 8 on the right take it over lines 1–6, 4–5 and 4–8, which can carry 3.09 together.

With the upgrade of line 3–4 at 1.03, as if a second line were built beside it, there is no longer a state in step: the critical capacity rises from $K_c = P$ to $1.045\,P$, above the grid's 1.03. When the schedule makes that change at 100 s in the running grid, the machines start to drift within a fraction of a second and the frequency deviations pass 1 rad/s at 106.6 s. The grid splits in two: the five machines on the left run 0.223 rad/s fast, consumers 5, 6 and 8 run 0.371 rad/s slow, and the two halves slip a whole turn against each other every 10.6 s, with deviations of up to 1.5 rad/s. Continue the run with the upgrade set back to 0 and the grid locks in step again: taken away at 200 s, every deviation is back within 0.01 rad/s 20.7 s later.

Worked out from the model's state in step, $K_c$ is 1.00045, 1.0042, 1.0144 and 1.0443 for an upgrade $\Delta K$ of 0.005, 0.05, 0.2 and 1, against 1.00045, 1.0043, 1.0166 and 1.0742 from the paper's eq. 8, which holds for a small upgrade only.

## Simplifications

- Every machine is the same: one inertia, one damping and one power. A consumer is a turning machine too, such as a motor.
- Nothing controls the grid: no generator changes its power when the frequency drops, so a grid out of step stays out of step until the line is changed back. A real grid's protection would trip lines and machines instead, which is the blackout.
- The lines lose nothing on the way, as in the paper.
- The paper's figure 1 also adds a new line elsewhere in the grid; this example builds the other change it shows, line 3–4 made twice as strong.
- The critical capacity with the upgrade, the drift and the two halves' speeds are worked out from the paper's equations, not quoted from it.

## Sources

- D. Witthaut, M. Timme (2012), [Braess's paradox in oscillator networks, desynchronization and power outage](https://doi.org/10.1088/1367-2630/14/8/083036), New Journal of Physics 14, 083036: the model, the grid, its parameters, the critical capacity and its rise with an upgrade.
- D. Braess (1968), [Über ein Paradoxon aus der Verkehrsplanung](https://doi.org/10.1007/BF01918335), Unternehmensforschung 12, 258–268: the paradox as first found, in a road network.
