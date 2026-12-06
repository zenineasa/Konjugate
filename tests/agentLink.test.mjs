/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Stage 2 of Konjugate's MCP server (docs/proposals/mcpServer.md): the link between the server and the app open on this computer
// (src/agentLink.mjs), and the tools on the projects open in its windows, driven as an agent's client drives them, against an app played
// here on the link's real socket. The app's own side, its panel and canvas, is checked by the interaction scenario.

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createConnection, createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { agentLinkPaths, connectToAgentLink, readAgentLinkSettings, startAgentLinkServer, writeAgentLinkSettings } from '../src/agentLink.mjs';
import { applyAssistantProposal } from '../src/assistantOperations.mjs';
import { startServer } from '../src/mcpServer/main.mjs';

const profile = async (t) => {
    const folder = await mkdtemp(join(tmpdir(), 'konjugateAgentLink-'));
    t.after(() => rm(folder, { recursive: true, force: true }));
    return folder;
};

test('the link is a socket named by the profile, in the temporary folder, and a pipe on Windows', () => {
    const one = agentLinkPaths('/Users/someone/Library/Application Support/Konjugate', { platform: 'darwin', temporary: '/tmp' });
    const other = agentLinkPaths('/tmp/test-profile', { platform: 'darwin', temporary: '/tmp' });
    assert.match(one.socket, /^\/tmp\/konjugate-agent-[0-9a-f]{16}\.sock$/);
    assert.notEqual(one.socket, other.socket, 'Each profile has a link of its own.');
    assert.equal(one.tokenFile, '/Users/someone/Library/Application Support/Konjugate/agentLink.token');
    assert.match(agentLinkPaths('C:\\Users\\someone\\AppData\\Roaming\\Konjugate', { platform: 'win32' }).socket, /^\\\\\.\\pipe\\konjugate-agent-[0-9a-f]{16}$/);
    // On Linux, the person's own runtime folder rather than the /tmp every account shares, when there is one.
    assert.match(agentLinkPaths('/home/someone/.config/Konjugate', { platform: 'linux', env: { XDG_RUNTIME_DIR: '/run/user/1000' } }).socket, /^\/run\/user\/1000\/konjugate-agent-[0-9a-f]{16}\.sock$/);
    assert.equal(dirname(agentLinkPaths('/home/someone/.config/Konjugate', { platform: 'linux', env: {} }).socket), tmpdir());
});

// Another account on a shared computer can take the socket's name before the app does. The server then gives it nothing: not the token,
// not a request; and the app, for its part, never sends the token either.
test('an impostor listening where the app would is never given the token or a request, and a client that cannot prove the token is refused', async (t) => {
    const folder = await profile(t);
    const token = 'f'.repeat(64);
    await writeFile(agentLinkPaths(folder).tokenFile, token);
    const received = [];
    const impostor = createServer((socket) => {
        socket.setEncoding('utf8');
        socket.on('data', (chunk) => {
            received.push(chunk);
            // It cannot prove the token, so it tries a challenge it made up, then a welcome without one.
            socket.write(`${JSON.stringify({ type: 'challenge', proof: '0'.repeat(64), nonce: '1'.repeat(64) })}\n${JSON.stringify({ type: 'welcome', version: 'fake' })}\n`);
        });
    });
    await new Promise((resolve) => impostor.listen(agentLinkPaths(folder).socket, resolve));
    t.after(() => new Promise((resolve) => impostor.close(resolve)));
    assert.equal(await connectToAgentLink({ userData: folder, agent: { name: 'claude-code' }, timeoutMs: 1000 }), null, 'The impostor is not taken for the app.');
    const sent = received.join('');
    assert.ok(!sent.includes(token), 'The token was not sent.');
    assert.deepEqual(sent.trim().split('\n').map((line) => JSON.parse(line).type), ['hello'], 'Nothing but the hello was sent: no answer, no request.');
    await new Promise((resolve) => impostor.close(resolve));

    // The real app: a client that holds no token gets a challenge it cannot answer, and is refused; nothing it is sent holds the token.
    const app = await startAgentLinkServer({ userData: folder, handle: async () => 'answered' });
    t.after(() => app.close());
    const appToken = await readFile(agentLinkPaths(folder).tokenFile, 'utf8');
    const messages = await new Promise((resolve) => {
        const socket = createConnection(agentLinkPaths(folder).socket);
        let text = '';
        socket.setEncoding('utf8');
        socket.on('data', (chunk) => {
            text += chunk;
            if (text.includes('"challenge"') && !text.includes('answer-sent')) {
                text += 'answer-sent';
                socket.write(`${JSON.stringify({ type: 'answer', proof: '0'.repeat(64) })}\n${JSON.stringify({ type: 'request', id: 1, method: 'anything' })}\n`);
            }
        });
        socket.on('close', () => resolve(text.replace('answer-sent', '')));
        socket.write(`${JSON.stringify({ type: 'hello', nonce: '2'.repeat(64), agent: { name: 'intruder' } })}\n`);
    });
    assert.ok(!messages.includes(appToken), 'The app never sends its token.');
    assert.deepEqual(messages.trim().split('\n').map((line) => JSON.parse(line).type), ['challenge', 'refused'], 'A wrong answer is refused, and its request never reaches a window.');
    assert.deepEqual(app.clients(), []);
});

