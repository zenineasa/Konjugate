/* Copyright © 2026 Zenin Easa Panthakkalakath */

// No new English on screen without src/i18n.mjs (docs/proposals/i18n.md, "Tests"): a ratchet on the counts
// scripts/countHardcodedText.mjs makes, per UI file and shared module, against tests/i18nHardcodedText.baseline.json.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { baselinePath, countHardcodedText, countHtml, countScript, shownLiterals, textHelpers } from '../scripts/countHardcodedText.mjs';

test('no UI file or shared module puts more English on screen without t() than its baseline', async () => {
    const baseline = JSON.parse(await readFile(baselinePath, 'utf8'));
    const counts = await countHardcodedText();
    const risen = Object.entries(counts).filter(([file, count]) => count > (baseline[file] ?? 0))
        .map(([file, count]) => `${file}: ${count} pieces of English without t(), ${count - (baseline[file] ?? 0)} more than ${baseline[file] ?? 0}`);
    assert.deepEqual(risen, [], `New text on screen goes into src/locales/en.json and through t() (docs/translating.md); a line that is not for a person to read can say // i18n-ignore: why. After moving text out, node scripts/countHardcodedText.mjs --update lowers the baseline.\n${risen.join('\n')}`);
});

test('what the count takes as English on screen', () => {
    assert.equal(countScript("label.textContent = 'Initial value';"), 1);
    assert.equal(countScript("label.textContent = t('card.initialValue');"), 0);
    assert.equal(countScript("label.textContent = ready ? 'Ready to run' : 'Not ready';"), 1);
    assert.equal(countScript('label.textContent = `${count} states`;'), 1);
    assert.equal(countScript('label.textContent = `${count}`;'), 0);
    assert.equal(countScript("choices.push({ id: 'a', label: 'A node with memory', description: 'Its inputs from its bindings' });"), 2);
    assert.equal(countScript("choices.push({ id: 'a', label: t('editor.node'), description: t('editor.nodeNote') });"), 0);
    assert.equal(countScript("const table = [\n// i18n-ignore-start: the catalog's source\n{ label: 'A node with memory' },\n// i18n-ignore-end\n{ label: 'Another one here' }];"), 1);
    assert.equal(countScript("changes.push({ label: `Remove node ${name} and its relationships` });", { shared: true }), 1);
    assert.equal(countScript("const headline = 'Konjugate is up to date now';", { shared: true }), 1);
    assert.equal(countScript("const entry = { status: 'refused', label: 'step' };", { shared: true }), 0);
    assert.equal(countScript("label.textContent = name;"), 0);
    assert.equal(countScript("button.title = 'Run'; // i18n-ignore: a test fixture"), 0);
    assert.equal(countScript("element.setAttribute('aria-label', 'Close the window');"), 1);
    assert.equal(countScript("Object.assign(row, { textContent: 'None yet' });"), 1);
    assert.equal(countScript("confirm('Discard the changes?')"), 1);
    assert.equal(countScript("{ text: 'Click Run.' }"), 0);
    assert.equal(countScript("{ text: 'Click Run.' }", { tutorial: true }), 1);
    assert.equal(countHtml('<p>Hello there</p><p data-i18n="greeting">Hello there</p>'), 1);
    assert.equal(countHtml('<button title="Close it" aria-label="Close it" data-i18n-attr="title:window.close">×</button>'), 1);
    assert.equal(countHtml('<script>const a = "Not counted";</script><style>.a{}</style><!-- A comment --><b>12</b>'), 0);
    assert.equal(countHtml('<label data-i18n="field.name">Name<input placeholder="Your name"></label>'), 1);
    assert.equal(countHtml('<!doctype html><title translate="no">Konjugate</title><button data-i18n="common.cancel">Cancel <kbd translate="no">Esc</kbd></button>'), 0);
    assert.equal(countHtml('<p translate="no"><b>Konjugate</b> Words</p><p>Words</p>'), 1);
});

