---
type: Proposal
title: Growth a model is meant to have
description: "Accepted 10 December 2026 (all six recommendations; the three questions answered as recommended) and built: the author of a model that is unstable on purpose (a walker's falling stance leg, a traffic wave, a population) marks the growth as intended, with a reason kept in the project; the warning then reads as a note with that reason and no longer counts as a model warning, and comes back when an edit makes the model grow faster than it was marked for. Also: the warning leads with the growth, not the step, under every method."
tags: [proposals, numerics, validation, stability, examples, editors]
status: draft
implementation: complete
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Growth a model is meant to have

**Status: accepted 10 December 2026, with all six recommendations, and built in the three stages of the [order of work](#order-of-work)** (the engine's rate and words 12b184a6, the mark in the app 94ced917, the examples and guides after it). The three questions were answered as recommended: a margin of 25%, a reason required, and the issues list alone. Two things came out other than written here, said where they are: the traffic ring grows at 0.0864 per second, not 0.0865 (its guide had rounded the step's amplification), and a version before this one drops the field when it saves a marked project, rather than keeping it ([In the project](#in-the-project)). Raised by a reviewer of 3.0: the new Simplest Walker example opens with "1 model warning", which reads as a mistake in the model, though the instability is the point of it.

## The problem

Before a run, Konjugate looks at the model's dynamics at its starting values, and when a mode grows whatever the step, it warns ([Numerical stability diagnostics](numericalStabilityDiagnostics.md)): "The model has a mode that grows whatever the step ('theta' moves fastest) -- this looks like a modeling or gain-tuning issue rather than a numerics one; check whether this dynamics is intentionally unstable." That is the right default. A sign written the wrong way round, or a gain with the wrong sign, makes a model grow, and it is one of the most common mistakes a person makes, so it is worth saying before they wonder why the plot runs away.

But some models grow because the thing they describe does. Two of the 31 bundled examples open with this warning, and both guides spend a paragraph explaining it away:

- **Simplest Walker** (Garcia et al. 1998): "Konjugate flags the model with one warning, that it has a mode that grows 'whatever the step', in θ. That is the stance leg, an inverted pendulum, falling forward, not a numerical problem: each heel strike catches it."
- **Phantom Traffic Jam** (Bando et al. 1995): "Konjugate flags the model with one warning, that it grows 'whatever the step' […] That is the traffic instability itself, not a numerical one."

An inverted pendulum before its controller acts, a population with room to grow, a chain reaction, a bank balance with interest, an epidemic's early days: all of them would warn the same way. Konjugate cannot tell growth that is meant from growth that is a mistake, because the difference is not in the equations: it is in what the author meant. Only the author can say, and today there is nowhere to say it, so the warning stays on the model for everyone who opens it, and a paper example makes a poor first impression.

Rewording the warning does not solve it, since the right words depend on the model. Leaving out the warning when a reset sets the growing state (a heel strike catches the leg) fits the walker but not the traffic ring, which has no resets and is the same case.

## What exists today

- **The check.** `addWholeModelStability` in `engine/src/modelValidator.cpp` assesses the model's Jacobian at its initial states (`assessWholeModelStability`, `engine/src/stabilityAnalysis.cpp`; node by node, each node's neighbours held, past 400 integrated states). An eigenvalue with a real part above the neutral rate makes the assessment `unconditionallyUnstable`, and the validator adds `numericsPotentiallyUnstable`, a warning, located at the active run configuration, with the variant `growsWhateverStep` (Adaptive, Stiff) or `fixedGrowsWhateverStep` (fixed-step methods), and the arguments `symbol` (the state that moves fastest, by its symbol alone), `named`, `judged` and `stateCount`. The fixed-step variant also gives `method`, `step` and `amplification`. Neither gives the growth rate itself, though the eigenvalues it comes from are at hand.
- **The fixed-step sentence blames the step.** The traffic ring runs with Runge–Kutta 4, so its warning begins "The model may be unstable with Runge–Kutta 4 at its step of 0.02 s (amplification factor 1.00173 > 1 per step)" and only then says that no step can stabilize it. An amplification of 1.00173 per 0.02 s is a growth of 0.0864 per second, the traffic wave's own rate (the guide linearises the ring by hand and gets 0.0879): a smaller step would not change it.
- **The app.** The status bar counts warnings ("1 model warning", `canvas.validation.warnings`), and the issues list (`#validationIssues`, `renderer.mjs`) shows each issue as a button, with an action beside some of them (Use Stiff, semi-implicit Euler, cut the ring). There is no way to mark any issue as expected.
- **Run findings are a separate matter.** During a run, the early growth check flags a state whose change grows for four steps running, and the app keeps such a finding once the run completes only on a node a confirming check also flagged (`confirmedFindingsOnceCompleted`). The traffic ring's run raises 1,291 early findings, every one of them dropped at completion; the walker's raises none. They are not what the reviewer saw, and the early check's looseness on healthy models is its own finding (below, [Not part of this](#not-part-of-this)).
- **Agents see none of it.** The MCP server passes a validation's errors to an agent and leaves its warnings out (`problemLines` in `src/mcpServer/tools.mjs`), so an agent is not told of this warning today, marked or not.

