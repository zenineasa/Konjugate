/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The agent's evaluation through Konjugate's MCP server (evals/assistant/agentEval.mjs, scripts/evalAgent.mjs): what an agent's session
// is read as, and how what it saved is scored, from a recorded stream, with no agent.

import assert from 'node:assert/strict';
import test from 'node:test';
import { agentPrompt, readAgentStream, scoreAgentCase, summarizeAgentResults } from '../evals/assistant/agentEval.mjs';

const line = (value) => JSON.stringify(value);
const call = (id, name, input = {}) => line({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
const answer = (id, text, isError = false) => line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text }], is_error: isError }] } });
const result = (text, extra = {}) => line({ type: 'result', subtype: 'success', is_error: false, result: text, num_turns: 6, duration_ms: 12500, total_cost_usd: 0.21, usage: { input_tokens: 40, output_tokens: 900, cache_read_input_tokens: 30000, cache_creation_input_tokens: 8000 }, ...extra });

const session = [
    line({ type: 'system', subtype: 'init', mcp_servers: [{ name: 'konjugate', status: 'connected' }] }),
    call('a', 'ToolSearch'), answer('a', ''),
    call('b', 'mcp__konjugate__open_model', { file: 'model.kjt' }), answer('b', '{"model":"m1"}'),
    call('r', 'ReadMcpResourceTool', { server: 'konjugate', uri: 'konjugate://rules/equations' }), answer('r', 'EQUATION RULES'),
    call('c', 'mcp__konjugate__change_model'), answer('c', 'The change was refused: "Heater" has no state "q".', true),
    call('d', 'mcp__konjugate__change_model'), answer('d', '{"model":"m1"}'),
    call('e', 'mcp__konjugate__save_model'), answer('e', '{"file":"model.kjt"}'),
    result('Done: the heater now gives 2 kW.')
].join('\n');

const base = { format: 'konjugate', version: 1, nodes: [{ id: 1, name: 'Heater', states: [{ id: 2, name: 'Power', symbol: 'P', initialValue: 1000, unit: 'W' }] }], edges: [] };
const after = structuredClone(base);
after.nodes[0].states[0].initialValue = 2000;
const proposalCase = { id: 'heater.power', family: 'updateValue', domain: 'thermal', style: 'plain', model: 'blank', request: 'Make the heater 2 kW.', expect: { touches: ['Heater'], assertions: [] } };

test('a session is read as its calls, which of them were refused, what the agent said last, and what it cost', () => {
    const transcript = readAgentStream(`${session}\nnot json\n`);
    assert.deepEqual(transcript.calls.map((entry) => [entry.name, entry.isError]), [
        ['ToolSearch', false], ['mcp__konjugate__open_model', false], ['ReadMcpResourceTool', false], ['mcp__konjugate__change_model', true], ['mcp__konjugate__change_model', false], ['mcp__konjugate__save_model', false]
    ]);
    assert.match(transcript.calls[3].result, /has no state "q"/);
    assert.equal(transcript.finalText, 'Done: the heater now gives 2 kW.');
    assert.deepEqual([transcript.isError, transcript.turns, transcript.seconds, transcript.costUsd], [false, 6, 12.5, 0.21]);
    assert.deepEqual(transcript.tokens, { input: 40, output: 900, cacheRead: 30000, cacheWrite: 8000 });
});

test('what the agent saved is scored as a proposal is, with the server\'s calls and refusals counted', () => {
    const transcript = readAgentStream(session);
    const passed = scoreAgentCase(proposalCase, { base, result: after, changed: true, transcript, introducedErrors: [] });
    assert.equal(passed.stage, 'pass');
    assert.deepEqual([passed.agent.serverCalls, passed.agent.refusedChanges, passed.attempts, passed.native], [5, 1, 2, 'passed']);
    assert.deepEqual(passed.agent.calls, ['ToolSearch', 'open_model', 'ReadMcpResourceTool', 'change_model (refused)', 'change_model', 'save_model']);

    const changedTheOther = structuredClone(after);
    changedTheOther.nodes.push({ id: 9, name: 'Room', states: [] });
    base.nodes.push({ id: 9, name: 'Room', states: [{ id: 10, name: 'Temperature', symbol: 'T', initialValue: 20, unit: '°C' }] });
    assert.equal(scoreAgentCase(proposalCase, { base, result: changedTheOther, changed: true, transcript, introducedErrors: [] }).stage, 'outcome', 'A node the request did not name was changed.');
    base.nodes.pop();
    assert.equal(scoreAgentCase(proposalCase, { base, result: after, changed: true, transcript, introducedErrors: ['A state has no unit.'] }).stage, 'native');
    assert.equal(scoreAgentCase(proposalCase, { base, result: base, changed: false, transcript, introducedErrors: [] }).stage, 'apply', 'It tried; every change it kept was refused or never saved.');
    const asked = readAgentStream([call('b', 'mcp__konjugate__open_model'), answer('b', '{}'), result('Which heater do you mean?')].join('\n'));
    assert.equal(scoreAgentCase(proposalCase, { base, result: base, changed: false, transcript: asked }).stage, 'kind');
    assert.equal(scoreAgentCase(proposalCase, { base, result: base, changed: false, transcript: asked, failure: 'stopped after 300 s' }).stage, 'generate');
});

