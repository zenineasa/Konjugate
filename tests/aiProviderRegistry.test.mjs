/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import test from 'node:test';
import { createAIProviderRegistry } from '../src/aiProviderRegistry.mjs';

test('provider registry dispatches generation without exposing provider details to callers', async () => {
    const provider = {
        id: 'testProvider', name: 'Test provider',
        generateProposal: async ({ request, credential }) => ({
            proposalVersion: 1, summary: `${request}:${credential === 'secret'}`,
            operations: [{ kind: 'addNode', ref: 'testNode', name: 'Test node' }]
        })
    };
    const registry = createAIProviderRegistry([provider]);
    const result = await registry.generate({
        configuration: { provider: 'testProvider' }, credential: 'secret', context: { nodes: [] }, request: 'Build it'
    });
    assert.equal(result.summary, 'Build it:true');
    assert.deepEqual(registry.descriptors().find((item) => item.id === 'testProvider'), {
        id: 'testProvider', name: 'Test provider', defaultEndpoint: '', defaultTimeoutSeconds: 60,
        credentialRequired: false, locality: 'local', reasoningSetting: false, signIn: false, signInOnly: false, signInDescription: '', keyPage: '', keyPageLabel: '', vendorTool: '', confidentialNote: '', models: null
    });
});

test('provider registry rejects malformed provider output', async () => {
    let calls = 0;
    const registry = createAIProviderRegistry([{ id: 'broken', name: 'Broken', generateProposal: async () => {
        calls += 1;
        return { text: 'not operations' };
    } }]);
    await assert.rejects(() => registry.generate({
        configuration: { provider: 'broken' }, context: { nodes: [] }, request: 'Build it'
    }), /proposalVersion/);
    assert.equal(calls, 3);
});

test('provider registry returns validation feedback for automatic proposal repair', async () => {
    const requests = [];
    const registry = createAIProviderRegistry([{
        id: 'repairable', name: 'Repairable', generateProposal: async (request) => {
            requests.push(request);
            if (!request.repair) return { proposalVersion: 2, operations: [] };
            return {
                proposalVersion: 1,
                operations: [{ kind: 'addNode', ref: 'repairedNode', name: 'Repaired node' }]
            };
        }
    }]);
    const proposal = await registry.generate({
        configuration: { provider: 'repairable' }, context: { nodes: [] }, request: 'Build it'
    });
    assert.equal(proposal.proposalVersion, 1);
    assert.equal(requests.length, 2);
    assert.match(requests[1].repair.error, /proposalVersion must be 1/);
    assert.equal(requests[1].repair.proposal.proposalVersion, 2);
});

test('provider registry retries malformed provider output before reporting it', async () => {
    const requests = [];
    const registry = createAIProviderRegistry([{
        id: 'malformedOnce', name: 'Malformed once', generateProposal: async (request) => {
            requests.push(request);
            if (!request.repair) throw Object.assign(new Error('Malformed proposal JSON.'), { code: 'invalidProposalJson' });
            return {
                proposalVersion: 1,
                operations: [{ kind: 'addNode', ref: 'recoveredNode', name: 'Recovered node' }]
            };
        }
    }]);
    const proposal = await registry.generate({
        configuration: { provider: 'malformedOnce' }, context: { nodes: [] }, request: 'Build it'
    });
    assert.equal(proposal.operations[0].ref, 'recoveredNode');
    assert.equal(requests.length, 2);
    assert.equal(requests[1].repair.proposal, null);
});

test('provider registry redacts credentials from provider errors', async () => {
    const registry = createAIProviderRegistry([{
        id: 'leaky', name: 'Leaky', generateProposal: async ({ credential }) => { throw new Error(`Rejected ${credential}`); }
    }]);
    await assert.rejects(() => registry.generate({
        configuration: { provider: 'leaky' }, credential: 'top-secret', context: { nodes: [] }, request: 'Build it'
    }), (error) => error.message === 'Rejected [redacted]');
});

test('provider registry rejects unknown providers', async () => {
    const registry = createAIProviderRegistry([]);
    await assert.rejects(() => registry.generate({
        configuration: { provider: 'missing' }, context: { nodes: [] }, request: 'Build it'
    }), /unavailable/);
});

