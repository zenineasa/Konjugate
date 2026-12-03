/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The visual equation editor every formula in the canvas is written in (docs/proposals/tuningEditorsAndPrograms.md): a maths field and a
// LaTeX textarea kept in step, the Visual / LaTeX buttons, inserting a reference at the cursor, a line saying whether the formula is
// valid, and a row of reference buttons. An edge's equation, a source term's, an edge group's, the edge builder's and a tuning objective
// are all one of these; what differs between them (what the references are, what is checked, what a change does to the model) is what
// each owner hands in, never a copy of this. Subclasses change what is checked or what a reference button inserts.

import { latexForBinding, validateEquationLatex } from '../equationModel.mjs';
import { t } from '../i18n.mjs';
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
            mathField.addEventListener('change', () => onCommit());
            source.addEventListener('change', () => onCommit());
        }
        modeButtons.forEach((button) => button.addEventListener('click', () => this.setMode(this.#modeOf(button), { focus: true })));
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
    }

    // Shows the field of the current mode, or neither (a program is written in place of the equation).
    show(visible = true) {
        this.#visible = visible;
        this.mathField.hidden = !visible || this.mode === 'latex';
        this.source.hidden = !visible || this.mode !== 'latex';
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
