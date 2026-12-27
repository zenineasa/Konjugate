/* Copyright © 2026 Zenin Easa Panthakkalakath */

// How much memory a process and every process it started use together, and how much the computer has free: for Make a fitted version…,
// which runs a part many times at once (docs/proposals/fittedParts.md, "Sampling"). A run is the engine, which starts the program's
// process, which may start others of its own (OpenMC's `openmc`), so a run's memory is the whole tree's. Main process only.

import { execFile } from 'node:child_process';
import { freemem } from 'node:os';

const run = (command, args) => new Promise((resolve) => {
    execFile(command, args, { maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (error, stdout) => resolve(error ? '' : stdout));
});

// Every process as { pid, ppid, bytes } (resident memory; the working set on Windows), or [] when the system cannot be asked.
export async function listProcesses(platform = process.platform) {
    if (platform === 'win32') {
        const text = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
            'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.WorkingSetSize)" }']);
        return parseProcessLines(text, 1);
    }
    return parseProcessLines(await run('ps', ['-axo', 'pid=,ppid=,rss=']), 1024);
}

// Lines of "pid ppid memory", memory in units of `unit` bytes (ps gives kilobytes, Windows bytes).
export function parseProcessLines(text, unit) {
    return String(text ?? '').split('\n').map((line) => line.trim().split(/\s+/).map(Number))
        .filter((fields) => fields.length >= 3 && fields.slice(0, 3).every(Number.isFinite))
        .map(([pid, ppid, amount]) => ({ pid, ppid, bytes: amount * unit }));
}

// The memory of `pid` and all it started, from a list of processes.
export function treeBytes(processes, pid) {
    const children = new Map();
    for (const entry of processes) {
        if (!children.has(entry.ppid)) children.set(entry.ppid, []);
        children.get(entry.ppid).push(entry);
    }
    const root = processes.find((entry) => entry.pid === pid);
    if (!root) return 0;
    let total = 0;
    const seen = new Set();
    const stack = [root];
    while (stack.length) {
        const entry = stack.pop();
        if (seen.has(entry.pid)) continue;
        seen.add(entry.pid);
        total += entry.bytes;
        for (const child of children.get(entry.pid) ?? []) if (child.pid !== entry.pid) stack.push(child);
    }
    return total;
}

// Watches a process tree's memory every `interval` ms until stop(), which answers the largest seen, in bytes.
export function watchPeakMemory(pid, { interval = 500, list = listProcesses } = {}) {
    let peak = 0;
    let stopped = false;
    let pending = Promise.resolve();
    const look = async () => {
        const bytes = treeBytes(await list(), pid);
        if (bytes > peak) peak = bytes;
    };
    const timer = setInterval(() => { pending = pending.then(look, look); }, interval);
    pending = look();
    return {
        async stop() {
            if (stopped) return peak;
            stopped = true;
            clearInterval(timer);
            await pending.catch(() => {});
            return peak;
        }
    };
}

// Memory the computer could give runs now, in bytes. macOS counts only free pages in os.freemem(), not the inactive and purgeable ones it
// hands out at once, so vm_stat is read there; elsewhere os.freemem() is that already (MemAvailable on Linux, available memory on Windows).
export async function availableMemory(platform = process.platform) {
    if (platform !== 'darwin') return freemem();
    const text = await run('vm_stat', []);
    const pageSize = Number(/page size of (\d+) bytes/.exec(text)?.[1]);
    const pages = (name) => Number(new RegExp(`Pages ${name}:\\s+(\\d+)`).exec(text)?.[1] ?? 0);
    if (!Number.isFinite(pageSize) || pageSize <= 0) return freemem();
    return (pages('free') + pages('inactive') + pages('speculative') + pages('purgeable')) * pageSize;
}