test('provider registry returns a clarification response directly, bypassing repair', async () => {
    let calls = 0;
    const registry = createAIProviderRegistry([{
        id: 'asksQuestions', name: 'Asks questions', generateProposal: async () => {
            calls += 1;
            return { responseKind: 'clarification', question: 'Which node?', suggestions: ['A', 'B'] };
        }
    }]);
    const response = await registry.generate({
        configuration: { provider: 'asksQuestions' }, context: { nodes: [] }, request: 'Set the temperature.'
    });
    assert.deepEqual(response, { responseKind: 'clarification', question: 'Which node?', suggestions: ['A', 'B'] });
    assert.equal(calls, 1);
});

test('provider registry rejects a malformed clarification response', async () => {
    const registry = createAIProviderRegistry([{
        id: 'badClarification', name: 'Bad clarification',
        generateProposal: async () => ({ responseKind: 'clarification' })
    }]);
    await assert.rejects(() => registry.generate({
        configuration: { provider: 'badClarification' }, context: { nodes: [] }, request: 'Build it'
    }), /requires a question/);
});

test('provider registry forwards conversation history to the provider', async () => {
    let receivedHistory;
    const registry = createAIProviderRegistry([{
        id: 'historyAware', name: 'History aware', generateProposal: async ({ history }) => {
            receivedHistory = history;
            return { proposalVersion: 1, operations: [{ kind: 'addNode', ref: 'testNode', name: 'Test node' }] };
        }
    }]);
    const history = [{ request: 'Earlier request', outcome: 'Applied something.' }];
    await registry.generate({
        configuration: { provider: 'historyAware' }, context: { nodes: [] }, request: 'Build it', history
    });
    assert.deepEqual(receivedHistory, history);
});

test('provider registry publishes progress: each attempt, the model\'s reasoning and output, validation and why it repaired', async () => {
    const snapshots = [];
    const registry = createAIProviderRegistry([{
        id: 'streaming', name: 'Streaming', generateProposal: async ({ repair, onEvent }) => {
            onEvent({ type: 'thinking', text: 'Considering' });
            onEvent({ type: 'output', text: '{"a":' });
            onEvent({ type: 'activity' });
            if (!repair) return { proposalVersion: 2, operations: [] };
            return { proposalVersion: 1, operations: [{ kind: 'addNode', ref: 'fixedNode', name: 'Fixed node' }] };
        }
    }]);
    await registry.generate({
        configuration: { provider: 'streaming' }, context: { nodes: [] }, request: 'Build it', onProgress: (progress) => snapshots.push(progress)
    });
    assert.deepEqual([...new Set(snapshots.map((progress) => progress.attempt))], [1, 2]);
    assert.ok(snapshots.every((progress) => progress.attempts === 3));
    assert.equal(snapshots[0].phase, 'sending');
    const firstValidation = snapshots.find((progress) => progress.phase === 'validating');
    assert.equal(firstValidation.attempt, 1);
    assert.equal(firstValidation.thinking, 'Considering');
    assert.equal(firstValidation.outputCharacters, 5);
    const secondAttempt = snapshots.find((progress) => progress.attempt === 2);
    assert.equal(secondAttempt.thinking, '');
    assert.equal(secondAttempt.outputCharacters, 0);
    assert.match(secondAttempt.repairReason, /proposalVersion/);
});

test('provider registry keeps progress text bounded and redacts the credential from repair reasons', async () => {
    const snapshots = [];
    const registry = createAIProviderRegistry([{
        id: 'chatty', name: 'Chatty', generateProposal: async ({ onEvent }) => {
            for (let index = 0; index < 100; index += 1) onEvent({ type: 'thinking', text: 'x'.repeat(1000) });
            const error = new Error('Bad output containing secret-key');
            error.code = 'invalidProposalJson';
            throw error;
        }
    }]);
    await assert.rejects(() => registry.generate({
        configuration: { provider: 'chatty' }, credential: 'secret-key', context: { nodes: [] }, request: 'x', onProgress: (progress) => snapshots.push(progress)
    }));
    assert.ok(snapshots.every((progress) => progress.thinking.length <= 8000));
    assert.ok(snapshots.some((progress) => progress.repairReason.includes('[redacted]')));
    assert.ok(!snapshots.some((progress) => progress.repairReason.includes('secret-key')));
});

