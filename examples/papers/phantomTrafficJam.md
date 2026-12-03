<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Phantom Traffic Jam

## Overview

Twenty-two cars drive around a 230 m ring with nothing on the road to stop them, and a traffic jam appears anyway, then travels backward around the ring. This rebuilds the ring-road experiment of Sugiyama et al. (2008) from published car-following equations and constants, and at 300 seconds puts car 1 on the FollowerStopper autopilot of Stern et al. (2018), which dissolves the jam.

## Model structure

- **Car 1 (autopilot) … Car 22:** one node per car, with its position $x$ (m, measured along the ring) and speed $v$ (m/s). The cars start 10.45 m apart, at the ring's steady speed of 6.276 m/s (22.6 km/h); car 1 starts 1 m/s slower, the small disturbance the jam grows from.
- **Car $k+1$ → Car $k$:** one relationship from each car to the car behind it, carrying the driving law. The last one, Car 1 → Car 22, adds the ring's length to the distance, so car 22 follows car 1 across the start line.
- **Shared parameters:** the five driving constants (sensitivity $a$, follow-the-leader weight $b$, maximum speed, car length, spacing scale), the ring length and the autopilot's settings, each set in one place in the Parameters table. The autopilot's set speed is **Live**: in the desktop app it can be changed while the run goes, or bound to a game controller.
- **Run configuration "Ring road":** Runge–Kutta 4 with a 0.02 s step, a sample every 0.1 s. Run it for 450 seconds to see the jam form and then disappear.

## Equations

### The governing equations

Every human driver follows the Bando-FtL law, an optimal velocity model with a follow-the-leader term, where $s$ is the gap to the car ahead and $v_\ell$ its speed:

$$\dot{x} = v \qquad \dot{v} = a\,(V(s) - v) + b\,\frac{v_\ell - v}{s^2}$$

$$s = x_\ell - x - \ell_{car} \qquad V(s) = v_{max}\,\frac{\tanh(s/d - 2) + \tanh 2}{1 + \tanh 2}$$

$V$ is the optimal velocity function of Bando et al. (1995, eq. 24), $\tanh(\Delta x - 2) + \tanh 2$ in their units, scaled here to the top speed $v_{max}$ and the spacing scale $d$; they measure the headway $\Delta x$ from car to car and leave out the cars' length, where $s$ here is the gap between bumpers. With $b = 0$ the law is theirs, and they show that the even flow is unstable when $V'(s) > a/2$ (their eq. 12); with the follow-the-leader term the same analysis gives $V'(s) > a/2 + b/s^2$. On this ring $V'(s)$ is 1.64 per second against 0.81, so the even flow cannot last; for 22 cars it would take a sensitivity $a$ above 2.05 per second to hold it.

From 300 seconds car 1 instead follows the FollowerStopper command $u$ with a first-order response, $\dot{v} = (u - v)/\tau$. The command is 0 when the gap is inside the stop boundary, the set speed $U$ when it is beyond the safe boundary, and in between it blends linearly towards $\bar{v} = \min(\max(v_\ell, 0), U)$ and then $U$, across three boundaries that widen when the car is closing in:

$$\Delta x_j = \Delta x_j^0 + \frac{\min(v_\ell - v, 0)^2}{2\,d_j}, \qquad j = 1, 2, 3$$

### As edge and source-term contributions

- Each car's own source term gives $\dot{x} = v$.
- Each relationship Car $k+1$ → Car $k$ gives car $k$'s $\dot{v}$, reading both cars' positions and speeds; Car 1 → Car 22 reads the ring length too. Car 2 → Car 1 holds both laws, chosen by the simulation time: the human law before `tOn`, the autopilot after.

**Parameters**: $a$ = 0.5 per second (`a`), $b$ = 20 m²/s (`b`), $v_{max}$ = 9.28 m/s (`vMax`), $\ell_{car}$ = 4.5 m (`carLength`), $d$ = 2.5 m (`spacingScale`), ring length 230 m (`ringLength`); for the autopilot $U$ = 6 m/s (`setSpeed`), switch-on 300 s (`tOn`), $\tau$ = 0.73 s (`tau`), $\Delta x^0$ = 4.5, 5.25, 6.0 m (`xa`, `xb`, `xc`) and $d_j$ = 1.5, 1.0, 0.5 m/s² (`da`, `db`, `dc`).

