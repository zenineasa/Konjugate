/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import test from 'node:test';
import { bindingInsertTitle, EquationEditor, ReferenceChips } from '../src/renderer/equationEditor.mjs';

// Just enough of a page for the editor: elements that hold a value, can be hidden and focused, and send events.
class FakeElement extends EventTarget {
    constructor(dataset = {}) {
        super();
        this.hidden = false;
        this.value = '';
        this.dataset = dataset;
        this.children = [];
        this.focused = 0;
        this.textContent = '';
        this.selectionStart = 0;
        this.selectionEnd = 0;
        const classes = new Set();
        this.classList = { add: (name) => classes.add(name), contains: (name) => classes.has(name), toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) };
    }
    focus() { this.focused += 1; }
    setValue(value) { this.value = value; }
    insert(latex) { this.value += latex; }
    setRangeText(text, start, end) { this.value = this.value.slice(0, start) + text + this.value.slice(end); }
    replaceChildren(...children) { this.children = children; }
    click() { this.dispatchEvent(new Event('click')); }
    setAttribute(name, value) { (this.attributes ??= {})[name] = String(value); }
    getAttribute(name) { return this.attributes?.[name] ?? null; }
    append(...children) { this.children.push(...children); }
    after(element) { this.next = element; }
    contains(node) { return node === this || this.children.some((child) => child?.contains?.(node)); }
    setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; }
}
globalThis.document = { createElement: () => new FakeElement(), activeElement: null };

function make(options = {}) {
    const mathField = new FakeElement();
    const source = new FakeElement();
    const visual = new FakeElement({ mode: 'visual' });
    const latex = new FakeElement({ mode: 'latex' });
    visual.classList.add('active');
    const diagnostics = new FakeElement();
    const references = new FakeElement();
    const calls = [];
    const editor = new EquationEditor({
        mathField, source, diagnostics, modeButtons: [visual, latex], modeKey: 'mode', references,
        onInput: (value, origin) => calls.push(['input', value, origin]), onCommit: (...given) => calls.push(['commit', ...given]), ...options
    });
    return { editor, mathField, source, visual, latex, diagnostics, references, calls };
}
const type = (element, value) => { element.value = value; element.dispatchEvent(new Event('input')); };

test('typing in either field brings the other along and tells the owner where it came from', () => {
    const { mathField, source, calls } = make();
    mathField.setValue = (value) => { mathField.value = value; };
    type(mathField, 'k\\cdot x');
    assert.equal(source.value, 'k\\cdot x');
    type(source, 'k');
    assert.equal(mathField.value, 'k');
    assert.deepEqual(calls, [['input', 'k\\cdot x', 'visual'], ['input', 'k', 'latex']]);
});

test('the mode buttons choose which field shows, and a program hides both', () => {
    const { editor, mathField, source, visual, latex } = make();
    assert.equal(editor.mode, 'visual');
    latex.click();
    assert.equal(editor.mode, 'latex');
    assert.deepEqual([mathField.hidden, source.hidden], [true, false]);
    assert.ok(latex.classList.contains('active') && !visual.classList.contains('active'));
    assert.equal(source.focused, 1, 'the keyboard goes to the field that appeared');
    editor.show(false);
    assert.deepEqual([mathField.hidden, source.hidden], [true, true]);
    visual.click();
    assert.deepEqual([mathField.hidden, source.hidden], [true, true], 'changing mode does not bring back an equation that is not in use');
    editor.show(true);
    assert.deepEqual([mathField.hidden, source.hidden], [false, true]);
});

test('an owner that shows the fields itself can take over a mode change', () => {
    const seen = [];
    const { editor, mathField, latex } = make({ onModeChange: (mode) => { seen.push(mode); return true; } });
    latex.click();
    assert.deepEqual(seen, ['latex']);
    assert.equal(editor.mode, 'latex');
    assert.equal(mathField.hidden, false, 'left as the owner has it');
});

test('a reference goes in at the cursor of the field that is showing, unless editing is not allowed', () => {
    let allowed = true;
    const { editor, mathField, source, latex } = make({ canEdit: () => allowed });
    editor.insertBinding({ kind: 'parameter', symbol: 'k' });
    assert.match(mathField.value, /k/);
    latex.click();
    source.value = 'a+b';
    source.selectionStart = 1;
    source.selectionEnd = 1;
    editor.insert('X');
    assert.equal(source.value, 'aX+b');
    allowed = false;
    editor.insert('Y');
    assert.equal(source.value, 'aX+b');
    assert.equal(mathField.value, 'aX+b', 'the typed insertion also reached the other field');
});