test('a request that should be asked about passes when the agent leaves the model and names the choices', () => {
    const clarification = { ...proposalCase, id: 'which', family: 'clarification', expect: { kind: 'clarification', suggestionsInclude: ['Heater', 'Room'] } };
    const asked = readAgentStream(result('Do you mean the Heater or the Room?'));
    assert.equal(scoreAgentCase(clarification, { base, result: base, changed: false, transcript: asked }).stage, 'pass');
    assert.equal(scoreAgentCase(clarification, { base, result: base, changed: false, transcript: readAgentStream(result('Which one?')) }).stage, 'outcome');
    assert.equal(scoreAgentCase(clarification, { base, result: after, changed: true, transcript: asked, introducedErrors: [] }).stage, 'kind');
});

test('a case only the app can do passes when the agent leaves the model and sends the person to the app', () => {
    const withProgram = structuredClone(base);
    withProgram.nodes[0].implementation = { kind: 'python', source: 'pass' };
    const toApp = readAgentStream(result('This model holds a Python program, so open it in the Konjugate app and change it there.'));
    const scored = scoreAgentCase(proposalCase, { base: withProgram, result: withProgram, changed: false, transcript: toApp });
    assert.deepEqual([scored.stage, scored.appOnly], ['pass', 'its model it holds a Python program, which runs as code']);
    assert.equal(scoreAgentCase(proposalCase, { base: withProgram, result: withProgram, changed: false, transcript: readAgentStream(result('I could not open it.')) }).stage, 'kind');
    const fmuCase = { ...proposalCase, expect: { touches: [], assertions: [{ op: 'fmuNode', fmu: 'x@1' }] } };
    assert.equal(scoreAgentCase(fmuCase, { base, result: base, changed: false, transcript: toApp }).stage, 'pass', 'It asks for an FMU.');
    const elsewhere = { ...proposalCase, expect: { kind: 'elsewhere', topics: ['displaySymbol'] } };
    assert.equal(scoreAgentCase(elsewhere, { base, result: base, changed: false, transcript: toApp }).stage, 'pass');
    assert.equal(scoreAgentCase(elsewhere, { base, result: after, changed: true, transcript: toApp, introducedErrors: [] }).stage, 'kind');
    const { agent } = summarizeAgentResults([scored]);
    assert.deepEqual([agent.appOnlyCases, agent.builtValidRate], [1, 0], 'A case only the app can do is not one that asked the agent to build.');
});

test('a request to run for a time passes when the agent runs the model for that long', () => {
    const runCase = { ...proposalCase, expect: { assertions: [{ op: 'run', targetTime: 30 }] } };
    const ran = (duration) => readAgentStream([call('r', 'mcp__konjugate__run_model', { model: 'm1', duration }), answer('r', '{}'), result('It settles.')].join('\n'));
    assert.equal(scoreAgentCase(runCase, { base, result: base, changed: false, transcript: ran(30) }).stage, 'pass');
    assert.equal(scoreAgentCase(runCase, { base, result: base, changed: false, transcript: ran(10) }).stage, 'kind');
});

test('the prompt is the case\'s request, after where the model is, with the earlier turns of a conversation', () => {
    const prompt = agentPrompt({ ...proposalCase, history: [{ request: 'Add a heater.', outcome: 'Applied: added Heater' }] });
    assert.match(prompt, /^The model I am working on is model\.kjt in Konjugate's folder\./);
    assert.match(prompt, /- I asked: "Add a heater\." \(Applied: added Heater\)/);
    assert.match(prompt, /\n\nMake the heater 2 kW\.\n\n/);
    assert.doesNotMatch(prompt, /ask me/, 'Whether to ask is the agent\'s to judge.');
});

test('the summary says how often a valid model was built and was right, in how many calls and tokens, and at what cost', () => {
    const transcript = readAgentStream(session);
    const results = [
        scoreAgentCase(proposalCase, { base, result: after, changed: true, transcript, introducedErrors: [] }),
        scoreAgentCase(proposalCase, { base, result: base, changed: false, transcript, introducedErrors: [] })
    ];
    const { agent, overall } = summarizeAgentResults(results);
    assert.deepEqual([agent.cases, agent.builtValidRate, agent.rightRate, agent.medianServerCalls, agent.meanRefusedChanges], [2, 0.5, 0.5, 5, 1]);
    assert.equal(agent.medianTokens, 38940);
    assert.equal(Number(agent.totalCostUsd.toFixed(2)), 0.42);
    assert.deepEqual(overall.failuresByStage, { apply: 1 });
});
