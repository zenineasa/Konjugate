<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Bouncing Ball

## Overview

A ball dropped from 1 m bounces back at 0.8 of its speed each time it reaches the floor. The bounce is a reset: at the instant the ball's height falls below 0, its velocity is given a new value, −e times what it was. Nothing else in the model jumps, and no stiff floor is needed: the coefficient of restitution e is a number you state, tune and steer live.

## Model structure

- **Ball:** one node with two Rate states, its height (starting at 1 m) and its velocity (starting at rest)
- **Its own parts:** the height changes at the velocity; gravity pulls on the velocity while the ball is above the floor or rising, and nothing does while it rests
- **A reset on Velocity:** when Height falls below 0, Velocity becomes −e times what it was, or 0 once that is slower than the rest speed
- **Run configuration:** five seconds under Runge–Kutta 4, which locates each bounce at its exact instant

## Equations

### Between bounces

The ball falls freely, and gravity stops once it rests on the floor:

$$\frac{dh}{dt} = v \qquad \frac{dv}{dt} = \begin{cases} -g & h > 0 \lor v > 0 \\ 0 & \text{otherwise} \end{cases}$$

### At a bounce

The reset is written under Velocity's equation, in the notation Konjugate uses for an Update: $v^{+}$ is the velocity just after the instant, and the right-hand side reads the values just before it:

$$\text{when } h < 0: \quad v^{+} = \begin{cases} -e\,v & -e\,v > v_{\text{rest}} \\ 0 & \text{otherwise} \end{cases}$$

On the node's Equations tab it is the line marked ↯ under Velocity, with the line in words beneath it: "when Height falls below 0, Velocity becomes −e·Velocity if −e·Velocity > restSpeed, else 0". **+ Add a reset** under a state adds another; its condition starts as the node's first reset's, so a condition is typed once.

**States**:

- $h$ (`height`) — the ball's height above the floor, in m
- $v$ (`velocity`) — its velocity, upward positive, in m/s, set by the reset at each bounce

**Parameters**:

- $g$ (`gravity`), 9.81 m/s² — Velocity's own part
- $e$ (`restitution`), 0.8, live — the reset: drag its slider while the model runs and the next bounce takes the new value
- $v_{\text{rest}}$ (`restSpeed`), 0.1 m/s — the reset: a bounce slower than this ends with the ball resting

## Expected behaviour

The ball reaches the floor at $t_1 = \sqrt{2h_0/g} = 0.4515$ s at 4.43 m/s and leaves at 3.54 m/s; each flight after that lasts $e$ times the one before, and each peak is $e^2$ times the one before, 0.64 m after the first bounce. Under Runge–Kutta 4 every bounce is located at its exact instant, to about $10^{-14}$ s. After 17 bounces the next would be slower than the rest speed, so at 3.962 s the velocity becomes 0 and the ball rests on the floor for the rest of the run. Its plot draws each bounce as a vertical jump in velocity at its instant, with a faint tick on the time axis.

The instant is located where the condition already holds, so at each bounce the ball is a rounding below the floor, about $10^{-12}$ m or less, and it rests there; no plot shows it. If you would like it to rest at exactly 0, add a second reset under Height with the same condition: when $h < 0$: $h^{+} = 0$.

Under Euler, node by node, the method the Run dialog starts with, a reset is applied at the end of the substep in which its condition became true, up to a substep late. The run's summary says so, and the Run dialog offers **Use Runge–Kutta 4** one click away.

## Without the rest speed

With the reset written plainly, $v^{+} = -e\,v$, and gravity always on, the model asks for infinitely many bounces before $t_\infty = t_1\,(1+e)/(1-e) = 4.0637$ s. The run bounces correctly until the bounces pile up, then stops and says so: how many bounces, the ratio between them, the instant they pile up at, and how to give the ball a way to come to rest, as this example does.

## Simplifications

The ball is a point moving in one dimension, the floor is rigid, and each bounce is instantaneous, losing a fixed fraction of the speed whatever the speed.
