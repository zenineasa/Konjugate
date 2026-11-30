// Copyright © 2026 Zenin Easa Panthakkalakath

// Runs a command that downloads, and again after a pause if it fails (scripts/downloadRetry.mjs), for workflow steps. Only for
// commands that are safe to run twice: never one that submits or pushes.
//
// Usage: node scripts/runWithRetries.mjs <command> [arguments...]

import { runDownload } from './developmentEnvironment.mjs';

const [, , command, ...args] = process.argv;
if (!command) {
    console.error('Usage: node scripts/runWithRetries.mjs <command> [arguments...]');
    process.exit(2);
}
try {
    await runDownload(command, args);
} catch (error) {
    console.error(error.message);
    process.exitCode = Number.isInteger(error.exitCode) ? error.exitCode : 1;
}
