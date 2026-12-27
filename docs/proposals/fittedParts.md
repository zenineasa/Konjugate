---
type: Proposal
title: "Fitted versions of expensive parts: sample a part, fit equations, choose live or fitted"
description: "Proposed, design only. A part of a model that is slow or runs only on the desktop (an FMU, a node or relationship program, later a plugin node running OpenMC or OpenFOAM) is run by Konjugate at inputs it chooses within ranges the person gives, and equations are fitted to what it returns: polynomials, polynomials of transformed inputs, or a form the person writes. The fitted version is kept in the project beside the live one, always saved with it, and the person chooses per part, or for a whole run, whether the part is calculated live or by its fitted equations. Each fitted version carries its range, how well it fits on runs it was not fitted to, and a fingerprint of the live part, so a run says when it leaves the range and a project says when the live part has changed since. Static parts first; a stateful part is fitted to where it settles, and says so."
tags: [proposals, surrogate, fitting, sampling, fmu, programs, plugins, openmc, openfoam, web-edition, export]
status: draft
implementation: none
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Fitted versions of expensive parts

**Status: proposed, design only.** Nothing here is built. The state below was read from master at `ea896d41` on 27 December 2026; each statement about Konjugate names the file it was read from.

## In short

- **The person.** Someone whose model has one part that is slow (an OpenMC calculation, a CFD case, a detailed FMU from another tool) or that cannot run where they want to run the model (the web edition, an exported FMU, code export), and who would accept a fitted approximation of that part if they could see how good it is and switch back at any time.
- **What they do.** On the part's card, **Make a fitted version…**: they pick the inputs to vary and a range for each, the outputs to fit, and how many runs to spend. Konjugate runs the part at inputs spread over those ranges, fits equations to the results, shows each candidate's error on runs it was not fitted to, and keeps the chosen fit in the project.
- **Both are kept.** The live part is never removed or changed. The fitted version is stored beside it, with the samples it was fitted to, so saving the project saves both, and refitting needs no new runs.
- **The choice.** Each part says **Live** or **Fitted**; the Run dialog can override that for a run (as each part says, fitted everywhere, live everywhere). The web edition and exports use the fitted version of a part they cannot run live, and say so.
- **Honest by construction.** A fitted version knows its range and says when a run leaves it; it knows the live part it came from and says when that part has changed since; and **Compare live and fitted** runs the model both ways and shows the difference, which is the only real test of a fit inside a dynamic model.

## A worked example

A point-kinetics model of the KRUSTY reactor, built in December 2026, needs the reactor's reactivity as a function of fuel temperature. OpenMC gives it, at about 12 minutes a point on this Mac for a standard deviation of 17 pcm. It was done by hand: seven OpenMC runs between 293 K and 1200 K, a quadratic fitted to keff against temperature, and the two coefficients typed into the model as parameters. That is this feature, done in a terminal and a spreadsheet, with nothing recording the range (293–1200 K), the fit's error, or which OpenMC model and data library the coefficients came from. Once OpenMC is a node ([solverPlugins.md](solverPlugins.md), stage 3), the same work is one action on its card, and the model keeps the live node for a check run whenever it is wanted.

## Today

### What exists

