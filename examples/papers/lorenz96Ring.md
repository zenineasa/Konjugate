<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Lorenz-96 Ring

## Overview

Forty values round a ring, each pushed by a constant forcing, damped, and carried along by its neighbours: the small "atmosphere" Edward Lorenz wrote down in 1995 to study how fast weather forecasts lose their skill. At a forcing of 8 it is chaotic, a small error doubling in about 0.42 time units (Sakov and Oke; 2.1 days at Lorenz's 5 days per unit), and it has become the standard test of the methods weather centres use to keep a forecast in step with observations. Run it as it is to watch waves grow out of a ring at rest; follow a recording of noisy readings with the live twin's estimator to see a forecast kept on track, sites nobody reads included.

## Model structure

- **Site 1 to Site 40:** one node per site round the ring, each holding its value $x$ and a copy of its left neighbour's value (`left`).
- **Three relationships into each site:** from the right neighbour, $x_{k+1}$ times the site's copy of $x_{k-1}$; from the left neighbour, minus $x_{k-1}$ times that neighbour's own copy, $x_{k-2}$; and one setting the site's copy to its left neighbour's value. 120 in all.
- **Each site's own term:** the forcing minus its value, $F - x_k$.
- **Shared parameter:** the forcing `forcing`, 8, **Live**, so in the desktop app it can be changed while the run goes (from 0 to 16).
- **Run configuration "30 time units":** Adaptive (Dormand–Prince) with a relative tolerance of 1e-8, a global step of 0.001 and a sample every 0.01. Run it for 30. The values have no unit; one time unit is the 5 days Lorenz gave it, written as a second.
- **Starting state:** every site at 8, the ring's steady state, and Site 1 (red) at 8.01.
- **Live twin setup:** kept with the example for the recording `lorenz96Readings.csv` (below): each site's reading `site1` to `site40` mapped to its value and estimated, so **Live twin** opens with it ready.

## Equations

### The governing equations

Lorenz's model, for $k = 1, \dots, 40$ round the ring ($x_0 = x_{40}$, $x_{-1} = x_{39}$, $x_{41} = x_1$):

$$\frac{dx_k}{dt} = \left(x_{k+1} - x_{k-2}\right) x_{k-1} - x_k + F$$

The quadratic terms carry the values round the ring, like advection, and keep the total energy $\tfrac{1}{2}\sum x_k^2$; the linear term damps it and the forcing feeds it.

### As edge and source-term contributions

A relationship in Konjugate links two nodes, and the quadratic term multiplies values of three sites other than $k$'s own. So each site keeps a copy of its left neighbour's value, $\ell_k = x_{k-1}$, and the term is split between the two neighbours:

$$\frac{dx_k}{dt} = \underbrace{x_{k+1}\,\ell_k}_{\text{from site } k+1} \; \underbrace{-\,x_{k-1}\,\ell_{k-1}}_{\text{from site } k-1} \; \underbrace{-\,x_k + F}_{\text{own term}}$$

The copy is an Update: it is set at the end of every global step, so within a step it keeps the value from the step's start, and one neighbour is read up to one step late. At the global step of 0.001 this moves the ring from exact Lorenz-96 by 0.002 (root mean square over the sites) after 0.05, the time between readings in the twin below, and by 0.09 after one time unit; an exact run started 0.002 away has moved by 0.035 after one time unit. A larger global step makes the difference larger in proportion. Each site settles its Updates, so a value put in from outside (the twin's estimator moving its copies) has its copy set again at once.

## Expected behaviour

From rest at 8 with Site 1 nudged, the nudge grows round the ring: by $t = 1$ the values are spread between 4.4 and 10.9 and by $t = 2$ between −7.8 and 10.2, and from then on it is chaotic. After $t = 10$ the values average 2.46 with a standard deviation of 3.69 (Sakov and Oke: 2.34 and 3.66, over a much longer run). Lower the forcing while it runs to see what Lorenz describes: for very small forcings every site decays to the steady value $F$, for somewhat larger ones most runs repeat themselves, and for larger ones still the ring is chaotic.