test('provider registry does not retry transport trouble, but does retry output the model got wrong', async () => {
    const attempts = { transport: 0, empty: 0 };
    const failing = (counter, code) => createAIProviderRegistry([{
        id: 'flaky', name: 'Flaky', generateProposal: async () => {
            attempts[counter] += 1;
            throw Object.assign(new Error(`failed with ${code}`), { code });
        }
    }]);
    const run = (registry) => registry.generate({ configuration: { provider: 'flaky' }, context: { nodes: [] }, request: 'Build it' });
    await assert.rejects(() => run(failing('transport', 'invalidProviderResponse')), /invalidProviderResponse/);
    assert.equal(attempts.transport, 1, 'a gateway error page is not retried');
    await assert.rejects(() => run(failing('empty', 'emptyProviderOutput')), /emptyProviderOutput/);
    assert.equal(attempts.empty, 3, 'an empty reply is retried like malformed JSON');
});

test('The registry says which providers can be signed in to, and passes a sign-in through', async () => {
    const { createAIProviderRegistry } = await import('../src/aiProviderRegistry.mjs');
    const registry = createAIProviderRegistry([
        { id: 'keyOnly', name: 'Key only', generateProposal: async () => ({}) },
        { id: 'withSignIn', name: 'With sign-in', signInDescription: 'Sign in here', keyPage: 'https://example.com/keys', generateProposal: async () => ({}),
            signIn: async ({ openExternal }) => { await openExternal('https://example.com/auth'); return { credential: 'key-1' }; },
            suggestModel: (models) => models.at(-1).id }
    ]);
    const [keyOnly, withSignIn] = registry.descriptors();
    assert.equal(keyOnly.signIn, false);
    assert.deepEqual({ signIn: withSignIn.signIn, signInDescription: withSignIn.signInDescription, keyPage: withSignIn.keyPage },
        { signIn: true, signInDescription: 'Sign in here', keyPage: 'https://example.com/keys' });
    const opened = [];
    assert.deepEqual(await registry.signIn({ provider: 'withSignIn', openExternal: async (url) => opened.push(url) }), { credential: 'key-1' });
    assert.deepEqual(opened, ['https://example.com/auth']);
    await assert.rejects(registry.signIn({ provider: 'keyOnly', openExternal: async () => {} }), { code: 'signInUnavailable' });
    assert.equal(registry.suggestModel('withSignIn', [{ id: 'a' }, { id: 'b' }]), 'b');
    assert.equal(registry.suggestModel('keyOnly', [{ id: 'a' }, { id: 'b' }]), 'a');
});

test('A sign-in is given the installation\'s host id and the earlier credential, and signing out reaches only a provider that can', async () => {
    const { createAIProviderRegistry } = await import('../src/aiProviderRegistry.mjs');
    let given;
    const signedOut = [];
    const registry = createAIProviderRegistry([
        { id: 'withSignOut', name: 'A', generateProposal: async () => ({}), signIn: async (input) => { given = input; return { credential: 'c', account: 'a@example.com' }; }, signOut: async ({ credential }) => { signedOut.push(credential); return true; } },
        { id: 'plain', name: 'B', generateProposal: async () => ({}) }
    ]);
    assert.deepEqual(await registry.signIn({ provider: 'withSignOut', openExternal: async () => {}, hostId: 'urn:uuid:h', previous: 'old' }), { credential: 'c', account: 'a@example.com' });
    assert.deepEqual({ hostId: given.hostId, previous: given.previous }, { hostId: 'urn:uuid:h', previous: 'old' });
    assert.equal(await registry.signOut({ provider: 'withSignOut', credential: 'c' }), true);
    assert.equal(await registry.signOut({ provider: 'plain', credential: 'c' }), false);
    assert.deepEqual(signedOut, ['c']);
});

