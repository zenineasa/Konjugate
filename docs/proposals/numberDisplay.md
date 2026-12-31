---
type: Proposal
title: "Numbers on screen: one way to show them, every digit on demand, and a setting for how many"
description: "Built 1 January 2027, both stages, with the four open questions decided as recommended. The app shows numbers through about ten formatters with four rules (six significant digits, twelve, every digit, the language's default) and two decimal separators, so the same value reads 295.35 on the canvas, 295.34999999999997 on its card and 295.35 with a dot in German on a plot. One display formatter takes over every read-only number: six significant digits by default, the language's decimal separator, and the exact value on hover, on tap and for copying. Fields, equations, code, files and exports keep every digit. Then a Digits shown setting, 3 to 15, in Settings › General › Appearance. A standing check opens every example and fails on a displayed number with more digits than the setting, and another flags floating-point noise stored in example files."
tags: [proposals, editors, canvas, results, settings, i18n, accessibility]
status: stable
implementation: complete
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Numbers on screen: one way to show them, every digit on demand, and a setting for how many

**Status: proposed and built 1 January 2027.** Both stages are built. The user took every recommendation: six digits by default, no ≈ mark, the language's decimal separator on the canvas and plots, and scientific notation as today. Where the build differs from the text below, [As built](#as-built) says so. The state under [Today](#today) was read from master at `8b85648d`.

## In short

- **One formatter for every number that is only shown.** Six significant digits by default, no padding zeros, scientific notation outside 0.001 to 1,000,000 as the canvas writes it today (1.069 × 10⁻⁵), the language's decimal separator. Cards, tables, the Results tab, dialogs, status messages, plot tooltips and canvas labels all use it, so a value reads the same everywhere.
- **Every digit on demand.** Each shown number keeps its exact value: on hover as a tooltip, on tap or click in a small popover with Copy, and for screen readers as the element's description. Copying a shown number copies the exact value.
- **What a person types and what is saved keep every digit.** Fields, equations, code, project files, exports, CSV and the clipboard of a table never round. A field shows the stored value exactly, so opening it and leaving it changes nothing.
- **A setting, after the formatter.** Digits shown, 3 to 15, default 6, in Settings › General › Appearance. It is about the reader, not the model, so it belongs to the app and not to the project.
- **Checks that keep it so.** An off-screen scenario opens every example and fails on any displayed number with more significant digits than the setting. A test over the example files flags stored floating-point noise, such as 295.34999999999997 where 295.35 was meant.

## Today

The canvas already does this well. `formatStateNumber` and `stateValueText` in [valueFormat.mjs](../../src/renderer/valueFormat.mjs) write a node label's value in at most six significant digits and keep every digit for the label's tooltip. Everywhere else, each part of the app chose its own rule:

| Where | Formatter | Rule | Decimal separator | Every digit on hover |
| --- | --- | --- | --- | --- |
| Canvas labels, port panel, fitted compare line | `stateValueText` (valueFormat.mjs) | 6 significant | always a dot | yes |
| A node card's state summary ("starts at") | `formatExactNumber` (i18n.mjs) | every digit | the language's | not needed, and so 295.34999999999997 K |
| Ports table of a provider's editor | `formatPortValue` (portsTable.mjs) | 6 significant | always a dot | no |
| Engine messages | `numberText` (engineMessages.mjs) | 6 significant | the language's | no |
| Reset badges | `numberText` (resets.mjs) | 6 significant, π recognised | the language's | no |
| Run failures | `numberText` (runFailure.mjs) | 12 significant | always a dot | no |
| Result times | `formatResultTime` | 6 significant | the language's | no |
| Fitted-version dialog, candidates | `formatFittedNumber` | 6 significant | always a dot | no |
| Fitted-version dialog, the equation | none | every digit (302.9748200455612 + 2.8197653807231657 · …) | always a dot | not needed |
| Result plots, tooltips | Plotly `%{y:.6g}` | 6 significant | always a dot | no |
| Counts, sizes, durations | `formatNumber` (i18n.mjs) | the language's default | the language's | no |

So there are four rules and two separators, a German reader sees the same value with a dot on the canvas and a comma on the card, and only canvas labels offer the exact value. The card's summary shows every digit on purpose: `formatExactNumber` is "for a value a person set, which rounding would change". But the summary is not where the value is set; the field below it is. Rounding a display cannot change the model.

## Decisions recommended

### 1. One display formatter

`displayNumber(value, { unit })` in valueFormat.mjs returns `{ text, exact }`, as `stateValueText` does today, which it replaces:

- **text:** the setting's significant digits (6 until stage 2 adds the setting), without padding zeros; scientific notation with × 10ⁿ outside [0.001, 1,000,000), the threshold the canvas uses now; the current language's decimal separator; no grouping separator; the unit after it, as `shownUnit` writes it.
- **exact:** every digit JavaScript holds (the shortest text that reads back as the same number), with the language's separator, and the unit.
- Integers that are counts (rows, runs, nodes, megabytes) keep `formatNumber`, with grouping: they are not measured values and are never rounded.

Every row of the table above moves onto it except counts and the exceptions under decision 6.

### 2. Every digit on demand

- **Hover:** the shown number's element has the exact value as its tooltip, as canvas labels do now.
- **Tap or click:** a small popover with the exact value and a Copy button. This is what touch screens in the web edition get, where there is no hover, and what a keyboard user gets: a shown number in a card or a table can take focus, and Enter opens the popover.
- **Copying:** copying a shown number, from the popover or by selecting it, copies the exact value with a dot, as a field would accept it in any language.
- **Screen readers** hear the shown text, with the exact value as the element's description, so a long number is not read out digit by digit unless asked.

