/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The model a person already has through a vendor's own tool (docs/proposals/assistantSignIn.md): their Claude subscription
// through Claude Code, their GitHub Copilot subscription through the Copilot CLI, or their Google account (free, or a Google AI
// Pro or Ultra plan) through the Antigravity CLI. Konjugate runs the tool as it is, signed in by the vendor's own flow, and
// never sees a token: it finds the tool, asks it who is signed in where it can, and runs it in print mode in an empty folder so
// all it can produce is the proposal: with no tools and the person's own customisations left out for Claude Code and Copilot;
// for the Antigravity CLI, which has no way to leave them out, with every action refused instead (see antigravityProvider).
//
// Claude Code is signed in for Konjugate on its own: it runs with CLAUDE_CONFIG_DIR set to a folder of Konjugate's (in its user
// data), so signing in, switching account or signing out from Konjugate's settings never touches the Claude Code a person uses
// in a terminal, and the person's own settings, CLAUDE.md and history there stay out of it.
//
// This is how a desktop app such as Orchestrator offers a person's Claude subscription: the unmodified Claude Code, signed in
// by Claude Code's own login, which Anthropic's terms allow a platform to host. Where those terms are unclear (an app using
// Claude Code as the model behind one of its features), the maintainer chose to offer it (docs/proposals/assistantSignIn.md).

