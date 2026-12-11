<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Spiking Neuron Network

## Overview

A thousand model neurons, every one's spike reaching every other one with a weight of its own, and a little noise from the thalamus: the network of Eugene Izhikevich's simple model of spiking neurons (2003), its figure 3, built exactly as the program printed in the paper builds it. Four in five neurons are excitatory, from regular spiking to chattering; the rest are inhibitory, from fast spiking to low-threshold spiking; each draws its own four numbers at random, and every one of the 999,000 connections its own weight, as the paper's program draws them. Nothing in the wiring is rhythmic, and no neuron is a pacemaker, yet the network fires in volleys: nearly every neuron at once at the start, then again and again, about nine times a second, the alpha rhythm, and in quick pairs about 20 to 35 ms apart, the gamma rhythm, as the cortex of a person awake does. Each neuron fires between 7 and 8 times in the second the run covers. Run beside the paper's own program on the same neurons, weights and noise, the model gives every spike at the same millisecond and, its sums taken in the same order, every membrane potential to the last bit.

## Model structure

- **A thousand neurons, one node each:** Neuron 1 to Neuron 800 are excitatory and Neuron 801 to Neuron 1000 inhibitory, numbered as in the paper's raster and drawn on a grid, 40 a row, the inhibitory ones in the top rows. Each has the paper's equations with its own a, b, c and d, and four states: the membrane potential v in mV, the recovery variable u, a count of its spikes n, and its synaptic input s, what the spikes of the last millisecond add to its current. Time is in milliseconds, one millisecond written as a second.
- **Synapses, one relationship array:** one relationship written once for every ordered pair of neurons, 999,000 members, each with its own weight $S_{ij}$, a column of the array's values (docs/relationshipArrays.md). When neuron j spikes, neuron i's s gains $S_{ij}$. Its card shows the definition once and lists the members, and **Find a member** finds one by its two neurons ("17 42").
- **Thalamus, one node with a program:** every millisecond it draws each neuron's current from a normal distribution, with a spread of 5 for an excitatory neuron and 2 for an inhibitory one, and holds it until the next. Its program is in Python, with a seeded random stream, so every run, on every computer, draws the same numbers. "Thalamic input to neuron k" adds the current to the neuron's v.
- **Network and Spike count:** Network's one state, **All spikes** N, counts every spike of every neuron since the start, through a second, small array, Spike count, one member a neuron. It reads the neurons and changes nothing of them: it is there to plot.
- **Shared parameters, Live:** **Excitatory input spread** $\sigma_E$ = 5 and **Inhibitory input spread** $\sigma_I$ = 2, the thalamic noise. In the desktop app each can be changed while the run goes.
- **Run configuration "One second, as in figure 3":** Euler, node by node, with a global step of 1 ms, the paper's millisecond, each neuron in two substeps of 0.5 ms, the paper's half steps, sampled every millisecond, for 1000 ms. The run takes about two minutes, in the desktop app as in a browser; the result is about 110 MB.

## Equations

### Each neuron

The paper's equations (1) and (2), its reset (3), its thalamic input $I$ and its synaptic input $s$:

$$v' = 0.04\,(v \cdot v) + 5\,v + 140 - u + s + I$$

$$\text{when } (v \ge 30 \wedge t - \lfloor t \rfloor < 0.25) \vee v \ge 100000: \qquad v^{+} = c, \qquad u^{+} = u + d, \qquad n^{+} = n + 1, \qquad s^{+} = s + S_{ii}$$

$$\text{when } t - \lfloor t \rfloor < 0.25: \qquad u^{+} = u + a\,(b\,v - u), \qquad s^{+} = 0$$

$t - \lfloor t \rfloor < 0.25$ holds on the millisecond and not halfway through it, so these resets are read once a millisecond, at the end of a neuron's second substep, where the paper's program does its once-a-millisecond work. The bound of 100,000 mV never fires at the paper's step, where the two half steps take v to at most about 1,650 mV; at a finer step $0.04\,v^2$ would carry v past 30 to infinity within the millisecond, and the bound makes that a spike at once. u has no rate: it moves once a millisecond, by $a\,(b\,v - u)$ from the v the two half steps reached, as in the paper's program, and a spike adds d to that. A neuron's own spike gives it its own weight $S_{ii}$, as the paper's S has a diagonal: an array has no member from a node to itself, so this is the neuron's own reset. When a set and a kick of one state fire at one instant, the kick is added to the set value, so $u^{+} = u + a\,(b\,v - u) + d$ at a spike and $s^{+} = 0 + S_{ii}$.

The paper's program draws $r$ at random between 0 and 1 for each neuron. An excitatory neuron has $a = 0.02$, $b = 0.2$, $c = -65 + 15\,r^2$ and $d = 8 - 6\,r^2$: $r = 0$ is regular spiking and $r = 1$ chattering, and $r^2$ makes most of them regular spiking. An inhibitory neuron has $a = 0.02 + 0.08\,r$, $b = 0.25 - 0.05\,r$, $c = -65$ and $d = 2$: from low-threshold spiking at $r = 0$ to fast spiking at $r = 1$. Every neuron starts at $v = -65$ and $u = b\,v$, as in the paper. A neuron's card says its $r$.

### A spike reaching every neuron

$$\text{when } v_j \nearrow 30: \qquad s_i^{+} = s_i + S_{ij}$$

for every member of Synapses, from neuron j to neuron i. The weights are the paper's $S = [\,0.5\,\mathrm{rand}(N, N_e),\ -\mathrm{rand}(N, N_i)\,]$: between 0 and 0.5 from an excitatory neuron, between −1 and 0 from an inhibitory one, drawn column by column after the neurons' $r$, from one seeded stream, to four significant digits. Under Euler, node by node, a relationship's resets are read at the end of each global step, after the neurons' own: the crossing compares v as the step began with v as the neuron's second substep left it, before its own reset, so it sees each spike once, and every spike of a millisecond adds its weight to every other neuron's s after s has been set back to 0. s is then held through the next millisecond, as the paper's program holds its current I.