test('what the count takes as a sentence a shared module puts together', () => {
    const shared = (source) => countScript(source, { shared: true });
    assert.equal(shared("problems.push(`${name} is switched off, so this cannot read it.`);"), 1);
    assert.equal(shared("problems.push(t('nodeProgram.error.switchedOff', { name }));"), 0);
    assert.equal(shared("return { using: 'hold', reason: 'steady: no change in the span' };"), 1);
    assert.equal(shared("why = `a step back: ${owner} works its updates out once per step`;"), 1);
    assert.equal(shared("if (!title) throw new Error('A template needs a name.');"), 1);
    assert.equal(shared("throw new LocalizedError('library.error.needsName');"), 0);
    assert.equal(shared("return `Runs ${chosen.relativePath} in place of its own binary.`;"), 1);
    assert.equal(shared("return condition ? 'held until the next sample' : null;"), 0, 'a return counts only a literal right after it');
    assert.equal(shared("return 'oncePerStep';"), 0, 'an id is not a sentence');
    assert.equal(shared("lines.push(`    // ${label}: the state it sets, as the run has it`);"), 0, 'a comment in generated code');
    assert.equal(shared("lines.push(`double next = state + step * rate(state);`);"), 0, 'a line of generated code');
    assert.equal(shared("if (a === b) error = null;"), 0);
    assert.equal(shared("problems.push('Read only by Konjugate itself.'); // i18n-ignore: a check of its own files"), 0);
    assert.equal(countScript("problems.push('Something is not right here.');"), 0, 'a UI file counts what it shows, not what it pushes');
});

test('what the count takes as English given to a small helper that makes an element', () => {
    const helper = "function text(tag, content, className = '') {\n    const element = document.createElement(tag);\n    element.textContent = content;\n    return element;\n}\n";
    assert.deepEqual(textHelpers(helper), { text: { index: 1, rest: false } });
    assert.equal(countScript(`${helper}form.append(text('p', 'It may:'));`), 1);
    assert.equal(countScript(`${helper}form.append(text('p', t('packages.review.mayIntro')));`), 0);
    assert.equal(countScript(`${helper}form.append(text('p', ready ? 'Ready to run' : t('run.notReady')));`), 1);
    assert.equal(countScript(`${helper}form.append(text('p', kind === 'addon' ? t('a') : t('b')));`), 0, 'a literal compared is not shown');
    assert.equal(countScript(`${helper}form.append(text('p', \`\${count} · \${unit}\`));`), 0);
    assert.equal(countScript(`${helper}form.append(text('p', 'Ready to run')); // i18n-ignore: a fixture`), 0);
    const children = 'export function element(tag, properties = {}, ...children) {\n    const made = Object.assign(document.createElement(tag), properties);\n    made.append(...children);\n    return made;\n}\n';
    assert.deepEqual(textHelpers(children), { element: { index: 2, rest: true } });
    assert.equal(countScript(`${children}element('p', {}, name, 'was moved');`), 1);
    assert.equal(countScript(`${children}element('div', { className: 'row' }, element('span', { textContent: label }));`), 0, 'a nested element is counted on its own');
    const handedOn = `${helper}function say(line, words) {\n    line.replaceChildren(text('span', words));\n}\n`;
    assert.equal(textHelpers(handedOn).say.index, 1, 'a helper that hands its text on to another');
    assert.equal(countScript(`${handedOn}say(status, 'Checking for updates…');`), 1);
    assert.deepEqual(shownLiterals("ok ? 'Done' : `${n} left`"), ['Done', ' x  left']);
    // A helper whose text is set far down its body, as one side of an expression: an undoable change and what the status bar says of it.
    const change = `function applyChange(transform, message) {\n${'    step();\n'.repeat(20)}    if (message) status.textContent = typeof message === 'function' ? message(after) : message;\n}\n`;
    assert.ok(textHelpers(change).applyChange, 'a parameter shown on any line of the body, inside an expression');
    assert.equal(countScript(`${change}applyChange(() => null, \`\${name} pasted as a copy of its own\`);`), 1);
    assert.equal(countScript(`${change}applyChange(() => null, t('canvas.paste.ownCopy', { component: name }));`), 0);
    const chooses = "function pick(endpoint) {\n    title.textContent = endpoint === 'source' ? t('a') : t('b');\n}\n";
    assert.equal(textHelpers(chooses).pick, undefined, 'a parameter only compared is not the text');
});

