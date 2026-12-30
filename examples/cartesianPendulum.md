<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Cartesian Pendulum

## Overview

A pendulum written the way a mechanism is drawn, not the way a textbook solves it: the bob is a point mass with an $x$, a $y$ and two speeds, the rod is a condition that holds at every instant, $x^2+y^2=L^2$, and the rod's force is a found state. No angle appears in the bob's equations. The condition reads only the bob's position, which changes through its rates, so Konjugate differentiates it until it reaches the rod's force (twice to the speed along the rod, once more to the force: index 3), integrates the reduced model and moves the bob back onto the circle and its speed back onto the tangent after every accepted step. Beside it, the same pendulum written in its angle shows where the bob should be.

## Model structure

- **Bob:** $x$ and $y$ (m), the speeds $v_x$ and $v_y$ (m/s), and the rod's **Tension** (N), a found state. Its own parts are gravity and the rod's force along the rod; its condition **rod** holds the rod's length. The start is released 2 rad from the bottom, above the horizontal, at rest. The speeds are marked **Starts near**: a start whose speed has a part along the rod is moved the least distance onto the circle's tangent, and the run's summary says by how much.
- **Pendulum in its angle:** $\theta$ and $\omega$, the same pendulum in one equation, $\ddot\theta = -\frac{g}{L}\sin\theta$, started at the same angle.

The run configuration is Adaptive (Dormand–Prince 5(4)) at a relative tolerance of $10^{-9}$, 10 s. The top bar's **Conditions** list shows the rod reduced: one equation, index 3.

## Equations

### The bob

$$\dot v_x = -\frac{T\,x}{m L}, \qquad \dot v_y = -g - \frac{T\,y}{m L}, \qquad \dot x = v_x, \qquad \dot y = v_y$$

### The rod, and what it implies

$$x^2+y^2 = L^2 \quad\Rightarrow\quad x\,v_x + y\,v_y = 0 \quad\Rightarrow\quad v_x^2+v_y^2 + x\,\dot v_x + y\,\dot v_y = 0$$

The last line is the first that reads $T$: it gives the rod's force at every instant, $T = m\,(v_x^2+v_y^2)/L - m g\,y/L$. The first two hold at every accepted step because the run moves $x$, $y$, $v_x$ and $v_y$ back onto them.

## Expected behaviour

The bob falls away from above the horizontal and swings between $\pm 2$ rad with a period of about 2.67 s. Over the 10 s run, the rod stays within about $10^{-11}$ m of 1 m and the speed along it within about $4\times10^{-11}$ m/s; the bob is within about $2\times10^{-8}$ m of the angle pendulum's bob and of the exact (elliptic) motion. The rod's force is $m g\,(3\cos\theta - 2\cos\theta_0)$ to within about $4\times10^{-8}$ N: it pushes with 4.08 N at the release, where the bob is above the horizontal, and pulls with 37.6 N at the bottom. Tightening the tolerance shrinks the error with it.

## Simplifications

The rod is massless and rigid and the pivot frictionless; there is no air drag, so the swing neither grows nor decays. The motion is in the plane. The released bob starts where a pendulum is unstable, which the validation notes as growth the model intends.
