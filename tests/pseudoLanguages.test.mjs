/* Copyright © 2026 Zenin Easa Panthakkalakath */

// src/pseudoLanguages.mjs (docs/proposals/i18n.md, "Tests"): every English message made into each pseudo-language stays a
// message that works as its English does, and the pseudo-languages are opened only on purpose. Also the interaction runs'
// language (tests/interactionLanguage.mjs).

import assert from 'node:assert/strict';
import test from 'node:test';
import { formatList, formatNumber, formatMessage, languageEntry, loadCatalog, messageArguments, parseMessage, setLanguage, t, useLanguage } from '../src/i18n.mjs';
import { languageArgument, pickerLanguages, resolveLanguage } from '../src/languageChoice.mjs';
import { pseudoMessage } from '../src/pseudoLanguages.mjs';
import english from '../src/locales/en.json' with { type: 'json' };
import { pseudoSummary, softAssert } from './interactionLanguage.mjs';

const argumentsOf = (message) => [...messageArguments(parseMessage(message)).entries()].sort(([a], [b]) => a.localeCompare(b));

test('every English message, in each pseudo-language, parses and keeps its values, plurals and selects', () => {
    for (const code of ['en-XA', 'ja-XA']) {
        for (const [key, message] of Object.entries(english)) {
            const pseudo = pseudoMessage(code, message);
            assert.doesNotThrow(() => parseMessage(pseudo), `${code} ${key}: ${pseudo}`);
            assert.deepEqual(argumentsOf(pseudo), argumentsOf(message), `${code} ${key} changed its values: ${pseudo}`);
        }
    }
});

test('en-XA accents every letter, brackets the message and makes it longer; ja-XA writes CJK without spaces', () => {
    assert.equal(pseudoMessage('en-XA', 'Settings'), '[Šéţţîñĝš ···]');
    assert.equal(formatMessage(pseudoMessage('en-XA', '{count, plural, one {# state} other {# states}} in {name}'), { count: 2, name: 'Tank' }), '[2 šţåţéš îñ Tank ·····]');
    assert.equal(formatMessage(pseudoMessage('en-XA', "Type '{' to start"), {}), '[Ţýþé { ţö šţåŕţ ····]');
    const cjk = pseudoMessage('ja-XA', 'Run settings now');
    assert.match(cjk, /^\[[㐀-鿿]+\]$/);
    assert.ok(cjk.length - 2 < 'Run settings now'.length, 'about as wide as the English, each character being wider');
});

test('a pseudo-language is opened by --lang or ?lang only, never by the picker or the system\'s language', async () => {
    assert.equal(languageArgument(['app', '--lang=en-XA']), 'en-XA');
    assert.deepEqual(resolveLanguage({ forced: 'ja-XA', preferred: ['en'] }).code, 'ja-XA');
    assert.equal(resolveLanguage({ preferred: ['en-XA', 'ja-XA', 'ja'] }).code, 'en');
    assert.ok(!pickerLanguages().some((language) => language.pseudo));
    assert.equal(languageEntry('en-XA').pseudo, true);
    try {
        await useLanguage('en-XA', { unreviewed: true });
        assert.equal(t('common.save'), '[Šåṽé ··]');
        assert.equal(Object.keys((await loadCatalog('ja-XA')).messages).length, Object.keys(english).length);
    } finally {
        setLanguage('en');
    }
});

test('x-dot makes every message one character, places a message\'s elements with it, and writes numbers as English does', async () => {
    assert.equal(pseudoMessage('x-dot', 'Settings'), '·');
    assert.equal(pseudoMessage('x-dot', '{count, plural, one {# state} other {# states}} in {name}'), '·');
    assert.equal(pseudoMessage('x-dot', 'Run with <0>Adaptive</0> (<1>Run settings ›</1>), and so is every trial.'), '·<0>·</0><1>·</1>');
    for (const [key, message] of Object.entries(english)) assert.doesNotThrow(() => parseMessage(pseudoMessage('x-dot', message)), key);
    assert.equal(languageArgument(['app', '--lang=x-dot']), 'x-dot');
    assert.equal(resolveLanguage({ preferred: ['x-dot'] }).code, 'en');
    try {
        await useLanguage('x-dot', { unreviewed: true });
        assert.equal(t('common.save'), '·');
        assert.equal(t('twin.follow.allFollowed', { count: 3 }), '·');
        // x-dot is no locale Intl knows: its numbers and lists are English's.
        assert.equal(formatNumber(1234.5), '1,234.5');
        assert.equal(formatList(['a', 'b', 'c']), 'a, b and c');
    } finally {
        setLanguage('en');
    }
});

test('the pseudo-languages\' runs are put side by side, a column per language', () => {
    const scenario = (name, status, counts) => ({ name, status, checks: [], audit: counts ? { counts } : undefined });
    const summary = pseudoSummary([
        { language: 'en-XA', scenarios: [scenario('opens', 'passed', { untranslated: 2, clipped: 0, overlapping: 0 }), scenario('runs', 'failed', { untranslated: 0, clipped: 1, overlapping: 0 })] },
        { language: 'x-dot', scenarios: [scenario('opens', 'passed', { untranslated: 0, clipped: 0, overlapping: 0 })] }
    ]);
    assert.match(summary, /^\| Scenario \| en-XA \| x-dot \|$/m);
    assert.match(summary, /^\| opens \| 2 English \| clean \|$/m);
    assert.match(summary, /^\| runs \| 1 cut off \(failed\) \| — \|$/m);
    assert.match(summary, /^\| \*\*All\*\* \| 2 English, 1 cut off, 0 overlapping \| 0 English, 0 cut off, 0 overlapping \|$/m);
});

test('a soft assert records what does not hold and goes on; other errors still stop', async () => {
    const recorded = [];
    const soft = softAssert(assert, (error) => recorded.push(error.message.split('\n')[0]));
    soft.equal('Settings', '[Šéţţîñĝš ···]');
    soft.ok(false, 'not held');
    soft(false, 'called as a function');
    soft.match('a', /b/);
    await soft.rejects(Promise.resolve());
    soft.deepEqual([1], [1]);
    assert.equal(recorded.length, 5);
    assert.equal(recorded[1], 'not held');
    assert.throws(() => soft.match('a', 'not a pattern'), { code: 'ERR_INVALID_ARG_TYPE' }, 'an error other than a check\'s is not swallowed');
    assert.equal(soft.strict, soft);
});
