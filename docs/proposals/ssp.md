---
type: Proposal
title: "SSP: systems of FMUs in and out"
description: "Proposed 21 December 2026; stages 0–3 built (the reader and writer, opening an SSP as a project, connection transformations and unit conversions, nested systems and SSP packages, Add › SSP… with canvas drop, placeholders for abstract/Modelica/ME/SE components with Replace with its FMU, signal dictionaries with nested references, and enumerations; stage 4 built: File › Export › SSP… with the 2.0 default and the SSP 1.0 choice, the package as the table below writes it and names and geometry written back as they came, Open it and compare, and both round trips held as tests and run with FMPy; stage 5 built: Components as their own FMUs with the cuts counted and Open it and compare expecting their delays, and Include the Konjugate project with File › Open, the Welcome window and Add › SSP… offering the project or the FMUs): SSP (System Structure and Parameterization, Modelica Association; 2.0 released 20 December 2024, 2.0.1 current since 5 May 2026) imported and exported, both, now that the FMU round trip, root ports, FMI 3.0 export and source builds exist. Import opens an .ssp as a project (or places it as a component): its FMUs as FMU nodes kept in the project, its connections drawn, its system connectors as root ports, its parameter sets as values, unit conversions and linear or mapping transformations on the connection, nested systems as components, abstract components as placeholders to replace, anything it cannot run refused by name in one report. Export writes the project as a system: each FMU node with its own FMU, the rest of the model as one FMU Konjugate builds (so an SSP master stepping like Konjugate gives the same numbers), root ports as system connectors, values as a parameter set, layout as geometry; components as their own FMUs on request. Tested round trip by round trip: Konjugate to SSP to Konjugate bit for bit, and against FMPy and OMSimulator."
tags: [proposals, fmi, fmu, ssp, import, export, components, ports, interoperability]
status: draft
implementation: partial
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# SSP: systems of FMUs in and out

## In short

