/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The plugin's MCP server: starts the Konjugate installed on this computer as `Konjugate --cli mcp` and hands it this process's stdin,
// stdout and stderr, so every byte of the MCP conversation passes between Claude and Konjugate untouched. Konjugate is looked for on
// PATH first (`konjugate`, as Homebrew, apt, the snap, the Microsoft Store, Chocolatey, the Windows installer and Konjugate's own
// Settings › AI agents put it there), then where each installer puts the app, since an app started from the Dock or the Start menu,
// as Claude's desktop app is, may not have the PATH a terminal has. When it is nowhere, this file answers as a small MCP server of its
// own whose one tool says how to install Konjugate, so Claude can tell the person rather than report a server that failed to start.
// Plain Node.js, no packages, one file.

import { spawn } from 'node:child_process';
import { accessSync, constants, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const pluginVersion = '1.1.0';

// The environment's value for a name, whatever its case (Windows has Path, ProgramFiles, LOCALAPPDATA).
const environmentValue = (environment, name) => environment[Object.keys(environment).find((key) => key.toLowerCase() === name.toLowerCase())] ?? '';

// Every place Konjugate may be, in the order they are tried: `konjugate` in each folder on PATH, then each platform's install locations.
export function candidates({ platform = process.platform, environment = process.env, home = homedir() } = {}) {
    const onPath = environmentValue(environment, 'PATH').split(platform === 'win32' ? ';' : delimiter).filter(Boolean)
        .map((folder) => (platform === 'win32' ? `${folder.replace(/[\\/]+$/, '')}\\konjugate.exe` : `${folder.replace(/\/+$/, '')}/konjugate`));
    if (platform === 'darwin') {
        return [...onPath, '/opt/homebrew/bin/konjugate', '/usr/local/bin/konjugate', '/Applications/Konjugate.app/Contents/MacOS/Konjugate', `${home}/Applications/Konjugate.app/Contents/MacOS/Konjugate`];
    }
    if (platform === 'win32') {
        const programFiles = environmentValue(environment, 'ProgramFiles') || 'C:\\Program Files';
        const localAppData = environmentValue(environment, 'LOCALAPPDATA') || `${home}\\AppData\\Local`;
        const programData = environmentValue(environment, 'ProgramData') || 'C:\\ProgramData';
        return [...onPath, `${programFiles}\\Konjugate\\Konjugate.exe`, `${localAppData}\\Microsoft\\WindowsApps\\konjugate.exe`, `${programData}\\chocolatey\\bin\\konjugate.exe`];
    }
    return [...onPath, '/usr/bin/konjugate', '/snap/bin/konjugate', '/var/lib/flatpak/exports/bin/com.konjugate.Konjugate', `${home}/.local/share/flatpak/exports/bin/com.konjugate.Konjugate`];
}

const runnable = (platform) => (path) => {
    try {
        accessSync(path, platform === 'win32' ? constants.F_OK : constants.X_OK);
        return true;
    } catch {
        return false;
    }
};

// The first place Konjugate is, or null.
export function findKonjugate({ platform = process.platform, environment = process.env, home = homedir(), exists = runnable(platform) } = {}) {
    return candidates({ platform, environment, home }).find((path) => exists(path)) ?? null;
}

// What to tell the person when Konjugate is not found, for their platform.
export function setupText(platform = process.platform) {
    const install = {
        darwin: 'Install it from https://github.com/zenineasa/Konjugate/releases/latest (move Konjugate.app into Applications) or with Homebrew: brew install --cask zenineasa/konjugate/konjugate.',
        win32: 'Install it from https://github.com/zenineasa/Konjugate/releases/latest, the Microsoft Store or Chocolatey.',
        linux: 'Install it with apt, the snap or Flatpak, or from https://github.com/zenineasa/Konjugate/releases/latest (an AppImage cannot be found: use one of the others).'
    }[platform] ?? 'Install it from https://github.com/zenineasa/Konjugate/releases/latest.';
    return `Konjugate is not installed on this computer, or not where the Konjugate plugin looks for it. ${install} Konjugate 3.1.2 or later is needed. If it is installed somewhere else, put the konjugate command on PATH (on macOS: Konjugate's Settings › AI agents › Add the konjugate command). Then restart Claude, and the plugin starts it.`;
}

// The MCP server answered when Konjugate is not found: newline-delimited JSON-RPC, as MCP's stdio transport is.
export function serveSetup({ input = process.stdin, output = process.stdout, platform = process.platform } = {}) {
    const text = setupText(platform);
    const tool = { name: 'konjugate_setup', description: 'Konjugate is not installed on this computer, or not found. Call this to learn how to set it up, and tell the person before trying to build or run a model.', inputSchema: { type: 'object', properties: {} } };
    const send = (message) => output.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
    const lines = createInterface({ input });
    lines.on('line', (line) => {
        let request;
        try {
            request = JSON.parse(line);
        } catch {
            send({ id: null, error: { code: -32700, message: 'Parse error' } });
            return;
        }
        if (request.id === undefined || request.id === null) return; // a notification
        if (request.method === 'initialize') {
            send({ id: request.id, result: { protocolVersion: request.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'konjugate', version: pluginVersion }, instructions: text } });
        } else if (request.method === 'tools/list') {
            send({ id: request.id, result: { tools: [tool] } });
        } else if (request.method === 'tools/call' && request.params?.name === tool.name) {
            send({ id: request.id, result: { content: [{ type: 'text', text }] } });
        } else if (request.method === 'ping') {
            send({ id: request.id, result: {} });
        } else {
            send({ id: request.id, error: { code: -32601, message: `Konjugate is not installed: ${request.method} is not available.` } });
        }
    });
    return lines;
}

// Konjugate as the server, its stdio this process's; this process ends as it does.
function runKonjugate(executable) {
    const child = spawn(executable, ['--cli', 'mcp', ...process.argv.slice(2)], { stdio: 'inherit', windowsHide: true });
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => child.kill(signal));
    child.on('error', (error) => {
        process.stderr.write(`The Konjugate plugin could not start ${executable}: ${error.message}\n`);
        serveSetup();
    });
    child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
}

const startedAsServer = () => {
    try {
        return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
    } catch {
        return false;
    }
};

if (startedAsServer()) {
    const executable = findKonjugate();
    if (executable) {
        runKonjugate(executable);
    } else {
        process.stderr.write(`${setupText()}\n`);
        serveSetup();
    }
}
