/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Konjugate's MCP server (docs/proposals/mcpServer.md, stage 1): the protocol, the folder it keeps to, and a model built, run, saved,
// changed "in the app" and read back, through the server as an agent's client drives it.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { startServer } from '../src/mcpServer/main.mjs';
import { createMcpServer, supportedProtocolVersions, ToolInputError } from '../src/mcpServer/protocol.mjs';
import { knownRequirements, layOutNewNodes, reportedFindings, summarizeSamples, thinSamples, unsupportedReason } from '../src/mcpServer/tools.mjs';
import { openWorkspace } from '../src/mcpServer/workspace.mjs';
import { decodeProjectBundle, encodeProjectFile } from '../src/projectFile.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const enginePath = process.env.KONJUGATE_ENGINE_PATH ?? join(root, 'out', 'engine', 'konjugateEngine');

// A client over a server's messages: `request` resolves to the response, notifications are collected.
function client(server) {
    const waiting = new Map();
    const notifications = [];
    let id = 0;
    server.connect((message) => {
        if (message.id !== undefined && waiting.has(message.id)) waiting.get(message.id)(message);
        else notifications.push(message);
    });
    return {
        notifications,
        request: (method, params) => new Promise((resolve) => {
            const next = ++id;
            waiting.set(next, resolve);
            void server.handle({ jsonrpc: '2.0', id: next, method, params });
        }),
        notify: (method, params) => server.handle({ jsonrpc: '2.0', method, params }),
        nextId: () => id + 1
    };
}

const initialize = (connection, protocolVersion = '2025-06-18') => connection.request('initialize', { protocolVersion, capabilities: {}, clientInfo: { name: 'test', version: '0' } });

test('initialize answers the version the client asked for, or the newest it supports', async () => {
    const connection = client(createMcpServer({ serverInfo: { name: 'konjugate', version: '1' } }));
    assert.equal((await initialize(connection, '2025-03-26')).result.protocolVersion, '2025-03-26');
    assert.equal((await initialize(connection, '1999-01-01')).result.protocolVersion, supportedProtocolVersions[0]);
    assert.deepEqual(Object.keys((await initialize(connection)).result.capabilities).sort(), ['resources', 'tools']);
});

test('a request before initialize, or for a method there is not, is a protocol error', async () => {
    const connection = client(createMcpServer({ serverInfo: { name: 'konjugate', version: '1' } }));
    assert.equal((await connection.request('tools/list')).error.code, -32600);
    assert.deepEqual((await connection.request('ping')).result, {});
    await initialize(connection);
    assert.equal((await connection.request('sampling/createMessage')).error.code, -32601);
    assert.equal((await connection.request('tools/call', { name: 'nothing' })).error.code, -32602);
});

test('arguments the schema refuses are the tool\'s own error, for the agent to correct', async () => {
    let called = false;
    const tool = {
        name: 'echo', description: 'Echo.', inputSchema: { type: 'object', additionalProperties: false, required: ['text'], properties: { text: { type: 'string' }, mode: { type: 'string', enum: ['a', 'b'] } } },
        handler: async ({ text }) => { called = true; return { text }; }
    };
    const connection = client(createMcpServer({ serverInfo: { name: 'konjugate', version: '1' }, tools: [tool] }));
    await initialize(connection);
    for (const [args, says] of [[{}, /"text" is required/], [{ text: 3 }, /"text" must be a string/], [{ text: 'x', extra: 1 }, /"extra" is not an argument/], [{ text: 'x', mode: 'c' }, /one of: a, b/]]) {
        const { result } = await connection.request('tools/call', { name: 'echo', arguments: args });
        assert.equal(result.isError, true);
        assert.match(result.content[0].text, says);
    }
    assert.equal(called, false);
    assert.deepEqual((await connection.request('tools/call', { name: 'echo', arguments: { text: 'hi' } })).result.content, [{ type: 'text', text: 'hi' }]);
});

test('a cancelled call stops its work and progress goes to the token the client gave', async () => {
    const tool = {
        name: 'wait', description: 'Wait.', inputSchema: { type: 'object' },
        handler: (_args, { signal, progress }) => new Promise((_resolve, reject) => {
            progress(1, 2, 'Halfway');
            signal.addEventListener('abort', () => reject(new Error('stopped')));
        })
    };
    const connection = client(createMcpServer({ serverInfo: { name: 'konjugate', version: '1' }, tools: [tool] }));
    await initialize(connection);
    const id = connection.nextId();
    const answer = connection.request('tools/call', { name: 'wait', arguments: {}, _meta: { progressToken: 'p' } });
    await connection.notify('notifications/cancelled', { requestId: id, reason: 'test' });
    const { result } = await answer;
    assert.equal(result.isError, true);
    assert.equal(result.content[0].text, 'Cancelled.');
    assert.deepEqual(connection.notifications.map((message) => message.params), [{ progressToken: 'p', progress: 1, total: 2, message: 'Halfway' }]);
});

