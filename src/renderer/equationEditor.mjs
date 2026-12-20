/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The visual equation editor every formula in the canvas is written in (docs/proposals/tuningEditorsAndPrograms.md): a maths field and a
// LaTeX textarea kept in step, the Visual / LaTeX buttons, inserting a reference at the cursor, a line saying whether the formula is
// valid, and a row of reference buttons. An edge's equation, a source term's, an edge group's, the edge builder's and a tuning objective
// are all one of these; what differs between them (what the references are, what is checked, what a change does to the model) is what
// each owner hands in, never a copy of this. Subclasses change what is checked or what a reference button inserts.

import { latexForBinding, validateEquationLatex } from '../equationModel.mjs';
import { comparisonAtCursor, defaultEqualityTolerance, equalitySignsIn, parseTolerance, toleranceLabel, withComparisonTolerance } from '../equalityTolerance.mjs';
import { t } from '../i18n.mjs';
import { readLatex, toleranceText } from '../latexReader.mjs';
import { formulaText } from '../resets.mjs';
import { symbolsToAddAsParameters } from '../stateEquations.mjs';

// A reference chip's name: the time's label, as timeBinding writes it (and as a model keeps it), in the reader's language; any
// other reference by its own label.
export function referenceLabel(binding) {
    return binding.kind === 'time' && binding.label === `${binding.symbol} (time)` ? t('cards.equation.timeChip', { symbol: binding.symbol }) : binding.label;
}

export function bindingInsertTitle(binding) {
    if (binding.kind === 'time') return t('cards.equation.insertTime');
    return binding.kind === 'parameter' ? t('cards.equation.insertParameter') : t('cards.equation.insertState');
}

// A row of buttons drawn from a list of { label, title, onClick }. Pressing one leaves the focus in the formula being written, as
// "Add k as a parameter" does: a formula that lost it would end its edit under the press, and a node's own field, drawn again when its
// edit ends, would take this row away before the click could insert anything.
export class ReferenceChips {
    constructor(container) {
        this.container = container;
    }

    render(items) {
        this.container.replaceChildren(...items.map((item) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = item.label;
            button.title = item.title ?? '';
            button.addEventListener('mousedown', (event) => event.preventDefault());
            button.addEventListener('click', item.onClick);
            return button;
        }));
    }
}

// MathLive lays a formula out on one line and clips what does not fit, so a long part ("conductance · (temperature_HB − t…")
// was cut off on the right. Every maths field instead wraps, as a line of text does: it grows in height and breaks at the
// spaces MathLive puts around its operators (+, −, =, ·), inside brackets too, and inside a name only when the name alone is
// wider than the field. MathLive's styles live in each field's shadow root, so this sheet is adopted into each one: those on
// the page when it is called, and every field added after (watched for, as a custom element's callbacks are read once, when it
// is defined, and cannot be added to later).
// A fraction at the top of the formula (or in brackets there) is laid out as numerator, bar and denominator one above the other in
// the page's own flow, in place of MathLive's rows at fixed heights, so a numerator that wraps onto two lines pushes the bar down
// rather than running over it; a fraction inside another keeps MathLive's own layout.
const outerFraction = ':is(.ML__base, .ML__base > .ML__left-right) > .ML__mfrac';
let wrappingSheet = null;
export function letMathFieldsWrap() {
    if (!wrappingSheet) {
        wrappingSheet = new CSSStyleSheet();
        wrappingSheet.replaceSync(`
            .ML__latex { flex: 1 1 auto; width: auto; min-width: 0; white-space: normal; }
            .ML__base { display: inline; width: auto; overflow-wrap: anywhere; }
            .ML__left-right { display: inline; }
            .ML__toggles { align-self: flex-start; }
            ${outerFraction} { display: inline-flex; align-items: center; vertical-align: middle; max-width: 100%; }
            ${outerFraction} > .ML__vlist-t { display: block; min-width: 0; }
            ${outerFraction} > .ML__vlist-t > .ML__vlist-r { display: block; }
            ${outerFraction} > .ML__vlist-t > .ML__vlist-r + .ML__vlist-r, ${outerFraction} > .ML__vlist-t > .ML__vlist-r > .ML__vlist-s { display: none; }
            ${outerFraction} > .ML__vlist-t > .ML__vlist-r > .ML__vlist { display: flex; flex-direction: column-reverse; height: auto !important; }
            ${outerFraction} > .ML__vlist-t > .ML__vlist-r > .ML__vlist > span { position: static; height: auto; top: auto !important; text-align: center; }
            ${outerFraction} > .ML__vlist-t > .ML__vlist-r > .ML__vlist > span > .ML__pstrut { display: none; }
            ${outerFraction} > .ML__vlist-t > .ML__vlist-r > .ML__vlist > span > span:not(.ML__frac-line) { display: inline !important; height: auto !important; }
            ${outerFraction} > .ML__vlist-t > .ML__vlist-r > .ML__vlist > span > .ML__frac-line { display: block !important; margin: .12em 0; }`);
    }
    const adopt = (field) => {
        const root = field.shadowRoot;
        if (root && !root.adoptedStyleSheets.includes(wrappingSheet)) root.adoptedStyleSheets = [...root.adoptedStyleSheets, wrappingSheet];
    };
    const adoptWithin = (node) => {
        if (node.nodeType !== Node.ELEMENT_NODE) return;
        if (node.localName === 'math-field') adopt(node);
        node.querySelectorAll('math-field').forEach(adopt);
    };
    new MutationObserver((records) => {
        for (const record of records) record.addedNodes.forEach(adoptWithin);
    }).observe(document.body, { childList: true, subtree: true });
    adoptWithin(document.body);
}

