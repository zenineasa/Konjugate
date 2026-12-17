/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The comparison tools, pinned, and where they live: outside the repository, kept between runs, installed by npm run benchmark:setup
// (benchmarks/setup.mjs) with nothing installed by hand and no administrator rights. KONJUGATE_BENCHMARK_TOOLS chooses the place, by
// default ~/.konjugate-benchmarks:
//
//   uv/            uv, the Python installer, downloaded at the version below and checked against its SHA-256
//   pythons/       the Python below, a standalone build uv downloads
//   python/        a virtual environment with exactly the packages of requirements.lock, each checked against its hash
//   julia-<v>/     Julia, the official build at the version below, checked against its SHA-256
//   julia-depot/   Julia's packages, exactly as julia/Manifest.toml pins them, precompiled
//   openmodelica-<v>/  OpenModelica's command-line build at the version below, from its build server, checked against its SHA-256
//
// OpenModelica's builds are kept on its build server for only about ten days and it publishes no checksums of them, so the SHA-256s
// below are our own, taken when the pin was moved; a build no longer there is moved to a newer one by a commit, as any pin is. Until
// 1.28.0 is released the pin is a 1.28 beta (openModelica.beta), and every report that shows it says so. OpenModelica in Docker, the
// image below, is what npm run benchmark:openmodelica still runs; it goes once the comparisons run OpenModelica natively.
// Supported: macOS (arm64, x64) and Linux (x64, arm64). Windows is not supported by these scripts.

import { homedir } from 'node:os';
import { join } from 'node:path';

export const toolHome = process.env.KONJUGATE_BENCHMARK_TOOLS ?? join(homedir(), '.konjugate-benchmarks');

export const uvVersion = '0.13.1';
export const pythonVersion = '3.12.15';
export const juliaVersion = '1.13.4';
// OpenModelica: the build, what its omc --version prints, and where each platform's command-line zip is (the folder on
// build.openmodelica.org/omc/builds/ and the name in the file's, with its SHA-256); macOS has one universal build for both processors.
export const openModelica = {
    version: 'v1.28.0-dev.beta.1-29-g92298d6d33',
    omcVersion: 'v1.28.0-dev.beta.1.29+g92298d6d33.rust',
    beta: true,
    channel: 'rust-1.28'
};
// The methods the comparisons run OpenModelica with, by family, as its executables' flags; setup runs each once to prove it. DASSL is
// left out: 1.28 deprecates it for IDA and 2.0 removes it. gbode offers no Rosenbrock method (rodas4 is refused), so the stiff family
// has its implicit Runge-Kutta methods, Radau IIA of order 5 and ESDIRK of order 4.
export const openModelicaMethods = {
    adaptive: [['dopri45', ['-s=gbode', '-gbm=dopri45']], ['tsit5', ['-s=gbode', '-gbm=tsit5']]],
    stiff: [['radauIIA5', ['-s=gbode', '-gbm=radauIIA5']], ['esdirk4', ['-s=gbode', '-gbm=esdirk4']]],
    bdf: [['ida', ['-s=ida']], ['cvode', ['-s=cvode']]]
};
export const openModelicaImage = 'openmodelica/openmodelica:v1.27.1-minimal@sha256:ac9a0223e69b8055d444b42f58ccb9680342b56848c68b81385bf83d7c0ba824';