test('what the count takes as English on an option group, or in a variable before it is drawn', () => {
    assert.equal(countScript("group.label = 'Elsewhere in the model';"), 1);
    assert.equal(countScript("group.label = t('canvas.endpointPick.elsewhere');"), 0);
    assert.equal(countScript("const found = candidate.label === 'Water tank · Water temperature';"), 0, 'a label compared is not set');
    assert.equal(countScript("const summary = parameter ? value : equation ? 'Equation' : 'No equation';"), 1);
    assert.equal(countScript("const label = document.createElement('label');"), 0, 'a literal handed to a call is not the words');
    assert.equal(countScript("const message = (stderr || stdout).split('\\n').at(-1) || 'Python could not check the program.';"), 1);
});

test('the count reads a value to its own end, not the rest of the line, and not words inside strings or comments', () => {
    const shared = (source) => countScript(source, { shared: true });
    assert.equal(countScript("button.textContent = state === 'failed' ? t('code.failed') : t('code.apply');"), 0, 'a literal compared is not shown');
    assert.equal(countScript("return { error: { message: t('main.signIn.unavailable'), code: 'signInUnavailable' } };"), 0, 'the next property is not the value');
    assert.equal(countScript("label.textContent = t(maximized ? 'frame.restore' : 'frame.maximize');"), 0, 'keys chosen inside t()');
    assert.equal(countScript("label.textContent = cond\n    ? t('a.b')\n    : 'Each state needs its own unique symbol.';"), 1, 'a ? : split over lines');
    assert.equal(countScript("summary.textContent = `${n} ${n === 1 ? 'parameter' : 'parameters'}`;"), 1, 'words inside an interpolation');
    assert.equal(countScript("summary.textContent = `${name({ type: 'axis' })}`;"), 0, 'a value inside a call in an interpolation');
    assert.equal(shared("throw new DataLogError(line, 'The log ended before its column headings.');"), 1, 'an error given its line first');
    assert.equal(shared("throw new Error(`The provider reported an error: ${detail}`, 'httpError');"), 1, 'words in the sentence are not a field');
    assert.equal(shared("// message: the engine's text, as it gave it\nconst a = 1;"), 0, 'a comment');
    assert.equal(shared("const quoted = `\"${value.replace(/\"/g, '\"\"')}\"`;\nthrow new Error('An expression is missing an argument.');"), 1, 'a regular expression with a quote');
});

test('an English default value of a parameter is counted, shown whenever a caller leaves the value out', () => {
    const shared = (source) => countScript(source, { shared: true });
    assert.equal(shared("export function subsystemLocations({ subsystems, rootName = 'Model' }) {}"), 1, 'a destructured default');
    assert.equal(shared("function requireProjectWindow(event, message = 'Only a project window can do this.') {}"), 1, 'a positional default');
    assert.equal(countScript("export async function plot(element, entries, { simulatedLabel = 'Simulated' } = {}) {}"), 1, 'in a window too');
    assert.equal(shared("export function suggestTabs({ projectName = t('twin.tabs.signals') }) {}"), 0, 'a default through t()');
    assert.equal(shared("function save(name = 'Component.kjt', rejection = 'RuntimeError', mode = 'oncePerStep') {}"), 0, 'a file name, an identifier');
    assert.equal(shared("function get(url, { userAgent = 'Konjugate' /* i18n-ignore: sent to a server */ } = {}) {}"), 0, 'marked as not shown');
});

test('a plot\'s English words and a panel\'s log line are counted: a trace\'s name, an annotation\'s text, this.#log and this.#note', () => {
    assert.equal(countScript("const traces = [{ type: 'scatter', mode: 'lines', name: 'Forecast', x, y }];"), 1, 'a trace\'s name');
    assert.equal(countScript("const trace = { x, y, mode: 'markers', name: 'Measured' };"), 1, 'known by its mode');
    assert.equal(countScript("const note = { x: at, y: 1, xref: 'x', yref: 'paper', text: 'new values', showarrow: false };"), 1, 'an annotation\'s text');
    assert.equal(countScript("const traces = [{ type: 'scatter', mode: 'lines', name: t('twin.room.forecast'), x, y }];"), 0, 'a name through t()');
    assert.equal(countScript("const field = element('input', { type: 'text', name: 'label', value });"), 0, 'a form field\'s name is no plot\'s');
    const shared = (source) => countScript(source, { shared: true });
    assert.equal(shared("this.#log(`A WebSocket from ${address} was refused: ${reason}`);"), 1, 'a log line');
    assert.equal(shared("this.#note('Stopped listening.');"), 1, 'a note');
    assert.equal(shared("this.#log(new LocalizedError('settings.push.log.stopped'));"), 0, 'a log line through its key');
});

