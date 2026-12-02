/* Copyright © 2026 Zenin Easa Panthakkalakath */

// No new English on screen without src/i18n.mjs (docs/proposals/i18n.md, "Tests"): a ratchet on the counts
// scripts/countHardcodedText.mjs makes, per UI file, against tests/i18nHardcodedText.baseline.json.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { baselinePath, countHardcodedText, countHtml, countScript } from '../scripts/countHardcodedText.mjs';

test('no UI file puts more English on screen without t() than its baseline', async () => {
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