const platforms = {
    'darwin-arm64': { uv: ['aarch64-apple-darwin', 'cfe454573412ff7380d15fc7dae5997ab53ffce72fce0a78e91ddbc84001acd2'], julia: ['mac/aarch64', 'macaarch64', '8e58a1993ecbadb9a762a987eefa4e484b364a8560349609cc05e93287b9a8fe'], openModelica: ['mac/binaries', 'macos-universal', '73a2c6bf0cb2fe0003fd00f5de1d63c1195c1c48550a9f25a6758e1582a19c94'] },
    'darwin-x64': { uv: ['x86_64-apple-darwin', 'bb7b805bdcf3d0bc8c74ceb94569e6b3e8aa35bd492acdbb9d46bf46d9d4ff6b'], julia: ['mac/x64', 'mac64', 'c84de0fcb4268841f296fd56c47c27383d81358033428389b0d1882b110b9bcd'], openModelica: ['mac/binaries', 'macos-universal', '73a2c6bf0cb2fe0003fd00f5de1d63c1195c1c48550a9f25a6758e1582a19c94'] },
    'linux-x64': { uv: ['x86_64-unknown-linux-gnu', 'eadd9d27c134ab5ac1ffd4473b97a741407f3ea238288f03121fc4deddf90220'], julia: ['linux/x64', 'linux-x86_64', 'cf1658f13b91facccd57d41464d7125a0e48a1d24f49062d71532d04d4ec4130'], openModelica: ['linux/openmodelicaup', 'x86_64-linux', '0fec37c07b7cdcbca3547b3702baba5b33ff0fa3ef85161a58bf518ebc551cbc'] },
    'linux-arm64': { uv: ['aarch64-unknown-linux-gnu', '9041c73c99fdc5892cf128140beb354eca9231d502068cc36e6cb53a8e59ad14'], julia: ['linux/aarch64', 'linux-aarch64', 'd1814cb51e49a1ecd0c95ff0e4ac267ec5ddaba051f5eed2d866d55e40274de5'], openModelica: ['linux/openmodelicaup', 'aarch64-linux', '5b07378a9a65f0f56456b13f7c589dbc7012da6dba97a0f48cee4cbed742f95e'] }
};

// The downloads for this computer, or why there are none.
export function downloads() {
    const key = `${process.platform}-${process.arch}`;
    const platform = platforms[key];
    if (!platform) {
        throw new Error(process.platform === 'win32'
            ? 'The performance benchmarks\' scripts do not support Windows; run them on macOS or Linux (the engine\'s accuracy benchmarks, npm run benchmark:accuracy, do run on Windows).'
            : `The performance benchmarks support macOS and Linux on arm64 and x64, not ${key}.`);
    }
    const [triple, uvSha256] = platform.uv;
    const [juliaPath, juliaName, juliaSha256] = platform.julia;
    const minor = juliaVersion.split('.').slice(0, 2).join('.');
    const [openModelicaFolder, openModelicaName, openModelicaSha256] = platform.openModelica;
    return {
        uv: { url: `https://github.com/astral-sh/uv/releases/download/${uvVersion}/uv-${triple}.tar.gz`, sha256: uvSha256, directory: `uv-${triple}` },
        julia: { url: `https://julialang-s3.julialang.org/bin/${juliaPath}/${minor}/julia-${juliaVersion}-${juliaName}.tar.gz`, sha256: juliaSha256 },
        openModelica: {
            url: `https://build.openmodelica.org/omc/builds/${openModelicaFolder}/${openModelica.channel}/OpenModelica-CLI-${openModelica.version}-${openModelicaName}.zip`,
            sha256: openModelicaSha256
        }
    };
}

export const uvExecutable = join(toolHome, 'uv', 'uv');
export const pythonExecutable = join(toolHome, 'python', 'bin', 'python');
export const juliaExecutable = join(toolHome, `julia-${juliaVersion}`, 'bin', 'julia');
export const openModelicaHome = join(toolHome, `openmodelica-${openModelica.version}`);
export const omcExecutable = join(openModelicaHome, 'bin', 'omc');
export const juliaProject = join(import.meta.dirname, 'julia');
export const requirementsLock = join(import.meta.dirname, 'requirements.lock');

// uv keeps its Pythons, their command links and its cache in the tool home (nothing in ~/.local/bin, no change to the shell's PATH), and
// uses only the Python it downloaded, never the computer's own.
export function uvEnvironment(base = process.env) {
    return {
        ...base, UV_PYTHON_INSTALL_DIR: join(toolHome, 'pythons'), UV_PYTHON_BIN_DIR: join(toolHome, 'pythons', 'bin'), UV_CACHE_DIR: join(toolHome, 'uv-cache'),
        UV_PYTHON_PREFERENCE: 'only-managed', UV_NO_CONFIG: '1', UV_NO_MODIFY_PATH: '1'
    };
}

// Julia's packages in the tool home, not the user's own ~/.julia.
export function juliaEnvironment(base = process.env) {
    return { ...base, JULIA_DEPOT_PATH: join(toolHome, 'julia-depot') };
}

// The Julia command and its first arguments.
export const juliaLauncher = () => juliaExecutable;
export const juliaArguments = (...rest) => rest;
