// Copyright © 2026 Zenin Easa Panthakkalakath

import { join } from 'node:path';
import {
    commandExists,
    configureEngine,
    ensureVcpkgBootstrapped,
    rootDirectory,
    run
} from './developmentEnvironment.mjs';

for (const command of ['cmake', 'git']) {
    if (!await commandExists(command)) {
        throw new Error(`${command} is required. See docs/developmentSetup.md for the platform prerequisites.`);
    }
}

// The engine is built by the pinned Zig, which setup downloads (scripts/engineZig.mjs). On macOS it still needs Apple's SDK and linker,
// which come with the Xcode Command Line Tools; Linux and Windows need no compiler of their own.
if (process.platform === 'darwin' && !await commandExists('xcrun')) {
    throw new Error('The Xcode Command Line Tools are required (xcode-select --install). See docs/developmentSetup.md.');
}

await ensureVcpkgBootstrapped();

await configureEngine('development');
await run(process.execPath, [join(rootDirectory, 'scripts', 'generateReportProtocol.mjs')]);
console.log('Development dependencies are configured. Run npm run dev to build and start Konjugate.');
