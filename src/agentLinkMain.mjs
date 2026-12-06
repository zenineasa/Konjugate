/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The app's half of the link to Konjugate's MCP server (src/agentLink.mjs, docs/proposals/mcpServer.md, stage 2): it listens while the
// app is open, unless Settings › AI agents turned it off, and passes each request to the project window it names. What a window shows
// and allows (a proposal to apply, the question before a confidential project is seen) is the window's own (src/renderer/renderer.mjs,
// "Agents on this project"); here a request only finds its window, and comes back when the window answers or closes.

import { readAgentLinkSettings, startAgentLinkServer, writeAgentLinkSettings } from './agentLink.mjs';

// How long a window has to say what it holds when the agent lists them.
const infoTimeoutMs = 3000;

export function installAgentLink({ ipcMain, BrowserWindow, projectWindows, userData, version }) {
    let server = null;
    let starting = null;
    let agents = [];
    let enabled = true;
    const pending = new Map();
    let nextRequest = 1;

    const windows = () => [...projectWindows].filter((window) => !window.isDestroyed());
    const broadcast = () => {
        for (const window of windows()) window.webContents.send('agentLinkStatus', { enabled, agents });
    };

    // A request to one window's page, answered through agentLinkRespond.
    function askWindow(window, method, params, { agent, signal, progress, timeoutMs } = {}) {
        if (window.isDestroyed()) return Promise.reject(new Error('That window was closed.')); // i18n-ignore: for the agent
        const requestId = nextRequest++;
        return new Promise((resolve, reject) => {
            const settle = (finish) => (value) => {
                if (!pending.delete(requestId)) return;
                clearTimeout(timer);
                window.removeListener('closed', onClosed);
                signal?.removeEventListener('abort', onAbort);
                finish(value);
            };
            const entry = { window, progress, resolve: settle(resolve), reject: settle(reject) };
            const onClosed = () => entry.reject(new Error('The person closed that window.')); // i18n-ignore: for the agent
            const onAbort = () => { if (!window.isDestroyed()) window.webContents.send('agentLinkCancel', requestId); };
            const timer = timeoutMs ? setTimeout(() => entry.reject(new Error('The window did not answer.')), timeoutMs) : null; // i18n-ignore: for the agent
            pending.set(requestId, entry);
            window.once('closed', onClosed);
            signal?.addEventListener('abort', onAbort, { once: true });
            window.webContents.send('agentLinkRequest', { requestId, method, params, agent });
        });
    }

    async function handle(method, params, context) {
        if (method === 'projects') {
            const focused = BrowserWindow.getFocusedWindow();
            const listed = await Promise.all(windows().map(async (window) => {
                const info = await askWindow(window, 'info', {}, { ...context, timeoutMs: infoTimeoutMs }).catch(() => null);
                return info ? { window: `w${window.id}`, focused: window === focused, ...info } : null;
            }));
            return { projects: listed.filter(Boolean) };
        }
        const id = /^w(\d+)$/.exec(String(params.window ?? ''))?.[1];
        const window = id ? BrowserWindow.fromId(Number(id)) : null;
        if (!window || window.isDestroyed() || !projectWindows.has(window)) throw new Error(`There is no Konjugate window "${params.window}" now. list_app_projects lists them.`); // i18n-ignore: for the agent
        const { window: _ignored, ...rest } = params;
        return askWindow(window, method, rest, context);
    }

    async function start() {
        if (server || starting) return starting;
        starting = startAgentLinkServer({
            userData, version, handle,
            onClientsChange: (connected) => { agents = connected; broadcast(); }
        }).then((started) => { server = started; }, (error) => {
            console.warn(`[agent link] Agents cannot reach this app's windows: ${error.message}`);
        }).finally(() => { starting = null; });
        return starting;
    }

    async function stop() {
        await starting;
        const closing = server;
        server = null;
        agents = [];
        await closing?.close();
    }

    ipcMain.handle('agentLinkRespond', (event, { requestId, result, error } = {}) => {
        const entry = pending.get(requestId);
        if (!entry || entry.window.webContents !== event.sender) return false;
        if (error) entry.reject(new Error(String(error)));
        else entry.resolve(result ?? null);
        return true;
    });
    ipcMain.on('agentLinkProgress', (event, { requestId, message } = {}) => {
        const entry = pending.get(requestId);
        if (entry && entry.window.webContents === event.sender) entry.progress?.(String(message ?? ''));
    });
    ipcMain.handle('agentLinkStatus', () => ({ enabled, agents }));
    ipcMain.handle('agentLinkSetEnabled', async (_event, value) => {
        enabled = value !== false;
        await writeAgentLinkSettings(userData, { enabled });
        if (enabled) await start();
        else await stop();
        broadcast();
        return { enabled, agents };
    });

    return {
        async begin() {
            ({ enabled } = await readAgentLinkSettings(userData));
            if (enabled) await start();
        },
        stop
    };
}
