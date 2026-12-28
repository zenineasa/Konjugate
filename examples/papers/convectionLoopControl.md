<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Convection Loop Control

## Overview

A ring of water standing upright, heated over its lower half and cooled over its upper half, as Wang, Singer and Bau built it (1992): a glass pipe 3 cm across bent into a ring 76 cm across. Warm water rises, cool water sinks, and the water circulates. Heated gently it circulates steadily one way; heated harder the flow turns chaotic, speeding up, slowing down and reversing at random. A controller that nudges the heater's power in proportion to how far one temperature difference is from its steady value brings the steady flow back, at the same average power. This is the paper's model of the loop, the Lorenz equations, with its controller switched on partway through the run, as the paper switched it on in the laboratory 33 minutes into a run.

## Model structure

- **Loop:** one node with the paper's three states: the flow rate $u$, positive counterclockwise; $c$, proportional to the temperature difference between the 3 and 9 o'clock positions; and $s$, proportional to the difference between the 6 and 12 o'clock positions. All three are without units, as in the paper.
- **Heater:** one node with one Update state, the heating $q$, the paper's $-\mathrm{Ra}\,W_1$: the Rayleigh number the heater makes, proportional to its power. It is $\mathrm{Ra}$ when the controller does nothing.
- **Controller** (Loop → Heater): sets the heating from $c$, once every time step.
- **Heating** (Heater → Loop): the heating's share of $\dot s$.
- **Shared parameters:** the Rayleigh number `rayleigh` and the controller's gain `gain` are **Live**, so in the desktop app they can be changed while the run goes. The gain is 0 until 9 time units and $-35$ from then on, on a schedule; remove the gain's schedule in the Parameters table to run with the controller on from the start, or set it to 0 to keep it off.
- **Run configuration "Thirty time units":** Runge–Kutta 4 with a time step of 0.0001, a sample every 0.01. Time is in the paper's units, those of its equations (6) to (8).

## Equations

### The governing equations

The paper's equations (6) to (9), with $P$ the loop's Prandtl number, $\mathrm{Ra}$ its Rayleigh number, $W_1$ the wall temperature's first Fourier mode and $K$ the controller's gain:

$$\frac{du}{dt} = P\,(c - u), \qquad \frac{dc}{dt} = -u\,s - c, \qquad \frac{ds}{dt} = u\,c - s + \mathrm{Ra}\,W_1$$

$$W_1 = -1 - \frac{K}{\mathrm{Ra}}\,(c - \bar c), \qquad \bar c = \sqrt{\mathrm{Ra} - 1}$$

Without the controller ($K = 0$) the flow is steady, $u = c = \pm\sqrt{\mathrm{Ra} - 1}$ and $s = -1$, for $1 < \mathrm{Ra} < 16$ at $P = 4$, and chaotic above. The controller keeps the counterclockwise steady flow stable for every $\mathrm{Ra}$ below

$$\mathrm{Ra}_H(P, K) = 1 + \left(\frac{\sqrt{(P^2 - 4)(P + 1) + K^2} - K}{P - 2}\right)^2$$

