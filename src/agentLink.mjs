/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The link between Konjugate's MCP server and the app while it is open (docs/proposals/mcpServer.md, "Two places for the same tools",
// stage 2). The agent's client starts `konjugate --cli mcp` as in stage 1; that process looks for a running app of the same profile and,
// when it finds one, offers the agent the projects open in its windows. No network: a Unix socket (a named pipe on Windows) whose name
// comes from the profile folder, and a token the app writes in that folder, readable by the person's account only. Any other process of
// the person's could read the token, as it could start `konjugate --cli mcp` itself: the link gives it nothing more. No Electron here,
// for the tests.
//
// The token never crosses the socket. Each side proves it holds it by an HMAC of a random value the other sent, the app first: on a
// computer shared by several accounts, another account could take the socket's name before the app does (Linux's /tmp and Windows'
// pipes are shared), and a server that sent the token, or a request, to whatever listened there would give it away. Against an impostor
// the link only fails, and the agent works on files.
//
// One message a line, JSON:
//   server → app   { type: 'hello', nonce, agent: { name, version } }
//   app → server   { type: 'challenge', proof: HMAC(token, 'app:' + nonce), nonce: appNonce }
//   server → app   { type: 'answer', proof: HMAC(token, 'server:' + appNonce) }, sent only when the app's proof was right
//   app → server   { type: 'welcome', version } or { type: 'refused', reason }, then closes
//   server → app   { type: 'request', id, method, params }       { type: 'cancel', id }
//   app → server   { type: 'response', id, result } or { type: 'response', id, error: { message } }       { type: 'progress', id, message }

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createConnection, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tokenFileName = 'agentLink.token';
const settingsFileName = 'agentLink.json';
// The longest line either side reads: a request carries a change's operations, a response a whole project. A line longer than this,
// or one that never ends, closes the connection rather than growing in memory.
const maximumLineCharacters = 64 * 1024 * 1024;

// What proves a side holds the token, for a random value the other side sent; the role keeps one side's proof from serving as the other's.
const proofOf = (token, role, nonce) => createHmac('sha256', token).update(`${role}:${nonce}`).digest('hex');
const sameProof = (given, expected) => {
    const a = Buffer.from(typeof given === 'string' ? given : '');
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
};
const newNonce = () => randomBytes(32).toString('hex');

// Where the app listens for a profile folder, and where its token is. A socket's path is limited to about a hundred bytes (104 on
// macOS), which a profile folder can pass alone, so the socket is in a temporary folder, named by a hash of the profile's path: one
// app per profile (its single-instance lock), and a test's profile has a socket of its own. On Linux it is the person's own runtime
// folder (XDG_RUNTIME_DIR, which only their account can enter) when there is one, rather than /tmp, which every account shares; macOS's
// temporary folder is already the person's own. In a strict snap both are the snap's own, which the app and its --cli mcp share.
export function agentLinkPaths(userData, { platform = process.platform, temporary, env = process.env } = {}) {
    const name = `konjugate-agent-${createHash('sha256').update(userData).digest('hex').slice(0, 16)}`;
    const folder = temporary ?? (platform === 'linux' && env.XDG_RUNTIME_DIR ? env.XDG_RUNTIME_DIR : tmpdir());
    return {
        socket: platform === 'win32' ? `\\\\.\\pipe\\${name}` : join(folder, `${name}.sock`),
        tokenFile: join(userData, tokenFileName)
    };
}

// Settings › AI agents › "Projects open in Konjugate": whether the app listens for agents at all. On unless the person turned it off;
// every change an agent makes is still a proposal they apply.
export async function readAgentLinkSettings(userData) {
    try {
        const saved = JSON.parse(await readFile(join(userData, settingsFileName), 'utf8'));
        return { enabled: saved?.enabled !== false };
    } catch {
        return { enabled: true };
    }
}

export async function writeAgentLinkSettings(userData, settings) {
    await mkdir(userData, { recursive: true });
    await writeFile(join(userData, settingsFileName), `${JSON.stringify({ enabled: settings.enabled !== false }, null, 2)}\n`);
}