test('Settings turns the link off and on, and it is on until the person turns it off', async (t) => {
    const folder = await profile(t);
    assert.deepEqual(await readAgentLinkSettings(folder), { enabled: true });
    await writeAgentLinkSettings(folder, { enabled: false });
    assert.deepEqual(await readAgentLinkSettings(folder), { enabled: false });
    await writeAgentLinkSettings(folder, { enabled: true });
    assert.deepEqual(await readAgentLinkSettings(folder), { enabled: true });
});

test('a server finds the app only with its token; requests are answered, report progress, can be cancelled, and end when the app closes', async (t) => {
    const folder = await profile(t);
    assert.equal(await connectToAgentLink({ userData: folder }), null, 'No app is open: nothing to connect to.');
    const seen = [];
    let cancelled = null;
    const app = await startAgentLinkServer({
        userData: folder, version: '9.9.9',
        onClientsChange: (agents) => seen.push(agents.map((agent) => agent.name)),
        handle: async (method, params, { agent, signal, progress }) => {
            if (method === 'echo') return { params, agent: agent.name };
            if (method === 'fail') throw new Error('Refused by the window.');
            if (method === 'slow') {
                progress('halfway');
                return new Promise((resolve) => signal.addEventListener('abort', () => { cancelled = true; resolve('stopped'); }, { once: true }));
            }
            if (method === 'forever') return new Promise(() => {});
            throw new Error(`Unknown ${method}`);
        }
    });
    t.after(() => app.close());
    if (process.platform !== 'win32') assert.equal((await import('node:fs')).statSync(agentLinkPaths(folder).tokenFile).mode & 0o777, 0o600, 'Only the person\'s account reads the token.');

    const token = await readFile(agentLinkPaths(folder).tokenFile, 'utf8');
    await writeFile(agentLinkPaths(folder).tokenFile, 'a'.repeat(token.length));
    assert.equal(await connectToAgentLink({ userData: folder, agent: { name: 'intruder' } }), null, 'A wrong token is refused.');
    await writeFile(agentLinkPaths(folder).tokenFile, token);

    const link = await connectToAgentLink({ userData: folder, agent: { name: 'claude-code', version: '2' } });
    assert.ok(link);
    assert.equal(link.appVersion, '9.9.9');
    assert.deepEqual(seen.at(-1), ['claude-code'], 'The app hears who connected.');
    assert.deepEqual(await link.request('echo', { window: 'w1' }), { params: { window: 'w1' }, agent: 'claude-code' });
    await assert.rejects(link.request('fail'), /Refused by the window\./);
    const progress = [];
    const controller = new AbortController();
    const slow = link.request('slow', {}, { signal: controller.signal, onProgress: (message) => progress.push(message) });
    while (!progress.length) await new Promise((resolve) => setTimeout(resolve, 10));
    controller.abort();
    assert.equal(await slow, 'stopped');
    assert.equal(cancelled, true, 'A cancel reaches the window\'s handler.');
    assert.deepEqual(progress, ['halfway']);

    const pending = assert.rejects(link.request('forever'), /Konjugate was closed/);
    await app.close();
    await pending;
    await link.closed;
    assert.equal(link.open, false);
    assert.equal(await connectToAgentLink({ userData: folder }), null, 'Once the app is closed there is nothing to connect to.');
});

