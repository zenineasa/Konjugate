<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# KRUSTY Free Run

## Overview

The 15-cent free run of KRUSTY, the uranium reactor NASA and Los Alamos tested in Nevada in 2018, as Poston, Gibson, McClure and Sanchez (2020) report it. The operator raised the reflector until the reactor was 15.7 cents supercritical and then left it alone. The power rose from a hundredth of a watt on a 51 s period, heated the 32 kg of fuel, and the fuel, as it warmed, expanded and turned the reactor back: the power peaked at 3.77 kW about 12½ minutes in and fell away, and the fuel settled near 218 °C with nothing done by anyone. The model has five parts: point kinetics with six groups of delayed neutrons, one lumped temperature for the fuel, one for the structure it heats (its clamps and the heat pipes' walls), the one thermocouple that was well bonded to the fuel, and a Monte Carlo model of the core in OpenMC, which gives the reactor's k-effective at the fuel's temperature. Konjugate ran that OpenMC model at eight fuel temperatures and fitted an equation to what it gave; the example runs the equation, so it runs anywhere, the web edition included, with or without OpenMC, and with it the model peaks 5 % above the measured power and 2 °C above the measured temperature. One number comes from the measurement itself: how fast the structure takes heat from the fuel.

## Model structure

- **Core neutronics:** one node with seven states: the fission power `power`, in watts, and six precursor groups `c1` to `c6`, each written as the power its delayed neutrons will give, also in watts. The power starts at 0.0098 W, the precursors in step with it on the 51 s period, as a reactor long supercritical would be.
- **Fuel:** one node with one state, the fuel's temperature `temperature`, starting at 292.15 K (19 °C), with its own small heat loss to the room.
- **Structure:** one node with one state, the temperature `temperature` of the clamps and heat-pipe walls the fuel heats, starting at 292.15 K; it takes heat only from the fuel.
- **Thermocouple:** one node with one state, the well-bonded thermocouple's `reading`, which follows the fuel with a 60 s lag.
- **OpenMC:** one node run by the OpenMC suite's node program, which reads the fuel's temperature as `fuelTemperature` and sets two states: `keff`, the reactor's k-effective, and `keffStdDev`, its Monte Carlo standard deviation. For every calculation the program builds the core again from the `build.py` of its model folder, with the fuel grown as it is at that temperature. The node is in use as its fitted version: an equation of `fuelTemperature` fitted to eight runs of the program, which the node keeps with the equation. The equation runs, and OpenMC is neither loaded nor needed.
- **Five relationships:** Temperature feedback (OpenMC's k-effective sets the core's reactivity), Fission heating (the power heats the fuel), Thermocouple contact (the fuel heats the thermocouple), and Heat into the structure and Heat out of the fuel (the fuel and the structure share heat through a conductance, one relationship for each end).
- **Shared parameters:** every constant in one place in the Parameters table. `Reactivity inserted (dollars)` is **Live**, from 0 to 0.6, so in the desktop app it can be changed while the run goes.
- **Run configuration "Free run, 34 minutes":** Stiff, Rosenbrock, fifth order (Rodas5P) with a relative tolerance of 1e-8, a sample every second, run for 2040 s. Units are SI throughout, with the inserted reactivity in dollars.

## Equations

### The governing equations

Point kinetics, with $\rho_{in}$ inserted, in dollars, and $\rho_{fb}$ the fuel's feedback:

$$\frac{dP}{dt} = \frac{(\rho_{in} - 1)\,\beta + \rho_{fb}}{\Lambda} P + \sum_{i=1}^{6} \lambda_i C_i$$

$$\frac{dC_i}{dt} = \frac{a_i\,\beta}{\Lambda} P - \lambda_i C_i$$

The fuel's feedback, from k-effective at its temperature $T$ and at room temperature:

$$\rho_{fb} = \frac{1}{k_{room}} - \frac{1}{k(T)}$$

k-effective, the OpenMC node's fitted version: the candidate Konjugate's fit preselected, the logarithm of k as a quadratic in $\sqrt{T}$, the square root scaled to run from −1 to 1 over the temperatures fitted, 290 to 1200 K:

$$k(T) = \exp\left(c_0 + c_1 u + c_2 u^2\right), \qquad u = \frac{2\sqrt{T} - \sqrt{290} - \sqrt{1200}}{\sqrt{1200} - \sqrt{290}}$$

The fuel, heated by the fraction $f$ of the fission power it takes, losing a little to the room and heat $G (T - T_s)$ to its structure, with a specific heat that rises with temperature:

$$m\, c_p(T) \frac{dT}{dt} = f P - k (T - T_{amb}) - G (T - T_s), \qquad c_p(T) = c_0 + c_1 (T - 273.15) + c_2 (T - 273.15)^2$$

The structure, of mass $m_s$, with the fuel's specific heat:

$$m_s\, c_p(T_s) \frac{dT_s}{dt} = G (T - T_s)$$

The thermocouple:

$$\frac{dT_{tc}}{dt} = \frac{T - T_{tc}}{\tau}$$

### As edge and source-term contributions

- The core's own source terms give $(\rho_{in} - 1)\beta P/\Lambda + \sum \lambda_i C_i$ to $\dot P$ and $a_i \beta P/\Lambda - \lambda_i C_i$ to each $\dot C_i$.
- The OpenMC node's fitted version sets $k$ to $k(T)$ at every step.
- OpenMC → Core (Temperature feedback) gives $(1/k_{room} - 1/k)\,P/\Lambda$ to $\dot P$.
- Core → Fuel (Fission heating) gives $f P/(m\, c_p(T))$ to $\dot T$; the fuel's own source term gives $-k (T - T_{amb})/(m\, c_p(T))$.
- Fuel → Thermocouple (Thermocouple contact) gives $(T - T_{tc})/\tau$ to $\dot T_{tc}$.
- Fuel → Structure (Heat into the structure) gives $G (T - T_s)/(m_s\, c_p(T_s))$ to $\dot T_s$, and Structure → Fuel (Heat out of the fuel) gives $G (T_s - T)/(m\, c_p(T))$ to $\dot T$.

**Parameters**: from Stolte et al. (2021), the benchmark of KRUSTY's critical configurations: `betaEff` β 0.0069 and `generationTime` Λ 5.2 µs, and the fuel's 32.2 kg. Keepin's six groups for fast fission of U-235: yields 0.038, 0.213, 0.188, 0.407, 0.128, 0.026 and decay constants 0.0127, 0.0317, 0.115, 0.311, 1.40, 3.87 s⁻¹. `insertion` 0.157, the 15.7 cents the measured period gives. The specific heat of U-10Mo from Burkes, Mickum and Wachs (2010), their eq. 1: 137, 0.0512 and 1.99e-5 in J/(kg K), which gives 6.1 kJ/K for the fuel at 800 °C (the system-test paper says 6.0). `fuelFraction` 0.968: 94 % of the fission energy is deposited in the fuel (the system-test paper), and decay heat adds about 3 %. `lossCoefficient` 0.167 W/K, about 30 W near 200 °C (the warm-critical paper), `surroundings` 292.15 K, and `timeConstant` 60 s for the thermocouple. Ours: `structureMass` 6.118 kg (19 % of the fuel's 32.2 kg) and `conductance` 1.935 W/K (the structure follows the fuel in 450 s at 100 °C), both below; the fitted version's $c_0$ −0.037594, $c_1$ −0.0068242 and $c_2$ −0.0023408; and `keffRoom` 0.9674165, the fitted k-effective at 292.15 K, so that the feedback is zero at the start.