Canvas labels, which are drawn in the 3D view, keep their tooltip; a click there already opens the node's card.

### 3. Values a person set are rounded where they are only shown

A card's summary line, a table cell and a sentence round, like any other display. The field where the value is edited shows it exactly. `formatExactNumber` stays, for fields and nowhere else.

### 4. What never rounds

Fields, equations and their LaTeX, code, project files, exports (CSV, FMU, code), the engine's own output and the result files keep every digit and a dot, as today. The fitted equation is an equation in the model, so it keeps every digit when saved and exported, but the dialog shows its coefficients through the formatter, each with its exact value on demand, instead of 17-digit numbers.

### 5. Plots follow the formatter

Plot tooltips use the setting's digits and the language's separator (Plotly's `separators` layout option). Axis ticks stay as Plotly chooses them; they are a scale, not values.

### 6. Exceptions, each said where it is made

- **Run failures** keep 12 significant digits. Their messages often compare two numbers that differ only in the tenth digit (a crossing at 0.29999999999 against a target of 0.3), and six digits would print them the same. The exact value is on demand as everywhere else.
- **Reset badges** keep writing π and its simple multiples as π.

### 7. The setting

Digits shown: a number from 3 to 15, default 6, in Settings › General › Appearance, kept as a preference of the app and not in the project, for every window, on the desktop and in the web edition. A change shows at once in every open window, including the twin windows. Fifteen is the most a double holds reliably; the exact value is always on demand beyond that. Add-ons that show numbers of their own can read the setting through the add-on API in a later step; this proposal does not change add-ons.

### 8. Floating-point noise in example files

295.34999999999997 in the ventilated room example is 22.2 + 273.15 worked out by its build script; a field showing it exactly will always look like that. A test over every bundled project file flags a stored number of 16 or more significant digits that a decimal of at most 10 significant digits matches within 10⁻¹² relative, and names the file and the path. Each flagged value is fixed at its source (the script that builds the example), and its digest and round-trip save are recorded again, said in each recording note.

## Checks

- **The formatter:** a unit test for digits, thresholds, separators in all nine languages, negative numbers, zero, NaN and infinities, and the exact text reading back to the same number.
- **The display scan:** an off-screen scenario opens every example, each node's card on every tab, the Results tab after a short run, the Parameters table and the fitted-version dialog of each example that has one, and fails on any visible text outside fields, equations and code that holds a number with more significant digits than the setting, naming the place. It runs once with the setting at 6 and once at 3.
- **No new private formatters:** a standing check fails on `toPrecision`, `toFixed` or `String(<number>)` used for display in `src/renderer`, `src/twinWindow` and `src/providerEditor` outside valueFormat.mjs, with an `i18n-ignore`-style marker for the few legitimate uses (code, file names).
- **Example noise:** the test of decision 8.
- **Round trips:** project files are untouched by stages 1 and 2; the round-trip scenario must pass without recording.

## Order of work

1. **Stage 1, one formatter and every digit on demand:** `displayNumber`, the tooltip, the popover with Copy and the screen-reader description; every call site in the table moved onto it; the plots' tooltips and separators; the display scan, the standing check and the example-noise test; the noisy example values fixed at their sources. New text (the popover's title and Copy) in English and drafted in the eight other languages.
2. **Stage 2, the setting:** Digits shown in Settings › General › Appearance, live in every window; the display scan at 3 and 6; the settings page of the user docs; the strings in nine languages.

## As built

- **Engine messages keep the engine's six digits.** Decision 1 put them on the formatter, but the English of a message must match the engine's word for word, so they stay an exception under decision 6, said in `src/engineMessages.mjs`.
- **The source check is a unit test.** The standing checks are a fixed set, so the check that every `toPrecision` and `toExponential` in a window folder is the formatter or carries a `number-display:` note is `tests/numberDisplaySources.test.mjs`. It does not look at `toFixed`, which the app uses for fixed-place shares, sizes and durations.
- **Decision 8 covers values a field shows.** `tests/exampleStoredNoise.test.mjs` reads value, initial value, start value, start, minimum and maximum; appearance, fitted coefficients, MathJSON, meshes and generated models are not shown in a field and are left out. The one example it found, Ventilated Room Heating, was fixed in the generator that writes it, and its digest re-recorded.
- **Rows of a list or a button and numbers inside a sentence get the exact value as a tooltip, not a popover**, because a click there already selects or acts. Numbers standing on their own (the summary line's start value, a relationship array's parameters, a node's time step) get the full popover.
- **Two places keep fewer digits on purpose:** the digital twin's small tiles show two significant figures (the exact value as a tooltip), and the control history's axis numbers four.
- **The display scan** is the interaction scenario "every number an example shows is written with the Digits shown setting's digits, at 6 and at 3". It reads every number with a decimal separator in the page's text, so whole counts (1,002 nodes) are not numbers it judges; it leaves out fields, equations whether in a field or drawn, code, plots (their tooltips follow the setting, their axes are scales) and text that carries `data-own-digits`.

## Decisions taken 1 January 2027

Each question was decided as recommended.

1. **The default.** Six significant digits, as the canvas shows now (recommended), or four, which reads faster but hides differences an engineer often cares about (30.08 °C against 30.0849).
2. **A mark on rounded values.** Write ≈ before a number whose shown text is not its exact value? Recommended not: nearly every measured value is rounded, so the mark would be on almost everything and say little; the exact value is a hover or a tap away.
3. **The decimal separator on the canvas and on plots.** Follow the language, as the rest of the app and the i18n rules do (recommended), or keep a dot there for everyone because engineers often read it so.
4. **Engineering notation.** Keep scientific notation as today (recommended), or write exponents in multiples of three (12.3 × 10⁻⁶), which matches SI prefixes.
