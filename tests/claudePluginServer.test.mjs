/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The Claude plugin's MCP server launcher (plugins/claude/konjugate/server.mjs): where it looks for Konjugate on each platform, that it
// hands the MCP conversation to Konjugate byte for byte, and the setup server it answers as when Konjugate is not found.

import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { candidates, findKonjugate, serveSetup, setupText } from '../plugins/claude/konjugate/server.mjs';

const pluginDirectory = join(import.meta.dirname, '..', 'plugins', 'claude', 'konjugate');

test('the plugin starts its server as a file it ships, run by node with a plain argument', () => {
    const { mcpServers } = JSON.parse(readFileSync(join(pluginDirectory, '.mcp.json'), 'utf8'));
    assert.deepEqual(mcpServers, { konjugate: { command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/server.mjs'] } });
    // No packages: the server is one file of Node's own modules.
    const imports = [...readFileSync(join(pluginDirectory, 'server.mjs'), 'utf8').matchAll(/^import .* from '([^']+)';$/gm)].map(([, name]) => name);
    assert.ok(imports.length && imports.every((name) => name.startsWith('node:')), imports.join(', '));
    // The environment is read by name only (the directory's scan flags code that searches the whole environment as a possible credential
    // read): process.env appears only as process.env.<name>, and only for the four places to look.
    const source = readFileSync(join(pluginDirectory, 'server.mjs'), 'utf8');
    assert.deepEqual([...source.matchAll(/process\.env\b(\.\w+)?/g)].map(([, name]) => name ?? '(whole)').sort(), ['.LOCALAPPDATA', '.PATH', '.ProgramData', '.ProgramFiles']);
    assert.doesNotMatch(source, /Object\.(keys|entries|values)\(/);
    const manifest = JSON.parse(readFileSync(join(pluginDirectory, '.claude-plugin', 'plugin.json'), 'utf8'));
    assert.match(readFileSync(join(pluginDirectory, 'server.mjs'), 'utf8'), new RegExp(`const pluginVersion = '${manifest.version.replaceAll('.', '\\.')}';`));
});

test('Konjugate is looked for on PATH first, then where each platform installs it', () => {
    assert.deepEqual(candidates({ platform: 'darwin', variables: { PATH: '/usr/bin:/opt/tools/' }, home: '/Users/a' }), [
        '/usr/bin/konjugate', '/opt/tools/konjugate', '/opt/homebrew/bin/konjugate', '/usr/local/bin/konjugate',
        '/Applications/Konjugate.app/Contents/MacOS/Konjugate', '/Users/a/Applications/Konjugate.app/Contents/MacOS/Konjugate'
    ]);
    // Windows: ; between folders, and only .exe (a .cmd starts only through a shell).
    assert.deepEqual(candidates({ platform: 'win32', variables: { PATH: 'C:\\Windows;C:\\Tools\\', ProgramFiles: 'D:\\Programs', LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local' }, home: 'C:\\Users\\a' }), [
        'C:\\Windows\\konjugate.exe', 'C:\\Tools\\konjugate.exe', 'D:\\Programs\\Konjugate\\Konjugate.exe', 'C:\\Users\\a\\AppData\\Local\\Microsoft\\WindowsApps\\konjugate.exe',
        'C:\\ProgramData\\chocolatey\\bin\\konjugate.exe'
    ]);
    assert.deepEqual(candidates({ platform: 'linux', variables: { PATH: '' }, home: '/home/a' }), [
        '/usr/bin/konjugate', '/snap/bin/konjugate', '/var/lib/flatpak/exports/bin/com.konjugate.Konjugate', '/home/a/.local/share/flatpak/exports/bin/com.konjugate.Konjugate'
    ]);
    // A relative folder on PATH is never searched: it would be the working directory, in Claude Code a repository that may not be the
    // person's own. Quoted Windows folders are unquoted; a drive-relative (C:tools) or root-relative (\\tools) one is relative too.
    assert.deepEqual(candidates({ platform: 'linux', variables: { PATH: '.:bin:./tools::/opt/k/bin' }, home: '/home/a' }).slice(0, 1), ['/opt/k/bin/konjugate']);
    assert.deepEqual(candidates({ platform: 'win32', variables: { PATH: '.;tools;C:tools;\\tools;"C:\\Program Files\\K";\\\\server\\share' }, home: 'C:\\Users\\a' }).slice(0, 2),
        ['C:\\Program Files\\K\\konjugate.exe', '\\\\server\\share\\konjugate.exe']);
    const cwdKonjugate = (path) => !path.startsWith('/');
    assert.equal(findKonjugate({ platform: 'darwin', variables: { PATH: '.:bin' }, home: '/Users/a', exists: cwdKonjugate }), null);
    // The macOS app dragged into Applications is found with no command on PATH, as Claude's desktop app started from the Dock sees it.
    const app = '/Applications/Konjugate.app/Contents/MacOS/Konjugate';
    assert.equal(findKonjugate({ platform: 'darwin', variables: { PATH: '/usr/bin' }, home: '/Users/a', exists: (path) => path === app }), app);
    assert.equal(findKonjugate({ platform: 'darwin', variables: { PATH: '/usr/bin' }, home: '/Users/a', exists: (path) => path === app || path === '/usr/bin/konjugate' }), '/usr/bin/konjugate');
    assert.equal(findKonjugate({ platform: 'linux', variables: { PATH: '' }, home: '/home/a', exists: () => false }), null);
});

test('the MCP conversation passes between Claude and Konjugate unchanged, with the arguments Konjugate is started with', { skip: process.platform === 'win32' && 'a POSIX shell script stands in for Konjugate' }, async (t) => {
    const folder = mkdtempSync(join(tmpdir(), 'konjugatePluginServer-'));
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    // A stand-in Konjugate on PATH: writes its arguments to a file, then echoes its stdin to stdout and says something on stderr.
    writeFileSync(join(folder, 'konjugate'), `#!/bin/sh\nprintf '%s\\n' "$@" > '${join(folder, 'arguments')}'\necho started >&2\nexec cat\n`);
    chmodSync(join(folder, 'konjugate'), 0o755);
    const nodeFolder = execFileSync(process.execPath, ['-p', 'require("node:path").dirname(process.execPath)'], { encoding: 'utf8' }).trim();
    const child = spawn(process.execPath, [join(pluginDirectory, 'server.mjs')], { env: { PATH: `${folder}:${nodeFolder}:/usr/bin:/bin`, HOME: folder } });
    const stdout = [];
    let stderr = '';
    child.stdout.on('data', (chunk) => stdout.push(chunk));
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    // Bytes an MCP message may hold: UTF-8 beyond ASCII, escapes, and a line without its newline yet.
    const sent = Buffer.from('{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"name":"Größe — 温度 \\u0000"}}\n{"jsonrpc":"2.0","id":2,"method":"tools/list"}');
    child.stdin.end(sent);
    const code = await new Promise((resolve) => child.on('exit', resolve));
    assert.equal(code, 0);
    assert.deepEqual(Buffer.concat(stdout), sent);
    assert.equal(stderr, 'started\n');
    assert.equal(readFileSync(join(folder, 'arguments'), 'utf8'), '--cli\nmcp\n');
});

test('without Konjugate it answers as a setup server whose one tool says how to install it', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    let text = '';
    output.on('data', (chunk) => { text += chunk; });
    const lines = serveSetup({ input, output, platform: 'darwin' });
    const replies = () => text.split('\n').filter(Boolean).map((line) => JSON.parse(line));
    for (const message of [
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        { jsonrpc: '2.0', id: 2, method: 'tools/list' },
        { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'konjugate_setup', arguments: {} } },
        { jsonrpc: '2.0', id: 4, method: 'resources/list' }
    ]) input.write(`${JSON.stringify(message)}\n`);
    input.write('not json\n');
    input.end();
    await new Promise((resolve) => lines.on('close', resolve));
    const [initialize, list, call, unknown, parse] = replies();
    assert.equal(initialize.id, 1);
    assert.equal(initialize.result.protocolVersion, '2025-03-26');
    assert.deepEqual(initialize.result.capabilities, { tools: {} });
    assert.equal(initialize.result.instructions, setupText('darwin'));
    assert.deepEqual(list.result.tools.map((tool) => tool.name), ['konjugate_setup']);
    assert.equal(call.result.content[0].text, setupText('darwin'));
    assert.match(call.result.content[0].text, /brew install --cask zenineasa\/konjugate\/konjugate/);
    assert.equal(unknown.error.code, -32601);
    assert.equal(parse.error.code, -32700);
    assert.equal(replies().length, 5, 'a notification is not answered');
    for (const platform of ['win32', 'linux']) assert.match(setupText(platform), /3\.1\.2 or later/);
});
