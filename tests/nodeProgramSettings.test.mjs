/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A node provider's settings declarations and a node's values (src/nodeProgramSettings.mjs, docs/proposals/solverPlugins.md,
// recommendation 2): what an author may declare, the values a program is given with defaults, and what is missing.

import assert from 'node:assert/strict';
import test from 'node:test';
import { missingSettings, settingDeclarationProblem, settingText, settingValues } from '../src/nodeProgramSettings.mjs';
import { pluginProviderChoices } from '../src/pluginProviders.mjs';

const node = (settings) => ({ providerId: 'p', providerKind: 'computationalNode', settings });

test('a node provider may declare text, number, choice, file and folder settings, each with a key, label and kind', () => {
    assert.equal(settingDeclarationProblem(node([
        { key: 'caseFolder', label: 'Case folder', kind: 'folder' },
        { key: 'mesh', label: 'Mesh', kind: 'file' },
        { key: 'particles', label: 'Particles', kind: 'number', default: 1000 },
        { key: 'mode', label: 'Mode', kind: 'choice', choices: [{ value: 'a', label: 'A' }], default: 'a' },
        { key: 'title', label: 'Title', kind: 'text', default: '' }
    ])), null);
    assert.equal(settingDeclarationProblem({ providerId: 'p' }), null, 'A provider with no settings needs none.');
});

test('declarations an author gets wrong are said in words', () => {
    assert.match(settingDeclarationProblem({ providerId: 'p', settings: [] }), /Only a node provider/);
    assert.match(settingDeclarationProblem(node([{ key: 'Bad', label: 'x', kind: 'text' }])), /lower camel case/);
    assert.match(settingDeclarationProblem(node([{ key: 'a', label: 'x', kind: 'text' }, { key: 'a', label: 'y', kind: 'text' }])), /twice/);
    assert.match(settingDeclarationProblem(node([{ key: 'a', kind: 'text' }])), /label/);
    assert.match(settingDeclarationProblem(node([{ key: 'a', label: 'x', kind: 'colour' }])), /must be one of/);
    assert.match(settingDeclarationProblem(node([{ key: 'a', label: 'x', kind: 'choice' }])), /needs choices/);
    assert.match(settingDeclarationProblem(node([{ key: 'a', label: 'x', kind: 'choice', choices: [{ value: 'b', label: 'B' }], default: 'c' }])), /not one of its choices/);
    assert.match(settingDeclarationProblem(node([{ key: 'a', label: 'x', kind: 'number', default: 'ten' }])), /must be a number/);
    assert.match(settingDeclarationProblem(node([{ key: 'a', label: 'x', kind: 'folder', default: '/tmp' }])), /cannot have a default/);
});

test('a program is given each declared value or its default, and a file, a folder or a required setting with nothing is missing', () => {
    const declarations = [
        { key: 'caseFolder', label: 'Case folder', kind: 'folder' },
        { key: 'particles', label: 'Particles', kind: 'number', default: 1000 },
        { key: 'title', label: 'Title', kind: 'text', required: true },
        { key: 'note', label: 'Note', kind: 'text' }
    ];
    assert.deepEqual(settingValues(declarations, { particles: 50, stray: 1 }), { particles: 50 });
    assert.deepEqual(settingValues(declarations, {}), { particles: 1000 });
    assert.deepEqual(missingSettings(declarations, { title: '' }).map((item) => item.key), ['caseFolder', 'title']);
    assert.deepEqual(missingSettings(declarations, { caseFolder: { path: '/a', relativePath: 'a' }, title: 'x' }), []);
    assert.equal(settingText({ path: '/a/b', relativePath: 'b' }), '/a/b');
    assert.equal(settingText(3), '3');
});

test('a node provider is not offered as a relationship provider', () => {
    const choices = pluginProviderChoices([{ packageType: 'plugin', packageId: 'example.solver', version: '1.0.0', manifest: { contributes: [
        { providerId: 'example.case', providerKind: 'computationalNode', runtime: 'python' },
        { providerId: 'example.term', runtime: 'python' }
    ] } }]);
    assert.deepEqual(choices.map((choice) => choice.reference.providerId), ['example.term']);
});
