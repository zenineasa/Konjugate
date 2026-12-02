/* Copyright © 2026 Zenin Easa Panthakkalakath */

// src/languageChoice.mjs and the catalogs a window is given (docs/proposals/i18n.md, "Reviewed and
// unreviewed languages"): the language a launch uses and why, --lang, what the picker lists, and which messages are shown.

import assert from 'node:assert/strict';
import test from 'node:test';
import { english, englishHash, loadCatalog, setLanguage, shownMessages, t, translateTree, useLanguage } from '../src/i18n.mjs';
import { languageArgument, pickerLanguages, pickerName, resolveLanguage, withoutLanguageArgument } from '../src/languageChoice.mjs';

test('--lang=de or --lang de asks for a language the app has; anything else is no language', () => {
    assert.equal(languageArgument(['app', '--lang=de']), 'de');
    assert.equal(languageArgument(['app', '--lang', 'de', 'project.kjt']), 'de');
    assert.equal(languageArgument(['app', '--lang=xx']), null);
    assert.equal(languageArgument(['app', '--lang']), null);
    assert.equal(languageArgument(['app', 'project.kjt']), null);
    assert.deepEqual(withoutLanguageArgument(['app', '--lang=de', 'a.kjt', '--lang', 'en', '--inspect']), ['app', 'a.kjt', '--inspect']);
});

test("a picked language is used, reviewed or not; else the system's, reviewed or not; --lang wins", () => {
    assert.deepEqual(resolveLanguage({ preferred: ['de-DE', 'en-US'] }),
        { code: 'de', unreviewed: true, how: 'system', chosen: null, systemCode: 'de' }, 'a German computer starts in German, unreviewed or not');
    assert.deepEqual(resolveLanguage({ preferred: ['xx-XX', 'en-US'] }),
        { code: 'en', unreviewed: false, how: 'system', chosen: null, systemCode: 'en' }, 'a language the app lacks gives the next one the system lists');
    assert.deepEqual(resolveLanguage({ chosen: 'de', preferred: ['en'] }),
        { code: 'de', unreviewed: true, how: 'chosen', chosen: 'de', systemCode: 'en' }, 'picked by hand, an unreviewed language is used');
    assert.deepEqual(resolveLanguage({ forced: 'de', chosen: 'en', preferred: ['xx'] }),
        { code: 'de', unreviewed: true, how: 'argument', chosen: 'en', systemCode: 'en' });
    assert.equal(resolveLanguage({ forced: 'xx', preferred: ['en'] }).how, 'system');
    assert.equal(resolveLanguage({ chosen: 'xx', preferred: ['en'] }).how, 'system', 'a pick the app no longer has is not used');
    assert.deepEqual(resolveLanguage({ chosen: 'en', preferred: ['de'] }).how, 'chosen');
});

test('the picker lists every language, named in English and in itself', () => {
    const listed = pickerLanguages();
    assert.deepEqual(listed.slice(0, 2).map((language) => [language.code, language.label, language.reviewed]),
        [['en', 'English', true], ['de', 'German (Deutsch)', false]]);
    for (const language of listed.slice(1)) assert.equal(language.label, pickerName(language));
    assert.equal(pickerName({ name: '日本語', englishName: 'Japanese' }), 'Japanese (日本語)');
});

test('a reviewed language shows only what was reviewed against today\'s English; an unreviewed one shows every draft', () => {
    const key = 'numberField.notANumber';
    const other = 'numberField.secondSeparator';
    const catalog = { messages: { [key]: 'Keine Zahl.', [other]: 'Zwei Trenner.' }, sources: { [key]: englishHash(english[key]), [other]: englishHash('older English') } };
    assert.deepEqual(shownMessages('de', catalog), { [key]: 'Keine Zahl.' }, 'a stale message shows its English');
    assert.deepEqual(shownMessages('de', catalog, { unreviewed: true }), catalog.messages);
    assert.equal(englishHash('abc'), '900150983cd24fb0d6963f7d28e17f72');
});