which is 16 at $K = 0$ and grows as $K$ is made more negative (the paper's figure 5). At $\mathrm{Ra} = 50$ the steady flow is stable for $K < -4.857$.

### As edge and source-term contributions

- The Loop's own source terms give $P\,(c - u)$ to $\dot u$, $-u\,s - c$ to $\dot c$ and $u\,c - s$ to $\dot s$.
- The Controller sets the Heater's $q = \min\left(\max\left(\mathrm{Ra} + K\,(c - \bar c),\ 0\right),\ q_{\max}\right)$, which is $-\mathrm{Ra}\,W_1$ between the heater's limits.
- The Heating gives $-q$ to the Loop's $\dot s$.

**Parameters**: the loop's Prandtl number `prandtl` 4 and its Rayleigh number `rayleigh` 50, as in the paper's figure 10, 3.125 times the 16 at which the uncontrolled flow turns chaotic; the controller's gain `gain` $-35$ once it is switched on, also the figure's; the heater's limit `heaterLimit` 150, three times its heating with the controller idle (ours). The run starts from $u = c = 1$ and $s = 0$.

## Expected behaviour

For the first 9 time units the controller is off and the flow is chaotic: $c$ swings between $-27.2$ and $21.3$ and the flow reverses 6 times. Left off, it reverses 76 times in 100 time units, $c$ between $-31.3$ and $25.3$, the irregular oscillations with reversals of the paper's figures 3 and 10. At 9 the controller comes on with $K = -35$. The swings first grow, $c$ reaching $-53.4$ and $37.4$, while the heater spends 2.5 time units at its limit and 1.9 at zero, the last time at 14.4; then the flow settles into its steady counterclockwise state, $c$ within 0.1 of $\bar c = 7$ from 18.7 on. At 30 the loop is at $u = 7.000$, $c = 7.000$, $s = -1.000$, and the heating is back at 50.00, $\mathrm{Ra}$ itself: the controlled loop runs at the uncontrolled loop's power, with a different flow, as the paper says of its figure 10.

How long it takes depends on where the chaos is when the controller comes on. Switched on at each half time unit from 4 to 16, it caught the flow every time, from 3.2 to 17.3 time units later. Without the heater's limit, letting its power rise without bound, it caught it only 12 times out of those 25; the other runs swing ever wider. The paper says the same of its experiments: the controller counters only small swings, so one may need to wait to switch it on until the flow comes near the state it is to keep.

Near the steady state the loop rings as the paper's linear analysis says (its equation 10 and figure 11). With $K = -35$, $c$ rings with a period of 0.367 and its swing shrinks at a rate of 0.68 per time unit; equation (10) gives 0.367 and 0.66. Started 0.05 away from the steady state, the swing of $c$ shrinks at a rate of 0.035 per time unit at $K = -5.5$ and 0.009 at $K = -5$, holds at $K = -4.857$ and grows at 0.009 at $K = -4.7$; equation (10) gives $-0.035$, $-0.008$, 0 and $+0.009$, the marginal gain at $-4.857$. At $K = -4$, started 0.5 away, the flow turns chaotic again.

In the laboratory (the paper's section 3) the loop turned chaotic above about 215 W of heating with 20 °C coolant. At 700 W the temperature difference between 3 and 9 o'clock swung by up to about 23 °C (figure 13). A controller with a gain of $-39$ W/°C, switched on 33 minutes into a run, made the flow steady and kept it so for over 15 hours, with the power within 8 % of 700 W (figures 16 and 17); the smallest gain that kept it steady was about $-27$ W/°C.

## Simplifications

- The model is the paper's, which assumes the friction and heat transfer of steady laminar pipe flow and a constant Prandtl number. The paper calls it qualitatively right and too simple for quantitative predictions: it predicts a marginal gain that changes with the heating, where the experiments found about $-27$ W/°C at every heating. Its time and temperatures are without units, so the model is compared with the experiments in kind only.
- The heater's limits, 0 and 3 Ra, are ours: the paper's model lets the heating take any value, negative included.
- The heating is worked out once every time step and held through it, as a digital controller would. With the time step of 0.0001 this changes the decay rates above by less than 0.001; with 0.001 the loop would be slightly less stable, its marginal gain near $-5.0$.
- The paper's figure 10 shows the controlled flow from $t = 0$; it does not give its starting state, and its curves oscillate faster than equation (10) and figure 11 give for the same constants (the controlled ripple about every 0.06 time units, against 0.367), so the model is compared with equation (10) and figure 11 rather than with figure 10's time axis.
- Only the controller that stabilizes the counterclockwise flow is written. The paper also flips the gain's sign to reverse the flow (figure 18), and uses $\mathrm{sgn}(c)$ in the controller to make the flow chaotic at a heating where it would be steady (figures 12 and 19).

## Sources

- Y. Wang, J. Singer and H. H. Bau (1992), [Controlling chaos in a thermal convection loop](https://doi.org/10.1017/S0022112092003501), Journal of Fluid Mechanics 237, 479–498: the loop, its model and controller, the stability limits and eigenvalues of the controlled flow, and the experiments.
- J. Singer, Y.-Z. Wang and H. H. Bau (1991), [Controlling a chaotic system](https://doi.org/10.1103/PhysRevLett.66.1123), Physical Review Letters 66, 1123–1125: the first report of the experiment.
