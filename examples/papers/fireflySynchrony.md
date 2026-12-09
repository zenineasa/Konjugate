<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Firefly Synchrony

## Overview

Ten fireflies, each flashing on a rhythm of its own, and nothing to lead them: whenever one flashes, every other one is pulled a step closer to flashing, and one pulled all the way to its threshold joins the one that flashed and flashes with it from then on. Renato Mirollo and Steven Strogatz (1990) proved that such oscillators, identical and each coupled to all the others, end up flashing in unison from almost every way they could start, as the fireflies of southeast Asia do and the pacemaker cells of the heart. The run starts the ten at scattered points of their cycles; groups form, merge, and from 1.71 s on, two and a half periods later, all ten flash together.

## Model structure

- **Ten fireflies, one node each:** each has one state, its excitation $x$, rising towards a threshold of 1 with the paper's equation 1.1, Peskin's model of a pacemaker cell. Their starting values were drawn at random between 0 and 1 and put in order, from 0.114032 for Firefly 1 to 0.875288 for Firefly 10, as the paper's simulation did.
- **Its flash, a reset of its own:** when $x$ is 1 or more, $x^{+} = 0$. The ↯ beside each name on the canvas lists it.
- **Pulses, a relationship between every pair:** 45 relationships, each with two resets, one for each end. When either firefly's $x$ rises through 1, the other one's $x$ jumps up by $\varepsilon$, unless it is flashing at that instant too. The pulses of fireflies flashing together add up. One a pulse takes to 1 or past is absorbed: its own reset takes it to 0 with the ones that flashed, and it sends no pulse, since it was jumped to 1 and did not rise through it. Each reads the values just before the instant. On the canvas the relationships draw the complete graph, each label marked ↯.
- **Shared parameters:** **Drive** $S_0$ = 2 and **Leak** $\gamma$ = 1, the paper's figure 5 values, used by every firefly, and **Pulse strength** $\varepsilon$ = 0.1, used by every relationship. The pulse strength is **Live**: in the desktop app it can be changed while the run goes, between 0 and 1.
- **Run configuration "Fifteen periods":** Adaptive at a relative tolerance of 1e-10, a global step of 0.01 s and a sample at each, for 10.4 s, fifteen of a firefly's own periods. Every flash is located within its step and its resets are applied at that instant.

## Equations

### Between flashes

Each firefly's excitation rises as a capacitor charges through a leak:

$$\frac{dx}{dt} = S_0 - \gamma\,x$$

From 0 it follows $x(t) = \frac{S_0}{\gamma}\left(1 - e^{-\gamma t}\right)$, rising quickly at first and then more slowly: increasing and concave down, the one thing the paper's proof needs of it. It reaches 1 after $T = \frac{1}{\gamma}\ln\frac{S_0}{S_0 - \gamma}$, which is $\ln 2$ = 0.6931 s here, the period of a firefly on its own. The paper writes the same curve against the phase $\phi = t/T$ as $x = f(\phi)$.

### A flash

$$\text{when } x \ge 1: \qquad x^{+} = 0$$

$$\text{when } x_A \nearrow 1 \wedge x_B < 1: \qquad x_B^{+} = x_B + \varepsilon$$

