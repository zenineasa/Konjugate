<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->
# Konjugate's SSP exports through Scilab/Xcos

Scilab 2027.0.0 (Dassault Systèmes; CeCILL, free and open source) is listed by the SSP project as importing and exporting SSP 2.0, and Xcos saves its own diagrams as SSP packages. It is only run here, never shipped, by `npm run test:sspScilab` (tests/engine/sspScilab.mjs) with `KONJUGATE_SCILAB` naming its command line. Nothing of Scilab is kept in this folder.

Downloads used (22 December 2026), from https://www.scilab.org/download/2027.0.0/: `scilab-2027.0.0-arm64.dmg` (476 192 491 bytes, SHA-256 f36fb9101644979ad423e56948f75dd93e215a2c9d10d26087f1ba322e2dd391; the app signed "Developer ID Application: Dassault Systemes SE (AYR48YN343)" and notarized) and `scilab-2027.0.0.bin.x64.exe` (SHA-256 08547daa285c2f129b0da8d4beaa8952d308e1314f2b95fc61d27fdad08a12af; Authenticode signed by DASSAULT SYSTEMES SE). Scilab publishes no checksums for them.

## What the check does

For each SSP tests/sspToolCases.mjs exports (OMSimulator's cases: the FMI examples as a part Konjugate builds, each example FMU beside a Konjugate part, the PID controller, in kelvin, a nested system, components as their own FMUs, the project included, and the hand-written systems), Scilab opens it with `scicosDiagramToScilab` (as Xcos opens a file), says what it sees (its FMU blocks with their files and port labels, its SSP connector blocks, its links) and saves it back as SSP; Konjugate then opens what Scilab saved and runs it with the exported settings, beside its own run of the export. On macOS on 22 December 2026: 33 exports, 24 read and saved back by Scilab, all 24 opened by Konjugate and run again bit for bit but one (below). In every file Scilab read, it saw exactly the components, system connectors and connections Konjugate wrote. On Windows x64 the same day: the same 24 read and saved back with the same differences, and the 11 whose FMUs all carry a Windows binary run again by Konjugate (the shipped example FMUs are built for Apple silicon only).

## What Scilab does differently

Reading:

- It refuses a file holding an element its SSP reader does not know, printing `Unknown "<element>" element name on namespace …` and `scicosDiagramToScilab: Unable to load file`: `ssc:LinearTransformation` (so every SSP 1.0 export with a unit conversion, which Konjugate writes as one, and any transformation), `ssc:IntegerMappingTransformation`, `ssc:EnumerationMappingTransformation`, `ssd:SignalDictionaryReference` and `ssd:Enumerations`. Each of these files is valid against the official SSP schema.

Saving:

- It writes no `DefaultExperiment` (its diagram keeps the stop time, but it is not written back).
- It keeps other tools' annotations, Konjugate's included, but moves the `com.konjugate` annotation that sat in the `DefaultExperiment` (`kj:Run`, the step and output interval) to the root of the file, so the run's settings are lost with the experiment.
- It turns a component's parameter connector into an input: its FMU block has inputs and outputs only.
- It does not keep the parameter set's values: the system's `ParameterBindings` come back with an empty `ParameterSet`. With the gains' values gone, "Chained gains as their own FMUs" runs with the Gain FMU's own start values, so it differs from Konjugate's run (GainB.y). This is the one case whose rerun is not bit for bit.
- It writes no element geometry, and a geometry for every connector (drawing only); Konjugate does not keep a system connector's geometry, and says so on opening.
- Its own annotations (`org.scilab.xcos.ssp`) hold several elements, where the SSP schema allows one in an `ssc:Annotation`, so a file Scilab saves is not valid against the official schema; without them it is. It writes `ssc:Real` in an SSP 2.0 file, which the 2.0.1 schema still accepts.

Running (not part of the check):

- Scilab runs FMUs only on Windows and Linux on x86-64 (`loadFMU`: "FMU not supported" elsewhere), so on macOS a diagram with FMU blocks simulates nothing.
- On Windows x64, its SSP import leaves each FMU block unfinished (no simulation function until Xcos re-evaluates it), marks every FMU block "cs 2.0", so an FMI 3.0 FMU refuses to load ("fmuImpl "cs 2.0" must be in the set {"me 3.0", "cs 3.0"}"), and the parameter connectors it turned into inputs are left unconnected, so the blocks are ignored ("Block is ignored because of undefined input(s)"). A run of Konjugate's exports in Scilab was therefore not compared.

## easySSP's file in Scilab's tests

Scilab's tests hold an SSP 2.0 file written by easySSP (`modules/scicos/tests/nonreg_tests/issue_17575.ssp`, generationTool "orchideo | easySSP (eXXcellent solutions GmbH)"): one component without an implementation, written with `type=""` and `source=""`. Konjugate opens it with the component as a placeholder (an empty source in SSP 2.0 is read as abstract); the check opens it from the Scilab it runs, and it is not copied here.
