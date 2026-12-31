/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Konjugate's MCP server started with plain Node, without the app (bin/konjugate-mcp.mjs, docs/proposals/mcpServer.md, "Without the
// app"), as a directory's container starts it (docs/glama.md): the official MCP client starts `node bin/konjugate-mcp.mjs`, lists its
// tools, builds and runs a model with the engine and saves it; the tools that need the app say this copy runs without it. And nothing the
// bin imports, however deep, imports Electron or a package that `npm ci --omit=dev` leaves out.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { builtinModules } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { decodeProjectBundle } from '../src/projectFile.mjs';

const root = join(import.meta.dirname, '..');
const bin = join(root, 'bin', 'konjugate-mcp.mjs');
const enginePath = process.env.KONJUGATE_ENGINE_PATH ?? join(root, 'out', 'engine', 'konjugateEngine');
const noEngine = !existsSync(enginePath) && 'the engine is not built';

// Every module the bin reaches by import, export … from, import() and require() with a literal name, and the packages among them.
// An import() of a template starting with "./" (i18n.mjs's locale JSON) stays in the module's folder; any other import() or require()
// of a computed name could reach anything, so the walk refuses it rather than miss it.
function importGraph(entry) {
    const files = new Set();
    const packages = new Set();
    const computed = [];
    const walk = (file) => {
        if (files.has(file)) return;
        files.add(file);
        if (!/\.m?js$/.test(file)) return;
        const source = readFileSync(file, 'utf8');
        const literal = /^\s*(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]|^\s*import\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]|\brequire\(\s*['"]([^'"]+)['"]\s*\)/gm;
        for (const match of source.matchAll(literal)) {
            const specifier = match[1] ?? match[2] ?? match[3] ?? match[4];
            if (specifier.startsWith('.')) walk(resolve(dirname(file), specifier));
            else packages.add(specifier);
        }
        for (const match of source.matchAll(/\bimport\(\s*(?!['"])([^,)]*)|\brequire\(\s*(?!['"])([^)]*)\)/g)) {
            const argument = (match[1] ?? match[2]).trim();
            if (!argument.startsWith('`./')) computed.push(`${file}: ${match[0]}`);
        }
    };
    walk(entry);
    return { files, packages, computed };
}

const packageName = (specifier) => (specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0]);

test('nothing bin/konjugate-mcp.mjs imports imports Electron, or a package npm ci --omit=dev leaves out', () => {
    const { files, packages, computed } = importGraph(bin);
    assert.ok(files.has(join(root, 'src', 'mcpServer', 'tools.mjs')), 'The walk reaches the server\'s tools.');
    assert.deepEqual(computed, [], 'Every import() and require() in the graph names its module.');
    const electron = [...packages].filter((specifier) => packageName(specifier) === 'electron');
    assert.deepEqual(electron, [], 'No module the bin reaches imports Electron.');
    const { dependencies } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    const builtins = new Set(builtinModules);
    const elsewhere = [...packages].filter((specifier) => !specifier.startsWith('node:') && !builtins.has(specifier) && !(packageName(specifier) in dependencies));
    assert.deepEqual(elsewhere, [], 'Every package the bin reaches is a run-time dependency.');
});

async function connect(t) {
    const folder = await mkdtemp(join(tmpdir(), 'konjugate-mcp-plain-'));
    const environment = { ...process.env, KONJUGATE_ENGINE_PATH: enginePath };
    delete environment.ELECTRON_RUN_AS_NODE;
    // Even with the app's profile named, this copy reaches no app.
    environment.KONJUGATE_APP_USER_DATA = join(folder, 'profile');
    const transport = new StdioClientTransport({ command: process.execPath, args: [bin, '--workspace', join(folder, 'agent')], env: environment, stderr: 'pipe' });
    let stderr = '';
    transport.stderr.on('data', (chunk) => { stderr += chunk; });
    const client = new Client({ name: 'konjugate-plain-node-tests', version: '0' });
    await client.connect(transport);
    t.after(async () => {
        await client.close();
        await rm(folder, { recursive: true, force: true });
    });
    return { client, workspace: join(folder, 'agent'), stderr: () => stderr };
}

test('with plain Node, an agent lists the tools, builds a model, runs it with the engine and saves it, and the app\'s tools say there is no app', { skip: noEngine }, async (t) => {
    const { client, workspace, stderr } = await connect(t);
    assert.equal(client.getServerVersion().name, 'konjugate');
    const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
    assert.equal(client.getServerVersion().version, version);
    assert.match(client.getInstructions(), /runs without the Konjugate app/);

    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((tool) => tool.name),
        ['new_model', 'open_model', 'describe_model', 'change_model', 'run_model', 'read_results', 'fit_model', 'save_model', 'open_in_app', 'list_app_projects', 'show', 'get_selection', 'fork_run']);

    const { model } = (await client.callTool({ name: 'new_model', arguments: {} })).structuredContent;
    const changed = await client.callTool({ name: 'change_model', arguments: { model, operations: [
        { kind: 'addNode', ref: 'tank', name: 'Tank' },
        { kind: 'addState', ref: 'volume', nodeRef: 'tank', name: 'Volume', symbol: 'volume', initialValue: 0, unit: 'L' },
        { kind: 'addSourceTerm', ref: 'flow', nodeRef: 'tank', outputStateRef: 'volume', latex: '5 - \\mathrm{k} \\cdot \\mathrm{volume}', parameters: [{ name: 'Drain rate', symbol: 'k', value: 0.01, unit: '1/s' }] }
    ] } });
    assert.equal(changed.isError, undefined, changed.content[0].text);
    const ran = await client.callTool({ name: 'run_model', arguments: { model, duration: 1800, step: 1, output_interval: 10 } });
    assert.equal(ran.isError, undefined, ran.content[0].text);
    assert.match(ran.content[0].text, /Tank › Volume \(volume\): final 500 L/);
    const saved = await client.callTool({ name: 'save_model', arguments: { model, file: 'tank.kjt' } });
    assert.equal(saved.isError, undefined, saved.content[0].text);
    assert.ok((await decodeProjectBundle(await readFile(join(workspace, 'tank.kjt')))).content, 'The model is saved in the server\'s folder.');

    // An example opens and runs as well (the bundled examples are in the checkout).
    const example = (await client.callTool({ name: 'new_model', arguments: { example: 'thermalEquilibrium.kjt' } })).structuredContent.model;
    const exampleRan = await client.callTool({ name: 'run_model', arguments: { model: example, duration: 10 } });
    assert.match(exampleRan.content[0].text, /Hot body › Temperature \(temperature\): final 331\.0\d+ K/);

    const withoutApp = /This copy of Konjugate's MCP server runs without the Konjugate app/;
    const opened = await client.callTool({ name: 'open_in_app', arguments: { model, file: 'opened.kjt' } });
    assert.equal(opened.isError, true);
    assert.match(opened.content[0].text, withoutApp);
    assert.deepEqual((await readdir(workspace)).sort(), ['tank.kjt'], 'open_in_app saves nothing when there is no app to open it in.');
    const listed = await client.callTool({ name: 'list_app_projects', arguments: {} });
    assert.match(listed.content[0].text, withoutApp);
    assert.deepEqual(listed.structuredContent, { open: false, projects: [] });
    // By a window's id, or by the server's own model's id: either way the answer is that there is no app, never "open_in_app it first".
    for (const [name, args] of [['show', { model: 'w1', entities: [1] }], ['get_selection', { model: 'w1' }], ['describe_model', { model: 'w1' }], ['fork_run', { model: 'w1', values: [{ parameter: 'k', value: 1 }] }],
        ['show', { model, entities: [1] }], ['get_selection', { model }], ['fork_run', { model, values: [{ parameter: 'k', value: 1 }] }]]) {
        const answer = await client.callTool({ name, arguments: args });
        assert.equal(answer.isError, true, `${name}: ${answer.content[0].text}`);
        assert.match(answer.content[0].text, withoutApp, `${name} says this copy runs without the app.`);
        assert.doesNotMatch(answer.content[0].text, /open_in_app/, `${name} does not send the agent to open_in_app, which has no app here.`);
    }
    // A program part needs the person's agreement in the app: here it says to write equations, not to open the model in the app.
    const native = await client.callTool({ name: 'change_model', arguments: { model, summary: 'A program part', operations: [{ kind: 'writeProgram', node: 'Tank', language: 'cpp', source: '' }] } });
    assert.equal(native.isError, true, native.content[0].text);
    assert.doesNotMatch(native.content[0].text, /open_in_app/, native.content[0].text);
    assert.match(stderr(), /without the app/);
});

test('with no engine, the plain-Node server still lists its tools, and says so when a model runs', async (t) => {
    const folder = await mkdtemp(join(tmpdir(), 'konjugate-mcp-plain-noengine-'));
    const environment = { ...process.env, KONJUGATE_ENGINE_PATH: join(folder, 'no-engine') };
    delete environment.ELECTRON_RUN_AS_NODE;
    // A copy of the checkout's default engine place would be found after KONJUGATE_ENGINE_PATH; only run this where it is not there,
    // or where the variable is the only engine.
    if (existsSync(join(root, 'out', 'engine', 'konjugateEngine'))) {
        t.diagnostic('The checkout has its own engine, which the server finds after KONJUGATE_ENGINE_PATH: only the start is checked.');
    }
    const transport = new StdioClientTransport({ command: process.execPath, args: [bin, '--workspace', join(folder, 'agent')], env: environment, stderr: 'pipe' });
    let stderr = '';
    transport.stderr.on('data', (chunk) => { stderr += chunk; });
    const client = new Client({ name: 'konjugate-plain-node-tests', version: '0' });
    await client.connect(transport);
    t.after(async () => {
        await client.close();
        await rm(folder, { recursive: true, force: true });
    });
    assert.equal((await client.listTools()).tools.length, 13);
    if (!existsSync(join(root, 'out', 'engine', 'konjugateEngine'))) {
        assert.match(stderr, /Konjugate's engine was not found: set KONJUGATE_ENGINE_PATH/);
        const { model } = (await client.callTool({ name: 'new_model', arguments: { example: 'thermalEquilibrium.kjt' } })).structuredContent;
        const ran = await client.callTool({ name: 'run_model', arguments: { model, duration: 10 } });
        assert.equal(ran.isError, true);
        assert.match(ran.content[0].text, /engine was not found/);
    }
});