// An app with one window holding a tank, played on the link: what the server sends it, and what the person "does".
async function playedApp(folder, { confidential = false, decide = () => ({ applied: true }), program = null, run = null } = {}) {
    const document = applyAssistantProposal({ format: 'konjugate', version: 1, metadata: { units: 'SI' }, runConfigurations: [], nodes: [], edges: [] }, {
        responseKind: 'proposal', proposalVersion: 1, operations: [
            { kind: 'addNode', ref: 'tank', name: 'Tank', position: [0, 0, 0] },
            { kind: 'addState', ref: 'volume', nodeRef: 'tank', name: 'Volume', symbol: 'volume', initialValue: 0, unit: 'L' },
            { kind: 'addSourceTerm', ref: 'flow', nodeRef: 'tank', outputStateRef: 'volume', latex: '5 - \\mathrm{k} \\cdot \\mathrm{volume}', parameters: [{ name: 'Drain rate', symbol: 'k', value: 0.01, unit: '1/s' }, { name: 'Inflow', symbol: 'q', value: 5, unit: 'L/s' }] }
        ]
    }).document;
    // The drain rate is live, so a fork can change it; the inflow is a constant.
    document.nodes[0].sourceTerms[0].parameters[0].mode = 'live';
    // A project with a program in it (stage 3): the source term written in C++.
    if (program) document.nodes[0].sourceTerms[0].implementation = { kind: 'cpp', providerApiVersion: 2, source: program };
    const received = [];
    const app = await startAgentLinkServer({
        userData: folder, version: '9.9.9',
        handle: async (method, params, { agent }) => {
            received.push({ method, params, agent: agent.name });
            if (method === 'projects') return { projects: [{ window: 'w7', title: confidential ? null : 'Tank', file: confidential ? null : 'tank.kjt', confidential, unsaved: false, focused: true, result: { time: 40, end: 100, running: false, branch: 'Baseline', branches: 1 } }] };
            if (params.window !== 'w7') throw new Error(`There is no Konjugate window "${params.window}" now.`);
            if (method === 'describe') return { title: 'Tank', file: 'tank.kjt', document, result: null };
            if (method === 'propose') return { ...decide(params), changes: params.operations.map((operation) => operation.kind) };
            if (method === 'show') return { shown: { nodes: params.entities.length, relationships: 0 }, result: { time: params.time ?? 40, end: 100 } };
            if (method === 'selection') return { nodes: [{ id: document.nodes[0].id, name: 'Tank' }], relationship: null, result: { time: 40, end: 100, branch: 'Baseline' }, values: [{ stateId: 2, node: 'Tank', state: 'Volume', unit: 'L', value: 164.8 }] };
            if (method === 'run' && run) return run(params, { document });
            if (method === 'fork') return { forkTime: params.time ?? 40, branch: 'Fork at 40 s', end: 100, lifecycle: 'completed', final: [{ stateId: 2, node: 'Tank', state: 'Volume', unit: 'L', value: 277.6 }] };
            throw new Error(`Unknown ${method}`);
        }
    });
    return { app, received, document };
}

