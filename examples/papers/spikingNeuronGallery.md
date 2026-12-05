<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Spiking Neuron Gallery

## Overview

Eight model neurons side by side, each the same two equations with its own four numbers: Eugene Izhikevich's simple model of spiking neurons (2003), laid out as the gallery of its figure 2. They sit two by two, in the figure's order: regular spiking and intrinsically bursting neurons of the cortex, chattering and fast spiking ones, a thalamo-cortical neuron twice, then a resonator and a low-threshold spiking neuron. At 10 ms each is given a step of current, and each answers in its own pattern: spikes that slow down, a burst and then single spikes, bursts again and again, a fast steady train, a rebound burst, a spike train that a brief pulse sets off and that then keeps going. A spike is a reset: when the membrane potential reaches 30 mV, it is set back to c and the recovery variable is raised by d at the same instant, both from the values just before.

## Model structure

- **Eight neurons, one node each:** named after their types, in the figure's order. Each has the paper's equations with its own a, b, c and d, and three states: the membrane potential v in mV, the recovery variable u and a count of its spikes n. Time is in milliseconds, one millisecond written as a second.
- **Three resets on each neuron, all on one condition:** when v ≥ 30, v⁺ = c, u⁺ = u + d and n⁺ = n + 1. Each reads the values just before the instant, so u is raised from what it was when v reached 30, as the paper's "v ← c, u ← u + d" says. The ↯ beside each name on the canvas lists them.
- **The input current:** each neuron starts at rest under its **Holding current** $I_0$ and is given its **Input current** $I$ from the **Step time** $t_{\mathrm{on}}$ = 10 ms on. The input current is **Live** on every neuron: in the desktop app it can be changed while the run goes, one neuron at a time. The resonator also has a **Pulse current**, 5 for 5 ms from 122 ms.
- **Integration:** every neuron is semi-implicit: in each step v moves first and u then moves from the new v. Under Runge–Kutta 4 this choice is not used.
- **Run configuration "As drawn in figure 2":** Euler, node by node, with a step of 0.25 ms and a sample every step, for 220 ms. Each reset is applied at the end of the step in which v reached 30. This is how the figure was drawn, and it is the one the example opens with.
- **Exact spike times:** in the Run dialog, choose Runge–Kutta 4 as the method, with a global step of 0.1 and a sample every 0.1. The instant v reaches 30 is then located within each step, and the three resets are applied there.

## Equations

### The model

The paper's equations (1) and (2), with its reset (3):

$$v' = 0.04\,v^2 + 5\,v + 140 - u + I, \qquad u' = a\,(b\,v - u)$$

$$\text{when } v \ge 30: \qquad v^{+} = c, \qquad u^{+} = u + d$$

a is the rate at which u recovers, b how strongly u follows v below threshold, c the potential v is reset to and d the jump of u at each spike. The resting potential under a constant current is the lower root of $0.04\,v^2 + (5 - b)\,v + 140 + I = 0$, with $u = b\,v$: −70 mV for b = 0.2 at I = 0.

### The neurons

| Neuron | a | b | c | d | $I_0$ | $I$ from 10 ms |
| --- | --- | --- | --- | --- | --- | --- |
| Regular spiking (RS) | 0.02 | 0.2 | −65 | 8 | 0 | 10 |
| Intrinsically bursting (IB) | 0.02 | 0.2 | −55 | 4 | 0 | 10 |
| Chattering (CH) | 0.02 | 0.2 | −50 | 2 | 0 | 10 |
| Fast spiking (FS) | 0.1 | 0.2 | −65 | 2 | 0 | 10 |
| Thalamo-cortical, from −63 mV (TC) | 0.02 | 0.25 | −65 | 0.05 | 0.49 | 1.1 |
| Thalamo-cortical, from −87 mV (TC) | 0.02 | 0.25 | −65 | 0.05 | −29.51 | 0 |
| Resonator (RZ) | 0.1 | 0.26 | −65 | 2 | 0 | 0.2, and a pulse of 5 |
| Low-threshold spiking (LTS) | 0.02 | 0.25 | −65 | 2 | 0 | 10 |

The values of a, b, c and d are the paper's, from its figure 2 and its text. $I = 10$ is its caption's. Each neuron starts at rest under $I_0$: v at its resting potential and $u = b\,v$.

### As source terms and resets

- The node's own source terms give $\dot v = 0.04\,v^2 + 5\,v + 140 - u + I(t)$, with $I(t) = I_0$ before $t_{\mathrm{on}}$ and $I$ from then on (plus the pulse on the resonator), and $\dot u = a\,(b\,v - u)$. The spike count n has no rate: it changes only at its reset.
- The three resets share the condition $v \ge 30$, so they fire at the same instant.

## Expected behaviour