## The paper's program, line by line

The paper's MATLAB program does, every millisecond:

| The paper's program | In the model |
| --- | --- |
| `I = [5*randn(Ne,1); 2*randn(Ni,1)];` | Thalamus, its current held for the millisecond |
| `fired = find(v>=30);` `v(fired) = c(fired);` `u(fired) = u(fired)+d(fired);` | each neuron's resets on the millisecond |
| `I = I+sum(S(:,fired),2);` | Synapses, and the neuron's own $S_{ii}$, into s |
| `v = v+0.5*(0.04*v.^2+5*v+140-u+I);` twice | v's equation, explicit Euler, two substeps of 0.5 ms |
| `u = u+a.*(b.*v-u);` | u's reset on the millisecond |

Written out in JavaScript and given the model's neurons, weights and the currents its Thalamus drew, the paper's program gives the same spikes as the model, the same neurons at the same milliseconds, 7,555 of them before the last millisecond, and the same membrane potential for every neuron at every millisecond, to the last bit, once its sum of the synaptic input is taken in the order the model adds it (the neuron's own weight first, then the others in the array's order). Summed in the program's own order, the potentials differ by rounding and the spikes are still the same. `tests/engine/spikingNeuronNetwork.mjs` checks this at 72 neurons on every engine build.

## Expected behaviour

The paper's figure 3 shows the spikes of the thousand neurons over one second, and "cortical-like asynchronous dynamics": each neuron fires irregularly, about 8 times a second, and the dark vertical lines of synchronized firing come and go, at about 10 Hz (alpha) and 40 Hz (gamma). The run:

- **The first volley.** Every neuron starts at −65 mV at once, so the thalamic noise takes them over threshold together: 948 neurons fire in the first 60 ms, 237 spikes in the 5 ms around 35 ms, a dark band at the left of the raster, as in the figure.
- **Alpha.** From then on volleys come back at 149, 292, 385, 501, 719 and 906 ms, 93 to 218 ms apart, the largest at 149 and 292 ms.
- **Gamma.** Volleys come in pairs 19 to 36 ms apart: at 149 and 168 ms, 385 and 415 ms, 501 and 534 ms, 719 and 754 ms, and 906 and 942 ms.
- **The power spectrum** of the number of spikes in each millisecond, from 100 ms on, peaks at 8.9 Hz and 36.7 Hz, 157 and 68 times its level between 60 and 200 Hz.
- **Rates.** 7,567 spikes, 7.57 a second for each neuron: 7.66 for the excitatory ones and 7.18 for the inhibitory ones. Neurons fire from 0 to 17 times, 7 the median; 3 never fire.

To see it, plot **All spikes** on Network: each volley is a step, the first the tallest. A neuron's **Spikes** n steps up at each of its spikes. The membrane potential of any neuron, as the paper's figure draws Neuron 1's, shows the noise and each upstroke; a sample is taken every millisecond, after the resets, so a spike's peak at 30 mV is never sampled, where the figure draws every spike to 30 mV. The run's summary says how often several spikes' weights were added to one neuron's s at once.

**Only Euler, node by node, is the paper's program.** Its two half steps and its once-a-millisecond resets are what the run configuration says. Another method moves v and u otherwise and finds a reset at its own instant, and a global step other than 1 ms changes the substeps: at 0.5 ms the resets still fire once a millisecond, but each substep is 0.25 ms, and a neuron that runs past 100,000 mV spikes at once, where the paper's program would wait for the millisecond. The first-order Euler step is the paper's choice; the spikes it gives are those of the paper's network.

## Simplifications

- **The noise and the weights are the paper's, not its numbers.** The thalamic currents are drawn from Konjugate's own seeded generator, not MATLAB's randn, and the neurons' $r$ and the weights from a seeded generator of the example's own, not MATLAB's rand, so the raster is the paper's network, not the figure's own spikes; only its statistics can be compared with the figure. The paper's program itself sets no seed: each run of it draws the weights, the neurons' parameters and every millisecond's noise afresh, so nobody can rebuild the figure's own network and spikes. What is exact is that the model, given the same draws, gives that program's spikes and potentials to the last bit (Expected behaviour). The paper's program on other draws of the network fires 7.2 to 7.7 times a second a neuron, with its peaks at 8 and 32 to 33 Hz.
- **Weights to four significant digits.** A million weights at full precision would make the file half as large again; a difference of 0.01 % of a weight is far below anything the network shows, and the comparison above uses the same values.
- **v times v.** The equation is written $0.04\,(v \cdot v)$ rather than $0.04\,v^2$: the paper's `v.^2` squares exactly, and Konjugate works out a power with the system's `pow`, which can differ from it in the last bit.
- **The last millisecond.** A neuron that reaches 30 at 1000 ms is reset there; the paper's program would find it at a 1001st millisecond it does not run. The model's 12 more spikes than the program's are those.
- **No delays, no plasticity.** As in the paper: the connections are random and fixed, and nothing about them is learned.

## Sources

- E. M. Izhikevich (2003), [Simple model of spiking neurons](https://doi.org/10.1109/TNN.2003.820440), IEEE Transactions on Neural Networks 14(6), 1569–1572: the model, the network of 1000 neurons, its program and figure 3.
- The paper's program, as the author also publishes it: [net.m](https://www.izhikevich.org/publications/net.m).
- The Spiking Neuron Gallery example: the same model, one neuron of each of the paper's types, its figure 2.