## Expected behaviour

The power rises on a 51.4 s period (the measured 51.1 s) from 0.0098 W and passes 1 kW 10 minutes in, with the fuel still at 31 °C. The power peaks at 3.97 kW at 12.45 min (the measured 3.77 kW, at the same moment), when the fuel, near 111 °C, has taken back 12.2 of the 15.7 cents, and falls to 100 W by 21 minutes and a fraction of a watt by the end. The fuel peaks at 220.3 °C 19 minutes in, the thermocouple 0.8 °C below it a minute and a half later, against the measured 218 °C at 24 minutes (the paper's text says 220 °C); then both cool slowly, the fuel to 207 °C by the end (the measured 212 °C), as the structure, still warming, takes its heat and the room 30 W. Fuel and thermocouple are so close at the peak because the fuel's temperature changes slowly by then, far slower than the thermocouple's 60 s lag.

The peak power is set by the feedback and by how fast the fuel itself heats; the temperature after it, by the structure too. Heat the structure as one lump with the fuel and the model peaks at 4.60 kW and 233 °C; leave it out and the model peaks at 3.87 kW and 233 °C. The structure's mass sets the temperature, and how slowly it takes its heat lets the power peak almost as if it were not there. Run with the paper's own feedback for the fuel, digitised from the system-test paper's figure 14 and fitted as a quadratic in dollars ($a_1$ −0.0013714 per K, $a_2$ −3.046e-7 per K²), the model peaks at 3.63 kW and 220.5 °C, closer to the measured power than with ours; the Los Alamos model, which treats the clamps and heat pipes separately, came within 1 °C of it.

Set `Reactivity inserted (dollars)` higher to see a bigger burst: the 30-cent and 60-cent runs of the warm-critical paper peaked at higher power and, by the 60-cent run, 467 °C, where the vacuum can and reflector, which this model leaves out, warm too and push back over hours. The fitted version covers the fuel from 290 to 1200 K, and a run that heats it beyond says so.

## Running OpenMC live

The OpenMC node can run OpenMC itself instead of its fitted version, on the desktop:

1. Install the OpenMC suite from Extensions, and give Konjugate a Python with OpenMC and its nuclear data (Settings › Providers), or name the data's `cross_sections.xml` in the node's Cross sections setting.
2. Save the example as a project, and put the suite's `krusty` sample folder (`samples/krusty` in the suite, holding `build.py`) beside it, named `krusty`; or choose that folder for the node's Model folder.
3. On the OpenMC node's card, choose Live.

On the desktop, the tutorial "Run OpenMC inside a model", under Tutorials on this example at the end of this guide, takes you through these steps with quicker calculations, a short live run and Compare live and fitted.

At the accuracy the fit was made with (300,000 neutrons for each of 100 active batches) a calculation takes about 11 minutes with 8 threads, and the node calculates once a minute of simulated time, so the free run takes about 6 hours. Fewer particles make it faster and each k-effective noisier: 15.7 cents is only about 108 pcm, so with much noise the run follows the noise. Refit… on the card runs the node again over a range of temperatures and fits it again, and Compare live and fitted… shows what the fitted version changes.

## Simplifications

- **The feedback is ours.** We built a simple model of the core in OpenMC 0.16 with ENDF/B-VIII.0 data, the suite's `build.py`: the fuel annulus, the BeO plugs above and below it, the radial BeO reflector and the steel shield, with the dimensions and masses of Stolte et al., and no vacuum can, clamps, heat pipes or air. For each temperature the fuel expands by the thermal expansion of Burkes, Mickum and Wachs (their eq. 2, the mean coefficient from room temperature), upwards from its base, and its cross-sections are broadened. Konjugate's Make a fitted version… ran it at eight temperatures it chose between 290 and 1200 K, 300,000 neutrons for each of 100 active batches at each, about ±16 pcm, and fitted equations weighted by that noise; every run lies within 1.4 standard deviations of the equation kept. It gives −0.11 cents per K at 300 K, rising to −0.25 cents per K at 800 K, and 1.70 dollars from room temperature to 800 °C (the system-test paper gives 0.2 cents per °C at 800 °C and 1.42 dollars). Expansion is almost all of it: at 600 K, expansion alone gives −0.43 dollars and the Doppler broadening alone +0.02 dollars, nothing within the noise, as one expects of a fast reactor.
- **Which equation matters.** The run starts only 15.7 cents, about 108 pcm, above critical, and the equation's value at room temperature sets where the feedback starts, so equations that all follow the eight runs within their noise give different runs: those Konjugate's fit counts as about as good as the best peak from 3.28 to 3.97 kW and from 199 to 220 °C, and a quadratic in $T$ we tried first, which follows the runs less well, at 3.19 kW and 194 °C. We kept the one Konjugate preselected. More runs near room temperature would narrow the spread.
- **How the fuel expands matters as much as anything.** We let the fuel grow upwards from its base. Let it grow downwards from its top instead and the feedback is 18–31 % weaker, and the model peaks at 272 °C; raise the radial reflector by 2 cm, flush with the top of the fuel, and the feedback is 17 % stronger and the model peaks at 196 °C. The real fuel is held by clamps and sits on a support, and neither choice is exactly it; the measured 218 °C lies inside this range and our choice lands 2 °C above it, and the range, about 75 °C wide, is the honest measure of what a model this simple can say.
- **The structure comes from the measurement.** The measured power, integrated over the burst, puts about 1090 kJ into the core, which would heat the bare fuel to about 250 °C, not 218 °C, so about 19 % more mass than the fuel's (its clamps and the heat pipes' walls) heats with it. We give it the fuel's specific heat and let it take heat from the fuel through a conductance, set so that it follows the fuel in 450 s. That time is chosen, not calculated: we chose it against the measured power and thermocouple with an earlier calculation of the feedback, and with this one 300 to 600 s give peaks of 3.95 to 4.02 kW and 219 to 222 °C, so the choice within that range matters little. Heated as one lump with the fuel, the structure slows the fuel's heating during the burst, the feedback comes late, and the model peaks 22 % above the measured power.
- **One temperature for the fuel.** The fuel is one lump; its centre and edge, and its top and bottom, are at one temperature. The thermocouple is a lag on it, not a model of where it sits.
- **Only the fuel feeds back.** The vacuum can and the radial reflector also change the reactivity as they warm, but they take hours to warm (the system-test paper, figure 14), and the run is 34 minutes.
- **The starting point.** The paper's figure 6 shows the power from 0.0098 W at −3.88 min on its axis; our run starts there, at 0 s, so the paper's times are ours less 3.88 min. The precursors start in step with the power on the period, as the inhour equation gives for 15.7 cents.