## Expected behaviour

The even flow is unstable: the spread of the cars' speeds (their standard deviation) passes 1 m/s after 39 seconds, and a band of slow, bunched-up cars forms and moves backward around the ring. Settled, between 400 and 600 seconds of a run without the autopilot (set `tOn` beyond the run's end), the jam moves backward at 23.4 km/h, the cars' speeds range from 6.1 to 31.3 km/h and the ring carries 1,934 cars an hour. Sugiyama et al. filmed a jam moving backward at about 20 km/h, with cars stopping completely and reaching about 40 km/h outside it.

Konjugate flags the model with one warning, that it grows "whatever the step": an amplification of 1.00173 per 0.02 s step, or 0.0865 per second. That is the traffic instability itself, not a numerical one. Linearising the ring gives a growth rate of 0.0879 per second, and a run started from a much smaller disturbance grows at 0.0869 per second. Over 600 seconds the speeds differ by at most 0.0000095 m/s from an independent solution with SciPy's DOP853 at a tolerance of 1e-10.

When car 1 switches to the autopilot at 300 seconds, the spread of speeds falls below 1 m/s 29 seconds later and below 0.01 m/s 83 seconds after the switch; every car then drives at 6 m/s and the ring carries 2,066 cars an hour. Any set speed up to 6 m/s removes the wave; from 6.5 m/s, above the ring's own steady speed, the wave survives. Stern et al. measured the same shape on their real ring: the spread of speeds fell from 3.31 m/s to 0.67 and 0.64 m/s at set speeds of 7.0 and 7.5 m/s, and rose again to 1.56 m/s at 8.0 m/s. Their ring had 21 cars on 260 m, so the numbers cannot be compared one for one.

## Simplifications

- The drivers are identical and perfectly consistent, with no random errors, so the model's slowest cars slow to 6.1 km/h where the real ones stopped, and once the autopilot has smoothed the flow the spread of speeds falls to zero, which it never did on a real ring.
- The constants $a$, $b$, $\ell_{car}$ and $d$ are those Kardous et al. list for this model, typical of calibrations on ring experiments. Neither paper states $v_{max}$: 9.28 m/s is worked out from the stability margins Hayat, Piccoli and Xiang give for it at a 10.4 m spacing, an inference rather than a published value. The model's steady speed, 22.6 km/h, is slower than the 30 km/h the drivers were asked to hold.
- With the same constants Stern et al.'s ring (21 cars on 260 m) is only barely unstable: no visible wave forms within ten minutes, where the real one formed after 79 seconds.
- The autopilot car's accelerator and brake are one first-order lag of 0.73 s, chosen to match the 1.6 s rise time Stern et al. report for its speed controller.
- A ring has no lanes, ramps or lane changes: it is used because it removes every other cause of a jam.

## Sources

- Y. Sugiyama et al. (2008), [Traffic jams without bottlenecks—experimental evidence for the physical mechanism of the formation of a jam](https://doi.org/10.1088/1367-2630/10/3/033001), New Journal of Physics 10, 033001: the experiment.
- R. E. Stern et al. (2018), [Dissipation of stop-and-go waves via control of autonomous vehicles: Field experiments](https://doi.org/10.1016/j.trc.2018.02.005), Transportation Research Part C 89, 205–221: the FollowerStopper and its measured results.
- M. Bando et al. (1995), [Dynamical model of traffic congestion and numerical simulation](https://doi.org/10.1103/PhysRevE.51.1035: the optimal velocity model, its velocity function (eq. 24) and when the even flow is unstable (eq. 12).
- N. Kardous et al. (2022), [A rigorous multi-population multi-lane hybrid traffic model and its mean-field limit for dissipation of waves via autonomous vehicles](https://arxiv.org/abs/2205.06913): the Bando-FtL model and its constants.
- A. Hayat, B. Piccoli, S. Xiang (2022), [Stability of multi-population traffic flows](https://arxiv.org/abs/2201.00381): the stability margins from which the maximum speed is worked out.
