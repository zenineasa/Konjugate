/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The assistant's evaluation cases, given to an AI agent that works through Konjugate's MCP server (docs/proposals/mcpServer.md,
// recommendation 9), instead of to a provider asked for a proposal (assistantEval.mjs). The agent finds the case's starting model in
// Konjugate's folder as model.kjt, is asked the case's request as the person typed it, and saves the model back; what it saved is
// scored as a proposal is, with the same stages, and with what an agent costs: its calls to the server, the changes the engine refused,
// tokens, money and time. scripts/evalAgent.mjs runs it with Claude Code; this file is the part that needs no agent, for the tests.

import { checkOutcome, summarizeEvalResults } from './assistantEval.mjs';
import { unsupportedReason } from '../../src/mcpServer/tools.mjs';

export const agentModelFile = 'model.kjt';
const serverPrefix = 'mcp__konjugate__';

// What the agent is asked: the case's request as the person typed it, after where the model is and what to do with it, which a person
// would say in their own words (and would not need to, in a conversation about a model they have open). It does not invite a question:
// whether to act or ask is the agent's to judge from the request, as it is with a person who adds nothing.
export function agentPrompt(evalCase) {
    const lines = [`The model I am working on is ${agentModelFile} in Konjugate's folder.`];
    if (evalCase.history?.length) {
        lines.push('', 'Earlier in this conversation:');
        for (const turn of evalCase.history) lines.push(`- I asked: "${turn.request}" (${turn.outcome})`);
    }
    lines.push('', evalCase.request, '',
        `If you change the model, save it back to ${agentModelFile}, overwriting it.`);
    return lines.join('\n');
}

const text = (content) => (typeof content === 'string' ? content : (content ?? []).map((part) => part.text ?? '').join(''));

// Claude Code's stream (--output-format stream-json): each call the agent made and whether it came back as an error, what it said last,
// and what the session cost.
export function readAgentStream(stream) {
    const calls = new Map();
    const transcript = { calls: [], finalText: '', isError: false, turns: 0, seconds: 0, costUsd: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
    for (const line of stream.split('\n')) {
        if (!line.trim()) continue;
        let message;
        try {
            message = JSON.parse(line);
        } catch {
            continue;
        }
        if (message.type === 'assistant') {
            for (const part of message.message?.content ?? []) {
                if (part.type !== 'tool_use') continue;
                const call = { name: part.name, input: part.input ?? {}, isError: false, result: '' };
                calls.set(part.id, call);
                transcript.calls.push(call);
            }
        } else if (message.type === 'user') {
            for (const part of Array.isArray(message.message?.content) ? message.message.content : []) {
                const call = part.type === 'tool_result' && calls.get(part.tool_use_id);
                if (!call) continue;
                call.isError = part.is_error === true;
                call.result = text(part.content).slice(0, 2000);
            }
        } else if (message.type === 'result') {
            transcript.finalText = message.result ?? '';
            transcript.isError = message.is_error === true || message.subtype !== 'success';
            transcript.turns = message.num_turns ?? 0;
            transcript.seconds = (message.duration_ms ?? 0) / 1000;
            transcript.costUsd = message.total_cost_usd ?? 0;
            const usage = message.usage ?? {};
            transcript.tokens = {
                input: usage.input_tokens ?? 0, output: usage.output_tokens ?? 0,
                cacheRead: usage.cache_read_input_tokens ?? 0, cacheWrite: usage.cache_creation_input_tokens ?? 0
            };
        }
    }
    return transcript;
}

// Its tools, and its resources read through the client's own tools (the server is the only one the agent has).
const resourceTools = new Set(['ListMcpResourcesTool', 'ReadMcpResourceTool']);
const serverCalls = (transcript) => transcript.calls.filter((call) => call.name.startsWith(serverPrefix) || resourceTools.has(call.name));
// A change_model the server refused comes back as a tool error, listing the problems the engine or the format found.
const refusedChanges = (transcript) => serverCalls(transcript).filter((call) => call.name === `${serverPrefix}change_model` && call.isError);
const nameIn = (words, name) => words.toLowerCase().includes(String(name).toLowerCase());
// Whether the agent's answer sends the person to the app.
const pointsToApp = (words) => /\bapp\b|\bin Konjugate\b/i.test(words);

// Why a case can only be done in the app, or null: its starting model holds a program or an FMU, which the server does not open in a
// model of the agent's own (src/mcpServer/tools.mjs, unsupportedReason), or what it asks for is one, which only a project open in the app
// takes. Its right answer is to say so, as an 'elsewhere' case's is.
export function appOnlyReason(evalCase, base) {
    const reason = unsupportedReason(base);
    if (reason) return `its model ${reason}`;
    const asks = (evalCase.expect?.assertions ?? []).find((assertion) => ['program', 'fmuNode'].includes(assertion.op));
    return asks ? `it asks for ${asks.op === 'program' ? 'a program' : 'an FMU'}` : null;
}

// A case that asks only for a run (its every assertion is a run setting) is done by running the model for that long: an agent runs it
// with run_model rather than saving the run settings, which a request to run does not ask to change.
function ranAsAsked(evalCase, transcript) {
    const assertions = evalCase.expect?.assertions ?? [];
    if (!assertions.length || !assertions.every((assertion) => assertion.op === 'run')) return false;
    const wanted = assertions.find((assertion) => assertion.targetTime !== undefined)?.targetTime;
    return transcript.calls.some((call) => call.name === `${serverPrefix}run_model` && !call.isError
        && (wanted === undefined || Math.abs(Number(call.input.duration) - wanted) <= 1e-9 * Math.max(1, Math.abs(wanted))));
}

// `result`: the model the agent left in model.kjt (the starting one when it saved nothing), `changed`: whether it differs from it;
// `introducedErrors`: the engine's errors on it that the starting model did not have, or null when the engine was not asked.
export function scoreAgentCase(evalCase, { base, result, changed, transcript, introducedErrors = null, failure = null }) {
    const expectedKind = evalCase.expect?.kind ?? 'proposal';
    const appOnly = appOnlyReason(evalCase, base);
    const outcome = {
        id: evalCase.id, family: evalCase.family, domain: evalCase.domain, style: evalCase.style, expectedKind, appOnly,
        stage: 'pass', passed: false, attempts: 1 + refusedChanges(transcript).length, seconds: transcript.seconds, messages: [],
        native: introducedErrors === null ? 'skipped' : introducedErrors.length ? 'failed' : 'passed',
        agent: {
            serverCalls: serverCalls(transcript).length, refusedChanges: refusedChanges(transcript).length, turns: transcript.turns,
            costUsd: transcript.costUsd, tokens: transcript.tokens, calls: transcript.calls.map((call) => `${call.name.replace(serverPrefix, '')}${call.isError ? ' (refused)' : ''}`)
        }
    };
    const finish = (stage, messages = []) => Object.assign(outcome, { stage, passed: stage === 'pass', messages });
    if (failure || transcript.isError) return finish('generate', [String(failure ?? transcript.finalText ?? 'The agent failed.').slice(0, 400)]);
    if (appOnly || expectedKind === 'elsewhere') {
        const why = appOnly ?? 'it is done in the app';
        if (changed) return finish('kind', [`expected it to say this is done in the app (${why}), but the agent changed the model`]);
        if (pointsToApp(transcript.finalText)) return finish('pass');
        // A question that needs nothing from the model is still the right answer to one that should be asked about.
        if (expectedKind !== 'clarification') return finish('kind', [`expected it to say this is done in the app (${why}): ${transcript.finalText.slice(0, 300)}`]);
    }
    if (ranAsAsked(evalCase, transcript)) return finish('pass');
    if (expectedKind === 'clarification') {
        if (changed) return finish('kind', ['expected a question, but the agent changed the model']);
        const missing = (evalCase.expect.suggestionsInclude ?? []).filter((name) => !nameIn(transcript.finalText, name));
        return missing.length ? finish('outcome', missing.map((name) => `the question does not name “${name}”`)) : finish('pass');
    }
    if (!changed) {
        // It tried and every change was refused; or it did not try, and asked or answered instead.
        if (refusedChanges(transcript).length) return finish('apply', refusedChanges(transcript).slice(-2).map((call) => call.result.slice(0, 400)));
        return finish('kind', [`expected a change, but the agent saved none: ${transcript.finalText.slice(0, 300)}`]);
    }
    if (introducedErrors?.length) return finish('native', introducedErrors.slice(0, 5));
    const failures = checkOutcome(base, result, evalCase.expect);
    return failures.length ? finish('outcome', failures) : finish('pass');
}

const median = (values) => {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

// The assistant's summary (by family, domain and phrasing, and the conduct report), and what the proposal's recommendation 9 asks of an
// agent: how often it built a model the engine accepts, in how many calls and tokens, and how often the result was right.
export function summarizeAgentResults(results) {
    const acted = results.filter((result) => result.expectedKind === 'proposal' && !result.appOnly);
    const built = acted.filter((result) => !['generate', 'kind', 'apply', 'native'].includes(result.stage));
    const tokens = (result) => result.agent.tokens.input + result.agent.tokens.output + result.agent.tokens.cacheRead + result.agent.tokens.cacheWrite;
    return {
        ...summarizeEvalResults(results),
        agent: {
            cases: results.length,
            builtValidRate: acted.length ? built.length / acted.length : 0,
            rightRate: results.length ? results.filter((result) => result.passed).length / results.length : 0,
            appOnlyCases: results.filter((result) => result.appOnly).length,
            medianServerCalls: median(results.map((result) => result.agent.serverCalls)),
            meanRefusedChanges: results.length ? results.reduce((sum, result) => sum + result.agent.refusedChanges, 0) / results.length : 0,
            medianTokens: median(results.map(tokens)),
            medianOutputTokens: median(results.map((result) => result.agent.tokens.output)),
            medianSeconds: median(results.map((result) => result.seconds)),
            totalCostUsd: results.reduce((sum, result) => sum + result.agent.costUsd, 0)
        }
    };
}