the first a firefly's own reset, the second each relationship's, written once for each direction. $x_A \nearrow 1$ reads "$x_A$ rises through 1": it is true at the instant the flow carries $x_A$ up through 1, and never when a reset jumps it there. Each pulse adds $\varepsilon$ (its reset line is set to **adds**, and a firefly's card gathers the nine as one chip, "+ε from 9 relationships"), so a group of $k$ fireflies flashing together raises each other one by $k\varepsilon$, as the paper's simulations did (p. 1654). The guard $x_B < 1$, read just before the instant, leaves out a firefly that is flashing at the same instant: it goes to 0 with the others and is not raised by their pulses, so a group that flashes together stays together. Together they are the paper's rule 1.2, $x_j^{+} = \min(1, x_j + \varepsilon)$, with its absorption: a firefly brought to threshold "was not allowed to fire until the next time it reached threshold" (p. 1654), and from then on the two "act as one" (p. 1653). A firefly the pulses take to 1 or past holds $x \ge 1$ after them, so in the next round of the same instant its own reset takes it to 0, with the group; it was jumped to 1, so its pulses do not fire. It then has the group's state, to the bit, and flashes with it at every instant after.

**State**: $x$ (`x`), excitation, from 0 to 1.

**Parameters**: $S_0$ (`drive`), $\gamma$ (`leak`) and $\varepsilon$ (`epsilon`), all three shared.

## Expected behaviour

Each firefly's excitation, on its card's Results tab, is a sawtooth, and the fireflies merge into groups: ten groups become nine at 0.118 s, eight at 0.143 s, seven at 0.210 s and five at 0.256 s, where one flash absorbs two at once. From there each group's flash raises the others by $\varepsilon$ for each of its members, so the larger groups pull the rest in quickly: five become four at 0.554 s, three at 0.616 s, two at 1.066 s, and at 1.705 s, 2.46 periods into the run, a flash absorbs the last group and all ten flash together for the rest of the run.

Groups evenly spread around the cycle are the paper's repelling state: for weak pulses its fixed point has the oscillators evenly spaced in phase (p. 1658), and a start near it is pushed away from it, slowly at first.

Konjugate says in the run's summary: "2 kicks added at once to Firefly 1 · Excitation at 0.554436 s; kicks were added together 23 times in all." From then on the pulses of a group's members reach each other firefly at one instant and are added up, as the paper's own simulations added them (p. 1654).

Two fireflies, the paper's section 2, from Konjugate runs of the same model with two nodes:

- Strobe the pair just after A flashes and read B's phase $\phi$: the next strobe gives the return map $R(\phi)$. Konjugate's strobes agree with the paper's formula, $R = h(h(\phi))$ with $h(\phi) = g(\varepsilon + f(1 - \phi))$, to 4e-14 at every phase.
- With $\varepsilon$ = 0.1, $R$ has one fixed point, $\phi^*$ = 0.550996, and its slope there is 1.151876: more than 1, so it repels, as the paper's Proposition 2.2 says. Started a millionth from $\phi^*$, the pair synchronises after 92 of A's flashes.
- With the paper's family of curves 2.15, $x' = \frac{e^b - 1}{b}\,e^{-b x}$ in place of the equation above, $R$ is a straight line of slope $\lambda^2 = e^{2 b \varepsilon}$ (equation 2.13), and its fixed point is equation 2.17. For b = 1, 3 and 10 with $\varepsilon$ from 0.02 to 0.9, Konjugate's runs give the fixed point to 4e-13, the paper's figure 4, and the slope to 2e-11 wherever it is below 1000; at b = 10 and the strongest pulses the slope reaches 7e7, and measured from two nearby starts it keeps only three digits.
- The number of flashes to synchronise from 0.001 off the fixed point, times $\varepsilon b$, stays between 3.0 and 3.3 across these runs: the time to synchronise is inversely proportional to $\varepsilon b$, the paper's equation 2.16.

Many fireflies: from 20 random starts for each of 2, 5, 10, 20 and 30 fireflies and pulse strengths of 0.1, 0.2 and 0.3, every one of the 300 Konjugate runs synchronises. Stronger pulses synchronise them sooner, and, since a group's pulses add up, so do more fireflies: at 0.1 the median is 6.75 periods for two fireflies, 2.08 for ten and 0.97 for thirty.

The paper's figure 5 is one run of 100 oscillators with $S_0$ = 2, $\gamma$ = 1 and $\varepsilon$ = 0.3, "synchronised by 9 periods". Konjugate runs of that set-up, 100 fireflies and 4950 relationships, with pulses that add up: with $\varepsilon$ = 0.3 for each firefly, as the caption reads, all ten random starts synchronise within the first period, after between 0.12 and 0.17 of a period, since the first flash absorbs every firefly within 0.3 of the threshold and a group of four already sends 1.2, enough to absorb all the rest. With 0.003 for each, 0.3 shared among the hundred, they build up as the figure does, groups merging over several periods: 60 to 72 groups are left after the first period and 30 to 42 after the third, and nine of the ten random starts synchronise after between 9.3 and 11.5 periods, the tenth after 19.7; the median is 10.4 periods, against the figure's 9.

## Simplifications

- The fireflies are identical and each sees all the others, as in the paper. With different rhythms or only some neighbours to see, synchrony is not guaranteed.
- A pulse is instant: no delay between one firefly's flash and the others' response, and no time after a flash when a firefly ignores the others.
- A firefly absorbed by a pulse does not flash at that instant, the paper's convention. Written with a level, $x_A > 1$, in place of the crossing $x_A \nearrow 1$, an absorbed firefly would pulse in the next round of the same instant, kicking the group that has just flashed and gone back to 0, and the two would leave that instant apart. Without the guard $x_B < 1$, the members of a group flashing together would raise each other just after going to 0, while a firefly they absorb stays at 0, so it would be absorbed again at every flash and never join them. The ten fireflies then do not synchronise: written with levels they are still six groups after 30 periods, and without the guard two groups after 15.
- $x$ has no unit, and time is in seconds with a period of $\ln 2$ s, as in the paper's figure 5.

## Sources

- R. E. Mirollo, S. H. Strogatz (1990), [Synchronization of pulse-coupled biological oscillators](https://doi.org/10.1137/0150098), SIAM Journal on Applied Mathematics 50(6), 1645–1662: the model and its pulse coupling, absorption, the two-oscillator return map and its fixed point, the solvable family of curves, and the proof that almost every start ends in synchrony.
- C. S. Peskin (1975), Mathematical Aspects of Heart Physiology, Courant Institute of Mathematical Sciences, New York University, pp. 268–278: the integrate-and-fire model of the heart's pacemaker the paper builds on, equation 1.1.
