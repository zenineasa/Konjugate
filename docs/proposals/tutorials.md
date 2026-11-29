---
type: Proposal
title: Tutorials
description: Design for a searchable list of short, checked, in-app tutorials, opened from a Tutorials button just above Help & feedback, most of which start from an example Konjugate already ships, built by turning the guided tour into one tutorial among many.
tags: [proposals, onboarding, tutorials, examples, tour]
status: stable
implementation: complete
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Tutorials

**Status: built**, in the desktop and web editions, with twenty-six tutorials, in three waves and three since, between them covering every feature of the app (see [What the tutorials cover](#what-the-tutorials-cover)). Written down before any code, like [A guided first-model tour](guidedTour.md), so the entry point, the shape of a tutorial and the first few could be reviewed first; the decisions at the end were settled as recommended, and what changed while building it is said in place.

## The decision this rests on

The guided tour takes a new person from an empty canvas to a first run, and it works because it checks what the person did instead of trusting that they pressed Next. Everything after that first run was unguided: parameter tuning, controllers, data sources, the live twin, causal inference and the rest are explained in the docs and the example guides, but nothing in the app walked a person through them and confirmed they got there.

Tutorials are that tour, made general: many short, checked walkthroughs, each about one feature, found in one searchable list. Most do not start from an empty canvas. They start from an example Konjugate already ships, because a person learning parameter tuning should be tuning a model, not first building one, and because a shipped example is already reviewed, documented and tested.

Three rules shape everything below. A tutorial is **found from one plainly named button**, always in the same place. A tutorial **teaches one feature in a few minutes** and leaves the person with a model they can keep. And a tutorial is **played by an interaction test**, so a change to the interface that breaks one fails the build, not a user.

## Where people find them

A **Tutorials** button on the left rail, directly above Help & feedback, with its own icon and label, in both editions; on a phone, where the rail is hidden, the menu lists Tutorials and Help & feedback (which it had been missing). Help & feedback stays as it is: it is for reporting a problem, and folding tutorials into it would bury them in a dialog people open for something else.

The button opens a dialog with a search field at the top, focused, and the list below it.

- **Each entry** shows the title, one sentence on what the person will be able to do afterwards, roughly how many minutes it takes, and where it starts: "From an empty canvas" or "Starts from the Tank Calibration example". A tutorial the person has finished shows a "Done" tick; finishing one never hides or moves it.
- **With nothing typed,** the list is grouped: *Start here* (the first-model tour) first, then one group per area (Modelling, Results, Tuning and calibration, Control, Data and twins), in a fixed order, leaving out areas with no tutorial yet.
- **Searching** matches, locally and as the person types, against each tutorial's title, sentence, tags and the name of the example it starts from; every word typed must match, and a match in the title ranks above one in the tags, which ranks above one elsewhere. So "PID", "calibrate", "measured data" and "Tank Calibration" all find the right tutorial. Enter does nothing (it would otherwise submit the dialog and close it). Nothing is sent anywhere.
- **A tutorial only one edition can play** is shown in the other edition too, with "In the desktop app" in place of its Start button, so the list is the same everywhere. Ten are for the desktop app alone: branches and scheduled changes (the web engine keeps no checkpoints to fork or repeat from), steering by hand and driving with joysticks (they need a run that takes commands while it goes), programs in relationships (a process of their own, with Python or a compiler), the model assistant, extensions (add-ons open windows of their own), and the three live-twin tutorials (the twin's own window). A tutorial both editions play can still say something for one edition only (`desktopText`, `webText`, added to a step's text) or have a step for one edition (see below): "Keep and share your work" saves the project with its results on the desktop, and on the web saves the model, its results kept in the CSV exported just before, since the web edition does not save results in a project.

The first-model tour is the first entry of this list. The Welcome window's "Take the 3-minute tour" card and the first-launch start stay exactly as they were; they are two more ways into one tutorial.

## What a tutorial is

A tutorial is a module under `src/tutorials/`, shared by both editions and by the main process, and `src/tutorials/index.mjs` lists them, with the search and the grouping. The tour's steps moved there as `firstModel.mjs`; the logic every tutorial shares (which step a person is on, whether an earlier one has been undone, how the card is labelled, and helpers for asking a project about a relationship's parameter) is in `steps.mjs`. Each tutorial module exports one frozen object:

| Field | What it holds |
| --- | --- |
| `id` | A stable name, used for the Done tick and in tests |
| `title`, `summary`, `minutes`, `area`, `tags` | What the list shows and searches |
| `start` | `{ from: 'empty', fileName }` or `{ from: 'example', example: 'tankCalibration.kjt' }` (an example by its file name, as the Examples dialog names it) |
| `data` | Optional: files beside the examples the tutorial reads, such as measurements |
| `editions` | `['desktop', 'web']`, or one of them |
| `steps` | The steps, in the shape the tour's steps already had: `id`, `title`, `text`, `target`, `done`, an optional `fill` (with an optional `fillLabel` for its button), a `skip`, an optional `link` in the text (`{ label, action }`, such as a download), whatever values these need (such as `runSeconds` or the node to plot), `elsewhere: 'twin'` for a step whose work is in the live twin's window (with a `twinTarget`, `{ name, …values }`, naming what the twin window rings for it), `advance: 'next'` for the steps with nothing to do, and `waitForNext: true` for a step with something to do and then something to read (a plot), which once done offers Next and stays until it is pressed, even when the steps after it are done already (its skip does it and moves on) |

The first step is always `welcome` and the last `finish`; both wait for Next and neither is numbered (the tour's closing card is still its "Bonus step"). The renderer's controller in `src/renderer/tour.mjs` changed only in being handed a tutorial to play instead of importing the one step list; card placement, the highlight ring, the fill button, the offer to go back to a step that no longer holds, and the card moving into an open dialog all carry over. The ring learnt a few things since, each found by playing every tutorial: it brings its target into view once, when a step first points at it, if a list or panel has it scrolled out of sight (and never again while it stays the target, so a person's own scrolling is not fought); a label on the canvas it points at is raised above the labels beside it; when an editor's card covers its target (what is on top at the target's middle is not the target), it rings that card's × instead, the one thing to do first; and a relationship named in a step is pointed at by its row in the label between its two ends, which the step holds open while it is on screen (rows are hidden at the labels' default detail), letting it go after. A step's target is the next thing that can be done, never a button that is still off (Create subsystem before anything is selected, say). "Skip tour" became "Leave tutorial", and leaving says the tutorial can be taken again from Tutorials. Starting a tutorial closes what is left open from before (editors' cards, a subsystem's card, Parameter tuning and causal inference with their data, the side panels, the live twin's window), so its first steps are not judged by it and nothing covers what they point at; an example counts as untouched, and is used as it is, only with Parameter tuning and inference closed too. While a run is going a tutorial cannot start (it would replace the project the run is using), and Start in the list says so on the tutorial's row instead of doing nothing.

## Starting from an example

Pressing Start on a tutorial that starts from an example loads that example the way the Examples dialog does: the usual question if the open project has unsaved changes, then the example as an unsaved copy, so the shipped file is never touched and the person keeps whatever they make. Then the tutorial's first card appears. If that example is already open and untouched (it was just opened, and the person pressed "Take the tutorial" in its guide), it starts from it as it is, without asking about discarding a copy nobody has changed.

- **The example guide does not open by itself** while a tutorial is running, so the screen has one thing telling the person what to do. The Example guide button still appears in the toolbar, as after any example loads, and each tutorial's first card mentions it.
- **The other direction too:** on the desktop, an example with tutorials shows a card for each at the end of its guide, under "Tutorials on this example", "Take the tutorial", which starts it in the guide's project window and closes the guide. Several tutorials can start from one example: *Tank Calibration* has two (calibrating, and optimising), *Position Controlled Joint* three (tuning the controller, steering it by hand, and branches). The web edition opens an example's guide as its raw `.md` file, so there is no page to put that card on; its Tutorials list is the way in there.
- **Checks are about the change, not the model.** The tour's checks could ask "do two nodes exist", because its model starts empty and only grows. An example starts full, so a check asks about what the step was for, comparing the model with how the tutorial found it: every check is handed `done({ document, start, ui })`, and `edgeParameterChanged(document, start, relationship, symbol)` says whether a relationship's parameter (or the shared parameter it links to) differs. The rule from the tour still holds: every check, once true, stays true unless the person undoes what the step asked for, which is what lets the controller notice and offer to go back. A step that asks the person to look at something whose next step takes it away (a relationship's Direction, then the Hot body's card in its place; a real-time run that ends by itself) keeps its check once seen, for the rest of that play (`latch` in `src/tutorials/latches.mjs`), so the person is never told they undid it. A check also asks for what the step's result needs, not only that something was typed: an own part that reads as an equation, a program that declares the keys it reads, the tour's formula giving k·(T_H − T_B).
- **The facts only the interface knows** grew with the new tutorials: whether Parameter tuning is open, has measurements and has a fit; which relationship's editor is open; whether the close-results question is showing; which nodes' plots have been on screen, and which of those since the latest run; and the model the latest finished run was started from (`runModel`), which is kept when the results are closed, so "ran it again with the new gain" survives closing the results.
- **The model is locked while results are on screen,** which the draft had not allowed for: a tutorial that changes the model after a run needs a step that closes the results first. The controller tutorial has one ("Back to editing"), which first has the person close the node's editor left open from the step before, since it covers the end of the timeline where "Close and edit" is; the ring points at the editor's × while it is open, then at "Close and edit". A "you have run it" check asks for a finished run, not a result on screen, so closing the results does not undo it.
- **When an example changes,** its tutorial's tests fail until the tutorial is updated with it: the unit tests read the shipped example and check the names, ids and starting values the tutorial's cards and fills rely on. The example and its tutorial are one piece of content in two files.

## Skipping a step

Every step with something to do has a "Skip this step" link beside "Leave tutorial". A tutorial walks through the whole of a task, the tedious parts included (downloading a file and choosing it, setting up a run), because that is what a person will have to do with their own model; skipping is for the person who already knows a step, or is stuck on one. A skip does not just move the card on: it does the step, through the page's own fields and buttons as the person would (creates the node, runs the model and waits for it to end, loads the measurements, closes the results), so the steps after it find what they expect. A skip counts only once its step's check holds: if it could not do the step, the card says so ("This step could not be done for you. Try it by hand, or skip it again.") and stays on it, rather than moving on to a step that needs it. While a skip works the card's buttons are off; a skip still waiting when its tutorial ends, or another starts, is left to finish unheard. Each step names its skip (`skip`, with whatever values it needs, such as `runSeconds` or the node to plot), the renderer supplies what each one does, and a unit test fails if a step that asks for something has no skip, or names one the renderer does not have. A skipped step is not reported as undone afterwards, since it was not the person's to redo. The first-model tour keeps its "Fill this in for me" buttons, which type a step's values into the node's or relationship's card (or the Run dialog), leaving the last press, Start, to the person; the newer tutorials have the skip alone.

## Data a tutorial brings

The calibration tutorial needs measurements, and a person following it has no file of their own. Choosing a CSV file in Parameter tuning is part of what the tutorial teaches, so the card does not load the measurements for them. Its text has a link, "Download the measurements (tankCalibrationMeasured.csv)", which downloads the copy that ships beside the example (`examples/tankCalibrationMeasured.csv`) to the Downloads folder, and the ring stays on "Choose CSV file", where they then pick it as they would their own data. On the desktop the file is saved straight to the Downloads folder, as a browser saves a download, under a new name ("… (1).csv") if one is already taken, and the card says where it went; only names some tutorial lists in its `data` are served, and in the interaction tests the Downloads folder is the test's own. In the web edition the browser downloads it, as it would any file. The step is done when the measurements are in the card, not when the file is downloaded; "Skip this step" loads them directly. The card also says what the file holds (a time column in seconds and a tankTemperature column) and that columns are matched to states by name, which is what a person needs to know when they come back with their own data.

## A step in another window

The live twin runs in a window of its own, which opens maximized in front of the project window and its card, exactly when the person needs the card. A step whose work is there says so (`elsewhere: 'twin'`), points at nothing in the project window, and is shown in the twin window too: a banner at its bottom left with the step's number, title and text, and a line saying the tutorial is skipped or left from the project window, and a ring on what to do next there (its `twinTarget` names one of the twin window's own rules, which follow what is open: "See a demonstration", then "Data arrives" if the step names a pace, then the demonstration; Engineer, then Refit, then keeping it; the heater's forecast choice, its time zone, its plan, then "Start again with these"), brought into view once, inside the Engineer view too. The project window tells its twin window each time the step changes (through the main process), and the banner goes when the twin's steps are over, when the project window, where the next card is, is brought to the front. "Skip this step" on such a step asks the twin window to do it as its own button would (start the demonstration), or waits for what the twin is doing (its first moves, the drift warning). For its checks the project window knows whether its twin window is open (the main process now says so when it closes) and what the twin has done, kept once seen, since the twin stops when its recording ends.

## Remembering what was done

Only one fact is kept: which tutorials a person has finished, for the ticks. On the desktop it is a `tutorialsCompleted` list in `welcomeState.json`, beside the tour's `tourOffered` and `tourCompleted`; finishing the first-model tutorial also sets `tourCompleted`, and a tour finished before tutorials existed counts as `firstModel` finished. The main process accepts only ids of shipped tutorials. In the web edition it is the same list in the browser's local storage, or, where storage is blocked, only until the page closes. Leaving a tutorial part-way records nothing, and nothing about tutorials is sent anywhere.

## How it is kept from rotting

- **An interaction test per tutorial** plays it the whole way in the real interface, mixing what the person does by hand with "Skip this step", in both editions' suites where the tutorial plays in both: the first-model tour's existing test; the calibration and inference tutorials (the download checked against the shipped file, the file chosen as the picker would hand it over); the controller tutorial (the card never covering the relationship editor, and its ring moving from the editor's close button to "Close and edit"); the optimisation (it settles just under its limit), stability (the warning names 11 substeps and leads to the spring), components and branches tutorials; the steering tutorial (W and S bound in Settings by real key presses, the run steered by them, every change recorded against the target angle); and the live twin's (its step shown in the twin window, the demonstration chosen there, the drift warning reached). Another skips every tutorial from its first step to its end, checking that each skip moves on, that no step is then reported undone, that after each single skip the next step's ring is shown, on screen and not covered (what is on top at its middle is inside what it rings) and its card is in the focused window (a step in the twin window has its ring there checked the same way), and that the model is what the tutorial builds. Two more test the list (grouping, search, Enter, the desktop-only note, starting a tutorial without opening the guide, leaving) and, on the desktop, the guide's cards, one for each tutorial on its example.
- **Unit tests over the whole list** (`tests/tutorials.test.mjs`) check that ids are unique; that every tutorial has a title, a sentence, a known area, a welcome and a closing card and at least one step to do; that every step with something to do can be skipped, and points at something here or says it is in the twin's window; that every fixed target's first id is in `src/renderer/index.html`; that every fill, skip and link a step names is supplied by the renderer; that every starting example is shipped and in `examples/manifest.json`, and named in the list as the Examples dialog names it; that every data file is shipped, and the heating record is the one its generator writes; that the names, ids and starting values the cards rely on are the examples' own; the search and grouping; and each tutorial's checks played over a sequence of situations, including the ones that must not count (applying only one fitted value, a plot from before the second run).
- **The wording lives with the steps,** one file per tutorial.

## Which tutorials

A tutorial earns its place when the feature is one people would not find, or would not get working, on their own. The first wave was three:

| Tutorial | Starts from | The person… |
| --- | --- | --- |
| Build and run your first model | An empty canvas | Does the existing tour, unchanged |
| Calibrate a model against measured data | *Tank Calibration* | Opens Parameter tuning, downloads the example's measurements and chooses them with "Choose CSV file", runs the fit, applies the fitted values (close to 209,000 J/K and 20 W/K), runs the calibrated model for the eight hours and plots the tank's temperature |
| Tune a controller | *Position Controlled Joint* | Runs it for 10 s and plots the joint's angle, closes the results, opens the controller's relationship, raises its gain from 5 to 10, runs it again and compares |

The controller tutorial's numbers come from running the example: with the shipped gain of 5 the angle reaches 95 % of its 1.2 rad target after about 5.7 s without overshoot; with 10 it gets there in about 1.3 s, overshoots to about 1.28 rad and has settled by about 7 s; at 15 it overshoots to about 1.58 rad and takes most of 20 s to settle; at 20 the loop is unstable. The closing card suggests trying 15 and 20, and raising the rate gain.

The second wave is seven, for the features that set Konjugate apart and that nobody finds alone:

| Tutorial | Starts from | Area | The person… |
| --- | --- | --- | --- |
| Build from components | An empty canvas | Modelling | Opens the component library, places a voltage source, a motor and a torque load, connects them with the Armature dynamics and Shaft dynamics templates (picking each end on the canvas), runs it for 5 s and plots the motor: its current jumps to about 10 A and its speed climbs to 44 rad/s in about two seconds. It is the *Single Joint Actuator* example built again |
| Fix an unstable model | *Spring Mass Damper* | Modelling | Makes the spring a hundred times stiffer (4 to 400 N/m), opens the warning the check before every run raises, follows it to the relationship it blames, gives the Suspended mass the 11 substeps the warning asks for (it has 4), runs it and plots a fast bounce that dies away. The numbers are the engine's validator's at the default 0.01 s step; it names the relationship's Mass parameter as the main driver, so the card does not claim the stiffness is named |
| Ask what if, with branches | *Position Controlled Joint* | Results | Runs it for 10 s, goes back to 4 s on the timeline, forks there with the target angle changed from 1.2 to −0.5 rad in the fork's own panel, runs the fork, plots it and ticks the baseline to compare the two on one plot. Desktop |
| Optimise towards a goal | *Tank Calibration* | Tuning | Chooses "Optimise an objective", writes the water's final temperature with the summary and state buttons, maximises it over eight hours with a 600 s step, adds a limit (the hottest the water gets, at most 340 K), runs the search, and reads where it went: the guessed values already take the water to about 355 K, past 340 K, so the search raises both (from 300,000 to 362,649 J/K and from 10 to 14.93 W/K) until the hottest it gets is 339.97 K, just under the limit; the review gives each limit with its tolerance, whether it holds and what it came to ("stays at most 340 K (±0.01): holds, at 339.97 K") |
| Steer a model by hand | *Position Controlled Joint* | Control | Binds W in Settings › Controllers to the target angle, adds S as its down key, starts an online run in real time, and steers the joint with the keys; every change is recorded with the result. The binding is the app's, kept across projects, and the closing card says where to remove it. Desktop |
| Discover equations from data | An empty canvas | Data | Opens causal inference, downloads a recording of a heated room (`examples/heatingRecord.csv`) and chooses it, runs inference, and imports what it finds, which is exactly the two real causes of the room's temperature (the weather and the heater, both lagged) and nothing between them, then reads a fitted equation |
| Run a live digital twin | An empty canvas | Data | Opens the live twin, chooses the demonstration "A rig that drifts" in its window, watches the control room keep the model in step with six hours of a tank's recording at 600×, and sees the drift warning when the tank loses heat faster than the model says. Desktop |

The heating record is written by `scripts/generateHeatingRecord.mjs`, deterministic, and a unit test checks the shipped file is the one it writes. Its settings were chosen by running the engine's inference on it: an earlier, more persistent heater swamped the weather's effect and gave a spurious room-to-heater relationship.

The third wave is thirteen, so that every feature is taught somewhere:

| Tutorial | Starts from | Area | The person… |
| --- | --- | --- | --- |
| Organise a larger model | An empty canvas | Modelling | Places a thermal mass, copies and pastes it into three, warms one to 400 K, selects all three, joins them with one edge group (six relationships, one definition) whose shared equation is written once, folds them into a subsystem, steps inside, runs it (all three meet at about 329 K) and steps back out |
| Reuse a part of a model | *Thermal Equilibrium* | Modelling | Folds the two bodies into a subsystem, makes Cold body's temperature a port named Outlet, exposes Conductance, places another instance and gives it 10 W/K, connects the two, runs them, saves the component to My library and places it from there, linked |
| Equations that do more | *Thermal Equilibrium* | Modelling | Reads its relationship's Direction, Both ways, at the top of its Equations tab, with the other end's row it adds, gives the hot body an equation of its own (a part with nothing on the other end) leaking heat to a 290 K room, adds a Celsius state and an equation that sets it directly, runs it and plots |
| Write a relationship as a program | *Thermal Equilibrium* | Modelling | Turns Conduction into a Python program, binds the two temperatures to keys (the program, still its template, is written again as the bindings change, so it declares them), writes the one line that adds the heat flow, runs it and gets exactly the equation's 320.07 and 319.93 K (checked by running it: a program relationship still acts both ways). Desktop |
| Ask the model assistant | *Thermal Management* | Modelling | Sets the assistant up with a model (Ollama, or a cloud provider and a key), asks for an ambient boundary in plain words, reads the proposal and applies it. Desktop |
| Parameters and run settings | *Spring Mass Damper* | Modelling | Opens the Parameters table, makes the two relationships' separate copies of the mass one shared parameter, changes it to 2 kg in the table, reads the run settings, runs it, opens the execution summary and plots a bounce √2 slower |
| Lay out and dress a model | *Heated Water Tank* | Modelling | Moves the heater with the Move tool, gives the tank the shape library's Tank shape, makes it taller, locks the camera to 2D and changes the labels' detail |
| Schedule changes during a run | *Position Controlled Joint* | Control | Starts an online run in real time, opens the live controls, gives the target angle a sine wave, reads the Changes record, repeats the run from it and plots the joint chasing the wave. Desktop |
| Drive with two joysticks | *Excavator* | Control | Connects two joysticks (or one gamepad's two sticks), the card saying live what Konjugate sees and waiting for four axes in all, binds their four axes in Settings › Controllers to the excavator's swing, boom, stick and bucket commands in the usual operator layout (one press of Bind, then each command in turn, the card naming the control to move for each), starts a real-time online run, opens the Pose Visualizer add-on on it to watch the machine in 3D as it is driven (a step to read and go on from, which says whether the add-on is installed, recent enough or waiting for a restart, and offers "Open it for me"; without the add-on, Next carries on), and digs: the bucket's tip down to the ground and up above 3 m. Skipping the first step binds four pairs of keys instead, for anyone without joysticks, and skipping the dig has the excavator do it by itself. Desktop |
| Keep and share your work | *Thermal Management* | Results | Reads the project's properties, runs it and (desktop) extends the run, exports the results as CSV and saves the project with its results (answering whose details the copy carries); on the web, where a project is saved without its results, saves the model |
| Take a model elsewhere | *Spring Mass Damper* | Results | Exports the model as a standalone Python program and (desktop) as an FMI 2.0 FMU |
| Take a model out as an FMU and back | *Spring Mass Damper* | Results | Desktop: runs the model and keeps its results, exports it as an FMI 3.0 FMU, tries it as a node beside the model it came from and compares the two runs (identical), then adds two of the FMI standard's Reference FMUs (shipped in `examples/tutorialFmus/`), connects Dahlquist to Feedthrough and runs them ([The FMU round trip](fmuImportWorkflow.md)) |
| Extend Konjugate | *Thermal Management* | Results | Opens Extensions › Discover, reads Results Analysis, installs it, restarts Konjugate to activate it (the tutorial carries on after the restart), runs the model and opens the add-on on its results. Desktop |
| Replay a lab's data log | The lab vessel's model (`examples/dataSources/labVessel.kjt`) | Data | Downloads the lab's own log (semicolons, decimal commas, German column names), describes its columns and time zone, reads it, replays the first guesses, calibrates on the first 3.5 hours (finding 501,600 J/K and 15 W/K) and checks on the next 1.5 |
| Match your signals to the model | An empty canvas | Data | In the twin's window, chooses "A plant's names", reviews the suggested matches and unit conversions, uses them and opens the control room. Desktop |
| Refit a drifting twin | An empty canvas | Data | Plays "A rig that drifts" at 60×, refits the heat loss in the Engineer view and keeps it in the model, tries the heater off in the sandbox, kept as a draft scenario, and tells the forecast the operator's plan for the heater (From a plan, by the rig's clock), so it sees each switch coming. Desktop |

The excavator (`examples/excavator.kjt`, written by `scripts/generateExcavatorExample.mjs`, with its guide and thumbnail) was made for the joystick tutorial: no shipped example had four live parameters. Each of its four joints follows a live command from −1 to 1 through a 0.3 s hydraulic lag; relationships that set values carry each part's absolute angle down the arm, and three of them, summed, set the bucket tip's height and reach exactly at every step. A unit test checks the shipped file is the one the script writes. A live run keeps only its latest sample in the window, so a check over a run's values (the dig's) keeps what it reads at each look. The lab's log is `examples/dataSources/labVesselLog.csv`, written by `labVessel.py` with its default seed (the same file every time); a tutorial may start from a model beside the examples, like the lab vessel's, which the example loader opens for the tutorials that list it and for nothing else. Its "Machine pose" node holds the cab's, the boom's, the stick's and the bucket's poses, six states each under a prefix in the Pose Visualizer's own names (`boomX` to `boomYaw`), set by a relationship from each joint, and its appearance a box for each at its true size, so Pose Visualizer 1.0.7 (the first to find several bodies on one node and draw a node's parts at true size) draws the machine with nothing to set up; a test checks the bucket's far end lands on the tip the model reckons, and the tutorial's test opens the add-on during the run and watches the stick's end come down as the boom is lowered.

## What the tutorials cover

Every feature is taught by at least one tutorial, as a step the person does (or skips, which does it):

| Feature | Tutorial |
| --- | --- |
| Nodes, states, relationships, equations, running, plotting, the timeline | Build and run your first model |
| The component library and its relationship templates | Build from components; Organise a larger model |
| Copy and paste, select all, edge groups, subsystems | Organise a larger model |
| Components: ports, exposed parameters, instances, My library | Reuse a part of a model |
| A node's own equation, relationships acting one way or both ways, values set directly (Updates) | Equations that do more |
| Programs in relationships (Python, C++), program bindings | Write a relationship as a program |
| The model assistant and its setup | Ask the model assistant |
| The Parameters table, shared parameters, run settings, the execution summary | Parameters and run settings |
| Moving and scaling (rotating is named on its card), the shape library, the 2D lock, label detail | Lay out and dress a model |
| Validation warnings, numerical stability, substeps | Fix an unstable model |
| Editing a relationship's parameters, closing results to edit | Tune a controller |
| Live parameters steered by keys, Settings › Controllers | Steer a model by hand |
| Joysticks and gamepads, four analog axes at once, a keyboard fallback | Drive with two joysticks |
| Online runs, real-time pacing, live controls, schedules and waveforms, the Changes record, repeating from it | Schedule changes during a run; Steer a model by hand |
| Branches: forking, fork parameters, comparing | Ask what if, with branches |
| Project properties, saving with results, extending a run, exporting results as CSV | Keep and share your work |
| Exporting code and FMUs | Take a model elsewhere; Take a model out as an FMU and back |
| Extensions: Discover, installing, add-ons on results | Extend Konjugate |
| Parameter tuning to measured data | Calibrate a model against measured data |
| Parameter tuning to an objective, with limits | Optimise towards a goal |
| Replaying a data log, another logger's file, calibrating on a stretch | Replay a lab's data log |
| Causal inference | Discover equations from data |
| The live twin, its control room and drift warning | Run a live digital twin |
| The twin's signal matching and unit conversion | Match your signals to the model |
| The twin's Engineer view, refitting, the sandbox and scenarios, and the inputs in the forecast | Refit a drifting twin |
| The Examples dialog and example guides | every tutorial that starts from an example, and its guide's cards |

What no tutorial teaches is the app's housekeeping: Settings › General, the interface's size, the diagnostics log, Help & feedback, and new windows. Some features are named in a closing card rather than done as a step, where a step would need something the person may not have: encrypted saving (a password of theirs), an FMU used as a node (a plugin), the push service, MQTT and OPC UA sources (equipment or a script of theirs), the state estimator, and installing a package from a file.

## A step for one edition, and a tutorial across a restart

A step can carry a live status (`status(ui)`), a line under its text worked out at every look, for a step that waits on something outside the app: the joystick tutorial's says which controllers Konjugate sees and how many axes they have, and then which command is bound and which control to move for the next. A step that asks for an online run in real time points, as the person goes, at what is left to set in the Run dialog (Online, then the pacing, then "Run until", then Start), not at the first field throughout (`onlineRunTarget` in src/tutorials/steps.mjs). A step can name its editions (`editions: ['desktop']`): the controller leaves it out elsewhere, so a tutorial that plays in both editions can still have a step only the desktop can do (extending a run, which needs the engine's checkpoints; exporting an FMU, which the engine compiles). A tutorial survives Konjugate restarting: just before a restart from the Extensions notice, where it was is kept in the window's storage, and on the next launch, within a quarter of an hour, it starts again at that step. The live twin's window does a tutorial's skips through a small set of named actions the project window asks of it (start a demonstration at a pace, use the suggested matches and open the room, refit and keep, try something and keep it), and nothing else.

## Later, not now

- **"Show me how" links where a feature lives,** such as on Parameter tuning's empty state, opening the list already searched for that feature. Worth adding once there are enough tutorials for a feature to have one; until then the Tutorials button is the single place.
- **Tutorials shipped by packages.** A domain package could bring tutorials for its own components, alongside the examples it can already ship. That needs checks written as data the app evaluates rather than as functions, since package code does not run in the renderer. It waits until a package actually wants one.
- **The tutorial card in the web edition's example guide,** once the web edition renders guides as pages.

## Decisions (settled)

1. **The button's name:** "Tutorials".
2. **The example guide while a tutorial runs:** kept closed, with its toolbar button visible.
3. **The first wave:** the three above.
4. **Finished tutorials in the list:** kept in place, with a tick.

## Order of work

1. **The tour becomes a tutorial:** its steps moved to `src/tutorials/`, the controller handed a tutorial, the list-wide unit tests added. The tour's interaction test passed unchanged.
2. **The Tutorials button and the searchable list,** in both editions, with the Done ticks and the phone menu entries.
3. **Starting from an example:** loading through `loadExample` without the guide, the starting model handed to checks, the guide's card back to its tutorial, and a tutorial's data served by name.
4. **The calibration and controller tutorials,** each with its interaction test.

All four stages are built.