import { spawn as spawnProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { access, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { constants, existsSync, readFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { AssistantProviderError } from './assistantProviders.mjs';
import { messagePart, t } from './i18n.mjs';
import { usageFrom } from './assistantUsage.mjs';
import { claudeLimitReached } from './assistantFailure.mjs';
import { assistantInstructions, claudeOutputSchema, parseProposalText, requestPrompt, historyText, withPictures } from './aiRemoteProviders.mjs';

const maximumOutputCharacters = 2_000_000;
const maximumStderrCharacters = 4000;

// Where each tool's installers put it, besides the PATH: an app opened from the Finder or the Dock has a short PATH. Without
// `installFolders`, only the PATH.
function candidateFolders({ platform, home, env, installFolders = true }) {
    const fromPath = String(env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean);
    if (!installFolders) return fromPath;
    if (platform === 'win32') {
        const local = env.LOCALAPPDATA ?? join(home, 'AppData', 'Local');
        const roaming = env.APPDATA ?? join(home, 'AppData', 'Roaming');
        return [...fromPath, join(home, '.local', 'bin'), join(local, 'Programs', 'claude'), join(roaming, 'npm'), join(local, 'Microsoft', 'WinGet', 'Links'), join(local, 'agy', 'bin')];
    }
    // ~/.gemini/bin is where an Antigravity CLI installed before its own installer moved to ~/.local/bin lives (seen with 1.5.22).
    return [...fromPath, join(home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', join(home, '.npm-global', 'bin'), join(home, '.volta', 'bin'), '/usr/bin', join(home, '.gemini', 'bin')];
}

const shellQuote = (text) => `'${String(text).replaceAll("'", "'\\''")}'`;

// Terminals a Linux desktop may have, each with the option that runs a command in it, the distribution's choice first.
const linuxTerminals = Object.freeze([['x-terminal-emulator', '-e'], ['gnome-terminal', '--'], ['konsole', '-e'], ['xfce4-terminal', '-x'], ['xterm', '-e']]);

// `env`: the environment the tools are looked for in and run with, or a function giving it each time (one that changes while the app
// runs). `installFolders: false` looks only on its PATH, not where the tools' installers put them.
// The script an npm launcher (a .cmd written by npm's cmd-shim) starts with Node, as a path relative to the launcher's folder,
// or null when `text` is not such a launcher.
export function npmShimScript(text) {
    const found = /"%dp0%\\([^"%]+\.(?:js|cjs|mjs))"/i.exec(String(text ?? ''));
    return found ? found[1] : null;
}

export function createVendorToolRunner({ spawn = spawnProcess, platform = process.platform, home = homedir(), env = process.env, installFolders = true, readText = (path) => readFileSync(path, 'utf8'), exists = existsSync } = {}) {
    const environment = typeof env === 'function' ? env : () => env;
    const names = (tool) => (platform === 'win32' ? [`${tool}.exe`, `${tool}.cmd`] : [tool]);
    // The tool's executable, or null when it is not installed where its installers put it.
    async function find(tool) {
        for (const folder of [...new Set(candidateFolders({ platform, home, env: environment(), installFolders }))]) {
            for (const name of names(tool)) {
                const path = join(folder, name);
                try {
                    await access(path, platform === 'win32' ? constants.F_OK : constants.X_OK);
                    return path;
                } catch { /* not here */ }
            }
        }
        return null;
    }
    // Starts a program that outlives the request (a terminal window), resolving once it has started.
    const launch = (command, args, options = {}) => new Promise((resolve, reject) => {
        const child = spawn(command, args, { env: environment(), detached: true, stdio: 'ignore', ...options });
        child.once('error', reject);
        child.once('spawn', () => { child.unref?.(); resolve(true); });
    });
    // What to start for `path` with `args`, and whether through a shell. A .cmd needs cmd.exe on Windows, which would rewrite the
    // arguments (quotes, % and ^) and refuses a command line over 8,191 characters, too short for Claude Code's instructions and
    // schema. An npm launcher only starts a Node script, so that script is run with the launcher's own node.exe, or Node on the PATH,
    // and no shell. Any other .cmd still goes through cmd.exe; every argument here is Konjugate's own, never the person's text.
    function direct(path, args) {
        if (platform !== 'win32' || !/\.cmd$/i.test(path)) return [path, args, false];
        let script = null;
        try { script = npmShimScript(readText(path)); } catch { /* unreadable: run through the shell */ }
        if (!script) return [path, args, true];
        const folder = dirname(path);
        const node = join(folder, 'node.exe');
        return [exists(node) ? node : 'node', [join(folder, script), ...args], false];
    }
    return Object.freeze({
        platform, home, find,
        // Opens a terminal window of the person's own running `path` in the folder `cwd`, for a tool that signs in only in an
        // interactive session (the Antigravity CLI). Resolves once the window is asked for; what is done there is the person's.
        // On a Mac, a .command file opens in the person's own terminal app, with no permission to control another app asked.
        async openTerminal(path, { cwd, title = t('vendorTools.antigravity.terminalTitle') } = {}) {
            if (platform === 'darwin') {
                const script = join(cwd, `${title.replace(/[^\w -]/g, '')}.command`);
                await writeFile(script, `#!/bin/sh\ncd ${shellQuote(cwd)} && exec ${shellQuote(path)}\n`, { mode: 0o700 });
                return launch('/usr/bin/open', [script], { cwd });
            }
            if (platform === 'win32') {
                // A detached program gets a console window of its own on Windows, so the tool is started directly, with no command
                // line for cmd.exe to read (which would expand any %…% in a folder's name). A .cmd needs cmd.exe; one whose path
                // cmd.exe would read differently is not run.
                if (!/\.cmd$/i.test(path)) return launch(path, [], { cwd, windowsHide: false });
                if (/[%"^&|<>!]/.test(path)) throw new AssistantProviderError(t('vendorTools.terminalCannotOpen'), 'terminalUnavailable');
                return launch(environment().ComSpec ?? 'cmd.exe', ['/d', '/c', path], { cwd, windowsHide: false });
            }
            for (const [terminal, option] of linuxTerminals) {
                const found = await find(terminal);
                if (found) return launch(found, [option, path], { cwd });
            }
            throw new AssistantProviderError(t('vendorTools.noTerminal'), 'terminalUnavailable');
        },
        // Runs it, giving `stdin`, telling `onLine` each line of its output as it comes (and `onErrorLine` each line of its error
        // output), and resolving to { code, stdout, stderr } (stdout only when there is no `onLine`). Ended by `signal` or after
        // `timeoutMilliseconds`. `extraEnv` adds to the environment for this run.
        run(path, args, { stdin = '', cwd, onLine, onErrorLine, signal, timeoutMilliseconds = 30_000, extraEnv = {} } = {}) {
            return new Promise((resolve, reject) => {
                if (signal?.aborted) { reject(new DOMException('The request was cancelled.', 'AbortError')); return; }
                const [command, commandArgs, shell] = direct(path, args);
                const child = spawn(command, commandArgs, { cwd, env: { ...environment(), ...extraEnv }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell });
                let stdout = '';
                let stderr = '';
                let pending = '';
                let ended = null;
                const stop = (reason) => { ended ??= reason; child.kill(); };
                const onAbort = () => stop('cancelled');
                signal?.addEventListener('abort', onAbort, { once: true });
                const timer = setTimeout(() => stop('timedOut'), timeoutMilliseconds);
                child.stdout.setEncoding('utf8');
                child.stdout.on('data', (chunk) => {
                    if (!onLine) { stdout += chunk; return; }
                    pending += chunk;
                    let newline;
                    while ((newline = pending.indexOf('\n')) >= 0) {
                        const line = pending.slice(0, newline).replace(/\r$/, '');
                        pending = pending.slice(newline + 1);
                        try { onLine(line); } catch (error) { ended ??= error; child.kill(); }
                    }
                });
                child.stderr.setEncoding('utf8');
                child.stderr.on('data', (chunk) => {
                    stderr = (stderr + chunk).slice(-maximumStderrCharacters);
                    // An installer or a sign-in says what it is doing on either stream; `onErrorLine` hears the other one.
                    if (onErrorLine) for (const line of chunk.split('\n')) if (line.trim()) onErrorLine(line.replace(/\r$/, ''));
                });
                child.on('error', (error) => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); reject(error); });
                child.on('close', (code) => {
                    clearTimeout(timer);
                    signal?.removeEventListener('abort', onAbort);
                    if (onLine && pending.trim() && !ended) {
                        try { onLine(pending); } catch (error) { ended = error; }
                    }
                    if (ended === 'cancelled') reject(new DOMException('The request was cancelled.', 'AbortError'));
                    else if (ended === 'timedOut') reject(new AssistantProviderError(messagePart('vendorTools.timedOut'), 'requestTimedOut'));
                    else if (ended instanceof Error) reject(ended);
                    else resolve({ code, stdout, stderr });
                });
                child.stdin.on('error', () => { /* a tool that exits without reading its input */ });
                child.stdin.end(stdin);
            });
        }
    });
}

// Installing a tool runs its vendor's own published installer, as the vendor publishes it: Konjugate does not download,
// repackage or pin the tool, so it stays the vendor's own, unmodified and kept up to date by the vendor. Both installers put
// the tool in the person's own folders without administrator rights. `installer(platform)` gives { command, args, source,
// extraEnv } for this computer, or null where the vendor publishes none Konjugate can run.
async function runInstaller({ runner, installer, signal, onOutput }) {
    const plan = installer(runner.platform);
    if (!plan) throw new AssistantProviderError(messagePart('vendorTools.cannotInstallHere'), 'installUnavailable');
    const { code, stderr } = await runner.run(plan.command, plan.args, {
        signal, onLine: onOutput, onErrorLine: onOutput, extraEnv: plan.extraEnv ?? {}, timeoutMilliseconds: 10 * 60_000
    });
    if (code !== 0) throw new AssistantProviderError(lastLine(stderr) ? messagePart('vendorTools.installerSaid', { reason: lastLine(stderr) }) : messagePart('vendorTools.installerCode', { code: String(code) }), 'installFailed');
    return true;
}

// Signing in with the tool's own sign-in command, which opens the vendor's page in the browser; what it prints (a link or a
// code to enter) is passed on through `onOutput`, so the page can show it. Five minutes at most.
async function runToolSignIn({ runner, path, args, signal, onOutput, extraEnv = {} }) {
    const { code, stderr } = await runner.run(path, args, { signal, onLine: onOutput, onErrorLine: onOutput, extraEnv, timeoutMilliseconds: 5 * 60_000 });
    if (code !== 0) throw new AssistantProviderError(lastLine(stderr) ? messagePart('vendorTools.signInSaid', { reason: lastLine(stderr) }) : messagePart('vendorTools.signInCode', { code: String(code) }), 'toolSignInFailed');
    return true;
}

// Claude Code's /usage, as it says it ("Current session: 16% used · resets Nov 28 at 11:50pm (Asia/Calcutta)", one line for
// the session and one for each weekly limit): each limit with how much is used and when it resets, in Claude Code's own words.
// A line it does not recognise is left out; null when there is none, so a change in the wording hides the meter, not the panel.
export function parsePlanUsage(text) {
    const windows = [];
    for (const line of String(text ?? '').split('\n')) {
        const match = /^\s*(Current session|Current week(?: \(([^)]+)\))?)\s*:\s*(\d+(?:\.\d+)?)% used(?:\s*·\s*resets (.+?))?\s*$/i.exec(line);
        if (!match) continue;
        const session = /session/i.test(match[1]);
        windows.push({
            kind: session ? 'session' : 'week', label: session ? 'Session (5 h)' : match[2] && !/^all models$/i.test(match[2]) ? `Week, ${match[2]}` : 'Week',
            percent: Math.min(100, Number(match[3])), resets: (match[4] ?? '').trim()
        });
    }
    return windows.length ? { windows } : null;
}

const lastLine = (text) => String(text ?? '').trim().split('\n').filter(Boolean).at(-1)?.slice(0, 300) ?? '';

// An empty folder of its own for each run, so the tool reads no project and writes nowhere that matters.
async function inEmptyFolder(task) {
    const folder = await mkdtemp(join(tmpdir(), 'konjugate-assistant-'));
    try { return await task(folder); } finally { await rm(folder, { recursive: true, force: true }).catch(() => {}); }
}

// Anthropic's published installers for Claude Code: into ~/.local, no administrator rights, updating itself.
function claudeInstaller(platform) {
    return platform === 'win32'
        ? { command: 'powershell.exe', args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', 'irm https://claude.ai/install.ps1 | iex'], source: 'https://claude.ai/install.ps1' }
        : { command: '/bin/bash', args: ['-c', 'curl -fsSL https://claude.ai/install.sh | bash'], source: 'https://claude.ai/install.sh' };
}

// GitHub's published installers for the Copilot CLI: its script puts it in ~/.local/bin for a person who is not root (PREFIX
// says so outright), and on Windows GitHub publishes it through WinGet.
function copilotInstaller(platform, home) {
    return platform === 'win32'
        ? { command: 'winget', args: ['install', '--id', 'GitHub.Copilot', '--exact', '--silent', '--accept-source-agreements', '--accept-package-agreements'], source: 'winget: GitHub.Copilot' }
        : { command: '/bin/bash', args: ['-c', 'curl -fsSL https://gh.io/copilot-install | bash'], source: 'https://gh.io/copilot-install', extraEnv: { PREFIX: join(home, '.local') } };
}

// Google's published installers for the Antigravity CLI: into ~/.local/bin (%LOCALAPPDATA%\agy\bin on Windows), without
// administrator rights; `agy update` updates it.
function antigravityInstaller(platform) {
    return platform === 'win32'
        ? { command: 'powershell.exe', args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', 'irm https://antigravity.google/cli/install.ps1 | iex'], source: 'https://antigravity.google/cli/install.ps1' }
        : { command: '/bin/bash', args: ['-c', 'curl -fsSL https://antigravity.google/cli/install.sh | bash'], source: 'https://antigravity.google/cli/install.sh' };
}

// Claude Code gives the schema to the API as the input of its StructuredOutput tool, and a tool's input must be an object,
// so the proposal-or-clarification choice goes one level down, in `response`.
export function claudeCodeSchema(operationSchema) {
    const { anyOf, oneOf, $defs, ...root } = claudeOutputSchema(operationSchema);
    const choice = anyOf ?? oneOf;
    return {
        type: 'object', additionalProperties: false, required: ['response'],
        properties: { response: choice ? { anyOf: choice } : root },
        ...($defs ? { $defs } : {})
    };
}

const claudeCodeModels = Object.freeze([
    { id: 'default', get name() { return t('vendorTools.claudeCode.defaultModel'); } },
    { id: 'fable', name: 'Claude Fable' },
    { id: 'opus', name: 'Claude Opus' },
    { id: 'sonnet', name: 'Claude Sonnet' },
    { id: 'haiku', name: 'Claude Haiku' }
]);

// An account's id: 'default' for the first (configDirectory), a UUID for each added one (a folder of accountsDirectory).
export const defaultToolAccount = 'default';
const accountIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const accountFile = 'konjugateAccount.json';

// `configDirectory`: Konjugate's own Claude Code sign-in (CLAUDE_CONFIG_DIR); without one, the Claude Code of the terminal.
// `accountsDirectory`: with it, Konjugate keeps any number of Claude accounts (a work and a personal one, say), each a
// CLAUDE_CONFIG_DIR of its own in a folder there, named by the email it is signed in as; `configDirectory` is then the account
// Konjugate kept before there could be several (id `default`), listed while its folder is there. A request names the account
// it runs as (`configuration.toolAccount`, which the main process sets from the person's choice); without one, the first.
function claudeCodeProvider({ runner, configDirectory = null, accountsDirectory = null, uuidFactory = randomUUID }) {
    const several = Boolean(configDirectory && accountsDirectory);
    const notInstalled = () => new AssistantProviderError(messagePart('vendorTools.claudeCode.notInstalled'), 'toolNotInstalled');
    const notSignedIn = () => new AssistantProviderError(configDirectory
        ? messagePart('vendorTools.claudeCode.accountNotSignedIn')
        : messagePart('vendorTools.claudeCode.notSignedIn'), 'toolNotSignedIn');
    const noAccount = () => new AssistantProviderError(messagePart('vendorTools.claudeCode.noAccount'), 'toolNotSignedIn');
    const executable = async () => (await runner.find('claude')) ?? Promise.reject(notInstalled());
    const unknownAccount = () => new AssistantProviderError(messagePart('vendorTools.claudeCode.unknownAccount'), 'toolAccountNotFound');
    const exists = (folder) => access(folder).then(() => true, () => false);
    const folderOf = (account) => {
        if (!several || account === defaultToolAccount) return configDirectory;
        if (!accountIdPattern.test(account ?? '')) throw unknownAccount();
        return join(accountsDirectory, account);
    };
    // Every account kept, oldest first: the one from before (when its folder is there), then each added.
    const accountFolders = async () => {
        if (!several) return [];
        const entries = await readdir(accountsDirectory, { withFileTypes: true }).catch(() => []);
        const added = await Promise.all(entries.filter((entry) => entry.isDirectory() && accountIdPattern.test(entry.name)).map(async (entry) => {
            const folder = join(accountsDirectory, entry.name);
            let createdAt = 0;
            try { createdAt = Number(JSON.parse(await readFile(join(folder, accountFile), 'utf8')).createdAt) || 0; } catch { /* made before the file */ }
            return { id: entry.name, folder, createdAt };
        }));
        added.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
        return [...(await exists(configDirectory) ? [{ id: defaultToolAccount, folder: configDirectory, createdAt: 0 }] : []), ...added];
    };
    // The environment a run gets: the account's folder (private to the person). With one folder only, it is made when missing;
    // with several, an account must be there (made by a sign-in, gone once removed), and with none named, the first kept.
    const ownEnv = async (account) => {
        if (!configDirectory) return {};
        if (!several) {
            await mkdir(configDirectory, { recursive: true, mode: 0o700 });
            return { CLAUDE_CONFIG_DIR: configDirectory };
        }
        if (!account) {
            const [first] = await accountFolders();
            if (!first) throw noAccount();
            return { CLAUDE_CONFIG_DIR: first.folder };
        }
        const folder = folderOf(account);
        if (!(await exists(folder))) throw unknownAccount();
        return { CLAUDE_CONFIG_DIR: folder };
    };
    // Who is signed in, from Claude Code itself (`claude auth status`, JSON, exit 1 when signed out). Reads no file.
    const status = async (path, extraEnv) => {
        const { code, stdout } = await runner.run(path, ['auth', 'status'], { timeoutMilliseconds: 15_000, extraEnv });
        const said = JSON.parse(stdout);
        const signedIn = code === 0 && said.loggedIn === true && said.authMethod !== 'none';
        return { signedIn, account: signedIn ? String(said.email ?? '') : '', plan: signedIn ? String(said.subscriptionType ?? said.planTier ?? '') : '' };
    };
    return {
        // `shortName` is the model's own name, kept in every language; `through` says how it is reached, on its card.
        id: 'claudeCode', get name() { return t('vendorTools.claudeCode.name'); }, shortName: 'Claude', get through() { return t('vendorTools.claudeCode.through'); }, defaultEndpoint: '', defaultTimeoutSeconds: 180,
        credentialRequired: false, locality: 'online', vendorTool: 'claude',
        get toolDescription() { return t('vendorTools.claudeCode.description'); },
        installer: claudeInstaller,
        get installNotice() { return t('vendorTools.claudeCode.installNotice'); },
        async install({ signal, onOutput }) { return runInstaller({ runner, installer: claudeInstaller, signal, onOutput }); },
        ownSignIn: Boolean(configDirectory),
        multipleAccounts: several,
        // Signs an account in again (`account`), or, with none named and several kept, signs in a new account in a folder of
        // its own: { account } is the one signed in. A new account whose sign-in does not finish is not kept.
        async signInWithTool({ signal, onOutput, account } = {}) {
            const path = await executable();
            if (!several || account) {
                await runToolSignIn({ runner, path, args: ['auth', 'login'], signal, onOutput, extraEnv: await ownEnv(account) });
                return { account: account ?? (several ? null : defaultToolAccount) };
            }
            const id = uuidFactory();
            if (!accountIdPattern.test(id)) throw new Error('An account id must be a UUID.'); // i18n-ignore: for the code calling it (misuse of an API), not for a person
            const folder = join(accountsDirectory, id);
            await mkdir(folder, { recursive: true, mode: 0o700 });
            await writeFile(join(folder, accountFile), JSON.stringify({ createdAt: Date.now() }), { mode: 0o600 });
            try {
                await runToolSignIn({ runner, path, args: ['auth', 'login'], signal, onOutput, extraEnv: { CLAUDE_CONFIG_DIR: folder } });
            } catch (error) {
                await rm(folder, { recursive: true, force: true });
                throw error;
            }
            return { account: id };
        },
        // Signs one of Konjugate's Claude Code accounts out (only Konjugate's, each with its own folder).
        async signOutOfTool({ signal, account } = {}) {
            const { code, stderr } = await runner.run(await executable(), ['auth', 'logout'], { signal, extraEnv: await ownEnv(account), timeoutMilliseconds: 30_000 });
            if (code !== 0) throw new AssistantProviderError(lastLine(stderr) ? messagePart('vendorTools.signOutSaid', { reason: lastLine(stderr) }) : messagePart('vendorTools.signOutCode', { code: String(code) }), 'toolSignOutFailed');
            return true;
        },
        // Forgets an account: signed out first (the sign-in may be kept outside its folder, in the system's keychain), then its
        // folder removed. Any account can be; signing in again later makes a new one.
        async removeAccount({ account, signal }) {
            if (!several) throw new AssistantProviderError(messagePart('vendorTools.claudeOneAccount'), 'toolAccountsUnavailable');
            const folder = folderOf(account);
            if (!(await exists(folder))) throw unknownAccount();
            const path = await runner.find('claude');
            if (path) await runner.run(path, ['auth', 'logout'], { signal, extraEnv: { CLAUDE_CONFIG_DIR: folder }, timeoutMilliseconds: 30_000 }).catch(() => null);
            await rm(folder, { recursive: true, force: true });
            return true;
        },
        // How much of the plan's limits is used, from Claude Code's own /usage: a local command that asks the model nothing and
        // costs nothing, so Konjugate never needs the sign-in's token to show it.
        async planUsage({ signal, account } = {}) {
            const path = await executable();
            const extraEnv = await ownEnv(account);
            const { code, stdout } = await inEmptyFolder((cwd) => runner.run(path, ['-p', '/usage', '--output-format', 'json'], { cwd, signal, extraEnv, timeoutMilliseconds: 30_000 }));
            if (code !== 0) return null;
            let said;
            try { said = JSON.parse(stdout); } catch { return null; }
            return parsePlanUsage(typeof said?.result === 'string' ? said.result : '');
        },
        // Who is signed in for Konjugate; and, when no one is, who is signed in to the terminal's Claude Code (`elsewhere`), so
        // the person knows signing in here is a step of its own.
        // With several accounts possible, `accounts` lists each kept: { id, signedIn, account (the email), plan }, and the tool is
        // signed in when any of them is, as the first of those (`account`, `plan`). When none is, who is signed in to the
        // terminal's Claude Code (`elsewhere`), so the person knows signing in here is a step of its own.
        async detect() {
            const path = await runner.find('claude');
            if (!path) return { installed: false };
            try {
                let own;
                let listed = {};
                if (several) {
                    const accounts = await Promise.all((await accountFolders()).map(async (item) => ({
                        id: item.id, ...(await status(path, { CLAUDE_CONFIG_DIR: item.folder }).catch(() => ({ signedIn: null, account: '', plan: '' })))
                    })));
                    const signed = accounts.find((item) => item.signedIn === true);
                    own = signed ? { signedIn: true, account: signed.account, plan: signed.plan } : { signedIn: false, account: '', plan: '' };
                    listed = { accounts };
                } else {
                    own = await status(path, await ownEnv());
                }
                if (configDirectory && !own.signedIn) {
                    const terminal = await status(path, {}).catch(() => null);
                    if (terminal?.signedIn) return { installed: true, ...own, ...listed, elsewhere: terminal.account || 'an account' };
                }
                return { installed: true, ...own, ...listed };
            } catch {
                return { installed: true, signedIn: null };
            }
        },
        // What each of Claude Code's model names stands for now, for an account: { default: 'claude-opus-5-5', fable: …, … }. Each is
        // read from the first line of a run of the local /usage command with that name (observed with Claude Code 2.1.332: `num_turns`
        // 0, `total_cost_usd` 0), so the model is asked nothing. A name Claude Code does not say is left out.
        async resolveModels({ signal, account } = {}) {
            const path = await executable();
            const extraEnv = await ownEnv(account);
            const one = async ({ id }) => {
                let found = '';
                const onLine = (line) => {
                    if (found || !line.trim()) return;
                    try {
                        const event = JSON.parse(line);
                        if (event.type === 'system' && event.subtype === 'init' && typeof event.model === 'string') found = event.model.slice(0, 200);
                    } catch { /* not a line of JSON */ }
                };
                const args = ['-p', '/usage', '--output-format', 'stream-json', '--verbose', ...(id === 'default' ? [] : ['--model', id])];
                await inEmptyFolder((cwd) => runner.run(path, args, { cwd, signal, onLine, extraEnv, timeoutMilliseconds: 30_000 })).catch(() => null);
                return [id, found];
            };
            return Object.fromEntries((await Promise.all(claudeCodeModels.map(one))).filter(([, model]) => model));
        },
        // Claude Code's own model names (`--model`), each the latest of its kind, so the list does not age with each release;
        // "default" leaves the choice to Claude Code and the plan. Which a plan offers is the plan's.
        knownModels: claudeCodeModels,
        async listModels() {
            await executable();
            return claudeCodeModels.map((model) => ({ ...model }));
        },
        suggestModel: () => 'default',
        async testConnection({ configuration } = {}) {
            const path = await runner.find('claude');
            if (!path) throw notInstalled();
            const said = await status(path, await ownEnv(configuration?.toolAccount)).catch(() => ({ signedIn: null }));
            if (said.signedIn === false) throw notSignedIn();
            return { connected: true, provider: 'claudeCode', modelCount: 4 };
        },
        // Every model a Claude plan offers reads pictures; Claude Code takes them as content blocks of a stream-JSON message.
        readsImages: async () => true,
        async generateProposal({ configuration, context, request, history, repair, signal, operationSchema, onEvent, pictures = [] }) {
            const path = await executable();
            const prompt = historyText(history) + requestPrompt(context, request, repair);
            const args = [
                '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
                // Pictures of pages without text go as one stream-JSON user message (the words, then each picture captioned); a request
                // without them is the prompt itself, as text.
                ...(pictures.length ? ['--input-format', 'stream-json'] : []),
                // No tools: Claude Code then has only its StructuredOutput tool, which the JSON schema needs, and a few turns for it.
                '--tools', '', '--json-schema', JSON.stringify(claudeCodeSchema(operationSchema)), '--max-turns', '4',
                // The instructions as the system prompt, without the schema: --json-schema enforces it and shows it to the model.
                '--system-prompt', assistantInstructions(operationSchema, { includeSchema: false }),
                // The person's own CLAUDE.md, hooks, skills, plugins and MCP servers stay out; the sign-in stays in (which --bare would drop).
                '--safe-mode',
                ...(configuration.model && configuration.model !== 'default' ? ['--model', configuration.model] : [])
            ];
            let output = '';
            let result = null;
            let failure = '';
            const onLine = (line) => {
                if (!line.trim()) return;
                let event;
                try { event = JSON.parse(line); } catch { return; }
                // The run's first line names the exact model the alias (or the plan's default) became.
                if (event.type === 'system' && event.subtype === 'init' && typeof event.model === 'string') onEvent?.({ type: 'model', id: event.model.slice(0, 200) });
                if (event.type === 'stream_event') {
                    const delta = event.event?.type === 'content_block_delta' ? event.event.delta : null;
                    const text = delta?.type === 'text_delta' ? delta.text : delta?.type === 'input_json_delta' ? delta.partial_json : '';
                    if (text) {
                        output += text;
                        if (output.length > maximumOutputCharacters) throw new AssistantProviderError(messagePart('vendorTools.responseTooLarge'), 'responseTooLarge');
                        onEvent?.({ type: 'output', text });
                    } else if (delta?.type === 'thinking_delta' && delta.thinking) {
                        onEvent?.({ type: 'thinking', text: delta.thinking });
                    } else onEvent?.({ type: 'activity' });
                } else if (event.type === 'assistant' && event.error) {
                    failure = event.error;
                } else if (event.type === 'result') {
                    result = event;
                    const used = usageFrom.anthropic(event.usage, event.total_cost_usd);
                    if (used) onEvent?.({ type: 'usage', usage: used });
                } else onEvent?.({ type: 'activity' });
            };
            const extraEnv = await ownEnv(configuration.toolAccount);
            const { code, stderr } = await inEmptyFolder((cwd) => runner.run(path, args, {
                cwd, signal, onLine, extraEnv, timeoutMilliseconds: 20 * 60_000,
                stdin: pictures.length ? `${JSON.stringify({ type: 'user', message: { role: 'user', content: withPictures.anthropic(prompt, pictures) } })}\n` : prompt
            }));
            if (failure === 'authentication_failed') throw notSignedIn();
            // The plan's limit reached, said plainly with when it resets, so the panel can offer what can be done meanwhile.
            const limited = (said) => {
                const limit = claudeLimitReached(said) ?? (failure === 'rate_limit' ? { resets: '' } : null);
                return limit && new AssistantProviderError(limit.resets ? messagePart('vendorTools.claudeCode.limitResets', { resets: limit.resets }) : messagePart('vendorTools.claudeCode.limitReached'), 'planLimitReached');
            };
            if (!result) throw limited(stderr) ?? new AssistantProviderError(lastLine(stderr) ? messagePart('vendorTools.claudeCode.stoppedSaying', { reason: lastLine(stderr) }) : messagePart('vendorTools.claudeCode.stoppedWithCode', { code: String(code) }), 'providerHttpError');
            if (result.is_error || result.subtype !== 'success') {
                const said = typeof result.result === 'string' ? result.result : (result.errors ?? []).join(' ');
                const limit = limited(said);
                if (limit) throw limit;
                throw new AssistantProviderError(messagePart('vendorTools.claudeCodeCouldNotAnswer', { reason: String(said || result.subtype).slice(0, 300) }), 'providerHttpError');
            }
            // The schema-checked answer when Claude Code gives one (inside `response`, see claudeCodeSchema); its text otherwise.
            // The host validates either way.
            const structured = result.structured_output?.response ?? result.structured_output;
            return parseProposalText(structured != null ? JSON.stringify(structured) : result.result);
        }
    };
}

// The GitHub login a Copilot CLI folder (COPILOT_HOME) is signed in as, from its config.json (`lastLoggedInUser.login`; the file
// starts with // comments). The token itself is in the system's credential store, which Konjugate does not read. Empty when the
// folder names none.
export async function copilotLogin(folder) {
    try {
        const text = await readFile(join(folder, 'config.json'), 'utf8');
        const said = JSON.parse(text.split('\n').filter((line) => !line.trimStart().startsWith('//')).join('\n'));
        const login = said?.lastLoggedInUser?.login;
        return typeof login === 'string' && /^[A-Za-z0-9-]{1,39}$/.test(login) ? login : '';
    } catch {
        return '';
    }
}

// `accountsDirectory`: Konjugate's own Copilot accounts, each a COPILOT_HOME of its own, listed once its sign-in has named a
// GitHub login. Observed with Copilot CLI 1.0.117: a folder signed in as one login runs as that login, while a folder that
// names none runs as some login the credential store holds, so an account is only offered once it names one. Without any, the
// Copilot CLI of the terminal is used, as before. The CLI has no command to sign out, so Remove forgets the folder and the
// login stays in the credential store until it is revoked at GitHub.
function copilotProvider({ runner, accountsDirectory = null, uuidFactory = randomUUID }) {
    const notInstalled = () => new AssistantProviderError(messagePart('vendorTools.copilot.notInstalled'), 'toolNotInstalled');
    const notSignedIn = () => new AssistantProviderError(messagePart('vendorTools.copilot.notSignedIn'), 'toolNotSignedIn');
    const executable = async () => (await runner.find('copilot')) ?? Promise.reject(notInstalled());
    const unknownAccount = () => new AssistantProviderError(messagePart('vendorTools.copilot.unknownAccount'), 'toolAccountNotFound');
    const folderOf = (account) => {
        if (!accountIdPattern.test(account ?? '')) throw unknownAccount();
        return join(accountsDirectory, account);
    };
    // Every account kept that names a login, oldest first.
    const accounts = async () => {
        if (!accountsDirectory) return [];
        const entries = await readdir(accountsDirectory, { withFileTypes: true }).catch(() => []);
        const found = await Promise.all(entries.filter((entry) => entry.isDirectory() && accountIdPattern.test(entry.name)).map(async (entry) => {
            const folder = join(accountsDirectory, entry.name);
            let createdAt = 0;
            try { createdAt = Number(JSON.parse(await readFile(join(folder, accountFile), 'utf8')).createdAt) || 0; } catch { /* made before the file */ }
            return { id: entry.name, folder, createdAt, login: await copilotLogin(folder) };
        }));
        return found.filter((item) => item.login).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    };
    // The environment a request runs with: the account named, or the first kept; none kept, the terminal's Copilot CLI.
    const ownEnv = async (account) => {
        if (!accountsDirectory) return {};
        const kept = await accounts();
        const chosen = account ? kept.find((item) => item.id === account) : kept[0];
        if (account && !chosen) throw unknownAccount();
        return chosen ? { COPILOT_HOME: chosen.folder } : {};
    };
    return {
        id: 'copilotCli', name: 'GitHub Copilot', defaultEndpoint: '', defaultTimeoutSeconds: 180,
        credentialRequired: false, locality: 'online', vendorTool: 'copilot',
        get toolDescription() { return t('vendorTools.copilot.description'); },
        installer: (platform) => copilotInstaller(platform, runner.home),
        get installNotice() { return t('vendorTools.copilot.installNotice'); },
        async install({ signal, onOutput }) { return runInstaller({ runner, installer: (platform) => copilotInstaller(platform, runner.home), signal, onOutput }); },
        multipleAccounts: Boolean(accountsDirectory),
        get removalNote() { return t('vendorTools.copilot.removalNote'); },
        // With accounts of its own, a sign-in naming none adds one in a folder of its own ({ account }); one that does not
        // finish, or names no login, or a login Konjugate already has, is not kept. Naming one signs it in again.
        async signInWithTool({ signal, onOutput, account } = {}) {
            const path = await executable();
            if (!accountsDirectory) {
                await runToolSignIn({ runner, path, args: ['login', '--web-flow'], signal, onOutput });
                return { account: null };
            }
            if (account) {
                const folder = folderOf(account);
                await access(folder).catch(() => { throw unknownAccount(); });
                await runToolSignIn({ runner, path, args: ['login', '--web-flow'], signal, onOutput, extraEnv: { COPILOT_HOME: folder } });
                return { account };
            }
            const kept = await accounts();
            const id = uuidFactory();
            if (!accountIdPattern.test(id)) throw new Error('An account id must be a UUID.'); // i18n-ignore: for the code calling it (misuse of an API), not for a person
            const folder = join(accountsDirectory, id);
            await mkdir(folder, { recursive: true, mode: 0o700 });
            await writeFile(join(folder, accountFile), JSON.stringify({ createdAt: Date.now() }), { mode: 0o600 });
            try {
                await runToolSignIn({ runner, path, args: ['login', '--web-flow'], signal, onOutput, extraEnv: { COPILOT_HOME: folder } });
                const login = await copilotLogin(folder);
                if (!login) throw new AssistantProviderError(messagePart('vendorTools.copilotNoAccount'), 'toolSignInFailed');
                if (kept.some((item) => item.login === login)) throw new AssistantProviderError(messagePart('vendorTools.copilotAlreadyKept', { account: login }), 'toolAccountAlreadyKept');
            } catch (error) {
                await rm(folder, { recursive: true, force: true });
                throw error;
            }
            return { account: id };
        },
        // Forgets an account: its folder removed. The CLI has no command to sign out, so its login stays in the credential store
        // (removalNote says where to revoke it).
        async removeAccount({ account }) {
            if (!accountsDirectory) throw new AssistantProviderError(messagePart('vendorTools.copilotNoOwnAccounts'), 'toolAccountsUnavailable');
            const folder = folderOf(account);
            await access(folder).catch(() => { throw unknownAccount(); });
            await rm(folder, { recursive: true, force: true });
            return true;
        },
        // The Copilot CLI has no status command and keeps its login in the system's credential store, which Konjugate does not
        // read; Konjugate's own accounts are listed by the login their folders name. With none, whether the terminal's is signed
        // in shows when it is first used.
        async detect() {
            const path = await runner.find('copilot');
            if (!path) return { installed: false };
            if (accountsDirectory) {
                const kept = (await accounts()).map((item) => ({ id: item.id, signedIn: true, account: item.login, plan: '' }));
                if (kept.length) return { installed: true, signedIn: true, account: kept[0].account, plan: '', accounts: kept };
                return { installed: true, signedIn: null, accounts: [] };
            }
            return { installed: true, signedIn: null };
        },
        async listModels() {
            await executable();
            return [{ id: 'default', get name() { return t('vendorTools.copilot.defaultModel'); } }];
        },
        suggestModel: () => 'default',
        async testConnection() {
            await executable();
            return { connected: true, provider: 'copilotCli', modelCount: 1 };
        },
        async generateProposal({ configuration, context, request, history, repair, signal, operationSchema, onEvent }) {
            const path = await executable();
            // The prompt goes in on standard input (piped input is ignored when -p is given), which also keeps it off the command line.
            const args = [
                '-s', '--output-format=json', '--stream', 'on', '--available-tools=', '--no-ask-user', '--no-auto-update',
                '--no-custom-instructions', '--disable-builtin-mcps',
                ...(configuration.model && configuration.model !== 'default' ? [`--model=${configuration.model}`] : [])
            ];
            let streamed = '';
            let finalMessage = '';
            let failure = '';
            let result = null;
            const onLine = (line) => {
                if (!line.trim()) return;
                let event;
                try { event = JSON.parse(line); } catch { return; }
                const data = event.data ?? {};
                if (event.type === 'assistant.message_delta' && typeof data.deltaContent === 'string') {
                    streamed += data.deltaContent;
                    if (streamed.length > maximumOutputCharacters) throw new AssistantProviderError(messagePart('vendorTools.responseTooLarge'), 'responseTooLarge');
                    onEvent?.({ type: 'output', text: data.deltaContent });
                } else if (event.type === 'assistant.reasoning_delta' && typeof data.deltaContent === 'string') {
                    onEvent?.({ type: 'thinking', text: data.deltaContent });
                } else if (event.type === 'assistant.message' && typeof data.content === 'string' && data.content.trim()) {
                    finalMessage = data.content;
                } else if (event.type === 'session.error' || event.type === 'error') {
                    failure = String(data.message ?? event.message ?? 'error');
                } else if (event.type === 'result') {
                    result = event;
                    const used = usageFrom.copilot(event.usage);
                    if (used) onEvent?.({ type: 'usage', usage: used });
                } else onEvent?.({ type: 'activity' });
            };
            // The instructions (with the schema: nothing enforces it here) first, then the turns and the request.
            const prompt = `${assistantInstructions(operationSchema)}\n\n${historyText(history)}${requestPrompt(context, request, repair)}`;
            const extraEnv = await ownEnv(configuration.toolAccount);
            const { code, stderr } = await inEmptyFolder((cwd) => runner.run(path, args, { cwd, signal, onLine, extraEnv, stdin: prompt, timeoutMilliseconds: 20 * 60_000 }));
            if (/no authentication information|not (?:logged|signed) in|authenticate/i.test(`${stderr} ${failure}`)) throw notSignedIn();
            const exitCode = result?.exitCode ?? code;
            if (exitCode !== 0) {
                const said = failure || lastLine(stderr);
                throw new AssistantProviderError(said ? messagePart('vendorTools.copilotCouldNotAnswerSaid', { reason: said }) : messagePart('vendorTools.copilotCouldNotAnswerCode', { code: String(exitCode) }), 'providerHttpError');
            }
            return parseProposalText(finalMessage || streamed);
        }
    };
}

// The models `agy models` lists, one a line as "slug<TAB>Display name" (agy 1.5.22; its documentation shows the two apart by
// spaces, also read): [{ id, name }]. A line of another form (a heading, a note) is left out, so a change in the wording shortens
// the list rather than filling it with noise.
export function parseAntigravityModels(text) {
    const models = [];
    for (const line of String(text ?? '').split('\n')) {
        const match = /^\s*([a-z0-9][a-z0-9._-]*)(?:\t|\s{2,})\s*(\S.*?)\s*$/.exec(line);
        if (match && /\d/.test(match[1]) && !models.some((model) => model.id === match[1])) models.push({ id: match[1], name: match[2].slice(0, 120) });
    }
    return models;
}

// The Antigravity CLI's own words for a sign-in it does not have, and for a quota used up (a guess at the wording until a real
// run shows it: its documentation names "authentication required" only). Read only in what the CLI itself says (its error output
// and the result's error), never in a tool's output, which the model's own actions could fill with anything.
const antigravitySignedOut = /authentication required|not (?:signed|logged) in|please (?:sign|log) in|unauthenticated/i;
const antigravityLimit = /quota|rate.?limit|resource.?exhausted|usage limit|limit (?:reached|exceeded)|out of (?:credits|quota)/i;
// Said to the agent before the request: it is not asked to look at anything, and nothing it tries will run.
const antigravityNoTools = 'Do not read or write files, list folders, run commands, browse or write a plan: every such action is refused and ends the run without an answer. Everything you need is in the MODEL CONTEXT below. Answer at once, in a single reply: one JSON object whose only key is "response", and whose value is the proposal or clarification object described by the OPERATION SCHEMA above, as an object itself (not a string holding JSON, and not wrapped in another "response").';
const antigravityDefault = Object.freeze({ id: 'default', get name() { return t('vendorTools.antigravity.defaultModel'); } });
// What a model may be called on the command line: the slugs `agy models` lists, or a display name ("Orchestrator (Neon)"); never
// anything that could read as a flag. It is given as --model=<name>, so it cannot be taken for the next argument either.
const antigravityModelName = /^[A-Za-z0-9][A-Za-z0-9 ._:()/-]{0,99}$/;

// The settings for Konjugate's runs only, through `agy --settings` ("Settings for this session only, never saved: a JSON object
// of settings.json keys", agy --help, 1.5.22), so the person's own settings.json is never changed. `strict` asks before every
// action, reading a file included, and a headless run cannot be asked, so every action is refused; the person's own `allow` rules
// are emptied for the run so none of them lets an action through. Their `deny` and `ask` rules are left as they are (emptying
// them could only allow more). The terminal sandbox is on as well.
export const antigravitySessionSettings = Object.freeze({ toolPermission: 'strict', permissions: { allow: [] }, enableTerminalSandbox: true });
// What `init` must report as its permission mode for Konjugate to read the answer; anything else, or no `init` before the first
// step, stops the run. To confirm with a real run (scripts/checkAntigravity.mjs).
export const antigravityPermissionModes = Object.freeze(['strict']);

// The arguments of one assistant run: the prompt on standard input as one line of stream-JSON (headless mode's documented input;
// "To close a session gracefully, close stdin"), the answer as stream-JSON, the proposal schema as a file, the operating system's
// sandbox, no slash commands or skills expanded, the session settings above, and the model when one is chosen. No --mode plan:
// with slash commands off agy says it "has no effect" (a real run, 1.5.22), and under `strict` no action runs anyway.
export function antigravityRunArguments({ schemaFile, model = 'default' }) {
    if (model && model !== 'default' && !antigravityModelName.test(model)) throw new AssistantProviderError(t('vendorTools.antigravity.invalidModel'), 'invalidModel');
    return [
        '--input-format', 'stream-json', '--output-format', 'stream-json', '--json-schema', schemaFile,
        '--sandbox', '--disable-slash-commands', '--settings', JSON.stringify(antigravitySessionSettings),
        ...(model && model !== 'default' ? [`--model=${model}`] : [])
    ];
}

// Google's Antigravity CLI (`agy`): a person's own Google account, free or with a Google AI Pro or Ultra plan, which Google moved
// from the Gemini CLI to it on 18 June 2026. Google's terms allow running the unmodified CLI headless, "calling it as a tool or
// subagent from another harness", and forbid "repurposing the Antigravity harness to act as a raw model proxy" and using its
// credentials in other software (docs/proposals/assistantSignIn.md, "Antigravity's terms, clause by clause").
//
// So this provider only ever runs a whole assistant task: Konjugate's instructions, the model's summary and the person's request
// in, a proposal (operations, summary, assumptions) or a question out, enforced by the proposal schema and validated by the host.
// It has no other way to send text to the model, and nothing here takes a prompt and returns text: `generateProposal` is reached
// only through the registry's `generate` (the assistant's request), never by add-ons, and `runner.run` stays inside this module's
// providers. Do not add a general completion path to it. Its answers are never training material either: Google's terms forbid
// "using AI-generated content from our services to develop machine learning models", so the evaluation harness and the request
// pools (evals/assistant) do not run it, and nothing gathers its answers.
//
// Unlike Claude Code and the Copilot CLI, it has no documented way to leave the person's own customisations out: their global
// rules (~/.gemini/AGENTS.md, GEMINI.md, ~/.gemini/config/rules), MCP servers, plugins and settings other than those overridden
// for the session still load. What keeps a run harmless is that no action can run (`strict`, refused in headless mode), the
// sandbox and an empty folder, and it is told it has no tools; the guide says so.
//
// It signs in only in an interactive session (Google's browser sign-in, kept in the system's keychain), has no status command and
// no setting for another folder, so Konjugate uses the person's own sign-in: Sign in opens `agy` in a terminal window, and whether
// it is signed in shows when it is used. `modelsFile` keeps the last list `agy models` gave, for the panel's model choice.
function antigravityProvider({ runner, modelsFile = null, signInFolder = null }) {
    const notInstalled = () => new AssistantProviderError(messagePart('vendorTools.antigravity.notInstalled'), 'toolNotInstalled');
    const notSignedIn = () => new AssistantProviderError(messagePart('vendorTools.antigravity.notSignedIn'), 'toolNotSignedIn');
    const limitReached = () => new AssistantProviderError(messagePart('vendorTools.antigravity.quotaUsedUp'), 'planLimitReached');
    const unsafe = (why) => new AssistantProviderError(t('vendorTools.antigravity.unsafe', { why }), 'toolUnsafe');
    const executable = async () => (await runner.find('agy')) ?? Promise.reject(notInstalled());
    let listed = [];
    try { listed = parseAntigravityModels(JSON.parse(readFileSync(modelsFile, 'utf8')).text); } catch { /* none kept yet */ }
    let listedAt = 0;
    let listing = null;
    // Asks `agy models` (it asks the model nothing) and keeps what it lists. { signedOut } when it says it is not signed in. One
    // at a time: an ask while one is under way shares it.
    const readModels = (path, signal) => {
        listing ??= (async () => {
            const { code, stdout, stderr } = await inEmptyFolder((cwd) => runner.run(path, ['models'], { cwd, signal, timeoutMilliseconds: 30_000 }));
            listedAt = Date.now();
            if (antigravitySignedOut.test(stderr) || (code !== 0 && antigravitySignedOut.test(stdout))) return { signedOut: true };
            const models = code === 0 ? parseAntigravityModels(stdout) : [];
            if (models.length) {
                listed = models;
                if (modelsFile) await writeFile(modelsFile, JSON.stringify({ text: stdout.slice(0, 100_000) }), { mode: 0o600 }).catch(() => {});
            }
            return { signedOut: false };
        })().finally(() => { listing = null; });
        return listing;
    };
    return {
        id: 'antigravityCli', get name() { return t('vendorTools.antigravity.name'); }, shortName: 'Gemini', get through() { return t('vendorTools.antigravity.through'); }, defaultEndpoint: '', defaultTimeoutSeconds: 180,
        credentialRequired: false, locality: 'online', vendorTool: 'agy',
        get toolDescription() { return t('vendorTools.antigravity.description'); },
        // Said when a project marked confidential is about to be sent: Google's terms let its people review what is sent.
        confidentialNote: 'antigravity',
        installer: antigravityInstaller,
        get installNotice() { return t('vendorTools.antigravity.installNotice'); },
        async install({ signal, onOutput }) { return runInstaller({ runner, installer: antigravityInstaller, signal, onOutput }); },
        // Signing in happens in the tool's own interactive session, in a terminal window of its own, opened in one folder of
        // Konjugate's that is used again each time (it must outlive the window, so it is not removed). It is the app's own folder,
        // not one under /tmp, which every account on a Linux computer shares and where another could make it first.
        terminalSignIn: true,
        async signInWithTool({ onOutput } = {}) {
            const path = await executable();
            const cwd = signInFolder ?? join(tmpdir(), 'konjugate-antigravity-sign-in');
            await mkdir(cwd, { recursive: true, mode: 0o700 });
            await runner.openTerminal(path, { cwd, title: t('vendorTools.antigravity.terminalTitle') });
            onOutput?.(t('vendorTools.antigravity.signInThere'));
            listedAt = 0;
            return { account: null, inTerminal: true };
        },
        // Installed or not; signed out when listing the models says so, unknown otherwise. Asked at most every six hours (and once
        // after Sign in), so looking at Settings does not keep calling Google's service.
        async detect() {
            const path = await runner.find('agy');
            if (!path) return { installed: false };
            if (Date.now() - listedAt > 6 * 60 * 60_000) {
                const said = await readModels(path, AbortSignal.timeout(20_000)).catch(() => ({ signedOut: false }));
                if (said.signedOut) return { installed: true, signedIn: false };
            }
            return { installed: true, signedIn: null };
        },
        // Antigravity's default first, then each model `agy models` listed last; it lists what the account may use.
        knownModels: () => [antigravityDefault, ...listed],
        async listModels({ signal } = {}) {
            const said = await readModels(await executable(), signal);
            if (said.signedOut) throw notSignedIn();
            return [antigravityDefault, ...listed].map((model) => ({ ...model }));
        },
        suggestModel: () => 'default',
        async testConnection({ signal } = {}) {
            const said = await readModels(await executable(), signal);
            if (said.signedOut) throw notSignedIn();
            return { connected: true, provider: 'antigravityCli', modelCount: listed.length + 1 };
        },
        async generateProposal({ configuration, context, request, history, repair, signal, operationSchema, onEvent }) {
            const path = await executable();
            let streamed = '';
            let result = null;
            let started = false;
            const onLine = (line) => {
                if (!line.trim()) return;
                let event;
                try { event = JSON.parse(line); } catch { return; }
                // An event's fields, beside `event` or under its name (as `result`'s are, in the documentation's example).
                const fields = event[event.event] && typeof event[event.event] === 'object' ? event[event.event] : event;
                if (event.event === 'init') {
                    // Only a run that says it will ask before every action (and so, headless, refuse them all) is read.
                    if (!antigravityPermissionModes.includes(fields.permission_mode)) throw unsafe(t('vendorTools.antigravity.unsafeMode', { mode: String(fields.permission_mode ?? 'none').slice(0, 40) }));
                    started = true;
                    if (typeof fields.model === 'string' && fields.model) onEvent?.({ type: 'model', id: fields.model.slice(0, 200) });
                    return;
                }
                if (!started) throw unsafe(t('vendorTools.antigravity.unsafeEarly'));
                if (event.event === 'step_update') {
                    if (fields.step_type === 'agent_response' && typeof fields.text_delta === 'string' && fields.text_delta) {
                        streamed += fields.text_delta;
                        if (streamed.length > maximumOutputCharacters) throw new AssistantProviderError(t('vendorTools.responseTooLarge'), 'responseTooLarge');
                        onEvent?.({ type: 'output', text: fields.text_delta });
                    } else onEvent?.({ type: 'activity' });
                } else if (event.event === 'result') {
                    result = event.result ?? {};
                    const used = usageFrom.antigravity(result.usage);
                    if (used) onEvent?.({ type: 'usage', usage: used });
                } else onEvent?.({ type: 'activity' });
            };
            const said = (value) => (typeof value === 'string' ? value : typeof value?.message === 'string' ? value.message : '');
            const { code, stderr } = await inEmptyFolder(async (cwd) => {
                // The schema as a file (a command line is short on Windows), with the proposal-or-question choice inside `response`
                // as for Claude Code; the host validates the answer either way.
                const schemaFile = join(cwd, 'proposal.schema.json');
                await writeFile(schemaFile, JSON.stringify(claudeCodeSchema(operationSchema)));
                const args = antigravityRunArguments({ schemaFile, model: configuration.model });
                // No flag for system instructions: they lead the message, with the schema. agy's --json-schema only checks the
                // final answer (agy --help: "for stream-json, only applicable to the final result"); without the schema in the
                // prompt a real run (agy 1.5.22) took two turns and fourteen tries at the answer. The agent is told no action runs.
                const content = `${assistantInstructions(operationSchema)}\n\n${antigravityNoTools}\n\n${historyText(history)}${requestPrompt(context, request, repair)}`;
                return runner.run(path, args, { cwd, signal, onLine, stdin: `${JSON.stringify({ event: 'user', message: { content } })}\n`, timeoutMilliseconds: 20 * 60_000 });
            });
            const told = `${stderr}\n${said(result?.error)}`;
            if (antigravitySignedOut.test(told)) throw notSignedIn();
            if (result?.status !== 'SUCCESS' && antigravityLimit.test(told)) throw limitReached();
            if (!result) throw new AssistantProviderError(lastLine(stderr) ? t('vendorTools.antigravity.stoppedSaying', { reason: lastLine(stderr) }) : t('vendorTools.antigravity.stoppedWithCode', { code: String(code) }), 'providerHttpError');
            if (result.status !== 'SUCCESS') {
                throw new AssistantProviderError(t('vendorTools.antigravity.couldNotAnswer', { reason: String(said(result.error) || lastLine(stderr) || result.status || t('vendorTools.antigravity.noReason')).slice(0, 300) }), 'providerHttpError');
            }
            const structured = result.structured_output?.response ?? result.structured_output;
            const text = structured != null ? JSON.stringify(structured) : typeof result.response === 'string' && result.response.trim() ? result.response : streamed;
            if (!text.trim()) {
                // What a refused action looks like (a real run, 1.5.22): SUCCESS, an empty response, and the actions under
                // `denied_actions`. Said as no answer, which the assistant asks for once more, saying why.
                const denied = Array.isArray(result.denied_actions) ? [...new Set(result.denied_actions.map((item) => String(item?.action ?? '').slice(0, 60)).filter(Boolean))] : [];
                throw new AssistantProviderError(denied.length
                    ? t('vendorTools.antigravity.triedTool', { tools: denied.join(', ') })
                    : t('vendorTools.antigravity.finishedWithoutAnswer'), 'emptyProviderOutput');
            }
            return parseProposalText(text);
        }
    };
}

// The vendor-tool providers: the person's own Claude Code, GitHub Copilot CLI and Antigravity CLI.
// `claudeConfigDirectory`: the folder that holds Konjugate's own Claude Code sign-in.
// `claudeAccountsDirectory`: where further Claude accounts are kept, one folder each.
// `copilotAccountsDirectory`: where Konjugate's own GitHub Copilot accounts are kept, one COPILOT_HOME each.
// `antigravityModelsFile`: where the models the Antigravity CLI listed last are kept. `antigravitySignInFolder`: the folder its
// sign-in terminal opens in, the app's own; without one, a folder of the person's own temporary folder.
export function createVendorToolProviders({ runner = createVendorToolRunner(), operationSchema, claudeConfigDirectory = null, claudeAccountsDirectory = null, copilotAccountsDirectory = null, antigravityModelsFile = null, antigravitySignInFolder = null, uuidFactory } = {}) {
    if (!operationSchema) throw new Error('Vendor tool providers require an operation schema.'); // i18n-ignore: for the code calling it (misuse of an API), not for a person
    return [
        claudeCodeProvider({ runner, configDirectory: claudeConfigDirectory, accountsDirectory: claudeAccountsDirectory, ...(uuidFactory ? { uuidFactory } : {}) }),
        copilotProvider({ runner, accountsDirectory: copilotAccountsDirectory, ...(uuidFactory ? { uuidFactory } : {}) }),
        antigravityProvider({ runner, modelsFile: antigravityModelsFile, signInFolder: antigravitySignInFolder })
    // Copied with their getters (a name, a description, a note in the person's language), which are read each time, not once here
    // before the language is known.
    ].map((provider) => Object.freeze(Object.defineProperties({}, {
        ...Object.getOwnPropertyDescriptors(provider),
        generateProposal: { value: (input) => provider.generateProposal({ ...input, operationSchema }), enumerable: true },
        // Copilot and the Antigravity CLI take only text: a page without text is not sent to them, and the person is told.
        readsImages: { value: provider.readsImages ?? (async () => false), enumerable: true }
    })));
}
