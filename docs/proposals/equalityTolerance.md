---
type: Proposal
title: "Equality in conditions: a tolerance for each = and ≠, and a warning where equality cannot hold"
description: "Proposed and built 20 December 2026, as recommended. An equation's = and ≠ compare two numbers exactly today, so a condition such as t = 0.3 or T = 50 is almost never true and the branch it guards silently never runs. Each = and ≠ in a condition gets a tolerance the author can set from the equation editor, 10⁻¹² by default, scaled with the size of the values; the validator warns where a side changes continuously and the tolerance is still the default; code export and FMU export compare the same way."
tags: [proposals, engine, equations, editors, validation, export]
status: draft
implementation: complete
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Equality in conditions: a tolerance for each = and ≠, and a warning where equality cannot hold

**Status: proposed 20 December 2026 and built the same day, as recommended, in the three stages of the [order of work](#order-of-work)** (the engine, file and export 0e35ddfd, the editor f2d17dfe, the docs and the assistant after them). The five questions were taken as recommended: existing `=` changes to the default tolerance, scaled, written $\overset{\pm ε}{=}$, resets keep refusing equality, and the tolerance is a number. What came out other than written here: the engine keeps `equal` and `notEqual` and carries the tolerance on each comparison, rather than adding two operations, through one function, `equalWithin` (below, The engine); the export writes a small inline function in each comparison rather than one helper per file (below, Code export and FMU export); the chip follows the cursor, so in a formula with one comparison it shows wherever the cursor is, and with several it names the comparison it is for ("x ≠ 2: Not equal beyond ±10⁻¹² ›"); and the warning names the time or the state it is about, not the whole condition, with "Go to the comparison" beside it in the validation list. The Robotics toolbox's 74 engine runs were recorded with the engine before and after and their samples hashed: identical to the bit (the four of its tests that fail, fail the same way with both). The Logistics toolbox, which no longer shares this repository's coordinator, was not recorded; none of its models uses $=$ or $\neq$, so its runs take no path this change touched. The release notes' sentence is written with the release that ships it.

## The problem

A condition in an equation (a `Which` branch, written as cases in the editor) may compare two values with $=$ or $\neq$. The engine compares them exactly: `left == right` on two 64-bit numbers, in both of its evaluators in `engine/src/executionPlan.cpp` (the expression tree and the compiled instructions). Code export writes `==` too.

Exact equality is right for values that are whole numbers held exactly: a mode number, a counter, a flag that is 0 or 1. For anything that changes continuously it is almost never true:

- **Time.** With a fixed step of 0.1, the engine's time after three steps is $3 \times 0.1 = 0.30000000000000004$, so $t = 0.3$ is false at every step and its branch never runs. Under Adaptive and Stiff the step does not land on 0.3 at all.
- **States.** A temperature that rises through 50 is practically never exactly 50 at a step, so $T = 50$ never holds.
- **Values worked out two ways.** $0.1 + 0.2 = 0.3$ is false in 64-bit arithmetic.

Nothing tells the author. The model runs, and a branch they wrote does nothing. No shipped example uses $=$ or $\neq$ in a condition, which is consistent with it rarely doing what is meant. Resets already refuse $=$ and $\neq$ in their conditions (`resetConditionInvalid`, [Resets at events](resetAtEvent.md)), because a reset fires when its condition becomes true and an exact equality is never crossed.

This came to light through CodeQL's `cpp/equality-on-floats` alerts on those two `left == right` lines. The lines are a correct implementation of what the editor offers; what the editor offers is the problem.

## Decisions in brief

1. **Each $=$ and $\neq$ in a condition has a tolerance, $\varepsilon$, which the author can set from the equation editor for that one use.** Two values are equal when they differ by at most $\varepsilon$ scaled to their size (decision 2); $\neq$ is its opposite, with the same tolerance.
2. **The default is $\varepsilon = 10^{-12}$, scaled to the values:** $a$ and $b$ are equal when $|a - b| \le \varepsilon \cdot \max(1, |a|, |b|)$. Below 1 this is an absolute tolerance of $10^{-12}$; above 1 it grows with the values. Without the scaling, an absolute $10^{-12}$ is the same as exact equality for anything larger than about 4,000, because the spacing of 64-bit numbers there is already larger than $10^{-12}$ (it is about $1.2 \times 10^{-10}$ at a million). With it, $t = 0.3$ holds at $0.30000000000000004$, and whole numbers stay apart: $\varepsilon$ would have to exceed about $10^{-4}$ before 9,999 and 10,000 counted as equal.
3. **$\varepsilon = 0$ means exact,** for an author who wants exactly the behaviour of today. A negative or non-finite $\varepsilon$ is refused (`equalityToleranceInvalid`).
4. **The validator warns where equality is unlikely to hold:** where a side of $=$ or $\neq$ reads the time or a Rate state, directly or through a definition, and its tolerance is still the default (`equalityOnContinuous`, a warning, not a refusal). The message names the condition and offers what the author almost certainly means: an ordering ($t \ge 0.3$), a crossing ($T \nearrow 50$, from the crossing operators [Resets at events](resetAtEvent.md) added), or a tolerance chosen on purpose. Once the author sets a tolerance for that use, the warning goes, because a band such as $|T - 50| \le 0.5$ is then their decision.
5. **A tolerance other than the default is shown in the equation itself,** so it is visible wherever the equation is: on the canvas, in the card, in exported code and in the file. It is written $a \overset{\pm 10^{-9}}{=} b$ (and $a \overset{\pm 10^{-9}}{\neq} b$). A use with the default tolerance is written $a = b$, as today.
6. **Code export and FMU export compare exactly as the engine does,** through a small inline function in the exported C++ and Python, so an exported model and a run in Konjugate take the same branches.
7. **Resets keep refusing $=$ and $\neq$.** A reset fires when its condition becomes true, which is a crossing; the crossing operators already say that properly. (See [Open questions](#open-questions).)

## What the author sees

In the equation editor, when the cursor is on an $=$ or $\neq$ inside a condition, a chip appears below the field, in the place the editor already uses for such chips ("set by program ›" in [One editor for nodes and relationships](unifiedEntityEditors.md)):

> **Equal within ±10⁻¹² ›**

Choosing it opens a small panel for that one comparison:

- a number field for the tolerance, accepting `1e-9`, `0.001` and `10^-9`;
- **Exact (0)** and **Default (10⁻¹²)** buttons;
- one line saying what the number means: "Equal when they differ by at most this, times the larger of 1 and their size."

The chip names the default plainly, so an author who never opens it still sees that a tolerance applies. When the tolerance is not the default, the equation shows it ($\overset{\pm 10^{-9}}{=}$), and the chip reads "Equal within ±10⁻⁹ ›".

The warning of decision 4 appears where validation findings already appear, in the card and in the run's findings, with the condition's text and a button that puts the cursor on the comparison, so the chip is one click away.

## The file

- **A comparison with the default tolerance is stored as today:** `["Equal", a, b]` and `["NotEqual", a, b]`, with LaTeX `a = b`. Such a file is byte for byte the file the previous version wrote.
- **A comparison with another tolerance** is stored as `["EqualWithin", a, b, ε]` or `["NotEqualWithin", a, b, ε]`, with `ε` a number and LaTeX `a \overset{\pm ε}{=} b`. A chained equality ($a = b = c$) takes only the default; the editor offers the chip only on a comparison of two values.
- **A file holding either new form lists `"equalityTolerance"` in its top-level `requires`,** which every engine that does not know it refuses by name; the canvas writes and removes that entry, as it does for `resets`.

### What changes for existing files

Under this proposal an existing `["Equal", a, b]` changes from exact to the default tolerance. A run's numbers change only where two values were within $10^{-12}$ of each other (scaled) without being exactly equal, which is the case exact equality got wrong. No shipped example or benchmark uses $=$ or $\neq$ in a condition, so their results stay the same to the bit, and the toolbox runs are recorded and hashed before and after to prove it. The release notes say that = and ≠ in conditions now allow for rounding, and how to get exact equality back (tolerance 0). See [Open questions](#open-questions) for the alternative.

## The engine

- `EqualWithin` and `NotEqualWithin` compile to the same `equal` and `notEqual` operations as `Equal` and `NotEqual`, each comparison carrying its tolerance ($10^{-12}$ for the plain forms) in its literal, and the compiled instruction in its value. Both evaluators in `executionPlan.cpp` share one function, `equalWithin(a, b, ε)` in `engine/include/executionPlan.hpp`, which returns `a == b || |a - b| <= ε * max(1, |a|, |b|)`. A NaN on either side is never equal, as before. Two shared functions that differ only in a tolerance are kept apart, since the tolerance is part of the expression's canonical form.
- The model validator (`engine/src/modelValidator.cpp`) checks the new forms' arity and their $\varepsilon$ (`equalityToleranceInvalid`) and gives `equalityOnContinuous` (decision 4). It already walks conditions to find their comparisons (`resetConditionComparisons`), and the same walk serves.
- Event location is unchanged: it watches only orderings, and an equality is not a switching function.
- The web edition runs the same engine, so it gets the same behaviour with no work of its own.

## Code export and FMU export

`src/codeExport.mjs` wrote `Equal` as a chained `==` in C++ and Python. It now writes each comparison as a small inline function of the two sides and the tolerance, a C++ lambda with `std::fmax` and a Python `lambda`, implementing decision 2 in the same way, with the default or the comparison's own tolerance; no helper is added to the file. FMU export builds on the C++ export, so it follows. `tests/engine/codeExportFidelity.mjs` runs a model with each form in Konjugate and in the exported C++ and Python, under Euler and Runge–Kutta 4, and compares the results ([Code export](../codeExport.md)).

## The editor and the canvas

- `src/latexReader.mjs` reads `\overset{\pm …}{=}` and `\overset{\pm …}{\neq}` into the new forms, and the LaTeX writer writes them back, so a round trip through the editor keeps the tolerance.
- The chip and panel above, in the equation editor and wherever a condition is edited (node and relationship equations, definitions): `ToleranceChip` in `src/renderer/equationEditor.mjs`. The reader locates each $=$ and $\neq$ in the LaTeX (`comparisons` from `readLatex(…, { locate: true })`), and a tolerance set from the panel rewrites only that operator. A maths field gives only how many $=$ and $\neq$ stand before its cursor (MathLive writes a range of a formula flattened), so there the chip is for the last of those, or the first; in the LaTeX field it is for the one the cursor is in. A change from the panel is one undoable edit, and a node's own part does not draw its card again for it, so the panel stays open.
- The validator's new codes are translated into the nine languages, like every new string.

## The assistant

The assistant's rules about conditions (`src/assistantCoverage.mjs`) say that = and ≠ allow for rounding, that a condition on time or a state should be an ordering or a crossing, and that a tolerance is written `\overset{\pm ε}{=}` only when the person asks for one.

## Order of work

1. **Engine, file and export:** the scaled default, the two new forms with `requires`, the validator's two codes, code export and FMU export, with engine tests, export tests and a round-trip test of a file holding each form through save and open. Toolbox recordings hashed before and after.
2. **Editor:** reading and writing the notation, the chip and panel, the warning with its button, translations, and an interaction scenario that sets a tolerance, saves, reopens and runs.
3. **Docs and assistant:** [Project schema](../projectSchema.md), [Code export](../codeExport.md), the assistant's rules, and the release notes' sentence.

## Open questions

1. **Existing files: change `=` to the default tolerance (recommended), or keep it exact?** Keeping it exact would mean a file's `["Equal", a, b]` means exact and the editor writes the default as `["EqualWithin", a, b, 1e-12]` from now on. Every file would stay bit-identical, but the same LaTeX $a = b$ would mean two different things depending on when it was written, and old models would keep the silent failure. Recommended: change it, since the only runs affected are the ones exact equality got wrong.
2. **Scaled or absolute tolerance?** Recommended: scaled, as decision 2 says, because an absolute $10^{-12}$ is exact equality above about 4,000 and so would not fix those cases. An author who wants a fixed band can write it as an ordering, $|x - a| \le w$, which says what it means.
3. **The notation.** $a \overset{\pm 10^{-9}}{=} b$ is recommended because it reads as "equal to within ±10⁻⁹" and keeps the $=$ visible. The alternative, $a =_{10^{-9}} b$, is shorter but less clear.
4. **Equality in resets.** Decision 7 keeps it refused. A reset could instead fire when $|a - b|$ falls to within $\varepsilon$, but that is a crossing of a band, which the crossing operators already express.
5. **Should the tolerance be able to read a parameter** (a symbol in place of a number), so a model's tolerance can be tuned in one place? Not in this proposal: a number keeps the warning of decision 4 simple. It can be added later without changing the file.
