// Copyright © 2026 Zenin Easa Panthakkalakath

import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { buildParallelArguments, configureEngine, pathExists, rootDirectory, run, vcpkgDirectory } from './developmentEnvironment.mjs';

// --sanitize builds engine-sanitize/ with ASan+UBSan (Linux only -- see engine/CMakePresets.json)
// for local reproduction of what the sanitize CI job runs; it is never combined with --install
// since a sanitizer-instrumented binary is a diagnostic build, not something to package.
// --coverage builds engine-coverage/ with Clang's source-based coverage (scripts/engineCoverage.mjs), a diagnostic build like
// --sanitize's, never installed.
const preset = process.argv.includes('--sanitize') ? 'sanitize' :
    process.argv.includes('--coverage') ? 'coverage' :
    process.argv.includes('--no-metis') ? 'development-no-metis' : 'development';
const presetBinaryDirName = { development: 'engine', 'development-no-metis': 'engine-no-metis', sanitize: 'engine-sanitize', coverage: 'engine-coverage' }[preset];
if (!await pathExists(join(vcpkgDirectory, 'scripts', 'buildsystems', 'vcpkg.cmake'))) {
    throw new Error('The development dependencies are not configured. Run npm run setup first.');
}
await configureEngine(preset);
await run('cmake', ['--build', '--preset', preset, ...buildParallelArguments()], { cwd: join(rootDirectory, 'engine') });

// Regenerated on every engine build, same as protobuf_generate_cpp() above regenerates the C++
// side on every `cmake --build` -- keeps src/generated/reportMessages.mjs from ever silently
// drifting out of sync with protocol/engineProtocol.proto after an edit to it.
await run(process.execPath, [join(rootDirectory, 'scripts', 'generateReportProtocol.mjs')]);

if (process.argv.includes('--install')) {
    const engineBuildDir = join(rootDirectory, 'out', presetBinaryDirName);
    const enginePackageDir = join(rootDirectory, 'out', 'packageResources', 'engine');
    await rm(enginePackageDir, { recursive: true, force: true });
    await run('cmake', ['--install', engineBuildDir, '--config', 'RelWithDebInfo', '--prefix', enginePackageDir]);
}
