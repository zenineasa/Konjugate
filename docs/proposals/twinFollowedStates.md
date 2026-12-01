---
type: Proposal
title: "What a live twin follows and shows"
description: Design for live twins of large models - a fourth setup step for the states to follow without a sensor, one searchable picker for every state and parameter the twin asks for, tabs in the control room, arranged in a fifth step, so many signals can be shown a few at a time, the node of what is pointed at glowing on the canvas, the twin's window drawn with the project window's own parts and colours, and the model handed straight to the engine instead of through the twin's window.
tags: [proposals, digital-twin, user-interface, performance]
status: draft
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# What a live twin follows and shows

**Status: proposed 1 December 2026; step 2 of [Order of work](#order-of-work), the session made lean, is built, and of step 4 the record, with the window drawing long ago from it and the session holding its last moves only, and the setting for readings that come late. Step 1 is measured, the window in part ([What was measured](#what-was-measured)), and step 3 is built: the states reported are the measured ones, those followed and those the twin needs, chosen in the setup's fourth step and in the room. So are step 5, the new room ([What was built of the new room](#what-was-built-of-the-new-room)), steps 6 and 8, the picker and the glow ([What was built of the picker and the glow](#what-was-built-of-the-picker-and-the-glow)), and step 7, the model straight to the engine ([What was built of the model's way to the engine](#what-was-built-of-the-models-way-to-the-engine)). It adds two steps after the three of [The twin's control room](controlRoom.md), which keep their purpose, and tabs to the room. A twin of a few signals and states works as it does now, but for one line in its setup. The window's look changes for every twin.**

## Why

A robot with contact, a 44 MB model, held the project window for about half a minute at every change, because the whole model was copied to the twin's process even with no twin open. That copy is now made only while a twin window is open, and as text. Looking into it showed what else a twin of a large model would meet:

- **The twin takes every state no sensor measures.** The setup's mapping chooses the measured states and the inputs. Every other state, except one an input sets outright, is reported by the engine, sent to the window at each move (up to 80 points each), kept as a history and given a row under **What the twin infers** (`inferredStateIds` in [windowSession.mjs](../../src/windowSession.mjs)). With 5 sensors on 1,000 states, that is some 995 rows nobody asked for. With the estimator on, its members' runs report the same states, 32 times over by default.
- **Every list holds the whole model.** Step 1 shows each state as a chip, every row of the mapping offers every state in a plain list, and the engineer's view has a row for every state's drift.
- **The room has space for a handful of signals.** Each measured signal has a strip at least 120 px high and each input one of some 70 px, in one scrolling column, with every input under every measured signal. Five to eight measured signals fit, and fewer the more inputs there are. A server with two hundred tags gives two hundred strips, every one drawn again at each move, in view or not, from all the readings so far. What the twin infers has at most half of the sidebar, some ten rows. A strip can be hidden; its alarm still reaches the health bar and the events, but neither leads back to it.
- **Everything is kept in memory, and more than once.** A twin of a three-state tank, read once a second, took a gigabyte of the app's memory in four and a half hours before step 2, and the window still keeps its own copy ([Where the data lives](#where-the-data-lives)).
- **The window looks like another application's.** It shares the project window's accent colour and little else ([How it looks](#how-it-looks)).
- **The window is sent the whole model** when it opens and after each change, mostly to pass it on to the engine.

All but the look and the memory are read from the code, and the number that fit is estimated from the strips' heights; what a move and the window cost is measured ([What was measured](#what-was-measured)).

## From the user's side

**A small model.** Nothing is asked. Step 4 is one line, "All 3 states without a sensor are followed", with **Change**. The demonstrations and the tutorials take the same steps as now.

**A large model, the first time.**

1. **Model:** its name and counts ("1,240 states, 12 shared parameters"), and a search, instead of 1,252 chips.
2. **Source:** as now.
3. **Mapping:** as now, about the incoming readings only. A row whose suggestion is wrong opens the picker to search in, instead of a list of 1,240.
4. **What else to follow:** "1,235 states have no sensor. None is followed yet." The person adds the few they care about, or none, and opens the control room. The step never blocks, because a person often does not know what else they want to see until the twin leans.

**Watching it.** The bearing's strip turns amber. Its menu has **Show in model**, which brings the project window forward with the node glowing, and **Follow more here**, which opens the picker at that node's other states. A state followed from now on appears from the next move. Its past is drawn too, one point a move, since each move already keeps every state's value at its start.

**A plant, two hundred signals.** Step 5 has already sorted them into tabs: Boiler, Line 1, Line 2 and Cooling. The person renames one, moves two signals, and opens the control room. It opens at **Overview**, every signal one row, all in step. A valve on Line 2 sticks: the Line 2 tab shows an amber 1, its signal comes to the top of the Overview, and the event says so with **Show**. The operator, reading the Boiler tab, stays on it until they choose to go.

**The next day.** The same states are followed, kept with the project. One that has since been removed from the model is said as an event and dropped.

**One display or two.** The twin's window opens maximized, so on one display it hides the canvas. The setup therefore stays in the twin's window and goes to the canvas only when asked to (**Pick on the canvas**), with a way back. With two displays, pointing in the twin's window makes the canvas glow beside it.

## Step 4: what else to follow

- **States only.** Inputs are step 3's, and the parameters the estimator tracks stay in the engineer's view.
- **At or below the threshold** (open decision 1), every state without a sensor is followed, as now, until the person changes it. **Above it**, none is until added.
- **The person's choice, once made, is kept as made.** A model that grows does not add to it or take from it. A model that grows past the threshold with no choice made goes to none at the twin's next start, and the twin's events say so.
- **A state the twin needs for itself** is always reported: one an input's forecast follows ("From the model"). It gets a row only if it is followed.
- **A state measured later** (mapped in step 3) leaves step 4's list, since it has a strip of its own.
- **Following is for showing only.** The engine computes every state either way, and the moves, the corrections, the warnings and the forecast are the same.

It is kept in the project's twin setup as `live.follow`, a list of state ids; absent means no choice made. It may be changed while the twin runs, in the operator view too, since it does not change the twin.

## Step 5: tabs

Following and showing are two things: what is followed can be large, but a person reads only a handful of plots at a time. A control room's answer is one screen for each part of the plant, and it is the answer here: **tabs**, each holding what a person wants to see together.

**A twin of up to eight measured signals has no tabs and no step 5**, and its room stays one column. Any room may be given tabs, from its menu: **Arrange in tabs…**.

**Above eight, step 5 is there, already filled in**, and can be left as it is. The tabs come from the first of these that gives more than one:

1. **The model's subsystems:** each measured signal under the top-level subsystem of the state it maps to, and the rest under a tab with the project's name.
2. **The source's own paths:** an MQTT topic or an OPC UA tag usually says the area (`plant/line2/valve`), so the first part of the path that differs.
3. **Neither:** one tab. Signals are not cut into eights under names that mean nothing.

Each tab says how many strips it has and about how many fit. A tab with more scrolls, as the column does now.

**What a tab holds:** measured signals, followed states and inputs.

- A followed state is drawn as a strip: the model's line, its spread and its forecast, on the same time axis as the readings. To start with, followed states are in no tab and stay under **What the twin infers**.
- A tab starts with the inputs whose shared parameter is used in its subsystem. One that is used in several is in each.
- Anything may be in several tabs. **Pin to the top** comes to mean the top of every tab, for what matters everywhere.
- Taking a signal off a tab leaves it in the twin, judged and in the Overview.

**Arranged in one place, opened from two.** Step 5 and the room's **Arrange in tabs…** are the same panel: the tabs, what is in each, and the picker to add. It must open in the room too, since going back to the setup stops the twin, and people often see what belongs together only once it runs. In the room a strip may also be dragged onto a tab, and its menu offers **Move to…** and **Also show in…**. Arranging is the operator's, as pinning and hiding are now.

### The room with tabs

- **The tabs are a row at the top of the column**, over the strips, with the legend beside it. The sidebar stays beside every tab. A row too long to fit scrolls, with a list of all the tabs at its end. Left and right, Home and End move along it, as along the app's other tabs.
- **Overview is always the first**, and where the room opens, so that whoever comes on shift starts with the whole. It has a row for each measured signal (name, latest value, sparkline, jumps against the tolerance, state) and each input, grouped by tab, with a search. What leans or is past the warning is at the top, worst first. A row opens its signal's tab at its strip. The rows hold still while the pointer or the keyboard is among them.
- **Each tab counts what leans and what is past the warning** among its signals, in amber and red and in two shapes. The count follows the drift the events report, not a strip's own colour, which also turns amber for one large jump, so that it does not flicker.
- **A tab never opens by itself.** An event about a signal gains **Show**, and the health bar's drift opens the Overview.
- **Every signal is judged, in view or not**, as a hidden one is now. The counts, the health bar and the events are always about now, also while the plots are scrubbed back.
- **The time is one for all the tabs:** the span, the scrubbing and the axis, worked out over every signal as now. Changing tab keeps the moment being looked at.
- **What the twin infers** keeps every followed state in the sidebar, less those drawn on the open tab, with a search once they do not fit.
- **Try something** draws what was tried on every tab, its inputs being the open tab's first. Its engine reports the measured states alone today, and has to report the followed ones drawn as strips.
- **The engineer's rows** for each signal and input are the open tab's, with **All**. On the Overview they are all.

### Drawing it

- **Only the open tab's strips are drawn**, and of those only the ones in view. One column without tabs gains this too.
- **Changing tab draws the new strips** from the record ([Where the data lives](#where-the-data-lives)), and lets go of the old plots and their data.
- **What is drawn is thinned** to the plot's width, with the lowest and the highest of each stretch kept, so that a spike is never thinned away.

### Kept with the project

`layout.tabs` is a list of `{ name, items }`, each item a signal by its name in the twin (measured or an input) or a state by its id. It sits beside `order`, `pinned`, `tall` and `hidden`, which go on meaning what they do for a room without tabs.

- **The open tab is not kept.** Looking around should not mark the project as changed, and a shift starts at the Overview.
- **A room already kept with a project** stays one column, whatever it has, and its menu offers the tabs. Arranged in tabs, its hidden signals are in no tab, and its order and pinned signals are kept.
- **A signal no longer mapped, or a state no longer followed,** leaves its tabs. A signal mapped since goes to the tab of its subsystem or path, and otherwise to the first.
- **An older Konjugate** shows one column, and drops the tabs if it saves the project.

## The picker

One searchable picker, used wherever the twin asks for a state or a parameter: a mapping row's target, step 4, a tab's contents in step 5, **Follow more here**, the state an input's forecast follows, and the engineer's drift rows.

- Grouped by subsystem and node, and only the rows in view are built.
- Searched by the words of the node's name, the state's name, its symbol and its unit, as the mapping's suggestions already read them.
- In a mapping row, the suggestions come first with their reasons, and a unit that cannot match is marked.
- Used from the keyboard throughout.

## The node glows

- **Pointing at a state, or reaching it with the keyboard,** makes its node glow on the canvas: an outline as well as a colour, held still for a person who asks for less motion.
- **A node inside a subsystem** makes the nearest box in view glow, with **Go inside** offered. Pointing never changes what the canvas shows.
- **A parameter** makes its relationship glow, or the node whose equation it is in. A shared parameter makes every place that uses it glow.
- **Show in model** (on a strip, an input and a row) goes further: it brings the project window forward, goes into the subsystem and brings the node into view.
- **Pick on the canvas** brings the project window forward with a banner, "Choosing what the twin follows · 4 chosen", and **Back to the twin**. Clicking a node offers its states. The model cannot be edited while picking. Picking a relationship's end node already works this way, and the ring shown on the canvas already goes into a subsystem.

A glow is not a selection: it opens no card, is not an edit, is not in the undo history and is not saved.

## How it looks

The twin's window should look like a part of Konjugate, as Results mode does. Compared with the project window, both running, on 1 December 2026:

| | The project window | The twin's window today |
|---|---|---|
| **Frame** | Title bar, then a 44 px toolstrip: grouped tools on the left, readouts and **Run** on the right | Title bar, then a page: status chips as pills and a row of text buttons, no toolstrip |
| **Background** | Near black (`#081018`) | Navy (`#08111f`), so the two differ side by side |
| **Panels** | Cards over the canvas, a small label over the title, tabs underlined in the accent | Boxes laid out on a page, headings in capitals |
| **Time** | A bar at the foot with a wide timeline | A 160 px slider at the top right |
| **Setup** | Settings: a list on the left, its content on the right | A long form in the middle, numbered circles, one large button |
| **Colour** | Teal for what can be used, orange for a warning, red for an error | Green for in step, amber for leaning, orange for the readings and the jumps |
| **Interface size** | A− and A+ | None of its own |
| **Styles** | `src/renderer/styles.css` | `src/twinWindow/twin.css`, with colours, buttons, fields and window controls of its own |

The colours do more than look foreign. The readings and the jumps are drawn in an orange (`#e0894c`) close to the amber that means leaning, so a room with nothing wrong is full of warning colour. The faintest text has a contrast of 3.1 to 1, under the 4.5 to 1 that small text needs.

Today:

![The control room today, with the house demonstration](images/twinRoomToday.png)

Proposed (a drawing, not the app; its plant and numbers are made up):

![The proposed control room, with tabs and the project window's toolstrip, cards and time bar](images/twinRoomProposed.png)

![The proposed setup, with the steps listed on the left](images/twinSetupProposed.png)

### The room

- **The same title bar:** Konjugate, the project's name, a **Live twin** badge, A− and A+, and the same window controls.
- **The same toolstrip:** Setup and Show in model as tools, **Operator** and **Engineer** as one switch, **Try something**; on the right the health as readouts like **Model valid**, and **Stop** where **Run** is.
- **The strips sit on the background**, as a model sits on the canvas, with no box around them. The tabs are the node card's.
- **The sidebar is cards:** **What it infers** and **Events**, with the node card's header and border. **Engineer** is one card in their place with tabs (Tune, Signals, Inputs, Timing) instead of one long scroll. What it infers stays above it, as now.
- **Time is a bar at the foot** with a start and an end ([The time bar](#the-time-bar)), as wide as the strips and under their axis, covering none of them.

### The time bar

Results mode shows one instant of a run that is over, so its timeline has one playhead. A strip shows a stretch of time that goes on: some of the past, now, and the forecast. One playhead cannot say that, and neither can today's slider, which chooses a move, beside a **Show** menu that chooses a length. The bar shows both as one thing, the stretch shown within the whole record.

- **The bar is as wide as the plots, and its now is under theirs.** Right of now is the forecast at the plots' own scale, so that while following now the bar's now and forecast are under the plots'. Left of now is the record up to now, squeezed into what is left, with **the stretch shown marked on it by a handle at its start and one at its end**. The scale changes at now, which a line marks; that is the price of the record and a forecast at the plots' scale on one bar. Looking back, the plots' now is a past move's, marked on the record by the end's handle.
- **Within it**, the record is filled up to now and the forecast dashed after it, and along the record are the stretches when a signal leaned or passed the warning, so that there is something to aim for.
- **Dragging the start** shows more of the past or less. **Dragging the end** looks back: it goes from move to move, and the stretch ends with that move's own forecast, as scrubbing does today. **Dragging between them** moves both and keeps the length.
- **Following now** is on while the end is at the latest move: the stretch moves along with the twin and keeps its length. Looking back turns it off. Clicking the forecast on the bar, or End on the end's handle, returns there.
- **The lengths offered today stay as buttons** (15 minutes, Recent, 6 hours, Everything, and the rest in a menu). Everything puts the start at the first reading and keeps it there as the record grows.
- **A long record** (a motor's twenty seconds in a day) would leave a stretch too thin to take hold of. The record left of now then reaches back only so far that the stretch shown is a fortieth of the bar (and always to the part looked at), its left end faded, with how much lies before it said. Everything shows it whole.
- **How far back** the end goes is the first move in the record. The start may go before that, to readings with no moves, and that part of the bar is fainter.
- **Try something** lengthens the bar past the forecast to where it has run.
- **From the keyboard** each handle is a slider that says its time: arrows go a move, Page Up and Page Down the length shown, Home and End the ends of the record.

The start is kept as `layout.span` is now, which already takes any number of seconds, and is written when a drag ends. Where the end is looking is not kept, as now.

**It is drawn with Results mode's parts**, docked under the strips rather than floating over them: the same slim rail, with a round thumb for each handle and the stretch shown between them; under it the same badge (**Live** · Following now, or **Looking back** · 3 moves ago), the time looked at and what is shown of the record in the same monospace readouts, and the lengths in the same capsule. The axis under the strips is as wide as they are, keeping clear only what a scrollbar takes, so that the bar, drawn from the axis's plot area, is under the plots to the pixel. Results mode's step buttons are left out: the twin has nothing to play, a move is stepped to with the arrows on the end handle, and the end of the bar, clicked or dragged to, is now. The parts are one set of rules in [interface.css](../../src/interface.css), which Results mode's timeline uses too.

### The model in the room

Each strip, row and input carries **a swatch of its node's colour on the canvas**, so that the blue Bedroom is blue in both windows. With the glow and **Show in model**, that is what ties the room to the model. A shared parameter, which has no one node, has an outline.

The canvas itself is not shown in the room. It would be a second canvas to keep in step, and it would take the room the plots need.

### The setup

Laid out as Settings is: **the steps on the left**, each with a tick once done and what was chosen in it, and the steps on the right on one page, the step being read marked on the left as the page scrolls (decision 10). **Open the control room** is in the toolstrip, where **Run** is, and is ready as soon as the mapping is, so steps 4 and 5 cost no clicks. Finding the signals goes on to the mapping by itself.

### Colour and type

- **Colour is for what needs attention.** In step has no colour of its own: the bar down a strip's left edge is there only when it leans (the project window's orange) or is past the warning (its red), each with a shape and words.
- **The plots' colours are the ones Konjugate already uses** (below). The readings' orange is a deeper one than the warning's, and a warning always has a shape and words too.
- **Teal is for what can be pressed or is chosen**, as in the project window.
- **Type keeps its size.** The project window goes down to 7 px, which a control room cannot be read at: the twin takes its typeface, weights and spacing and stays at 11 px and more, 17 px for a signal's value.
- **Text has a contrast of at least 4.5 to 1**, and lines and shapes 3 to 1.

### The plots' colours

A strip makes the same comparison as the tuning card's review of a measured signal against the model, which has its colours already ([resultPlot.mjs](../../src/renderer/resultPlot.mjs)), chosen with a check for colour blindness against a panel's surface. The twin takes them as its defaults:

| In a strip | Today | Proposed | Where the project window uses it |
|---|---|---|---|
| Measured | `#e0894c` | `#d95926` | Measured, in the review of a tuning |
| Model, and the forecast dashed | `#4b8fe2` | `#3987e5` | Simulated, in the same |
| The band | the model's, at 18% | the same of the new | |
| Jumps | orange | the model's blue | The residual, in the same |
| Input, and what was tried dotted | `#9b8cf0` | `#9085e9` | The results palette's violet |
| More than one series | | The results palette, in its order | Runs compared in Results mode |
| Plot background, grid, zero line, labels | transparent, `#17252f`, none, `#9fb2bb` | `rgba(7,15,21,.52)`, `#1d303a`, `#2b414c`, `#8297a1` | Every result plot |

The measured orange is told from the warning's (`#ed9f52`) three times as well as today's is from that same orange: a colour difference (CIE76) of 31, against 10. It has a contrast of 4.9 to 1 on the background.

The values are in several places: the review's pair and the plots' layout in `resultPlot.mjs`, the results palette in `renderer.mjs`, and the twin's in `room.mjs` and `common.mjs`. They go to one module (`src/plotColors.mjs`) that both windows read. A node's own result plot names no colours and so has Plotly's defaults (`#1f77b4`, `#ff7f0e`). They are left as they are here; whether they should come from the same palette is the project window's question.

### One source for both

A stylesheet of shared parts (`src/interface.css`), read by both windows: the colours, the window controls, the toolstrip and its groups, readouts, buttons, fields, tabs, cards, menus and scrollbars. The parts are moved out of `styles.css` unchanged, so that the project window looks the same before and after, and `twin.css` keeps only what is the twin's own. The program editor's and the guides' windows can follow later.

The interface size is kept for both windows. Whether the twin's window takes the project window's today is to be checked first, since both are read from files and the browser may keep one zoom for them.

Element ids stay, since the tests and the tutorials' rings find things by them. The time slider and the **Show** menu go, with the tests that use them changed. The tutorials' words that say where something is ("the slider at the top", which the time bar replaces) are read through again.

## What the twin's window is given

The window gets what it lists, and the model goes from the project window straight to the engine's side.

| The window uses the model for | Given instead |
|---|---|
| Listing and matching signals | Each state and shared parameter: id, name, node, description, subsystem, unit, symbol, starting value |
| The engineer's sliders and what is tracked | The tunable parameters, with their bounds |
| The time step, and which states an input may follow | What the project window works out for it |
| Which tab a signal and an input start in | Each state's path of subsystems, and where each shared parameter is used |
| A change in the model | What changed, in words, and a revision number |
| Starting, and **Apply to the twin** | Nothing: the main process asks the project window for the model, as text |
| A refit | Nothing: the main process plans and runs it, and the window gets the values found |
| A scenario kept | Nothing: the session holds the model it runs |

- **The twin's own copy** is the session's. The canvas may move on, and the running twin keeps its version until a change is applied.
- **What changed** is worked out in the project window against a small record of the version the twin runs (its values, states and relationships), as `describeChange` does against the whole model today. Moving a node is still no change.
- **The revision** is sent back with Start and Apply. If the model has changed since the window was told, the mapping is checked again before the twin starts, and a mapped state that has gone is said.

The text sent today when the model changes goes away with this, so sending text at the opening too is not worth building first.

## While it runs

- **The reported states** become the measured ones, the followed ones and those the twin needs itself.
- **Changing them** starts the engine again from the latest move, as recovering from a failed engine does, keeping the estimator's members. A test must show that the moves after it are the same as without it. If they are not, the engine's session gets a command to change what it reports.
- **The rows** under **What the twin infers** are updated in place, where today all of them are rebuilt at each move.
- **No limit on how many may be followed.** A person who follows hundreds is told what it costs: some 4 MB of record an hour for each hundred states, with a move every 20 s ([What was measured](#what-was-measured)).

## Where the data lives

A twin is meant to run for days. What it holds in memory should depend on its window and on what is on the screen, not on how long it has run.

### As it was, and with the session made lean

Measured on 1 December 2026, on the session the app uses with the tank's model (three states, one input and one sensor read once a second, a move every ten seconds), data pushed as fast as it goes:

| Data so far | Memory, before | A move, before | Memory, lean | A move, lean |
|---|---|---|---|---|
| 1.1 h | 74 MB | 2.6 ms | 2 MB | 0.6 ms |
| 4.4 h | 1,026 MB | 17.4 ms | 5 MB | 0.6 ms |
| 23.3 h | stopped at a limit of 1,500 MB, soon after 4.4 h | | 22 MB | 0.6 ms |

- **Each move kept a copy of every input reading since the start**, so memory grew with the square of the time. It now keeps its own window's.
- **Every look at a signal's readings copied, filtered and sorted all of them.** They are kept in order now ([readingSeries.mjs](../../src/readingSeries.mjs)), and a look is a search.
- **Every move was kept whole.** In the app the last two are, and of an older one only what running again from it needs. The moves are the same: 600 random runs of late, bad and corrected readings, refits, changes to the model and skipped moves gave the same commands to the engine and the same results before and after.

What is left:

- **The session holds its last 500 moves** (to 750, let go of half as many again at a time) and the readings those need, a day of them for an input, whose forecast may repeat the last day; what came before is brought back from the record when a reading comes late enough to need it. For the tank that is 10 MB after one day and the same after three and a half; a move takes 0.6 ms, and 1.9 ms once there is a day to repeat. A model with programs' memory or providers' states holds every move, as before, since the record does not have those.
- **The window kept the readings again**; it now holds each signal's latest 4,000 to 8,000 and what it infers over the moves it holds, and draws what came before from the record ([twinRecord.mjs](../../src/twinRecord.mjs)). It still holds a thousand moves with their windows, forecasts and inferred states (14 KB a move for the tank).
- **Opening a log** reads the whole file as text in the window, passes it to the main process and turns every row into an object there.
- **What arrives from a broker, a server or a script is already on disk**, in a data log in the `recordings` folder. A followed file is on disk too. The engine already forgets what it no longer needs.

### Three places

| | Holds | Bounded by |
|---|---|---|
| **The session** (main process) | What the next moves need | The window |
| **The record** (disk) | Everything | The disk, and what the person keeps |
| **The window** | What is drawn | The strips in view and their width |

**The session** needs the readings back to its anchor and the one in force there, and the last few moves for the trends. Readings are kept sorted as they come, so that a look at them is a search. What is said about the whole run (moves made, time taken) is counted as it goes. For a reading that comes late it goes to the record, which has the readings and the state each move started from.

**How late a reading may come and still be applied depends on the system**, so it is a setting and not a number chosen here: a logger that uploads once a day needs a day, a motor has no use for a minute. Applying one means running the model again from before it, so what it costs is time, not memory:

- **Automatic**, to start with: as late as the twin can run again without falling behind, from how long its moves take. A slow system with a fast model goes back days, and a fast one seconds.
- **Up to a time the person gives**, or **never**, under **Engineer**, Signals.
- **One later than that** is recorded and said as an event, with how late it was and **Apply it anyway**, which says about how long it takes and lets the twin fall behind. Where many come late, the event says how late they usually are, so that the person can choose a time that fits.
- **With the estimator**, one from before its last analysis is not applied, as now.

**The record** has two parts, each with one writer:

- **The readings are in the data log**, written by the app as today, whether the engine is there or not. People can read and replay it. A log's rows only go forward in time, so a small index of every so many rows' times and places is enough to read any stretch of it. A reading that came too late for the log, which is only counted today, is in the second part.
- **What is computed is in the engine's own result files**, KJR 3 ([Results written as they grow](growingResults.md)): the model's line, the state each move started from, and, sent to it by the app, the jumps, the trends, the estimator's bands and the events, with a low and a high of every stretch.

**An old move's forecast is not stored: it is run again.** A move can already be repeated from the state it logged, to the bit (`freshRunFor`, checked in [liveTwin.mjs](../../tests/engine/liveTwin.mjs)), which takes one window and one forecast. With the estimator, whose band comes from its members, the band is stored thinned instead. Each version of the model the twin ran is kept once.

**The window** asks for what it draws: these signals, from here to there, this many points. The answer comes from whichever length of stretch is near a point a pixel, and from the log itself when zoomed in. Eight strips 1,200 pixels wide are some 40,000 numbers, whether they show an hour or a month. At each move it is sent the new stretch of the strips in view, and for every other signal one line: its latest value, its jump and whether it leans. The Overview and the tabs' counts need no more.

### How it is kept

- **As KJR 3 is:** written as it goes, only ever added to, read while it grows, and opened after a crash up to its last whole block.
- **Outside the project file**, in `recordings` beside it, as now. The project keeps its 500 events and the record's name, and stays small.
- **Nothing is deleted by itself** (decision 15). The twin says how large the record is and how fast it grows, warns at 10 GB and at 5 GB left on the disk, and can be told to keep only so many days. With no room left it stops recording, says so and runs on.
- **The computed part can be deleted without losing a reading.** The past moves go with it.
- **A log opened as a source is read as it plays**, by its path. One with no path (dropped text) is read whole as now, up to 100 MB.

### What it should come to

Estimates, to be measured in step 1 and held to by tests:

| | Budget |
|---|---|
| The session, tank read once a second | Under 50 MB, the same after a day as after two hours |
| The window, eight strips in view | Under 150 MB more than an empty one, the same |
| A move's time outside the engine | Under 5 ms, the same |
| Changing tab, or dragging the time bar | Drawn within 200 ms |
| Disk, 200 signals once a second | Some 150 to 300 MB a day, most of it the log |

### What was measured

Step 1, on 1 December 2026, on an 8 GB MacBook Air M1. First without the window, while the computer was in use for other work, so that some memory was in swap throughout (the tables below); then again with nothing else running, today's twin against the twin before step 2, and with the window, of which only part was run. Each model is a chain of heated masses, five of them measured, the first heated from one input; the twin moves every 20 s over a window of 60 s and a forecast of 60 s, at a time step of 1 s, with a record and its last 500 moves kept. An hour of data, 181 moves, run three times in a mixed order; the medians are given, and the three were within a few per cent of each other. What the window is sent is the move's event, as the main process sends it. The scripts are not kept in the repository.

| States, followed | A move | Of which the engine | Sent to the window a move | Record an hour | The session's memory after an hour |
|---|---|---|---|---|---|
| 30, all | 2.4 ms | 1.0 ms | 100 KB | 2 MB | 4 MB |
| 100, all | 5.7 ms | 2.3 ms | 288 KB | 5 MB | 6 MB |
| 300, all | 16.5 ms | 6.1 ms | 822 KB | 13 MB | 8 MB |
| 1,000, all | 57 ms | 20 ms | 2.7 MB | 38 MB | 22 MB |
| 1,000, 30 | 12.6 ms | 10.9 ms | 122 KB | 5 MB | 6 MB |
| 1,000, none | 10.9 ms | 10.3 ms | 42 KB | 3 MB | 5 MB |

- **The engine is not where a large model costs.** Most of a move's time is the app taking up and sending states nobody asked for: with 1,000 states, following none makes a move five times quicker and what is sent sixty times smaller.
- **The record does cost.** Every state of 1,000 followed is some 900 MB a day on the disk, and of 30 some 50 MB.
- **The session's memory stays small**, and grew little between the half hour and the hour.

With the estimator (32 members), the model's size is what counts, and what is followed hardly does:

| States | A move, all followed or none | Of which the engine |
|---|---|---|
| 30 | 36 or 32 ms | 14 ms |
| 100 | 92 or 78 ms | 42 ms |
| 300 | 280 or 241 ms | 151 ms |
| 1,000 | 1.24 or 1.14 s | 0.84 s |

So a twin of 1,000 states with the estimator moves at most about once a second, and choosing what to follow does not change that.

Many measured signals, on 300 states with none followed:

| Measured signals | A move | Sent to the window a move | The session's memory at half an hour and an hour | Record an hour |
|---|---|---|---|---|
| 5 | 3.9 ms | 36 KB | 3 and 4 MB | 1 MB |
| 20 | 5.2 ms | 129 KB | 6 and 10 MB | 4 MB |
| 50 | 7.8 ms | 315 KB | 13 and 22 MB | 8 MB |
| 200 | 24 ms | 1.3 MB | 46 and 80 MB | 30 MB |

The memory grows until 500 moves are kept, past the hour measured; at 200 signals it should come to some 200 MB, estimated, not measured.

A model of 43 MB (1,000 states, with a mesh) took 450 ms to its first move where the same model without the mesh took 100, and its engine 101 MB where it took 18; its moves cost the same. Handing that model about in the app took 17 ms as an object, 7 ms as text and 95 ms to put in a `.kjt` for the engine: the half minute the contact model held the project window for was not the copying alone.

What this settles, and what not:

- **The threshold** (decision 1). On the app's side, following every state is affordable to some 100. The record and the window argue for less, and the window is not measured yet: 30 is kept until it is.
- **Tabs above eight signals** (decision 5). Depends on drawing, not measured. Of the data, 50 signals cost little and 200 weigh on memory.
- **The budget's "a move's time outside the engine, under 5 ms"** is met with what is followed kept small, and missed by every state of 1,000 followed (37 ms).

Again with nothing else running, today's twin against the twin before step 2 (an hour of data, three rounds; the moves' times as above, within a few per cent):

| | A move, before → now | The session's memory after an hour, before → now |
|---|---|---|
| 30 states, all followed | 5.0 → 2.4 ms | 88 → 4 MB |
| 300 states, all followed | 19 → 17 ms | 551 → 8 MB |
| 1,000 states, all followed | 58 → 56 ms | 1,746 → 22 MB |
| 300 states, 200 measured signals | 70 → 22 ms | 719 → 80 MB |
| 1,000 states, with the estimator | 1.27 → 1.27 s | 257 → 21 MB |

Before step 2 the memory doubled between the half hour and the hour; now it hardly grows.

**The window**, the hour played as fast as it goes, one round (it was stopped there, so these are single readings):

| | Played in | The window busy | Its slowest frames | Drawn again after a change |
|---|---|---|---|---|
| 30 states, 5 signals | 15 s | 14.9 s | 0.27 s | 0.40 s |
| 100 states, 5 signals | 17 s | 16.6 s | 0.25 s | 0.40 s |
| 300 states, 5 signals | 30 s | 28.5 s | 0.28 s | 0.49 s |
| 300 states, 50 signals | 191 s | 190 s | 1.2 s | 5.1 s |
| 300 states, 200 signals | not done in 10 minutes | | | |

The twin before step 2 took 35 s for 300 states and 5 signals. **The window is where a twin is slow**, not the engine: it is busy for nearly all of a fast playback whatever the model, since every move draws everything again, and how long it takes grows with the strips, not the states. A move every 20 s live leaves it time enough for a few strips; fifty do not fit, and two hundred do not keep up. So the drawing comes before the look, and with the tabs: only what is in view is drawn, at most once a frame, a move's points added to a plot rather than the plot made again, and rows changed in place ([Order of work](#order-of-work)). Not measured: the window with 1,000 states, and the contact model, which is not in the repository. The new room is to be measured when it is built, and improved from there.

**The new room**, measured on 1 December 2026 with nothing else running, the same hour played as fast as it goes, three rounds (medians). Twenty signals or more open at the Overview; the chain has no subsystems, so they are all in one tab, opened afterwards:

| | Played in, before → now | The window busy | Drawn again after a change | The tab opened (its strips) | Drawn again in the tab | Its memory at most, before → now |
|---|---|---|---|---|---|---|
| 30 states, 5 signals | 15.9 → 1.4 s | 0.7 s | 0.45 s | | | 653 → 448 MB |
| 100 states, 5 signals | 18.1 → 1.9 s | 0.7 s | 0.41 s | | | 596 → 448 MB |
| 300 states, 5 signals | 30.5 → 3.5 s | 1.4 s | 0.42 s | | | 786 → 490 MB |
| 1,000 states, 5 signals | 8.9 s | 2.6 s | 0.41 s | | | 551 MB |
| 300 states, 20 signals | 3.7 s | 0.4 s | 0.06 s | 0.63 s (20) | 0.45 s | 492 MB |
| 300 states, 50 signals | 191 → 5.1 s | 0.7 s | 0.07 s | 1.6 s (50) | 0.49 s | 1,102 → 607 MB |
| 300 states, 200 signals | not done → 18.4 s | 14.4 s | 0.13 s | 9.3 s (200) | 0.65 s | 952 MB |

The window is no longer where a twin is slow: an hour plays in a few seconds, and with up to fifty signals the window is busy for under a second of it. What is left is a room of very many signals: a tab of 200 strips takes 9 s to open, and with 200 signals the window is busy for 14 of the 18 seconds the hour takes to play, while showing the Overview; which of its parts that is has not been measured yet. A plant's subsystems or its source's paths cut such a room into tabs of a few dozen; a single tab of hundreds is what the chain, with neither, makes. Finding what keeps the window busy with 200 signals, and building a strip's plot only when it first comes into view, as its drawing already waits, are the next steps should a room of that kind turn out to be common.

**Again on 2 December 2026**, after the log was read once for all its signals, what is hidden no longer drawn, a tab drawing the strips on the screen first, the events sent as text and a move sent whole only for the strips drawn; the same cases, three rounds (medians):

| | Played in, 1 → 2 December | The window busy | The tab opened (its strips) | Its memory at most |
|---|---|---|---|---|
| 30, 100 and 300 states, 5 signals | 1.4, 1.9 and 3.5 s → 1.4, 1.8 and 3.4 s | the same | | the same |
| 1,000 states, 5 signals | 8.9 → 8.6 s | the same | | the same |
| 300 states, 20 signals | 3.7 → 4.1 s | 0.4 s | 0.63 → 0.27 s (20) | 521 MB |
| 300 states, 50 signals | 5.1 → 4.2 s | 0.7 → 0.6 s | 1.6 → 0.29 s (50) | 582 MB |
| 300 states, 200 signals | 18.4 → 8.4 s | 14.4 → 3.5 s | 9.3 → 0.5 s (200) | 879 MB |

A room of two hundred signals now plays its hour in under nine seconds and opens a tab of all of them in half a second, its window busy for less than half of the playing.

### What was built of the new room

Step 5, on 1 December 2026:

- **The drawing** ([room.mjs](../../src/twinWindow/room.mjs)): drawn at once while the window keeps up, and moves that come faster drawn together, so that drawing never takes more than about half the window's time; a strip, an input or a row out of view drawn when it comes into view; a strip keeping each move's stretch of the model; the rows of what the twin infers changed in place. The interaction test of a long log went from 37 s to under 5 s.
- **The look**: the plots' colours from [plotColors.mjs](../../src/plotColors.mjs), read by the project window's result plots and branches too; the shared parts in [interface.css](../../src/interface.css), moved from the project window's styles unchanged (every one of its 2,639 elements has the same computed style before and after); the room's toolstrip, with Operator and Engineer as one switch and the health as readouts; the strips on the background, with no colour while in step; the sidebar's cards; A− and A+ for the twin's window alone; the setup's steps listed on the left.
- **Tabs** ([twinTabs.mjs](../../src/twinTabs.mjs), [tabs.mjs](../../src/twinWindow/tabs.mjs)): suggested above eight measured signals from subsystems, the source's paths or as one tab; kept as `layout.tabs`; the Overview first, with what needs attention at the top and a search; each tab's counts in two colours and two shapes; **Show** on a signal's events; the health bar's drift opening the Overview; the keys along the tabs; arranged from the setup's fifth step or the room, or turned back to one column.
- **The time bar**: the whole record with the stretch shown marked on it by a handle at each end, the moves when the twin leaned or passed the warning, the forecast and now; the start dragged for more of the past or less (kept as `layout.span`), the end move by move, the stretch between them moving both; the lengths as buttons; each handle a slider from the keyboard. The slider of moves and the menu of lengths are kept, hidden, as the controls the bar sets, so the tests and tutorials that use them are unchanged.

Built afterwards, on 1 and 2 December 2026: the bar's now under the plots' now and a long record's latest part (above, [The time bar](#the-time-bar)); **a swatch of the node's colour** on each strip, input, row of the Overview and of what the twin infers, a shared parameter's an outline; **a followed state as a strip**, from beside it under **What the twin infers** (with no tabs, in the column, kept as `layout.strips`; with tabs, in the tab chosen, kept in its list as `state:<id>`), drawn from what the twin infers, its record before that and the move's forecast, and gone from the list while it is a strip; **Move to…** and **Also show in…** on a strip's menu, and a strip dropped on a tab moved there from the tab open, with Option held shown there too; **the engineer's rows** for each signal and input the open tab's, with **All**, those of other tabs hidden, not left out, so that their settings still count. **Try something** draws what was tried on a followed state's strip too, its engine reporting the followed states beside the measured ones. **A move is sent whole only for the measured signals drawn as strips** (the column, or the tab open): for the others only their readings, which the Overview's rows need, with neither the model's values over the window nor the forecast; a strip drawn later takes the model's line for the moves that came without it from the twin's record, and its forecast from the next move. The room says which are drawn when that changes, and again at a move until the twin has taken it, since the room opens before the twin's session is made. The new room is measured ([What was measured](#what-was-measured)): what is left is a room of very many signals.

### What was built of the picker and the glow

Steps 6 and 8, on 1 December 2026:

- **The picker** ([picker.mjs](../../src/twinWindow/picker.mjs)) takes over a list's own select, which stays, hidden, as the value the window reads and sets: the mapping row's target and the state an input's forecast follows. Grouped by subsystem and node, searched by the node's name, the state's, its symbol and its unit, the suggestions first with their reasons, a unit that cannot match marked, only the rows in view built, and the keyboard used throughout. Step 4's list and the room's are headed by subsystem; the engineer's drift rows, past twenty states, by a search, those with a value always shown.
- **Step 1 of a large model** (above 40 states and shared parameters) gives its counts and a search in place of a chip for each.
- **The glow**: pointing at a strip, an input, a row, a mapping row, a state in a list or the picker, or reaching it with the keyboard, makes its node glow on the canvas, or the box of the subsystem in view that holds it; a parameter, the nodes whose equations use it and the ends of the relationships that do. An outline and a glow, held still for less motion; not a selection, an edit or saved.
- **Show in model**, on a strip's menu and beside an input and a row, brings the project window forward, goes into the subsystem, selects the node and brings it to the middle of the view, glowing a moment.
- **Pick on the canvas**, from step 4 and the room's list: the project window comes forward with a banner and the count chosen, the model locked as in Results; a node clicked offers its states (one with a sensor shown, not offered); what is chosen glows; **Back to the twin** brings the choice back, **Cancel** or Escape nothing.

Built afterwards, on 1 December 2026: **the picker for a tab's contents** (each tab lists what is in it, each with Remove, and adds from the picker, grouped by subsystem and node), **Follow more here** on a strip's menu (the follow list opened at the strip's node's states without a sensor, **Show every state** widening it; a state followed only now is drawn from before, a point a move, from the state each move the session holds started from), and the time bar drawn with Results mode's parts. **Go inside** was left out ([Considered and left out](#considered-and-left-out)).

### What was built of the model's way to the engine

Step 7, on 1 December 2026:

- **The outline** ([twinOutline.mjs](../../src/twinOutline.mjs)) is what the window is given in place of the model: the states and shared parameters signals are matched to, each state's node and subsystems, the states each input sets, the outermost subsystem of each node that reads a shared parameter, the shared parameters' values and controls, the controllers' outputs, the tunable parameters with their bounds, and the model's own time step. The rules that read it are the model's own, given the outline: what may be followed ([twinSetup.mjs](../../src/twinSetup.mjs), `statesWithoutSensorIn`), what an input's forecast may follow ([inputForecast.mjs](../../src/inputForecast.mjs), `followableStatesIn`), matching, tabs and the time step. [twinOutline.test.mjs](../../tests/twinOutline.test.mjs) checks that the outline answers as the model does for the three twins the app ships.
- **A change** is said in words in the project window, against a record of the version the twin runs (`twinModel`), taken when the main process asks for the model and given the values kept from the twin since; a value kept from the twin is so not offered back as a change. The window is sent the outline, the words and the revision, a count of the model's changes.
- **Starting and Apply** send the revision; the main process asks the project window for the model as text (`modelForTwin` in [main.mjs](../../src/main.mjs)), which the twin window cannot ask for itself. A model changed since the revision the window gave has its mapping checked again before the twin starts, and a mapped state or input that has gone is said; on Apply, the session refuses such a change as before.
- **A refit** is planned and run in the main process on the session's own model, and the window is given the values found and what they were (`describeRefit`).
- **A scenario kept** is fingerprinted in the project window: with the model there as the twin runs it, or else with its record of the version the twin runs, so that the scenario says the model has changed since. The proposal had the session hold it; the project window's record serves as well and keeps the model off the bridge.

The model still goes through the bridge as text once when the twin starts and once for each change applied, and the outline once for each change, after a moment's quiet, while the twin's window is open.

## Order of work

Each step is of use by itself.

1. **Measure** (what a move costs is measured, [What was measured](#what-was-measured); the window is not), on the contact model and on models of 30, 100, 300 and 1,000 states: opening the window, a move's time, the memory after an hour of moves, the rows' drawing, the drawing of 5, 20, 50 and 200 strips, and changing from eight strips to eight others. This sets the threshold and the number of signals above which tabs are offered.
2. **The session made lean** (built): each move's inputs from its anchor on, the readings kept sorted and compactly, and of an old move only what running again from it needs. The readings and the states are still kept, so that a late reading is applied as it is today and the moves do not change; letting go of them comes with the record. By itself, since a twin that ran for a working day was at risk.
3. **The reported states and step 4**, with a plain searchable list (built): the part that makes a running twin of a large model usable.
4. **The record on disk** (built), which is step 6 of [its own proposal](growingResults.md#order-of-work).
5. **The new room** (built, but for what is listed under [What was built of the new room](#what-was-built-of-the-new-room)), built at once, since step 1 found the window the slow part: the drawing (only what is in view, at most once a frame, a move's points added to a plot, rows changed in place, what is drawn asked of the record and thinned), the look (the shared parts and colours, the room's frame, cards and time bar, then the setup) and tabs (the Overview, the counts and **Show**, then step 5 and arranging, then a followed state as a strip). Measured when built, and improved from there.
6. **The picker** everywhere, and step 1's counts and search (built, but for what is listed under [What was built of the picker and the glow](#what-was-built-of-the-picker-and-the-glow)).
7. **The model straight to the engine**, the refit and scenarios with it (built, as above).
8. **The glow, Show in model and Pick on the canvas** (built, as above).

Steps 2 to 7 are measured again against step 1's numbers.

## Tests

- **Unit:** which states are reported (below and above the threshold, with a choice, with a state an input follows, with one removed); `live.follow` read and kept; the window's summary against the model's; what changed, said the same as today; the tabs suggested from subsystems, from paths and from neither; `layout.tabs` read and kept, with what is gone left out; every text, status and series colour against its background, and the series' against the warning's and the error's, colour-blind vision included.
- **Pictures:** the project window's are the same before and after the shared parts are moved; the room and the setup at 900 × 600, at 1920 × 1080 and at the largest interface size.
- **Memory:** a day of data at once a second, in a test that fails when a move's time grows between its second hour and its last, or the session's memory grows by more than its readings and states do (by anything, once there is a record).
- **Record:** a stretch read from it is the same as from the whole log; a spike of one reading is seen at every length; a batch cut short, a full disk and a deleted twin record; a reading a day late applied from it, one past the time allowed said and then applied on asking; an old move run again gives the numbers it gave.
- **Engine:** the moves are the same with the session lean as before, late readings included; the moves are the same whatever is followed, with and without the estimator, and when it is changed while running.
- **Interaction:** a large model set up with nothing followed and started; a state followed while running, with its past; two hundred signals in tabs, where one on another tab leans: it is counted on its tab, at the top of the Overview and said with **Show**, the open tab stays open, and only its strips in view are drawn; scrubbed back, changing tab keeps the moment and the counts stay about now; tabs arranged in the room without the twin starting again; changing tab leaves the project unchanged; a room of eight signals and one already kept with more open as one column; the demonstrations and the twin's tutorials unchanged; pointing glows the node, and the nearest box for a nested one; **Pick on the canvas** and back; the time bar's start, end and middle dragged and moved by the keyboard, following now kept and left, a record longer than the bar shows, and the strips and the bar always giving the same start and end; the setup gone through with the keyboard alone; opening the window and changing the model send no whole model.

## Open decisions

1. **The threshold.** Proposed: 30 states without a sensor. Step 1 so far allows up to some 100 on the app's side; the window's drawing is still to say.
2. **Above the threshold, none or a few to start with.** Proposed: none, with the states of the nodes that have a sensor offered first in step 4.
3. **Whether the operator may change what is followed.** Proposed: yes, as with a strip hidden or pinned.
4. **Step 4 on a small model.** Proposed: one line with **Change**, so that the setup reads the same for every model.
5. **Above how many measured signals tabs are offered.** Proposed: eight, to be settled by the window's part of step 1.
6. **Where the tabs come from at first.** Proposed: subsystems, then the source's paths, then one tab, rather than empty for the person to fill.
7. **Where the room opens.** Proposed: at the Overview, rather than at the tab last open.
8. **What Pin to the top means with tabs.** Proposed: the top of every tab.
9. **The time bar, with a start and an end.** Proposed: as above, though with its buttons it takes some 110 px at the foot. Folded to the bar alone it takes 40, and on a small window it starts folded.
10. **Whether the setup shows one step at a time.** Settled: no. It stays one page, the steps on the left marking the one being read and going to it, since a large model's steps already give their counts, a search and a picker that builds only the rows in view, and reading down the page shows what each step leads to.
11. **Whether in step has a colour.** Proposed: none, so that a strip with nothing wrong shows only its readings and its model, and the readout says **In step**.
12. **Whether the twin stays a window of its own.** Proposed: yes, for a second display, and since the model can be edited beside a running twin. The other way is a mode of the project window, as Results is, which would look the most at home and lose both.
13. **How late a reading may be and still be applied.** Proposed: a setting that starts at Automatic, as above. Today there is no limit, whatever it costs.
14. **What the twin record is kept in.** Agreed: KJR 3, written by the engine, and the data log, written by the app. SQLite was considered, and can be had behind the same adapter.
15. **Whether anything is deleted by itself.** Proposed: no. A recording may be the only copy of what a plant did.

## Considered and left out

- **One column of strips and lines**, the first eight in full and the rest as rows, with what leans brought up above them. It mixes two sizes in one list, and what comes up pushes down what is being read. The Overview and the counts do the same without moving a strip.
- **A band of small cells along the top**, one a signal. The tabs' counts say how the parts are doing in less room, and the Overview says which signal.
- **Going to the tab that leans.** It takes the screen from a person in the middle of something, and with two leaning it would go back and forth.
- **Results mode's timeline for the room.** It has one playhead, for one instant, and its play button has nothing to do while a twin runs. Its look is taken instead ([The time bar](#the-time-bar)).
- **Go inside, offered on a box that glows.** Pointing is done in the twin's window, so the button would be in a window the person is not in, and the glow is let go of on the way there. **Show in model** goes into the subsystem in one click.
- **A database server for the record** (a time-series one, say). It would have to be installed and run beside a desktop app. A lab that has one is better served by reading from it as a source.
- **Keeping averages only.** A spike an operator needs to see would be averaged away.
- **More tabs so that each fits without scrolling.** "Boiler 2 of 3" says less than one Boiler that scrolls.

## Not part of this

- What a large model costs outside the twin: a model this size still takes about 2 seconds to save or check on an 8 GB MacBook Air.
- A tab in a window of its own, for a second screen: the next thing to want, once tabs are right. The twin's whole window can already go there.
- A redesign of the project window. Its smallest type, its faintest text and its node plots' Plotly colours are a question of their own.
- The records of earlier runs on the time bar. The record makes it possible, and a run starts with its own for now.
- What an ordinary run holds in memory, and spikes lost from its plots: [Results written as they grow](growingResults.md).
- Several signals drawn over one another in one strip (twelve joint angles, say). Useful, and later: first see how far tabs go.
- Choosing which states an ordinary run stores or plots.
- The web edition, which has no live twin.
