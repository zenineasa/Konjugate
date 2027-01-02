// Copyright © 2027 Zenin Easa Panthakkalakath

// The pip package (docs/proposals/engineCommandLine.md, stage 8; docs/engineCli.md, "Python: the konjugate package"): one wheel per
// platform, konjugate-<version>-py3-none-<tag>.whl in out/wheels, holding the Python API (packaging/python/konjugate) and, as its
// `engine` folder, the engine on its own exactly as scripts/packEngineArchive.mjs staged it (out/engineArchive/<name>/: the signed
// `konjugate` binary with the SDK beside it), so `make engineArchive` comes first. No Python code is compiled, so one wheel serves every
// Python 3 (py3-none); the tag is the engine's platform: macOS 15 (the engine's minimum), manylinux_2_28 (glibc 2.28, the Zig-built
// engine's floor, every other library linked in), Windows x64. pip puts a `konjugate` command on PATH, the engine itself.
//
// Reproducible as the engine's archive is: entries in a fixed order, one modification time (SOURCE_DATE_EPOCH, else the commit's).
//
//   node scripts/packEngineWheel.mjs [--staged <staged engine folder>] [--out <folder>] [--version <version>] [--platform <darwin-arm64|…>]

import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { zipSync } from 'fflate';
import { platformKey } from '../src/toolchainPins.mjs';
import { engineArchiveFolder, modificationTime, zipTime } from './packEngineArchive.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));

// The wheel's platform tag for each platform the engine is packed for.
export const wheelPlatformTags = {
    'darwin-arm64': 'macosx_15_0_arm64',
    'darwin-x64': 'macosx_15_0_x86_64',
    'linux-x64': 'manylinux_2_28_x86_64',
    'linux-arm64': 'manylinux_2_28_aarch64',
    'win32-x64': 'win_amd64'
};

export const wheelName = (version, platform) => `konjugate-${version}-py3-none-${wheelPlatformTags[platform]}.whl`;

// PEP 427's RECORD digest: SHA-256, URL-safe base64 without padding.
const recordDigest = (bytes) => `sha256=${createHash('sha256').update(bytes).digest('base64url')}`;

async function filesUnder(folder, prefix) {
    const listed = [];
    for (const name of (await readdir(folder)).sort()) {
        // Python's caches, left by running the staged engine's SDK, are not part of it.
        if (name === '__pycache__') continue;
        const path = join(folder, name);
        const info = await lstat(path);
        if (info.isSymbolicLink()) throw new Error(`${path} is a symbolic link; the wheel carries files only.`);
        if (info.isDirectory()) listed.push(...await filesUnder(path, `${prefix}/${name}`));
        else listed.push({ name: `${prefix}/${name}`, bytes: await readFile(path), executable: (info.mode & 0o111) !== 0 });
    }
    return listed;
}

// METADATA (core metadata 2.4): the licence as an SPDX expression with its file, pandas as an extra, the README as the description.
function metadata(version, readme) {
    return [
        'Metadata-Version: 2.4',
        'Name: konjugate',
        `Version: ${version}`,
        'Summary: Konjugate\'s simulation engine for Python: run, validate and batch-run Konjugate projects from a notebook or a script',
        'Author: Zenin Easa Panthakkalakath',
        'License-Expression: MPL-2.0',
        'License-File: LICENSE',
        'Project-URL: Homepage, https://github.com/zenineasa/Konjugate',
        'Project-URL: Documentation, https://github.com/zenineasa/Konjugate/blob/master/docs/engineCli.md#python-the-konjugate-package',
        'Classifier: Programming Language :: Python :: 3',
        'Classifier: Operating System :: MacOS',
        'Classifier: Operating System :: POSIX :: Linux',
        'Classifier: Operating System :: Microsoft :: Windows',
        'Classifier: Topic :: Scientific/Engineering',
        'Requires-Python: >=3.9',
        'Provides-Extra: pandas',
        'Requires-Dist: pandas; extra == "pandas"',
        'Description-Content-Type: text/markdown',
        '',
        readme
    ].join('\n');
}

export async function packEngineWheel({ version, platform = platformKey(), staged, out = join(root, 'out/wheels') } = {}) {
    if (!version) version = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version;
    const tag = wheelPlatformTags[platform];
    if (!tag) throw new Error(`No wheel tag for the platform ${platform}.`);
    staged ??= join(root, 'out/engineArchive', engineArchiveFolder(version, platform));
    const binaryName = platform.startsWith('win32-') ? 'konjugate.exe' : 'konjugate';
    await lstat(join(staged, binaryName)).catch(() => { throw new Error(`No staged engine at ${join(staged, binaryName)}: run make engineArchive first.`); });

    const source = join(root, 'packaging/python/konjugate/__init__.py');
    const api = (await readFile(source, 'utf8')).replace(/^__version__ = "development"$/m, `__version__ = ${JSON.stringify(version)}`);
    if (!api.includes(`__version__ = ${JSON.stringify(version)}`)) throw new Error(`${source} has no __version__ = "development" line to set.`);
    const readme = (await readFile(join(root, 'packaging/python/README.md'), 'utf8')).replace(/^<!--[^]*?-->\n\n/, '');
    const distInfo = `konjugate-${version}.dist-info`;
    const files = [
        { name: 'konjugate/__init__.py', bytes: Buffer.from(api) },
        ...await filesUnder(staged, 'konjugate/engine'),
        { name: `${distInfo}/METADATA`, bytes: Buffer.from(metadata(version, readme)) },
        { name: `${distInfo}/WHEEL`, bytes: Buffer.from(`Wheel-Version: 1.0\nGenerator: konjugate (scripts/packEngineWheel.mjs)\nRoot-Is-Purelib: false\nTag: py3-none-${tag}\n`) },
        { name: `${distInfo}/entry_points.txt`, bytes: Buffer.from('[console_scripts]\nkonjugate = konjugate:_main\n') },
        { name: `${distInfo}/licenses/LICENSE`, bytes: await readFile(join(root, 'LICENSE')) }
    ];
    const record = [...files.map((file) => `${file.name},${recordDigest(file.bytes)},${file.bytes.length}`), `${distInfo}/RECORD,,`, ''].join('\n');
    files.push({ name: `${distInfo}/RECORD`, bytes: Buffer.from(record) });

    // Unix modes in the entries' external attributes, so pip installs the engine executable.
    const mtime = zipTime(modificationTime());
    const entries = {};
    for (const file of files) {
        entries[file.name] = [new Uint8Array(file.bytes), { level: 9, mtime, os: 3, attrs: ((file.executable ? 0o100755 : 0o100644) << 16) >>> 0 }];
    }
    const bytes = Buffer.from(zipSync(entries));
    await mkdir(out, { recursive: true });
    const wheel = join(out, wheelName(version, platform));
    await writeFile(wheel, bytes);
    return { wheel, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const { values } = parseArgs({ options: { staged: { type: 'string' }, out: { type: 'string' }, version: { type: 'string' }, platform: { type: 'string' } } });
    try {
        const { wheel, size, sha256 } = await packEngineWheel({
            version: values.version, ...(values.platform ? { platform: values.platform } : {}), ...(values.staged ? { staged: resolve(values.staged) } : {}),
            ...(values.out ? { out: resolve(values.out) } : {})
        });
        console.log(`Created ${wheel} (${size} bytes, SHA-256 ${sha256})`);
    } catch (error) {
        console.error(error.message);
        process.exit(1);
    }
}