test('the folder: a path out of it, by .., an absolute path or a link, and a file of another kind, are refused', async (t) => {
    const outside = await mkdtemp(join(tmpdir(), 'konjugateMcpOutside-'));
    const folder = await mkdtemp(join(tmpdir(), 'konjugateMcp-'));
    t.after(() => Promise.all([rm(outside, { recursive: true, force: true }), rm(folder, { recursive: true, force: true })]));
    const workspace = await openWorkspace(folder);
    await writeFile(join(outside, 'secret.kjt'), 'x');
    await symlink(join(outside, 'secret.kjt'), join(folder, 'link.kjt'));
    await symlink(outside, join(folder, 'away'));
    for (const name of ['../secret.kjt', join(outside, 'secret.kjt'), 'link.kjt', 'away/secret.kjt', 'notes.txt', '.ssh/id_rsa']) {
        await assert.rejects(workspace.read(name), ToolInputError, name);
    }
    await assert.rejects(workspace.write('away/new.kjt', Buffer.from('x')), ToolInputError);
    // Through a linked folder into folders that do not exist yet, which a save would make outside.
    await assert.rejects(workspace.write('away/made/deeper/new.kjt', Buffer.from('x')), ToolInputError);
    await assert.rejects(stat(join(outside, 'made')), { code: 'ENOENT' }, 'nothing is made outside');
    assert.equal((await workspace.write('mine/deeper/new.kjt', Buffer.from('x'))).name, 'mine/deeper/new.kjt', 'new folders inside are still made');
});

test('the folder: a file changed since it was last read or written is not written over unless asked', async (t) => {
    const folder = await mkdtemp(join(tmpdir(), 'konjugateMcp-'));
    t.after(() => rm(folder, { recursive: true, force: true }));
    const workspace = await openWorkspace(folder);
    await workspace.write('model.kjt', Buffer.from('one'));
    await workspace.write('model.kjt', Buffer.from('two'));
    await writeFile(join(folder, 'model.kjt'), 'changed in the app');
    await assert.rejects(workspace.write('model.kjt', Buffer.from('three')), /has changed since/);
    await writeFile(join(folder, 'theirs.kjt'), 'never opened here');
    await assert.rejects(workspace.write('theirs.kjt', Buffer.from('mine')), /already exists/);
    await workspace.write('model.kjt', Buffer.from('three'), { overwrite: true });
    assert.equal(await readFile(join(folder, 'model.kjt'), 'utf8'), 'three');
});

test('a completed run\'s findings are reported as the app lists them: an early growth finding only on a node a confirming check flagged', () => {
    const early = (nodeId) => ({ nodeId, stateId: nodeId * 10, code: 'duringRunGrowthTrend', globalTime: 0.1 });
    const confirmed = { nodeId: 2, stateId: 0, code: 'duringRunPotentiallyUnstable', globalTime: 0.5 };
    assert.deepEqual(reportedFindings([early(1), early(2), confirmed], 'completed'), [early(2), confirmed]);
    assert.deepEqual(reportedFindings([early(1)], 'completed'), [], 'a spring let go grows a few steps running, and that is all');
    assert.deepEqual(reportedFindings([early(1)], undefined), [], 'a run that says nothing of how it ended ran to its end');
    assert.deepEqual(reportedFindings([early(1)], 'diverged'), [early(1)], 'a run that stopped keeps what grew until it stopped');
    assert.deepEqual(reportedFindings(undefined, 'completed'), []);
});

test('values read back thinned keep every peak, as a low and a high for each stretch', () => {
    const samples = Array.from({ length: 1001 }, (_, index) => ({ time: index / 100, states: [{ stateId: 7, value: index === 503 ? 99 : Math.sin(index / 50) }] }));
    const few = thinSamples(samples, 7, { from: 1, to: 1.05, points: 100 });
    assert.equal(few.values.length, 6);
    const thinned = thinSamples(samples, 7, { points: 20 });
    assert.equal(thinned.stretches.length, 10);
    assert.equal(thinned.samplesInRange, 1001);
    assert.equal(Math.max(...thinned.stretches.map((stretch) => stretch.high)), 99);
    const [summary] = summarizeSamples(samples, new Map([['7', { node: 'N', name: 'S', symbol: 's', unit: 'm' }]]));
    assert.deepEqual([summary.max, summary.maxTime, summary.unit, summary.node], [99, 5.03, 'm', 'N']);
});

test('a model with a program or an FMU is not taken', () => {
    assert.match(unsupportedReason({ nodes: [{ id: 1, implementation: { kind: 'python', source: 'x' } }], edges: [] }), /Python program/);
    assert.match(unsupportedReason({ nodes: [], edges: [{ id: 1, equationModel: { implementation: { kind: 'cpp', source: 'x' } } }] }), /C\+\+ program/);
    assert.match(unsupportedReason({ nodes: [{ id: 1, implementation: { kind: 'fmi', fmuId: 'a' } }], edges: [] }), /FMU/);
    assert.equal(unsupportedReason({ nodes: [{ id: 1, states: [] }], edges: [] }), null);
});