**As drawn in figure 2.** Each neuron gives the pattern the figure shows, with the same number of spikes in the length of time each inset covers. Times below are after the step at 10 ms. The regular spiking neuron fires at 4.0, 23.5, 69.5, 115.8 and 161.8 ms, against 4.0, 23.4, 69.1, 115.1 and 160.7 ms measured on the figure, its interval growing from 19.5 to a steady 46 ms. The intrinsically bursting neuron fires a burst of three spikes and then one every 32.25 ms, 8 spikes as in the figure, each within 1.2 ms. The chattering neuron fires bursts of 7, 4, 4 and 4 spikes every 55.5 ms, as the figure does, each spike within 2.0 ms. The fast spiking neuron fires 22 spikes in 192 ms, about every 9.25 ms once settled, each within 1.4 ms of the figure's 22. The thalamo-cortical neuron held at −63 mV fires at 11.8, 46.0, 96.5 and 147.5 ms (13.1, 44.0, 99.7 and 152.6 ms in the figure). Released from −87 mV it fires a rebound burst of 6 spikes in the first 53 ms and then rests near −64 mV; the figure shows 5. The resonator answers the step with oscillations that die away, about 47 ms apart, and stays at rest; the pulse, 112 ms after the step, sets it spiking at 115.8, 161.5 and 206.5 ms (119.7, 161.1 and 202.9 ms in the figure), and it keeps spiking after the pulse has ended. The low-threshold spiking neuron fires a fast train that slows to about one spike every 14.8 ms: 16 spikes in the inset's 200 ms, where the figure has 17.

**Exact spike times.** The equations themselves give the same patterns, but not the figure's numbers. The regular spiking neuron fires at 3.5, 20.6, 65.5, 110.3 and 155.1 ms, its interval settling at 44.8 ms. The chattering neuron's bursts have 8, 5, 5 and 5 spikes, every 59.3 ms. The fast spiking neuron fires every 7.34 ms, 28 spikes in 196 ms against the figure's 22. The thalamo-cortical neuron fires 5 spikes from −63 mV and a rebound burst of 8 from −87 mV. Every spike peaks at 30 mV, as the figure draws it; in the run as drawn, each spike reaches whatever value v had at the end of its step, between 35 and 116 mV, before it is reset.

**Which method reproduces the figure.** The figure is the picture of a numerical method, not of the equations' exact solution. Euler, node by node, semi-implicit, at 0.25 ms reproduces it, as above. That is the method of the MATLAB code the author published with his 2004 paper: steps of 0.25 ms, v moved first, then u from the new v, then the reset. Explicit Euler at the same step, which moves u from the old v, does not: the chattering neuron's bursts drift by up to 41 ms from the figure's and the fast spiking neuron fires 3 spikes too many. Nor does semi-implicit Euler at 0.1 ms, the time resolution the caption gives: 2 spikes too many on the chattering neuron and 4 on the fast spiking one. At 0.5 ms, the step of the paper's network program, semi-implicit Euler loses spikes on every neuron, 9 of the fast spiking neuron's 29.

**Locating the instant.** Runge–Kutta 4 at 0.1 ms, with each spike's instant located, gives every spike time within 0.05 ms of Adaptive (Dormand–Prince) at a relative tolerance of 1e-10 over the 220 ms, and every count the same. At 0.05 ms the two agree within 0.005 ms. Location matters: the same Runge–Kutta 4 at 0.1 ms with each reset applied at the end of the step in which v reached 30, as a fixed-step program applies it, moves the fast spiking neuron's spikes by up to 4.4 ms within 200 ms. At 0.5 ms Runge–Kutta 4 is too coarse for the upstroke of a spike, located or not: the chattering neuron loses 4 of its 23 spikes and the fast spiking neuron 8 of its 29.

**Stability findings.** The run's numerical stability findings mark every neuron: on the way up to each spike, v grows faster at every step, which is what the monitor looks for in a model running away. Here that runaway is the spike itself, and the reset ends it, so these findings say nothing is wrong.

## Simplifications

- The paper gives the current only as "a step of dc-current I = 10". The thalamo-cortical neuron and the resonator cannot take that step: a step of 10 makes the thalamo-cortical neuron fire about every 3 ms, and the resonator has no resting state above a current of 0.42. Their currents here are chosen to give the levels the figure labels and the patterns it draws: the thalamo-cortical neuron held at −63 mV by 0.49 and stepped to 1.1, held at −87 mV by −29.51 and released to 0, and the resonator stepped to 0.2 with a pulse of 5 for 5 ms. The figure's current traces are not drawn to one scale, so they cannot be read for these values. At I = 0 the thalamo-cortical neuron rests at −64.4 mV, not the −63 mV the figure labels.
- The thalamo-cortical neuron released from −87 mV fires 6 spikes in the run as drawn and 8 exactly, where the figure shows 5. Its rebound depends on how far u had settled while it was held, which the paper does not say: here it starts fully settled.
- Spike times were measured on the figure as published, at 3.5 pixels per millisecond from its 40 ms scale bar, to about 0.3 ms, and are counted from each inset's step, which comes at a different point in each inset. Here every neuron's step comes at 10 ms, and the runs cover 210 ms after it, a little more than the longest inset.
- The paper's network of 1000 neurons, in which a neuron's spike changes the potential of the neurons it connects to at that instant, is not part of this example.

## Sources

- E. M. Izhikevich (2003), [Simple model of spiking neurons](https://doi.org/10.1109/TNN.2003.820440), IEEE Transactions on Neural Networks 14(6), 1569–1572: the model, its reset, the values of a, b, c and d for each type of neuron and figure 2.
- E. M. Izhikevich (2004), [Which model to use for cortical spiking neurons?](https://doi.org/10.1109/TNN.2004.832719), IEEE Transactions on Neural Networks 15(5), 1063–1070 ([its MATLAB code](https://www.izhikevich.org/publications/figure1.m)): the semi-implicit Euler at 0.25 ms with which the author draws the model's firing patterns.
