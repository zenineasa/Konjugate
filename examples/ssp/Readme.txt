TwoFmus.ssp is a system of two FMUs written by another tool, OMSimulator 3.0 (OpenModelica's SSP tool), shipped for the tutorial
"Bring a system of FMUs from another tool, and send yours back", which opens it, changes a value and exports it again as SSP.

Its system, TwoFmus, connects Dahlquist (named Source) to Feedthrough (named Pass); a parameter set bound to the system sets
Source.k = 0.5 and Pass.Float64_fixed_parameter = 3; it runs for 3 s. Its SystemStructure.ssd and resources/TwoFmus.ssv are as
OMSimulator wrote them (tests/fixtures/ssp/omsimulator/TwoFmus, where build.py made them and reference.csv holds OMSimulator's run).
OMSimulator was only used to write these files; none of it is shipped.

The two FMUs inside are examples/tutorialFmus/Dahlquist.fmu and Feedthrough.fmu, byte for byte: FMI 3.0 Co-Simulation FMUs from
the FMI standard's Reference FMUs, release 0.0.42 (https://github.com/modelica/Reference-FMUs), 2-Clause BSD
(examples/tutorialFmus/LICENSE.txt). They carry no binary for Intel Macs, but carry their sources, which Konjugate builds on import
there with the person's consent.
