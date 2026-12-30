<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Pump Suction Incompressible

## Overview

The incompressible version of Pump Suction Hydraulics, beside its compressible one. The same tank, pipes, fittings, pulsating plunger and NPSH readouts, but without the artificial compressibility and without the extra linear damping the compressible version needed to stay stable under explicit Euler. Each junction's pressure, and the pump's suction pressure, is found at every instant so that what flows in equals what flows out: the water holds nothing at the junctions, and the three pipe flows are one flow, the plunger's demand. Continuity reads only the flows, which change through their rates, so Konjugate differentiates it once to reach the pressures (index 2).

## Model structure

- **Tank:** the liquid surface's pressure, a near-fixed boundary as in the compressible version.
- **Suction Line 1 / 2 / 3:** each a `flowRate`, accelerated by the pressure difference across it less its Darcy–Weisbach friction, as in the compressible version but without its added damping.
- **Suction Manifold Junction / Branch Junction:** each a `pressure`, an algebraic state: 0 = the flow in less the flow out.
- **Pump:** its suction `pressure`, an algebraic state that makes Suction Line 3 deliver exactly the plunger's demand, plus the readouts `npshHead`, `pressureAveraged` and `npshDesign` as in the compressible version. The demand, a half-rectified sine at the shaft frequency ramped up over the first second, is an equation here rather than a program.

The run configuration is Adaptive at a relative tolerance of $10^{-9}$, 20 s, with no substeps.

## Equations

### Fluid inertance (per suction line)

$$\frac{dQ}{dt}=\frac{P_{upstream}-P_{downstream}-\Delta P_{friction}(Q)}{\rho L/A}$$

### Continuity (per junction and at the pump)

$$0 = Q_{in} - Q_{out}, \qquad 0 = Q_3 - Q_{pump}(t)$$

$$Q_{pump}(t)=\min(1, t)\cdot Q_{mean}\cdot\pi\cdot\max\left(0,\sin(2\pi f t)\right)$$

Differentiated once, continuity says the flows' rates are equal, which with the inertance equations gives each pressure at every instant. The demand's corners, where the sine turns off and where the ramp ends, are located as events.

## Expected behaviour

The flow follows the demand from the start: the three flows agree to within about $10^{-12}$ of the peak flow and follow the demand to within about $10^{-11}$ of it. Every flow, pressure and readout is within about $10^{-9}$ (relative to its range) of an independent SciPy Radau solution, and the benchmark suite also compares it with OpenModelica. Over the settled window (16–20 s):

| Quantity | Range | Mean |
| --- | ---: | ---: |
| `npshHead` (m) | 4.10 – 6.60 | 5.35 |
| `npshDesign` (m, with 1 m safety margin) | 3.32 – 5.10 | 4.34 |
| Pump `pressure` (kPa) | 77.6 – 128.6 | 102.0 |

The margin is about 1.6 m higher than the compressible version's 3.76 m: that version's added damping, sized for explicit Euler's sake, costs head that the real friction does not. Its pulsation is larger here, because nothing at the junctions softens the plunger's pulses.

## Simplifications

The water is incompressible and the pipes rigid, so a pressure wave crosses the line instantly; the compressible version's pressures lag where this one's do not. As in the compressible version, only one representative branch is modelled, and the friction factor is the explicit Colebrook approximation.