test('The registry reports what each vendor tool finds, and a tool that cannot be asked as not installed', async () => {
    const { createAIProviderRegistry } = await import('../src/aiProviderRegistry.mjs');
    const registry = createAIProviderRegistry([
        { id: 'keyOnly', name: 'Key', generateProposal: async () => ({}) },
        { id: 'toolA', name: 'Tool A', vendorTool: 'a', generateProposal: async () => ({}), detect: async () => ({ installed: true, signedIn: true, account: 'a@example.com', plan: 'pro' }) },
        { id: 'toolB', name: 'Tool B', vendorTool: 'b', generateProposal: async () => ({}), detect: async () => { throw new Error('broken'); } }
    ]);
    assert.deepEqual(await registry.detectTools(), [
        { provider: 'toolA', name: 'Tool A', account: 'a@example.com', plan: 'pro', signedIn: true, description: '', installable: false, ownSignIn: false, terminalSignIn: false, multipleAccounts: false, removalNote: '', signOutable: false, planUsage: false, installed: true },
        { provider: 'toolB', name: 'Tool B', account: '', plan: '', signedIn: null, description: '', installable: false, ownSignIn: false, terminalSignIn: false, multipleAccounts: false, removalNote: '', signOutable: false, planUsage: false, installed: false }
    ]);
    assert.equal(registry.descriptors().find((descriptor) => descriptor.id === 'toolA').vendorTool, 'a');
});

test('Installing a tool is described before it runs, and passes through to the tool', async () => {
    const { createAIProviderRegistry } = await import('../src/aiProviderRegistry.mjs');
    const installs = [];
    const registry = createAIProviderRegistry([
        { id: 'tool', name: 'Tool', vendorTool: 't', generateProposal: async () => ({}), toolDescription: 'For a plan.', installNotice: 'Runs the vendor installer.',
            installer: (platform) => (platform === 'linux' ? { command: '/bin/bash', args: [], source: 'https://vendor.example/install' } : null),
            install: async ({ onOutput }) => { onOutput('done'); installs.push(true); return true; }, detect: async () => ({ installed: false }) },
        { id: 'plain', name: 'Plain', generateProposal: async () => ({}) }
    ]);
    assert.deepEqual(registry.toolInstaller('tool', 'linux'), { name: 'Tool', notice: 'Runs the vendor installer.', source: 'https://vendor.example/install' });
    assert.equal(registry.toolInstaller('tool', 'win32'), null);
    assert.equal(registry.toolInstaller('plain', 'linux'), null);
    const heard = [];
    assert.equal(await registry.installTool({ provider: 'tool', onOutput: (line) => heard.push(line) }), true);
    assert.deepEqual(heard, ['done']);
    await assert.rejects(registry.installTool({ provider: 'plain' }), { code: 'installUnavailable' });
    assert.deepEqual((await registry.detectTools())[0], { provider: 'tool', name: 'Tool', account: '', plan: '', signedIn: null, description: 'For a plan.', installable: true, ownSignIn: false, terminalSignIn: false, multipleAccounts: false, removalNote: '', signOutable: false, planUsage: false, installed: false });
});

test('What every attempt of a request used is added up and told once, whether it ends well or not', async () => {
    const { createAIProviderRegistry } = await import('../src/aiProviderRegistry.mjs');
    const answers = ['not json', JSON.stringify({ responseKind: 'proposal', proposalVersion: 1, operations: [{ kind: 'addNode', ref: 'a', name: 'A' }] })];
    const registry = createAIProviderRegistry([{ id: 'counting', name: 'Counting', async generateProposal({ onEvent }) {
        onEvent({ type: 'usage', usage: { inputTokens: 1000, cachedInputTokens: 0, outputTokens: 100, costUsd: 0.001, premiumRequests: 0 } });
        const text = answers.shift();
        try { return JSON.parse(text); } catch { const error = new Error('bad json'); error.code = 'invalidProposalJson'; throw error; }
    } }]);
    const told = [];
    await registry.generate({ configuration: { provider: 'counting' }, context: { nodes: [], edges: [] }, request: 'x', onUsage: (value) => told.push(value) });
    assert.equal(told.length, 1);
    assert.deepEqual(told[0], { inputTokens: 2000, cachedInputTokens: 0, outputTokens: 200, costUsd: 0.002, premiumRequests: 0 }, 'The repaired attempt was not counted.');
    const failing = createAIProviderRegistry([{ id: 'failing', name: 'Failing', async generateProposal({ onEvent }) {
        onEvent({ type: 'usage', usage: { inputTokens: 500, cachedInputTokens: 0, outputTokens: 0, costUsd: 0, premiumRequests: 0 } });
        throw Object.assign(new Error('refused'), { code: 'providerHttpError' });
    } }]);
    const toldFailing = [];
    await assert.rejects(failing.generate({ configuration: { provider: 'failing' }, context: { nodes: [], edges: [] }, request: 'x', onUsage: (value) => toldFailing.push(value) }));
    assert.equal(toldFailing[0].inputTokens, 500, 'What a failed request used was not told.');
});

