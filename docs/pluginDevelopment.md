---
type: Guide
title: Plugin development
description: Creating .kjp plugins providing custom C++ and Python relationship providers and declarative component templates.
tags: [plugins, providers, templates, cpp, python]
status: stable
---

# Plugin development

Konjugate plugins are installable `.kjp` packages that provide numerical behavior and reusable modeling assets. The first plugin slice supports versioned Python and C++ relationship-provider artifacts plus declarative component templates. It reuses the existing provider protocol and engine runtime; it does not introduce a second provider ABI.

## Minimal plugin manifest

A plugin package contains `package.json`, `plugin.json` and its provider artifacts:

```text
helloProvider.kjp
├── package.json
├── plugin.json
├── helloWorld.py
└── helloComponent.json
```

`plugin.json` declares the installed identity and provider contributions:

```json
{
    "pluginId": "example.helloProvider",
    "name": "Hello World Provider",
    "version": "0.1.0",
    "apiVersion": 1,
    "contributes": [{
        "providerId": "example.helloWorld",
        "apiVersion": 1,
        "runtime": "python",
        "entry": "helloWorld.py",
        "determinism": "deterministic"
    }],
    "permissions": []
}
```

The package ID, plugin ID and model reference must agree. A model references a provider explicitly and pins its installed version:

```json
{
    "kind": "plugin",
    "pluginId": "example.helloProvider",
    "pluginVersion": "0.1.0",
    "providerId": "example.helloWorld",
    "providerApiVersion": 1,
    "bindings": [],
    "output": { "key": "output", "role": "target", "stateId": 4 }
}
```

Before validation or execution, Konjugate resolves this reference to the existing provider contract with `kind: "python"` or `kind: "cpp"` and an installed source path. The native validator and engine remain authoritative.

## Suites

