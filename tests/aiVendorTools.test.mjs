/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createVendorToolProviders, createVendorToolRunner, npmShimScript, parseAntigravityModels, parsePlanUsage } from '../src/aiVendorTools.mjs';
import { EventEmitter } from 'node:events';

const schema = { oneOf: [{ type: 'object', additionalProperties: false, properties: { proposalVersion: { const: 1 } } }] };
const proposal = { responseKind: 'proposal', proposalVersion: 1, operations: [{ kind: 'addNode', ref: 'newNode', name: 'New node' }] };
const input = (overrides = {}) => ({ configuration: { provider: 'x', model: 'default' }, context: { nodes: [], edges: [] }, request: 'Add a node', ...overrides });

// Fake vendor tools: Node scripts that answer as the real tools do (shapes captured from Claude Code 2.1.332 and Copilot CLI
// 1.0.117), chosen by FAKE_MODE, and write what they were given to FAKE_LOG.
const fakeClaude = `
const fs = require('fs');
const args = process.argv.slice(2);
const stdin = fs.readFileSync(0, 'utf8');
fs.writeFileSync(process.env.FAKE_LOG, JSON.stringify({ args, stdin, cwd: process.cwd(), configDirectory: process.env.CLAUDE_CONFIG_DIR ?? null }));
const mode = process.env.FAKE_MODE;
const say = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
// With CLAUDE_CONFIG_DIR, a sign-in of its own, kept in that folder; without, the terminal's (signed in unless FAKE_MODE says not).
const own = process.env.CLAUDE_CONFIG_DIR ? require('path').join(process.env.CLAUDE_CONFIG_DIR, 'signedIn') : null;
if (args[0] === 'auth' && args[1] === 'login') { if (process.env.FAKE_LOGIN === 'fail') { process.stderr.write('Login cancelled\\n'); process.exit(1); } if (own) fs.writeFileSync(own, process.env.FAKE_EMAIL || 'person@example.com'); process.exit(0); }
if (args[0] === 'auth' && args[1] === 'logout') { if (own) fs.rmSync(own, { force: true }); process.exit(0); }
if (args[0] === '-p' && args[1] === '/usage' && args.includes('stream-json')) {
    // As Claude Code does: its first line names the model the --model name (or the plan's default) stands for.
    const asked = args.includes('--model') ? args[args.indexOf('--model') + 1] : 'default';
    say({ type: 'system', subtype: 'init', model: { default: 'claude-sonnet-5-5', fable: 'claude-fable-5-2', opus: 'claude-opus-5-5', sonnet: 'claude-sonnet-5-5', haiku: 'claude-haiku-5-5' }[asked] });
    say({ type: 'result', subtype: 'success', is_error: false, num_turns: 0, total_cost_usd: 0, local_command: 'usage', result: 'Current session: 1% used' });
    process.exit(0);
}
if (args[0] === '-p' && args[1] === '/usage') {
    say({ type: 'result', subtype: 'success', is_error: false, num_turns: 0, total_cost_usd: 0, local_command: 'usage',
        result: 'You are currently using your subscription to power your Claude Code usage\\n\\nCurrent session: 16% used · resets Nov 28 at 11:50pm (Asia/Calcutta)\\nCurrent week (all models): 59% used · resets Dec 2 at 3:30am (Asia/Calcutta)\\n\\nLast 24h · 12 requests' });
    process.exit(0);
}
if (args[0] === 'auth') {
    if (mode === 'signedOut' || (own && !fs.existsSync(own))) { say({ loggedIn: false, authMethod: 'none' }); process.exit(1); }
    say({ loggedIn: true, authMethod: 'claude.ai', email: own ? fs.readFileSync(own, 'utf8') : 'person@example.com', subscriptionType: 'pro', planTier: 'pro' });
    process.exit(0);
}
say({ type: 'system', subtype: 'init', tools: ['StructuredOutput'], model: 'claude-opus-5-5' });
if (mode === 'limit') {
    say({ type: 'result', subtype: 'success', is_error: true, result: '5-hour limit reached ∙ resets 3pm' });
    process.exit(1);
}
if (mode === 'signedOut' || (own && !fs.existsSync(own))) {
    say({ type: 'assistant', message: { content: [{ type: 'text', text: 'Not logged in · Please run /login' }] }, error: 'authentication_failed' });
    say({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login' });
    process.exit(1);
}
const text = ${JSON.stringify(JSON.stringify(proposal))};
say({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Planning.' } } });
say({ type: 'stream_event', event: { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: text.slice(0, 9) } } });
say({ type: 'stream_event', event: { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: text.slice(9) } } });
say({ type: 'result', subtype: 'success', is_error: false, result: '', structured_output: { response: JSON.parse(text) } });
`;
const fakeCopilot = `
const fs = require('fs');
const args = process.argv.slice(2);
const stdin = fs.readFileSync(0, 'utf8');
fs.writeFileSync(process.env.FAKE_LOG, JSON.stringify({ args, stdin, cwd: process.cwd(), copilotHome: process.env.COPILOT_HOME ?? null }));
const mode = process.env.FAKE_MODE;
// Signing in writes the login into COPILOT_HOME's config.json, under // comments, as the real CLI does.
if (args[0] === 'login') {
    if (process.env.FAKE_LOGIN === 'fail') process.exit(1);
    if (process.env.COPILOT_HOME && process.env.FAKE_GITHUB_LOGIN !== '') {
        const login = process.env.FAKE_GITHUB_LOGIN || 'octocat';
        fs.writeFileSync(require('path').join(process.env.COPILOT_HOME, 'config.json'), '// User settings belong in settings.json.\\n// This file is managed automatically.\\n' + JSON.stringify({ loggedInUsers: [{ host: 'https://github.com', login }], lastLoggedInUser: { host: 'https://github.com', login } }));
    }
    process.exit(0);
}
const say = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
if (mode === 'signedOut') {
    process.stderr.write('Error: No authentication information found.\\n');
    say({ type: 'result', exitCode: 1 });
    process.exit(1);
}
const text = ${JSON.stringify(JSON.stringify(proposal))};
say({ type: 'assistant.message_delta', data: { deltaContent: text.slice(0, 10) } });
say({ type: 'assistant.message_delta', data: { deltaContent: text.slice(10) } });
say({ type: 'assistant.message', data: { content: text } });
say({ type: 'result', exitCode: 0 });
`;

