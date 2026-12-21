<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->
# SSPs built with OMSimulator

Built on 21 December 2026 with OMSimulator 3.0.0.post198 (generationTool "OMSimulator v3.0.0.post198-gf14b85b-mac", the Python package from PyPI on macOS arm64; the newest release on PyPI at the time, 3.0.0.post254, could not be installed because its macOS nightly binary was missing) by `build.py` in this directory, which also ran each system and wrote `reference.csv` (fixed step 0.1 s, results every 0.1 s, String and Binary signals left out of the results because OMSimulator could not write them).

- `TwoFmus/`: Dahlquist (`Source`) feeding Feedthrough (`Pass`), whose `Float64_continuous_output` is the system's output `y`; a parameter set `resources/TwoFmus.ssv` bound to the system sets `Source.k = 0.5` and `Pass.Float64_fixed_parameter = 3`; stop time 3 s.
- `Nested/`: Dahlquist (`Source`, `k = 2` bound inline) feeding a system `Sub` (connectors `u`, `y` in mm) holding Feedthrough; `Source.x` is in m, so the connection `Source.x → Sub.u` is a unit conversion (factor 1000); stop time 2 s.

The FMUs inside are the tutorial FMUs (examples/tutorialFmus), listed in `fmus.json` with their SHA-256 and put back by tests/sspFixtures.mjs; the SSDs and the parameter set are as OMSimulator wrote them. The FMUs are the Modelica Association's Reference FMUs (BSD-2-Clause, see examples/tutorialFmus); OMSimulator is OSMC-PL/GPL software that was only used to write these files.

What these files show about OMSimulator 3.0:

- It writes `version="2.0"` SSDs, and writes an empty `startElement=""` / `endElement=""` for a system's own connector where SSP leaves the attribute out; Konjugate reads an empty name as left out.
- It writes every connector of an FMU, String and Binary ones included, and an `Enumerations` element the system does not use.
- Its results have two rows at each time after the first: values before the connections were updated, then after. The last row at a time is the one to compare. Within a step it passes `Source.x` to `Pass` at once (it runs the FMUs in the order their connections give), where Konjugate passes it one step later (FMU nodes exchange their values between steps), so `Pass` and `y` in Konjugate at time t equal OMSimulator's at t − 0.1 s.
- In `Nested`, it did not apply the m → mm conversion and left the top-level `y` at 0 throughout (`reference.csv`): a nested system's output connected to the parent's was not carried out. Konjugate does not yet import nested systems or unit conversions (stage 2 of docs/proposals/ssp.md), so the file is read and its import report checked, but no run is compared with it.
