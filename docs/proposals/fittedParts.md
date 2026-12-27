---
type: Proposal
title: "Fitted versions of expensive parts: sample a part, fit equations, choose live or fitted"
description: "Proposed; stage 0 spike done, nothing built. A part of a model that is slow or runs only on the desktop (an FMU, a node or relationship program, later a plugin node running OpenMC or OpenFOAM) is run by Konjugate at inputs it chooses within ranges the person gives, and equations are fitted to what it returns: polynomials, polynomials of transformed inputs, or a form the person writes. The fitted version is kept in the project beside the live one, always saved with it, and the person chooses per part, or for a whole run, whether the part is calculated live or by its fitted equations. Each fitted version carries its range, how well it fits on runs it was not fitted to, and a fingerprint of the live part, so a run says when it leaves the range and a project says when the live part has changed since. Static parts first; a stateful part is fitted to where it settles, and says so."
tags: [proposals, surrogate, fitting, sampling, fmu, programs, plugins, openmc, openfoam, web-edition, export]
status: draft
implementation: none
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Fitted versions of expensive parts

**Status: accepted; stages 0 (a spike), 1 (the `fitted` object and the engine evaluating it), 2 (`fitTable`), 3 (the test bench and sampling), 4 (the dialog and the card) and 5 (the web edition, exports and fingerprints) done.** Where they differ from the design is in [As built](#as-built). The state below was read from master at `ea896d41` on 27 December 2026; each statement about Konjugate names the file it was read from.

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

- **Parts that are programs.** A node may have an `implementation` (a C++ or Python program, or the generated program of an imported FMU) evaluated "alongside (or instead of) equation-based `sourceTerms`", with `bindings` reading states, shared parameters, or a fixed `value`, and `outputs` that add to a state's rate or set its value ([projectSchema.md](../projectSchema.md), the `implementation` paragraph). Relationships and source terms may be programs too ([programs.md](../programs.md)). A node `implementation` (a node program of either format, or an imported FMU) may bind an input to `{ kind: "value" }`, a number fixed for the run (`engine/src/executionPlan.cpp:2880`); a relationship or source-term program may not, since its bindings know only parameters, the time and states (`compileBindings`, `engine/src/executionPlan.cpp:176`), but it may bind its inputs to constant parameters of its own. Either is what a test bench of the part needs.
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
4. **No test bench for every kind of part.** `testProgram` covers version 2 programs only. Nothing in the product runs an arbitrary part at chosen inputs, though the stage 0 spike showed an ordinary model of the part alone does it for every kind of part.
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
- **Dynamics, in this proposal.** A part whose output is a rate into a state it reads is not stateful in this sense: the bench binds that state as one more input, and the fit is the rate as a function of its inputs, so the dynamics are kept. A truly stateful part (one with Memory or a Clock, an older program keeping members of its own, an FMU) is fitted to where its outputs settle for held inputs, not to how they get there. Identifying a dynamic model (a linear state-space model around an operating point, or sparse equations from step responses) is a separate proposal, if people ask for it.
- **Neural networks.** Small closed forms that a person can read and that export everywhere are the point here.
- **Choosing which parts to replace.** Konjugate does not decide on its own that a part should be fitted.
- **Replacing validation.** A fitted version is an approximation of the live part, not of the physical system; how well the live part matches reality is a separate question.

## How it works

### Making a fitted version

**Make a fitted version…** is offered on the card of any part that is a program: a node with an `implementation` (including an imported FMU and, once they exist, plugin nodes), a relationship program, and a source-term program.

- **Inputs.** Each input port of the part is listed with what it is bound to. The person ticks the ones to vary and gives each a minimum and maximum, starting from the range the bound state took in the last run when there is one. Unticked inputs are held at a value the person gives (the current value by default) and recorded: the fit is valid only with them there.
- **Outputs.** Each output port is listed; the person ticks the ones to fit. An output may name another output as its standard deviation (OpenMC's tallies come with one), which weights the fit.
- **Budget.** How many runs, with a suggestion from the number of inputs and the most flexible candidate (at least three runs per coefficient), and an estimate of the time from a second trial run, since the first builds a C++ program or an FMU (tens of seconds against a few afterwards, in the stage 0 spike).
- **Stateful parts.** For a part with Memory, a Clock, an older program keeping members of its own, or an FMU, the dialog says it will be fitted to where it settles: each run holds the inputs and steps the part until every fitted output changes by less than a tolerance over a window, or for a time the person gives, and a run that does not settle is reported, not used. A command-line run stops at a fixed time, so settling is checked in chunks through the engine's live session ([liveEngineSession.md](liveEngineSession.md)), or at the end of a duration the person gives. A rate into a state the part reads needs no settling (see [Non-goals](#non-goals)).

### Sampling

- **Where the runs go.** A Latin hypercube over the ticked inputs, seeded and recorded, so the same request gives the same inputs. Corners are added for the first runs, since a fit is most often wrong at the edges.
- **A test bench per run.** Each run is the part alone, every ticked input bound to a `value` for that run, every other input to its held value, run by the engine as an ordinary model with the part's own settings ([projectSchema.md](../projectSchema.md), `value` bindings). This covers node programs of either format and imported FMUs through `value` bindings, and relationship and source-term programs through constant parameters of their own, with no new way of loading a part. A result does not record a program's contribution to a Rate state (`engine/include/executionPlan.hpp:840`: "a term written as a program is not recorded"), so the bench sends each rate output to an Update state of its own with `setsValue: true`, and the sample is the contribution itself; no engine change is needed. Each sample is read at the run's last instant, since a source term that sets a value shows the state's initial value at the start.
- **Parallel when it can be.** Runs are independent and go to as many processes as there are cores, unless the part says it uses all of them (a plugin may declare that), in which case one at a time.
- **Resumable.** Each finished run is written to the project's samples at once; cancelling keeps them, and **Continue** adds more.
- **Adaptive top-up.** After the first runs are fitted, **Add runs where it is least sure** places the next ones where the held-out error or the prediction band is largest.

### Fitting

For each ticked output, several candidates are fitted to the samples and scored by k-fold cross-validation (the error on runs left out of each fit):

- **Polynomials** of total degree 1 to 4 in the inputs, with and without cross terms, selected with a ridge penalty, the same scoring idea `infer` uses for its degree and penalty grid but on a static table.
- **Polynomials of transformed inputs:** 1/x, ln x and √x of a positive input, for inverse and power-like dependences.
- **Polynomials fitted to the logarithm of a positive output,** of the inputs or their transforms: ln y linear in 1/T is what finds an Arrhenius-like dependence without a nonlinear fit. Transforming the inputs alone does not; in the stage 0 spike the best of 161 such candidates still missed an Arrhenius rate by 6% of its spread, where ln y in 1/T and ln c fitted it to rounding.
- **A form the person writes:** LaTeX with some symbols marked as coefficients, fitted by nonlinear least squares with the optimizers `fit` uses. Their interface (`OptimizerBackend`, `engine/include/optimizerBackend.hpp`) takes any loss, gradient or residual function, so a table needs no model run; the form reaches the engine as MathJSON, converted from LaTeX in the app as every equation is, its exact Jacobian comes from `differentiateExpression`, and each coefficient needs a start and bounds, which the dialog asks for. This is how "fit to a known equation" is done: the person names the form, Konjugate finds the numbers and the error.

The candidates are listed with their held-out error (RMS and largest, in the output's unit and relative to its spread, and the largest relative error of any run), the number of coefficients, and a residual chart against each input. The relative error matters: in the spike, a polynomial with an RMS error of 2% of the spread gave negative rates over 12% of the range and was wrong by a factor of 80 at one end, because the output spanned four decades. A candidate that changes sign where every sample has one sign is flagged. When runs carry a standard deviation, candidates are scored by the RMS of their standardised residuals (prediction minus run, over its standard deviation), where 1 is as good as the noise allows.

The candidate with the fewest coefficients whose held-out error is within one standard error (over the folds) of the best is preselected; with standard deviations, within the larger of that and 1 in standardised residuals; for a part without noise, within a floor of 1e-9 of the output's spread, so rounding does not decide. In the spike this rule preselected the true form of a noiseless Arrhenius rate, and of the same rate with 2% noise in five seeds out of five, where scoring in the output's unit did so in one of three. The person may pick any candidate. Konjugate never shows only one answer.

### What is kept

The part gains a `fitted` object, additive, so a reader that does not know it ignores it:

- `use`: `"live"` or `"fitted"`.
- `inputs`: each varied input's port key, `minimum` and `maximum`; each held input's key and value.
- `outputs`: for each fitted output, its port key, the chosen equation (LaTeX, MathJSON and bindings to the part's input ports, as an equation model is kept), its held-out errors, and the other candidates with their scores, so another can be chosen later without refitting.
- `samples`: the inputs and outputs of every run, in the part's units, with each run's standard deviation where given and whether it settled.
- `plan`: the sampling method, seed, budget and settle rule.
- `source`: a fingerprint of the live part when it was sampled (the program's source hash and SDK version; an FMU's SHA-256, the `fmuSha256` its node carries, or the installed archive's for an FMU linked by `fmuId` and version only; a plugin's name and version), and the Konjugate version.

Saving the project saves all of it with the live part: there is no separate file to keep track of. Samples are numbers in the document; a fit of a few hundred runs is a few tens of kilobytes. When any part says `use: "fitted"`, the project lists `"fittedParts"` in `requires`, so an engine that predates this refuses the file by name instead of running the live parts and giving other numbers.

### Choosing live or fitted

- **Per part.** The card says **Calculation: Live · Fitted**, with the fit's held-out error beside Fitted. Switching changes nothing else in the model. A rate stays a rate and a value set into an Update state is set at the update instant, as the program's is, so switching moves nothing for a program in the current format (stage 1 tests it). A node program in the older format is a co-simulation step, read at the step's start and reported at its end ([projectSchema.md](../projectSchema.md), the `implementation` paragraph); its fitted version is an equation worked out at the update instant, a step earlier, so switching moves its value by one step ([As built](#as-built)).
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

0. **Spike, no product changes. Done 27 December 2026.** Benches built by hand ran a Python and a C++ version 2 node program, an older-format node program and an imported FMU node with `value` bindings, and a source-term program with constant parameters of its own (a source term refuses `value` bindings, `providerBindingMissing`). A program's contribution to a Rate state is not recorded; sending the output to an Update state with `setsValue` gives it exactly. `fit`'s optimizer interface takes a table's residuals with no model run. Forty-four Latin hypercube runs of an Arrhenius rate matched the analytic answer exactly; fitting them showed that transformed inputs do not find an Arrhenius form while a logarithm of the output does, that RMS alone can approve a badly wrong fit, and that the preselection rule needs the standard-error, standardised-residual and floor details now in [Fitting](#fitting). These are folded into this document. Left for stage 1: the KRUSTY OpenMC samples, a relationship (edge) program on a bench, and FMU benches under whole-model methods.
1. **The `fitted` object and the engine evaluating it** (recommendations 1–3). **Done 27 December 2026**, with the differences in [As built](#as-built); written by hand in tests: a fitted part gives the same numbers as the same equations written as an ordinary source term, to the bit, under Euler, Adaptive and Stiff; range findings fire at the right instants; a fitted node-program output that sets a value keeps the live output's timing (read at the step's start, reported at its end); `requires` refuses the file in an engine without it. Round-trip test: a project with a fitted part saved, reopened in the app and the web codec, and saved again keeps the object field for field.
2. **`fitTable`** (recommendation 6). **Done 27 December 2026** ([As built](#as-built)); with tests on synthetic tables of known forms (a quadratic, an Arrhenius curve, noise of known size), checking that the true form is preselected and its coefficients recovered within their uncertainty.
3. **The test bench and sampling** (recommendations 4–5). **Done 27 December 2026** ([As built](#as-built)); with tests: a deterministic plan for a seed, resume after cancel, parallel and serial benches giving identical samples, a stateful part settling or reported unsettled.
4. **The dialog and the card** (recommendation 7). **Done 27 December 2026** ([As built](#as-built)); with interaction scenarios from Make a fitted version… to a run with the fitted part and Compare live and fitted, including a project saved and reopened with both versions.
5. **Web edition, exports and fingerprints** (recommendations 8–9): a model with an FMU fitted runs in the web edition with the fitted version and says so; code and FMU export write the fitted equations; editing a program makes its fit out of date. **Done 27 December 2026** ([As built](#as-built)); with an interaction scenario in the web edition (an FMU node run as its fitted version, the run saying so), the stage 4 scenario extended to a changed program, its warning, a dismissal and a refit, and `tests/engine/fittedLowering.mjs` comparing the exported programs with the engine.

## As built

Stage 1 (27 December 2026): `engine/src/fittedParts.cpp` reads the model through a source that puts each part in use as its fitted version in the shape of an ordinary part before the plan is compiled, so every method, the Jacobian and validation see ordinary equations: a node's own part as an own part with an equation; a relationship as relationships of the same ends, one per output; a node program as the node's own parts when it reads only the node's own states, the shared parameters and the time, and otherwise as relationships of the node with itself, which read the other nodes' states from the step's snapshot as any relationship does. Each input is converted from what it is bound to into the port's unit and each output from the port's unit into its state's, as the program's ports convert them; a `value` binding becomes a number in the equation. `tests/engine/fittedParts.mjs` runs each kind live and fitted under node by node, Adaptive and Stiff, and a fitted part gives, to the bit, what the same equations written as an own part or a relationship give; `tests/fittedParts.test.mjs` saves, reopens and saves again through the app's model codec, the file layer and the web edition's codec; `tests/releasedVersions.test.mjs` shows Konjugate 2.3.5 refusing a file that requires `fittedParts` when it runs it. Where this differs from the design above:

- **An older-format node program's value moves by a step.** Such a program reads its inputs at the step's start and reports its value at the step's end; its fitted version is an equation worked out at the update instant, so it is a step earlier than the live part, and the test checks exactly that shift. Keeping the lag would have needed a new kind of delayed part threaded through the engine for a format kept only for older files; a program in the current format, and an Update or a rate set by one, moves nothing.
- **Ranges are checked at the end of each global step, not at every evaluation.** Warn and Stop act there; Refuse also checks at every stage of a whole-model method, where an `OutOfDomain` shortens the step. Under node by node, Refuse stops the run as Stop does, since there is no step to shorten. An excursion that starts and ends within one global step is not seen.
- **A file that does not list `fittedParts` is still run as it says.** Validation warns (`fittedRequiresMissing`), as it does for `settlingNodePrograms`, and saving adds the name; the engine uses the fitted version wherever `use` says so.
- **A held input may be a port the part leaves unbound.** An FMU's input left at its own start value can be held while fitting; validation requires a binding only for an input with a range, which the equations read.

Stage 2 (27 December 2026): `konjugateEngine fitTable` (`engine/src/tableFit.cpp`, [engineCli.md](../engineCli.md)), tested by `tests/engine/fitTable.mjs` on a quadratic in two inputs with a cross term, an Arrhenius curve, both with noise of known size in five seeds, and a written form. Choices the design above left open, and one finding:

- **Inputs are scaled before powers are taken.** Each input, transformed, is mapped onto [-1, 1] over the table, so a degree 4 polynomial in a temperature of 300 to 1100 K stays well conditioned; the equation written reads the scaled input, (u − center) / halfRange, and the report gives each input's center and half range, so its coefficients are those of z, not of the raw input. The engine checks that the equation it writes gives the fit's own values.
- **Transforms are combined for up to three inputs.** With more, one input is transformed at a time and the others are read as they are, which keeps six inputs at 266 candidates (7 seconds for 1000 runs on this Mac's cores) instead of tens of thousands.
- **The ridge penalty is chosen per candidate** from a fixed grid by the same held-out score, and the candidate is listed once, with its penalty. Coefficients' standard errors come from the fit's covariance (for a ridge fit, the sandwich form), with the runs' deviations or, without them, the residuals'.
- **"Within the larger of that and 1"** is read as: a weighted candidate qualifies when its standardised RMS is at most the larger of the best's plus its standard error, and 1. Flagged candidates (a change of sign) are not left out of the preselection; the flag is shown beside them.
- **Noise can hide which form is true.** With 1% noise over 30 runs, a quadratic and exp(a + b ln x + c ln² x) fitted equally well within the noise in one seed of five, and the rule took the second. Both are as good as the runs allow, so this is the rule doing what it says; the test uses 0.25% for the quadratic, and keeps the Arrhenius curve at the 2% the spike used. The dialog (stage 4) should show the candidates that are within the noise of the preselected one, not only the one.
- **Held-out predictions are reported for the twelve best candidates and the preselected one**, for their residual charts; a report of 266 candidates over 1000 runs is then about 4.5 MB.

Stage 3 (27 December 2026): `src/fittedBench.mjs` builds a part's bench, `src/fittedSampling.mjs` plans and runs the samples, and `src/fittedPartsRunner.mjs` runs them with the engine in the main process, which offers them to the project window (`fittedPartSample`, `fittedPartSampleStop` and `fittedPartFit`, as `window.engine.fittedParts`) for the dialog of stage 4. `tests/fittedSampling.test.mjs` checks the plan, resuming, parallel against serial and the top-up without the engine; `tests/engine/fittedBench.mjs` samples a node program in each format, an own part and a relationship on real benches, each sample the program's own value, parallel as serial, a part with memory settling or reported unsettled, and goes from a part to its fitted version: sampled, fitted, run fitted, giving the live run's numbers. As built:

- **Every fitted output goes to an Update state of its own**, in the output port's unit, whatever it was bound to, so a sample is the output's value in the unit its fitted equation gives it; the part's other own parts are not on the bench. The bench runs the live part, even when the part is in use as its fitted version.
- **Settling is checked at the end of a duration the plan gives** (`plan.settle`: `{ rule: "window", duration, window, tolerance }`), the second of the two ways [Making a fitted version](#making-a-fitted-version) allows, not in chunks through the live session: a run settled when every output changed by at most the tolerance (times the larger of 1 and its size) over its last window, and one that has not is kept, marked, and left out of the fit. The bench's step is `plan.timeStep`.
- **Corners come first when they are at most a quarter of the runs**; with more inputs, a seeded choice of that many corners. Runs added later are blocks of the plan (`plan.blocks`): another Latin hypercube seeded from the plan's seed and the block's place, or a top-up's points as placed, so every run of a plan is the same when it is rebuilt.
- **"Where it is least sure" is the held-out error of the three runs nearest**, weighted up by the distance to the nearest run, chosen from a seeded pool and kept apart from each other; no prediction band is computed.
- **Parallel by default, one run per core; the dialog's Runs at once sets it.** Time a run measures the memory of a run's whole process tree (the engine, the program and what it starts, sampled every half second, so a run shorter than that is under-counted, which matters only for runs too cheap to need a limit), reads what memory the computer could give (on macOS from `vm_stat`, free, inactive, speculative and purgeable pages, since Node's free memory counts only free pages), and lowers the default to as many as fit in four fifths of it; a number set by the person is kept while the window is open and warned of when it does not fit. Added after fitting the KRUSTY OpenMC program, which on an 8 GB Mac would have run eight copies of its nuclear data at once ([src/processTreeMemory.mjs](../../src/processTreeMemory.mjs)). A plugin that uses every core itself still waits for the solver plugins of the other proposal to say so.
- **A program that reads the time itself** (`t` in `evaluate`), not through a binding, sees the bench's own time, which the plan does not vary.

Stage 4 (27 December 2026): `src/renderer/fittedVersionDialog.mjs` is the dialog, over the pure choices of `src/fittedVersion.mjs` (the inputs and outputs it offers, the degree and run suggestion, the plan, the candidates and residuals, the fitted object), with `tests/fittedVersion.test.mjs`; `src/renderer/renderer.mjs` puts the Fitted version block on a node program's, an own part's and a relationship's card, the Run dialog's **Parts with a fitted version**, and **Compare live and fitted…**; `withFittedUse` in `src/fittedParts.mjs` makes the run's copy of the model. Two interaction scenarios in `tests/interactionRunner.mjs` go from **Make a fitted version…** on a node program to a run with the part fitted, Compare, a save and a reopen with both versions and a refit, and fit a relationship program over the range the last run took, with one input held. The stage-4 scenario found a stage 1 bug: the app keeps an empty equation model beside a program, which the engine's lowering kept beside the fitted equation (`Unknown executable symbol: null`); the lowering now replaces it, and `tests/engine/fittedParts.mjs` runs a part as the app saves it. As built:

- **The runs are written into the part when the dialog is closed**, by Keep this fit, or by Cancel without a fit (the runs only, `use` left live, so a later Make a fitted version… goes on from them), as one change that Undo takes back, not each as it finishes. Writing each run into the project would have made every run an undo step and a re-render of the card while sampling. Cancel keeps no runs when the part has a fit of another plan's ranges, which they would not match.
- **The candidates within the noise of the preselected one are shaded**, with a note to choose by what is known of the part, as stage 2 found the dialog should.
- **The highest degree defaults to 4 for one or two varied inputs, 3 for three and 2 for more**, so the suggested runs (at least 12, three for each coefficient of the most flexible candidate) stay in reach; the person may raise it.
- **Time a run runs the program twice at the middle of the ranges, one at a time**, and takes the second run's time, since the first builds a C++ program or an FMU.
- **Whether a part settles is read from its source:** memory as the code editor reads it, a clock by its constructor (`Clock(` in Python, `k::Clock` in C++); an FMU and an older-format program always settle.
- **The Run dialog's choice is for that run**, remembered while the window is open, not saved in the project or a run configuration; the card's choice is saved.
- **Compare live and fitted runs this part live and fitted**, every other part as it says, with the active run configuration.
- **Refit opens the dialog on the runs and choices kept**; rerunning the same plan when the part changes is stage 5.
- **The dialog needs the engine in the main process**, so the web edition does not offer Make a fitted version…; its card shows a fitted version that exists, with the choice of Live or Fitted. Running it there is stage 5.

Stage 5 (27 December 2026): `src/fittedLowering.mjs` lowers parts in use as fitted in JavaScript as `engine/src/fittedParts.cpp` does, and code export (`src/codeExport.mjs`) and FMU export (`src/fmiCodeGen.mjs`) write the result; `tests/engine/fittedLowering.mjs` runs the page's lowering in the engine, to the bit the engine's own under node by node, Adaptive and Stiff, and compiles C++ and Python exports of every case (rates, Updates, unit conversions, an older-format program, an own state, a shared parameter, a source term and a relationship, two outputs, an FMU node) against the engine's numbers. `withFittedWhereCannotRun` in `src/fittedParts.mjs` makes the run's copy of the model use the fitted version of a part the window cannot run, and the run's status names them. The fingerprint is checked by the engine's validator (`fittedPartOutOfDate`), so the desktop, the web edition, the command line and the MCP server warn alike, and the card says so with **Dismiss…**. As built:

- **The fingerprint is a 64-bit FNV-1a hash, not SHA-256**, of the part's kind, format, source, FMU identity and plugin identity together ([projectSchema.md](../projectSchema.md)). It detects a change, which is all it is for; it is written identically by the page and the engine, which share no hashing library, and an FMU's own SHA-256 is one of its fields.
- **Refit on a changed part sets the old runs aside and opens on the same plan**; the person presses Start runs, as for a first fit, instead of the runs starting as the dialog opens, so the plan can be changed first. Cancel then keeps nothing, since the old equations would otherwise be kept under the new fingerprint.
- **Exports do not check ranges.** A fitted version that warns is written and gives the app's numbers without the findings; one that stops or refuses the step is refused, by name.
- **A fitted Update set once per step from other nodes is refused under a whole-model method**, as the same equation written as a relationship is; a fitted version is held to the rules of what it is written as.
- **An FMU sets no value at the start.** The desktop resolves an FMU node into an older-format program, which reports at the end of the step, so its fitted version sets nothing at the start, in the app, in the web edition and in exports alike.
- **The web edition runs a C++ program fitted only where the page cannot build one** (it is not cross-origin isolated); a Python program runs live there.
- **The page's lowering gives fresh ids** to the relationships and parameter links it adds, where the engine reuses the node's, so the lowered model passes validation as a file; numbers are unchanged.
- **A fit weighted by a deviation output can be used.** A stage 1 and 4 bug, found the same way: the dialog does not fit an output chosen as another's standard deviation, and validation then refused the fitted version in use for want of that output's equation. Such an output needs none now; in use, its state is left as it is.
- **A failed run's reason reaches the dialog.** A stage 4 bug, found by fitting the KRUSTY OpenMC program: the runs said how many failed but not why, since the dialog read the reason from another field than the runs keep it in; a scenario now fails a program on purpose and checks that its own words are shown. The same run found that a conda environment chosen as the Python was run without its folder on `PATH`, so OpenMC could not find its `openmc`; the engine now puts the chosen Python's folder first ([Writing a program](../programs.md#which-python-runs-a-program-and-its-packages)).
- **SSP export carries an FMU node as its FMU**, live, whatever its card says, since the system file holds the FMU itself; every other part is built by FMU export, which writes its fitted version as above.
- **Validation checks the model as a run will have it**, with a part this window cannot run live as its fitted version, so a fitted FMU node does not stop Start in the web edition; when every FMU node runs as its fitted version, the run's copy drops the host's FMU requirements (`fmuStartValues`, `fmuAttachments`, `bindingTransforms`), as the desktop's FMU resolver does.
- **An FMU binding's linear `transform` is applied to the fitted equation's input**, as the FMU's resolved program applies it to the port (the bench samples at the port, with no transform); a transform that maps values one by one is refused while the fitted version is in use. Found while building this stage, as was a range check of a held `value` binding in other units, which compared the raw value with the port's range and now compares the port's value.

## Open questions

- **How large may samples grow** before they belong in an attachment rather than the document? A thousand runs of six inputs and four outputs is about 80 kB of JSON; an attachment would need container version 2 ([kjtFormat.md](../kjtFormat.md)).
- **Should "Warn" be the default outside the range**, or "Stop"? Warn keeps exploratory runs going; Stop is safer for results someone will rely on.
- **Rational functions** (a ratio of polynomials) fit saturating curves well but can have poles inside the range; worth adding with a check for poles, or left to a person's own form?
- **One fit per output, or a joint fit** sharing coefficients across outputs? Separate fits are simpler and are what this proposal describes.

## Not in this proposal

- Identifying dynamic models from a stateful part's step responses.
- Parameter sweeps of a whole model as a feature of their own, although the sampling here is most of one.
- Fitting from measured data rather than from runs of a part (that is `fit` and `infer`).
