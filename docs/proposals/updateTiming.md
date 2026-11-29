---
type: Proposal
title: When an Update is worked out
description: What is left of execution order now that Rates and updates is built - why rearranging the order, priorities and an order inspector are not built, what was measured of cuts in rings, settling subsystems, node programs and fixed rounds, and the small things that are worth building - a node program that settles with the Updates around it, a node that opts out of its subsystem's settling, a Previous step component that cuts a ring at one link, and showing which values are read a step late.
tags: [proposals, engine, execution, updates, programs, subsystems, editors, schema]
status: draft
implementation: complete
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# When an Update is worked out

**Status: proposed 29 November 2026; every step of [Order of work](#order-of-work) is built. It follows [Rates and updates](ratesAndUpdates.md), which is built in the engine and the editors, and settles an idea raised while that was being built: letting a person see and rearrange the order values are worked out in.**

## The idea, and what became of it

The idea had four parts: two modes (everything once per step, or in order within the step); an inspector showing the order the engine works out, with filters; rearranging it by priority; and choosing where a ring is cut, kept in the file as constraints.

The modes are built, per node and per subsystem: `oncePerStep` and `settle`. The rest was conceived when the order looked as if it would change results. It does not:

- **Once per step**, every Update reads the same values and all are set together.
- **Settling**, every Update is worked out after the settling values it reads. The graph fixes that order up to choices that change nothing (terms summed into one state are added in a fixed sequence, so not even rounding varies from run to run).
- **In a settling ring**, every sweep reads only the sweep before.

So this proposal does not build them:

| Not built | Why |
| --- | --- |
| Priorities, rearranging | A move either changes nothing or puts a value before one it reads. The second is a delay, and a delay should be in the model where it can be seen, not in a list position. |
| Constraints kept in the file ("A before B") | There are no moves to keep. |
| A list of the whole order, with filters | It answers "what comes before what", which changes nothing. The questions people have are "why is this value a step late?" and "what is in this ring?", and those are answered on the canvas, below. |

Doing one thing and then another in a controller or a process is behaviour of the model. It belongs in states and events ([Resets at events](resetAtEvent.md)). Programs in the current format cannot tell what order they are called in: `evaluate()` changes nothing. Programs in the older format may have effects of their own, and the order of their calls stays unspecified.

## What was measured

On 29 November 2026, on the engine in the tree that day, with models of one to four nodes run in steps of 1 s (the serial backend, Euler node by node). Each becomes a test with the stage that needs it.

### Cuts in a ring

Pump sets `flow = head / 2 + 1` and Tank sets `head = flow`, both starting at 0:

| Setting | `flow` at t = 0, 1, 2, 3 | Warned of as a ring |
| --- | --- | --- |
| Both nodes settle | 2, 2, 2, 2 | yes |
| Tank once per step | 1, 1.5, 1.75, 1.875 | no |
| Pump once per step | 0, 1, 1.5, 1.75 | no |
| Both once per step | 0, 1, 1, 1.5 | no |
| Both in a settling subsystem, Tank saying `oncePerStep` | 2, 2, 2, 2 | yes |
| Both settle, through a third node that copies `head` once per step | 1, 1.5, 1.75, 1.875 | no |

- **A ring can be cut today**, by making one of its nodes once per step.
- **That cut is coarse.** A second value on Tank, `gauge = flow`, which is not in the ring, became a step late with it. With the copying node instead, `gauge` stayed exact.
- **Inside a settling subsystem there is no cut at all.** The subsystem overrules a node that says `oncePerStep`.

### Node programs

A value `a = t` is read by a program, and the program's value by a settling Update `b`:

| Between `a` and `b` | Program's value at t = 4 | `b` at t = 4 |
| --- | ---: | ---: |
| A relationship program, its node settling | 4 | 4 |
| A relationship program with two outputs, its node settling | 4 | 4 |
| A node program, its node settling | 3 | 2 |
| A node program, its node once per step | 3 | 2 |
| Two node programs in a row, both nodes settling | 3, then 2 | 1 |
| A node program reading a Rate state (whose value is 4) | 4 | 3 |

(The two-output program's second output is twice its input; the row gives its first output, and `b` scaled by the same factor.)

**A node program does not settle.** Its outputs into Update states are worked out from the values before the update phase and set after it (`afterGlobalStep` in `engine/src/simulationRunner.cpp`), so a program reading an Update is a step late and an Update reading a program is another. Its node's `settle` changes nothing, and nothing says so: the schema and the Numerics tab say that a settling node's Updates read each other as worked out in the same step. A ring through a node program is not found as a ring (it went round once every two steps in the test). This is the one place where when a value is worked out still depends on how it happens to be written: the same calculation is exact as a relationship program and two steps late, in all, as a node program.

### Fixed rounds

Three nodes in a triangle pass messages, $h_i \leftarrow x_i + 0.4 \sum_j h_j$, three rounds a step from $h = 0$:

- **Unrolled**, one Update state per round: exactly the three rounds worked out by hand, at every sample, with no warning. It has no cycle, so it settles in one pass.
- **A ring with a limit of three sweeps**: right at the start of the run only. A ring starts each step from where it was left, so the next step does rounds four to six, and it is reported as not settled.

So a limit on sweeps is not a number of rounds, and no setting for rounds is needed: whatever makes the network makes one state per round.

## What each read sees

These rules are the engine's today, and the only change proposed to them is in [A node program that settles](#1-a-node-program-that-settles).

| Worked out | Reading a Rate or the time | Reading a once-per-step Update | Reading a settling Update | Reading a node program's value | Reading an older program's or FMU's value |
| --- | --- | --- | --- | --- | --- |
| A once-per-step Update | end of step | start of step | start of step | start of step | end of step |
| A settling Update | end of step | end of step | end of step (in a ring, the sweep before) | start of step | end of step |
| A node program's value | end of step | start of step | start of step | start of step | end of step |
| An older program's or FMU's value | start of step | start of step | start of step | start of step | start of step |

A Rate reads every Update as it was at the start of the step, and holds it through the step. "A node program" is one in the current format. A node program in the older format, and an FMU (which runs as one), advances over the step from what it read at its start: it reads everything a step late, a Rate and the time included, and its values, written as it advances, are read as at the end of the step. `tests/engine/lateReads.mjs` checks every row but the FMU's against runs of random graphs; an FMU is an older-format program by the time the engine runs it.

## What to build

### 1. A node program that settles

A node program in the current format may say that its outputs into Update states settle with the Updates around them. It becomes one step of the update phase that sets several states: worked out in dependency order in a chain, and in a ring swept like any other step. This is safe because `evaluate()` is pure, and memory changes only in `advance()`, which is called once per accepted step or clock tick and never by a sweep. A clocked program's memory holds between ticks as now.

- **In the file**: `updates: "settle"` in the node's `implementation`, absent meaning as now. The node's own `updates` is not reused, because released files may have a settling node with a program, including any file made to say its kinds while it held one, and their numbers must not move. A file that uses it lists it in `requires`, so that an engine that does not know it refuses the file rather than run it with other numbers (`checkRequiredFeatures` in `engine/src/wholeModelIntegration.cpp`, which no feature uses yet).
- **In the editor**: on the node's Numerics tab, beside Updates: the program's values "A step after what they read" or "Settle within the step".
- **Not for** programs in the older format or FMUs, which advance over the step. Their cards say that their values are a step late and why.
- **Until it is built**, the schema, the Numerics tab's hint and [Writing a program](../programs.md) say that settling does not cover a node program. That is a correction to the documents and does not wait for the rest.
- **Meanwhile** a relationship program with several outputs settles, at the price of reading only its two ends: one node gathers its inputs, another holds its outputs.

Nothing is worked out differently in a file that does not use the field. Code and FMU export write it or refuse it by name.

### 2. A node that opts out of its subsystem's settling

The nearest that says decides: the node, then the subsystem it is in, then the one around that. `settle` and `oncePerStep` both count as saying; absent leaves it to the next. A node in a settling subsystem that says `oncePerStep` is then once per step, and so is an inner subsystem's contents when it says so. A node that says nothing, in no settling subsystem, is once per step as now.

- **What moves**: only a file in which a node or subsystem says `oncePerStep` inside a settling subsystem. The app does not write the word for either today (it removes the field instead), so this needs a file written by hand or by another tool.
- **In the editor**: a node's Updates offers "As its subsystem says" (naming which), "Once per step" and "Settle within the step"; a subsystem's adds "Once per step".
- **In both places** that read it: `nodeUpdates` and `settlingSubsystems` in `src/ratesAndUpdates.mjs`, and `readSubsystemUpdates` in `engine/src/executionPlan.cpp`, with `tests/engine/updateChainAcrossNodes.mjs` extended so the two agree.

### 3. A Previous step component

The third node measured above, as a component in the library: one Update, once per step, that copies what it is connected to, starting at a value the person gives. It is a unit delay, it cuts a ring at exactly one link, and it needs nothing new in the engine or the file. Being a node, the delay is seen where it is.

A ring's warning (`updatesRing`) offers **Cut the ring with a Previous step…**, which lists the ring's links by name and puts the component on the one chosen, in one undoable step. Inside a settling subsystem it needs change 2, so that it can stay once per step.

A mark on a link saying that it reads the previous step was considered instead. It would need a schema field, code in the engine, exports and every editor, for what one small node does. It is worth reconsidering only if models come to need many.

### 4. Showing what is read late

- **On a read.** In a state's equation, a symbol whose value is last step's, by the table above, carries a small mark that says so and why ("a step back: Tank works its updates out once per step").
- **On a state.** Where the marks add up, its line says how far it is behind ("up to 2 steps behind a"), from the longest path of late reads that does not go round a ring. A state in a ring that goes round once a step says that instead.
- **On a ring.** `updatesRing` and `ringDidNotSettle` offer **Show on canvas**, which selects the ring's nodes and relationships.

These are facts about a correct model, not warnings, so none is listed among the issues. The rules are one pure function in `src/ratesAndUpdates.mjs`, and a test checks it against the engine: random graphs of Updates of every kind, each driven by `t`, with the number of steps each state is behind compared with what a run gives.

## Left to other proposals

- **A ring with no settled value, or one that settles too slowly**: [Algebraic constraints](algebraicConstraints.md).
- **How a network runs**: [Neural Toolbox](neuralToolbox.md), which needs change 1 for blocks between opened-up layers unless they are relationship programs.

## Open questions

- **Should a new node program settle by default** when its node does? Recommended: yes for a program made in the app after change 1, with the field written; never for a file already saved.
- **What to do when a file that says no kinds** is made to say them while it holds a node program. Recommended: leave the program's field absent, which keeps its numbers.
- **A Rate reading an Update** holds it through the step. Whether that is marked too, or would mark almost every model, is to be tried on the bundled examples.
- **How often a several-output program is called** when it settles, and at what cost, is to be measured before change 1 is designed in detail.
- **Whether anyone is affected**: an inventory of released models with a node program's value read by another Update, as [Rates and updates](ratesAndUpdates.md#what-changes-for-released-models) made for chains.

## Order of work

Each can ship on its own.

1. **The documents say what settling covers**, and the measurements above become engine tests of what is so today. **Built** (commit `39dd00c`): the schema, [Writing a program](../programs.md), [Subsystems](../subsystems.md) and the Numerics tab say it, the tab beside a settling node whose program sets an Update; validation warns of a ring through a node program (`nodeProgramInRing`); `tests/engine/updateTiming.mjs` asserts the three tables above, every number as measured (a settled ring to within its tolerance of 2).
2. **Change 2**, the opt-out. **Built**: in the engine (`readSubsystemUpdates` and `compileExecutionPlan`), in `nodeUpdates`, `settlingSubsystems` and the new `updatesDecidedBy` in `src/ratesAndUpdates.mjs`, and on both cards, as above; a settling subsystem's limit reaches out to the first subsystem saying `oncePerStep`. Before building, no file was found that it moves: none of the 86 project files of the examples, benchmarks, test fixtures and the Logistics Toolbox, nor either toolbox's code, says `oncePerStep` or any `updates`. The row of [Cuts in a ring](#cuts-in-a-ring) with Tank saying `oncePerStep` in a settling subsystem now gives Tank once per step's numbers, 1, 1.5, 1.75, 1.875, and no ring; `tests/engine/updateTiming.mjs` asserts that, and `tests/engine/updateChainAcrossNodes.mjs` a node and a subsystem opting out, on every backend and both ways of reading the subsystems.
3. **Change 3**, the Previous step component and the ring's action. **Built**: the Component library's Previous step (`assets/componentLibrary/previousStep.json`, under control; a node template may now say its states' `kind` and its `updates`), and on `updatesRing` **Cut the ring with a Previous step…**, listing the ring's links (`updateRings` and `ringCuts` in `src/ratesAndUpdates.mjs`) and putting the component on the one chosen in one undoable step (`cutRingWithPreviousStep`): the link reads the Previous step in place of the state, its equation unchanged, and a new relationship copies the state in. A link it cannot be put on alone is not offered: a two-way relationship, one in a group, a program, one in a component's instance, or one reading another state at its source end. `tests/engine/updateTiming.mjs` cuts the ring of [Cuts in a ring](#cuts-in-a-ring) this way, with both nodes settling and in a settling subsystem, and gets the copying node's numbers, 1, 1.5, 1.75, 1.875, `gauge` exact and no ring.
4. **Change 4**, what is read late, first as the function and its test, then in the editors. **Built**: `lateReads` in `src/ratesAndUpdates.mjs`, by the table of [What each read sees](#what-each-read-sees), checked by `tests/engine/lateReads.mjs` against runs of twelve seeded random graphs of once-per-step and settling Updates and node programs, each state driven by the time, every sample of every state as many steps behind as the function says. In the editors, a mark under a state's equation for each value read a step back, saying why, rather than on the symbol inside the equation field; the state's line saying how far behind it is, or that it goes round a ring once a step; and **Show on canvas** on `updatesRing` and `ringDidNotSettle`, which selects the ring's nodes and draws its relationships as selected (a relationship is otherwise selected one at a time). Open question 3 was tried on the 21 bundled examples: the marks of Updates come to 2, both in `HeatedRoomPid`'s Room with Konjugate PI (an equation-written PI controller worked out once per step, reading its setpoint and its command a step back; the FMU beside it is read as at the end of the step), since every other example says no kinds and so settles every node; marking a Rate reading an Update would add 10 in 4 examples. It is not marked: a Rate reads every other node's state, a Rate as much as an Update, as it was at the start of the step, so that read is the step of explicit integration, not a value a step late.
5. **Change 1**, node programs that settle, after its inventory. It comes earlier if the Neural Toolbox resumes with node-program blocks. **Built**: `implementation.updates: "settle"` on a program in the current format, listed in `requires` as `settlingNodePrograms` (the first feature `checkRequiredFeatures` knows); each of its outputs into an Update state is a step of the update phase that settles whatever its node says (`UpdateStepKind::programOutput` in `engine/src/executionPlan.cpp`), the program evaluated once a pass or sweep for all its outputs and not in a substep when it gives no rate; **Program's values** on the Numerics tab, "Settle within the step" for a program made in the app (open question 1, as recommended; a file is never changed by being opened); code and FMU export refuse it by name; an older program or an FMU saying it is an error (`programUpdatesUnsupported`). `tests/engine/updateTiming.mjs` adds the settling rows to the node programs table -- the program's value and `b` both 4 at t = 4, as a relationship program's, its node settling or not, two in a row, or reading a Rate -- a ring through one settling on 2 and warned of as `updatesRing`, and a two-output program called once at the start, once a step and once for the engine's purity check (6 calls over 4 steps); `tests/engine/lateReads.mjs` includes settling programs in its random graphs. Before building: the inventory (open question 5) found no released model with a node program in the current format -- the 21 bundled examples, the 50 distinct models the Robotics Toolbox's engine tests run and the 27 the Logistics Toolbox's do -- the only node program being `HeatedRoomPid`'s FMU; and the cost (open question 4), measured on relationship programs, which already settled: each sweep reads only the sweep before, so a ring of n links takes about 36 n sweeps a step at a contraction of 0.5 to 1e-12, every program in it called every sweep, about 30 µs a call for a Python program in process (a ring of 8 with 7 programs about 60 ms a step, against under 1 ms as equations). A relationship program is still called once per output; cheaper sweeps are left for later.