// The server as a client starts it, over a pair of streams.
async function serverOver(folder, opened) {
    const input = new PassThrough();
    const output = new PassThrough();
    const previous = process.env.KONJUGATE_ENGINE_PATH;
    process.env.KONJUGATE_ENGINE_PATH = enginePath;
    const finished = startServer({ argv: ['--workspace', folder], input, output, openFile: async (path) => { opened.push(path); } });
    const waiting = new Map();
    let buffer = '';
    let id = 0;
    output.setEncoding('utf8');
    output.on('data', (chunk) => {
        buffer += chunk;
        let newline;
        while ((newline = buffer.indexOf('\n')) >= 0) {
            const message = JSON.parse(buffer.slice(0, newline));
            buffer = buffer.slice(newline + 1);
            waiting.get(message.id)?.(message);
        }
    });
    const request = (method, params) => new Promise((resolve) => {
        const next = ++id;
        waiting.set(next, resolve);
        input.write(`${JSON.stringify({ jsonrpc: '2.0', id: next, method, params })}\n`);
    });
    const call = async (name, args) => (await request('tools/call', { name, arguments: args })).result;
    await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
    return {
        request, call,
        close: async () => {
            input.end();
            await finished;
            if (previous === undefined) delete process.env.KONJUGATE_ENGINE_PATH;
            else process.env.KONJUGATE_ENGINE_PATH = previous;
        }
    };
}

const tank = (volume = 'volume') => [
    { kind: 'addNode', ref: 'tank', name: 'Tank' },
    { kind: 'addState', ref: 'volume', nodeRef: 'tank', name: 'Volume', symbol: 'volume', initialValue: 0, unit: 'L' },
    { kind: 'addSourceTerm', ref: 'flow', nodeRef: 'tank', outputStateRef: 'volume', latex: `5 - \\mathrm{k} \\cdot \\mathrm{${volume}}`, parameters: [{ name: 'Drain rate', symbol: 'k', value: 0.01, unit: '1/s' }] }
];

test('an agent builds a model, runs it, opens it in the app, and reads back what the person changed there', { skip: !existsSync(enginePath) && 'the engine is not built' }, async (t) => {
    const folder = await mkdtemp(join(tmpdir(), 'konjugateMcp-'));
    const opened = [];
    const server = await serverOver(folder, opened);
    t.after(async () => {
        await server.close();
        await rm(folder, { recursive: true, force: true });
    });

    const resources = (await server.request('resources/list')).result.resources.map((resource) => resource.uri);
    assert.deepEqual(resources, ['konjugate://rules/equations', 'konjugate://schema/operations']);
    assert.match((await server.request('resources/read', { uri: 'konjugate://rules/equations' })).result.contents[0].text, /EQUATION RULES/);

    const { model } = (await server.call('new_model', {})).structuredContent;
    const refused = await server.call('change_model', { model, operations: tank('volum') });
    assert.equal(refused.isError, true);
    assert.match(refused.content[0].text, /Nothing was changed\. Operation 3: .*volum/);
    assert.match((await server.call('change_model', { model, operations: [{ kind: 'setProgram', programRef: 'x', language: 'python', source: '' }] })).content[0].text, /setProgram is not available/);
    // A program or an FMU, native code, only in a project open in the app, where the person reads it first.
    assert.match((await server.call('change_model', { model, operations: [{ kind: 'writeProgram', nodeRef: 1, language: 'python', source: 'x' }] })).content[0].text, /writeProgram is available only for a project open in Konjugate/);
    // A value's source names a document a project in the app points to, which a model of the server's own has none of.
    assert.match((await server.call('change_model', { model, operations: [{ kind: 'updateState', stateRef: 1, initialValue: 2, source: { document: 1, page: 1, quote: 'Level 2 m' } }] })).content[0].text, /Operation 1 gives its value a source/);
    assert.match((await server.call('change_model', { model, operations: [{ kind: 'addFmuNode', ref: 'valve', fmu: 'any@1' }] })).content[0].text, /addFmuNode is available only for a project open in Konjugate/);
    const describedEmpty = await server.call('describe_model', { model });
    assert.equal(JSON.parse(describedEmpty.content[0].text).nodes.length, 0, 'a refused change changes nothing');
    assert.match(describedEmpty.content[1].text, /^Next: when the request has one natural reading/, 'the description is followed by when to act and when to ask');

    const changed = await server.call('change_model', { model, operations: tank() });
    assert.equal(changed.isError, undefined, changed.content[0].text);
    assert.deepEqual(changed.structuredContent.references, { tank: 1, volume: 2, flow: 4 });

    const ran = await server.call('run_model', { model, duration: 1800, step: 1, output_interval: 10 });
    assert.equal(ran.isError, undefined, ran.content[0].text);
    const [volume] = ran.structuredContent.states;
    assert.equal(volume.unit, 'L');
    assert.ok(Math.abs(volume.final - 500) < 0.5, `the tank settles at inflow over drain rate, 500 L: ${volume.final}`);
    assert.match(ran.content[0].text, /Tank › Volume \(volume\): final 500 L/);
    const read = await server.call('read_results', { run: ran.structuredContent.run, states: ['Tank › Volume'], to: 100 });
    assert.equal(read.structuredContent.series[0].values.length, 11);
    assert.match((await server.call('read_results', { run: ran.structuredContent.run, states: ['level'] })).content[0].text, /no state "level"/);
    assert.match((await server.call('run_model', { model, duration: 1e9, step: 1e-3 })).content[0].text, /more than 20,000,000 steps/);
    assert.match((await server.call('run_model', { model, duration: 5, step: 10 })).content[0].text, /The step of 10 s is longer than the 5 s run\. Give a "duration" of at least 10 s/);
    assert.match((await server.call('run_model', { model, duration: 5, step: 1, output_interval: 6 })).content[0].text, /The output interval of 6 s is longer than the 5 s run/);

    const shown = await server.call('open_in_app', { model, file: 'tank.kjt' });
    assert.equal(shown.isError, undefined, shown.content[0].text);
    assert.deepEqual(opened, [join(await realpath(folder), 'tank.kjt')]);
    const bundle = await decodeProjectBundle(await readFile(join(folder, 'tank.kjt')));
    assert.ok(bundle.result, 'the file carries the run');
    const saved = JSON.parse(bundle.content);
    assert.equal(saved.runConfigurations.find((configuration) => configuration.id === saved.activeRunConfigurationId).targetTime, 1800);

    // The person renames the tank in the app and saves.
    saved.nodes[0].name = 'Rain barrel';
    await writeFile(join(folder, 'tank.kjt'), await encodeProjectFile(JSON.stringify(saved)));
    assert.match((await server.call('save_model', { model })).content[0].text, /has changed since Konjugate last read or saved it/);
    const reopened = await server.call('open_model', { file: 'tank.kjt' });
    assert.equal(reopened.structuredContent.model, model);
    assert.match(reopened.content[0].text, /Rain barrel/);
    assert.equal((await server.call('save_model', { model })).isError, undefined);

    assert.match((await server.call('open_model', { file: '../tank.kjt' })).content[0].text, /only reads and writes files in its folder/);
});

