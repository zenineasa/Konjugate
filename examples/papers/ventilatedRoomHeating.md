<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Ventilated Room Heating

## Overview

A room 2.44 m on each side, after section 4.2 of Zuo, Wetter, Tian, Li, Jin and Chen (2016): air at 22.2 °C blows in through a slot under the ceiling of one wall and leaves through a slot along the floor of the opposite wall, and a PI controller adds heat to the air to hold the room at 30 °C. The model holds two rooms side by side, each under its own copy of the same controller. The first is the well-mixed room of building simulation, one air temperature for the whole room, with the numbers of the paper's own standalone room. The second is the room computed by OpenFOAM, its air flow and temperature in 57,996 cells, as a node of the OpenFOAM suite. The well-mixed room needs 614 W to stay at 30 °C. The OpenFOAM room needs 314 W, about half: the heated box on its floor, which the well-mixed room leaves out as the paper's does, gives it about 100 W, its ceiling and walls take less heat than one temperature for all its air makes them take, and the air leaving at the floor is cooler than the room's average and carries less heat away. Its occupied zone, below 1.22 m, is cooler than its average too. Konjugate ran the OpenFOAM room at four heat inputs and fitted equations to where it settled; the example runs the equations, so it runs anywhere, the web edition included, with or without the OpenFOAM suite. With the suite and OpenFOAM on the desktop, the OpenFOAM node runs OpenFOAM itself.

## Model structure

- **Well-mixed room:** one node with one state, the air's temperature `temperature`, starting at 295.35 K (22.2 °C), the inlet's temperature. Its own part is the heat the air flow carries in and out and the heat its ceiling, floor and walls exchange with it.
- **OpenFOAM room:** one node run by the OpenFOAM suite's node program, with the case of the suite's sample Ventilated room, paper's flow. It reads `heating`, the heat added evenly to the air in all its cells, in watts, and sets three states: `roomTemperature`, the average temperature of the room's air, `occupiedTemperature`, the average below the top of the box on the floor at 1.22 m, and `outletTemperature`, the average over the outlet. The node is in use as its fitted version: an equation of `heating` for each output, fitted to four runs of the case, which the node keeps with the equations. The equations run, and neither the suite nor OpenFOAM is loaded or needed.
- **Heating:** one node with one state, `heating`, the heat the OpenFOAM room is given, set by its controller.
- **Two PI controllers,** one for each room, each of four nodes: Error (the set point less the room's temperature), Integral (the error's integral), Demand (the proportional and integral actions added) and Heater (the demand held between 0 and the heater's limit). Each controller's Heater heats its room through a relationship called Heating.
- **Shared parameters:** every constant in one place in the Parameters table. `Set point`, `Controller gain` and `Integral time` are **Live**, so in the desktop app they can be changed while the run goes, for both rooms at once.
- **Run configuration "Heating, 800 s":** a step and a sample every 6 s, for 800 s. Units are SI throughout.

## Equations

### The governing equations

The well-mixed room, of volume $V$, with air of density $\rho$ and specific heat $c_p$ flowing in at $F$ and temperature $T_{in}$, the heat $Q$ added, and its ceiling, floor and walls at fixed temperatures exchanging heat with it through a coefficient $h$:

$$\rho\, c_p V \frac{dT}{dt} = Q + \rho\, c_p F (T_{in} - T) + h \left(A_c (T_c - T) + A_f (T_f - T) + A_w (T_w - T)\right)$$

The OpenFOAM room's fitted version: the candidates Konjugate's fit preselected, each a polynomial of the heat, the heat scaled to run from −1 to 1 over the range fitted, 0 to 596 W:

$$T_{room} = 302.975 + 2.8198\, u, \qquad T_{occupied} = 302.830 + 2.6242\, u - 0.15315\, u^2, \qquad T_{outlet} = 302.078 + 2.2268\, u, \qquad u = \frac{Q}{298.11\ \mathrm{W}} - 1$$

Each controller, with the error $e$ and its integral $I$:

$$e = T_{set} - T, \qquad \frac{dI}{dt} = e + \frac{Q - u_d}{K_p}, \qquad u_d = K_p \left(e + \frac{I}{T_i}\right), \qquad Q = \min(\max(u_d, 0), Q_{max})$$

The second term of $dI/dt$ stops the integral from winding up while the heater is held at 0 or at its limit; it is zero otherwise.

### As edge and source-term contributions

- The well-mixed room's own source term gives $\left(\rho\, c_p F (T_{in} - T) + h \sum A_i (T_i - T)\right)/(\rho\, c_p V)$ to $\dot T$.
- Heater → Well-mixed room (Heating) gives $Q/(\rho\, c_p V)$ to $\dot T$.
- Heater → Heating (Heating) sets the OpenFOAM room's heat input to $Q$.
- The OpenFOAM node's fitted version sets $T_{room}$, $T_{occupied}$ and $T_{outlet}$ from it at every step.
- In each controller: Room → Error (Error) sets $e$, Error → Integral (Integrating) gives $e$ to $\dot I$, Demand → Integral (Anti-windup) gives $(Q - u_d)/K_p$ to it, Error → Demand (Proportional) and Integral → Demand (Integral action) set $u_d$, and Demand → Heater (Limit) sets $Q$.

**Parameters**: from Zuo et al. (2016): the room's 2.44 m sides, $V$ 14.53 m³; the inlet at 22.2 °C, 0.03 m high along the 2.44 m wall at 0.455 m/s, $F$ 0.0333 m³/s; the ceiling at 25.8 °C, the floor at 26.9 °C and the walls at 27.4 °C; $h$ 3 W/(m² K), which their heat flows at 30 °C give (below); and the set point $T_{set}$ 30 °C. $A_c$ 5.954 m², $A_f$ 4.465 m² (the floor less the box's footprint, 1.22 m square) and $A_w$ 23.55 m² (the walls less the two slots). $\rho$ 1.2 kg/m³ and $c_p$ 1006 J/(kg K). Ours: the controller's gain $K_p$ 50 W/K and integral time $T_i$ 60 s, which the paper does not give, and the heater's limit $Q_{max}$ 4 kW, which the paper's figure 14b suggests; the fitted version's coefficients, from runs of the OpenFOAM room below.

