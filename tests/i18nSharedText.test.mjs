/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Sentences a shared module says in English and the renderer shows through the catalog (docs/proposals/i18n.md): the catalog's English
// must stay the module's own words, so a change to one is not lost in the other.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { programExamples } from '../src/programExamples.mjs';
import { programSdkNames } from '../src/programSdkNames.mjs';
import { integrationMethods } from '../src/integrationMethods.mjs';
import { reasoningCostNote } from '../src/suggestedLocalModels.mjs';

const english = JSON.parse(await readFile(new URL('../src/locales/en.json', import.meta.url), 'utf8'));

test('each sign-in description in the catalog is the provider\'s own', async () => {
    const source = await readFile(new URL('../src/aiRemoteProviders.mjs', import.meta.url), 'utf8');
    const said = [...source.matchAll(/signInDescription: '((?:[^'\\]|\\.)*)'/g)].map(([, text]) => text.replace(/\\'/g, '\''));
    const keys = Object.keys(english).filter((key) => key.startsWith('settings.signIn.description.'));
    assert.equal(keys.length, said.length, 'One catalog message for each provider that can be signed in to.');
    for (const key of keys) assert.ok(said.includes(english[key]), `${key} is not what src/aiRemoteProviders.mjs says.`);
});

test('each run method\'s name in the catalog is src/integrationMethods.mjs\'s', () => {
    for (const method of integrationMethods) assert.equal(english[`codeExport.method.${method.id}`], method.name, `codeExport.method.${method.id} is not the method's name.`);
});

test('the note on reasoning\'s cost in the catalog is the one src/suggestedLocalModels.mjs keeps', () => {
    assert.equal(english['settings.assistant.reasoningCost'], reasoningCostNote);
});

test('the code editor\'s markup says in English what its keys say', async () => {
    const source = await readFile(new URL('../src/providerEditor/editorCore.mjs', import.meta.url), 'utf8');
    const markup = source.slice(source.indexOf('const markup = `'), source.indexOf('`;', source.indexOf('const markup = `')));
    const tags = [...markup.matchAll(/<([a-z0-9]+)\b([^>]*)>([^<]*)/g)];
    let checked = 0;
    for (const [, , attributes, text] of tags) {
        const key = /\bdata-i18n="([^"]+)"/.exec(attributes)?.[1];
        if (key) { assert.equal(text, english[key], `${key}'s English is not the markup's.`); checked++; }
        for (const pair of (/\bdata-i18n-attr="([^"]+)"/.exec(attributes)?.[1] ?? '').split(';').filter(Boolean)) {
            const [name, attributeKey] = pair.split(':');
            const written = new RegExp(`\\b${name}="([^"]*)"`).exec(attributes)?.[1];
            assert.equal(written?.replaceAll('&#39;', '\''), english[attributeKey], `${attributeKey}'s English is not the markup's ${name}.`);
            checked++;
        }
    }
    assert.ok(checked > 30, 'The markup is marked for translation.');
});

test('each worked example\'s name and description in the catalog is the generated file\'s', () => {
    for (const example of programExamples) {
        assert.equal(english[`codeEditor.example.${example.id}.label`], example.label, `${example.id}'s name in the catalog is not src/programExamples.mjs's.`);
        assert.equal(english[`codeEditor.example.${example.id}.description`], example.description, `${example.id}'s description in the catalog is not src/programExamples.mjs's.`);
    }
});

test('each program SDK name\'s description in the catalog is the generated file\'s', () => {
    for (const [language, names] of Object.entries(programSdkNames)) {
        for (const entry of names.filter((candidate) => candidate.doc)) {
            assert.equal(english[`codeEditor.sdk.${language}.${entry.name}`], entry.doc, `${language} ${entry.name}'s description in the catalog is not src/programSdkNames.mjs's.`);
        }
    }
});
