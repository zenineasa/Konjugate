/* Copyright © 2026 Zenin Easa Panthakkalakath */

// No new English on screen without src/i18n.mjs (docs/proposals/i18n.md, "Tests"): a ratchet on the counts
// scripts/countHardcodedText.mjs makes, per UI file and shared module, against tests/i18nHardcodedText.baseline.json.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { baselinePath, countHardcodedText, countHtml, countScript } from '../scripts/countHardcodedText.mjs';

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
