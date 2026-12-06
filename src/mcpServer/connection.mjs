/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What an agent's client is given to start Konjugate's MCP server with this copy of the app (Settings › AI agents,
// docs/proposals/mcpServer.md, "Setting it up"): the app's own executable run as plain Node (ELECTRON_RUN_AS_NODE), with the server's
// entry inside the app. Needs neither Node nor npm, and the server is always the app's own version. No Electron here, for the tests.

import { join } from 'node:path';

export const serverName = 'konjugate';

// `executable`: the app's (process.execPath); `applicationPath`: app.getAppPath(), the app.asar of an installed app or the checkout.
export function agentConnection({ executable, applicationPath, platform = process.platform }) {
    const script = join(applicationPath, 'src', 'mcpServer', 'main.mjs');
    const env = { ELECTRON_RUN_AS_NODE: '1' };
    const quote = platform === 'win32'
        ? (text) => (/[\s"&|<>^]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text)
        : (text) => (/^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`);
    const claudeCode = ['claude', 'mcp', 'add', serverName, '--env', 'ELECTRON_RUN_AS_NODE=1', '--', executable, script].map(quote).join(' ');
    const configuration = JSON.stringify({ mcpServers: { [serverName]: { command: executable, args: [script], env } } }, null, 2);
    return { command: executable, args: [script], env, claudeCode, configuration };
}