// Lines of JSON from a socket, each given to `onMessage`; a line that is not JSON closes the connection.
function readMessages(socket, onMessage) {
    let pending = '';
    socket.setEncoding('utf8');
    socket.on('data', (chunk) => {
        pending += chunk;
        if (pending.length > maximumLineCharacters && !pending.slice(0, maximumLineCharacters + 1).includes('\n')) {
            socket.destroy();
            return;
        }
        let newline;
        while ((newline = pending.indexOf('\n')) >= 0) {
            const line = pending.slice(0, newline);
            pending = pending.slice(newline + 1);
            if (!line.trim()) continue;
            let message;
            try { message = JSON.parse(line); } catch {
                socket.destroy();
                return;
            }
            onMessage(message);
        }
    });
}

const write = (socket, message) => {
    if (!socket.destroyed) socket.write(`${JSON.stringify(message)}\n`);
};

// The app's side. `handle(method, params, { agent, signal, progress(message) })` answers a request (an error's message goes to the
// agent); `onClientsChange(agents)` hears who is connected. Resolves once listening, with { clients(), close() }.
export async function startAgentLinkServer({ userData, version = '', handle, onClientsChange = () => {}, platform = process.platform, temporary } = {}) {
    const { socket: path, tokenFile } = agentLinkPaths(userData, { platform, ...(temporary ? { temporary } : {}) });
    const token = newNonce();
    await mkdir(userData, { recursive: true });
    await writeFile(tokenFile, token, { mode: 0o600 });
    // The mode is only given to a file made new: one left by an earlier start keeps its own, so it is set again.
    if (platform !== 'win32') await chmod(tokenFile, 0o600);
    // A socket left by an app that ended without closing it; the single-instance lock means no other app of this profile has it.
    if (platform !== 'win32') await rm(path, { force: true });
    const connections = new Set();
    const agents = () => [...connections].filter((connection) => connection.agent).map((connection) => connection.agent);

    const server = createServer((socket) => {
        const connection = { socket, agent: null, hello: null, nonce: null, active: new Map() };
        connections.add(connection);
        const refuse = () => {
            write(socket, { type: 'refused', reason: 'The token does not match this Konjugate.' }); // i18n-ignore: for the server, never shown
            socket.end();
        };
        readMessages(socket, (message) => {
            if (!connection.agent) {
                // The server's hello: the app proves it holds the token, and asks the server to prove it too.
                if (!connection.hello) {
                    if (message?.type !== 'hello' || typeof message.nonce !== 'string' || message.nonce.length < 32 || message.nonce.length > 256) return refuse();
                    connection.hello = message;
                    connection.nonce = newNonce();
                    write(socket, { type: 'challenge', proof: proofOf(token, 'app', message.nonce), nonce: connection.nonce });
                    return;
                }
                if (message?.type !== 'answer' || !sameProof(message.proof, proofOf(token, 'server', connection.nonce))) return refuse();
                const { agent } = connection.hello;
                const name = typeof agent?.name === 'string' && agent.name.trim() ? agent.name.trim().slice(0, 80) : 'An agent';
                connection.agent = { name, version: typeof agent?.version === 'string' ? agent.version.slice(0, 40) : '' };
                write(socket, { type: 'welcome', version });
                onClientsChange(agents());
                return;
            }
            if (message?.type === 'cancel') {
                connection.active.get(message.id)?.abort();
                return;
            }
            if (message?.type !== 'request' || typeof message.method !== 'string') return;
            const controller = new AbortController();
            connection.active.set(message.id, controller);
            Promise.resolve()
                .then(() => handle(message.method, message.params ?? {}, {
                    agent: connection.agent, signal: controller.signal,
                    progress: (text) => write(socket, { type: 'progress', id: message.id, message: String(text) })
                }))
                .then((result) => write(socket, { type: 'response', id: message.id, result: result ?? null }),
                    (error) => write(socket, { type: 'response', id: message.id, error: { message: String(error?.message ?? error) } }))
                .finally(() => connection.active.delete(message.id));
        });
        const closed = () => {
            if (!connections.delete(connection)) return;
            for (const controller of connection.active.values()) controller.abort();
            if (connection.agent) onClientsChange(agents());
        };
        socket.on('close', closed);
        socket.on('error', closed);
    });
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(path, () => {
            server.off('error', reject);
            resolve();
        });
    });
    return {
        path,
        clients: agents,
        async close() {
            for (const connection of connections) connection.socket.destroy();
            await new Promise((resolve) => server.close(() => resolve()));
            await rm(tokenFile, { force: true }).catch(() => {});
            if (platform !== 'win32') await rm(path, { force: true }).catch(() => {});
        }
    };
}