test('a bundled example is copied with its links; one that holds a program is refused with the app\'s link', { skip: !existsSync(enginePath) && 'the engine is not built' }, async (t) => {
    const folder = await mkdtemp(join(tmpdir(), 'konjugateMcp-'));
    const server = await serverOver(folder, []);
    t.after(async () => {
        await server.close();
        await rm(folder, { recursive: true, force: true });
    });
    const copied = await server.call('new_model', { example: 'bouncingBall' });
    assert.equal(copied.structuredContent.links.app, 'konjugate://open?example=bouncingBall');
    const ran = await server.call('run_model', { model: copied.structuredContent.model });
    assert.equal(ran.isError, undefined, ran.content[0].text);
    assert.equal(ran.structuredContent.configuration.targetTime, 5, 'the example\'s own run settings');
    // Its run settings give a 600 s step and no duration: 10 s cannot run, so 100 steps, as the app's Run until opens at.
    const tank = await server.call('new_model', { example: 'tankCalibration' });
    const tankRan = await server.call('run_model', { model: tank.structuredContent.model });
    assert.equal(tankRan.isError, undefined, tankRan.content[0].text);
    assert.equal(tankRan.structuredContent.configuration.targetTime, 60000, '100 steps of 600 s');
    // The traffic ring's run raises an early growth finding on every car as the cars start to move (1,291 of them), and no confirming check
    // flags any car: as the app lists a completed run, an agent is told of none.
    const ring = await server.call('new_model', { example: 'papers/phantomTrafficJam' });
    const ringRan = await server.call('run_model', { model: ring.structuredContent.model });
    assert.equal(ringRan.isError, undefined, ringRan.content[0].text);
    assert.deepEqual(ringRan.structuredContent.findings, []);
    assert.match(ringRan.content[0].text, /No stability findings\./);
    const examples = (await server.call('new_model', { list_examples: true })).structuredContent.examples;
    assert.ok(examples.length > 20);
    const withProgram = [];
    for (const id of examples) {
        const answer = await server.call('new_model', { example: id });
        if (answer.isError) withProgram.push([id, answer.content[0].text]);
    }
    assert.ok(withProgram.length, 'some examples hold programs or FMUs');
    for (const [id, text] of withProgram) assert.match(text, new RegExp(`not available to agents, because .*konjugate://open\\?example=${id}`), id);
});

test('a model that requires a feature this Konjugate does not know is not taken, and the features known are the engine\'s', async () => {
    assert.match(unsupportedReason({ requires: ['resets', 'somethingNewer'], nodes: [], edges: [] }), /"somethingNewer", which this version of Konjugate does not know/);
    assert.equal(unsupportedReason({ requires: [...knownRequirements], nodes: [], edges: [] }), null);
    const engine = await readFile(join(root, 'engine', 'src', 'wholeModelIntegration.cpp'), 'utf8');
    const known = engine.match(/static const std::set<std::string> known\{([^}]*)\}/)[1].match(/"([^"]+)"/g).map((name) => name.slice(1, -1));
    // The engine also knows chunked models (docs/proposals/largerProjects.md), which the server, editing whole documents, does not take: refused by name.
    assert.deepEqual([...knownRequirements, 'chunkedModel'].sort(), known.sort());
    assert.match(unsupportedReason({ requires: ['chunkedModel'], nodes: [], edges: [] }), /"chunkedModel"/);
    // A model with algebraic states is taken, as the app takes it (docs/proposals/algebraicConstraints.md, stage 2).
    assert.equal(unsupportedReason({ requires: ['algebraicStates'], nodes: [], edges: [] }), null);
    // A model with relationship arrays is taken (docs/relationshipArrays.md): the tools read its members through src/modelRelationships.mjs;
    // a program written once in an array's definition is a program as any other.
    assert.equal(unsupportedReason({ requires: ['relationshipArrays'], relationshipArrays: [{ id: 1, name: 'Pulses', definition: {} }], nodes: [], edges: [] }), null);
    assert.match(unsupportedReason({ requires: ['relationshipArrays'], relationshipArrays: [{ id: 1, name: 'Pulses', definition: { implementation: { kind: 'python', source: 'x' } } }], nodes: [], edges: [] }), /Python program/);
});