A suite is one `.kjp` holding a plugin and the launcher add-on that drives it ([Launcher add-ons](proposals/launcherAddons.md#part-3-package-suites), part 3), installed, switched on, updated and removed as one, so the window can never drive a plugin of another version. Its `package.json` says `"packageType": "suite"` and `"contents": { "plugin": "plugin/plugin.json", "addon": "addon/addon.json" }`, exactly; the plugin's files are in `plugin/`, the launcher's in `addon/`, and files at the top beside `package.json` (a licence, `signature.json`) are the suite's own. Each half is checked as the plugin or add-on it would be alone, its `pluginId` and `addonId` are the suite's `packageId`, its version the suite's, and the add-on half is a launcher. It is a `.kjp` rather than an extension of its own because it carries native code. Installing it writes the plugin half under `plugins/`, the launcher under `addons/`, each an ordinary installed package whose `package.json` says `"suite": { "packageId", "version" }`, and the suite's own files under `suites/`, all three put in place together or none. Extensions lists one entry, under both Add-ons and Plugins, with one switch and one Uninstall; the review before installing says it adds native code and a window and lists both halves' permissions. A plugin or add-on that came with a suite cannot be installed over or removed alone, and the launcher does not open unless its own plugin, at the suite's version, is installed and switched on. A suite is signed and verified as one archive, and a registry entry lists it as `{ "packageType": "suite", "packageId": "..." }`. The web edition does not install suites, since their plugin's programs need the desktop app.

A suite's importer may build models whose nodes, source terms and relationships run its own plugin's programs (`{ kind: "plugin", pluginId: <the suite's id>, pluginVersion: <the suite's version>, ... }`), and nothing else besides equations; any other program, or another plugin or version, is refused when the importer returns, naming the part. A launcher with `component.save` offers **Save as component** for a model it built with ports (its `component` block, see [Subsystems](subsystems.md#ports-at-the-top-level)): `saveComponent()` asks where and writes a component file, which **Add › Component from file…** places in any model.

## Installation and trust

Install a `.kjp` through **Install add-on or plugin**. Installation validates the archive and manifest, writes an immutable versioned directory and does not execute provider code. A project must explicitly reference the plugin before its code is launched during validation or simulation.

The current first slice supports local Python and C++ provider artifacts. A future trust manager should add publisher signatures, artifact hashes, platform selection, external dependency declarations and stronger review for native code. A package being installed is not the same as a package being trusted by every project.

The native engine now launches computational-node providers from a model: a node's `implementation` block (`kind: "python"` or `kind: "cpp"`) is compiled into the execution plan, evaluated once per substep through `ProviderRuntime`, and checkpointed/restored across pause, resume and restart alongside the ordinary state vector. See [examples/providers/piControllerNode.py](../examples/providers/piControllerNode.py) and [examples/providers/piControlledTankProject.json](../examples/providers/piControlledTankProject.json) for a runnable example, and [examples/providers/accumulatorNode.py](../examples/providers/accumulatorNode.py) for the underlying wire-contract demonstration. A `cpp` node provider runs only through the in-process transport (`engine/src/providerInProcessNodeShim.cpp`, driving a new `KonjugateInProcessNodeProviderV1` ABI distinct from the relationship-shaped one) -- `providerWorker.cpp` has no node-provider protocol for C++ at all, so unlike a relationship provider there is deliberately no worker-process fallback; requesting one outside `ProviderExecutionMode::inProcess` fails clearly instead. Both kinds are written in the canvas under Program in the node editor (language, source from a template, inputs and outputs), as is an installed FMU wired into a node. A plugin may give a node its program too, with settings ([Computational-node provider](#computational-node-provider)). The partitioned execution backend remains future work.

## Example

The source implementation is [examples/providers/helloWorld.py](../examples/providers/helloWorld.py), and its contribution metadata is [examples/providers/helloWorld.plugin.json](../examples/providers/helloWorld.plugin.json). The provider follows the author-facing contract documented in [Interaction providers](interactionProviders.md).

The same plugin can contribute a reusable component template:

```json
{
    "kind": "component",
    "componentId": "helloComponent",
    "apiVersion": 1,
    "entry": "helloComponent.json"
}
```

The template file can be a `node`, `edge` or `bundle` template, or a `fragment` (an assembly: nodes, relationships, inline C++ or Python programs and the shared parameters they link to, in the canvas's own copy-and-paste format; see [the component library proposal](proposals/componentLibrary.md#assemblies-a-piece-of-model-placed-whole)). Use a fragment when the component is more than one node or edge, or carries a program of its own. After installation, the template appears in the existing Component Library. Placement uses the normal model-creation path, so validation, undo/redo and simulation semantics are identical to a bundled component. A plugin can now extend the modeling vocabulary as well as the numerical runtime.

A plugin can also contribute a ready-made example model, which appears in the Examples dialog beside the bundled ones:

```json
{
    "kind": "example",
    "exampleId": "buildingHeatLoss",
    "apiVersion": 1,
    "name": "Building heat loss",
    "domains": ["thermal"],
    "topics": ["firstSteps"],
    "description": "A heated room losing heat through its walls.",
    "entry": "examples/buildingHeatLoss.kjt",
    "guide": "examples/buildingHeatLoss.md",
    "thumbnail": "examples/buildingHeatLoss.png"
}
```

`exampleId`, `name` and an `entry` ending in `.kjt` are required; `guide` (Markdown, opened in the example guide window), `thumbnail`, `domains` and `topics` are optional, and every path must stay inside the package. It loads as an unsaved copy behind the usual unsaved-work confirmation. An example whose files are missing or escape the package, or whose id matches a bundled example, is skipped with a warning, and a disabled plugin's examples are not listed. The Examples dialog opens on a tile for each category, and the example is listed under every one it names: `domains` are the physics it models, in the component library's words (`mechanical`, `thermal`, `electrical`, `robotics`, `control`, `fluid`, `transport`), and `topics` are what it shows (`firstSteps`, `builtFromComponents`, `driveItLive`, `dataCalibration`, `digitalTwin`, `programs`, `fmi`, `papers`; see `src/exampleCategories.mjs`). A word of the plugin's own gets a tile of its own, named after the word. See [Launcher add-ons](proposals/launcherAddons.md) for how examples fit a larger plan for package starting points.

Generate the example package from the repository root with:

```bash
npm run package:examples
```

This writes `out/examples/helloProvider.kjp`, which declares the version of Konjugate it was built with as its `minimumKonjugateVersion`. The Hello World add-on example is in its own repository, [Konjugate-HelloWorld](https://github.com/zenineasa/Konjugate-HelloWorld), and builds its own `.kja` there. The output directory is generated and ignored; the package source and manifest remain the reviewable artifacts.

The current package archive tests and plugin resolver tests cover:

- version-pinned resolution;
- missing installations;
- missing provider entries;
- safe archive paths and manifest identities;
- execution through the existing Python provider worker contract.

Stateful (computational-node) providers are a plugin kind too: see [Computational-node provider](#computational-node-provider) below. General FMI import is the project schema's `kind: "fmi"` ([Project schema](projectSchema.md)), not a plugin kind. Remote services and hardware connectors remain future plugin kinds.

## Expanded plugin scope

Relationship providers are the first executable slice, not the intended limit of the plugin system. A useful plugin ecosystem should eventually let a plugin introduce behavior that cannot be represented as one stateless derivative function.

The planned capability levels are:

| Capability | What it adds | Execution status |
| --- | --- | --- |
| Relationship provider | Stateless behavior on an edge or source term | Implemented |
| Component provider | A reusable node/edge vocabulary with declared ports and defaults | Implemented |
| Computational-node provider | A stateful component with lifecycle and checkpoint support | Implemented (Python, or C++ in-process only; inline or a plugin's, with settings) |
| Connector | Timestamped data from an approved device or external service | Planned |
| Domain validator | Additional diagnostics that supplement native validation | Planned |
| Visualization contribution | Read-only views synchronized with graph and result identity | Add-on API |

### Computational-node provider

This is the next major runtime capability because it enables controllers, actuators, battery-management logic, reduced-order models, accumulated damage, stateful surrogates and other components whose behavior is not naturally an edge equation.

A computational-node provider should:

- own one declared provider instance per model node -- **done**;
- receive explicitly bound input states and parameters -- **done** (states of its own node or, through the step's synchronization snapshot, of other nodes; and project-level shared parameters, since a node has no parameters of its own);
- emit derivatives for one or more engine-owned output states -- **done**;
- be called at the cadence its node sets -- **done**: `evaluate()` is called once per substep of its own node, with `stepSize` that substep's length, and a node takes one substep per global step unless its `numerics.substepsPerGlobalStep` says otherwise, so by default the provider is called once per global step and advances over it, as an imported FMU does with `doStep`; under a whole-model method such a node is stepped on its own in the same way, never at the method's stages ([Integrators](proposals/integrators.md#nodes-that-cannot-take-stages-fmus-and-stateful-node-providers)). The provider cannot itself declare a cadence: a node given more substeps calls it more often, with shorter steps;
- separate speculative evaluation from committed side effects -- not done;
- support initialize, evaluate, commit, checkpoint, restore and shutdown -- **done** except `commit` (no speculative/committed distinction exists yet);
- identify its plugin, version and program hash in results -- **done** for a plugin's program: the result's metadata says `plugins` (each program's plugin, version, provider, SHA-256 and what ran it, [Result file format](resultFileFormat.md)) and the run's execution summary lists them; an inline program is part of the project, which says what it is;
- run deterministically when the model requests a restartable result -- **done**: checkpoint/restore are wired into the engine's own checkpoint and `startCheckpoint` restart mechanism, not just the wire protocol.

The first implementation should keep physical state in Konjugate's ordinary state vector. Opaque provider-owned state should not be introduced until its checkpoint payload, versioning, integrity and restore behavior are implemented at the same time. A provider that cannot restore its internal state cannot support deterministic continuation, branching or migration between workers.

A plugin gives a node its program with a contribution of `providerKind: "computationalNode"` ([OpenFOAM and OpenMC plugins](proposals/solverPlugins.md), recommendations 1 to 3). Its `settings` declare what a person sets on the node's card, each with a `key` (lower camel case), a `label`, a `kind` (`text`, `number`, `choice`, `file` or `folder`) and, as it needs, a `unit`, a `default`, `choices` (`[{ "value": …, "label": "…" }]`, for a choice), `required` and a `description` shown as the field's tooltip. A file or folder has no default and is always required. Konjugate refuses a plugin whose settings are declared wrongly when it is installed, saying why.

```json
{
    "providerId": "example.channelCase",
    "name": "Heated channel case",
    "providerKind": "computationalNode",
    "apiVersion": 1,
    "runtime": "python",
    "entry": "channelCase.py",
    "settings": [
        { "key": "caseFolder", "label": "Case folder", "kind": "folder", "description": "The OpenFOAM case to run." },
        { "key": "processes", "label": "Processes", "kind": "number", "default": 1 },
        { "key": "solver", "label": "Solver", "kind": "choice", "choices": [{ "value": "buoyantFoam", "label": "buoyantFoam" }], "default": "buoyantFoam" }
    ]
}
```

A node that uses it names the program, pins the plugin's version and keeps its settings' values; its inputs and outputs are bound as any node program's are:

```json
{
    "implementation": {
        "kind": "plugin",
        "pluginId": "example.solver",
        "pluginVersion": "1.0.0",
        "providerId": "example.channelCase",
        "providerKind": "computationalNode",
        "providerApiVersion": 1,
        "settings": {
            "caseFolder": { "path": "/Users/me/cases/heatedChannel", "relativePath": "cases/heatedChannel" },
            "processes": 4
        },
        "bindings": [{ "key": "inletTemperature", "kind": "state", "stateId": 12 }],
        "outputs": [{ "key": "heat", "stateId": 14, "setsValue": true }]
    }
}
```

A file or folder is kept as a project's linked documents are: its absolute path, and its path from the project's folder when the project was saved. Before a run, Konjugate fills in the defaults of settings the node leaves out, looks for a file or folder from the project's folder first and at its absolute path second, and gives the program the absolute path it found. A required setting with no value, or a file or folder found in neither place, stops the run before it starts, naming the node and the setting. A plugin that is not installed at the version the node pins is said plainly, with what to do.

The program reads its settings when it is made and again in `initialize()`: in Python `konjugate.program_settings()` (a read-only mapping) and `context.settings`; in C++ `konjugate::sdk::v1::programSettings()` (the settings' JSON text) and `context.settings`. Its `describe()` answers the ports for those settings, each with a key, a name and a unit, so ports may follow the settings: a case's patches, a count of outputs. Each distinct set of settings runs in a worker of its own (a library object of its own, in C++). The program runs from its own file in the installed plugin, so a Python program may import modules beside it in the package.

On the node's card, Program › Plugin program lists the node programs installed plugins give. Choosing one shows its settings (a field for each, Choose… for a file or folder) and asks the program for its ports, with the engine's `describeNodeProgram` ([Engine command line](engineCli.md)). The node is then wired as an FMU's node is: an input for each input port, to bind to what it reads, and a state for each output port, set by the program. A change of settings that takes away a port the node reads or writes asks first. Settings name files and folders on a computer, so the web edition runs a plugin node program only when it has no settings. A node program from a plugin is in the older program format (version 1), and is stepped as an FMU is.

A program whose state Konjugate cannot keep (a solver whose state is fields in its case folder) declines checkpoints in its description: `NodeProviderDescription(..., checkpoints=False)` in Python, `description.checkpoints = false` in C++ ([OpenFOAM and OpenMC plugins](proposals/solverPlugins.md), recommendation 4). The run goes on as usual and its checkpoints keep no state for that node; `checkpoint()` and `restore()` are still defined, as every node program defines them, and never called. Continuing, forking or extending from such a checkpoint is refused, naming the node: in the Run dialog when Continue or a fork opens it, and by the engine at the attempt (`nodeProgramNoCheckpoints`). An imported FMU that cannot get, set and serialize its state (`canGetAndSetFMUstate` and `canSerializeFMUstate` not both true) declines in the same way, where before it stopped the run at the first checkpoint.

A node program a plugin gives can be given a fitted version, as any program can ([Fitted versions of expensive parts](proposals/fittedParts.md)): Make a fitted version… on its card runs it at inputs it chooses, with the plugin installed, and keeps equations of its inputs. With the fitted version in use the plugin is never loaded, so the project runs where the plugin is not installed, the web edition included, and opening it there does not ask for the plugin. A fitted version needs an equation for every output, so a program should give an output that is not a function of its inputs (a count of its calculations, the seconds a step took) only when its settings ask for it. Make a fitted version… runs a node program in the older format until its outputs settle, since it may keep members of its own; one whose outputs at a step are a function of that step's inputs alone (a Monte Carlo calculation at the temperatures it is given) says so in its description, `NodeProviderDescription(..., remembers=False)` in Python, `description.remembers = false` in C++, and is then run for one step a sample.

A program may start programs of its own (a solver, `mpirun` and its ranks). The engine starts each program's worker as the leader of a process group of its own on macOS and Linux, and in a job object of its own on Windows, so what the program starts belongs to it; when the worker is ended (the run ends, Stop, Cancel), whatever is still running in its group or job is ended with it, and the engine ends every worker's group when it is asked to stop (`SIGTERM`, `SIGINT`, `SIGHUP`). A worker whose engine was killed outright sends its own group `SIGTERM` as it leaves, and on Windows the jobs end with the engine. A program should still end what it started in `shutdown()`, cleanly, and a program that starts its solver in a process group of its own (as `mpirun` may) must end it itself. A C++ program runs in the engine's own process, so what it starts is not in a group of the engine's making: it ends it in `shutdown()`.

### Connectors

Connectors should bridge timestamped observations from MQTT, WebSocket, CAN, serial, databases or organization-specific services. They should not be embedded in the numerical integration loop as arbitrary network calls.

A connector needs explicit policies for:

- timestamps and clock domains;
- buffering and interpolation;
- stale or missing observations;
- units and signal mapping;
- reconnect and timeout behavior;
- read-only versus command authority;
- recording raw observations for reproducibility.

The first connector milestone should be offline CSV import and measured-versus-simulated comparison. Live acquisition should use the same observation mapping contract after the offline workflow is reliable.

### Domain validators

Domain validators should supplement, never replace, the native C++ validator. They may report findings about conservation, unit conventions, operating ranges, or organization-specific modeling rules, but they must not silently mutate a project or override a blocking native error.

Validator output should identify the stable entity ID, severity, explanation, source plugin and optional corrective action. A validator should be executable in a restricted, deterministic mode during CI without requiring the desktop UI.

### Capability and trust boundaries

Every future contribution must declare its capability rather than receiving a general-purpose plugin API. In particular:

- relationship providers receive bound values and return declared derivatives;
- computational nodes receive bound values and own declared lifecycle state;
- connectors receive explicitly approved data endpoints;
- validators receive a read-only model and return findings;
- visualization add-ons receive read-only result context through the add-on bridge.

Installing one capability must not grant the authority of another. Native code, network access, device access and project mutation require separate trust and permission decisions.