async function agentServer(folder, workspace) {
    const input = new PassThrough();
    const output = new PassThrough();
    const finished = startServer({ argv: ['--workspace', workspace], input, output, userData: folder, openFile: async () => {} });
    const waiting = new Map();
    let buffer = '';
    let id = 0;
    output.setEncoding('utf8');
    output.on('data', (chunk) => {
        buffer += chunk;
        for (let newline = buffer.indexOf('\n'); newline >= 0; newline = buffer.indexOf('\n')) {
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
    await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: '2' } });
    return { request, call, close: async () => { input.end(); await finished; } };
}

test('with no app open, the agent is told so and keeps working on files', async (t) => {
    const folder = await profile(t);
    const agent = await agentServer(folder, join(folder, 'workspace'));
    t.after(() => agent.close());
    const listed = await agent.call('list_app_projects', {});
    assert.equal(listed.isError, undefined);
    assert.equal(listed.structuredContent.open, false);
    assert.match(listed.content[0].text, /Konjugate is not open on this computer/);
    const described = await agent.call('describe_model', { model: 'w1' });
    assert.equal(described.isError, true);
    assert.match(described.content[0].text, /Konjugate is not open/);
    const tools = (await agent.request('tools/list', {})).result.tools.map((tool) => tool.name);
    for (const name of ['list_app_projects', 'show', 'get_selection', 'fork_run']) assert.ok(tools.includes(name), `${name} is offered.`);
    assert.equal((await agent.request('tools/list', {})).result.tools.find((tool) => tool.name === 'show').annotations.readOnlyHint, true, 'show changes nothing in the model.');
});

test('an agent lists the open projects, describes one, and its change is a proposal the person applies, with new nodes laid out', async (t) => {
    const folder = await profile(t);
    const { app, received } = await playedApp(folder);
    t.after(() => app.close());
    const agent = await agentServer(folder, join(folder, 'workspace'));
    t.after(() => agent.close());

    const listed = await agent.call('list_app_projects', {});
    assert.match(listed.content[0].text, /w7: "Tank" \(tank\.kjt\), in front; a run is shown, at 40 s of 100 s/);
    assert.equal(received[0].agent, 'claude-code', 'The app is told the agent\'s name, as its client gave it.');

    const described = await agent.call('describe_model', { model: 'w7' });
    assert.equal(described.isError, undefined, described.content[0].text);
    assert.equal(described.structuredContent.project.title, 'Tank');
    assert.ok(JSON.stringify(described.structuredContent).includes('Drain rate'), 'The project\'s model is described as a model of the server\'s own.');

    const changed = await agent.call('change_model', { model: 'w7', summary: 'Add an outlet pipe', operations: [
        { kind: 'addNode', ref: 'outlet', name: 'Outlet' },
        { kind: 'addState', ref: 'out', nodeRef: 'outlet', name: 'Volume', symbol: 'outletVolume', initialValue: 0, unit: 'L' }
    ] });
    assert.equal(changed.isError, undefined, changed.content[0].text);
    assert.equal(changed.structuredContent.applied, true);
    assert.match(changed.content[0].text, /The person applied the change to "Tank"/);
    const proposed = received.find((entry) => entry.method === 'propose');
    assert.equal(proposed.params.summary, 'Add an outlet pipe');
    assert.deepEqual(proposed.params.operations[0].position, [3.6, 0, 0], 'A node given no position is placed beside the nodes there, as on a file.');
    assert.equal(proposed.params.operations[1].position, undefined);
});

