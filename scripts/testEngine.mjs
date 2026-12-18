// Copyright © 2026 Zenin Easa Panthakkalakath

import { join } from 'node:path';
import { rootDirectory, run } from './developmentEnvironment.mjs';
import { runEngineTestScripts } from './engineTestScripts.mjs';

const engineDirectory = join(rootDirectory, 'out', 'engine');
const executable = join(engineDirectory, process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');

await run(process.execPath, [join(rootDirectory, 'scripts', 'buildEngine.mjs')]);
await run('ctest', ['--test-dir', engineDirectory, '-C', 'RelWithDebInfo', '--output-on-failure']);
// The scripts that run the engine (scripts/engineTestScripts.mjs), the first failure stopping the run.
await runEngineTestScripts(executable);