test('nodes added without a position are laid out by their relationships, beside the nodes already there', () => {
    const node = (id, position) => ({ id, name: `N${id}`, states: [], ...(position ? { position } : {}) });
    const edge = (source, target) => ({ id: 100 + source * 10 + target, source: { nodeId: source }, target: { nodeId: target } });
    const document = { nodes: [node(1, [2, 5, 0]), node(2), node(3), node(4), node(5, [9, 9, 0])], edges: [edge(2, 3), edge(3, 4), edge(2, 4), edge(4, 2)] };
    layOutNewNodes(document, [2, 3, 4]);
    const at = (id) => document.nodes.find((item) => item.id === id).position;
    assert.deepEqual(at(1), [2, 5, 0]);
    assert.deepEqual(at(5), [9, 9, 0]);
    const [x2, x3, x4] = [at(2)[0], at(3)[0], at(4)[0]];
    assert.ok(x2 > 9, 'to the right of the nodes already there');
    assert.ok(x2 < x3 && x3 < x4, `a source left of what it reaches: ${x2}, ${x3}, ${x4}`);
});

test('an agent fits a parameter to measured data, and the fitted value is kept', { skip: !existsSync(enginePath) && 'the engine is not built' }, async (t) => {
    const folder = await mkdtemp(join(tmpdir(), 'konjugateMcp-'));
    const server = await serverOver(folder, []);
    t.after(async () => {
        await server.close();
        await rm(folder, { recursive: true, force: true });
    });
    const { model } = (await server.call('new_model', {})).structuredContent;
    await server.call('change_model', { model, operations: tank() });
    const rows = ['time,volume'];
    for (let time = 0; time <= 300; time += 10) rows.push(`${time},${250 * (1 - Math.exp(-0.02 * time))}`);
    await writeFile(join(folder, 'measured.csv'), rows.join('\n'));
    assert.match((await server.call('fit_model', { model, data: 'measured.csv', tune: [{ target: 'k', minimum: 0.03, maximum: 0.1 }] })).content[0].text, /outside the range/);
    assert.match((await server.call('fit_model', { model, data: 'measured.csv', tune: [{ target: 'q', minimum: 0, maximum: 1 }] })).content[0].text, /Nothing to tune is called "q"\. What can be tuned: Tank › Drain rate \(k, id 3\)/);
    assert.match((await server.call('fit_model', { model, data: 'measured.csv', csv: 'time,volume' })).content[0].text, /one of them/);
    const fitted = await server.call('fit_model', { model, data: 'measured.csv', tune: [{ target: 'Tank › Drain rate', minimum: 0.001, maximum: 0.1 }] });
    assert.equal(fitted.isError, undefined, fitted.content[0].text);
    const [value] = fitted.structuredContent.values;
    assert.deepEqual([value.name, value.unit, value.before], ['Tank › Drain rate', '1/s', 0.01]);
    assert.ok(Math.abs(value.after - 0.02) < 1e-4, `the drain rate the data was made with: ${value.after}`);
    const described = JSON.parse((await server.call('describe_model', { model })).content[0].text);
    assert.ok(Math.abs(described.nodes[0].sourceTerms[0].parameters[0].value - 0.02) < 1e-4);
});

