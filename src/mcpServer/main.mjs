#!/usr/bin/env node
/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Konjugate's MCP server (docs/proposals/mcpServer.md): an agent's client starts it, and speaks to it over standard input and output.
//
//   node src/mcpServer/main.mjs [--workspace <folder>]
//
// The folder it reads and writes is `~/Konjugate agent` unless --workspace (or KONJUGATE_AGENT_WORKSPACE) names another. The engine is
// found as the app finds it (KONJUGATE_ENGINE_PATH first). Nothing but protocol messages is written to standard output.

import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createMcpServer } from './protocol.mjs';
import { createTools } from './tools.mjs';
import { defaultWorkspace, openWorkspace } from './workspace.mjs';

const applicationPath = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

// What the agent is told once, when it connects: what Konjugate is, and the order the tools go in.
export const serverInstructions = [
    'Konjugate simulates systems that change over time: nodes hold states (a temperature, a charge, a level) with units, source terms and relationships between nodes are equations in LaTeX, and its engine integrates them.',
    'To build a model: new_model, then read the resource konjugate://rules/equations, then change_model with operations in the format of konjugate://schema/operations. A change is checked by the engine and kept only if it is valid; if it is refused, fix the problems it lists and send it again.',
    'run_model returns a summary of every state with its unit; read_results gives values over time. save_model writes a .kjt file in Konjugate\'s folder, and open_in_app opens it in the Konjugate app for the person to see; open_model reads it back after they change it there.',
    'Programs (C++ or Python), FMUs and password-protected projects are not available here: the person uses the app for those.'
].join('\n');

// Where the engine is, as the app finds it: run from the repository, the one built there; run by the desktop app's own Electron as plain
// Node (ELECTRON_RUN_AS_NODE, from inside its app.asar), the one the app carries in its resources; run from the server's own package (an
// MCP Bundle or an npm package, scripts/packageMcpServer.mjs), the one in its engine/ folder, as an app's resources hold it.
export function serverEngineOptions(path = applicationPath, resourcesPath = process.resourcesPath) {
    if (/[\\/]app\.asar$/.test(path)) return { applicationPath: path, resourcesPath: resourcesPath ?? dirname(path), packaged: true };
    if (existsSync(join(path, 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine'))) return { applicationPath: path, resourcesPath: path, packaged: true };
    return { applicationPath: path, resourcesPath: '', packaged: false };
}

function workspaceArgument(argv) {
    const index = argv.indexOf('--workspace');
    if (index >= 0) {
        if (!argv[index + 1]) throw new Error('--workspace needs a folder.');
        return resolve(argv[index + 1]);
    }
    return process.env.KONJUGATE_AGENT_WORKSPACE ? resolve(process.env.KONJUGATE_AGENT_WORKSPACE) : defaultWorkspace();
}

export async function startServer({ argv = process.argv.slice(2), input = process.stdin, output = process.stdout, openFile } = {}) {
    const log = (text) => process.stderr.write(`[konjugate-mcp] ${text}\n`);
    const workspace = await openWorkspace(workspaceArgument(argv));
    const { version } = JSON.parse(await readFile(join(applicationPath, 'package.json'), 'utf8'));
    const engineOptions = serverEngineOptions();
    const { tools, resources, close } = createTools({ workspace, engineOptions, examplesDirectory: join(applicationPath, 'examples'), ...(openFile ? { openFile } : {}) });
    const server = createMcpServer({ serverInfo: { name: 'konjugate', title: 'Konjugate', version }, instructions: serverInstructions, tools, resources, log });
    log(`Konjugate ${version}; folder ${workspace.root}`);
    await server.serve({ input, output });
    await close();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    // The engine's own lines go to standard error; nothing the modules print may reach standard output, which is the protocol's.
    console.log = (...values) => process.stderr.write(`${values.join(' ')}\n`);
    startServer().then(() => process.exit(0), (error) => {
        process.stderr.write(`[konjugate-mcp] ${error.stack ?? error.message}\n`);
        process.exit(1);
    });
}
