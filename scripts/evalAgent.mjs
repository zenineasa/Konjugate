/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Scores an AI agent working through Konjugate's MCP server on the assistant's evaluation cases (docs/proposals/mcpServer.md,
// recommendation 9; docs/assistantEvaluation.md, "Agents through the MCP server"). Each case runs Claude Code once, non-interactively,
// with only Konjugate's server (--strict-mcp-config: the person's own servers and settings are neither read nor changed) and only its
// tools allowed, in a folder of its own; the model it saves is scored by evals/assistant/agentEval.mjs. Each case is a real session, on
// the account Claude Code is signed in with: sample with --cases.
//
//   node scripts/evalAgent.mjs [--cases <id|family|domain|style>,...] [--cases-file <path>] [--model <claude model>] [--repeat <n>]
//                              [--timeout <seconds>] [--out <results.json>] [--claude <command>] [--verbose]
//
// The server is the repository's (node src/mcpServer/main.mjs), with the engine KONJUGATE_ENGINE_PATH names or out/engine's.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blankEvalDocument } from '../evals/assistant/assistantEval.mjs';
import { loadEvalBase, loadEvalCases, loadEvalComponents } from '../evals/assistant/assistantEvalFiles.mjs';
import { agentModelFile, agentPrompt, readAgentStream, scoreAgentCase, summarizeAgentResults } from '../evals/assistant/agentEval.mjs';
import { validateWithEngine } from '../src/engineAdapter.mjs';
import { decodeProjectBundle, encodeProjectFile } from '../src/projectFile.mjs';

const root = join(import.meta.dirname, '..');
const args = process.argv.slice(2);
const flag = (name, fallback) => {
    const index = args.indexOf(name);
    if (index < 0) return fallback;
    return fallback === false ? true : args[index + 1];
};
const selection = flag('--cases');
const casesFile = flag('--cases-file');
const model = flag('--model');
const repeat = Number.parseInt(flag('--repeat') ?? '1', 10);
const timeoutSeconds = Number.parseFloat(flag('--timeout') ?? '300');
const outPath = flag('--out');
const claude = flag('--claude') ?? 'claude';
const verbose = flag('--verbose', false);
if (!(repeat >= 1) || !(timeoutSeconds > 0)) {
    console.error('Usage: node scripts/evalAgent.mjs [--cases <id|family|domain|style>,...] [--cases-file <path>] [--model <claude model>] [--repeat <n>] [--timeout <seconds>] [--out <results.json>] [--claude <command>] [--verbose]');
    process.exit(2);
}

const enginePath = process.env.KONJUGATE_ENGINE_PATH ?? join(root, 'out', 'engine', 'konjugateEngine');
if (!existsSync(enginePath)) {
    console.error(`There is no engine at ${enginePath}: build it (npm run build:engine) or name one with KONJUGATE_ENGINE_PATH.`);
    process.exit(2);
}
process.env.KONJUGATE_ENGINE_PATH = enginePath;

const wanted = selection?.split(',').map((item) => item.trim()).filter(Boolean);
const cases = (await loadEvalCases(casesFile)).filter((item) => !wanted || [item.id, item.family, item.domain, item.style].some((value) => wanted.includes(value)));
if (!cases.length) {
    console.error(`No case matches “${selection}”.`);
    process.exit(2);
}

const engineOptions = { applicationPath: root, resourcesPath: '', packaged: false };
const engineErrors = async (document) => {
    const validation = await validateWithEngine(JSON.stringify(document), engineOptions);
    if (!validation.available) throw new Error('The engine could not be started to validate the models.');
    return validation.report.issues.filter((issue) => issue.severity === 'error').map((issue) => issue.message);
};
await engineErrors(blankEvalDocument());

const bases = new Map();
async function baseFor(modelId) {
    if (!bases.has(modelId)) {
        const document = await loadEvalBase(modelId);
        bases.set(modelId, { document, baselineErrors: await engineErrors(document) });
    }
    return bases.get(modelId);
}

// Konjugate's tools, but open_in_app: nobody is there to see the app open.
const allowedTools = ['new_model', 'open_model', 'describe_model', 'change_model', 'run_model', 'read_results', 'fit_model', 'save_model']
    .map((name) => `mcp__konjugate__${name}`).concat(['ListMcpResourcesTool', 'ReadMcpResourceTool']).join(',');

function runAgent(prompt, folder) {
    const configuration = join(folder, 'mcp.json');
    const environment = { ...process.env };
    delete environment.ELECTRON_RUN_AS_NODE;
    return writeFile(configuration, JSON.stringify({
        mcpServers: { konjugate: { command: process.execPath, args: [join(root, 'src', 'mcpServer', 'main.mjs'), '--workspace', join(folder, 'agent')], env: { KONJUGATE_ENGINE_PATH: enginePath } } }
    })).then(() => new Promise((resolve) => {
        const child = spawn(claude, ['-p', prompt, '--mcp-config', configuration, '--strict-mcp-config', '--allowedTools', allowedTools,
            '--output-format', 'stream-json', '--verbose', ...(model ? ['--model', model] : [])], { cwd: join(folder, 'work'), env: environment, stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk) => { stdout += chunk; });
        child.stderr.on('data', (chunk) => { stderr += chunk; });
        const timer = setTimeout(() => child.kill(), timeoutSeconds * 1000);
        child.once('error', (error) => { clearTimeout(timer); resolve({ stdout, failure: `Claude Code could not be started (${claude}): ${error.message}` }); });
        child.once('exit', (code, signal) => {
            clearTimeout(timer);
            resolve({ stdout, failure: signal ? `stopped after ${timeoutSeconds} s` : code !== 0 && !stdout.includes('"type":"result"') ? `Claude Code exited with ${code}: ${stderr.slice(0, 300)}` : null });
        });
    }));
}

async function runCase(evalCase) {
    const { document: base, baselineErrors } = await baseFor(evalCase.model);
    const folder = await mkdtemp(join(tmpdir(), 'konjugate-agent-eval-'));
    try {
        await mkdir(join(folder, 'agent'));
        await mkdir(join(folder, 'work'));
        const original = await encodeProjectFile(JSON.stringify(base));
        await writeFile(join(folder, 'agent', agentModelFile), original);
        // What the case offers to place, as component files in the agent's folder, which the server offers by file.
        for (const [id, offered] of await loadEvalComponents(evalCase)) {
            await writeFile(join(folder, 'agent', `${id.replace(/^\w+:/, '').replace(/[^\w.-]+/g, '-')}.kjt`), await encodeProjectFile(JSON.stringify(offered.document)));
        }
        const { stdout, failure } = await runAgent(agentPrompt(evalCase), folder);
        const transcript = readAgentStream(stdout);
        const saved = await readFile(join(folder, 'agent', agentModelFile));
        const changed = !saved.equals(original);
        const result = changed ? JSON.parse((await decodeProjectBundle(saved)).content) : base;
        const introducedErrors = changed ? (await engineErrors(result)).filter((message) => !baselineErrors.includes(message)) : [];
        return scoreAgentCase(evalCase, { base, result, changed, transcript, introducedErrors, failure });
    } finally {
        await rm(folder, { recursive: true, force: true });
    }
}

console.log(`Claude Code${model ? ` (${model})` : ''} through Konjugate's MCP server; ${cases.length} case(s)${repeat > 1 ? ` x ${repeat}` : ''}.\n`);
const results = [];
for (let round = 1; round <= repeat; round += 1) {
    for (const evalCase of cases) {
        const result = await runCase(evalCase);
        results.push({ ...result, round });
        console.log(`${result.passed ? 'pass' : 'FAIL'}  ${evalCase.id.padEnd(26)} ${String(result.agent.serverCalls).padStart(2)} calls (${result.agent.refusedChanges} refused)  ${result.seconds.toFixed(1).padStart(6)} s  $${result.agent.costUsd.toFixed(3)}${result.passed ? '' : `  [${result.stage}]`}`);
        if (verbose) console.log(`        ${result.agent.calls.join(' → ')}`);
        if (!result.passed) for (const message of result.messages) console.log(`        ${message}`);
    }
}

const summary = summarizeAgentResults(results);
const percent = (value) => `${(value * 100).toFixed(0)}%`;
const { agent } = summary;
console.log(`\n${agent.cases} case(s): right ${percent(agent.rightRate)}; a valid model built ${percent(agent.builtValidRate)} of the cases that asked for a change.`);
console.log(`Median ${agent.medianServerCalls} calls to the server (mean ${agent.meanRefusedChanges.toFixed(2)} changes refused), ${agent.medianTokens} tokens (${agent.medianOutputTokens} written), ${agent.medianSeconds.toFixed(1)} s; $${agent.totalCostUsd.toFixed(2)} in all.`);
const failures = Object.entries(summary.overall.failuresByStage);
if (failures.length) console.log(`Failed at: ${failures.map(([stage, count]) => `${stage} ${count}`).join(', ')}.`);
if (outPath) {
    await writeFile(outPath, `${JSON.stringify({ agent: 'claude-code', model: model ?? 'default', date: new Date().toISOString(), repeat, summary, results }, null, 2)}\n`);
    console.log(`\nResults written to ${outPath}.`);
}