## Expected behaviour

The well-mixed room starts at the inlet's 22.2 °C with its heater at 390 W, warms on a time constant of about two minutes, reaches 30 °C at 312 s and peaks at 30.39 °C at 462 s, its heater at most 735 W, and settles at 30.08 °C on 614 W by 800 s. Without heat it would settle at 25.7 °C, the paper's 25.7 °C for its standalone room. At 30 °C its east wall takes 45 W from the air and its floor 42 W, the paper's 45 W and 42 W (its figure 14d), and the outflowing air 314 W.

The OpenFOAM room's fitted version is where the room settles for a heat input, so it answers within a window, without the minutes the air takes to warm: given the controller's first 390 W it is at 30.69 °C at once, the controller cuts back, and it swings above and below 30 °C for half a minute before the integral takes it up steadily. It is within 0.1 °C of 30 °C from 534 s and ends at 29.98 °C on 314 W, its occupied zone at 29.82 °C and its outlet at 29.05 °C. Without heat it settles at 26.9 °C, against the 26.8 °C of the paper's coupled simulation.

So the same room, held at the same temperature by the same controller, takes about half the heat once its air is not assumed mixed. Of the well-mixed room's 614 W, the outflowing air carries 314 W and its ceiling, floor and walls take 300 W. In the OpenFOAM room run live, from 600 to 800 s, the box gives 100 W, the ceiling, floor and walls take 141 W, and the air leaves at 29.1 °C and carries 278 W, while the room, still cooling from above 30 °C, gives up about 40 W of the heat its air holds.

Set `Controller gain` higher and both rooms answer faster, the OpenFOAM room's swings growing. Above about 105 W/K, the inverse of how much its fitted version warms for each watt, it would swing more each window instead of less; the gain's control stops at 90 W/K. Set `Set point` between 20 and 35 °C to hold another temperature: below the 25.7 °C and 26.9 °C each room settles at unheated, its heater stays off.

## Running OpenFOAM live

The OpenFOAM room can run OpenFOAM itself instead of its fitted version, on the desktop:

1. Install OpenFOAM (v2512 from openfoam.com is what the suite was checked with) and the OpenFOAM suite from Extensions.
2. Save the example as a project, and put the suite's sample folder Ventilated room, paper's flow (`samples/ventilatedRoomPaper` in the suite) beside it, named `ventilatedRoomPaper`; or choose that folder as the node's case.
3. On the OpenFOAM room's card, choose Live.

