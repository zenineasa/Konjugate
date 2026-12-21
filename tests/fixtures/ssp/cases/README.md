<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->
# Hand-written SSP files

Each directory is one system description with the files it names, written by hand for tests/sspModel.test.mjs and tests/sspImport.test.mjs; every valid one validates against the official schemas in ../schema (1.0.1 for `v1Basic` and its parameter set, 2.0.1 for the rest). FMU files are not here: tests that need one put a tutorial FMU (examples/tutorialFmus) at the path a component names.

- `v1Basic`: SSP 1.0 with two FMUs connected, a parameter set file bound to the system and one inline on a component, units and a unit conversion on a system output, a default experiment with a tool annotation, element, connector and connection geometry, a note, an enumeration.
- `v2Kinds`: every connector kind and every connector type of SSP 2.0, arrays (dimensions, a size connector), clocks, indices on a connection, a start time other than 0.
- `v2Components`: every kind of component (FMU with each implementation, abstract, an empty source, SSD, SSP and SSP-with-variant, Modelica, an unknown type), sources Konjugate refuses (absolute, climbing out with "..", a URL), a signal dictionary reference.
- `v2Transformations`: a unit conversion, suppressUnitConversion, linear, Boolean, integer and enumeration mapping transformations, two connections into one input.
- `v2Bindings`: parameter binding priority (later wins at one level, the system over its components), a prefix and a parameter mapping with a transformation, sourceBase="component", values of every kind (array, String, Enumeration, Boolean, integer), a value in another unit, a value naming nothing.
- `v2Nested`: a system inside a system connected through its connectors.
- `v2SignalDictionaries`: a signal dictionary in an .ssb file and one inline, with references.
- `variants`: a package with two root SSDs, the default and a variant.
- `refusedDraft` (the pre-1.0 draft, as FMPy's wiki shows it), `refusedVersion` (version 3.0), `refusedRoot` (not an SSD), `refusedXml` (not well-formed): each is refused by name.