// A fake Antigravity CLI, answering in the forms its documentation shows (https://antigravity.google/docs/cli/headless/, read on
// 2026-12-02; no real run has been seen yet): `agy models` as "slug   Display name" lines, and a headless run as stream-JSON
// events (init, step_update, then result with its fields under `result`). It keeps the schema file it was given, which goes with
// the run's folder.
const fakeAgy = `
const fs = require('fs');
const args = process.argv.slice(2);
const stdin = fs.readFileSync(0, 'utf8');
const schemaAt = args.indexOf('--json-schema');
const schema = schemaAt >= 0 ? fs.readFileSync(args[schemaAt + 1], 'utf8') : null;
fs.writeFileSync(process.env.FAKE_LOG, JSON.stringify({ args, stdin, cwd: process.cwd(), schema }));
const mode = process.env.FAKE_MODE;
const say = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
if (args[0] === 'models') {
    fs.appendFileSync(process.env.FAKE_LOG + '.models', 'listed\\n');
    if (mode === 'slowModels') { const until = Date.now() + 300; while (Date.now() < until) { /* busy */ } }
    if (mode === 'signedOut') { process.stderr.write('Error: authentication required. Run agy to sign in.\\n'); process.exit(1); }
    process.stderr.write('Fetching available models...\\n');
    process.stdout.write('gemini-4-neon-high\\tGemini 4 Neon (High)\\ngemini-4-hydrogen-medium\\tGemini 4 Hydrogen (Medium)\\n');
    process.exit(0);
}
if (mode === 'signedOut') { process.stderr.write('Error: authentication required\\n'); process.exit(1); }
const model = (args.find((arg) => arg.startsWith('--model=')) ?? '--model=gemini-4-neon-high').slice('--model='.length);
const settings = args.includes('--settings') ? JSON.parse(args[args.indexOf('--settings') + 1]) : {};
if (mode === 'noInit') say({ event: 'step_update', step_type: 'agent_response', text_delta: '{}' });
// As the real CLI is expected to: init names the permission mode the session settings set (to confirm with a real run).
say({ event: 'init', init: { cwd: process.cwd(), tools: ['read_file', 'view_file'], permission_mode: mode === 'unsafe' ? 'request-review' : settings.toolPermission ?? 'request-review', model } });
if (mode === 'denied') {
    // As agy 1.5.22 does when strict refuses an action: the step fails, and the run "succeeds" with nothing to say.
    say({ event: 'step_update', step_update: { step_type: 'tool', state: 'ERROR', tool_name: 'write_to_file', tool_info: { error: { type: 'TOOL_ERROR', message: 'permission check failed for write_to_file: user denied permission' } } } });
    process.stderr.write('jetski: no output produced — a tool required the "write_to_file" permission that headless mode cannot prompt for, so it was auto-denied.\\n');
    say({ event: 'result', result: { status: 'SUCCESS', response: '', num_turns: 1, usage: { input_tokens: 900, output_tokens: 20 }, denied_actions: [{ action: 'write_to_file', display_name: 'WriteToFile' }] } });
    process.exit(0);
}
if (mode === 'toolSaysSignedOut') say({ event: 'step_update', step_type: 'tool', tool_name: 'read_file', tool_info: { name: 'read_file', error: { type: 'denied', message: 'authentication required: quota exceeded' } } });
if (mode === 'limit') {
    say({ event: 'result', result: { status: 'ERROR', error: 'RESOURCE_EXHAUSTED: quota exceeded for this account', usage: {} } });
    process.exit(1);
}
if (mode === 'error') {
    say({ event: 'result', result: { status: 'ERROR', error: 'model does-not-exist-model is not recognized as a known model or custom model in settings' } });
    process.exit(1);
}
const text = ${JSON.stringify(JSON.stringify(proposal))};
say({ event: 'step_update', conversation_id: 'c1', step_index: 0, state: 'ACTIVE', step_type: 'agent_response', text_delta: text.slice(0, 12) });
say({ event: 'step_update', conversation_id: 'c1', step_index: 0, state: 'DONE', step_type: 'agent_response', text_delta: text.slice(12) });
say({ event: 'result', result: { conversation_id: 'c1', status: 'SUCCESS', response: text, num_turns: 1, structured_output: { response: JSON.parse(text) },
    usage: { input_tokens: 1200, output_tokens: 300, thinking_tokens: 100, cache_read_tokens: 800, total_tokens: 1600 } } });
`;

async function withFakes(task) {
    const root = await mkdtemp(join(tmpdir(), 'konjugate-vendor-'));
    const bin = join(root, 'bin');
    await mkdir(bin);
    for (const [name, body] of [['claude', fakeClaude], ['copilot', fakeCopilot], ['agy', fakeAgy]]) {
        await writeFile(join(bin, name), `#!${process.execPath}\n${body}`);
        await chmod(join(bin, name), 0o755);
    }
    const log = join(root, 'log.json');
    const env = (mode = 'ok') => ({ PATH: bin, FAKE_MODE: mode, FAKE_LOG: log });
    try {
        await task({ root, bin, env, logged: async () => JSON.parse(await readFile(log, 'utf8')) });
    } finally {
        await rm(root, { recursive: true, force: true });
    }
}

const providersFor = (env, home, claudeConfigDirectory = null, claudeAccountsDirectory = null, copilotAccountsDirectory = null, antigravityModelsFile = null) => createVendorToolProviders({
    operationSchema: schema, claudeConfigDirectory, claudeAccountsDirectory, copilotAccountsDirectory, antigravityModelsFile,
    runner: createVendorToolRunner({ env, home, platform: 'linux' })
});

const unixOnly = { skip: process.platform === 'win32' && 'The fake tools are shell scripts' };

test('The person\'s own Claude Code, Copilot CLI and Antigravity CLI are all offered', unixOnly, () => withFakes(async ({ env, root }) => {
    assert.deepEqual(providersFor(env(), root).map((provider) => provider.id), ['claudeCode', 'copilotCli', 'antigravityCli']);
}));

