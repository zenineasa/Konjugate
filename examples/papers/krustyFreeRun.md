<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# KRUSTY Free Run

## Overview

The 15-cent free run of KRUSTY, the uranium reactor NASA and Los Alamos tested in Nevada in 2018, as Poston, Gibson, McClure and Sanchez (2020) report it. The operator raised the reflector until the reactor was 15.7 cents supercritical and then left it alone. The power rose from a hundredth of a watt on a 51 s period, heated the 32 kg of fuel, and the fuel, as it warmed, expanded and turned the reactor back: the power peaked at 3.77 kW about 12½ minutes in and fell away, and the fuel settled near 218 °C with nothing done by anyone. The model has four parts: point kinetics with six groups of delayed neutrons, one lumped temperature for the fuel, one for the structure it heats (its clamps and the heat pipes' walls), and the one thermocouple that was well bonded to the fuel. The feedback that turns the reactor over, how much reactivity the fuel loses as it heats, comes from our own Monte Carlo calculation with OpenMC rather than from the paper, and with it the model peaks within 2 % of the measured power and 5 °C of the measured temperature. One number comes from the measurement itself: how fast the structure takes heat from the fuel.

## Model structure

- **Core neutronics:** one node with seven states: the fission power `power`, in watts, and six precursor groups `c1` to `c6`, each written as the power its delayed neutrons will give, also in watts. The power starts at 0.0098 W, the precursors in step with it on the 51 s period, as a reactor long supercritical would be.
- **Fuel:** one node with one state, the fuel's temperature `temperature`, starting at 292.15 K (19 °C), with its own small heat loss to the room.
- **Structure:** one node with one state, the temperature `temperature` of the clamps and heat-pipe walls the fuel heats, starting at 292.15 K; it takes heat only from the fuel.
- **Thermocouple:** one node with one state, the well-bonded thermocouple's `reading`, which follows the fuel with a 60 s lag.
- **Five relationships:** Temperature feedback (the fuel's temperature takes reactivity from the core), Fission heating (the power heats the fuel), Thermocouple contact (the fuel heats the thermocouple), and Heat into the structure and Heat out of the fuel (the fuel and the structure share heat through a conductance, one relationship for each end).
- **Shared parameters:** every constant in one place in the Parameters table. `Reactivity inserted (dollars)` is **Live**, from 0 to 0.6, so in the desktop app it can be changed while the run goes.
- **Run configuration "Free run, 34 minutes":** Stiff, Rosenbrock, fifth order (Rodas5P) with a relative tolerance of 1e-8, a sample every second, run for 2040 s. Units are SI throughout, with reactivity in dollars.

## Equations

### The governing equations

Point kinetics, with reactivity in dollars, $\rho_{in}$ inserted and $\rho_{fb}(T)$ the fuel's feedback:

$$\frac{dP}{dt} = \frac{(\rho_{in} + \rho_{fb}(T) - 1)\,\beta}{\Lambda} P + \sum_{i=1}^{6} \lambda_i C_i$$

$$\frac{dC_i}{dt} = \frac{a_i\,\beta}{\Lambda} P - \lambda_i C_i$$

The fuel's feedback, a quadratic in its temperature:

$$\rho_{fb}(T) = a_1 (T - T_{ref}) + a_2 (T - T_{ref})^2$$

The fuel, heated by the fraction $f$ of the fission power it takes, losing a little to the room and heat $G (T - T_s)$ to its structure, with a specific heat that rises with temperature:

$$m\, c_p(T) \frac{dT}{dt} = f P - k (T - T_{amb}) - G (T - T_s), \qquad c_p(T) = c_0 + c_1 (T - 273.15) + c_2 (T - 273.15)^2$$

The structure, of mass $m_s$, with the fuel's specific heat:

$$m_s\, c_p(T_s) \frac{dT_s}{dt} = G (T - T_s)$$

The thermocouple:

$$\frac{dT_{tc}}{dt} = \frac{T - T_{tc}}{\tau}$$

### As edge and source-term contributions

- The core's own source terms give $(\rho_{in} - 1)\beta P/\Lambda + \sum \lambda_i C_i$ to $\dot P$ and $a_i \beta P/\Lambda - \lambda_i C_i$ to each $\dot C_i$.
- Fuel → Core (Temperature feedback) gives $\rho_{fb}(T)\,\beta P/\Lambda$ to $\dot P$.
- Core → Fuel (Fission heating) gives $f P/(m\, c_p(T))$ to $\dot T$; the fuel's own source term gives $-k (T - T_{amb})/(m\, c_p(T))$.
- Fuel → Thermocouple (Thermocouple contact) gives $(T - T_{tc})/\tau$ to $\dot T_{tc}$.
- Fuel → Structure (Heat into the structure) gives $G (T - T_s)/(m_s\, c_p(T_s))$ to $\dot T_s$, and Structure → Fuel (Heat out of the fuel) gives $G (T_s - T)/(m\, c_p(T))$ to $\dot T$.

**Parameters**: from Stolte et al. (2021), the benchmark of KRUSTY's critical configurations: `betaEff` β 0.0069 and `generationTime` Λ 5.2 µs, and the fuel's 32.2 kg. Keepin's six groups for fast fission of U-235: yields 0.038, 0.213, 0.188, 0.407, 0.128, 0.026 and decay constants 0.0127, 0.0317, 0.115, 0.311, 1.40, 3.87 s⁻¹. `insertion` 0.157, the 15.7 cents the measured period gives. The specific heat of U-10Mo from Burkes, Mickum and Wachs (2010), their eq. 1: 137, 0.0512 and 1.99e-5 in J/(kg K), which gives 6.1 kJ/K for the fuel at 800 °C (the system-test paper says 6.0). `fuelFraction` 0.968: 94 % of the fission energy is deposited in the fuel (the system-test paper), and decay heat adds about 3 %. `lossCoefficient` 0.167 W/K, about 30 W near 200 °C (the warm-critical paper), `surroundings` 292.15 K, and `timeConstant` 60 s for the thermocouple. Ours: `structureMass` 6.118 kg (19 % of the fuel's 32.2 kg) and `conductance` 1.935 W/K (the structure follows the fuel in 450 s at 100 °C), and `feedbackLinear` −0.00123636 and `feedbackQuadratic` −1.0915e-6 (in dollars per K and per K²) from `referenceTemperature` 292.15 K, both below.

## Expected behaviour

The power rises on a 51.5 s period (the measured 51.1 s) from 0.0098 W and passes 1 kW 10 minutes in, with the fuel still at 31 °C. The power peaks at 3.82 kW at 12.53 min (the measured 3.77 kW, 0.1 min earlier), when the fuel, near 110 °C, has taken back 12.4 of the 15.7 cents, and falls to 100 W by 21 minutes and a fraction of a watt by the end. The fuel peaks at 223.1 °C 20 minutes in, the thermocouple 0.6 °C below it a minute and a half later, against the measured 218 °C at 23 minutes (the paper's text says 220 °C); then both cool slowly, the fuel to 211 °C by the end (the measured 212 °C), as the structure, still warming, takes its heat and the room 30 W. Fuel and thermocouple are so close at the peak because the fuel's temperature changes slowly by then, far slower than the thermocouple's 60 s lag.

The peak power is set by the feedback and by how fast the fuel itself heats; the temperature after it, by the structure too. Heat the structure as one lump with the fuel and the model peaks at 4.43 kW and 237 °C; leave it out and the model peaks at 3.72 kW and 236 °C. The structure's mass sets the temperature, and how slowly it takes its heat lets the power peak almost as if it were not there. Run with the paper's own feedback for the fuel, digitised from the system-test paper's figure 14 and fitted the same way ($a_1$ −0.0013714, $a_2$ −3.046e-7), the model peaks at 3.61 kW and 220 °C, closer to the measurement than with ours; the Los Alamos model, which treats the clamps and heat pipes separately, came within 1 °C of it.

Set `Reactivity inserted (dollars)` higher to see a bigger burst: the 30-cent and 60-cent runs of the warm-critical paper peaked at higher power and, by the 60-cent run, 467 °C, where the vacuum can and reflector, which this model leaves out, warm too and push back over hours.

## Simplifications

- **The feedback is ours.** We built a simple model of the core in OpenMC 0.16 with ENDF/B-VIII.0 data: the fuel annulus, the BeO plugs above and below it, the radial BeO reflector and the steel shield, with the dimensions and masses of Stolte et al., and no vacuum can, clamps, heat pipes or air. We heated the fuel to 293, 400, 500, 600, 800, 1000 and 1200 K, letting it expand by the thermal expansion of Burkes, Mickum and Wachs (their eq. 2, the mean coefficient from room temperature) and broadening its cross-sections, and ran 300,000 neutrons for each of 100 active batches at each, about ±15 pcm. A quadratic that is zero at room temperature, fitted to the seven points by Konjugate's own fitter and weighted by their noise, gives `feedbackLinear` and `feedbackQuadratic`: −0.13 cents per K at 300 K, rising to −0.23 cents per K at 800 K, and 1.63 dollars from room temperature to 800 °C (the system-test paper gives 0.2 cents per °C at 800 °C and 1.42 dollars). The quadratic does not follow the points closely: OpenMC's feedback changes little from 293 to 400 K and then falls faster, and the quadratic is 0.05 dollars too strong at 400 and 500 K, more than twice the noise, and a little too weak at 800 and 1000 K. Expansion is almost all of it: at 600 K, expansion alone gives −0.43 dollars and the Doppler broadening alone +0.02 dollars, nothing within the noise, as one expects of a fast reactor.
- **How the fuel expands matters as much as anything.** We let the fuel grow upwards from its base. Let it grow downwards from its top instead and the feedback is 18–31 % weaker, and the model peaks at 280 °C; raise the radial reflector by 2 cm, flush with the top of the fuel, and the feedback is 17 % stronger and the model peaks at 197 °C. The real fuel is held by clamps and sits on a support, and neither choice is exactly it; the measured 218 °C lies inside this range and our choice lands 5 °C above it, and the range, about 80 °C wide, is the honest measure of what a model this simple can say.
- **The structure comes from the measurement.** The measured power, integrated over the burst, puts about 1090 kJ into the core, which would heat the bare fuel to about 250 °C, not 218 °C, so about 19 % more mass than the fuel's (its clamps and the heat pipes' walls) heats with it. We give it the fuel's specific heat and let it take heat from the fuel through a conductance, set so that it follows the fuel in 450 s. That time is chosen, not calculated: from 300 to 600 s the model is 0.08–0.10 kW from the measured power over the burst and 7–8 °C from the thermocouple over the whole run, root mean square, and 450 s is the middle. Heated as one lump with the fuel, the structure slows the fuel's heating during the burst, the feedback comes late, and the model peaks 17 % above the measured power.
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
