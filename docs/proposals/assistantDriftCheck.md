---
type: Proposal
title: "The assistant keeps up: every project feature placed, checked by a test"
description: Every field a project can hold is labelled for the model assistant as one it makes, one it reads, or one it leaves alone, in one list a test holds against the shipped examples, the operation schema, what the assistant is told and the evaluation cases, so a feature cannot ship without the assistant's part being decided; and the gaps found today closed, resets and additive kicks first.
tags: [proposals, assistant, mcp, tests, resets]
status: draft
implementation: partial
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# The assistant keeps up: every project feature placed, checked by a test

## Why

The model assistant is told what a project is in rules written by hand (`src/assistantRules.mjs`, the instructions in `src/aiRemoteProviders.mjs`) and can change it through fourteen operations (`schemas/assistantOperations.schema.json`). Nothing ties either to the features the app has. Additive kicks shipped on 6 December 2026: the assistant does not see a node's or a relationship's resets at all (its model context holds only a relationship array's resets, `when`, `value`, `sets`), it has no operation that makes one, nothing tells it that kicks of a state at one instant add up, and nothing said that it should. The same is true of a relationship's resets, crossings, subsystems and components, scenarios, run settings, relationship arrays (it may change one, not make one), FMU nodes and programs. Each was a reasonable thing to leave for later; none was decided, and no one could see the list.

The MCP server gives an agent the same operations and the same rules (`src/mcpServer/tools.mjs`), so it falls behind with the assistant.

## Decisions to make

1. **One list, the assistant's coverage, holds every project field**, each with one label: **makes** (an operation creates and changes it), **reads** (it is in the model context, and the assistant is told what it means, but changes it only through the app), or **leaves** (neither, with the reason: `layout`, `appearance`, `savedWith` and the like). The list is code (`src/assistantCoverage.mjs`), read by the tests, the instructions and the MCP server.
2. **A test fails when a field has no label**, so a feature cannot ship without deciding the assistant's part. Leaving a feature to the app is allowed; not deciding is not.
3. **What the assistant is told comes from the list.** Each feature labelled makes or reads carries its own short rule, written beside its entry, and the instructions are assembled from them. The equation and Rates and Updates rules become two such entries; resets get one.
4. **The gaps found today are closed in order of use**: resets and additive kicks first (below), then subsystems and components, scenarios and run settings, creating relationship arrays, FMU nodes, programs.

## The list

Each entry names a field by its path in the project document, with a wildcard for arrays (`nodes[].resets[].when`), and gives:

- `label`: `makes`, `reads` or `leaves`;
- `operations`: for makes, the operations that create and change it (`addReset`, `updateReset`, `removeEntity`);
- `context`: for makes and reads, where `summarizeDocumentForAssistant` puts it (`nodes[].resets`);
- `rule`: for makes and reads, the text the model is told, in English, as the rules are now;
- `why`: for leaves, one line;
- `where`: for reads and leaves a person changes, where in the app they do it.

A feature that lives in several fields (a reset is `when`, `fires`, `value`, `bindings`, `parameters`) is one entry with its paths listed, so its rule is written once.

## The checks

All in `npm test`, none calling a model:

1. **Every field in a real project has an entry.** The fields are read from every project shipped in `examples/` and `benchmarks/`, opened through the project codec, plus the documents the round-trip test saves. A feature without a project that uses it has no round trip either, which the round-trip rule already refuses; this check leans on it.
2. **Every field the project document describes has an entry.** The field names written in backticks in `docs/projectSchema.md` are read too, so a field documented before any example uses it is caught.
3. **Makes means made.** Each operation an entry names exists in the operation schema, and `applyAssistantProposal` applied to a small model, with that operation alone, produces the field.
4. **Reads means read.** `summarizeDocumentForAssistant` of a project holding the field puts it where `context` says.
5. **Told means told.** Each makes or reads entry has a rule, and the assembled instructions contain it.
6. **Made means tried.** Each operation a makes entry names appears in at least one evaluation case (`evals/assistant/cases`), with a recorded reference answer, so the offline evaluation in `tests/assistantEval.test.mjs` keeps working. A live evaluation against a model stays one that is run when asked.
7. **The MCP server serves the same.** Its `konjugate://schema/operations` resource is the assistant's operation schema, and its `konjugate://rules/equations` resource holds every rule the list names; from stage 2 both are built from the list.

On the day the list lands it describes things as they are: a node's and a relationship's resets are `leaves`, since the model context does not hold them, and a relationship array's resets are `reads` without a rule. Labelling them `makes` is the first stage's work.

What the checks still find is named in the list itself (`assistantCoverageGaps`), each gap by the entry or operation it is about, and the test fails when that list and what it finds differ either way: a new gap is refused, and a gap closed must be taken off. On the day the list landed, 19 December 2026, it named:

- **told**: the unit system, where a node goes (`position`: the MCP server tells an agent how nodes are placed, the panel's model is not told), a source term's and a relationship's program, a relationship array's resets;
- **tried**: `updateArrayParameter`, in no recorded evaluation answer;
- **served**: what the panel's model is told in the instructions' opening paragraph rather than in a rule (relationships, their parameters, several equations, relationship arrays and their parameters and detached members), which the MCP server does not serve. Stage 2 moved those into the list, and the server serves them from it; the gap is closed.

An entry the assistant makes or reads lists its fields one by one (a node's `name`, a state's `unit`), rather than naming a node and everything in it, so a field added to a node or a state later has no entry, and check 1 fails until someone decides; an entry names a field and everything beneath it only for what is one thing however it is spelled inside (an equation's model, an imported shape, the twin's setup).

Check 2 reads the fields `docs/projectSchema.md` defines rather than every word in backticks, which are also values, validation codes and MathJSON heads: the top-level fields (the list at its top and the paragraphs that each describe one), and a node's, a relationship's and a parameter's own fields, as their paragraphs list them. Check 4 reads the shipped projects, the model the test builds operation by operation, and two documents of its own for what no shipped project holds yet (a relationship given by a program, a member taken out of a relationship array).

## Resets and additive kicks

The first gap closed, since the feature is new and the assistant half sees it.

**Operations.** `addReset` (the state it sets, `stateRef`, `when`, `value`, `parameters`; with `edgeRef` a relationship's, its `role` worked out from the state and its parameters added to the relationship), `updateReset` (its `when` or `value`, by its id) and removal through `removeEntity`. No operation writes `fires`: it is the older way to fire on a change either way, which a crossing, `\updownarrow`, now says, and the canvas drops it when such a reset is edited. The applier writes `requires: ["resets"]` as the canvas does, and validation's own refusals (`resetIntoUpdateState`, `resetConditionInvalid` and the rest) come back as a proposal's problems, as an equation's do now.

**What the model is told** (the rule, in substance):

- A reset gives a Rate state a new value at the instant a condition becomes true: "when $h < 0$: $v^{+} = -e\,v$". Its value reads the states as they were just before the instant. Only a Rate state may be reset.
- The condition orders values (less, at most, greater, at least) joined by and, or and not; never = or ≠. `fires: "crosses"` fires on a change either way. A crossing, `\nearrow`, `\searrow` or `\updownarrow`, is the instant a value passes through another in that direction; at most one, alone or joined by and to levels.
- A node's reset reads only its own states; a relationship's reads either end, and sets one end's state (`role`). A collision is two resets on one relationship, one for each body, with one condition.
- **A kick adds.** A reset whose value is its own state plus or minus a term that does not read it ($x + \Delta$) is a kick: every kick of a state at one instant is added, so two pulses arriving together give two increments, not one. To add to a state at an event, write it as a kick; to put a value in place, write the value. Nothing marks a kick but its form.
- A reset is the way to model a bounce, a collision, a refill, a pulse, a dose, a switch that jumps a state. A schedule that only changes an input over time is an equation in t, not a reset.

**Evaluation cases**: a bouncing ball with restitution 0.8; a lake topped up by 500 m³ whenever it falls below 1000 m³ (the evaluation's catchment model, in place of a tank); two neurons, one kicking the other when it fires; a dose of 10 mg every 8 h (a kick at each rising crossing of a sine of t with that period: a dose is an amount given at an instant, so a schedule, which changes a rate over time, is not right); a request that should be a clarification (a reset of an Update); and moving the floor of the shipped bouncing ball, which changes its reset (`updateReset`).

## What a person sees

Nothing new, beyond the assistant doing what it could not: asked for a bouncing ball, it proposes the reset, and the proposal card shows it as the reset's own card does ("when h < 0: v⁺ = −0.8 v"). Asked for something it still leaves to the app, it says so and names where the app does it, the place written in the list's entry (an entry labelled reads or leaves gives one: `where`), so the answer is right even about what it cannot do.

## Stages

0. The list, labelling every field as things are today, and checks 1 to 7, with the gaps they find named (built: `src/assistantCoverage.mjs`, `tests/assistantCoverage.test.mjs`).
1. Resets and additive kicks: the operations, the rule, the cases; their known failures cleared (built: the operations in `src/assistantOperations.mjs` and the schema, resets in the model context, `resetsRules` given to the panel's model and the MCP server's agents, six evaluation cases with their reference answers, `tests/assistantResets.test.mjs`, and `tests/engine/assistantResets.mjs`, which runs the reference answers and finds the ball bouncing at the instant it lands with 80% of its speed, the kick arriving at the instant the first neuron fires, and the doses at 8 h and 16 h). Building it found that the applier did not count a reset's id, or its parameter's, when it chose a new one, so a proposal on a model with resets could give a new entity an id already in use; it now counts every id the model holds.
2. The rules moved into the list: equations, Rates and Updates, relationship arrays, writing in C++; the instructions assembled from it, the hosted and local budgets choosing rules for the features the model holds and the request names, as the context is chosen now (built: `assistantRules` in `src/assistantCoverage.mjs`, an ordered list of rule blocks, each marked for the panel, the MCP server or both, and each either always given or given when the model context holds its feature (`holds`) or the request names it (`asks`); the panel's instructions and the MCP server's rules resource are assembled from it, and `src/assistantRules.mjs` is gone. A hosted model is given every rule of the panel, since its budget has room and a request that names no feature may still need one; a local model is given the rules always given (the task, reading the model, the equation rules) and the rest only as held or asked, about 1,400 tokens of rules in place of 3,000 for a model with nothing special. What the opening paragraph told the panel's model about relationships, several equations and relationship arrays is now rules the MCP server serves too, so the served gap is closed. Check 5 now also asks that a local model holding an entry in its context is given the entry's rule. The `asks` words are English: a request in another language is given a rule only when the model already holds the feature.)
3. Subsystems and components: placing a component from the library or a linked file, exposing a parameter, grouping nodes (built: `addSubsystem`, `updateSubsystem` (a name, `separate`, an instance's exposed parameters), `placeComponent` (`instanceOf` one already in the model, which places another instance of a linked file's component too, or `component`, one the host offers), `exposeParameter`, `updateNode`'s and `addNode`'s `subsystemRef`, and `removeEntity` of a subsystem, deleting it or, with `keepContents`, dissolving it; all through `src/components.mjs`, as the canvas's own, and the instances brought in step after the last operation as the canvas brings them (`syncDefinitions`, which now also says which instances a change was carried to and which components two instances changed differently). The model context gives each node its subsystem and lists the subsystems, with each instance's sharing, link, ports and exposed parameters; the subsystems rule tells the model and the MCP server's agents how. The panel offers My library's components; the MCP server, the component files in its folder, and for a project open in the app, the app's library. Nine evaluation cases with their reference answers (`roomHeaters` and three models made from it, `twoRoomHouse`, and a radiator component offered as a library entry), `tests/assistantSubsystems.test.mjs`, which also holds that what the assistant made leaves the canvas's own sync nothing to do and survives the codec and the file. Building it found that a placed component brings the ids of its definition's own document, which the applier's next id could reach; the applier now passes every id in use. A subsystem's Updates setting (`updateSubsystem`'s `updates` and `updatesLimit`) and the project's own ports at the top level (`setPort`, `removePort`, with an in port's test signal) were added after, at the user's request (19 December 2026). Left as it is: placing the bundled Component library's templates (a node, a relationship or an assembly), which are not a subsystem's component and which no field of a project names, so the list cannot hold them. Those are not to be built (the user's decision, 19 December 2026): the assistant makes the same nodes and relationships itself, which takes less.)
4. Scenarios and run settings: a scenario's changes, a run's method, steps and end, a node's own steps (built: `updateRun`, the active run configuration's step, output interval, method with its steps, tolerances and Jacobian, and length, as the Run dialog saves them; `updateNode`'s `integration` and `updateState`'s `absoluteTolerance`, as the Numerics tab sets them; a shared parameter's `schedule` on `addSharedParameter` and `updateParameter`; the run settings, a node's substeps and integration, a state's tolerance, schedules and scenarios in the model context, with the running, schedules and scenarios rules; six evaluation cases with their reference answers, `tests/assistantRunning.test.mjs`. Scenarios are labelled reads: a scenario is the person's record of what they tried in the live twin's sandbox, tied to its log and to the model it was tried with, so the assistant reads them, says where they are run again, and keeps what one tried by changing the model; the configuration list, its names and its parallel execution are left to Run settings. Building it found that the reasons the app gives for a schedule, a method or a port's signal were passed to the model already translated, so a person working in German sent the model German; they are message parts now, English to the model and the person's language on screen.)
5. Creating relationship arrays; FMU nodes from a file the person points to; programs (built: `storeAsArray`, a relationship stored with every relationship like it as Store as one array does, or written once for every pair of some nodes, `unorderedPairs`, `orderedPairs` or a list of `pairs`, as one array in its place; `separateArray`, an array stored back as separate relationships as its card does; `addFmuNode`, a node made from an FMU of the person's library as Add › FMU… makes one, its inputs bound or left at the FMU's start; `writeProgram`, a C++ or Python program in the program SDK's version 2 for a node, a relationship or a source term, its ports read from the source and bound as the code editor's Ports panel binds them; `bindPort`, what one input of a program or an FMU reads. The model context gives programs with their language, length and bindings (never their source), FMU nodes, and the FMUs of the library (`fmus`); the relationship arrays rule says how to make one, and the programs rule how to write a program and use an FMU. A line of the proposal that writes a program shows its code (Show the program), read before Apply, since it runs on the person's computer; the agents' server writes programs and FMU nodes only into a project open in the app. Five evaluation cases with their reference answers (`fourOscillators`, `fourOscillatorsArray` and `heaterController`, and a thermostat FMU offered as a library entry), `tests/assistantPrograms.test.mjs`. An FMU comes from the library the person fills by Add › FMU… or a drop on the canvas, rather than from a file pointed to in the panel: the Documents strip of [The assistant reads documents](assistantDocuments.md) is where a file is pointed to, and an FMU pointed to there goes into the library first. A whole array is not deleted, by the assistant or in the app. Building it found that Store as one array refused relationships whose ids left no room for their parameters' ids; it now gives such ids as a list.)
6. The "cannot yet, here is where" answer from the list, for every leaves and reads entry a request names.

Every stage keeps the round-trip rule: a proposal the assistant makes is applied, saved, opened and compared, as the canvas's own edits are.

## Questions

- Should the drift check also hold the MCP server's other tools (`run_model`, `fit_model`) to features, so a run setting labelled makes is one an agent can run with?
- Fields inside an add-on's own data (`addonData`) are the add-on's: leaves, or a way for an add-on to label its own?