## Sources

- D. I. Poston, M. A. Gibson, P. R. McClure, R. G. Sanchez (2020), [Results of the KRUSTY Warm Critical Experiments](https://doi.org/10.1080/00295450.2020.1727287), Nuclear Technology 206:sup1, S78–S88: the 15-cent free run, its measured power (figures 6 and 7) and thermocouple temperatures, its period, and the heat loss.
- D. I. Poston, M. A. Gibson, R. G. Sanchez, P. R. McClure (2020), [Results of the KRUSTY Nuclear System Test](https://doi.org/10.1080/00295450.2020.1730673), Nuclear Technology 206:sup1, S89–S117: the fuel's share of the fission energy, its thermal mass, and the reactivity against temperature of the fuel, vacuum can and reflector (figure 14).
- K. N. Stolte, J. A. Favorite, G. E. McKenzie, T. E. Cutler, J. D. Hutchinson, N. W. Thompson, R. G. Sanchez (2021), [Benchmark of the Kilowatt Reactor Using Stirling TechnologY (KRUSTY) Component Critical Configurations](https://doi.org/10.1080/00295450.2021.1945357), Nuclear Technology: β, Λ, and the geometry and masses for our OpenMC model.
- D. E. Burkes, G. S. Mickum, D. M. Wachs (2010), Thermophysical Properties of U-10Mo Alloy, INL/EXT-10-19373, Idaho National Laboratory: the fuel's specific heat and thermal expansion.
- G. R. Keepin (1965), Physics of Nuclear Kinetics, Addison-Wesley: the six delayed-neutron groups for fast fission of U-235.
- P. K. Romano et al. (2015), [OpenMC: A state-of-the-art Monte Carlo code for research and development](https://doi.org/10.1016/j.anucene.2014.07.048), Annals of Nuclear Energy 82, 90–97: the code of our feedback calculation.
