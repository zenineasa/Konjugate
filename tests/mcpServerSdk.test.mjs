/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Konjugate's MCP server (src/mcpServer/, docs/proposals/mcpServer.md) through the official MCP client library, as an agent's client
// reaches it: started over standard input and output, its tools listed and called, its resources read, a run's progress heard and a run
// cancelled. The server's own protocol layer is written in the repository (src/mcpServer/protocol.mjs); this checks it against another
// implementation's reading of the protocol. The SDK is a development dependency only: the server never imports it.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { decodeProjectBundle } from '../src/projectFile.mjs';

const root = join(import.meta.dirname, '..');
const enginePath = process.env.KONJUGATE_ENGINE_PATH ?? join(root, 'out', 'engine', 'konjugateEngine');

async function connect(t) {
    const folder = await mkdtemp(join(tmpdir(), 'konjugate-mcp-sdk-'));
    const environment = { ...process.env, KONJUGATE_ENGINE_PATH: enginePath };
    delete environment.ELECTRON_RUN_AS_NODE;
    const transport = new StdioClientTransport({ command: process.execPath, args: [join(root, 'src', 'mcpServer', 'main.mjs'), '--workspace', folder], env: environment, stderr: 'pipe' });
    const client = new Client({ name: 'konjugate-tests', version: '0' });
    await client.connect(transport);
    t.after(async () => {
        await client.close();
        await rm(folder, { recursive: true, force: true });
    });
    return { client, folder };
}

const tankOperations = [
    { kind: 'addNode', ref: 'tank', name: 'Tank' },
    { kind: 'addState', ref: 'volume', nodeRef: 'tank', name: 'Volume', symbol: 'volume', initialValue: 0, unit: 'L' },
    { kind: 'addSourceTerm', ref: 'flow', nodeRef: 'tank', outputStateRef: 'volume', latex: '5 - \\mathrm{k} \\cdot \\mathrm{volume}', parameters: [{ name: 'Drain rate', symbol: 'k', value: 0.01, unit: '1/s' }] }
];

test('the official client connects, and finds every tool with its annotations and every resource', { skip: !existsSync(enginePath) && 'the engine is not built' }, async (t) => {
    const { client } = await connect(t);
    assert.equal(client.getServerVersion().name, 'konjugate');
    assert.match(client.getInstructions(), /konjugate:\/\/rules\/equations/);
    assert.deepEqual(client.getServerCapabilities().tools, { listChanged: false });
    await client.ping();

    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((tool) => tool.name),
        ['new_model', 'open_model', 'describe_model', 'change_model', 'run_model', 'read_results', 'fit_model', 'save_model', 'open_in_app', 'list_app_projects', 'show', 'get_selection', 'fork_run']);
    for (const tool of tools) {
        assert.equal(tool.inputSchema.type, 'object', `${tool.name} takes an object.`);
        assert.equal(tool.annotations?.openWorldHint, false, `${tool.name} reaches nothing outside the computer.`);
        assert.equal(typeof tool.annotations?.readOnlyHint, 'boolean', `${tool.name} says whether it changes anything.`);
    }
    assert.equal(tools.find((tool) => tool.name === 'save_model').annotations.readOnlyHint, false);
    // Stage 2: pointing at a project in the app and reading its selection change nothing; a fork adds a branch to its run.
    for (const name of ['list_app_projects', 'show', 'get_selection']) assert.equal(tools.find((tool) => tool.name === name).annotations.readOnlyHint, true, `${name} changes nothing.`);
    assert.equal(tools.find((tool) => tool.name === 'fork_run').annotations.readOnlyHint, false);

    const { resources } = await client.listResources();
    assert.deepEqual(resources.map((resource) => resource.uri).sort(), ['konjugate://rules/equations', 'konjugate://schema/operations']);
    const schema = await client.readResource({ uri: 'konjugate://schema/operations' });
    assert.equal(schema.contents[0].mimeType, 'application/schema+json');
    assert.equal(typeof JSON.parse(schema.contents[0].text), 'object', 'The change format is a JSON schema.');
    assert.match((await client.readResource({ uri: 'konjugate://rules/equations' })).contents[0].text, /\\mathrm/);
});

test('through the official client, an agent builds a model, runs it with progress, reads it, and saves it', { skip: !existsSync(enginePath) && 'the engine is not built' }, async (t) => {
    const { client, folder } = await connect(t);
    // The client checks each result's structured content against the tool's output schema, where the tool declares one.
    const { model } = (await client.callTool({ name: 'new_model', arguments: {} })).structuredContent;
    const changed = await client.callTool({ name: 'change_model', arguments: { model, operations: tankOperations } });
    assert.equal(changed.isError, undefined, changed.content[0].text);

    const heard = [];
    const ran = await client.callTool({ name: 'run_model', arguments: { model, duration: 1800, step: 1, output_interval: 10 } }, undefined, { onprogress: (progress) => heard.push(progress) });
    assert.equal(ran.isError, undefined, ran.content[0].text);
    assert.match(ran.content[0].text, /Tank › Volume \(volume\): final 500 L/);
    assert.ok(heard.length >= 1 && heard[0].progress === 0, `The run reports its progress: ${JSON.stringify(heard)}.`);

    const read = await client.callTool({ name: 'read_results', arguments: { run: ran.structuredContent.run, states: ['volume'], points: 10 } });
    assert.equal(read.isError, undefined, read.content[0].text);
    assert.match(read.content[0].text, /volume/i);

    const saved = await client.callTool({ name: 'save_model', arguments: { model, file: 'tank.kjt' } });
    assert.equal(saved.isError, undefined, saved.content[0].text);
    const document = JSON.parse((await decodeProjectBundle(await readFile(join(folder, 'tank.kjt')))).content);
    assert.deepEqual(document.nodes.map((node) => node.name), ['Tank']);
});

test('through the official client, a mistake comes back as the tool\'s error, and a cancelled run leaves the server answering', { skip: !existsSync(enginePath) && 'the engine is not built' }, async (t) => {
    const { client } = await connect(t);
    const wrong = await client.callTool({ name: 'save_model', arguments: { model: 'm1', name: 'tank' } });
    assert.equal(wrong.isError, true);
    assert.match(wrong.content[0].text, /"name" is not an argument of this tool/);
    await assert.rejects(client.callTool({ name: 'no_such_tool', arguments: {} }), /no_such_tool/);

    const { model } = (await client.callTool({ name: 'new_model', arguments: {} })).structuredContent;
    await client.callTool({ name: 'change_model', arguments: { model, operations: tankOperations } });
    // Long enough to be cancelled while it runs: the client sends notifications/cancelled when its signal aborts, at the first progress.
    const controller = new AbortController();
    await assert.rejects(client.callTool({ name: 'run_model', arguments: { model, duration: 1e6, step: 0.05, output_interval: 1000 } }, undefined,
        { signal: controller.signal, onprogress: () => controller.abort() }), (error) => error.name === 'AbortError' || /abort|cancel/i.test(error.message));
    await client.ping();
    const after = await client.callTool({ name: 'run_model', arguments: { model, duration: 60, step: 1 } });
    assert.equal(after.isError, undefined, `The next run goes ahead: ${after.content[0].text}`);
});