test('A vendor tool is found where its installer puts it, and Claude Code says who is signed in', unixOnly, () => withFakes(async ({ env, root }) => {
    const [claude, copilot] = providersFor(env(), root);
    assert.deepEqual(await claude.detect(), { installed: true, signedIn: true, account: 'person@example.com', plan: 'pro' });
    assert.deepEqual(await copilot.detect(), { installed: true, signedIn: null });
    const [signedOut] = providersFor(env('signedOut'), root);
    assert.deepEqual(await signedOut.detect(), { installed: true, signedIn: false, account: '', plan: '' });
    // Not on the PATH, but in ~/.local/bin, where Claude Code's own installer puts it.
    const home = join(root, 'home');
    await mkdir(join(home, '.local'), { recursive: true });
    const { symlink } = await import('node:fs/promises');
    await symlink(join(root, 'bin'), join(home, '.local', 'bin'));
    const [fromHome] = providersFor({ ...env(), PATH: '/nonexistent' }, home);
    assert.equal((await fromHome.detect()).installed, true);
    const [missing] = providersFor({ ...env(), PATH: '/nonexistent' }, join(root, 'nobody'));
    assert.deepEqual(await missing.detect(), { installed: false });
    await assert.rejects(missing.generateProposal(input()), { code: 'toolNotInstalled' });
}));

test('Looking only on a PATH read each time, a tool where its installer puts it is not found, and one named later is', unixOnly, () => withFakes(async ({ env, root }) => {
    // As a driven run looks: in the folders a test names, never where the computer's own tools are installed.
    const home = join(root, 'home');
    await mkdir(join(home, '.local'), { recursive: true });
    const { symlink } = await import('node:fs/promises');
    await symlink(join(root, 'bin'), join(home, '.local', 'bin'));
    let named = '';
    const runner = createVendorToolRunner({ env: () => ({ ...env(), PATH: named }), home, platform: 'linux', installFolders: false });
    const [claude] = createVendorToolProviders({ operationSchema: schema, runner });
    assert.deepEqual(await claude.detect(), { installed: false });
    named = join(root, 'bin');
    assert.equal((await claude.detect()).installed, true);
}));

test('Claude Code runs in print mode with no tools, the schema, the person\'s customisations off, in an empty folder', unixOnly, () => withFakes(async ({ env, root, logged }) => {
    const [claude] = providersFor(env(), root);
    const events = [];
    assert.deepEqual(await claude.generateProposal(input({ onEvent: (event) => events.push(event) })), proposal);
    const { args, stdin, cwd } = await logged();
    assert.equal(args[0], '-p');
    assert.equal(args[args.indexOf('--output-format') + 1], 'stream-json');
    assert.equal(args[args.indexOf('--tools') + 1], '');
    assert.ok(args.includes('--safe-mode'));
    assert.equal(args.includes('--bare'), false, '--bare would drop the sign-in.');
    // A tool's input must be an object, so the choice of shapes sits in `response`.
    assert.deepEqual(JSON.parse(args[args.indexOf('--json-schema') + 1]), { type: 'object', additionalProperties: false, required: ['response'], properties: { response: { anyOf: schema.oneOf } } });
    assert.equal(args.includes('--model'), false, 'The default model is Claude Code\'s own choice.');
    assert.match(stdin, /USER REQUEST:\nAdd a node/);
    assert.match(cwd, /konjugate-assistant-/);
    assert.deepEqual(events.filter((event) => event.type === 'thinking').map((event) => event.text), ['Planning.']);
    assert.equal(events.filter((event) => event.type === 'output').map((event) => event.text).join(''), JSON.stringify(proposal));
    await claude.generateProposal(input({ configuration: { provider: 'claudeCode', model: 'opus' } }));
    const chosen = (await logged()).args;
    assert.equal(chosen[chosen.indexOf('--model') + 1], 'opus');
}));

