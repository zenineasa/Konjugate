<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Simplest Walker

## Overview

Two straight legs hinged at the hip, with all the mass at the hip and a speck of mass at each foot, walk down a slope with no motor and no control: the simplest walking model of Garcia, Chatterjee, Ruina and Coleman (1998). Gravity swings the free leg forward, and each heel strike swaps the legs and takes away some speed. On a gentle slope the walker settles into a steady gait. Steeper, it limps, then falls into a four-step rhythm, then staggers without ever repeating, and steeper still it falls. The run starts the walker staggering on a slope of 0.0189 rad and eases the slope to 0.009 rad, so it passes through every one of those gaits in turn.

## Model structure

- **Walker:** one node with five Rate states: the stance leg's angle from the slope's normal, the angle between the legs, their two rates, and the step angle, which records the stance angle just after each heel strike.
- **Its own parts:** the stance leg is an inverted pendulum, and the swing leg a pendulum hanging from the moving hip (the paper's equations 1 and 2).
- **Heel strike, five resets:** one under each state, all with one condition: the swing foot comes down onto the slope while the stance leg is past vertical. Four swap the legs and set the rates just after the strike from the rates just before (equation 4); the fifth records the step angle.
- **Shared parameter Slope:** the slope $\gamma$, the model's only parameter. It carries a schedule, 0.0189 rad for the first 20 time units, easing in a straight line to 0.009 rad at 900 and staying there to the end. It is **Live** too: in the desktop app, a value set by hand while the run goes takes over from the schedule.
- **Run configuration "Easing slope":** Adaptive at a relative tolerance of 1e-8, a global step of 0.1 and a sample at each, for 1000 time units, about 256 steps.

## Equations

### Between heel strikes

With the foot mass gone to zero and time in units of $\sqrt{l/g}$ (0.32 s for a leg of 1 m), the stance angle $\theta$ and the angle between the legs $\phi$ follow

$$\ddot{\theta} = \sin(\theta - \gamma)$$

$$\ddot{\phi} = \sin(\theta - \gamma) + \sin\phi\,\left(\dot{\theta}^2 - \cos(\theta - \gamma)\right)$$

the paper's equations 1 and 2, the second solved for $\ddot{\phi}$. On the node they are four first-order parts: $\dot{\theta} = \omega$, $\dot{\omega} = \sin(\theta - \gamma)$, $\dot{\phi} = \nu$ and $\dot{\nu} = \sin(\theta - \gamma) + \sin(\phi)\,(\omega^2 - \cos(\theta - \gamma))$.

### At heel strike

The swing foot touches the slope when $\phi - 2\theta = 0$ (equation 3). The heel strike is that moment with the foot coming down, and the stance leg past vertical:

$$\text{when } \phi - 2\theta > 0 \land \nu - 2\omega > 0 \land \theta < 0:$$

$$\theta^{+} = -\theta, \qquad \omega^{+} = \cos(2\theta)\,\omega, \qquad \phi^{+} = -2\theta, \qquad \nu^{+} = \cos(2\theta)\,\left(1 - \cos(2\theta)\right)\omega, \qquad s^{+} = -\theta$$

every right-hand side reading the values just before the strike, as Konjugate's resets do. The old swing leg becomes the stance leg, so the new stance angle is the old one with its sign changed, and the rates jump by the conservation of angular momentum through the collision (equation 4). On the node's Equations tab each is the line marked ↯ under its state.

The paper lets the straight swing leg pass through the slope near mid-step, where it would scuff, and asks only that the stance leg be "sufficiently past vertical". The direction does that here: where the foot passes through the slope, $\phi - 2\theta$ falls through 0, and it rises through 0 only at a heel strike.

**States**:

- $\theta$ (`theta`), stance angle, rad: the stance leg's angle from the slope's normal, positive just after a heel strike, while the hip is still behind the stance foot, and negative once the hip has passed over it
- $\omega$ (`omega`), stance rate, rad per time unit
- $\phi$ (`phi`), leg angle, rad: the angle between the stance leg and the swing leg
- $\nu$ (`nu`), leg rate, rad per time unit
- $s$ (`s`), step angle, rad: the stance angle just after the last heel strike, the value the paper's figures 3, 6 and 7 plot

**Parameter**: $\gamma$ (`gamma`), the slope, rad, shared by both equations, scheduled and live.

The walker starts just after a heel strike, at $\theta$ = 0.2433, $\omega$ = −0.2387, $\phi = 2\theta$ and $\nu = \omega\,(1 - \cos 2\theta)$, a state a Konjugate run reached after 300 steps on a slope of 0.0189.

## Expected behaviour

Plot the step angle and the run is the paper's figure 6, read from right to left. Up to a slope of about 0.0184 the step angle never repeats: the walker staggers, each step between 0.239 and 0.265 rad. From about 0.0183 to 0.0174 it repeats every four steps, then every two, a limp, with steps of about 0.238 and 0.255 at 0.0171, closing up as the slope eases, until below about 0.0142 every step is the same. For the last 100 time units the slope is 0.009, and every step angle is 0.200311, the paper's period-one gait at that slope (its figure 2), with a step lasting 3.8825.

Easing the slope lets each gait shrink into the simpler one below it as that one becomes stable, so the walker follows the cascade. The limp closes up a little below 0.0151, where it should, because near a doubling a gait is only weakly attracting and the slope moves on while it settles. On a slope that steepened instead, the walker would keep to its steady gait well past 0.0151: on that gait every disturbance has died away to a rounding error, and it takes over a hundred steps to grow back.

Found by Newton's method on the step-to-step map, each evaluation a Konjugate run of one step at a relative tolerance of 1e-12:

- On a slope of 0.009 the period-one gait starts at $\theta^*$ = 0.2003109005, $\omega^*$ = −0.1998324730, and its eigenvalues are −0.1901 ± 0.5576i, inside the unit circle by 0.589 in size: a disturbance shrinks to 0.59 of itself each step, so the gait is stable. The short-period gait at the same slope, $\theta^*$ = 0.193937 with a step of 3.0961, has an eigenvalue of 4.004 and is unstable.
- The stance angle grows as the cube root of the slope: from a slope of 10⁻⁶ to 10⁻⁵, $\theta^*$ grows as $\gamma^{0.33330}$, and $\theta^*/\gamma^{1/3}$ tends to 0.97094, against the paper's 0.970956.
- The steady gait is stable on slopes up to 0.015088, where its eigenvalue passes through −1 and it becomes a limp. The paper gives 0.0151.
- The two eigenvalues meet and become a complex pair at a slope of 0.0001455, where the paper's figure 4 shows them split at about 0.00014, and they are real again from 0.013801.

The cascade, found the same way, each doubling where a gait's eigenvalue passes through −1: the limp turns into a four-step rhythm at a slope of 0.017669, that into eight steps at 0.018160, sixteen at 0.018265 and thirty-two at 0.018287. The distances between them shrink by 5.26, 4.69 and 4.66 from one to the next, where the paper gives 5.9, 5.2 and 4.6 and Feigenbaum's constant, 4.669, is the limit, so the doublings pile up at about 0.01829 and the walk turns chaotic. Followed up the slopes from its chaotic walk, the walker still walks at 0.01909, falls at 0.01906 after 152 steps, and falls on every slope from 0.01912; the paper found no walking above 0.019.

The model's growth is marked as intended, so it opens as valid: its stance leg, an inverted pendulum, grows at 0.987 per second in $\theta$ until each heel strike catches it, and Model issues lists that as a note with the reason, not as a warning.

Started from a state it cannot walk on from, the walker stalls: its steps shrink to nothing, and the run stops, saying that the reset of Stance angle fired faster than its instants could be located. The walker's basin of attraction is small, and the slope's schedule is what keeps it walking from one gait to the next: steering it by hand, move the slope by 0.0002 or so, about ten steps apart.

## Simplifications

- The foot mass is zero (the paper's $\beta = 0$): the swing leg does not move the hip, and the stance leg moves as an inverted pendulum alone.
- The swing leg passes through the slope near mid-step, as the paper allows: a straight-legged walker would otherwise scuff its foot.
- Heel strike is instantaneous and plastic: the foot neither slides nor bounces, and the trailing foot leaves the ground at once.
- Time is in units of $\sqrt{l/g}$ and the rates in radians per that unit, as in the paper; Konjugate's axes call the time unit s.

## Sources

- M. Garcia, A. Chatterjee, A. Ruina, M. Coleman (1998), [The simplest walking model: stability, complexity, and scaling](https://doi.org/10.1115/1.2798313), Journal of Biomechanical Engineering 120, 281–288: the model, its equations of motion and heel strike, its gaits, their stability and scaling, and the period doubling to chaos.
