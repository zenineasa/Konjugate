/* Copyright © 2026 Zenin Easa Panthakkalakath */

// `konjugate` on PATH for the macOS app dragged from its disk image (Settings › AI agents › The konjugate command,
// docs/proposals/mcpServer.md, "Listed in Claude's directory"). Homebrew's cask links the command; the Windows installer, apt, the snap and
// the Microsoft Store each put it on PATH themselves. Claude's plugin for Konjugate looks for it on PATH first
// (plugins/claude/konjugate/server.mjs), then for the app in /Applications, so for the plugin it is a convenience now; other agents'
// clients, configured by hand, still start the server by the command's name.
//
// The command is Contents/Resources/bin/konjugate (packaging/macos/bin/konjugate), a script that runs the app by its real path: a link
// straight to Contents/MacOS/Konjugate starts Electron by the link's path, where it does not find its helper apps. Settings links
// /usr/local/bin/konjugate to that script, which macOS lets only an administrator do, so it asks for the password, as VS Code's
// "Install 'code' command in PATH" does. No Electron here, for the tests.

import { lstat, readlink, realpath } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

export const commandLink = '/usr/local/bin/konjugate';
// Where a `konjugate` already on PATH may be: Homebrew's own folders (Apple silicon, then Intel), and the link Settings makes.
export const commandPlaces = ['/opt/homebrew/bin/konjugate', commandLink];

export const commandScript = (resourcesPath) => join(resourcesPath, 'bin', 'konjugate');

const resolved = async (path) => { try { return await realpath(path); } catch { return null; } };

// What Settings shows: `ready` (a `konjugate` on PATH runs this copy: `path`, and `removable` when it is the link Settings made),
// `missing` (none: offer to add it), `elsewhere` (the link Settings makes runs another copy, at `target`: offer to point it here),
// `taken` (something that is not a link is at commandLink: left alone), `moveFirst` (the app runs from its disk image or from where
// macOS moved it on first open, a path that changes), or `unavailable` (not the macOS app, or a package without the script).
export async function commandStatus({ platform = process.platform, packaged = true, executable, resourcesPath, places = commandPlaces, link = commandLink }) {
    if (platform !== 'darwin' || !packaged) return { state: 'unavailable' };
    const script = commandScript(resourcesPath);
    const scriptPath = await resolved(script);
    if (!scriptPath) return { state: 'unavailable' };
    if (/\/AppTranslocation\//.test(executable) || executable.startsWith('/Volumes/')) return { state: 'moveFirst', script };
    const ours = new Set([scriptPath, await resolved(executable)].filter(Boolean));
    for (const place of places) {
        const target = await resolved(place);
        if (target && ours.has(target)) return { state: 'ready', path: place, script, removable: place === link && await isLink(link) };
    }
    const entry = await lstat(link).catch(() => null);
    if (!entry) return { state: 'missing', script };
    if (!entry.isSymbolicLink()) return { state: 'taken', path: link, script };
    const pointsAt = await readlink(link);
    return { state: 'elsewhere', path: link, target: (await resolved(link)) ?? resolve(dirname(link), pointsAt), script };
}

async function isLink(path) {
    const entry = await lstat(path).catch(() => null);
    return Boolean(entry?.isSymbolicLink());
}

const shellQuoted = (text) => `'${text.replace(/'/g, `'\\''`)}'`;
const appleScriptString = (text) => `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

// The shell commands an administrator runs: the link made (or pointed here), or taken away only while it is still a link.
export function linkCommand(script, link = commandLink) {
    return `/bin/mkdir -p ${shellQuoted(dirname(link))} && /bin/ln -sfn ${shellQuoted(script)} ${shellQuoted(link)}`; // i18n-ignore: a shell command
}
export function unlinkCommand(link = commandLink) {
    return `if [ -L ${shellQuoted(link)} ]; then /bin/rm ${shellQuoted(link)}; fi`;
}

// osascript's arguments for running a shell command as an administrator, with the prompt macOS shows above the password.
export function administratorScript(command, prompt) {
    return ['-e', `do shell script ${appleScriptString(command)} with prompt ${appleScriptString(prompt)} with administrator privileges`]; // i18n-ignore: AppleScript for osascript; the prompt in it is translated by the caller
}

// osascript's own error when the person cancels the password prompt (-128, "User canceled.").
export const cancelledByPerson = (error) => /\(-128\)|User cancel+ed/i.test(`${error?.message ?? ''} ${error?.stderr ?? ''}`);