test('an English error handed on, not thrown, is counted: rejected, passed to onError, returned or kept for later', () => {
    assert.equal(countScript("reject(new Error('The engine session has stopped.'));", { shared: true }), 1);
    assert.equal(countScript("const runOver = () => new Error('The run has finished; the change was not applied.');", { shared: true }), 1);
    assert.equal(countScript("onError(new Error(`The push service stopped: ${reason}`));", { shared: true }), 1);
    assert.equal(countScript("throw new Error('The engine session has stopped.');", { shared: true }), 1);
    assert.equal(countScript("reject('The importer did not finish in time.');", { shared: true }), 1);
    assert.equal(countScript("reject(new LocalizedError('engine.process.sessionStopped'));", { shared: true }), 0);
    assert.equal(countScript("reject(new AssistantProviderError(messagePart('vendorTools.timedOut'), 'requestTimedOut'));", { shared: true }), 0);
});

test('a sentence returned for a window to show is counted, anywhere in what is returned; so is a tutorial step\'s status and a list joined into one line', () => {
    assert.equal(countScript("function note(saved) { return saved.path ? `Saved to ${saved.path}` : `Downloaded ${saved.file} to your downloads`; }"), 1);
    assert.equal(countScript("function note() { return t('tutorial.saved', { path }); }"), 0);
    assert.equal(countScript("status: (ui) => (ui.count ? `Konjugate sees ${ui.count} controllers` : 'Konjugate sees no joystick yet.'),", { tutorial: true }), 1);
    assert.equal(countScript("status: (ui) => (ui.count ? t('tutorials.sees', { count: ui.count }) : t('tutorials.seesNone')),", { tutorial: true }), 0);
    assert.equal(countScript("return [\n    `Inputs: ${inputs}`,\n    `Steps are whole multiples of ${s} s`\n].join(' · ');", { shared: true }), 1);
    assert.equal(countScript("return [\n    '#include <cmath>',\n    `// Written by Konjugate for this model`\n].join('\\n');", { shared: true }), 0);
    assert.equal(countScript("return [`${a}`, `${b}`].join(' · ');", { shared: true }), 0);
});

test('a phrase naming something added to a list a person reads is counted, and so is a sentence under a name that ends in Description, Notice, Note or Label', () => {
    assert.equal(countScript("for (const item of diff.added) lines.push(`Added ${noun} “${item.name}”`);", { shared: true }), 1);
    assert.equal(countScript("for (const item of diff.added) lines.push(t('assistant.diff.added', { kind: noun, name: item.name }));", { shared: true }), 0);
    assert.equal(countScript("lines.push(`${indent}${name}`);", { shared: true }), 0);
    assert.equal(countScript("toolDescription: 'For a GitHub Copilot subscription. GitHub\\'s own tool.',", { shared: true }), 1);
    assert.equal(countScript("removalNote: 'GitHub keeps the sign-in on this computer until you revoke it.',", { shared: true }), 1);
    assert.equal(countScript("keyPageLabel: keyPage ? keyPageLabel || `Get a key from ${name} ›` : '',", { shared: true }), 1);
    assert.equal(countScript("get toolDescription() { return t('vendorTools.copilot.description'); },", { shared: true }), 0);
    assert.equal(countScript("removalNote: provider.removalNote ?? '',", { shared: true }), 0);
});

test('a list joined with an English comma for a person to read is counted, inside a template too; the language\'s separator and an ignored line are not', () => {
    assert.equal(countScript("summary.textContent = t('twin.setup.tabsSummary', { names: tabs.map((tab) => tab.name).join(', ') });"), 1);
    assert.equal(countScript("hint.textContent = `${t('settings.push.keys')}: ${key.signals.join(', ')}`;"), 1);
    assert.equal(countScript("summary.textContent = t('twin.setup.tabsSummary', { names: tabs.map((tab) => tab.name).join(listSeparator()) });"), 0);
    assert.equal(countScript("element.style.setProperty('--marks', marks.join(', ')); // i18n-ignore: a CSS value"), 0);
    assert.equal(countScript("const csv = row.join(',');"), 0);
});
