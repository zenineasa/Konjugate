/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { resolveInstalledPlugins, PluginResolutionError } from '../src/pluginResolver.mjs';

const pluginManifest = {
    pluginId: 'example.helloProvider', name: 'Hello World Provider', version: '0.1.0', apiVersion: 1,
    contributes: [{ providerId: 'example.helloWorld', apiVersion: 1, runtime: 'python', entry: 'helloWorld.py' }]
};

async function installFixture(root) {
    const directory = join(root, 'plugins', pluginManifest.pluginId, pluginManifest.version);
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, 'plugin.json'), JSON.stringify(pluginManifest));
    await writeFile(join(directory, 'helloWorld.py'), 'provider source');
    return directory;
}

const model = {
    format: 'konjugate', version: 1,
    nodes: [{ id: 1, sourceTerms: [{ id: 2, implementation: {
        kind: 'plugin', pluginId: 'example.helloProvider', pluginVersion: '0.1.0', providerId: 'example.helloWorld'
    } }] }],
    edges: []
};

test('resolves a version-pinned installed plugin to the provider runtime contract', async () => {
    const root = await mkdtemp(join(tmpdir(), 'konjugate-plugin-'));
    try {
        await installFixture(root);
        const resolved = JSON.parse(await resolveInstalledPlugins(model, { pluginDirectory: root }));
        assert.equal(resolved.nodes[0].sourceTerms[0].implementation.kind, 'python');
        assert.equal(resolved.nodes[0].sourceTerms[0].implementation.source, join(root, 'plugins', 'example.helloProvider', '0.1.0', 'helloWorld.py'));
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test('rejects a plugin reference whose package key is disabled', async () => {
    const root = await mkdtemp(join(tmpdir(), 'konjugate-plugin-'));
    try {
        await installFixture(root);
        await assert.rejects(
            resolveInstalledPlugins(model, { pluginDirectory: root, disabledPluginKeys: ['plugin:example.helloProvider:0.1.0'] }),
            (error) => error instanceof PluginResolutionError && error.code === 'PLUGIN_DISABLED'
        );
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test('rejects a plugin that needs a newer Konjugate, saying so', async () => {
    const root = await mkdtemp(join(tmpdir(), 'konjugate-plugin-'));
    try {
        await installFixture(root);
        const incompatiblePluginKeys = { 'plugin:example.helloProvider:0.1.0': { required: '1.2.0', running: '1.1.0' } };
        await assert.rejects(
            resolveInstalledPlugins(model, { pluginDirectory: root, incompatiblePluginKeys }),
            (error) => error instanceof PluginResolutionError && error.code === 'PLUGIN_INCOMPATIBLE'
                && error.message === 'Plugin example.helloProvider 0.1.0 needs Konjugate 1.2.0 or later; this is Konjugate 1.1.0. Update or reinstall it from Extensions before running this model.'
        );
        // Another version of the same plugin is unaffected.
        const resolved = JSON.parse(await resolveInstalledPlugins(model, { pluginDirectory: root, incompatiblePluginKeys: { 'plugin:example.helloProvider:9.9.9': { required: '9.0.0', running: '1.1.0' } } }));
        assert.equal(resolved.nodes[0].sourceTerms[0].implementation.kind, 'python');
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test('leaves models without plugin references unchanged', async () => {
    const content = JSON.stringify({ ...model, nodes: [], edges: [] });
    assert.equal(await resolveInstalledPlugins(content, { pluginDirectory: '/unused' }), content);
});

test('rejects an uninstalled or version-mismatched plugin', async () => {
    await assert.rejects(
        resolveInstalledPlugins(model, { pluginDirectory: '/missing' }),
        (error) => error instanceof PluginResolutionError && error.code === 'PLUGIN_NOT_INSTALLED' && /example\.helloProvider 0\.1\.0 is not installed/.test(error.message)
    );
});

test('a part whose fitted version is in use needs no installed plugin and is left as it is; switched to live, it needs it again', async () => {
    const fitted = (use) => ({ use, inputs: [{ key: 'u', unit: '', minimum: 0, maximum: 1 }], outputs: [{ key: 'y', unit: '', equation: { latex: 'u', mathJson: 'u' } }] });
    const withUse = (use) => ({ ...model, nodes: [{ id: 1, sourceTerms: [{ id: 2, implementation: { ...model.nodes[0].sourceTerms[0].implementation, fitted: fitted(use) } }] }] });
    const content = JSON.stringify(withUse('fitted'));
    assert.equal(await resolveInstalledPlugins(content, { pluginDirectory: '/missing' }), content, 'Its equations run: the plugin is never looked for.');
    await assert.rejects(resolveInstalledPlugins(withUse('live'), { pluginDirectory: '/missing' }), (error) => error.code === 'PLUGIN_NOT_INSTALLED');
});

test('rejects path-shaped plugin references', async () => {
    const unsafe = structuredClone(model);
    unsafe.nodes[0].sourceTerms[0].implementation.pluginId = '../outside';
    await assert.rejects(
        resolveInstalledPlugins(unsafe, { pluginDirectory: '/unused' }),
        (error) => error instanceof PluginResolutionError && error.code === 'PLUGIN_REFERENCE_INVALID'
    );
});

test('rejects a plugin provider with a missing entry', async () => {
    const root = await mkdtemp(join(tmpdir(), 'konjugate-plugin-'));
    try {
        await installFixture(root);
        await writeFile(join(root, 'plugins', pluginManifest.pluginId, pluginManifest.version, 'plugin.json'), JSON.stringify({
            ...pluginManifest, contributes: [{ ...pluginManifest.contributes[0], entry: 'missing.py' }]
        }));
        await assert.rejects(
            resolveInstalledPlugins(model, { pluginDirectory: root }),
            (error) => error instanceof PluginResolutionError && error.code === 'PLUGIN_ENTRY_MISSING'
        );
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

// A plugin node provider (docs/proposals/solverPlugins.md, recommendations 1 and 2): resolved on a node's own program, with its settings'
// defaults, a folder found from the project's folder first and its absolute path second, and refused, naming the node, when a folder is
// missing or a required setting has no value; a node provider is never a relationship's, nor a relationship provider a node's.
const nodePluginManifest = {
    pluginId: 'example.solver', name: 'Solver', version: '1.0.0', apiVersion: 1,
    contributes: [
        { providerId: 'example.case', providerKind: 'computationalNode', apiVersion: 1, runtime: 'python', entry: 'case.py', settings: [
            { key: 'caseFolder', label: 'Case folder', kind: 'folder' },
            { key: 'processes', label: 'Processes', kind: 'number', default: 1 },
            { key: 'solver', label: 'Solver', kind: 'choice', choices: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], default: 'a' },
            { key: 'title', label: 'Title', kind: 'text', required: true }
        ] },
        { providerId: 'example.term', apiVersion: 1, runtime: 'python', entry: 'case.py' }
    ]
};

async function installNodeFixture(root) {
    const directory = join(root, 'plugins', nodePluginManifest.pluginId, nodePluginManifest.version);
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, 'plugin.json'), JSON.stringify(nodePluginManifest));
    await writeFile(join(directory, 'case.py'), 'node provider source');
}

const nodeModel = (settings, providerId = 'example.case') => ({
    format: 'konjugate', version: 1, edges: [],
    nodes: [{ id: 1, name: 'Heated channel', sourceTerms: [], implementation: {
        kind: 'plugin', pluginId: 'example.solver', pluginVersion: '1.0.0', providerId, providerKind: 'computationalNode', settings,
        bindings: [], outputs: []
    } }]
});

test('resolves a plugin node provider with its settings, a folder found from the project folder first', async () => {
    const root = await mkdtemp(join(tmpdir(), 'konjugate-plugin-'));
    try {
        await installNodeFixture(root);
        const project = join(root, 'project');
        await mkdir(join(project, 'cases', 'channel'), { recursive: true });
        const elsewhere = join(root, 'elsewhere');
        await mkdir(elsewhere);
        // The relative path is found, though the absolute one points elsewhere: a project moved with its case keeps working.
        const resolved = JSON.parse(await resolveInstalledPlugins(nodeModel({ caseFolder: { path: elsewhere, relativePath: 'cases/channel' }, title: 'Run 1' }),
            { pluginDirectory: root, projectDirectory: project }));
        const implementation = resolved.nodes[0].implementation;
        assert.equal(implementation.kind, 'python');
        assert.equal(implementation.source, join(root, 'plugins', 'example.solver', '1.0.0', 'case.py'));
        assert.deepEqual(implementation.settings, { caseFolder: join(project, 'cases', 'channel'), processes: 1, solver: 'a', title: 'Run 1' });
        // With the relative path gone, the absolute one is used.
        const absolute = JSON.parse(await resolveInstalledPlugins(nodeModel({ caseFolder: { path: elsewhere, relativePath: 'moved/away' }, title: 'Run 1', processes: 4 }),
            { pluginDirectory: root, projectDirectory: project }));
        assert.equal(absolute.nodes[0].implementation.settings.caseFolder, elsewhere);
        assert.equal(absolute.nodes[0].implementation.settings.processes, 4);
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test('refuses a plugin node whose folder is missing or whose required setting is empty, naming the node', async () => {
    const root = await mkdtemp(join(tmpdir(), 'konjugate-plugin-'));
    try {
        await installNodeFixture(root);
        await assert.rejects(resolveInstalledPlugins(nodeModel({ caseFolder: { path: join(root, 'none'), relativePath: 'none' }, title: 'x' }), { pluginDirectory: root, projectDirectory: root }),
            (error) => error instanceof PluginResolutionError && error.code === 'PLUGIN_SETTING_NOT_FOUND' && error.message.includes('Heated channel') && error.message.includes('Case folder'));
        await assert.rejects(resolveInstalledPlugins(nodeModel({ caseFolder: { path: root, relativePath: '.' } }), { pluginDirectory: root, projectDirectory: root }),
            (error) => error.code === 'PLUGIN_SETTING_MISSING' && error.message.includes('Heated channel') && error.message.includes('Title'));
        // A file where a folder is wanted is not it.
        await writeFile(join(root, 'aFile'), '');
        await assert.rejects(resolveInstalledPlugins(nodeModel({ caseFolder: { path: join(root, 'aFile') }, title: 'x' }), { pluginDirectory: root }),
            (error) => error.code === 'PLUGIN_SETTING_NOT_FOUND');
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test('a node provider runs only a node, and a relationship provider never one', async () => {
    const root = await mkdtemp(join(tmpdir(), 'konjugate-plugin-'));
    try {
        await installNodeFixture(root);
        await assert.rejects(resolveInstalledPlugins(nodeModel({}, 'example.term'), { pluginDirectory: root }), (error) => error.code === 'PLUGIN_PROVIDER_MISSING');
        const termModel = { format: 'konjugate', version: 1, edges: [], nodes: [{ id: 1, sourceTerms: [{ id: 2, implementation: {
            kind: 'plugin', pluginId: 'example.solver', pluginVersion: '1.0.0', providerId: 'example.case' } }] }] };
        await assert.rejects(resolveInstalledPlugins(termModel, { pluginDirectory: root }), (error) => error.code === 'PLUGIN_PROVIDER_MISSING');
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});