// Under the line that names a formula's unknown symbols, one plain action for each that can be a parameter: "Add k as a
// parameter", which `add(symbol)` does. Pressing one leaves the focus in the formula, so the edit is not ended under it.
export function showAddParameterActions(line, symbols, add) {
    for (const symbol of symbols ?? []) {
        const action = document.createElement('button');
        action.type = 'button';
        action.className = 'addParameterAction';
        action.dataset.symbol = symbol;
        action.textContent = t('cards.equation.addAsParameter', { symbol });
        action.addEventListener('mousedown', (event) => event.preventDefault());
        action.addEventListener('click', () => add(symbol));
        line.appendChild(action);
    }
}

// The tolerance of the = or ≠ the cursor is at, in a formula's maths field and LaTeX textarea (docs/proposals/equalityTolerance.md): a chip
// under the formula, "Equal within ±10⁻¹² ›", which opens a small panel for that one comparison: a number field (1e-9, 0.001, 10^-9),
// Exact (0) and Default (10⁻¹²), and a line saying what the number means. A change writes the comparison's operator again
// (a \overset{\pm ε}{=} b, or the plain sign for the default) and hands the formula to `onInput`, as typing it would, then ends that
// edit with `onCommit({ keepCard: true })`: an owner that draws its card again when an edit ends (a node's own part does) leaves it
// as it is, so the panel stays while it is used. While the panel has the focus, `holdsFocus` says so: the formula's own end of an edit
// (its field left for the panel) waits until the focus leaves the panel too (`deferEnd`).
// The chip is drawn into a new element put after `after`. Shown only while the formula has an = or ≠ that compares two sides.
//   onInput(latex, origin)   origin 'visual' or 'latex', the field that was showing
//   onCommit()               the change is one edit
//   canEdit()                false while the formula must not change (results are open): the chip shows, the panel does not open
export class ToleranceChip {
    #open = false;
    // The comparison the panel is for, by its place among the formula's = and ≠, while the panel is open.
    #pinned = null;
    #applying = false;
    // In the panel, or about to be (a press there takes the focus from the formula before it lands).
    #inPanel = false;
    // An edit of the formula whose end waited while the focus was in the panel.
    #pending = false;

