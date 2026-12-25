// Copyright © 2026 Zenin Easa Panthakkalakath

import { rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { buildParallelArguments, configureEngine, pathExists, rootDirectory, run, vcpkgDirectory } from './developmentEnvironment.mjs';

// The engine is built by Zig (docs/proposals/zigEngine.md), the pinned one the app ships for programs and FMUs, downloaded into .tools
// on first use. --system-compiler builds it with this computer's own compiler instead (Apple clang, GCC or MSVC), into engine-system/.
// --binary-dir <folder> builds in that folder instead of the preset's under out/: CodeQL's job builds outside the repository, so that
// the code protoc generates and the dependencies' headers, which are not this repository's, are analysed but not reported on.
// --configure-only stops after configuring, which builds the dependencies (vcpkg) but none of the engine: CodeQL's job runs it before it
// starts watching the compiler, so that only the engine's own code is analysed (.github/workflows/codeql.yml).
// --sanitize builds engine-sanitize/ with ASan+UBSan (Linux only -- see engine/CMakePresets.json)
// for local reproduction of what the sanitize CI job runs; it is never combined with --install
// since a sanitizer-instrumented binary is a diagnostic build, not something to package.
// --coverage builds engine-coverage/ with Clang's source-based coverage (scripts/engineCoverage.mjs), a diagnostic build like
// --sanitize's, never installed. Both use the computer's own compiler: Zig ships neither runtime.
const systemCompiler = process.argv.includes('--system-compiler');
const noMetis = process.argv.includes('--no-metis');
const preset = process.argv.includes('--sanitize') ? 'sanitize' :
    process.argv.includes('--coverage') ? 'coverage' :
    systemCompiler ? (noMetis ? 'system-no-metis' : 'system') :
    noMetis ? 'development-no-metis' : 'development';
const presetBinaryDirName = {
    development: 'engine', 'development-no-metis': 'engine-no-metis', system: 'engine-system', 'system-no-metis': 'engine-system-no-metis',
    sanitize: 'engine-sanitize', coverage: 'engine-coverage'
}[preset];
if (!await pathExists(join(vcpkgDirectory, 'scripts', 'buildsystems', 'vcpkg.cmake'))) {
    throw new Error('The development dependencies are not configured. Run npm run setup first.');
}
const binaryDirIndex = process.argv.indexOf('--binary-dir');
if (binaryDirIndex >= 0 && !process.argv[binaryDirIndex + 1]) throw new Error('--binary-dir needs a folder.');
const binaryDir = binaryDirIndex >= 0 ? resolve(process.argv[binaryDirIndex + 1]) : null;
await configureEngine(preset, { binaryDir });
if (process.argv.includes('--configure-only')) process.exit(0);
await run('cmake', binaryDir ? ['--build', binaryDir, '--config', 'RelWithDebInfo', ...buildParallelArguments()]
    : ['--build', '--preset', preset, ...buildParallelArguments()], { cwd: join(rootDirectory, 'engine') });

// Regenerated on every engine build, same as protobuf_generate_cpp() above regenerates the C++
// side on every `cmake --build` -- keeps src/generated/reportMessages.mjs from ever silently
// drifting out of sync with protocol/engineProtocol.proto after an edit to it.
await run(process.execPath, [join(rootDirectory, 'scripts', 'generateReportProtocol.mjs')]);

if (process.argv.includes('--install')) {
    const engineBuildDir = binaryDir ?? join(rootDirectory, 'out', presetBinaryDirName);
    const enginePackageDir = join(rootDirectory, 'out', 'packageResources', 'engine');
    await rm(enginePackageDir, { recursive: true, force: true });
    await run('cmake', ['--install', engineBuildDir, '--config', 'RelWithDebInfo', '--prefix', enginePackageDir]);
}