test('The exact model that answered is told with what the request used', async () => {
    const { createAIProviderRegistry } = await import('../src/aiProviderRegistry.mjs');
    const registry = createAIProviderRegistry([{ id: 'aliasing', name: 'Aliasing', async generateProposal({ onEvent }) {
        onEvent({ type: 'model', id: 'claude-fable-5-2' });
        return { responseKind: 'clarification', question: 'Which one?' };
    } }]);
    const told = [];
    await registry.generate({ configuration: { provider: 'aliasing', model: 'fable' }, context: { nodes: [], edges: [] }, request: 'x', onUsage: (value, said) => told.push(said) });
    assert.deepEqual(told, [{ answeredBy: 'claude-fable-5-2' }]);
});

test('A provider\'s models may be given by a function, asked each time the descriptors are', () => {
    let listed = [{ id: 'default', name: 'Default' }];
    const registry = createAIProviderRegistry([{ id: 'tool', name: 'Tool', vendorTool: 't', generateProposal: async () => ({}), knownModels: () => listed }]);
    assert.deepEqual(registry.descriptors()[0].models, [{ id: 'default', name: 'Default' }]);
    listed = [...listed, { id: 'm-1', name: 'Model 1', extra: true }];
    assert.deepEqual(registry.descriptors()[0].models, [{ id: 'default', name: 'Default' }, { id: 'm-1', name: 'Model 1' }]);
});

test('Each vendor tool is reported as it answers, a slow one shown as checking without holding the others', async () => {
    const { createAIProviderRegistry } = await import('../src/aiProviderRegistry.mjs');
    let answerSlow;
    const registry = createAIProviderRegistry([
        { id: 'slow', name: 'Slow', vendorTool: 's', generateProposal: async () => ({}), detect: () => new Promise((resolve) => { answerSlow = resolve; }) },
        { id: 'fast', name: 'Fast', vendorTool: 'f', generateProposal: async () => ({}), detect: async () => ({ installed: true, signedIn: true, account: 'f@example.com' }) }
    ]);
    const heard = [];
    const all = registry.detectTools({ onUpdate: (tools) => heard.push(tools.map(({ provider, checking = false, installed }) => ({ provider, checking, installed }))) });
    // Straight away, every tool is listed as not answered yet.
    assert.deepEqual(heard[0], [{ provider: 'slow', checking: true, installed: null }, { provider: 'fast', checking: true, installed: null }]);
    await new Promise((resolve) => setImmediate(resolve));
    // The fast one is in while the slow one is still being asked.
    assert.deepEqual(heard.at(-1), [{ provider: 'slow', checking: true, installed: null }, { provider: 'fast', checking: false, installed: true }]);
    answerSlow({ installed: false });
    const tools = await all;
    assert.deepEqual(heard.at(-1), [{ provider: 'slow', checking: false, installed: false }, { provider: 'fast', checking: false, installed: true }]);
    // What everything resolves to is as it was: no `checking`, in the registry's order.
    assert.deepEqual(tools.map((tool) => [tool.provider, 'checking' in tool, tool.installed, tool.account]), [['slow', false, false, ''], ['fast', false, true, 'f@example.com']]);
    assert.equal(heard.length, 3);
});

test('A vendor tool that never answers is given up on, and a listener that throws does not stop the others', async () => {
    const { createAIProviderRegistry } = await import('../src/aiProviderRegistry.mjs');
    const registry = createAIProviderRegistry([
        { id: 'hung', name: 'Hung', vendorTool: 'h', generateProposal: async () => ({}), detect: () => new Promise(() => {}) },
        { id: 'fine', name: 'Fine', vendorTool: 'g', generateProposal: async () => ({}), detect: async () => ({ installed: true, signedIn: null }) }
    ], { detectTimeoutMilliseconds: 20 });
    const tools = await registry.detectTools({ onUpdate: () => { throw new Error('listener broke'); } });
    assert.deepEqual(tools.map(({ provider, installed }) => ({ provider, installed })), [{ provider: 'hung', installed: false }, { provider: 'fine', installed: true }]);
});