test('Settings › AI agents gives a line for Claude Code and a configuration that start the server with the app\'s own command line', async () => {
    const { agentConnection } = await import('../src/mcpServer/connection.mjs');
    const mac = agentConnection({ executable: '/Applications/Konjugate.app/Contents/MacOS/Konjugate', applicationPath: '/Applications/Konjugate.app/Contents/Resources/app.asar', platform: 'darwin', env: {} });
    assert.equal(mac.claudeCode, 'claude mcp add konjugate -- /Applications/Konjugate.app/Contents/MacOS/Konjugate --cli mcp');
    assert.deepEqual(JSON.parse(mac.configuration), { mcpServers: { konjugate: { command: '/Applications/Konjugate.app/Contents/MacOS/Konjugate', args: ['--cli', 'mcp'] } } });
    assert.equal(mac.installedAs, 'installed');
    const spaced = agentConnection({ executable: "/Users/o'neil/My Apps/Konjugate", applicationPath: '/x', platform: 'linux', env: {} });
    assert.match(spaced.claudeCode, /-- '\/Users\/o'\\''neil\/My Apps\/Konjugate' --cli mcp$/);
    const windows = agentConnection({ executable: 'C:\\Program Files\\Konjugate\\Konjugate.exe', applicationPath: 'C:\\Program Files\\Konjugate\\resources\\app.asar', platform: 'win32', env: { LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local' } });
    assert.equal(windows.claudeCode, 'claude mcp add konjugate -- "C:\\Program Files\\Konjugate\\Konjugate.exe" --cli mcp');
    // Not packaged: Electron with the repository, as `electron . --cli mcp`.
    const development = agentConnection({ executable: '/repo/node_modules/electron/dist/Electron', applicationPath: '/repo', packaged: false, platform: 'darwin', env: {} });
    assert.deepEqual([development.command, development.args], ['/repo/node_modules/electron/dist/Electron', ['/repo', '--cli', 'mcp']]);
});

test('each kind of install is started by the name that stays the same when the app updates', async () => {
    const { serverCommand } = await import('../src/mcpServer/connection.mjs');
    const linux = (env, executable = '/usr/lib/konjugate/Konjugate') => serverCommand({ executable, applicationPath: '/x', platform: 'linux', env });
    // A snap runs from /snap/konjugate/<revision>: /snap/bin/konjugate follows the current revision, through the snap's launcher.
    assert.deepEqual(linux({ SNAP: '/snap/konjugate/12', SNAP_NAME: 'konjugate' }, '/snap/konjugate/12/usr/lib/konjugate/Konjugate'),
        { installedAs: 'snap', command: '/snap/bin/konjugate', args: ['--cli', 'mcp'] });
    assert.equal(linux({ SNAP: '/snap/konjugate/12', SNAP_NAME: 'konjugate', SNAP_INSTANCE_NAME: 'konjugate_beta' }).command, '/snap/bin/konjugate_beta');
    assert.deepEqual(linux({ FLATPAK_ID: 'com.konjugate.Konjugate' }), { installedAs: 'flatpak', command: 'flatpak', args: ['run', 'com.konjugate.Konjugate', '--cli', 'mcp'] });
    // An AppImage runs from a mount made each time it starts: the file the person keeps is APPIMAGE.
    assert.deepEqual(linux({ APPIMAGE: '/home/a/Apps/Konjugate-2.4.0-x86_64.AppImage' }, '/tmp/.mount_KonjugXYZ/usr/lib/konjugate/Konjugate'),
        { installedAs: 'appImage', command: '/home/a/Apps/Konjugate-2.4.0-x86_64.AppImage', args: ['--cli', 'mcp'] });
    assert.deepEqual(linux({}), { installedAs: 'installed', command: '/usr/lib/konjugate/Konjugate', args: ['--cli', 'mcp'] });
    // The Store's package folder is named for its version: its execution alias is not.
    const store = serverCommand({ executable: 'C:\\Program Files\\WindowsApps\\Konjugate_2.4.0.0_x64__abc\\Konjugate.exe', applicationPath: 'x', platform: 'win32', env: { LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local' } });
    assert.deepEqual(store, { installedAs: 'microsoftStore', command: 'C:\\Users\\a\\AppData\\Local\\Microsoft\\WindowsApps\\konjugate.exe', args: ['--cli', 'mcp'] });
});

test('in a snap the agent\'s folder is in the person\'s home, not the snap\'s folder for its revision', async () => {
    const { defaultWorkspace } = await import('../src/mcpServer/workspace.mjs');
    assert.equal(defaultWorkspace({ SNAP_REAL_HOME: '/home/a', HOME: '/home/a/snap/konjugate/12' }), join('/home/a', 'Konjugate agent'));
    assert.equal(defaultWorkspace({}), join(homedir(), 'Konjugate agent'));
});

test('an agent opens a model with a relationship array, reads it, changes every member and one, and saves it as the app saves it', { skip: !existsSync(enginePath) && 'the engine is not built' }, async (t) => {
    const { allToAllFireflies } = await import('./fixtures/relationshipArrayModels.mjs');
    const { packRelationshipArrays, relationshipArraysRequirement } = await import('../src/relationshipArrays.mjs');
    const folder = await mkdtemp(join(tmpdir(), 'konjugateMcp-'));
    const server = await serverOver(folder, []);
    t.after(async () => {
        await server.close();
        await rm(folder, { recursive: true, force: true });
    });
    // Six fireflies all to all, their pulses' strength the array's own: fifteen members in one array, as a file holds it.
    const { arrayed } = allToAllFireflies(6, 1);
    for (const parameter of [arrayed.relationshipArrays[0].definition, ...arrayed.edges].flatMap((relationship) => relationship.parameters ?? [])) {
        delete parameter.sharedParameterId;
        parameter.value = 0.1;
    }
    const file = packRelationshipArrays(arrayed);
    await writeFile(join(folder, 'swarm.kjt'), await encodeProjectFile(JSON.stringify(file)));
    const opened = await server.call('open_model', { file: 'swarm.kjt' });
    assert.equal(opened.isError, undefined, opened.content[0].text);
    assert.match(opened.content[0].text, /6 nodes, 15 relationships/);
    const { model } = opened.structuredContent;
    // Described as one relationship written once, with how its members are numbered; no sentinel among its relationships.
    const described = JSON.parse((await server.call('describe_model', { model })).content[0].text);
    assert.equal(described.relationshipArrays.length, 1);
    assert.deepEqual(described.relationshipArrays[0].memberIds, file.relationshipArrays[0].memberIds);
    assert.equal(described.edges.length, 0);
    const [record] = file.relationshipArrays;
    const changed = await server.call('change_model', { model, operations: [{ kind: 'updateArrayParameter', arrayRef: record.id, symbol: 'epsilon', value: 0.12 }] });
    assert.equal(changed.isError, undefined, changed.content[0].text);
    // One member's own strength: its place in the column.
    const second = record.memberIds.first + record.memberIds.step;
    const one = await server.call('change_model', { model, operations: [{ kind: 'updateParameter', parameterRef: second + 1, value: 0.2 }] });
    assert.equal(one.isError, undefined, one.content[0].text);
    assert.match(one.content[0].text, /15 relationships/);
    assert.equal((await server.call('save_model', { model })).isError, undefined);
    const saved = JSON.parse((await decodeProjectBundle(await readFile(join(folder, 'swarm.kjt')))).content);
    assert.ok(saved.requires.includes(relationshipArraysRequirement));
    assert.equal(saved.edges[0].sentinel, relationshipArraysRequirement, 'The file has no sentinel for released versions to refuse.');
    assert.deepEqual(saved.relationshipArrays[0].perMember.parameters.epsilon, [0.12, 0.2, ...Array(13).fill(0.12)]);
    const ran = await server.call('run_model', { model, duration: 1, step: 0.01 });
    assert.equal(ran.isError, undefined, ran.content[0].text);
});

test('an agent opens a model with an algebraic state, reads it, runs it and saves it as the app saves it', { skip: !existsSync(enginePath) && 'the engine is not built' }, async (t) => {
    const { diodeClamp } = await import('./engine/fixtures/algebraicModels.mjs');
    const folder = await mkdtemp(join(tmpdir(), 'konjugateMcp-'));
    const server = await serverOver(folder, []);
    t.after(async () => {
        await server.close();
        await rm(folder, { recursive: true, force: true });
    });
    const { document } = diodeClamp();
    const text = `${JSON.stringify(document, null, 4)}\n`;
    await writeFile(join(folder, 'clamp.kjt'), await encodeProjectFile(text));
    const opened = await server.call('open_model', { file: 'clamp.kjt' });
    assert.equal(opened.isError, undefined, opened.content[0].text);
    const { model } = opened.structuredContent;
    // Described with the junction's voltage found at every instant, and no sentinel among its relationships.
    const described = JSON.parse((await server.call('describe_model', { model })).content[0].text);
    assert.equal(described.nodes[0].states[0].kind, 'algebraic');
    assert.deepEqual(described.edges.map((edge) => edge.name), ['Resistor']);
    // Saved as the app saves it: the requirement and the sentinel first, every other byte as it was.
    assert.equal((await server.call('save_model', { model, file: 'clamp2.kjt' })).isError, undefined);
    assert.equal((await decodeProjectBundle(await readFile(join(folder, 'clamp2.kjt')))).content, JSON.stringify(document));
    // Run (the run's settings kept with it), and saved again: still with the requirement and its sentinel first.
    const ran = await server.call('run_model', { model, duration: 0.02, step: 1e-4 });
    assert.equal(ran.isError, undefined, ran.content[0].text);
    assert.equal((await server.call('save_model', { model, file: 'clamp3.kjt' })).isError, undefined);
    const saved = JSON.parse((await decodeProjectBundle(await readFile(join(folder, 'clamp3.kjt')))).content);
    assert.deepEqual(saved.requires, ['algebraicStates']);
    assert.equal(saved.edges[0].sentinel, 'algebraicStates');
    assert.equal(saved.edges.filter((edge) => edge.sentinel !== undefined).length, 1);
});

test('an agent fits a relationship array\'s own parameter, one value for every member, and the fitted value is kept', { skip: !existsSync(enginePath) && 'the engine is not built' }, async (t) => {
    const { diffusionArray } = await import('./fixtures/relationshipArrayModels.mjs');
    const { packRelationshipArrays } = await import('../src/relationshipArrays.mjs');
    const folder = await mkdtemp(join(tmpdir(), 'konjugateMcp-'));
    const server = await serverOver(folder, []);
    t.after(async () => {
        await server.close();
        await rm(folder, { recursive: true, force: true });
    });
    // Measured: the first body's temperature with a conductance of 0.2 for every pair.
    const { arrayed, record } = diffusionArray(0.2);
    await writeFile(join(folder, 'bodies.kjt'), await encodeProjectFile(JSON.stringify(packRelationshipArrays(arrayed))));
    const { model } = (await server.call('open_model', { file: 'bodies.kjt' })).structuredContent;
    const ran = await server.call('run_model', { model, duration: 10, step: 0.01, output_interval: 0.5 });
    assert.equal(ran.isError, undefined, ran.content[0].text);
    const read = await server.call('read_results', { run: ran.structuredContent.run, states: ['Body 1 › Temperature'] });
    const [series] = read.structuredContent.series;
    await writeFile(join(folder, 'measured.csv'), ['time,temperature', ...series.values.map(({ time, value }) => `${time},${value}`)].join('\n'));
    // Started from 0.3, the fit finds every member's 0.2.
    await server.call('change_model', { model, operations: [{ kind: 'updateArrayParameter', arrayRef: record.id, symbol: 'k', value: 0.3 }] });
    const fitted = await server.call('fit_model', { model, data: 'measured.csv', tune: [{ target: `${record.id}:k`, minimum: 0.05, maximum: 1 }] });
    assert.equal(fitted.isError, undefined, fitted.content[0].text);
    const [value] = fitted.structuredContent.values;
    assert.equal(value.name, 'Diffusion › Conductance (every member)');
    assert.equal(value.before, 0.3);
    assert.ok(Math.abs(value.after - 0.2) < 1e-3, `the conductance the data was made with: ${value.after}`);
    const described = JSON.parse((await server.call('describe_model', { model })).content[0].text);
    assert.ok(Math.abs(described.relationshipArrays[0].parameters[0].value - 0.2) < 1e-3, 'The fitted value was not kept in the array.');
});

// The engine is given a model's relationship arrays packed, as the app gives them (docs/relationshipArrays.md): opening, validating,
// running and fitting a model whose pulses are one array makes none of its members here, so the server never holds them. The 1,000
// fireflies' 499,500 pulses are opened and validated; a run and a fit, whose time is the engine's, are of 100 fireflies' 4,950.
test('an agent validates, runs and fits a model with a large relationship array without the server making its members', { skip: !existsSync(enginePath) && 'the engine is not built', timeout: 600000 }, async (t) => {
    const { largeModel } = await import('../benchmarks/largeModels/models.mjs');
    const { membersMade, resetMembersMade } = await import('../src/modelRelationships.mjs');
    const { executionDocument } = await import('../src/mcpServer/tools.mjs');
    const folder = await mkdtemp(join(tmpdir(), 'konjugateMcp-'));
    const server = await serverOver(folder, []);
    t.after(async () => {
        await server.close();
        await rm(folder, { recursive: true, force: true });
    });
    // As a file holds it: the pulses written once, made directly (never as separate relationships first). A short run with fixed steps.
    const swarm = async (size) => {
        const { document } = largeModel('allToAllArray', size);
        Object.assign(document.runConfigurations[0], { targetTime: 0.1, method: 'rungeKutta4', globalTimeStep: 0.01, outputInterval: 0.05 });
        await writeFile(join(folder, `swarm${size}.kjt`), await encodeProjectFile(JSON.stringify(document)));
        const opened = await server.call('open_model', { file: `swarm${size}.kjt` });
        assert.equal(opened.isError, undefined, opened.content[0].text);
        assert.match(opened.content[0].text, new RegExp(`${size} nodes, ${size * (size - 1) / 2} relationships`));
        // A tank beside them, its drain rate to fit: every change is validated by the engine, every simulation of the fit runs the swarm.
        const { model } = opened.structuredContent;
        const changed = await server.call('change_model', { model, operations: tank() });
        assert.equal(changed.isError, undefined, changed.content[0].text);
        return { model, document };
    };
    resetMembersMade();
    const { document } = await swarm(1000);
    // What the engine is given: the array as the file holds it, one sentinel among the relationships.
    assert.equal(executionDocument(document).edges.length, 1);
    // A handful at most: one member for each role a node has in it, which saying the kinds of states reads.
    assert.ok(membersMade() <= 10, `Opening and validating the 499,500 pulses made ${membersMade()} members.`);

    const { model } = await swarm(100);
    const ran = await server.call('run_model', { model, duration: 0.1, step: 0.01, output_interval: 0.05, method: 'rungeKutta4' });
    assert.equal(ran.isError, undefined, ran.content[0].text);
    const rows = ['time,volume'];
    for (let row = 0; row <= 10; row += 1) rows.push(`${row / 100},${250 * (1 - Math.exp(-0.02 * row / 100))}`);
    await writeFile(join(folder, 'measured.csv'), rows.join('\n'));
    const fitted = await server.call('fit_model', { model, data: 'measured.csv', tune: [{ target: 'Tank › Drain rate', minimum: 0.001, maximum: 0.1 }], max_simulations: 2, apply: false });
    assert.equal(fitted.isError, undefined, fitted.content[0].text);
    assert.ok(membersMade() <= 20, `Running and fitting made ${membersMade()} members.`);
});

test('an agent offers a model\'s states outside as ports: the model is named for its file, and a component file keeps its block and name', async (t) => {
    const folder = await mkdtemp(join(tmpdir(), 'konjugateMcp-'));
    const server = await serverOver(folder, []);
    t.after(async () => {
        await server.close();
        await rm(folder, { recursive: true, force: true });
    });
    const room = {
        format: 'konjugate', version: 1, metadata: { units: 'SI' }, edges: [],
        nodes: [{ id: 1, name: 'Room', position: [0, 0, 0], states: [{ id: 2, name: 'Temperature', symbol: 'temperature', initialValue: 293, unit: 'K' }], sourceTerms: [] }]
    };
    await writeFile(join(folder, 'room.kjt'), await encodeProjectFile(JSON.stringify(room)));
    await writeFile(join(folder, 'part.kjt'), await encodeProjectFile(JSON.stringify({ ...room, component: { name: 'Room part', ports: [{ key: 1, stateId: 2, direction: 'out' }] } })));
    const read = async (name) => JSON.parse((await decodeProjectBundle(await readFile(join(folder, name)))).content);
    const { model } = (await server.call('open_model', { file: 'room.kjt' })).structuredContent;
    const changed = await server.call('change_model', { model, operations: [{ kind: 'setPort', stateRef: 2, direction: 'out' }] });
    assert.equal(changed.isError, undefined, changed.content[0].text);
    assert.deepEqual(JSON.parse((await server.call('describe_model', { model })).content[0].text).ports, [{ state: 2, name: 'Room · Temperature', direction: 'out' }]);
    assert.equal((await server.call('save_model', { model, file: 'office.kjt' })).isError, undefined);
    assert.equal((await read('office.kjt')).component.name, 'office');
    // A component file: its last port taken off leaves its block, and its own name.
    const part = (await server.call('open_model', { file: 'part.kjt' })).structuredContent.model;
    assert.equal((await server.call('change_model', { model: part, operations: [{ kind: 'removePort', stateRef: 2 }] })).isError, undefined);
    assert.equal((await server.call('save_model', { model: part, file: 'part2.kjt' })).isError, undefined);
    assert.deepEqual((await read('part2.kjt')).component, { name: 'Room part', ports: [] });
});