The twin experiment of Sakov and Oke: a "truth" run of the ring, from a state on its attractor, read at every site every 0.05 with a noise of 1 for 50 time units, is `examples/dataSources/lorenz96Readings.csv`. The example keeps a live twin's setup for it: **Estimate** on every site with that noise, 40 members, a move at every reading, and each site allowed to drift 0.06 a move beyond what the model says (16.1 an hour, as the engineer's view writes it). In the twin's window, **Demonstrations** › **A chaotic ring** opens the example and plays the recording to it, as fast as the twin can follow, about three minutes, since each move takes longer than the 0.05 of data it covers. Its drift warning is off: on a chaotic ring the model by itself leaves the readings within a second or two whatever the twin does, so the warning would always be on. What says the twin is working is how close its estimate stays to the truth, which takes a known truth to measure; in the room, each site's jump at each move stays within the scatter of its readings. A site still shows as leaning above or below its readings now and then, for the same reason, and comes back; the estimate stays in step. Averaged over the moves after 20 time units, the twin's estimate is 0.30 from the truth (root mean square over the sites), a third of the readings' own error of 1.0; a guess at the long-run mean would be 3.6 off. An independent ensemble Kalman filter in NumPy, with the same drift, gives 0.290 ± 0.017 over five runs on the same readings. Sakov and Oke's filter, which multiplies the members' spread by 1.06 after each move in place of the drift, gives 0.22 (0.217 on these readings). With a drift of 0.03 the twin's run kept track (0.34), but one of the five NumPy runs lost it; with more drift the twin's error grows (0.33 at 0.1, 0.44 at 0.25). With 28 members a drift of 0.06 loses track and 0.1 gives 0.47, against 0.24 with Sakov and Oke's inflation of 1.08. With only every other site read, a drift of 0.06 loses track; at 0.1 the twin is 0.43 from the truth on the sites it reads and 0.51 on those it never reads (an inflation of 1.10 gives 0.36 and 0.43).

## Simplifications

- One neighbour is read up to one global step late (above). The example uses a step of 0.001; a step of 0.01 would make it ten times larger.
- Lorenz's values are dimensionless and stand for no particular quantity; the ring is a test bed, not a weather model.
- The twin's estimator is a stochastic ensemble Kalman filter, as in the literature it is compared with, but it widens its ensemble by adding random drift to every member, not by multiplying the spread (inflation), and it has no localisation. Its numbers are compared with the published ones for the same number of members and readings, not claimed to be the same method.

## Sources

- E. N. Lorenz (1996), [Predictability: a problem partly solved](https://www.ecmwf.int/en/elibrary/75462-predictability-problem-partly-solved), Seminar on Predictability, 4–8 September 1995, ECMWF, 1–18: the model and its time unit of 5 days.
- E. N. Lorenz, K. A. Emanuel (1998), [Optimal sites for supplementary weather observations: simulation with a small model](https://doi.org/10.1175/1520-0469(1998)055%3C0399:OSFSWO%3E2.0.CO;2), Journal of the Atmospheric Sciences 55, 399–414: the ring of 40 at a forcing of 8.
- P. Sakov, P. R. Oke (2008), [A deterministic formulation of the ensemble Kalman filter: an alternative to ensemble square root filters](https://doi.org/10.1111/j.1600-0870.2007.00299.x), Tellus A 60, 361–371: the twin experiment with every site read every 0.05, and the ensemble Kalman filter's errors in it (its Figs. 4 and 5); the model's doubling time, and its mean and standard deviation over a long run.
- P. N. Raanes and others, [DAPPER](https://github.com/nansencenter/DAPPER) (MIT licence): Sakov and Oke's settings and errors, set up in `dapper/mods/Lorenz96/sakov2008.py`.
- G. Burgers, P. J. van Leeuwen, G. Evensen (1998), [Analysis scheme in the ensemble Kalman filter](https://doi.org/10.1175/1520-0493(1998)126%3C1719:ASITEK%3E2.0.CO;2), Monthly Weather Review 126, 1719–1724: the filter with perturbed observations that the twin uses.