test('a discarded proposal, a confidential project, and what only files or only the app can do are each said plainly', async (t) => {
    const folder = await profile(t);
    const { app, received } = await playedApp(folder, { confidential: true, decide: () => ({ applied: false }) });
    t.after(() => app.close());
    const agent = await agentServer(folder, join(folder, 'workspace'));
    t.after(() => agent.close());

    assert.match((await agent.call('list_app_projects', {})).content[0].text, /w7: a confidential project \(describe_model asks the person to show it to you\)/);
    const discarded = await agent.call('change_model', { model: 'w7', operations: [{ kind: 'updateNode', nodeRef: 1, name: 'Cistern' }] });
    assert.equal(discarded.structuredContent.applied, false);
    assert.match(discarded.content[0].text, /did not apply the change to "Tank"; they discarded it\. The project is as it was\./);

    const sent = received.length;
    const program = await agent.call('change_model', { model: 'w7', operations: [{ kind: 'setProgram', nodeRef: 1, language: 'cpp', source: '' }] });
    assert.equal(program.isError, true);
    assert.match(program.content[0].text, /setProgram is not available to agents/);
    assert.equal(received.length, sent, 'A program is refused before anything reaches the app.');
    assert.match((await agent.call('save_model', { model: 'w7', file: 'copy.kjt' })).content[0].text, /the person saves it there/);
    assert.match((await agent.call('open_in_app', { model: 'w7' })).content[0].text, /already open in Konjugate/);
    const { model } = (await agent.call('new_model', {})).structuredContent;
    assert.match((await agent.call('show', { model, entities: [1] })).content[0].text, /works on a project open in Konjugate/);
    assert.match((await agent.call('describe_model', { model: 'w99' })).content[0].text, /There is no Konjugate window "w99" now/);
});

test('show points at nodes and a time, get_selection reads what the person picked, and fork_run branches the shown run by a parameter\'s symbol', async (t) => {
    const folder = await profile(t);
    const { app, received, document } = await playedApp(folder);
    t.after(() => app.close());
    const agent = await agentServer(folder, join(folder, 'workspace'));
    t.after(() => agent.close());
    const tank = document.nodes[0].id;

    const shown = await agent.call('show', { model: 'w7', entities: [tank], time: 60 });
    assert.match(shown.content[0].text, /1 node\(s\), 0 relationship\(s\)\. The shown run is at 60 s\./);
    assert.deepEqual(received.find((entry) => entry.method === 'show').params, { window: 'w7', entities: [tank], time: 60, open: true });
    assert.match((await agent.call('show', { model: 'w7' })).content[0].text, /Give "entities" to point at, a "time"/);

    const selection = await agent.call('get_selection', { model: 'w7' });
    assert.match(selection.content[0].text, new RegExp(`Selected nodes: "Tank" \\(id ${tank}\\)\\. A run is shown, at 40 s of 100 s \\(Baseline\\); values then:\\n- Tank › Volume: 164\\.8 L`));

    const forked = await agent.call('fork_run', { model: 'w7', time: 40, values: [{ parameter: 'k', value: 0.005 }] });
    assert.equal(forked.isError, undefined, forked.content[0].text);
    const parameter = document.nodes[0].sourceTerms[0].parameters[0].id;
    assert.deepEqual(received.find((entry) => entry.method === 'fork').params, { window: 'w7', time: 40, values: [{ parameter, value: 0.005 }] }, 'The parameter is sent by its id.');
    assert.match(forked.content[0].text, /Forked the run of "Tank" at 40 s as "Fork at 40 s", with Tank › Drain rate: 0\.01 1\/s → 0\.005 1\/s\. It ran to 100 s \(completed\)\. Final values:\n- Tank › Volume: 277\.6 L/);
    assert.match((await agent.call('fork_run', { model: 'w7', values: [{ parameter: 'nothing', value: 1 }] })).content[0].text, /There is no parameter "nothing"\. Parameters: Tank › Drain rate \(k, id \d+\)/);
    const forks = received.filter((entry) => entry.method === 'fork').length;
    const constant = await agent.call('fork_run', { model: 'w7', values: [{ parameter: 'q', value: 8 }] });
    assert.equal(constant.isError, true);
    assert.match(constant.content[0].text, /Tank › Inflow is a constant, and only live parameters change in a fork\. Propose making it live first: change_model with \{ "kind": "updateParameter", "parameterRef": \d+, "mode": "live" \}/);
    assert.equal(received.filter((entry) => entry.method === 'fork').length, forks, 'A constant is refused before the app is asked.');
});