test('Claude Code is given pictures of pages without text as one stream-JSON message; Copilot and Antigravity read none', unixOnly, () => withFakes(async ({ env, root, logged }) => {
    const [claude, copilot, antigravity] = providersFor(env(), root);
    const picture = { mediaType: 'image/jpeg', data: 'AAAA', document: 2, page: 1, name: 'nameplate.jpg' };
    assert.deepEqual(await claude.generateProposal(input({ pictures: [picture] })), proposal);
    const { args, stdin } = await logged();
    assert.equal(args[args.indexOf('--input-format') + 1], 'stream-json');
    const message = JSON.parse(stdin.trim());
    assert.equal(message.type, 'user');
    assert.match(message.message.content[0].text, /USER REQUEST:\nAdd a node/);
    assert.match(message.message.content[1].text, /^Picture 1: page 1 of document 2/);
    assert.deepEqual(message.message.content[2], { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' } });
    assert.equal(await claude.readsImages(), true);
    assert.equal(await copilot.readsImages(), false);
    assert.equal(await antigravity.readsImages(), false);
}));

test('A Claude Code that is not signed in says how to sign in', unixOnly, () => withFakes(async ({ env, root }) => {
    const [claude] = providersFor(env('signedOut'), root);
    await assert.rejects(claude.generateProposal(input()), (error) => error.code === 'toolNotSignedIn' && /claude auth login/.test(error.message));
    await assert.rejects(claude.testConnection(), { code: 'toolNotSignedIn' });
}));

test('The Copilot CLI gets the prompt on standard input, with no tools and no custom instructions, and its streamed reply is read', unixOnly, () => withFakes(async ({ env, root, logged }) => {
    const [, copilot] = providersFor(env(), root);
    const events = [];
    assert.deepEqual(await copilot.generateProposal(input({ onEvent: (event) => events.push(event) })), proposal);
    const { args, stdin } = await logged();
    assert.equal(args.includes('-p'), false, 'Piped input is ignored when -p is given.');
    for (const flag of ['-s', '--output-format=json', '--available-tools=', '--no-ask-user', '--no-custom-instructions', '--disable-builtin-mcps']) assert.ok(args.includes(flag), flag);
    assert.match(stdin, /Konjugate modelling assistant[\s\S]*USER REQUEST:\nAdd a node/);
    assert.equal(events.filter((event) => event.type === 'output').map((event) => event.text).join(''), JSON.stringify(proposal));
    const [, signedOut] = providersFor(env('signedOut'), root);
    await assert.rejects(signedOut.generateProposal(input()), (error) => error.code === 'toolNotSignedIn' && /copilot login/.test(error.message));
}));

test('Cancelling a vendor tool ends its process', unixOnly, () => withFakes(async ({ bin, root }) => {
    await writeFile(join(bin, 'copilot'), `#!${process.execPath}\nsetInterval(() => {}, 1000);`);
    const [, copilot] = providersFor({ PATH: bin }, root);
    const controller = new AbortController();
    const pending = copilot.generateProposal(input({ signal: controller.signal }));
    setTimeout(() => controller.abort(), 100);
    await assert.rejects(pending, { name: 'AbortError' });
}));

// A runner that records what it is asked to run and answers as told, for the installers and sign-ins.
const recordingRunner = ({ platform = 'linux', code = 0, lines = [], found = '/home/person/.local/bin/copilot' } = {}) => {
    const runs = [];
    return {
        runs, platform, home: '/home/person',
        find: async () => found,
        run: async (command, args, options = {}) => {
            runs.push({ command, args, extraEnv: options.extraEnv ?? {} });
            for (const line of lines) options.onLine?.(line);
            return { code, stdout: '', stderr: code ? 'Error: could not write to the folder' : '' };
        }
    };
};

test('Installing a tool runs its vendor\'s own published installer into the person\'s own folders', async () => {
    const runner = recordingRunner({ lines: ['Installing GitHub Copilot CLI...', '✓ GitHub Copilot CLI installed'] });
    const [claude, copilot] = createVendorToolProviders({ runner, operationSchema: schema });
    const heard = [];
    assert.equal(await copilot.install({ onOutput: (line) => heard.push(line) }), true);
    assert.deepEqual(runner.runs[0], { command: '/bin/bash', args: ['-c', 'curl -fsSL https://gh.io/copilot-install | bash'], extraEnv: { PREFIX: '/home/person/.local' } });
    assert.deepEqual(heard, ['Installing GitHub Copilot CLI...', '✓ GitHub Copilot CLI installed']);
    await claude.install({});
    assert.deepEqual(runner.runs[1].args, ['-c', 'curl -fsSL https://claude.ai/install.sh | bash']);
    const windows = recordingRunner({ platform: 'win32' });
    const [, copilotOnWindows] = createVendorToolProviders({ runner: windows, operationSchema: schema });
    await copilotOnWindows.install({});
    assert.equal(windows.runs[0].command, 'winget');
    assert.ok(windows.runs[0].args.includes('GitHub.Copilot'));
    const failing = recordingRunner({ code: 1 });
    const [, copilotFailing] = createVendorToolProviders({ runner: failing, operationSchema: schema });
    await assert.rejects(copilotFailing.install({}), (error) => error.code === 'installFailed' && /could not write/.test(error.message));
});

test('Signing in with a tool runs the tool\'s own sign-in and passes on what it prints', async () => {
    const runner = recordingRunner({ lines: ['Open https://github.com/login/device and enter ABCD-1234'] });
    const [claude, copilot] = createVendorToolProviders({ runner, operationSchema: schema });
    const heard = [];
    await copilot.signInWithTool({ onOutput: (line) => heard.push(line) });
    assert.deepEqual(runner.runs[0].args, ['login', '--web-flow']);
    assert.deepEqual(heard, ['Open https://github.com/login/device and enter ABCD-1234']);
    await claude.signInWithTool({});
    assert.deepEqual(runner.runs[1].args, ['auth', 'login']);
    const notInstalled = recordingRunner({ found: null });
    const [, missing] = createVendorToolProviders({ runner: notInstalled, operationSchema: schema });
    await assert.rejects(missing.signInWithTool({}), { code: 'toolNotInstalled' });
});

test('Konjugate\'s Claude Code is signed in on its own, in its own folder, apart from the terminal\'s, and signs out and in again there', unixOnly, () => withFakes(async ({ env, root, logged }) => {
    const folder = join(root, 'konjugate', 'claudeCode');
    const [claude] = providersFor(env(), root, folder);
    assert.equal(claude.ownSignIn, true);
    // The terminal's Claude Code is signed in; Konjugate's is not yet, and says who the terminal's is.
    assert.deepEqual(await claude.detect(), { installed: true, signedIn: false, account: '', plan: '', elsewhere: 'person@example.com' });
    await assert.rejects(claude.generateProposal(input()), (error) => error.code === 'toolNotSignedIn' && /Sign in again/.test(error.message));
    await claude.signInWithTool({});
    assert.equal((await logged()).configDirectory, folder, 'The sign-in was not Konjugate\'s own.');
    assert.deepEqual(await claude.detect(), { installed: true, signedIn: true, account: 'person@example.com', plan: 'pro' });
    await claude.generateProposal(input());
    assert.equal((await logged()).configDirectory, folder, 'A request did not run as Konjugate\'s Claude Code.');
    await claude.signOutOfTool();
    assert.equal((await logged()).configDirectory, folder);
    assert.equal((await claude.detect()).signedIn, false);
    // Without a folder of its own, it is the terminal's Claude Code, as before.
    const [terminal] = providersFor(env(), root);
    await terminal.generateProposal(input());
    assert.equal((await logged()).configDirectory, null);
}));

test('Claude accounts each have a folder and a sign-in of their own: a sign-in naming none adds one, a request runs as the account it names, and any account is removed signed out', unixOnly, () => withFakes(async ({ env, root, logged }) => {
    const before = join(root, 'konjugate', 'claudeCode');
    const others = join(root, 'konjugate', 'claudeAccounts');
    const [claude] = providersFor(env(), root, before, others);
    assert.equal(claude.multipleAccounts, true);
    // None yet: not signed in, and a request says to sign in.
    assert.deepEqual((await claude.detect()).accounts, []);
    await assert.rejects(claude.generateProposal(input()), { code: 'toolNotSignedIn' });
    // A sign-in naming no account adds one, in a folder of its own.
    const { account: personal } = await claude.signInWithTool({});
    assert.match(personal, /^[0-9a-f-]{36}$/);
    assert.equal((await logged()).configDirectory, join(others, personal));
    const [work] = providersFor({ ...env(), FAKE_EMAIL: 'me@work.example' }, root, before, others);
    const { account: company } = await work.signInWithTool({});
    const found = await claude.detect();
    assert.deepEqual(found.accounts.map((item) => [item.id, item.signedIn, item.account]), [[personal, true, 'person@example.com'], [company, true, 'me@work.example']]);
    assert.equal(found.signedIn, true);
    // A request runs as the account it names; naming none, as the first kept.
    await claude.generateProposal(input({ configuration: { name: 'Claude', provider: 'claudeCode', model: 'default', toolAccount: company } }));
    assert.equal((await logged()).configDirectory, join(others, company));
    await claude.generateProposal(input({ configuration: { name: 'Claude', provider: 'claudeCode', model: 'default' } }));
    assert.equal((await logged()).configDirectory, join(others, personal));
    await claude.planUsage({ account: company });
    assert.equal((await logged()).configDirectory, join(others, company));
    // Signed in again, the same account keeps its folder.
    await claude.signInWithTool({ account: company });
    assert.equal((await logged()).configDirectory, join(others, company));
    // The account kept from before there could be several is listed while its folder is there, first.
    await claude.signOutOfTool({ account: personal }).catch(() => null);
    const { mkdir: makeFolder } = await import('node:fs/promises');
    await makeFolder(before, { recursive: true });
    assert.equal((await claude.detect()).accounts[0].id, 'default');
    // Removed: signed out first, then forgotten; any account can be.
    await claude.removeAccount({ account: company });
    assert.deepEqual((await logged()).args, ['auth', 'logout']);
    await claude.removeAccount({ account: 'default' });
    assert.deepEqual((await claude.detect()).accounts.map((item) => item.id), [personal]);
    await assert.rejects(claude.generateProposal(input({ configuration: { name: 'Gone', provider: 'claudeCode', model: 'default', toolAccount: company } })), { code: 'toolAccountNotFound' });
    await assert.rejects(claude.signInWithTool({ account: '../elsewhere' }), { code: 'toolAccountNotFound' });
}));

test('Claude Code\'s first line says which model its alias became, and that is told', unixOnly, () => withFakes(async ({ env, root }) => {
    const [claude] = providersFor(env(), root);
    const models = [];
    await claude.generateProposal(input({ configuration: { provider: 'claudeCode', model: 'opus' }, onEvent: (event) => { if (event.type === 'model') models.push(event.id); } }));
    assert.deepEqual(models, ['claude-opus-5-5']);
}));

test('What each of Claude Code\'s model names stands for is read from free /usage runs, one for each name, as the account named', unixOnly, () => withFakes(async ({ env, root, logged }) => {
    const [claude] = providersFor(env(), root, join(root, 'konjugate', 'claudeCode'));
    assert.deepEqual(await claude.resolveModels({}), { default: 'claude-sonnet-5-5', fable: 'claude-fable-5-2', opus: 'claude-opus-5-5', sonnet: 'claude-sonnet-5-5', haiku: 'claude-haiku-5-5' });
    const { args, configDirectory } = await logged();
    assert.deepEqual(args.slice(0, 5), ['-p', '/usage', '--output-format', 'stream-json', '--verbose']);
    assert.equal(configDirectory, join(root, 'konjugate', 'claudeCode'));
}));

test('A Claude plan\'s limit reached is said plainly, with when it resets', unixOnly, () => withFakes(async ({ env, root }) => {
    const [claude] = providersFor({ ...env(), FAKE_MODE: 'limit' }, root);
    await assert.rejects(claude.generateProposal(input()), (error) => error.code === 'planLimitReached' && /resets 3pm/.test(error.message));
}));

test('GitHub Copilot accounts each have a COPILOT_HOME, are listed by the login it names, run as the account named, and the same login is not kept twice', unixOnly, () => withFakes(async ({ env, root, logged }) => {
    const folder = join(root, 'konjugate', 'copilotAccounts');
    const [, copilot] = providersFor({ ...env(), FAKE_GITHUB_LOGIN: 'octocat' }, root, null, null, folder);
    assert.equal(copilot.multipleAccounts, true);
    assert.match(copilot.removalNote, /revoke it in your GitHub settings/);
    // None yet: the terminal's Copilot CLI answers, as before.
    assert.deepEqual(await copilot.detect(), { installed: true, signedIn: null, accounts: [] });
    await copilot.generateProposal(input());
    assert.equal((await logged()).copilotHome, null);
    const { account: first } = await copilot.signInWithTool({});
    assert.equal((await logged()).copilotHome, join(folder, first));
    const [, other] = providersFor({ ...env(), FAKE_GITHUB_LOGIN: 'hubot' }, root, null, null, folder);
    const { account: second } = await other.signInWithTool({});
    assert.deepEqual((await copilot.detect()).accounts.map((item) => [item.id, item.account]), [[first, 'octocat'], [second, 'hubot']]);
    await copilot.generateProposal(input({ configuration: { name: 'Copilot', provider: 'copilotCli', model: 'default', toolAccount: second } }));
    assert.equal((await logged()).copilotHome, join(folder, second));
    await copilot.generateProposal(input());
    assert.equal((await logged()).copilotHome, join(folder, first), 'With none named, the first account did not answer.');
    // The same login again is refused, and its folder not kept; nor is a sign-in that names no login.
    await assert.rejects(copilot.signInWithTool({}), { code: 'toolAccountAlreadyKept' });
    const [, nameless] = providersFor({ ...env(), FAKE_GITHUB_LOGIN: '' }, root, null, null, folder);
    await assert.rejects(nameless.signInWithTool({}), { code: 'toolSignInFailed' });
    assert.equal((await copilot.detect()).accounts.length, 2);
    // Removed: forgotten here (the CLI cannot sign out).
    await copilot.removeAccount({ account: second });
    assert.deepEqual((await copilot.detect()).accounts.map((item) => item.account), ['octocat']);
    await assert.rejects(copilot.generateProposal(input({ configuration: { name: 'Copilot', provider: 'copilotCli', model: 'default', toolAccount: second } })), { code: 'toolAccountNotFound' });
}));

test('A new Claude account whose sign-in does not finish is not kept', unixOnly, () => withFakes(async ({ env, root }) => {
    const others = join(root, 'konjugate', 'claudeAccounts');
    const [claude] = providersFor({ ...env(), FAKE_LOGIN: 'fail' }, root, join(root, 'konjugate', 'claudeCode'), others);
    await assert.rejects(claude.signInWithTool({}), { code: 'toolSignInFailed' });
    assert.deepEqual((await claude.detect()).accounts, []);
}));

test('The plan\'s session and weekly limits come from Claude Code\'s own /usage, which asks the model nothing', unixOnly, () => withFakes(async ({ env, root, logged }) => {
    const folder = join(root, 'claudeCode');
    const [claude] = providersFor(env(), root, folder);
    assert.deepEqual(await claude.planUsage(), { windows: [
        { kind: 'session', label: 'Session (5 h)', percent: 16, resets: 'Nov 28 at 11:50pm (Asia/Calcutta)' },
        { kind: 'week', label: 'Week', percent: 59, resets: 'Dec 2 at 3:30am (Asia/Calcutta)' }
    ] });
    const { args, configDirectory, cwd } = await logged();
    assert.deepEqual(args, ['-p', '/usage', '--output-format', 'json']);
    assert.equal(configDirectory, folder);
    assert.match(cwd, /konjugate-assistant-/);
}));

test('Reading the plan\'s limits keeps each limit it recognises, with a model-specific week named, and nothing else', () => {
    assert.deepEqual(parsePlanUsage('Current session: 100% used\nCurrent week (Sonnet only): 7.5% used · resets Dec 2 at 3:30am\nSomething else: 3% used'), { windows: [
        { kind: 'session', label: 'Session (5 h)', percent: 100, resets: '' },
        { kind: 'week', label: 'Week, Sonnet only', percent: 7.5, resets: 'Dec 2 at 3:30am' }
    ] });
    assert.equal(parsePlanUsage('You are using an API key.'), null);
    assert.equal(parsePlanUsage(undefined), null);
});

test('The Antigravity CLI runs headless with the prompt on standard input, the schema as a file, strict settings and the sandbox, in an empty folder', unixOnly, () => withFakes(async ({ env, root, logged }) => {
    const [, , agy] = providersFor(env(), root);
    const events = [];
    assert.deepEqual(await agy.generateProposal(input({ onEvent: (event) => events.push(event) })), proposal);
    const { args, stdin, cwd, schema: given } = await logged();
    assert.equal(args.includes('-p'), false, 'A prompt given with -p is dropped when the input is stream-JSON.');
    assert.equal(args[args.indexOf('--input-format') + 1], 'stream-json');
    assert.equal(args[args.indexOf('--output-format') + 1], 'stream-json');
    assert.equal(args.includes('--mode'), false, 'Plan mode has no effect with slash commands off (agy 1.5.22 says so), and strict refuses every action anyway.');
    for (const flag of ['--sandbox', '--disable-slash-commands']) assert.ok(args.includes(flag), flag);
    assert.deepEqual(JSON.parse(args[args.indexOf('--settings') + 1]), { toolPermission: 'strict', permissions: { allow: [] }, enableTerminalSandbox: true });
    assert.equal(args.some((arg) => arg.startsWith('--model')), false, 'The default model is Antigravity\'s own choice.');
    assert.match(args[args.indexOf('--json-schema') + 1], /konjugate-assistant-.*proposal\.schema\.json$/);
    assert.deepEqual(JSON.parse(given), { type: 'object', additionalProperties: false, required: ['response'], properties: { response: { anyOf: schema.oneOf } } });
    assert.match(cwd, /konjugate-assistant-/);
    // One line of stream-JSON: the instructions with the schema (agy only checks the final answer against it), then the request.
    assert.equal(stdin.split('\n').filter(Boolean).length, 1);
    const message = JSON.parse(stdin);
    assert.equal(message.event, 'user');
    assert.match(message.message.content, /^You are the Konjugate modelling assistant[\s\S]*USER REQUEST:\nAdd a node/);
    assert.match(message.message.content, /OPERATION SCHEMA:[\s\S]*every such action is refused[\s\S]*MODEL CONTEXT:/, 'The schema is in the prompt, and the agent is told before the request that no action runs.');
    assert.match(message.message.content, /only key is "response"[\s\S]*not a string holding JSON/, 'The answer is one object under `response`, as an object (a real run once sent it as a string, wrapped twice).');
    assert.equal(events.filter((event) => event.type === 'output').map((event) => event.text).join(''), JSON.stringify(proposal));
    assert.deepEqual(events.find((event) => event.type === 'model'), { type: 'model', id: 'gemini-4-neon-high' });
    assert.deepEqual(events.find((event) => event.type === 'usage').usage, { inputTokens: 1200, cachedInputTokens: 800, outputTokens: 400, costUsd: 0, premiumRequests: 0 });
    await agy.generateProposal(input({ configuration: { provider: 'antigravityCli', model: 'gemini-4-hydrogen-medium' } }));
    assert.ok((await logged()).args.includes('--model=gemini-4-hydrogen-medium'), 'The model goes as one argument, so it cannot be read as a flag.');
    await assert.rejects(agy.generateProposal(input({ configuration: { provider: 'antigravityCli', model: '--dangerously-skip-permissions' } })), { code: 'invalidModel' });
    await agy.generateProposal(input({ configuration: { provider: 'antigravityCli', model: 'Orchestrator (Neon)' } }));
    assert.ok((await logged()).args.includes('--model=Orchestrator (Neon)'));
    // Words in a tool's output (which the model's actions could fill) are not taken for the CLI's own sign-in or quota messages.
    const [, , toolText] = providersFor(env('toolSaysSignedOut'), root);
    assert.deepEqual(await toolText.generateProposal(input()), proposal);
}));

test('The Antigravity CLI\'s failures are said plainly: not installed, not signed in, quota used up, a refusal, a run that would act unasked', unixOnly, () => withFakes(async ({ env, root }) => {
    const agyIn = (mode) => providersFor(env(mode), root)[2];
    await assert.rejects(agyIn('signedOut').generateProposal(input()), (error) => error.code === 'toolNotSignedIn' && /terminal/.test(error.message));
    await assert.rejects(agyIn('limit').generateProposal(input()), (error) => error.code === 'planLimitReached' && /quota/.test(error.message));
    await assert.rejects(agyIn('error').generateProposal(input()), (error) => error.code === 'providerHttpError' && /not recognized as a known model/.test(error.message));
    // Only a run that says it asks before every action is read; one that says anything else, or answers first, is stopped.
    await assert.rejects(agyIn('unsafe').generateProposal(input()), (error) => error.code === 'toolUnsafe' && /request-review/.test(error.message));
    await assert.rejects(agyIn('noInit').generateProposal(input()), (error) => error.code === 'toolUnsafe' && /before saying how it runs/.test(error.message));
    // A refused action ends the run with nothing: said as no answer (which the assistant asks for once more), naming the tool.
    await assert.rejects(agyIn('denied').generateProposal(input()), (error) => error.code === 'emptyProviderOutput' && /write_to_file/.test(error.message));
    const [, , missing] = providersFor({ ...env(), PATH: '/nonexistent' }, join(root, 'nobody'));
    assert.deepEqual(await missing.detect(), { installed: false });
    await assert.rejects(missing.generateProposal(input()), { code: 'toolNotInstalled' });
}));

test('The Antigravity CLI\'s models are what `agy models` lists, after its default, and are kept for the next start', unixOnly, () => withFakes(async ({ env, root }) => {
    const kept = join(root, 'antigravityModels.json');
    const [, , agy] = providersFor(env(), root, null, null, null, kept);
    assert.deepEqual(agy.knownModels(), [{ id: 'default', name: 'Antigravity’s default' }]);
    assert.deepEqual(await agy.detect(), { installed: true, signedIn: null });
    const listed = [{ id: 'default', name: 'Antigravity’s default' }, { id: 'gemini-4-neon-high', name: 'Gemini 4 Neon (High)' }, { id: 'gemini-4-hydrogen-medium', name: 'Gemini 4 Hydrogen (Medium)' }];
    assert.deepEqual(agy.knownModels(), listed);
    assert.deepEqual(await agy.listModels(), listed);
    assert.equal(agy.suggestModel(), 'default');
    const [, , later] = providersFor(env(), root, null, null, null, kept);
    assert.deepEqual(later.knownModels(), listed, 'The list is there before the tool is asked again.');
    const [, , signedOut] = providersFor(env('signedOut'), root);
    assert.deepEqual(await signedOut.detect(), { installed: true, signedIn: false });
    // Two asks at once share one `agy models`.
    const counted = `${env().FAKE_LOG}.models`;
    await rm(counted, { force: true });
    const [, , busy] = providersFor(env('slowModels'), root);
    await Promise.all([busy.detect(), busy.detect(), busy.listModels()]);
    assert.equal((await readFile(counted, 'utf8')).trim().split('\n').length, 1);
    await assert.rejects(signedOut.testConnection(), { code: 'toolNotSignedIn' });
    assert.deepEqual(parseAntigravityModels('MODEL   NAME\ngemini-3.8-flash-medium   Gemini 3.8 Flash (Medium)\nnot a model line\n'), [{ id: 'gemini-3.8-flash-medium', name: 'Gemini 3.8 Flash (Medium)' }]);
}));

test('The Antigravity CLI\'s models are read from what agy 1.5.22 really prints', () => {
    // `agy models`, signed in, 2 December 2026 (scripts/checkAntigravity.mjs); "Fetching available models..." went to stderr.
    const printed = 'gemini-4-hydrogen-high\tGemini 4 Hydrogen (High)\ngemini-4-hydrogen-xhigh\tGemini 4 Hydrogen (XHigh)\ngemini-4-hydrogen-medium\tGemini 4 Hydrogen (Medium)\ngemini-4-hydrogen-low\tGemini 4 Hydrogen (Low)\n';
    assert.deepEqual(parseAntigravityModels(printed), [
        { id: 'gemini-4-hydrogen-high', name: 'Gemini 4 Hydrogen (High)' },
        { id: 'gemini-4-hydrogen-xhigh', name: 'Gemini 4 Hydrogen (XHigh)' },
        { id: 'gemini-4-hydrogen-medium', name: 'Gemini 4 Hydrogen (Medium)' },
        { id: 'gemini-4-hydrogen-low', name: 'Gemini 4 Hydrogen (Low)' }
    ]);
});

// A spawn that records what it was asked to start and starts nothing.
function recordingSpawn() {
    const started = [];
    const spawn = (command, args, options) => {
        started.push({ command, args, options });
        const child = new EventEmitter();
        child.unref = () => {};
        setImmediate(() => child.emit('spawn'));
        return child;
    };
    return { started, spawn };
}

// A spawn whose program writes nothing and exits at once, recording what was started.
function exitingSpawn() {
    const started = [];
    const spawn = (command, args, options) => {
        started.push({ command, args, options });
        const child = new EventEmitter();
        const stream = () => Object.assign(new EventEmitter(), { setEncoding() {} });
        child.stdout = stream();
        child.stderr = stream();
        child.stdin = Object.assign(new EventEmitter(), { end() {} });
        child.kill = () => {};
        setImmediate(() => child.emit('close', 0));
        return child;
    };
    return { started, spawn };
}

test('On Windows an npm launcher\'s script is run with Node and no shell, so cmd.exe neither rewrites nor cuts the long arguments', async () => {
    const shim = '@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*\r\n';
    assert.equal(npmShimScript(shim), 'node_modules\\@anthropic-ai\\claude-code\\cli.js');
    assert.equal(npmShimScript('@echo off\r\n"C:\\Tools\\other.exe" %*'), null);
    const long = ['--system-prompt', `${'Say "100%" ^ & | < > '.repeat(800)}`];
    // Node beside the launcher, and Node from the PATH where there is none.
    for (const [nodeThere, node] of [[true, join('C:/npm', 'node.exe')], [false, 'node']]) {
        const recorded = exitingSpawn();
        const runner = createVendorToolRunner({ spawn: recorded.spawn, platform: 'win32', env: {}, readText: () => shim, exists: () => nodeThere });
        await runner.run('C:/npm/claude.cmd', long);
        const [started] = recorded.started;
        assert.equal(started.command, node);
        assert.deepEqual(started.args, [join('C:/npm', 'node_modules\\@anthropic-ai\\claude-code\\cli.js'), ...long], 'The arguments go to the script unchanged.');
        assert.equal(started.options.shell, false);
    }
    // Any other .cmd still needs cmd.exe; an .exe and other platforms never use a shell.
    const other = exitingSpawn();
    await createVendorToolRunner({ spawn: other.spawn, platform: 'win32', env: {}, readText: () => '@echo off\r\nrun.exe %*' }).run('C:/tools/tool.cmd', ['a']);
    await createVendorToolRunner({ spawn: other.spawn, platform: 'win32', env: {}, readText: () => { throw new Error('unreadable'); } }).run('C:/tools/tool.cmd', ['a']);
    await createVendorToolRunner({ spawn: other.spawn, platform: 'win32', env: {} }).run('C:/tools/claude.exe', ['a']);
    await createVendorToolRunner({ spawn: other.spawn, platform: 'linux', env: {} }).run('/usr/bin/claude', ['a']);
    assert.deepEqual(other.started.map((item) => [item.command, item.options.shell]), [['C:/tools/tool.cmd', true], ['C:/tools/tool.cmd', true], ['C:/tools/claude.exe', false], ['/usr/bin/claude', false]]);
});

test('Signing in to the Antigravity CLI opens it in a terminal window of the person\'s own', unixOnly, async () => {
    const root = await mkdtemp(join(tmpdir(), 'konjugate-terminal-'));
    try {
        // A Mac: a .command file that runs the tool in the folder, opened in the person's terminal app.
        const mac = recordingSpawn();
        await createVendorToolRunner({ spawn: mac.spawn, platform: 'darwin', home: root, env: {} }).openTerminal('/Users/a b/.local/bin/agy', { cwd: root, title: 'Sign in to the Antigravity CLI' });
        assert.equal(mac.started[0].command, '/usr/bin/open');
        assert.match(mac.started[0].args[0], /Sign in to the Antigravity CLI\.command$/);
        assert.equal(await readFile(mac.started[0].args[0], 'utf8'), `#!/bin/sh\ncd '${root}' && exec '/Users/a b/.local/bin/agy'\n`);
        assert.equal(mac.started[0].options.detached, true);
        // Windows: the tool itself, detached, which gives it a console window of its own; no command line for cmd.exe to expand.
        const windows = recordingSpawn();
        const windowsRunner = createVendorToolRunner({ spawn: windows.spawn, platform: 'win32', home: root, env: { ComSpec: 'C:\\Windows\\system32\\cmd.exe' } });
        await windowsRunner.openTerminal('C:\\Users\\%USERNAME%\\AppData\\Local\\agy\\bin\\agy.exe', { cwd: 'C:\\Temp\\k' });
        assert.deepEqual([windows.started[0].command, windows.started[0].args], ['C:\\Users\\%USERNAME%\\AppData\\Local\\agy\\bin\\agy.exe', []]);
        assert.equal(windows.started[0].options.detached, true);
        assert.equal(windows.started[0].options.cwd, 'C:\\Temp\\k');
        await assert.rejects(windowsRunner.openTerminal('C:\\Users\\100%\\agy.cmd', { cwd: 'C:\\Temp\\k' }), { code: 'terminalUnavailable' });
        // Linux: the first terminal the desktop has.
        const bin = join(root, 'bin');
        await mkdir(bin);
        await writeFile(join(bin, 'konsole'), '#!/bin/sh\n');
        await chmod(join(bin, 'konsole'), 0o755);
        const linux = recordingSpawn();
        await createVendorToolRunner({ spawn: linux.spawn, platform: 'linux', home: root, env: { PATH: bin } }).openTerminal('/home/a/.local/bin/agy', { cwd: root });
        assert.deepEqual([linux.started[0].command, ...linux.started[0].args], [join(bin, 'konsole'), '-e', '/home/a/.local/bin/agy']);
        await assert.rejects(createVendorToolRunner({ spawn: linux.spawn, platform: 'linux', home: join(root, 'nobody'), env: { PATH: '/nonexistent' } }).openTerminal('/x/agy', { cwd: root }), { code: 'terminalUnavailable' });
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test('Sign in for the Antigravity CLI says it opened a terminal, and Google\'s installer is the one offered', unixOnly, () => withFakes(async ({ env, root }) => {
    const opened = [];
    const runner = createVendorToolRunner({ env: env(), home: root, platform: 'linux' });
    const agy = createVendorToolProviders({ operationSchema: schema, runner: { ...runner, openTerminal: async (path, options) => { opened.push({ path, options }); return true; } } })[2];
    const lines = [];
    assert.deepEqual(await agy.signInWithTool({ onOutput: (line) => lines.push(line) }), { account: null, inTerminal: true });
    assert.match(opened[0].path, /bin\/agy$/);
    assert.match(opened[0].options.cwd, /konjugate-antigravity-sign-in$/, 'One folder, used again each time.');
    await agy.signInWithTool();
    assert.equal(opened[1].options.cwd, opened[0].options.cwd);
    // The app's own folder when it gives one, rather than the temporary folder every account on a Linux computer shares.
    const own = join(root, 'userData', 'antigravitySignIn');
    const agyInApp = createVendorToolProviders({ operationSchema: schema, antigravitySignInFolder: own, runner: { ...runner, openTerminal: async (path, options) => { opened.push({ path, options }); return true; } } })[2];
    await agyInApp.signInWithTool();
    assert.equal(opened[2].options.cwd, own);
    assert.match(lines.join('\n'), /terminal window/);
    assert.equal(agy.terminalSignIn, true);
    assert.deepEqual(agy.installer('darwin'), { command: '/bin/bash', args: ['-c', 'curl -fsSL https://antigravity.google/cli/install.sh | bash'], source: 'https://antigravity.google/cli/install.sh' });
    assert.equal(agy.installer('win32').source, 'https://antigravity.google/cli/install.ps1');
}));

test('Claude and Gemini through their tools are named in the person\'s language, their models\' own names kept', async () => {
    const { loadCatalog, setLanguage } = await import('../src/i18n.mjs');
    // Made once, before the language is chosen, as the main process makes them: what they say follows the language chosen after.
    const { claudeCode, antigravityCli, copilotCli } = Object.fromEntries(createVendorToolProviders({ operationSchema: schema }).map((provider) => [provider.id, provider]));
    assert.deepEqual([claudeCode.name, claudeCode.shortName, claudeCode.through], ['Claude (through Claude Code)', 'Claude', 'through Claude Code']);
    assert.deepEqual([antigravityCli.name, antigravityCli.shortName, antigravityCli.through], ['Gemini (through Google\'s Antigravity CLI)', 'Gemini', 'through Google\'s Antigravity CLI']);
    try {
        setLanguage('de', (await loadCatalog('de')).messages);
        assert.deepEqual([claudeCode.name, claudeCode.shortName, claudeCode.through], ['Claude (über Claude Code)', 'Claude', 'über Claude Code']);
        assert.equal(antigravityCli.name, 'Gemini (über Googles Antigravity CLI)');
        assert.equal(copilotCli.removalNote, 'GitHub behält die Anmeldung auf diesem Computer, bis Sie sie in Ihren GitHub-Einstellungen unter „Applications“ widerrufen.');
        assert.equal(typeof claudeCode.generateProposal, 'function');
    } finally {
        setLanguage('en');
    }
});