// The server's side: connects to the app of `userData`, or resolves null when none is open (or it does not listen for agents). The
// connection gives `request(method, params, { signal, onProgress })`, resolving to the app's answer or rejecting with its error, and
// `closed`, a promise settled when the app goes away.
export async function connectToAgentLink({ userData, agent = {}, platform = process.platform, temporary, timeoutMs = 5000 } = {}) {
    const { socket: path, tokenFile } = agentLinkPaths(userData, { platform, ...(temporary ? { temporary } : {}) });
    let token;
    try {
        token = (await readFile(tokenFile, 'utf8')).trim();
    } catch {
        return null;
    }
    const socket = await new Promise((resolve) => {
        const candidate = createConnection(path);
        const timer = setTimeout(() => { candidate.destroy(); resolve(null); }, timeoutMs);
        candidate.once('connect', () => { clearTimeout(timer); resolve(candidate); });
        candidate.once('error', () => { clearTimeout(timer); resolve(null); });
    });
    if (!socket) return null;
    const pending = new Map();
    let nextId = 1;
    let welcomed;
    const welcome = new Promise((resolve) => { welcomed = resolve; });
    let markClosed;
    const closed = new Promise((resolve) => { markClosed = resolve; });
    const nonce = newNonce();
    let proven = false;
    readMessages(socket, (message) => {
        // Nothing is sent but the hello until the listener has proved it is this profile's app.
        if (message?.type === 'challenge' && !proven) {
            if (!sameProof(message.proof, proofOf(token, 'app', nonce)) || typeof message.nonce !== 'string') {
                welcomed(null);
                socket.destroy();
                return;
            }
            proven = true;
            write(socket, { type: 'answer', proof: proofOf(token, 'server', message.nonce) });
            return;
        }
        if (message?.type === 'welcome') return welcomed(proven ? { version: message.version ?? '' } : null);
        if (message?.type === 'refused') return welcomed(null);
        const waiting = pending.get(message?.id);
        if (!waiting) return;
        if (message.type === 'progress') return waiting.onProgress?.(message.message);
        if (message.type !== 'response') return;
        pending.delete(message.id);
        if (message.error) waiting.reject(new Error(message.error.message));
        else waiting.resolve(message.result);
    });
    const end = () => {
        welcomed(null);
        for (const waiting of pending.values()) waiting.reject(new Error('Konjugate was closed.')); // i18n-ignore: for the agent
        pending.clear();
        markClosed();
    };
    socket.on('close', end);
    socket.on('error', end);
    write(socket, { type: 'hello', nonce, agent: { name: agent.name ?? '', version: agent.version ?? '' } });
    let timer;
    const accepted = await Promise.race([welcome, new Promise((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); })]);
    clearTimeout(timer);
    if (!accepted) {
        socket.destroy();
        return null;
    }
    return {
        appVersion: accepted.version,
        closed,
        get open() { return !socket.destroyed; },
        request(method, params = {}, { signal, onProgress } = {}) {
            if (socket.destroyed) return Promise.reject(new Error('Konjugate was closed.')); // i18n-ignore: for the agent
            const id = nextId++;
            return new Promise((resolve, reject) => {
                const onAbort = () => write(socket, { type: 'cancel', id });
                signal?.addEventListener('abort', onAbort, { once: true });
                pending.set(id, {
                    onProgress,
                    resolve: (value) => { signal?.removeEventListener('abort', onAbort); resolve(value); },
                    reject: (error) => { signal?.removeEventListener('abort', onAbort); reject(error); }
                });
                write(socket, { type: 'request', id, method, params });
            });
        },
        close() { socket.destroy(); }
    };
}