test('run_model runs a project holding a program in its window, once the person agrees, and keeps the run for read_results', async (t) => {
    const folder = await profile(t);
    // The window's answer: the person agreed, and the run's samples came back as columns, every second one of them.
    const { app, received, document } = await playedApp(folder, {
        program: 'double rate(double volume) { return 5 - 0.01 * volume; }',
        run: (params, { document: project }) => {
            const volume = project.nodes[0].states[0].id;
            const times = [0, 50, 100, 150, 200];
            return {
                lifecycle: 'completed', end: 200, configuration: { method: 'dormandPrince54', globalTimeStep: 0.5, outputInterval: 25, targetTime: params.duration ?? 200 },
                findings: [], stateIds: [volume], times, values: times.map((time) => [500 * (1 - Math.exp(-0.01 * time))]), kept: 9, thinned: 2
            };
        }
    });
    t.after(() => app.close());
    const agent = await agentServer(folder, join(folder, 'workspace'));
    t.after(() => agent.close());

    const ran = await agent.call('run_model', { model: 'w7', duration: 200, step: 0.1 });
    assert.equal(ran.isError, undefined, ran.content[0].text);
    assert.deepEqual(received.find((entry) => entry.method === 'run').params, { window: 'w7', duration: 200 }, 'Only the duration reaches the window; the rest are the project\'s run settings.');
    assert.match(ran.content[0].text, /in Konjugate after the person agreed: 200 s with dormandPrince54, step 0\.5 s, 5 samples\. The run is shown in its window\./);
    assert.match(ran.content[0].text, /5 of the run's 9 samples came back here, evenly spaced, the last always/);
    assert.match(ran.content[0].text, /so "step" was not used; the person changes them in the Run dialog/);
    assert.match(ran.content[0].text, /Tank › Volume \(volume\): final 432\.33\d* L/);
    assert.equal(ran.structuredContent.inApp, true);

    const read = await agent.call('read_results', { run: ran.structuredContent.run, states: ['volume'], points: 10 });
    assert.equal(read.isError, undefined, read.content[0].text);
    assert.equal(read.structuredContent.series[0].stateId, document.nodes[0].states[0].id);

    // Fitting a project with a program is the person's to do in Konjugate; nothing reaches the window.
    const asked = received.length;
    const fit = await agent.call('fit_model', { model: 'w7', csv: 'time,volume\n0,0\n100,300\n' });
    assert.equal(fit.isError, true);
    assert.match(fit.content[0].text, /holds a C\+\+ program, which runs as code\. run_model runs it in Konjugate, once the person has seen its code and agreed; the person fits it there\./);
    assert.deepEqual(received.slice(asked).map((entry) => entry.method), ['describe'], 'The window is only read.');
});

test('a person who does not agree, or a window that cannot run, comes back to the agent as said', async (t) => {
    const folder = await profile(t);
    const { app } = await playedApp(folder, {
        program: 'double rate() { return 1; }',
        run: () => { throw new Error('The person did not agree to run this project\'s programs and FMUs, so nothing ran. Ask them what they want before you ask again.'); }
    });
    t.after(() => app.close());
    const agent = await agentServer(folder, join(folder, 'workspace'));
    t.after(() => agent.close());
    const refused = await agent.call('run_model', { model: 'w7' });
    assert.equal(refused.isError, true);
    assert.match(refused.content[0].text, /did not agree to run this project's programs and FMUs, so nothing ran/);
    assert.match((await agent.call('run_model', { model: 'w7', duration: -1 })).content[0].text, /"duration" must be a positive number/);
});