- **Both directions, in one proposal.** The FMU round trip decided "SSP later, import first, export only if users ask" ([decision 9](fmuImportWorkflow.md#decisions)) when FMU import was new. Since then the round trip, root ports, FMI 3.0 export, source builds and Konjugate's own compiler on every platform have shipped, and SSP 2.0 has been released. Each part of an SSP file now has a home in Konjugate, and export no longer needs anything that does not exist, so both are proposed.
- **Import** opens an `.ssp` as a project, or places it in the open project as a component: FMUs as FMU nodes, connections drawn, system connectors as root ports, parameter sets as values, units converted on the connection, nested systems as components, components without an implementation as placeholders to replace. What cannot run is refused by name, in one report, never skipped silently.
- **Export** writes the project as a system: each FMU node with its own FMU, the rest of the model as **one** FMU Konjugate builds, root ports as the system's connectors, exposed parameters and FMU values as a parameter set, the canvas layout as geometry. Because Konjugate already couples an FMU node one step late (Jacobi), an SSP master stepping the same way gives Konjugate's numbers. Components as their own FMUs are an option, with the extra one-step delays said plainly.
- **A round trip, as a workflow and as the acceptance test.** Both loops are things a person does in the app, with a comparison at the end, and each stage is accepted only when they hold: Konjugate → SSP → Konjugate gives the same results bit for bit, and SSP → Konjugate → SSP gives back the same system (components, connectors, connections, values, units, layout). See "The round trip".
- **Proved by round trips**: Konjugate → SSP → Konjugate bit for bit; Konjugate's SSP run by FMPy and OMSimulator and opened in easySSP; SSPs made by OMSimulator, easySSP and FMPy's example opened in Konjugate.
- **No engine change.** Everything is host-side: the SSP is turned into the FMU nodes, bindings and components the engine already runs, and back.

## What SSP is

An `.ssp` is a ZIP with a `SystemStructure.ssd` at its root (an XML system structure description) and the files it names under `resources/`: FMUs, parameter values (`.ssv`), parameter mappings (`.ssm`), signal dictionaries (`.ssb`) and nested `.ssp` packages. More root `.ssd` files are variants of the same system. Tool data goes under `extra/<reverse domain>/`, documentation under `documentation/` ([SSP 2.0.1, chapters 3 and 5](https://ssp-standard.org/docs/2.0.1/)).

The SSD is a tree of **systems**. A system has **elements** (components, nested systems, signal dictionary references), each with **connectors** (a name, a `kind` and optionally a type, an array dimension and a clock), and **connections** between connectors, each optionally with a transformation (linear factor and offset, or a Boolean, Integer or Enumeration mapping). **Parameter bindings** give values to an element's parameters, inline or from an `.ssv` file, optionally through an `.ssm` mapping that renames them. The file also carries units (with SI base exponents), enumerations, a default experiment (start and stop time only), and the diagram's geometry: element rectangles, connector positions, connection waypoints and notes.

A component's `type` says what it is: an FMU (`application/x-fmu-sharedlibrary`, the default), an SSD or SSP (`application/x-ssp-definition`, `application/x-ssp-package`), or, new in 2.0, a Modelica class (`text/x-modelica; path=…`). A component with no `source` has no implementation yet: an abstract architecture, new in 2.0. `implementation` asks for Co-Simulation, Model Exchange or Scheduled Execution, or `any`.

**What 2.0 added**: FMI 3.0's types (Float32/64, the eight integer types), clocks, arrays (`Dimension`), the connector kinds `local`, `constant` and `structuralParameter`, Scheduled Execution, abstract components, Modelica components, metadata and signatures from the traceability standard, 64-bit enumeration values. 2.0.1 is a maintenance release: clarifications, and the enumeration value space fixed to 64 bits. **Versions**: each XML file says `version="1.0"` or `"2.0"`; 1.0 files stay conforming 2.0 files; the namespaces are `http://ssp-standard.org/SSP1/…` in 2.0.1 (whether 1.0 used the same URIs is to be checked against the 1.0 schemas in stage 0). The standard deliberately says nothing about step sizes or the master algorithm.

**Who reads and writes it**: OMSimulator imports and exports SSP and runs an `.ssp` from its command line ([OpenModelica User's Guide, OMSimulator](https://openmodelica.org/doc/OpenModelicaUsersGuide/latest/omsimulator.html)); FMPy has experimental SSP support with a downloadable example of three FMUs ([FMPy wiki](https://github.com/CATIA-Systems/FMPy/wiki/Simulate-SPPs)); Dymola lists SSP 2.0; easySSP imports and exports 1.0 and 2.0, and has a free edition ([Modelica newsletter 2025-01](https://newsletter.modelica.org/2025-01/index)); Altair Twin Activate imports 1.0. Tools disagree in practice: a Modelica conference paper found some still on pre-1.0 drafts ([Modelica conference paper on SSP in tools](https://ecp.ep.liu.se/index.php/modelica/article/download/982/890/1003)).

## The earlier plan, reviewed

The two places SSP was planned were written while FMU import was being built. What has changed:

| Written then | Now |
| --- | --- |
| "SSP 2.0 aligning with FMI 3.0" ([fmuImportWorkflow.md](fmuImportWorkflow.md#ssp-later)) | SSP 2.0 released 20 December 2024; 2.0.1 since 5 May 2026. |
| Import first, export only if users ask | Export needs nothing new: Konjugate builds FMUs on every platform with its own compiler, and keeps imported FMUs inside the project, so it can write every file an SSP needs. Without export, a project with FMU nodes cannot leave Konjugate at all (FMU export refuses FMU nodes), which SSP is the standard answer to. |
| System connectors "are root ports" ([rootPorts.md](rootPorts.md#ssp-later)) | Root ports are built (eight stages); in ports can carry test signals. The mapping holds. |
| Connections are "what is drawn" | Holds for plain connections. SSP connections can also convert units and transform values, which Konjugate's bindings cannot yet; this proposal adds that (below). |
| Parameter sets "as values and shared parameters" | Holds: an FMU's binding of kind `value`, an instance's parameter value, an exposed shared parameter. |
| Not mentioned | Abstract components (2.0), nested systems and SSP packages, variants, signal dictionaries, Modelica components, geometry, units with SI exponents, FMI 3.0 FMUs (Konjugate imports and exports them). |

The rest of the earlier reasoning stands: SSP maps cleanly onto what the round trip built, and it is the way systems of FMUs move between tools.

## Import

### Entry points

- **File › Open… and the Welcome window's Open** accept `.ssp` (and a bare `.ssd` from a folder with its files beside it): the system becomes a new, unsaved project named after the SSD's `name`. Dropping an `.ssp` on the Welcome window does the same.
- **Add › SSP… and a drop on the canvas** place it in the open project as a component instance: the system becomes a component definition kept in the project, its system connectors the component's ports, so it connects like any component.
- **Variants**: when the package has more than one root `.ssd`, a short list asks which (SystemStructure.ssd first).
- The web edition says SSPs need the desktop app, as it says for FMUs.

### What each part becomes

| SSP | Konjugate |
| --- | --- |
| The top system | The project (Open) or a component definition (Add) |
| System connector, `input` / `output` | A root port, in / out (its state named after the connector) |
| System connector, `parameter`, `calculatedParameter` | An exposed shared parameter, its value from the bindings |
| Component, FMU, Co-Simulation (or `any` with Co-Simulation in the FMU) | An FMU node kept in the project (above 16 MB linked from the library, as today), its inputs and parameters bound, its outputs states |
| Component, nested SSD or SSP | A component definition kept in the project and one instance, recursively |
| Nested `System` element | The same: a component definition and one instance |
| Component with no `source` (abstract) | A placeholder component: its connectors as ports, out ports held at their start value (0 if none), a note on the card saying it has no implementation, and **Replace with its FMU** ([fmuReplacement](../../src/fmuReplacement.mjs)) to drop one in when it exists |
| Connection output → input | A binding of the input to the output's state, or a setting edge onto a port's state, exactly as Connect to… makes them |
| Connection with a `LinearTransformation` | The same binding, with `transform: { factor, offset }` |
| Connection between connectors with different units | The conversion from the units' SI exponents (`factor`, `offset`), folded into the same `transform`, unless `suppressUnitConversion` |
| Boolean / Integer / Enumeration mapping | `transform: { map: [[source, target], …] }` |
| Parameter binding (inline or `.ssv`, through an `.ssm` or not) | Values: an FMU's binding of kind `value`, an instance's parameter value, an exposed parameter's value, with SSP's priority rules (later bindings win at one level, outer levels win over inner) |
| Units (`ssc:Unit` with `BaseUnit`) | The connector's unit string, kept; the exponents used for conversions and for matching units Konjugate's catalogue knows by another name |
| `DefaultExperiment` | The run's start and stop time |
| Element and connector geometry | Node and instance positions (millimetres to the canvas; SSP draws y upwards, as the canvas does, so nothing is flipped), terminal positions |
| Connection waypoints, notes, icons | Not kept; listed in the report (the canvas draws its own connections and has no notes) |
| Annotations and `extra/` | Ignored, except Konjugate's own (Export, below) |

Connector names are matched to FMU variable names, and to the binding keys Konjugate derives from them, through the FMU's model description, as the round trip already does.

### What is refused, by name

One report after the import, listing each thing not brought in and why: a Modelica component ("Konjugate cannot run Modelica source; export it as an FMU and replace the placeholder"), which becomes a placeholder with its connectors; an FMU that has only Model Exchange or that is asked for Model Exchange or Scheduled Execution (placeholder, as above); FMI 1.0 FMUs; connectors of type String, Binary or Clock, or arrays, and the connections that use them (as FMU import already lists `notExposed` variables); clocked connections; two connections into one input (SSP forbids it); a `source` that is absolute or climbs out with `..` (SSP requires only relative ones, and Konjugate does not follow others out of the package); a pre-1.0 draft file. Everything else in the system still comes in, so a partly supported SSP is a starting point, not a dead end.

### Signal dictionaries

A signal dictionary is a named bus: connectors of `SignalDictionaryReference` elements connect to its entries by name. On import each entry becomes a state in the system that owns the dictionary, the references' connections bind to it, and the dictionary's name is kept on those states for export. Its own stage (below), after the common cases.

## Export

### Entry point and choices

**File › Export › SSP…**, beside FMU export, with the same dialog's choices that apply (FMI 2.0 or 3.0 for the FMUs Konjugate builds; this computer or every platform) and two of its own:

- **Components as their own FMUs** (off): each component definition built as its own FMU, its instances components that share the file. Off, the whole Konjugate part of the model is one FMU.
- **Include the Konjugate project** (off): the `.kjt` under `extra/com.konjugate/`, so Konjugate opening the SSP offers the editable project instead of the FMUs. Off by default, as the model is the author's to share, like the FMU export's sources folder.

As built (stage 5):

- **Components as their own FMUs.** Each component definition without FMU nodes (a definition with FMU nodes stays a nested system, a placeholder stays abstract) is built from its own document as `resources/<Component>.fmu`, named as the part Konjugate builds is (one word, numbered against the other components and FMU files); identical definitions share one file however many instances use them. The FMU's inputs and outputs are the component's ports (an in port set from outside, an out port read outside, and the inside states an FMU node binding reads), its parameters every offered parameter, each instance's values written in the parameter set (a value bound to a shared parameter as a parameter connection, a scheduled one refused by name). A cut is a connection at a component's port, unless its other end is an FMU node (already coupled one step late) or it carries a parameter's value; the dialog counts them, and **Open it and compare** says how many one-step delays were added and that differences of that order are expected (a state inside a component is compared by its port name when the FMU shows it so). The test reference is Konjugate's own run of the original with each instance replaced by an FMU node of its component's FMU (Replace with its FMU), which places the same delays: bit for bit.
- **Include the Konjugate project.** `extra/com.konjugate/project.kjt` (its original file name kept in the record) is the project as Save writes it without its FMU attachments (the package's `resources/` already holds every FMU it names: opening it installs them from there by SHA-256), encrypted with the same password when the project is, beside `project.json`, a record of the Konjugate version, the project's requirements, whether it is encrypted, and the SHA-256 of every file of the system (the root `.ssd` files and `resources/`; `documentation/` and `extra/` are not the system). Opening such an SSP (File › Open…, the Welcome window, a drop on it) asks, in one dialog naming both files, **Open the project** (editable, as exported, focused) or **Open the FMUs** (the system as other tools run it); Add › SSP… and a canvas drop ask **Add the project's model** (placed as a component, its ports those of the project's root ports) or **Add the FMUs**. A project needing what this Konjugate does not know (a requirement it lacks, or a newer record) is not offered: the button is off and the dialog names the requirement and the version that wrote it, as opening such a project file does. A system another tool changed since the export (a file changed, missing or added against the record) still offers the project, but the dialog names the files, says the project may no longer be this system and recommends (and focuses) the FMUs. Open it and compare always opens the FMUs.

### What the package holds

| Konjugate | SSP |
| --- | --- |
| The project | The top system, named after the project; `SystemStructure.ssd` |
| Each enabled FMU node | A component whose `source` is the FMU, as it came, in `resources/` (once per FMU, however many nodes use it); its bound values in the parameter set |
| Everything else (states, relationships, programs, components without FMU nodes unless exported separately) | One component, `resources/<Part>.fmu`, its name (and the FMU's modelIdentifier) the project's as one word without spaces ("Heated room PID" → `HeatedRoomPid`, numbered if a component beside it has it: OMSimulator cannot run a component whose name has a space), built by FMU export with root-port semantics: its outputs are the states FMU nodes read and the project's out ports; its inputs are the FMU outputs it reads and the project's in ports. Left out when there is nothing else. |
| A component definition that contains FMU nodes (an imported nested system, say) | A nested `System` with its FMU nodes as components, recursively: FMU export refuses FMU nodes, and the structure is what the round trip must give back. When `sspOrigin` names a package (`.ssp`/`.ssd`) whose original archive is **not** kept in the project, export always writes the definition's contents as an inline nested `System` (self-contained, never a dangling `source` reference) so the round trip preserves structure and simulation results; `sspOrigin.fileName`, `sspOrigin.sha256` and `sspOrigin.variant` identify the source package when a matching file is supplied or kept later, in which case export can emit the package verbatim under `resources/<fileName>` (with `#<variant>` if set). |
| A placeholder component | A component with no `source` (abstract), its ports as connectors; it keeps the 1.0 choice off, as 1.0 has no abstract components |
| A component definition (with Components as their own FMUs) | `resources/<Component>.fmu`, built from the component's own document, its ports the FMU's inputs and outputs; each instance a component with its parameter values |
| A binding, a setting edge, a port wiring | A connection; a binding's `transform` as its transformation |
| Root ports | System connectors, `input` / `output` |
| Exposed shared parameters | System connectors of kind `parameter`, values in `resources/<Project>.ssv` |
| FMU binding values, instance parameter values | `resources/<Project>.ssv`, bound to each component by hierarchical name |
| Units | `ssc:Unit` entries with SI base exponents from Konjugate's unit catalogue (a unit it cannot parse is written by name only, and the dialog says which) |
| Run start and stop | `DefaultExperiment` |
| Node and instance positions | Element geometry; terminal positions as connector geometry |

### Same numbers as Konjugate

Konjugate couples an FMU node by Jacobi: every FMU input reads the start-of-step snapshot, so an FMU's output reaches its reader one step later ([fmuImportWorkflow.md](fmuImportWorkflow.md#proposed-several-fmus), "Proposed: several FMUs"). Cutting the model only at FMU nodes, which the one-FMU default does, puts the SSP's connections exactly where Konjugate's one-step delays already are, so an SSP master stepping by Jacobi at Konjugate's communication step reproduces Konjugate's run. Components as their own FMUs add a cut, and so a one-step delay, at every component port: the dialog says so, with the number of cuts. The step is not part of SSP: the FMUs Konjugate builds carry it (FMI 3.0 `fixedInternalStepSize`, FMI 2.0 Konjugate's annotation, as FMU export does today), and the export's Readme states it.

### Which SSP version

Written to SSP 2.0.1, the current specification, as `version="2.0"` (a patch release has no version of its own in the file). **Save as SSP 1.0, for older tools** is a choice in the dialog, for tools that read only 1.0 (OMSimulator, Twin Activate, FMPy's experimental support and most others today): it writes `version="1.0"`, builds the Konjugate part's FMU as FMI 2.0, and writes each unit conversion on a connection as an explicit `LinearTransformation` (factor and offset from the units) with `suppressUnitConversion="true"`: SSP only says a tool "can" convert units, and OMSimulator and FMPy do not, while every tool applies an explicit transformation (2.0 keeps the conversion to the units, which the round trip gives back as it came). It is offered only when the project fits in 1.0 (FMI 2.0 FMUs, connectors of the types 1.0's schema has, read with FMI 2.0's sizes: 2.0's Float64 as Real and Int32 as Integer, Boolean, String, Enumeration and Binary, but not Float32 or another integer size; no abstract components, no arrays); otherwise it is shown off, with what needs 2.0 named (for example "Controller.fmu is FMI 3.0"). Konjugate's own FMU follows the dialog's FMI choice under 2.0.

## The round trip

The round trip is the point of this work: it is how a person (and the tests) see that nothing is lost on the way out or back in. Two loops, both in the app.

### Konjugate → SSP → Konjugate: same results

After **File › Export › SSP…** the export's result offers **Open it and compare**, as the FMU export's Try it as a node and Compare with original do for one FMU ([fmuImportWorkflow.md](fmuImportWorkflow.md#proposed-export-and-closing-the-loop)): the exported `.ssp` is opened as a new project, both are run with the same settings, and the comparison ([fmuComparison](../../src/fmuComparison.mjs)) matches the original's states to the imported system's by name and says the largest difference. With the default (one FMU for the Konjugate part) it is expected to be zero, bit for bit, and the comparison says so in those words; with Components as their own FMUs it says how many one-step delays were added and that differences of that order are expected. A difference where none is expected is a bug, and the comparison names the first state and time it appears at.

### SSP → Konjugate → SSP: the same system back

An SSP opened from another tool and exported again gives back the same system: the same components with the same FMUs (the files byte for byte), the same connector names and kinds, the same connections and transformations, the same parameter values with their units, the same nesting, and the layout. For that, import keeps what export needs and Konjugate would otherwise lose:

- **Names as they were**: the system's, each component's, each system connector's (Konjugate's node, instance and root-port names are the SSP names; a name Konjugate must change to be unique is recorded with the original).
- **Nesting**: a nested system stays a component definition and comes back a nested system (above), never flattened into the Konjugate part.
- **Placeholders** come back as abstract components; transformations and unit conversions as transformations (a conversion import worked out from units is written back as the units, not as a factor, so the file says what the author said).
- **Parameter values** come back with the same values and units; they are written as one parameter set per system, which is the same meaning as the original's `.ssv` and `.ssm` files, not the same files.

What does not come back, said in the export's result and listed by the import's report beforehand: what the import refused (the report is kept with the project until the next export), connection waypoints, notes and icons, variants other than the one opened, unknown annotations and `extra/` contents from other tools. The round trip promises the same system and the same results, not the same bytes.

### Checked both ways

A test for each loop runs in each stage that touches import or export (Tests, below), and the two loops together are the tutorial: bring in a system of FMUs from another tool, change a value, export it back, and open it in that tool.

## The file

One new optional field: a binding's `transform`, `{ factor, offset }` or `{ map: [[from, to], …] }`. It changes numbers, so a project using one says `"bindingTransforms"` in `requires`, and an older Konjugate refuses it by name. The transform is applied in the C++ the FMU resolver already generates for each FMU node (the input is set to `factor · value + offset`, or the mapped value), so the engine is unchanged. The assistant and the MCP server label the field as one they read and leave ([assistantDriftCheck.md](assistantDriftCheck.md)).

Nothing else is new: placeholders are ordinary components, imported FMUs ordinary FMU nodes, nested systems ordinary component definitions. A project with no SSP in its history is byte-identical.

## Engine impact

None. Import produces FMU nodes, bindings, components and root ports; export uses FMU export. The transform lives in generated FMU-node glue.

## Tests

Each stage's brief requires round-trip tests, not only unit tests:

- **Konjugate → SSP → Konjugate**: the shipped FMI examples and the PID controller example exported as SSP and imported again, run, results compared bit for bit with the original; with Components as their own FMUs, compared against a run with the same delays. The same through the app, as an interaction scenario: export, **Open it and compare**, the comparison says identical.
- **SSP → Konjugate → SSP**: each fixture from another tool imported and exported again, and the two systems compared structurally (components and their FMUs' SHA-256, connector names and kinds, connections and transformations, parameter values and units, nesting, geometry within rounding), with only the listed losses allowed; then the exported one imported again and run, results identical to the first import's.
- **Konjugate's SSP in other tools**: run by FMPy's SSP support (in the release checks, which already install FMPy) where it reads the file, and by OMSimulator on Linux (the Ubuntu machine, and CI if its install proves light enough), results compared with Konjugate's within the tools' tolerance; opened in easySSP, which reads and writes both 1.0 and 2.0 (OMSimulator reads 1.0 only), its view of the system (components, connectors, connections, parameter values) checked against Konjugate's, and saved back from easySSP for the SSP → Konjugate → SSP loop.
- **Other tools' SSP in Konjugate**: FMPy's controlled drivetrain example, systems built in OMSimulator (two FMUs connected, a parameter set, a nested system, a unit conversion), and the same systems built in easySSP as 2.0 files (with an abstract component, a linear transformation and a parameter mapping, which OMSimulator's 1.0 files cannot show), committed as fixtures with the tools' reference results.
- **Unit tests**: the reader against the spec's cases (versions, namespaces, variants, priority of parameter bindings, unit conversion from exponents, mapping transformations, every refusal), the writer against the 2.0.1 and 1.0 schemas.

## Staged plan

0. **Reader and writer**: the ZIP and XML layer, versions and namespaces (checked against the 1.0 and 2.0 schemas), a fixture corpus from OMSimulator, easySSP and FMPy, the refusal list.
1. **Import, the common case**: FMU components, plain connections, system connectors as root ports, parameter bindings (inline, `.ssv`, `.ssm`), default experiment, geometry, the report; File › Open and the Welcome window.
2. **Import, the rest of the system**: binding `transform` (units, linear, mappings) in the file and the FMU glue; nested systems and SSP packages as components; variants; Add › SSP… and canvas drop.
3. **Import, 2.0's additions**: abstract and Modelica components as placeholders with Replace with its FMU; signal dictionaries; enumerations.
4. **Export**: one FMU for the Konjugate part plus the FMU nodes' own; components with FMU nodes as nested systems, placeholders as abstract components; root ports, parameter set, units, geometry, default experiment; the 2.0 default and the 1.0 choice; **Open it and compare**; both round trips held as tests, and run with FMPy.
5. **Export options**: Components as their own FMUs; Include the Konjugate project, and opening such an SSP in Konjugate.
6. **Interoperability and the person's side**: OMSimulator and easySSP round trips; a tutorial ("Bring a system of FMUs from another tool, and send yours back"); an example; docs/updates to the FMI compatibility page (examples/fmi), the ReadMe's FMI line, the translations.

As built (stage 6):

- **Tutorial.** "Bring a system of FMUs from another tool, and send yours back" (src/tutorials/systemFromAnotherTool.mjs, desktop only): examples/ssp/TwoFmus.ssp, the system OMSimulator wrote (the stage 0 fixture, byte for byte), downloaded and opened with File › Open…; its import report read (Pass's String and Binary connectors, not brought in); run; Source's decay rate from the parameter set changed from 0.5 to 1 on its card; exported as SSP and opened again with **Open it and compare**, which says identical. Every step can be skipped, and the interaction suite's walk through every tutorial skips through it.
- **FMPy in the release checks.** `npm run test:sspFmpy` (tests/engine/sspFmpy.mjs with tests/engine/sspFmpy.py) runs ten SSP 1.0 exports with FMPy's `simulate_ssp` and compares them with Konjugate's run step by step, each difference required and bounded by name with why (FMPy's zero start for connectors, and its connection copy that ignores a `LinearTransformation`); it passes FMPy the system's own parameter set, since FMPy does not apply an SSD's parameter bindings.
- **Layout.** An imported system is drawn at a scale that keeps its boxes apart (each sized by its connectors, at most 2 canvas units a millimetre); the scale is kept with the project (`millimetresPerCanvasUnit` in the kept record) so the export writes the geometry back as it came. The canvas's fit now frames the model's bounding box (its nodes, subsystems and terminals, with room for their labels) by both fields of view, rather than a bounding sphere by the narrower one, for every model.
- **Docs.** The FMI compatibility page has a section on SSP (what is checked with Konjugate, OMSimulator and FMPy, and how to repeat each); the ReadMe's line names SSP, in every language.
- **Scilab/Xcos instead of easySSP by hand.** easySSP is a web application behind an account, which a check cannot run; Scilab 2027, free and open source, reads and writes SSP 2.0 from a script, so `npm run test:sspScilab` (tests/engine/sspScilab.mjs, run by hand like OMSimulator's) gives every export to it, has it save each back, and opens and reruns what it saved, every difference named (tests/fixtures/ssp/scilab/README.md). Its tests hold an SSP written by easySSP, which showed that easySSP writes `source=""` for a component without an implementation: Konjugate now reads an empty source in SSP 2.0 as an abstract component. Scilab's own runs are not compared: it runs FMUs only on Windows and Linux on x86-64, and its SSP import does not yet run them there. easySSP itself stays to be checked by hand when its files are at hand.

## Risks

- **Tools disagree.** Real files differ from the standard (drafts, missing kinds, absolute sources). The reader is tested against files from tools, not only the spec, and refuses by name rather than guessing.
- **Unit conversions change numbers silently in other tools.** SSP converts by default; a tool that does not would differ from Konjugate. The report lists every conversion applied on import; export writes units only where Konjugate knows their exponents.
- **Master algorithms differ.** OMSimulator and FMPy step in their own ways; their results are compared within tolerance, and only Konjugate's own round trip is held to bit for bit.
- **Size.** Every FMU travels inside the SSP; a system of large FMUs is large. Kept FMUs above 16 MB are linked in the project today; export copies them from the library into the package and says the size.

## Decisions

1. **Import and export, both** (replacing "import first, export only if users ask"). **Recommended: yes**, as asked on 21 December 2026.
2. **Open and Add**: an SSP opens as a project, and also places as a component in the open project. **Recommended: both.**
3. **Unit conversion on connections**: applied as SSP says (unless `suppressUnitConversion`), through a binding `transform`, listed in the report. **Recommended: yes**; the alternative, refusing connections whose units differ, makes most real systems fail to import.
4. **Abstract and Modelica components** become placeholders with Replace with its FMU, rather than refusing the SSP. **Recommended: placeholders.**
5. **Export shape**: one FMU for the Konjugate part by default, components as their own FMUs on request. **Recommended: as stated**, for the same numbers as Konjugate.
6. **SSP version written**: 2.0 (to the 2.0.1 specification) by default, with **Save as SSP 1.0, for older tools** where the project fits in 1.0. **Decided 21 December 2026.**
7. **Include the Konjugate project** in `extra/`: offered, off by default. **Recommended: as stated.**
8. **Interop checks**: FMPy in the release checks; OMSimulator on the Linux machine first, CI if light enough; easySSP (free edition) for 2.0 files both ways, by hand at each export or import stage, its files kept as fixtures. **Recommended: as stated.**
9. **Signal dictionaries**: built in stage 3, as states in the owning system. **Recommended: yes.**
10. **The round trip as the acceptance test**: both loops (same results, same system back) held as tests in every stage that touches import or export, and offered in the app as **Open it and compare** after export. **Recommended: yes**, as asked on 21 December 2026.