test('a reference put right after a name written \\mathrm{…} is multiplied by it, with \\cdot between, as MathLive would join the two', () => {
    const { editor, source, latex } = make();
    latex.click();
    source.value = '\\mathrm{gain}';
    source.selectionStart = source.selectionEnd = source.value.length;
    editor.insertBinding({ kind: 'parameter', symbol: 'rate' });
    assert.equal(source.value, '\\mathrm{gain}\\cdot \\mathrm{rate}');
    // After an operator, or a one-letter name, as it is.
    source.value = '\\mathrm{gain}+';
    source.selectionStart = source.selectionEnd = source.value.length;
    editor.insertBinding({ kind: 'parameter', symbol: 'rate' });
    assert.equal(source.value, '\\mathrm{gain}+\\mathrm{rate}');
    source.value = '\\mathrm{gain}';
    source.selectionStart = source.selectionEnd = source.value.length;
    editor.insertBinding({ kind: 'parameter', symbol: 'k' });
    assert.equal(source.value, '\\mathrm{gain}k');
});

test('diagnosing says what is wrong, or that it is valid, and returns the verdict', () => {
    const { editor, diagnostics } = make();
    const bindings = [{ kind: 'parameter', symbol: 'k', label: 'k' }];
    assert.equal(editor.diagnose(bindings, 'k').valid, true);
    assert.equal(diagnostics.textContent, 'Valid expression · MathJSON ready');
    assert.ok(diagnostics.classList.contains('valid'));
    assert.equal(editor.diagnose(bindings, 'k+').valid, false);
    assert.ok(!diagnostics.classList.contains('valid'));
    assert.ok(diagnostics.textContent.length > 0 && diagnostics.textContent !== 'Valid expression · MathJSON ready');
});

test('a subclass can change what is checked', () => {
    class Strict extends EquationEditor {
        validate(latex) { return { valid: latex === 'ok', errors: ['Only ok is allowed.'] }; }
    }
    const make2 = () => new Strict({ mathField: new FakeElement(), source: new FakeElement(), diagnostics: new FakeElement() });
    const editor = make2();
    assert.equal(editor.diagnose([], 'ok').valid, true);
    assert.equal(editor.diagnose([], 'no').valid, false);
    assert.equal(editor.diagnostics.textContent, 'Only ok is allowed.');
});

test('reference buttons are drawn from a list, each inserting its own reference', () => {
    const { editor, references, mathField } = make();
    editor.renderReferences([{ kind: 'parameter', symbol: 'k', label: 'k' }, { kind: 'time', symbol: 't', label: 't' }]);
    assert.deepEqual(references.children.map((button) => [button.textContent, button.title]), [['k', 'Insert parameter'], ['t', 'Insert simulation time (seconds)']]);
    references.children[0].click();
    assert.ok(mathField.value.length > 0);
    const chips = new ReferenceChips(new FakeElement());
    chips.render([{ label: 'a', onClick: () => {} }]);
    assert.equal(chips.container.children.length, 1);
    assert.equal(bindingInsertTitle({ kind: 'state' }), 'Insert state reference');
});

// ---- the objective and limit editors -------------------------------------------------------------------------------------------------
import { LimitEditor, ObjectiveEditor } from '../src/renderer/objectiveEditor.mjs';
import { objectiveSummaries } from '../src/objectiveText.mjs';

const makeObjective = (options = {}, Kind = ObjectiveEditor) => {
    const mathField = new FakeElement();
    const source = new FakeElement();
    const diagnostics = new FakeElement();
    const editor = new Kind({ mathField, source, diagnostics, delay: 0, ...options });
    editor.setNames(['tank', 'k']);
    return { editor, mathField, source, diagnostics };
};
const wait = () => new Promise((resolve) => setTimeout(resolve, 5));

