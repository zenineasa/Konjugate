#!/usr/bin/env node
/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Konjugate's MCP server with plain Node and no Electron (docs/proposals/mcpServer.md, "Without the app"), for a computer that has
// Node and Konjugate's engine but not the app, such as the container a directory builds to host it (docs/glama.md):
//
//   node bin/konjugate-mcp.mjs [--workspace <folder>]
//
// The same server as the app's `konjugate --cli mcp`, over standard input and output, minus what needs the app: open_in_app,
// list_app_projects, show, get_selection, fork_run and window ids answer that this copy runs without it. The engine is
// KONJUGATE_ENGINE_PATH, or else out/engine/konjugateEngine in this checkout (where `npm run build:engine` puts it, and where
// scripts/glamaBuild.sh unpacks a release's). The folder is `~/Konjugate agent` unless --workspace (or KONJUGATE_AGENT_WORKSPACE)
// names another. Nothing imported from here may import Electron (tests/mcpPlainNode.e2e.mjs checks the whole graph).

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveEnginePath } from '../src/engineAdapter.mjs';
import { runMcpServer } from '../src/mcpServer/launch.mjs';

const applicationPath = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const engineOptions = { applicationPath, resourcesPath: '', packaged: false };

const argv = process.argv.slice(2);
if (argv.includes('--help') || argv.includes('-h')) {
    process.stderr.write('Usage: node bin/konjugate-mcp.mjs [--workspace <folder>]\n'
        + 'Konjugate\'s MCP server over standard input and output, without the app. The engine: KONJUGATE_ENGINE_PATH, or out/engine/konjugateEngine.\n');
    process.exit(0);
}
// Said once on standard error, not refused: the client still connects, lists the tools, and hears the same from any tool that runs.
if (!(await resolveEnginePath(engineOptions))) {
    process.stderr.write(`[konjugate-mcp] Konjugate's engine was not found: set KONJUGATE_ENGINE_PATH, or put it at ${resolve(applicationPath, 'out', 'engine', 'konjugateEngine')}.\n`);
}
process.exit(await runMcpServer({ argv, applicationPath, engineOptions, withoutApp: true }));
