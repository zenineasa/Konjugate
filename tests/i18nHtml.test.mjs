/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The windows' HTML keeps its English beside each key (data-i18n, data-i18n-attr), so a page reads right before
// translateTree runs and in English: that English must be the catalog's (src/locales/en.json), or the two drift apart.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import english from '../src/locales/en.json' with { type: 'json' };
import { englishText } from '../src/i18n.mjs';

const pages = ['src/renderer/index.html', 'src/exampleGuide/index.html', 'src/twinWindow/index.html', 'src/providerEditor/index.html'];
const entities = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', hellip: '…', rarr: '→', middot: '·', apos: '\'' };
const plain = (text) => text.replace(/&([a-z]+);/g, (whole, name) => entities[name] ?? whole).replace(/\s+/g, ' ').trim();
const voidElements = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);

// Each marked element: its key and English, for its text and for each attribute it names.
function markedWords(html) {
    const found = [];
    const body = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)\b[\s\S]*?<\/\1>/g, '');
    const stack = [];
    // Its text: the one run of its own words, or, for a message that places its elements (<0>…</0>), the whole of it with
    // each child element written so.
    const finish = (entry) => {
        if (!entry.key) return;
        const text = /<\d+>/.test(english[entry.key] ?? '') ? entry.whole : (entry.runs.find((run) => run.trim()) ?? '');
        found.push({ key: entry.key, text: plain(text), where: `<${entry.name}> text` });
    };
    for (const match of body.matchAll(/<(\/?)([a-zA-Z][\w-]*)((?:\s+[^\s=>/]+(?:="[^"]*")?)*)\s*(\/?)>|([^<]+)/g)) {
        const [, closing, rawName, attributes = '', selfClosing, text] = match;
        if (text !== undefined) {
            stack.at(-1)?.runs.push(text);
            for (const entry of stack) entry.whole += text;
            continue;
        }
        const name = rawName.toLowerCase();
        if (closing) {
            const at = stack.map((entry) => entry.name).lastIndexOf(name);
            if (at < 0) continue;
            const closed = stack.splice(at);
            for (let index = closed.length - 1; index >= 0; index--) {
                finish(closed[index]);
                const parent = index ? closed[index - 1] : stack.at(-1);
                if (parent) parent.whole += `</${closed[index].index}>`;
            }
            continue;
        }
        const value = (attribute) => new RegExp(`(?:^|\\s)${attribute}="([^"]*)"`).exec(attributes)?.[1];
        for (const pair of (value('data-i18n-attr') ?? '').split(';').filter(Boolean)) {
            const [attribute, key] = pair.split(':').map((part) => part.trim());
            found.push({ key, text: plain(value(attribute) ?? ''), where: `${attribute} of <${name}>` });
        }
        const parent = stack.at(-1);
        const entry = { name, key: value('data-i18n'), runs: [], whole: '', index: parent ? parent.children++ : 0, children: 0 };
        if (parent) parent.whole += `<${entry.index}>`;
        if (voidElements.has(name) || selfClosing) {
            finish(entry);
            if (parent) parent.whole += `</${entry.index}>`;
        } else stack.push(entry);
    }
    return found;
}

test('every word the HTML marks for translation is its key\'s English', async () => {
    let checked = 0;
    for (const page of pages) {
        for (const { key, text, where } of markedWords(await readFile(page, 'utf8'))) {
            assert.ok(Object.hasOwn(english, key), `${page}: ${where} names ${key}, which en.json does not have.`);
            // As shown: a message quoting its braces ('{ }') shows them plain.
            assert.equal(text, englishText(key), `${page}: ${where} says "${text}", but en.json's ${key} is "${english[key]}".`);
            checked++;
        }
    }
    assert.ok(checked > 250, `Only ${checked} marked words were found.`);
});