- **Parts that are programs.** A node may have an `implementation` (a C++ or Python program, or the generated program of an imported FMU) evaluated "alongside (or instead of) equation-based `sourceTerms`", with `bindings` reading states, shared parameters, or a fixed `value`, and `outputs` that add to a state's rate or set its value ([projectSchema.md](../projectSchema.md), the `implementation` paragraph). Relationships and source terms may be programs too ([programs.md](../programs.md)). A binding of kind `value` already lets a program read a number fixed for the run, which is what a test bench of the part needs.
- **Evaluating one program at chosen inputs.** `konjugate checkProgram` and `testProgram` load a version 2 program as a run does and evaluate it at given inputs, `testProgram` also stepping it ([engineCli.md](../engineCli.md); `engine/src/main.cpp:402`). They take version 2 programs only: not the older format, and not an imported FMU, which the app turns into a program for the engine ([engineCli.md](../engineCli.md), "the binary also knows nothing of FMUs").
- **A program can refuse inputs.** `OutOfDomain` says "not these inputs"; under Adaptive and Stiff the step is rejected and retried smaller ([programs.md](../programs.md#errors-and-outofdomain)).
- **Polynomial fitting, for time series.** `konjugate infer` fits sparse polynomial relationships (chosen degrees, interaction terms, ridge penalties, held-out scoring) between columns of an evenly sampled time series and reports candidate edges ([causalInference.md](../causalInference.md); `engine/src/causalInference.cpp`). It is built for lagged dynamics between variables, not for a static map from chosen inputs to outputs.
- **Fitting parameters of an equation.** `konjugate fit` calibrates parameters marked for tuning against a measured CSV, with several optimizer backends and exact or finite-difference gradients ([engineCli.md](../engineCli.md); `engine/src/parameterFitting.cpp`). It fits a whole model's run against data over time.
- **A file that needs a feature says so.** A project lists what it needs in `requires`, and an engine that does not know an entry refuses the file by name instead of running it differently (the `settlingNodePrograms` and `chunkedModel` entries; [projectSchema.md](../projectSchema.md), [kjtFormat.md](../kjtFormat.md)).
- **Where parts cannot run.** In the web edition FMU import is "permanently desktop-only" and C++ programs are blocked; Python programs run through Pyodide ([webEdition.md](webEdition.md)). Code export, to C++, Python or an FMU, refuses a model with an FMU node, naming the node ("a model with an FMU node cannot be exported yet"), and refuses some programs by name ([codeExport.md](../codeExport.md)).

### What is missing

1. **No sampling.** Nothing runs a part, or a model, over a set of inputs. Parameter sweeps are named as a goal ([productStrategy.md](../productStrategy.md)) but not built.
2. **No static fit.** Neither `infer` (time series) nor `fit` (a model's run against data) fits an output as a function of chosen inputs over a range and reports the error on held-out runs.
3. **Nowhere to keep a fit beside the part it replaces.** A person who fits a part today replaces it with equations and loses the live part, its range and its provenance.
4. **No test bench for every kind of part.** `testProgram` covers version 2 programs only; imported FMUs and older programs would need another way to be run at chosen inputs.
5. **No record of range.** No equation in a model carries the range of inputs it is valid for, so nothing can say when a run leaves it.

## Goals

- A slow or desktop-only part can be replaced by fitted equations in a few clicks, with the error of the fit shown plainly before it is used.
- The live part is kept, always, and the person switches between live and fitted per part or per run, with no other change to the model.
- Saving a project saves both versions and the samples, so the choice and a refit are available on any computer, including ones where the live part cannot run.
- A run says when a fitted part's inputs leave the range it was fitted over, and a project says when the live part has changed since the fit.
- A fitted part is an ordinary equation to the engine: it runs in the web edition, in code and FMU export, under every method, with exact derivatives for Stiff, BDF and `fit`.

## Non-goals

- **Fields.** Outputs are scalars, as ports are. Fitting a whole temperature field is not attempted.
- **Many inputs.** The feature is for a few inputs (up to about six). Past that the samples needed grow too fast for expensive parts; the dialog says so rather than producing a fit that has not seen most of its range.
- **Dynamics, in this proposal.** A stateful part (an FMU, a program with memory or a clock) is fitted to where its outputs settle for held inputs, not to how they get there. Identifying a dynamic model (a linear state-space model around an operating point, or sparse equations from step responses) is a separate proposal, if people ask for it.
- **Neural networks.** Small closed forms that a person can read and that export everywhere are the point here.
- **Choosing which parts to replace.** Konjugate does not decide on its own that a part should be fitted.
- **Replacing validation.** A fitted version is an approximation of the live part, not of the physical system; how well the live part matches reality is a separate question.

## How it works

### Making a fitted version

**Make a fitted version…** is offered on the card of any part that is a program: a node with an `implementation` (including an imported FMU and, once they exist, plugin nodes), a relationship program, and a source-term program.

- **Inputs.** Each input port of the part is listed with what it is bound to. The person ticks the ones to vary and gives each a minimum and maximum, starting from the range the bound state took in the last run when there is one. Unticked inputs are held at a value the person gives (the current value by default) and recorded: the fit is valid only with them there.
- **Outputs.** Each output port is listed; the person ticks the ones to fit. An output may name another output as its standard deviation (OpenMC's tallies come with one), which weights the fit.
- **Budget.** How many runs, with a suggestion from the number of inputs and the most flexible candidate (at least three runs per coefficient), and an estimate of the time from one trial run.
- **Stateful parts.** For a part with memory, a clock, or an FMU, the dialog says it will be fitted to where it settles: each run holds the inputs and steps the part until every fitted output changes by less than a tolerance over a window, or for a time the person gives, and a run that does not settle is reported, not used.

### Sampling

- **Where the runs go.** A Latin hypercube over the ticked inputs, seeded and recorded, so the same request gives the same inputs. Corners are added for the first runs, since a fit is most often wrong at the edges.
- **A test bench per run.** Each run is the part alone, every ticked input bound to a `value` for that run, every other input to its held value, run by the engine as an ordinary model with the part's own settings ([projectSchema.md](../projectSchema.md), `value` bindings). This covers version 2 programs, older programs and imported FMUs alike, with no new way of loading a part; outputs into Update states are read from the samples, and outputs into rates from the part's contribution, which the result must record for the part (stage 0 checks whether it does).
- **Parallel when it can be.** Runs are independent and go to as many processes as there are cores, unless the part says it uses all of them (a plugin may declare that), in which case one at a time.
- **Resumable.** Each finished run is written to the project's samples at once; cancelling keeps them, and **Continue** adds more.
- **Adaptive top-up.** After the first runs are fitted, **Add runs where it is least sure** places the next ones where the held-out error or the prediction band is largest.

### Fitting

For each ticked output, several candidates are fitted to the samples and scored by k-fold cross-validation (the error on runs left out of each fit):

- **Polynomials** of total degree 1 to 4 in the inputs, with and without cross terms, selected with a ridge penalty, the same scoring idea `infer` uses for its degree and penalty grid but on a static table.
- **Polynomials of transformed inputs:** 1/x, ln x and √x of a positive input, so an Arrhenius-like or inverse dependence is found without a nonlinear fit.
- **A form the person writes:** LaTeX with some symbols marked as coefficients, fitted by nonlinear least squares with the optimizers `fit` uses (stage 0 checks they can be called on a table rather than a model run). This is how "fit to a known equation" is done: the person names the form, Konjugate finds the numbers and the error.

The candidates are listed with their held-out error (RMS and largest, in the output's unit and relative to its spread), the number of coefficients, and a residual chart against each input. The simplest candidate within the noise of the best is preselected; the person may pick any. Konjugate never shows only one answer.

### What is kept

The part gains a `fitted` object, additive, so a reader that does not know it ignores it:

- `use`: `"live"` or `"fitted"`.
- `inputs`: each varied input's port key, `minimum` and `maximum`; each held input's key and value.
- `outputs`: for each fitted output, its port key, the chosen equation (LaTeX, MathJSON and bindings to the part's input ports, as an equation model is kept), its held-out errors, and the other candidates with their scores, so another can be chosen later without refitting.
- `samples`: the inputs and outputs of every run, in the part's units, with each run's standard deviation where given and whether it settled.
- `plan`: the sampling method, seed, budget and settle rule.
- `source`: a fingerprint of the live part when it was sampled (the program's source hash and SDK version; an FMU's SHA-256, which the project already refers to it by; a plugin's name and version), and the Konjugate version.

Saving the project saves all of it with the live part: there is no separate file to keep track of. Samples are numbers in the document; a fit of a few hundred runs is a few tens of kilobytes. When any part says `use: "fitted"`, the project lists `"fittedParts"` in `requires`, so an engine that predates this refuses the file by name instead of running the live parts and giving other numbers.

### Choosing live or fitted

- **Per part.** The card says **Calculation: Live · Fitted**, with the fit's held-out error beside Fitted. Switching changes nothing else in the model.
- **Per run.** The Run dialog's **Parts with a fitted version** is "as each part says" by default, or "fitted everywhere" for a quick run or "live everywhere" for a check run.
- **Where live cannot run.** The web edition, code export and FMU export use the fitted version of a part they cannot run, and say which parts on the run or the export. A part with no fitted version is refused as today.
- **Compare live and fitted.** Runs the model twice, once each way, and plots the difference in every state the person picks, with the largest difference and when it happened. This is where a stateful part's lost dynamics show, and it is the check the post-run summary suggests after the first fitted run.

### Outside the range

What a fitted part does when its inputs leave the range is the part's own choice, set in the dialog:

- **Warn** (the default): the equation is still evaluated, and the run's findings say which input left the range, when, and how far, once per excursion.
- **Stop**: the run stops at the first excursion, naming the input and its value.
- **Refuse the step**: the part raises `OutOfDomain`, so Adaptive and Stiff shorten the step, which helps only when the excursion is an overshoot of the method.

Falling back to the live part for the excursion is not offered: a live part with memory has not been advancing while its fitted version stood in for it, so its answer would be wrong in a way the person could not see.

### When the live part changes

Opening a project, or editing the live part, compares the part's fingerprint with the one the fit recorded. When they differ, the card says **Fitted to an earlier version of this part**, the validation report carries a warning (`fittedPartOutOfDate`), and **Refit** reruns the same plan. A fitted part may still be used; the warning stays until it is refitted or dismissed with a reason, which is kept.

## Recommendations

1. **The `fitted` object on parts that are programs**, as above, with `use`, inputs and ranges, outputs and their candidates, samples, plan and source; additive, and `requires: ["fittedParts"]` whenever a part uses its fitted version. Validated: ranges with minimum below maximum, every port key a port of the part, equations reading only the part's input ports.
2. **The engine evaluates a fitted part as equations.** When `use` is `"fitted"`, the part's outputs are its fitted equations of its inputs, with the same meaning as the program's outputs (a rate contribution or a value set), compiled as any equation is, so every method, the analytic Jacobian, code export and FMU export see an ordinary expression. The live program is not loaded.
3. **Range findings.** The engine checks each fitted part's inputs against its ranges at every evaluation and records excursions as a stability finding (`fittedInputOutOfRange`), or stops or raises `OutOfDomain` as the part says.
4. **A test bench for any part.** The app builds, for one set of inputs, a model of the part alone with its inputs bound to values, and runs it with the engine; settling for stateful parts as above. One mechanism for every kind of part, including FMUs and plugin nodes.
5. **Sampling in the app's main process**, with a Latin hypercube plan, parallel runs, results written as they finish, resume, and adaptive top-up.
6. **A static fit in the engine**, `konjugate fitTable samples.csv --configuration fit.json --report report.json`: candidates as above, k-fold scores, ridge selection, transformed inputs, and a person's form through `fit`'s optimizers; weighted by standard deviations when given. In the engine so the desktop, the command line and the MCP server fit the same way.
7. **The dialog and the card**: Make a fitted version…, the candidates and residual charts, Calculation: Live · Fitted, Refit, Compare live and fitted, and the run dialog's override.
8. **The web edition and exports use fitted versions** of parts they cannot run, saying so; nothing else about them changes.
9. **Fingerprints and the out-of-date warning**, from the program's source, an FMU's SHA-256, or a plugin's name and version.

## Stages

0. **Spike, no product changes.** Build a test bench by hand for a Python program, a C++ program and an imported FMU, and check: that a `value`-bound bench runs each; whether a run records a node program's contribution to a rate state (if not, recommendation 4 needs it added); and whether `fit`'s optimizers can be called on a table. Fit the KRUSTY OpenMC samples by hand to confirm the candidates and scores make sense. Report before stage 1.
1. **The `fitted` object and the engine evaluating it** (recommendations 1–3), written by hand in tests: a fitted part gives the same numbers as the same equations written as an ordinary source term, to the bit, under Euler, Adaptive and Stiff; range findings fire at the right instants; `requires` refuses the file in an engine without it. Round-trip test: a project with a fitted part saved, reopened in the app and the web codec, and saved again keeps the object field for field.
2. **`fitTable`** (recommendation 6), with tests on synthetic tables of known forms (a quadratic, an Arrhenius curve, noise of known size), checking that the true form is preselected and its coefficients recovered within their uncertainty.
3. **The test bench and sampling** (recommendations 4–5), with tests: a deterministic plan for a seed, resume after cancel, parallel and serial benches giving identical samples, a stateful part settling or reported unsettled.
4. **The dialog and the card** (recommendation 7), with interaction scenarios from Make a fitted version… to a run with the fitted part and Compare live and fitted, including a project saved and reopened with both versions.
5. **Web edition, exports and fingerprints** (recommendations 8–9): a model with an FMU fitted runs in the web edition with the fitted version and says so; code and FMU export write the fitted equations; editing a program makes its fit out of date.

## Open questions

- **How large may samples grow** before they belong in an attachment rather than the document? A thousand runs of six inputs and four outputs is about 80 kB of JSON; an attachment would need container version 2 ([kjtFormat.md](../kjtFormat.md)).
- **Should "Warn" be the default outside the range**, or "Stop"? Warn keeps exploratory runs going; Stop is safer for results someone will rely on.
- **Rational functions** (a ratio of polynomials) fit saturating curves well but can have poles inside the range; worth adding with a check for poles, or left to a person's own form?
- **One fit per output, or a joint fit** sharing coefficients across outputs? Separate fits are simpler and are what this proposal describes.

## Not in this proposal

- Identifying dynamic models from a stateful part's step responses.
- Parameter sweeps of a whole model as a feature of their own, although the sampling here is most of one.
- Fitting from measured data rather than from runs of a part (that is `fit` and `infer`).