    constructor({ mathField, source, after, onInput = null, onCommit = null, canEdit = () => true }) {
        this.mathField = mathField;
        this.source = source;
        this.onInput = onInput;
        this.onCommit = onCommit;
        this.canEdit = canEdit;
        this.element = document.createElement('div');
        this.element.className = 'equalityTolerance';
        this.element.hidden = true;
        this.chip = document.createElement('button');
        this.chip.type = 'button';
        this.chip.className = 'toleranceChip';
        this.chip.setAttribute('aria-expanded', 'false');
        this.chip.addEventListener('mousedown', (event) => event.preventDefault());
        this.chip.addEventListener('click', () => this.#toggle());
        this.panel = document.createElement('div');
        this.panel.className = 'tolerancePanel';
        this.panel.hidden = true;
        const label = document.createElement('label');
        label.className = 'toleranceField';
        label.append(t('cards.equation.tolerance.field'));
        this.input = document.createElement('input');
        this.input.className = 'toleranceValue';
        this.input.inputMode = 'decimal';
        this.input.spellcheck = false;
        this.input.addEventListener('change', () => this.#typedTolerance());
        this.input.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') { event.preventDefault(); this.#typedTolerance(); }
            if (event.key === 'Escape') { event.preventDefault(); this.#close(); }
        });
        label.append(this.input);
        const button = (text, value, name) => {
            const element = document.createElement('button');
            element.type = 'button';
            element.dataset.tolerance = name;
            element.textContent = text;
            element.addEventListener('mousedown', (event) => event.preventDefault());
            element.addEventListener('click', () => this.apply(value));
            return element;
        };
        this.exact = button(t('cards.equation.tolerance.exact'), 0, 'exact');
        this.standard = button(t('cards.equation.tolerance.default', { tolerance: toleranceLabel(defaultEqualityTolerance) }), defaultEqualityTolerance, 'default');
        const explanation = document.createElement('p');
        explanation.className = 'toleranceExplanation';
        explanation.textContent = t('cards.equation.tolerance.explanation');
        this.problem = document.createElement('p');
        this.problem.className = 'toleranceProblem';
        this.problem.hidden = true;
        this.problem.textContent = t('cards.equation.tolerance.problem', { examples: '1e-9, 0.001, 10^-9' });
        const row = document.createElement('div');
        row.className = 'toleranceRow';
        row.append(label, this.exact, this.standard);
        this.panel.append(row, explanation, this.problem);
        this.element.append(this.chip, this.panel);
        after.after(this.element);
        this.panel.addEventListener('mousedown', () => { this.#inPanel = true; }, true);
        this.panel.addEventListener('focusin', () => { this.#inPanel = true; });
        this.panel.addEventListener('focusout', (event) => {
            if (this.panel.contains(event.relatedTarget)) return;
            this.#inPanel = false;
            if (event.relatedTarget !== this.mathField && event.relatedTarget !== this.source) this.#endEdit();
        });
        for (const field of [mathField, source]) {
            field.addEventListener('blur', (event) => {
                if (!this.panel.contains(event.relatedTarget) && !this.#inPanel) this.#endEdit();
            });
        }
        const moved = () => { if (!this.#applying && !this.#open) this.refresh(); };
        const typed = () => {
            if (this.#applying) return;
            this.#close({ refresh: false });
            this.refresh();
        };
        // Found from either field, for what puts the cursor on a comparison (a warning's "Go to the comparison").
        mathField.toleranceChip = this;
        source.toleranceChip = this;
        mathField.addEventListener('selection-change', moved);
        mathField.addEventListener('focus', moved);
        mathField.addEventListener('input', typed);
        source.addEventListener('input', typed);
        for (const name of ['select', 'click', 'keyup', 'focus']) source.addEventListener(name, moved);
    }

    get holdsFocus() {
        return this.#inPanel;
    }

    // The formula's field was left for the panel: its edit ends when the panel is left.
    deferEnd() {
        this.#pending = true;
    }

    #endEdit() {
        if (!this.#pending) return;
        this.#pending = false;
        this.onCommit?.();
    }

    get #latexShowing() {
        return !this.source.hidden ? 'latex' : 'visual';
    }

    get latex() {
        return this.#latexShowing === 'latex' ? this.source.value : this.mathField.value;
    }

    // The formula's = and ≠, as the reader locates them; none in a formula it cannot read.
    #comparisons(latex = this.latex) {
        try {
            return readLatex(latex, [], { locate: true, crossings: true }).comparisons ?? [];
        } catch {
            return [];
        }
    }

    // The place, among the formula's = and ≠, of the one the cursor is at.
    #placeAtCursor(comparisons) {
        let found;
        if (this.#latexShowing === 'latex') found = comparisonAtCursor(comparisons, { offset: this.source.selectionStart ?? 0 });
        else {
            let prefix = '';
            try {
                const range = this.mathField.selection?.ranges?.[0];
                const position = range ? Math.min(range[0], range[1]) : this.mathField.position;
                prefix = Number.isInteger(position) ? this.mathField.getValue(0, position, 'latex') : '';
            } catch { /* a field not yet drawn: the first */ }
            found = comparisonAtCursor(comparisons, { signsBefore: equalitySignsIn(prefix) });
        }
        return found ? comparisons.indexOf(found) : null;
    }

    // Draws the chip for the comparison at the cursor (or the one the open panel is for), or hides it.
    refresh() {
        const comparisons = this.#comparisons();
        const place = this.#open && this.#pinned !== null ? this.#pinned : this.#placeAtCursor(comparisons);
        const comparison = place === null ? null : comparisons[place];
        if (!comparison?.offered) {
            this.element.hidden = true;
            this.#close({ refresh: false });
            return;
        }
        const tolerance = comparison.tolerance ?? defaultEqualityTolerance;
        const words = t(comparison.relation === 'NotEqual' ? 'cards.equation.tolerance.notEqualChip' : 'cards.equation.tolerance.equalChip', { tolerance: toleranceLabel(tolerance) });
        // With more than one, which comparison it is.
        const several = comparisons.filter((item) => item.offered).length > 1;
        this.chip.textContent = several ? t('cards.equation.tolerance.which', { comparison: formulaText([comparison.relation, ...comparison.sides], (name) => name), chip: words }) : words;
        this.chip.dataset.tolerance = String(tolerance);
        this.chip.dataset.relation = comparison.relation;
        this.chip.dataset.place = String(place);
        this.chip.disabled = false;
        this.chip.classList.toggle('own', comparison.tolerance !== null);
        this.element.hidden = false;
        if (this.#open && document.activeElement !== this.input) this.input.value = String(tolerance);
        this.exact.classList.toggle('active', tolerance === 0);
        this.standard.classList.toggle('active', tolerance === defaultEqualityTolerance);
    }

    // Puts the cursor just after the first = or ≠ that has the default tolerance, so its chip shows; false when there is none.
    focusDefaultComparison() {
        const comparisons = this.#comparisons();
        const place = comparisons.findIndex((item) => item.offered && item.tolerance === null);
        if (place < 0) return false;
        this.#close({ refresh: false });
        if (this.#latexShowing === 'latex') {
            this.source.focus();
            this.source.setSelectionRange(comparisons[place].end, comparisons[place].end);
        } else {
            this.mathField.focus();
            try {
                for (let position = 0; position <= this.mathField.lastOffset; position += 1) {
                    if (equalitySignsIn(this.mathField.getValue(0, position, 'latex')) > place) { this.mathField.position = position; break; }
                }
            } catch { /* a field not yet drawn: the chip still names the first */ }
        }
        this.refresh();
        return true;
    }

    #toggle() {
        if (this.#open) { this.#close(); return; }
        if (!this.canEdit()) return;
        const comparisons = this.#comparisons();
        this.#pinned = this.#placeAtCursor(comparisons);
        if (this.#pinned === null || !comparisons[this.#pinned]?.offered) return;
        this.#open = true;
        this.panel.hidden = false;
        this.problem.hidden = true;
        this.chip.setAttribute('aria-expanded', 'true');
        this.input.value = String(comparisons[this.#pinned].tolerance ?? defaultEqualityTolerance);
        this.refresh();
    }

    #close({ refresh = true } = {}) {
        if (!this.#open) return;
        this.#open = false;
        this.#pinned = null;
        this.panel.hidden = true;
        this.#inPanel = false;
        this.chip.setAttribute('aria-expanded', 'false');
        if (refresh) this.refresh();
        // Closed with the focus outside the formula: the change made in it is one edit now.
        if (document.activeElement !== this.mathField && document.activeElement !== this.source) this.#endEdit();
    }

    #typedTolerance() {
        const tolerance = parseTolerance(this.input.value);
        this.problem.hidden = tolerance !== null;
        if (tolerance !== null) this.apply(tolerance);
    }

    // Gives the comparison the chip is for `tolerance`, as one edit of the formula.
    apply(tolerance) {
        if (!this.canEdit()) return;
        const latex = this.latex;
        const comparisons = this.#comparisons(latex);
        const place = this.#open && this.#pinned !== null ? this.#pinned : this.#placeAtCursor(comparisons);
        const comparison = place === null ? null : comparisons[place];
        if (!comparison?.offered) return;
        this.problem.hidden = true;
        const next = withComparisonTolerance(latex, comparison, tolerance, toleranceText);
        if (next !== latex) {
            const origin = this.#latexShowing;
            this.#applying = true;
            try {
                this.mathField.setValue(next, { silenceNotifications: true });
                this.source.value = next;
                this.onInput?.(next, origin);
                this.#pending = false;
                this.onCommit?.({ keepCard: true });
            } finally {
                this.#applying = false;
            }
        }
        if (!this.#open) this.#pinned = null;
        this.refresh();
        if (this.#open) this.input.value = String(tolerance);
    }
}

// Elements, all optional but `mathField` and `source`:
//   mathField, source   the <math-field> and the LaTeX <textarea>
//   diagnostics         where the validity line is written
//   modeButtons         the Visual / LaTeX buttons; each carries its mode (`visual` or `latex`) in the data attribute named by `modeKey`
//   references          the container the reference buttons are drawn into
// Behaviour handed in by the owner:
//   onInput(latex, origin)   the formula changed by typing ('visual' or 'latex'); the other field has already been brought in step
//   onCommit()               an edit ended (the field lost focus or Enter), for owners that group edits into one undo step
//   canEdit()                false while the formula must not change (results are open); inserting then does nothing
//   onModeChange(mode)       return true to say the owner handled showing and hiding the fields itself
//   hint(latex)              guidance for a valid formula not yet written (a new relationship's 0), shown as a hint
//   addParameter(symbol)     makes a symbol the formula uses but nothing defines a parameter, as one undoable step; given, the
//                            line that names an unknown symbol offers it ("Add k as a parameter")
export class EquationEditor {
    #visible = true;

    constructor({ mathField, source, diagnostics = null, modeButtons = [], modeKey = null, references = null, onInput = null, onCommit = null, canEdit = () => true, onModeChange = null, hint = null, addParameter = null }) {
        this.hint = hint;
        this.addParameter = addParameter;
        this.mathField = mathField;
        this.source = source;
        this.diagnostics = diagnostics;
        this.modeButtons = modeButtons;
        this.modeKey = modeKey;
        this.chips = references ? new ReferenceChips(references) : null;
        this.canEdit = canEdit;
        this.onModeChange = onModeChange;
        const active = modeButtons.find((button) => button.classList.contains('active'));
        this.mode = active && this.#modeOf(active) === 'latex' ? 'latex' : 'visual';
        mathField.addEventListener('input', (event) => this.#typed(event.target.value, 'visual', onInput));
        source.addEventListener('input', (event) => this.#typed(event.target.value, 'latex', onInput));
        if (onCommit) {
            // Not while the focus has gone into the formula's tolerance panel: that edit goes on there, and ends when it is left.
            const commit = () => (this.tolerance?.holdsFocus ? this.tolerance.deferEnd() : onCommit());
            mathField.addEventListener('change', commit);
            source.addEventListener('change', commit);
        }
        modeButtons.forEach((button) => button.addEventListener('click', () => this.setMode(this.#modeOf(button), { focus: true })));
        // The tolerance of an = or ≠ in a condition, under the formula (after its validity line).
        this.tolerance = new ToleranceChip({ mathField, source, after: diagnostics ?? source, onInput, onCommit, canEdit });
    }

    #modeOf(button) {
        return button.dataset[this.modeKey];
    }

    #typed(latex, origin, onInput) {
        // The field that was not typed in follows, without telling anyone.
        if (origin === 'visual') this.source.value = latex;
        else this.mathField.setValue(latex, { silenceNotifications: true });
        onInput?.(latex, origin);
    }

    // The formula as it stands: what is showing, so that it is right even in a field the owner is about to refresh.
    get latex() {
        return this.mathField.hidden ? this.source.value : this.mathField.value;
    }

    // Shows a formula the model holds, in both fields.
    load(latex) {
        this.mathField.value = latex;
        this.source.value = latex;
        this.tolerance.refresh();
    }

    // Shows the field of the current mode, or neither (a program is written in place of the equation).
    show(visible = true) {
        this.#visible = visible;
        this.mathField.hidden = !visible || this.mode === 'latex';
        this.source.hidden = !visible || this.mode !== 'latex';
        if (visible) this.tolerance.refresh();
        else this.tolerance.element.hidden = true;
    }

    setMode(mode, { focus = false } = {}) {
        this.mode = mode === 'latex' ? 'latex' : 'visual';
        this.modeButtons.forEach((button) => button.classList.toggle('active', this.#modeOf(button) === this.mode));
        if (this.onModeChange?.(this.mode)) return;
        this.show(this.#visible);
        if (focus) this.focus();
    }

    focus() {
        (this.mathField.hidden ? this.source : this.mathField).focus();
    }

    // Puts a piece of LaTeX at the cursor of whichever field is showing.
    insert(latex) {
        if (!this.canEdit()) return;
        if (this.mathField.hidden) {
            this.source.setRangeText(latex, this.source.selectionStart, this.source.selectionEnd, 'end');
            this.source.dispatchEvent(new Event('input', { bubbles: true }));
            this.source.focus();
        } else {
            this.mathField.insert(latex);
            this.mathField.focus();
        }
    }

    // A name put right after another written \mathrm{…} is multiplied by it, with \cdot between: MathLive would join
    // \mathrm{flow}\mathrm{rate} into the one name flowrate.
    insertBinding(binding) {
        const latex = latexForBinding(binding);
        const afterName = /\\mathrm\{[^{}]*\}\s*$/.test(this.textBeforeCursor());
        this.insert(afterName && latex.startsWith('\\mathrm{') ? `\\cdot ${latex}` : latex);
    }

    // The LaTeX before the cursor (or the selection) of whichever field is showing.
    textBeforeCursor() {
        if (this.mathField.hidden) return String(this.source.value ?? '').slice(0, this.source.selectionStart ?? 0);
        try {
            const range = this.mathField.selection?.ranges?.[0];
            const start = range ? Math.min(range[0], range[1]) : this.mathField.position;
            return typeof this.mathField.getValue === 'function' && Number.isInteger(start) ? this.mathField.getValue(0, start, 'latex') : '';
        } catch {
            return '';
        }
    }

    // What is checked about a formula; a subclass changes it (the tuning objective is checked differently from an equation).
    validate(latex, bindings) {
        return validateEquationLatex(latex, bindings);
    }

    // What the line says when all is well; a subclass says what is true of its own kind of formula.
    get validMessage() {
        return t('cards.equation.valid');
    }

    // Writes the verdict on the line under the formula.
    showVerdict(valid, message, { hint = false } = {}) {
        if (!this.diagnostics) return;
        this.diagnostics.classList.toggle('valid', valid);
        this.diagnostics.classList.toggle('hint', hint);
        // The verdict as data, for code and tests that must not read the message, which is in the person's language.
        this.diagnostics.dataset.verdict = hint ? 'hint' : valid ? 'valid' : 'invalid';
        this.diagnostics.textContent = message;
    }

    // Checks the formula and says so; returns the validation for owners that act on it. A valid formula the owner has guidance
    // for (`hint`, given the LaTeX) shows that guidance instead, as a hint, never as an error.
    diagnose(bindings, latex = this.latex) {
        const validation = this.validate(latex, bindings);
        const hint = validation.valid ? this.hint?.(latex) : null;
        if (hint) {
            this.showVerdict(true, hint, { hint: true });
            return validation;
        }
        this.showVerdict(validation.valid, validation.valid ? this.validMessage : validation.errors.join(' '));
        if (!validation.valid && this.addParameter && this.diagnostics && this.canEdit()) {
            showAddParameterActions(this.diagnostics, symbolsToAddAsParameters(validation.unknownSymbols, (bindings ?? []).map((binding) => binding.symbol)), this.addParameter);
        }
        return validation;
    }

    // Draws one button per reference (named by referenceLabel); each inserts that reference's LaTeX.
    renderReferences(bindings) {
        this.chips?.render(bindings.map((binding) => ({
            label: referenceLabel(binding), title: bindingInsertTitle(binding), onClick: () => this.insertBinding(binding)
        })));
    }
}