## The idea

The author says the growth is intended, once, with a reason, and the reason travels with the model.

- In the issues list, the warning gets an action beside it, **It is meant to grow…**. It opens a short field under the warning: "Why does this model grow?", with an example in its placeholder ("the stance leg falls forward until each heel strike catches it"), and **Mark as intended**.
- Marked, the warning no longer counts: the status bar says "Model valid", as for a model with no warnings. The issues list keeps the line, as a note: its dot a quiet grey-green rather than the warning's orange (a new style; the list has only warnings and errors today): "Grows at 0.99 per second, whatever the step ('theta' moves fastest): intended. The stance leg falls forward until each heel strike catches it." The last sentence is the author's.
- Beside the note, **Not intended** takes the mark away, and the warning is back. Marking and unmarking are model changes like any other: undone as one step, and the project is unsaved until it is saved.
- The mark is kept in the project, so whoever opens it next reads the note with the author's reason, not the warning. This is what fixes the first impression: the walker opens as "Model valid", and the reason is one click away in the issues list.
- If an edit makes the model grow noticeably faster than it was marked for, the warning comes back as a warning, saying so: "Grows at 2.4 per second, whatever the step ('theta' moves fastest), faster than the 0.99 per second marked as intended. Check the change; mark it again if it is meant." Marking again keeps the reason, ready to edit. A mark is the author's statement about the growth they knew of, not a licence for any growth the model might later have.

### Why a growth rate, and not a state

A mark has to say what it was for, so that a different growth brings the warning back. The state that "moves fastest" is the obvious choice and the wrong one. In the traffic ring it is `x`, a symbol all 21 cars share; which car's `x` leads depends on rounding, and the ring's growing mode involves every car. Tying the mark to one state's id would bring the warning back after edits that change nothing about the instability, and tying it to the symbol would mean nothing when several nodes share it.

The growth rate does not have this problem. It is the largest real part among the eigenvalues the check already computes, in 1/s: 0.99 per second for the walker at its starting values, about 0.087 for the traffic ring. It does not depend on which state is named, on the method or on the step, and a mistake, such as a gain with the wrong sign, usually changes it a lot. So the mark keeps the rate the author saw, and the warning comes back when the model's rate goes above it by more than a margin. A model that stops growing has no warning to mark, and its mark lies dormant (kept, shown nowhere) until it grows again.

What this lets through, to be honest about it: a second growing mode slower than the marked one, added by a later edit, stays hidden while the first is there. The check today reports only the fastest mode either way, so the mark hides nothing the warning showed.

### The warning's own words

Whatever the method, a growth no step can hold leads with the growth, with its rate, and says what to do in both cases:

> The model grows at 0.0864 per second whatever the step ('x' moves fastest), so it is the dynamics that grow, not the numerics. If the model is meant to grow (an inverted pendulum, a traffic wave, a population), mark it as intended; otherwise check the signs and gains of what feeds 'x'.

For a fixed-step method the amplification per step is kept as a detail after it, not as the headline. The engine gives the rate as a new argument, `growthRate`, on both variants; the variants and every other argument stay as they are, so what reads them by code keeps working.

## In the project

A new optional top-level object, written only when a mark exists:

```json
"intendedGrowth": { "reason": "The stance leg falls forward until each heel strike catches it.", "rate": 0.99 }
```

- `reason`: required, the author's words, at most 300 characters. A mark with no reason would quiet the warning and tell the next reader nothing, which is the problem this solves.
- `rate`: the growth rate in 1/s when it was marked, as the engine gave it.

One mark per project, since the check reports the model's growth as a whole, not per configuration: it is located at the active run configuration only because that holds the method and step its other variants depend on. The engine does not read the object: it is the app's matter, like `tuningSetup`. So it is not in `requires`: an older Konjugate opens the file and shows the warning as it always did. As built, checked: an older app writes only the top-level fields it knows when it saves (`projectFileDocument` in the renderer), so saving a marked project there drops the mark, and the warning is back when it is opened in this version, ready to be marked again. Losing a note is mild; making older versions refuse the file over it, with `requires`, would not be.

## Who may mark