test('German\'s catalog loads, and in use while unreviewed every message it has is shown', async () => {
    try {
        const { messages } = await loadCatalog('de');
        assert.equal(Object.keys(messages).length, Object.keys(english).length, 'German has a draft of every message');
        await useLanguage('de', { unreviewed: true });
        assert.equal(t('settings.page.general'), 'Allgemein');
        await useLanguage('de');
        assert.equal(t('settings.page.general'), 'General', 'nothing is signed off yet, so a reviewed use shows English');
    } finally {
        setLanguage('en');
    }
});

// Just enough of the DOM for translateTree.
function element(attributes = {}, children = []) {
    const node = {
        nodeType: 1, attributes: { ...attributes }, childNodes: children,
        get children() { return this.childNodes.filter((child) => child.nodeType === 1); },
        getAttribute(name) { return this.attributes[name] ?? null; },
        setAttribute(name, value) { this.attributes[name] = value; },
        set textContent(value) { this.childNodes = [{ nodeType: 3, data: value }]; },
        replaceChildren(...nodes) { this.childNodes = nodes.map((node) => (typeof node === 'string' ? { nodeType: 3, data: node } : node)); },
        get textContent() { return this.childNodes.map((child) => (child.nodeType === 3 ? child.data : child.textContent)).join(''); }
    };
    return node;
}
const text = (data) => ({ nodeType: 3, data });

test('translateTree puts a page\'s marked words in the language in use, keeping icons and spacing', () => {
    const plain = element({ 'data-i18n': 'settings.page.general' }, [text('General')]);
    const icon = element({});
    const withIcon = element({ 'data-i18n': 'frame.examples' }, [icon, text('\n  Examples  ')]);
    const attributes = element({ 'data-i18n-attr': 'aria-label:frame.minimizeButtonLabel; data-tooltip:frame.minimizeButtonLabel', 'aria-label': 'Minimize' });
    const missing = element({ 'data-i18n': 'no.such.key' }, [text('Kept')]);
    const root = {
        querySelectorAll: (selector) => [plain, withIcon, attributes, missing].filter((node) => node.getAttribute(selector.slice(1, -1)) !== null)
    };
    try {
        setLanguage('de', { 'settings.page.general': 'Allgemein', 'frame.examples': 'Beispiele', 'frame.minimizeButtonLabel': 'Minimieren' });
        translateTree(root);
        assert.equal(plain.textContent, 'Allgemein');
        assert.equal(withIcon.childNodes[0], icon, 'an icon beside the text stays');
        assert.equal(withIcon.childNodes[1].data, '\n  Beispiele  ');
        assert.equal(attributes.getAttribute('aria-label'), 'Minimieren');
        assert.equal(attributes.getAttribute('data-tooltip'), 'Minimieren');
        assert.equal(missing.textContent, 'no.such.key', 'a key with no message shows the key, which the catalog check forbids');
    } finally {
        setLanguage('en');
    }
});

test('a message places the elements of a sentence, in its own word order, as text', () => {
    const strong = element({ class: 'key' }, [text('replacing the project')]);
    const icon = element({});
    const sentence = element({ 'data-i18n': 'test.placed' }, [text('Each opens, '), strong, text(', and runs.'), icon]);
    const root = { querySelectorAll: (selector) => (selector === '[data-i18n]' ? [sentence] : []) };
    try {
        setLanguage('de', { 'test.placed': 'Jede ersetzt <0>das <b>Projekt</b></0> und läuft.' });
        translateTree(root);
        assert.equal(sentence.childNodes.length, 3, 'a child the message does not place is left out');
        assert.equal(sentence.childNodes[1], strong, 'the element itself, its attributes kept');
        assert.equal(strong.attributes.class, 'key');
        assert.equal(sentence.textContent, 'Jede ersetzt das <b>Projekt</b> und läuft.', 'the words between the tags are text, never HTML');
    } finally {
        setLanguage('en');
    }
});
