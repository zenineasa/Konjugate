/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Sentences a shared module says in English and the renderer shows through the catalog (docs/proposals/i18n.md): the catalog's English
// must stay the module's own words, so a change to one is not lost in the other.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { reasoningCostNote } from '../src/suggestedLocalModels.mjs';

const english = JSON.parse(await readFile(new URL('../src/locales/en.json', import.meta.url), 'utf8'));

test('each sign-in description in the catalog is the provider\'s own', async () => {
    const source = await readFile(new URL('../src/aiRemoteProviders.mjs', import.meta.url), 'utf8');
    const said = [...source.matchAll(/signInDescription: '((?:[^'\\]|\\.)*)'/g)].map(([, text]) => text.replace(/\\'/g, '\''));
    const keys = Object.keys(english).filter((key) => key.startsWith('settings.signIn.description.'));
    assert.equal(keys.length, said.length, 'One catalog message for each provider that can be signed in to.');
    for (const key of keys) assert.ok(said.includes(english[key]), `${key} is not what src/aiRemoteProviders.mjs says.`);
});

test('the note on reasoning\'s cost in the catalog is the one src/suggestedLocalModels.mjs keeps', () => {
    assert.equal(english['settings.assistant.reasoningCost'], reasoningCostNote);
});