The person, in the app. An agent may not: `change_model` gets no operation for it, and the panel's assistant cannot propose it. An agent told by a warning that the model grows should look at the model, or ask the person; one that could quiet the warning itself would make the mark worthless. An agent reads the mark as part of the document (`describe_model` gives the whole document), and when the MCP server starts passing warnings to agents (not part of this), a marked growth goes as the note, with the reason.

## The two examples

- **Simplest Walker**: marked, "The stance leg is an inverted pendulum and falls forward until each heel strike catches it: that is how it walks."
- **Phantom Traffic Jam**: marked, "The even flow is unstable: a small disturbance grows into the jam that moves backward around the ring, which is what the model shows."

Each guide's paragraph about the warning becomes one sentence: the model's growth is marked as intended, why, and where to read the note. In all nine languages; the other eight drafted by agents and shown unreviewed, as every guide translation is ([I18N](i18n.md)).

## Recommendations

1. **The mark is the author's, with a required reason, kept in the project** as `intendedGrowth: { reason, rate }`, one per project, not read by the engine and not in `requires`.
2. **Tied to the growth rate**, the largest real part of the eigenvalues at the starting values, given by the engine as the new argument `growthRate`; the warning comes back when the rate passes the marked one by more than **25%**. The margin is a judgement: wide enough that tuning a parameter or moving a starting value a little does not bring the warning back, narrow enough that a wrong sign or a doubled gain does. To be checked in stage 1 against both examples, by moving their parameters across the ranges their guides use.
3. **Marked, it is a note, not a warning**: not counted in the status bar, shown in the issues list as a note, a dot of its own colour, with the rate and the author's reason, with **Not intended** beside it. Marking and unmarking are one undoable step each.
4. **The warning leads with the growth under every method**, with its rate, and says both what to do if it is meant and what to check if it is not. The fixed-step amplification stays as a detail.
5. **Only the person marks.** No `change_model` operation, nothing the assistant can propose.
6. **Both paper examples ship marked**, and their guides' paragraphs about the warning shorten to a sentence, in all nine languages.

## Order of work

1. **The engine's rate and words.** `growthRate` on both variants of `numericsPotentiallyUnstable` (whole-model and node-by-node assessments; the largest real part, in 1/s), and the warning's new sentence, in English in the engine and in the app's message for each language (the other eight drafted, unreviewed). Engine tests: the rate of a one-state `ẋ = a·x` model is `a`, under each method and step; the walker's and the ring's rates are what their guides derive. The example digests do not change, since no number of any run does.
2. **The mark in the app.** `intendedGrowth` read and written with the project; a small pure module (`src/intendedGrowth.mjs`) that, given the validation's issues and the mark, says which warning is now a note and which comes back, so that the desktop, the web edition and later the MCP server share one rule; the action, the field, the note, **Not intended**, undo and redo; the status bar's count. Unit tests for the module, each rule case on its own (marked; marked and faster by 24% and by 26%; marked and no longer growing; a mark with an empty reason refused). Round trip: a marked project saved, closed and reopened keeps its mark and its note. (As built: the engine never reads the field, so any engine opens the file; the 2.3.5 app opens it and shows the warning, but drops the field when it saves, as [In the project](#in-the-project) says.)
3. **The examples and guides.** Both examples marked, with the reasons above; the guides shortened in nine languages; the interaction scenarios that open the walker and the ring say "Model valid" and find the note with its reason. The example-guide tests pass.

Each stage is a commit of its own, with the tests above, `npm test`, and the interaction scenarios that open these examples or read the issues list.

## Not part of this

- **The early growth findings during a run** on healthy models (a spring let go raises "possible developing instability"), and agents being given them unfiltered. That is a separate finding with its own fix (the MCP server applies `confirmedFindingsOnceCompleted` as the app does), and the early check's threshold is older engine work.
- **Marking other warnings.** A stiff model, an undamped oscillation under Explicit Euler, a ring of updates: each comes with something the person can do about it, and Konjugate offers it. Growth is the one warning about what the author means, so it is the one a mark is for. A general way to quiet any warning would let real advice be switched off and forgotten.
- **Passing warnings to agents.** Today the MCP server gives agents errors only; whether it should give them warnings, and how, is its own question.

## Questions for the maintainer

Answered 10 December 2026, each as recommended: 25%, a reason required, the issues list alone.


1. Is 25% the right margin for the warning to come back, or would you rather it come back at any rise in the rate (strict, more re-marking) or only at a doubling (lenient)?
2. Should the reason be required, as recommended, or may a mark have none?
3. Should a marked growth say anything outside the issues list, for example a small "grows by design" line in the status bar's tooltip, or is the issues list enough?