Each window of 6 s is 60 of the case's time steps of 0.1 s. On four cores of a 2019 laptop each window took about 36 s, so the 800 s took 82 minutes. Run live, the room warms over minutes, as the fitted version cannot: it reaches 30 °C at 210 s, overshoots to 31.2 °C at 366 s, since its air is still warming when the controller cuts back, and is at 29.98 °C at 800 s on 280 W, its occupied zone at 29.68 °C, still settling, its heat rising again as the heat of its overshoot runs out. Refit… on the card runs the room again at heat inputs it chooses and fits it again, and Compare live and fitted… shows what the fitted version changes.

## Simplifications

- **The control is ours.** Zuo et al. connect a PI controller to the heat added to the room's air, as here, but do not give its gains. Ours are modest because the fitted room has no heat capacity: it is where the room settles for a heat input, so a gain above about 105 W/K would overcorrect every window. With 50 W/K and 60 s the well-mixed room takes five minutes to reach 30 °C, where the paper's takes less than one; the heat each room settles at does not depend on the gains.
- **The fitted version is where the room settles.** Konjugate's Make a fitted version… ran the OpenFOAM room at 0, 56, 394 and 596 W, each held for 960 s, about six of the room's time constants, and took each output's average over the last 120 s, since the temperatures of a heated room flicker by up to a kelvin when it has settled. The room's temperature follows a straight line through the four runs within 0.22 °C, the occupied zone's a quadratic within 0.04 °C. At 30 °C the straight line is about 0.1 °C below the runs, so the fitted room takes about 10 W more than they would. The fitted version leaves out how the room gets there: with OpenFOAM live, the room warms over minutes and overshoots (above).
- **Two rooms, one paper.** The paper gives the room's air flow as 0.455 m/s through the inlet, a third of the 1.37 m/s of the experiment of Wang and Chen (2009) it is modelled on. We use the paper's 0.455 m/s. The suite's sample Ventilated room, at the experiment's 1.37 m/s, comes within 0.4 °C and 0.05 m/s of Wang and Chen's measurements.
- **The paper's heated room does not add up.** The paper's standalone room, at 30 °C, loses 45 W through its east wall and 42 W through its floor (its figure 14d), which with the walls' temperatures gives $h$ 3 W/(m² K), and with the paper's air flow, 614 W in all, as in our well-mixed room. Its figure 14b shows about 1.0 kW, which would need an air flow of 0.074 m³/s, more than twice the paper's. Its coupled room at 30 °C takes 1.8 kW, 3.2 °C above its unheated 26.8 °C, about 560 W for each degree, where our OpenFOAM room takes about 105 W for each. We do not know where the difference comes from.
- **The box is left out of the well-mixed room.** The paper's standalone room leaves out the heated box on the floor, and so does ours. The OpenFOAM room has it, at 36.7 °C, and it gives the room about 100 W at 30 °C.
- **Heat added evenly to the air.** The heat goes into every cell of the OpenFOAM room in proportion to its volume, as the paper's coupled model adds it, not from a heater at one place.
- **The walls are held at fixed temperatures.** Their temperatures are the experiment's, and they do not warm as the air does. The OpenFOAM room's turbulence is the RNG k-epsilon model with wall functions; the paper's coupled room is computed by a fast fluid dynamics model, laminar, on 20 by 20 by 20 cells.

## Sources

- W. Zuo, M. Wetter, W. Tian, D. Li, M. Jin, Q. Chen (2016), [Coupling indoor airflow, HVAC, control and building envelope heat transfer in the Modelica Buildings library](https://doi.org/10.1080/19401493.2015.1062557), Journal of Building Performance Simulation 9(4), 366–381: the room, its standalone and coupled models, its temperatures and heat flows unheated and held at 30 °C (section 4), and the PI control of its heat.
- M. Wang, Q. Chen (2009), [Assessment of various turbulence models for transitional flows in an enclosed environment (RP-1271)](https://doi.org/10.1080/10789669.2009.10390881), HVAC&R Research 15(6), 1099–1119: the experiment the room is modelled on, its measured air flow and temperatures.
- H. G. Weller, G. Tabor, H. Jasak, C. Fureby (1998), [A tensorial approach to computational continuum mechanics using object-oriented techniques](https://doi.org/10.1063/1.168744), Computers in Physics 12(6), 620–631: OpenFOAM, the code of our room.
