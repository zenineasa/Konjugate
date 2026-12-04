<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Quarter Car Co-Simulation

## Overview

A quarter of a car, the chassis on its suspension and the wheel on its tyre, driven over a 10 cm step in the road and split into two simulators that only exchange values every macro step: the co-simulation benchmark of Sadjina, Kyllingstad, Skjong and Pedersen (2017). Each simulator runs on its own between exchanges, so the two never agree exactly on the energy passing between them, and the coupling adds energy that no part of the car holds. The example measures that energy as it runs, from the four values the two simulators exchange and nothing else.

## Model structure

- **Chassis (S1):** the chassis mass alone, with its position and speed. Its input is the suspension force, held over each macro step; its output is its speed.
- **Suspension and wheel (S2):** the suspension spring and damper, the wheel and the tyre on the road, with the chassis position it integrates itself, the wheel's position and speed, the chassis speed it received and the suspension force it reports. It runs in 10 substeps per macro step, as the paper's forward Euler with a micro step of a tenth of the macro step.
- **Coupling energy:** the energy the coupling has added, with the two coupling values of the step before.
- **Four relationships:** the suspension force into the chassis, the chassis speed into S2, and the coupling values into the energy check.
- **Shared parameters:** every constant in one place in the Parameters table. The road height is **Live**: in the desktop app it can be changed while the run goes, and each change of height is a new step for the coupling to get wrong.
- **Run configuration "Macro step 1 ms":** Euler node by node with a global step of 1 ms, the macro step, and a sample every macro step. Run it for 4 s. Every node reads the others as they were at the start of the global step, which is exactly a co-simulation with its inputs held constant over each macro step; change the global step to change the macro step.

## Equations

### The governing equations

The quarter car (the paper's eq. 18), with $z_c$ and $z_w$ the heights of the chassis and the wheel and $z$ the road:

$$m_c\,\ddot{z}_c = -F_c, \qquad m_w\,\ddot{z}_w = -k_w\,(z_w - z) + F_c$$

$$F_c = k_c\,(z_c - z_w) + d_c\,\mathrm{sign}(\dot{z}_c - \dot{z}_w)\,|\dot{z}_c - \dot{z}_w|^{2/(1+2 n_d)}$$

S1 receives $F_c$ and returns $\dot{z}_c$; S2 receives $\dot{z}_c$ and returns $F_c$ (eq. 20). Each holds what it received from $t_i$ to $t_{i+1}$. The energy the coupling adds over the macro step is

$$\Delta E_{i+1} = \left[\dot{z}_c(t_i)\,F_c(t_{i+1}) - F_c(t_i)\,\dot{z}_c(t_{i+1})\right]\Delta t$$

the paper's residual energy (its eq. 10) with the sign of energy added: zero when the coupling passes on exactly what it receives.

### As edge and source-term contributions

- The chassis's own source term gives $\dot{z}_c = v_c$; the relationship from S2 gives $\dot{v}_c = -F_c/m_c$, with $F_c$ as S2 reported it at the start of the step.
- S2's own source terms give $\dot{z}_c = u$, $\dot{z}_w = v_w$ and $\dot{v}_w = (k_w (z - z_w) + F)/m_w$, with $F$ the spring and damper force from its own states and the received speed $u$, and set the reported force from the same formula at the end of each step.
- The relationship from the chassis sets $u$, the speed S2 holds over the next step.
- The energy check keeps $u$ and $F$ from the step before and adds $u_{\text{before}}\,F - F_{\text{before}}\,u$ as its rate, so it adds up the energy one macro step late.

**Parameters**: `mc` 400 kg, `mw` 40 kg, `kc` 15,000 N/m, `kw` 150,000 N/m, `dc` 1,000 N s/m, `nd` 0.5 (linear damping) and the road height `road` 0.1 m, the paper's Table II. Everything starts at rest at height 0, so the tyre spring holds 750 J at the start.

## Expected behaviour

The chassis rises to 16.2 cm after 0.48 s and is back within 1 mm of the step's 10 cm by 3.94 s. Over those 4 s at a macro step of 1 ms, the coupling energy reaches 6.35 J, against 750 J stored in the tyre at the start. The paper reports 6.4 J. 5.48 J of it is added in the first half second, while the most energy passes between the two simulators.

Compared with the same quarter car as one model, run with Adaptive at a relative tolerance of 1e-12, the power the chassis passes to the suspension, $\dot{z}_c F_c$, is wrong by 1.23 W on average over the 4 s, and averages 0.39 W where the one model gives none. The paper gives 1.3 W and 0.4 W. Half the energy check's power per step, which the paper uses to estimate the first error from the coupling values alone, averages 1.15 W. With the paper's nonlinear damper ($d_c$ = 900, $n_d$ = 1.5), run for 2 s, the three are 0.60 W, 3.6 W and 4.8 J; the paper gives 1, 4 and 5 to one figure.

The error grows in step with the macro step: at 0.1 ms the power is wrong by 0.121 W on average, at 1 ms by 1.23 W and at 10 ms by 14.5 W, as the paper's figure 4 shows. Run long enough, the co-simulation dies away at a macro step of 53.0 ms and grows without end at 53.5 ms. The paper says it becomes unstable at about 58.5 ms; within a 4 s run, the largest force in the last second first exceeds the largest in the first second between 58.5 and 59 ms.

## Simplifications

- The road is a single step at the start, as in the paper; the car does not move along it.
- S1's output, the speed of the chassis under a held force, is exact: forward Euler integrates a constant acceleration exactly. Only S2 makes an error of its own, with its 10 Euler substeps.
- The energy check uses the rectangle rule of the paper, one value per macro step, and adds it one macro step late.
- The paper's eq. 10 written literally, $-\mathbf{u}(t_i)\cdot\mathbf{y}(t_{i+1})$ with S1's input $-F_c$, gives the same 6.35 J with the opposite sign; the energy the paper reports as added is this one.
- The paper does not say how long the linear case runs; 4 s, the length of its figure 6, gives its numbers.
- The paper's adaptive macro step, the method it proposes, is not part of this example: every macro step here is the same.

## Sources

- S. Sadjina, L. T. Kyllingstad, S. Skjong, E. Pedersen (2017), [Energy conservation and power bonds in co-simulations: non-iterative adaptive step size control and error estimation](https://doi.org/10.1007/s00366-016-0492-8), Engineering with Computers 33, 607–620 ([preprint](https://arxiv.org/abs/1602.06434)): the benchmark, its split into two simulators, its parameters, the residual energy and its results with a constant macro step.
