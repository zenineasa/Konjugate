/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What an agent's client is given to start Konjugate's MCP server with this copy of the app (Settings › AI agents,
// docs/proposals/mcpServer.md, "Setting it up"): the app's own command line, `konjugate --cli mcp` (src/main.mjs, runCliMode), by the
// name that stays the same when the app updates. Needs neither Node nor npm, and the server is always the app's own version. No Electron
// here, for the tests.

import { posix, win32 } from 'node:path';

export const serverName = 'konjugate';
const serverArguments = ['--cli', 'mcp'];

// How this copy of the app was installed, and the command that starts it from outside, as each kind of install names it:
//   - a snap: /snap/bin/<name>, which snapd keeps pointing at the current revision, and runs through the snap's launcher;
//   - a Flatpak: `flatpak run <id>`;
//   - an AppImage: the .AppImage file itself (the app runs from a mount whose path changes every time it starts);
//   - the Microsoft Store's MSIX: its `konjugate.exe` execution alias, since the package's own folder is named for its version;
//   - otherwise (the macOS app, the Windows installer's, a Linux package's): the app's executable, where it was installed;
//   - not packaged (the repository): Electron, with the repository's path.
// `executable`: process.execPath; `applicationPath`: app.getAppPath(); `windowsStore`: Electron's process.windowsStore.
export function serverCommand({ executable, applicationPath, packaged = true, platform = process.platform, env = process.env, windowsStore = false }) {
    if (!packaged) return { installedAs: 'development', command: executable, args: [applicationPath, ...serverArguments] };
    if (platform === 'linux' && env.SNAP) return { installedAs: 'snap', command: posix.join('/snap/bin', env.SNAP_INSTANCE_NAME || env.SNAP_NAME || 'konjugate'), args: serverArguments };
    if (platform === 'linux' && env.FLATPAK_ID) return { installedAs: 'flatpak', command: 'flatpak', args: ['run', env.FLATPAK_ID, ...serverArguments] };
    if (platform === 'linux' && env.APPIMAGE) return { installedAs: 'appImage', command: env.APPIMAGE, args: serverArguments };
    if (platform === 'win32' && (windowsStore || /\\WindowsApps\\/i.test(executable)) && env.LOCALAPPDATA) {
        return { installedAs: 'microsoftStore', command: win32.join(env.LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'konjugate.exe'), args: serverArguments };
    }
    return { installedAs: 'installed', command: executable, args: serverArguments };
}

export function agentConnection(options) {
    const platform = options.platform ?? process.platform;
    const { installedAs, command, args } = serverCommand(options);
    const quote = platform === 'win32'
        ? (text) => (/[\s"&|<>^]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text)
        : (text) => (/^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`);
    const claudeCode = ['claude', 'mcp', 'add', serverName, '--', command, ...args].map(quote).join(' ');
    const configuration = JSON.stringify({ mcpServers: { [serverName]: { command, args } } }, null, 2);
    return { installedAs, command, args, claudeCode, configuration };
}
