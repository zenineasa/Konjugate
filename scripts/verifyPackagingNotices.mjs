// Copyright © 2026-2027 Zenin Easa Panthakkalakath

import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { access, readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { unzipSync } from 'fflate';

// The packaged app's resources directory, or with --engine-archive the folder of the engine on its own (scripts/packEngineArchive.mjs,
// docs/proposals/engineCommandLine.md, stage 6): the notices and licences of what the engine is built from, Konjugate's licence and the
// README, and its `konjugate` binary, which must have METIS. The engine's archive carries no toolchain, so none of their licences. With
// --wheel, the pip package (scripts/packEngineWheel.mjs, stage 8): unpacked, its `konjugate/engine` folder is checked as the engine's
// archive is, and its metadata must name the licence, carry it and list every file with its digest.
const mode = process.argv[2];
const engineArchive = mode === '--engine-archive' || mode === '--wheel';
let resourcesDirectory = process.argv[engineArchive ? 3 : 2];
if (!resourcesDirectory) {
    throw new Error('Pass the packaged application resources directory, or --engine-archive and the engine archive\'s folder, or --wheel and the wheel.');
}
if (mode === '--wheel') resourcesDirectory = unpackWheel(resolve(resourcesDirectory));

function unpackWheel(wheel) {
    const folder = mkdtempSync(join(tmpdir(), 'konjugateWheelNotices-'));
    process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
    const files = unzipSync(new Uint8Array(readFileSync(wheel)));
    // Only names inside the folder are written (no absolute path, no "..", no drive or Windows separator), and none a RECORD line could
    // not name plainly.
    for (const name of Object.keys(files)) {
        if (!name || name.startsWith('/') || /[\\:,"\r\n\0]/.test(name) || name.split('/').some((part) => part === '..' || part === '.')) {
            throw new Error(`The wheel holds a file named ${JSON.stringify(name)}, not a path inside it.`);
        }
    }
    for (const [name, bytes] of Object.entries(files)) {
        if (name.endsWith('/')) continue;
        mkdirSync(dirname(join(folder, name)), { recursive: true });
        writeFileSync(join(folder, name), bytes);
    }
    const distInfo = Object.keys(files).find((name) => /^konjugate-[^/]+\.dist-info\/METADATA$/.test(name))?.split('/')[0];
    if (!distInfo) throw new Error(`${wheel} has no konjugate-<version>.dist-info/METADATA.`);
    const metadata = Buffer.from(files[`${distInfo}/METADATA`]).toString('utf8');
    if (!/^License-Expression: MPL-2\.0$/m.test(metadata) || !/^License-File: LICENSE$/m.test(metadata)) throw new Error('The wheel\'s METADATA does not name its licence, MPL-2.0, and its file.');
    if (!Buffer.from(files[`${distInfo}/licenses/LICENSE`] ?? []).toString('utf8').startsWith('Mozilla Public License Version 2.0')) throw new Error('The wheel carries no LICENSE of Konjugate\'s.');
    const record = new Map(Buffer.from(files[`${distInfo}/RECORD`] ?? []).toString('utf8').split(/\r?\n/).filter(Boolean).map((line) => [line.split(',')[0], line]));
    for (const [name, bytes] of Object.entries(files)) {
        if (name.endsWith('/') || name === `${distInfo}/RECORD`) continue;
        const expected = `${name},sha256=${createHash('sha256').update(bytes).digest('base64url')},${bytes.length}`;
        if (record.get(name) !== expected) throw new Error(`The wheel's RECORD does not list ${name} as it is.`);
    }
    if (record.size !== Object.keys(files).filter((name) => !name.endsWith('/')).length) throw new Error('The wheel\'s RECORD lists files the wheel lacks.');
    const engine = join(folder, 'konjugate', 'engine');
    chmodSync(join(engine, process.platform === 'win32' ? 'konjugate.exe' : 'konjugate'), 0o755);
    return engine;
}
const engineName = process.platform === 'win32' ? (engineArchive ? 'konjugate.exe' : 'konjugateEngine.exe') : (engineArchive ? 'konjugate' : 'konjugateEngine');

const engineFiles = [
    'ThirdPartyNotices.md',
    join('thirdPartyLicenses', 'apache2.txt'),
    join('thirdPartyLicenses', 'metis.txt'),
    join('thirdPartyLicenses', 'gklib.txt'),
    join('thirdPartyLicenses', 'boostSoftwareLicense1.0.txt'),
    join('thirdPartyLicenses', 'nlopt.txt'),
    join('thirdPartyLicenses', 'protobuf.txt'),
    join('thirdPartyLicenses', 'utf8Range.txt'),
    join('thirdPartyLicenses', 'zlib.txt'),
    join('thirdPartyLicenses', 'zstd.txt'),
    // The mingw-w64 runtime a Windows engine built by Zig carries (engine/CMakeLists.txt installs its notice on Windows).
    ...(process.platform === 'win32' ? [join('thirdPartyLicenses', 'mingwW64.txt')] : [])
];
const expectedFiles = engineArchive ? [...engineFiles, 'LICENSE', 'README.md', engineName] : [
    ...engineFiles,
    // Konjugate's Python (ThirdPartyNotices.md, "Konjugate's Python"): CPython's own licence and those of what it carries.
    ...['cpython', 'pip', 'openssl', 'sqlite', 'libffi', 'expat', 'mpdecimal', 'liblzma', 'bzip2', 'zlib', 'zlibNg', 'zstd', 'libedit', 'ncurses', 'libuuid']
        .map((name) => join('thirdPartyLicenses', 'python', `${name}.txt`)),
    // Konjugate's compiler, Zig, and what it carries (docs/proposals/oneCompilerEveryPlatform.md, recommendation 19).
    join('thirdPartyLicenses', 'zig.txt'),
    join('thirdPartyLicenses', 'llvm.txt'),
    join('thirdPartyLicenses', 'musl.txt'),
    join('thirdPartyLicenses', 'mingwW64.txt'),
    join('thirdPartyLicenses', 'glibc.txt'),
    join('thirdPartyLicenses', 'lgpl2.1.txt'),
    join('thirdPartyLicenses', 'apsl2.txt')
];

for (const relativePath of expectedFiles) {
    await access(join(resolve(resourcesDirectory), relativePath));
}

const notice = await readFile(join(resolve(resourcesDirectory), 'ThirdPartyNotices.md'), 'utf8');
if (!notice.includes('METIS 5.1.0') || !notice.includes('Regents of the University of Minnesota')) {
    throw new Error('The packaged third-party notice does not contain the expected METIS attribution.');
}

const apacheLicense = await readFile(
    join(resolve(resourcesDirectory), 'thirdPartyLicenses', 'apache2.txt'),
    'utf8'
);
if (!apacheLicense.includes('Apache License') || !apacheLicense.includes('Version 2.0, January 2004')) {
    throw new Error('The packaged Apache 2.0 license is incomplete.');
}

const metisLicense = await readFile(
    join(resolve(resourcesDirectory), 'thirdPartyLicenses', 'metis.txt'),
    'utf8'
);
if (!metisLicense.includes('Regents of the University of Minnesota') ||
    !metisLicense.includes('Apache License, Version 2.0')) {
    throw new Error('The packaged METIS notice is incomplete.');
}

const expectedLicenseContent = {
    'gklib.txt': 'Regents of the University of Minnesota',
    'boostSoftwareLicense1.0.txt': 'Boost Software License',
    'nlopt.txt': 'Massachusetts Institute of Technology',
    'protobuf.txt': 'Copyright 2008 Google Inc',
    'utf8Range.txt': 'Copyright (c) 2019 Yibo Cai',
    'zlib.txt': 'Jean-loup Gailly and Mark Adler',
    'zstd.txt': 'For Zstandard software'
};
if (!engineArchive) {
    expectedLicenseContent[join('python', 'cpython.txt')] = 'PYTHON SOFTWARE FOUNDATION LICENSE VERSION 2';
    expectedLicenseContent[join('python', 'pip.txt')] = 'The pip developers';
}
for (const [fileName, expectedSubstring] of Object.entries(expectedLicenseContent)) {
    const content = await readFile(join(resolve(resourcesDirectory), 'thirdPartyLicenses', fileName), 'utf8');
    if (!content.includes(expectedSubstring)) {
        throw new Error(`The packaged ${fileName} is incomplete (expected to contain "${expectedSubstring}").`);
    }
}

if (engineArchive) {
    const license = await readFile(join(resolve(resourcesDirectory), 'LICENSE'), 'utf8');
    if (!license.startsWith('Mozilla Public License Version 2.0')) throw new Error('The engine archive\'s LICENSE is not Konjugate\'s licence.');
    const readme = await readFile(join(resolve(resourcesDirectory), 'README.md'), 'utf8');
    if (!readme.startsWith('# Konjugate\'s engine, on its own') || !readme.includes('docs/engineCli.md')) throw new Error('The engine archive\'s README is not packaging/engine/README.md.');
}

const enginePath = engineArchive ? join(resolve(resourcesDirectory), engineName) : join(resolve(resourcesDirectory), 'engine', engineName);
await access(enginePath);
const capabilities = await new Promise((resolveCapabilities, reject) => {
    const child = spawn(enginePath, ['capabilities'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    let diagnostics = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { diagnostics += chunk; });
    child.once('error', reject);
    child.once('close', (code) => {
        if (code !== 0) reject(new Error(diagnostics || `The packaged engine exited with code ${code}.`));
        else {
            try {
                resolveCapabilities(JSON.parse(output));
            } catch (error) {
                reject(new Error(`The packaged engine returned invalid capabilities: ${error.message}`));
            }
        }
    });
});
if (capabilities.metis?.available !== true || !capabilities.metis.version) {
    throw new Error('The packaged engine does not provide the required METIS runtime.');
}

console.log(`Verified third-party notices${engineArchive ? ', the licence, the README' : ''}${mode === '--wheel' ? ', the wheel\'s metadata and RECORD' : ''} and METIS ${capabilities.metis.version} in ${mode === '--wheel' ? resolve(process.argv[3]) : resolve(resourcesDirectory)}`);
