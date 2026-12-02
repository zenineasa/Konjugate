/* Copyright © 2026 Zenin Easa Panthakkalakath */

// src/pseudoLanguages.mjs (docs/proposals/i18n.md, "Tests"): every English message made into each pseudo-language stays a
// message that works as its English does, and the pseudo-languages are opened only on purpose. Also the interaction runs'
// language (tests/interactionLanguage.mjs).

import assert from 'node:assert/strict';
import test from 'node:test';
import { formatMessage, languageEntry, loadCatalog, messageArguments, parseMessage, setLanguage, t, useLanguage } from '../src/i18n.mjs';
import { languageArgument, pickerLanguages, resolveLanguage } from '../src/languageChoice.mjs';
import { pseudoMessage } from '../src/pseudoLanguages.mjs';
import english from '../src/locales/en.json' with { type: 'json' };
import { softAssert } from './interactionLanguage.mjs';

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
