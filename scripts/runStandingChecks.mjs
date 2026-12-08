// Copyright © 2026 Zenin Easa Panthakkalakath

// The four standing checks (docs/standingChecks.md), run together: arrays equal to their expanded models, byte-identical round trips,
// released versions refusing by name, and differential fuzzing. Builds the engine first. `--full` adds what needs a C++ compiler, Python and
// FMPy: the array export suite and the fuzzing's exports (about 15 minutes in all); `--seeds <n>` fuzzes that many seeds (default 60).
//
//   npm run test:standing [-- --full] [-- --seeds 200]

import { join } from 'node:path';
import { rootDirectory, run } from './developmentEnvironment.mjs';

const args = process.argv.slice(2);
const full = args.includes('--full');
const seedsAt = args.indexOf('--seeds');
const seeds = seedsAt >= 0 ? args[seedsAt + 1] : '60';
const executable = join(rootDirectory, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
const test = (...names) => names.map((name) => join(rootDirectory, 'tests', name));
const engineTest = (name, ...rest) => run(process.execPath, [join(rootDirectory, 'tests', 'engine', name), executable, ...rest]);

await run(process.execPath, [join(rootDirectory, 'scripts', 'buildEngine.mjs')]);

// 1. Arrays equal to their expanded models: the document layer, the engine, components, programs, and (full) export.
await run(process.execPath, ['--test', ...test('relationshipArrays.test.mjs', 'componentArrays.test.mjs', 'arrayLoops.test.mjs')]);
await engineTest('relationshipArrays.mjs');
await engineTest('componentArrays.mjs');
await engineTest('arrayPrograms.mjs');
if (full) await engineTest('arrayExportLoops.mjs');

// 2. Byte-identical round trips: every file in the repository, the three forms, the files releases saved, random array models.
await run(process.execPath, ['--test', ...test('projectRoundTrip.test.mjs', 'fileForms.test.mjs', 'olderVersions.test.mjs', 'standingRoundTrips.test.mjs')]);
await engineTest('exampleDigests.mjs');

// 3. Released versions refuse by name: every name a file may require, against v1.4.15's and v2.3.5's own code.
await run(process.execPath, ['--test', ...test('releasedVersions.test.mjs')]);

// 4. Differential fuzzing: random array models, packed against expanded and flat, in the engine and (full) in C++ and Python export.
await engineTest('differentialFuzz.mjs', '--seeds', seeds, ...(full ? ['--python'] : []));

console.log(`\nThe four standing checks pass${full ? ', export included' : ''}.`);
