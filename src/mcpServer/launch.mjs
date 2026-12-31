/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Starting Konjugate's MCP server from a command line, shared by its two starts: the app's `konjugate --cli mcp` (src/main.mjs,
// runMcpServerCli), with the app's engine, profile and "open in the app", and plain Node's bin/konjugate-mcp.mjs, with an engine found
// by KONJUGATE_ENGINE_PATH and no app. No Electron here or in what it imports: tests/mcpPlainNode.e2e.mjs checks it.

// Standard output is the protocol's: whatever the modules print goes to standard error. Called before anything else is set up.
export function keepStandardOutputForProtocol() {
    console.log = (...values) => process.stderr.write(`${values.join(' ')}\n`);
    console.info = console.log;
}

// Serves one client until it closes its input; the exit code, 0 or 1 (the reason on standard error). `engineOptions`: as
// src/engineAdapter.mjs takes them, or an async function giving them (the app reads its toolchain settings), called inside, so that a
// failure there is reported as any other. The rest is startServer's (src/mcpServer/main.mjs).
export async function runMcpServer({ engineOptions, ...options } = {}) {
    keepStandardOutputForProtocol();
    try {
        const { startServer } = await import('./main.mjs');
        await startServer({ ...options, ...(engineOptions ? { engineOptions: typeof engineOptions === 'function' ? await engineOptions() : engineOptions } : {}) });
        return 0;
    } catch (error) {
        process.stderr.write(`[konjugate-mcp] ${error.message}\n`);
        return 1;
    }
}