test('an objective is checked as one: summaries are allowed, and the engine text is kept', () => {
    const { editor, diagnostics } = makeObjective();
    assert.equal(editor.diagnose([], '\\max\\left(\\mathrm{tank}\\right)+k').valid, true);
    assert.equal(editor.text, 'max(tank) + k', 'a sum keeps the order it is written in');
    assert.equal(diagnostics.textContent, 'Valid objective: the highest value of tank reached in the run, plus k', 'it says what it computes');
    editor.setNames(['tank', 'k'], new Map([['tank', 'Water tank · Temperature']]));
    editor.diagnose([], '\\max\\left(\\mathrm{tank}\\right)');
    assert.equal(diagnostics.textContent, 'Valid objective: the highest value of Water tank · Temperature reached in the run', 'names are called as their chips are');
    assert.equal(editor.diagnose([], 'k+').valid, false);
    assert.equal(editor.text, null, 'nothing to run while it does not read');
    assert.ok(!diagnostics.classList.contains('valid'));
});

test('a limit is the same editor with its own wording', () => {
    const { editor, diagnostics } = makeObjective({}, LimitEditor);
    assert.ok(editor instanceof ObjectiveEditor);
    editor.diagnose([], '\\max\\left(\\mathrm{tank}\\right)');
    assert.equal(diagnostics.textContent, 'Valid limit: the highest value of tank reached in the run');
});

test('the engine is asked once the formula reads, and its answer replaces the line, unless it is stale', async () => {
    const asked = [];
    let reply = { available: true, valid: true };
    const { editor, diagnostics } = makeObjective({ checkWithEngine: async (text) => { asked.push(text); return reply; } });
    editor.diagnose([], '\\mathrm{tank}');
    editor.diagnose([], 'k');
    await wait();
    assert.deepEqual(asked, ['k'], 'typing again cancels the check of what was typed before');
    assert.equal(diagnostics.textContent, 'Valid objective: k', 'the engine had no complaint about k');
    reply = { available: true, valid: false, message: 'The engine says no.' };
    editor.diagnose([], '\\mathrm{tank}');
    await wait();
    assert.equal(diagnostics.textContent, 'The engine says no.');
    reply = { available: false };
    editor.diagnose([], 'k');
    await wait();
    assert.equal(diagnostics.textContent, 'Valid objective: k', 'with no engine to ask, the formula is taken as read');
    editor.diagnose([], 'k+');
    assert.equal(asked.length, 3, 'a formula that does not read is not sent to the engine');
});

test('a summary goes around the selection in the LaTeX field, and a name goes in as a reference does', () => {
    const { editor, source, mathField } = makeObjective();
    mathField.hidden = true;
    source.hidden = false;
    source.value = 'a+b';
    source.selectionStart = 0;
    source.selectionEnd = 1;
    editor.insertSummary(objectiveSummaries.find((summary) => summary.id === 'max'));
    assert.equal(source.value, '\\max\\left(a\\right)+b');
    editor.insertName('tank');
    assert.match(source.value, /\\mathrm\{tank\}/);
    const visual = makeObjective();
    const inserted = [];
    visual.mathField.insert = (latex, options) => inserted.push([latex, options]);
    visual.editor.insertSummary(objectiveSummaries.find((summary) => summary.id === 'final'));
    assert.deepEqual(inserted, [['\\lim_{t\\to T}\\left(#?\\right)', { selectionMode: 'placeholder' }]]);
});

// ---- The tolerance chip of an = or ≠ in a condition (docs/proposals/equalityTolerance.md) ----

// The editor in LaTeX mode, its formula typed and the cursor at `offset`; the chip as the row after the validity line.
function withFormula(latex, offset = latex.length, options = {}) {
    const made = make(options);
    made.editor.setMode('latex');
    made.source.selectionStart = offset;
    type(made.source, latex);
    made.calls.length = 0;
    const chip = made.editor.tolerance;
    const [button, panel] = chip.element.children;
    const buttonNamed = (name) => panel.children[0].children.find((child) => child.dataset?.tolerance === name);
    return { ...made, chip, button, panel, input: chip.input, buttonNamed };
}
const cases = (condition) => String.raw`\begin{cases}1 & ${condition}\\ 0 & \text{otherwise}\end{cases}`;

test('the chip is under the validity line, shown only while the formula has an = or ≠ of two sides', () => {
    const { chip, diagnostics, source } = withFormula('x + 1');
    assert.equal(diagnostics.next, chip.element, 'The chip is not put after the validity line.');
    assert.equal(chip.element.hidden, true, 'A formula without = or ≠ shows the chip.');
    source.selectionStart = 20;
    type(source, cases('t = 0.3'));
    assert.equal(chip.element.hidden, false);
    assert.equal(chip.chip.textContent, 'Equal within ±10⁻¹² ›');
    type(source, cases('t \\ne 0.3'));
    assert.equal(chip.chip.textContent, 'Not equal beyond ±10⁻¹² ›');
    type(source, cases('a = b = c'));
    assert.equal(chip.element.hidden, true, 'A chained equality offers a tolerance of its own.');
    type(source, cases('t < 0.3'));
    assert.equal(chip.element.hidden, true, 'A < shows the chip.');
});

