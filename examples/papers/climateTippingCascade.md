<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Climate Tipping Cascade

## Overview

Four parts of the climate that can tip into another state, the Greenland and West Antarctic ice sheets, the Atlantic overturning circulation (AMOC) and the Amazon rainforest, pull on each other as they change. This rebuilds the conceptual network of Wunderling et al. (2021) with the parameters of their published example: at 1.6 °C of warming Greenland tips, and its meltwater and sea level rise pull West Antarctica over after it.

## Model structure

- **Greenland Ice Sheet, West Antarctic Ice Sheet, AMOC, Amazon rainforest:** one node per tipping element, each with one state $x$: −1 is today's state (ice-covered, a strong circulation, rainforest), +1 the tipped one (almost ice-free, collapsed, savannah). Every element starts at −1.
- **Seven relationships:** one per interaction the paper models, each pushing the element it points to by an amount that grows as the element it comes from changes. Greenland → AMOC, Greenland → West Antarctica, West Antarctica → Greenland and AMOC → West Antarctica destabilise; AMOC → Greenland stabilises; AMOC → Amazon and West Antarctica → AMOC, whose sign is unclear, are 0, as in the paper's example.
- **Shared parameters:** the global warming and the interaction strength $d$, both **Live**, so in the desktop app they can be changed while the run goes, and each element's critical temperature and timescale and each link's strength, every one set in one place in the Parameters table.
- **Run configuration "150,000 years":** Adaptive (Dormand–Prince) with a relative tolerance of 1e-8, a sample every 100 years. Konjugate counts time in seconds: here each second stands for one year. Run it for 150,000 seconds.

## Equations

### The governing equations

Each element follows a cusp, a fold that has two stable states between its two thresholds, driven by the warming $\Delta T$ and pushed by the other elements (Eq. 3 of the paper):

$$\dot{x}_i = \frac{1}{\tau_i}\left(-x_i^3 + x_i + \sqrt{\frac{4}{27}}\,\frac{\Delta T}{T_{limit,i}} + d\sum_{j \ne i} s_{ij}\,(x_j + 1)\right)$$

On its own, an element leaves its lower state when $\Delta T$ passes its critical temperature $T_{limit,i}$. A coupling is zero while the element it comes from is in its starting state, $x_j = -1$, and grows as that element tips.

### As edge and source-term contributions

- Each element's own source term gives $(-x_i^3 + x_i + \sqrt{4/27}\,\Delta T / T_{limit,i})/\tau_i$.
- Each relationship $j \to i$ gives $d\,s_{ij}\,(x_j + 1)/\tau_i$ to the element it points to.

**Parameters**: global warming $\Delta T$ = 1.6 K above pre-industrial (`warming`), interaction strength $d$ = 0.16 (`d`). Critical temperatures (`tLimitGreenland`, `tLimitWestAntarctica`, `tLimitAmoc`, `tLimitAmazon`): 1.55, 5.0, 5.5 and 3.8 K. Timescales (`tauGreenland`, `tauWestAntarctica`, `tauAmoc`, `tauAmazon`): 1,865.5, 913.7, 114.2 and 19.0 years, in the paper's ratio of 4,900 : 2,400 : 300 : 50 years, scaled so that Greenland on its own, with a critical temperature of 1.8 °C, goes from −1 to +1 in 4,900 years at 4 °C of warming. Link strengths $s_{ij}$ (`sGreenlandAmoc` and so on): Greenland → AMOC 0.64, AMOC → Greenland −0.57, Greenland → West Antarctica 0.77, West Antarctica → Greenland 0.13, AMOC → West Antarctica 0.12, the two unclear links 0.

## Expected behaviour

At 1.6 °C with $d$ = 0.16, Greenland passes the middle of its fold ($x$ = 0) after 51,700 years and West Antarctica, pulled by it, after 75,200 years; both settle near +1.16. The AMOC weakens to −0.74 without tipping, and the Amazon stays at −0.91. An element counts as tipped once it settles above $1/\sqrt{3}$, as in the paper.

Run at 1.4, 1.5, 1.6 and 1.7 °C and at interaction strengths 0.08, 0.16 and 0.24, the model gives every panel of Fig. 3 of the paper: nothing tips at 1.4 or 1.5 °C; at 1.6 and 1.7 °C Greenland tips alone at 0.08, takes West Antarctica with it at 0.16, and West Antarctica and the AMOC at 0.24. With the stronger interaction Greenland tips later, after 95,300 years rather than 51,700 at 1.6 °C, because the weakening AMOC cools it more, but it then takes two elements with it. Over all these runs the states differ by at most 0.000027 from an independent solution with SciPy's DOP853 at a tolerance of 1e-10.

## Simplifications

- It is a conceptual model, not a projection: each element is a single number with two states, and the paper itself warns that the absolute times are not to be taken literally; only how they compare is meaningful.
- Greenland's critical temperature is 1.55 °C. The paper's supplement prints it as 1.6 °C, but at exactly 1.6 °C of warming Greenland then sits on the edge of its fold and does not tip, where Fig. 3 shows it tipping. Every value from 1.49 to 1.555 °C gives all of Fig. 3; 1.55 is the one of them that rounds to the printed 1.6.
- The parameters are one draw of the paper's ensemble, not best estimates: the paper samples each critical temperature from a published range (Greenland 0.8 to 3.2 °C, West Antarctica 0.8 to 5.5 °C, AMOC 3.5 to 6.0 °C, Amazon 3.5 to 4.5 °C) and each link strength from an expert elicitation, millions of times.
- Warming is held constant through a run, as in the paper's equilibrium experiments. What has tipped stays tipped: started from the end of the run above with the warming brought back to 0 °C, Greenland and West Antarctica settle at +1.02 and +1.11, still tipped, because a fold's upper state lasts as long as the warming is above zero.
- The two links whose sign is unclear are left at zero, so the Amazon cannot follow the AMOC. Given AMOC → Amazon its largest value, 0.4 (`sAmocAmazon`), the Amazon tips at 2.0 °C with $d$ = 0.24, after the AMOC, though its own critical temperature is 3.8 °C.

## Sources

- N. Wunderling, J. F. Donges, J. Kurths, R. Winkelmann (2021), [Interacting tipping elements increase risk of climate domino effects under global warming](https://doi.org/10.5194/esd-12-601-2021), Earth System Dynamics 12, 601–619: the model, its parameter ranges and Table S1 of its supplement.
- N. Wunderling et al. (2021), [Modelling nonlinear dynamics of interacting tipping elements on complex networks: the PyCascades package](https://doi.org/10.1140/epjs/s11734-021-00155-4), The European Physical Journal Special Topics 230, 3163–3176: the software the paper's results were computed with.
- E. Kriegler, J. W. Hall, H. Held, R. Dawson, H. J. Schellnhuber (2009), [Imprecise probability assessment of tipping points in the climate system](https://doi.org/10.1073/pnas.0809117106), PNAS 106, 5041–5046: the expert elicitation the link strengths come from.
