#!/usr/bin/env node
/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Konjugate's MCP server (docs/proposals/mcpServer.md): an agent's client starts it, and speaks to it over standard input and output.
// The app starts it as `konjugate --cli mcp [--workspace <folder>]` (src/main.mjs, runCliMode), with its own engine; in the repository
// it also runs on its own, with the engine built there (KONJUGATE_ENGINE_PATH first), for development and the tests:
//
//   node src/mcpServer/main.mjs [--workspace <folder>]
//
// and, outside the repository's development, with plain Node and no Electron (bin/konjugate-mcp.mjs), where it runs without the app.
//
// The folder it reads and writes is `~/Konjugate agent` unless --workspace (or KONJUGATE_AGENT_WORKSPACE) names another. Nothing but
// protocol messages is written to standard output.

import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { createMcpServer } from './protocol.mjs';
import { createTools } from './tools.mjs';
import { defaultWorkspace, openWorkspace } from './workspace.mjs';
import { createAppLink } from './appLink.mjs';

const repositoryPath = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

// What the agent is told once, when it connects: what Konjugate is, and the order the tools go in.
export const serverInstructions = [
    'Konjugate simulates systems that change over time: nodes hold states (a temperature, a charge, a level) with units, source terms and relationships between nodes are equations in LaTeX, and its engine integrates them.',
    'To build a model: new_model, then read the resource konjugate://rules/equations, then change_model with operations in the format of konjugate://schema/operations. A change is checked by the engine and kept only if it is valid; if it is refused, fix the problems it lists and send it again.',
    'run_model returns a summary of every state with its unit; read_results gives values over time. save_model writes a .kjt file in Konjugate\'s folder, and open_in_app opens it in the Konjugate app for the person to see; open_model reads it back after they change it there.',
    'When a request has one natural reading in the model, act on it and say in a sentence how you read it; ask, naming the choices, only when the readings would build materially different models or a value the change needs is missing.',
    'Programs (C++ or Python), FMUs and password-protected projects are not available in models of your own: a program or an FMU runs as native code, so it is written only into a project open in the app (change_model on its window), where the person reads it in the proposal and agrees before it runs.',
    'While the Konjugate app is open, list_app_projects lists the projects in its windows; a window\'s id ("w3") is a model id. change_model on one is shown to the person as a proposal, and returns once they apply or discard it. show points at parts of it while you explain, get_selection says what the person selected ("this one"), and fork_run branches the run they have on screen with changed values, for them to compare.'
].join('\n');

// Told instead of the app's tools when the server runs without the app (bin/konjugate-mcp.mjs).
const withoutAppInstruction = 'This copy of the server runs without the Konjugate app, with only its engine: open_in_app, list_app_projects, show, get_selection, fork_run and window ids ("w3") are not available here. Keep the model with save_model; the person can open the .kjt file in their own Konjugate.';

function workspaceArgument(argv) {
    const index = argv.indexOf('--workspace');
    if (index >= 0) {
        if (!argv[index + 1]) throw new Error('--workspace needs a folder.');
        return resolve(argv[index + 1]);
    }
    return process.env.KONJUGATE_AGENT_WORKSPACE ? resolve(process.env.KONJUGATE_AGENT_WORKSPACE) : defaultWorkspace();
}

// `applicationPath`: where package.json, examples/ and schemas/ are (the app's app.getAppPath(), or the repository); `engineOptions`: how
// the engine is found, as src/engineAdapter.mjs takes them (the app gives its own; on its own, the engine built in the repository).
// `userData`: the app's profile folder, through which the app open on this computer is reached (stage 2); on its own, the server
// reaches an app only when KONJUGATE_APP_USER_DATA names that folder. `withoutApp`: there is no app at all (bin/konjugate-mcp.mjs): no
// file is opened and no app reached, and the tools that need the app, and the instructions, say that this copy runs without it.
export async function startServer({
    argv = process.argv.slice(2), input = process.stdin, output = process.stdout, openFile,
    applicationPath = repositoryPath, engineOptions = { applicationPath, resourcesPath: '', packaged: false },
    userData = process.env.KONJUGATE_APP_USER_DATA || null, withoutApp = false
} = {}) {
    const log = (text) => process.stderr.write(`[konjugate-mcp] ${text}\n`);
    const workspace = await openWorkspace(workspaceArgument(argv));
    const { version } = JSON.parse(await readFile(join(applicationPath, 'package.json'), 'utf8'));
    let client = {};
    const appLink = createAppLink({ userData, withoutApp, agent: () => ({ name: typeof client.name === 'string' ? client.name : '', version: typeof client.version === 'string' ? client.version : '' }) });
    const { tools, resources, close } = createTools({
        workspace, engineOptions, examplesDirectory: join(applicationPath, 'examples'),
        schemaPath: join(applicationPath, 'schemas', 'assistantOperations.schema.json'), ...(withoutApp ? { openFile: null } : openFile ? { openFile } : {}), appLink
    });
    const server = createMcpServer({
        serverInfo: { name: 'konjugate', title: 'Konjugate', version }, instructions: withoutApp ? `${serverInstructions}\n${withoutAppInstruction}` : serverInstructions, tools, resources, log,
        onInitialize: (clientInfo) => { client = clientInfo; }
    });
    log(`Konjugate ${version}; folder ${workspace.root}${withoutApp ? '; without the app' : ''}`);
    await server.serve({ input, output });
    await close();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    // Started the way the app and bin/konjugate-mcp.mjs start it (src/mcpServer/launch.mjs), with this module's own defaults.
    // Not awaited here: launch.mjs imports this module, which must have finished loading first.
    import('./launch.mjs').then(({ runMcpServer }) => runMcpServer()).then((code) => process.exit(code));
}