test('with several comparisons the chip is for the one the cursor is in, and names it', () => {
    const latex = String.raw`\begin{cases}1 & t = 0.3\\ 2 & x \ne 2\\ 0 & \text{otherwise}\end{cases}`;
    const { chip, source } = withFormula(latex, latex.indexOf('x \\ne') + 1);
    assert.equal(chip.chip.textContent, 'x ≠ 2: Not equal beyond ±10⁻¹² ›');
    source.selectionStart = latex.indexOf('0.3');
    source.dispatchEvent(new Event('click'));
    assert.equal(chip.chip.textContent, 't = 0.3: Equal within ±10⁻¹² ›');
});

test('the panel sets the comparison\'s own tolerance as one edit, and Exact and Default set 0 and the default', () => {
    const { chip, button, panel, input, buttonNamed, calls, source } = withFormula(cases('t = 0.3'), 20);
    button.click();
    assert.equal(panel.hidden, false, 'The chip did not open its panel.');
    assert.equal(input.value, '1e-12');
    // Into the panel: the formula's own end of an edit waits, since its owner may draw its card again then (a node's own part does).
    panel.dispatchEvent(new Event('mousedown'));
    source.dispatchEvent(new Event('change'));
    assert.deepEqual(calls, []);
    // A tolerance set there is one edit, which ends at once, keeping the card as it is.
    input.value = '10^-9';
    input.dispatchEvent(new Event('change'));
    assert.deepEqual(calls, [['input', cases('t \\overset{\\pm 10^{-9}}{=} 0.3'), 'latex'], ['commit', { keepCard: true }]]);
    panel.dispatchEvent(Object.assign(new Event('focusout'), { relatedTarget: null }));
    assert.equal(calls.length, 2, 'Leaving the panel ended an edit already ended.');
    assert.equal(source.value, cases('t \\overset{\\pm 10^{-9}}{=} 0.3'));
    assert.equal(chip.chip.textContent, 'Equal within ±10⁻⁹ ›');
    assert.equal(chip.chip.classList.contains('own'), true);
    buttonNamed('exact').click();
    assert.equal(source.value, cases('t \\overset{\\pm 0}{=} 0.3'));
    assert.equal(chip.chip.textContent, 'Equal within ±0 ›');
    buttonNamed('default').click();
    assert.equal(source.value, cases('t = 0.3'));
    assert.equal(chip.chip.classList.contains('own'), false);
    calls.length = 0;
    input.value = '-1';
    input.dispatchEvent(new Event('change'));
    assert.deepEqual(calls, [], 'A negative tolerance was written.');
    assert.equal(chip.problem.hidden, false, 'A tolerance that is not one was not said.');
});

test('the panel does not open while the formula must not change', () => {
    const { button, panel } = withFormula(cases('t = 0.3'), 20, { canEdit: () => false });
    button.click();
    assert.equal(panel.hidden, true);
});

test('a warning\'s "Go to the comparison" puts the cursor on the first = or ≠ that has the default tolerance', () => {
    const latex = String.raw`\begin{cases}1 & t \overset{\pm 10^{-9}}{=} 0.3\\ 2 & x = 2\\ 0 & \text{otherwise}\end{cases}`;
    const { chip, source } = withFormula(latex, 0);
    assert.equal(chip.focusDefaultComparison(), true);
    assert.equal(source.selectionStart, latex.indexOf('x = ') + 3);
    assert.equal(chip.chip.textContent, 'x = 2: Equal within ±10⁻¹² ›');
    type(source, cases('t \\overset{\\pm 0}{=} 0.3'));
    assert.equal(chip.focusDefaultComparison(), false);
});

test('a formula left for its tolerance panel ends its edit when the panel is left', () => {
    const { panel, source, calls } = withFormula(cases('t = 0.3'), 20);
    panel.dispatchEvent(new Event('mousedown'));
    source.dispatchEvent(new Event('change'));
    assert.deepEqual(calls, []);
    panel.dispatchEvent(Object.assign(new Event('focusout'), { relatedTarget: null }));
    assert.deepEqual(calls, [['commit']]);
});
