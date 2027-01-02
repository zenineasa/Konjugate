// Copyright © 2027 Zenin Easa Panthakkalakath

// The engine on its own (docs/proposals/engineCommandLine.md, stage 6; docs/engineCli.md, "The engine on its own"): the engine as
// `make engine` installs it (out/packageResources/engine) packed as konjugate-engine-<version>-<platform>.tar.gz, a .zip on Windows,
// in out/release beside the app's downloads. One folder of the same name holds the `konjugate` binary; the SDK's headers and sources and
// the FMI standard's headers, which it compiles programs and FMU glue against (engineSdkDirectory finds them beside it); the Python SDK;
// Konjugate's licence, the third-party notices and licences; and a short README (packaging/engine/README.md). No toolchain: `konjugate
// toolchains install` fetches them. The release's signed manifest lists the archive's SHA-256 (scripts/signUpdateManifest.mjs).
//
// On macOS the binary is signed with the Developer ID and the hardened runtime, with the engine's entitlements (it loads programs and
// FMUs built on the person's computer), and notarized, as the app is; without an identity it is signed ad hoc. A bare binary cannot
// carry a stapled ticket: Gatekeeper looks the notarization up online the first time a downloaded copy runs. Windows: unsigned until the
// app's Windows build is signed (the proposal's open question 4). Linux: the Zig-built engine needs glibc 2.28 (scripts/engineZig.mjs).
//
// The archive is the same bytes for the same files: entries sorted, owner 0, one modification time (SOURCE_DATE_EPOCH, else the commit's).
//
//   node scripts/packEngineArchive.mjs [--engine <installed engine folder>] [--out <folder>] [--version <version>] [--platform <darwin-arm64|…>]
//       [--mac-sign-identity "Developer ID Application: …"] [--notary-key <AuthKey.p8> --notary-key-id <id> --notary-issuer <id> | --notary-profile <name>]

import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import { zipSync } from 'fflate';
import { platformKey } from '../src/toolchainPins.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));

export const engineArchiveName = (version, platform) => `konjugate-engine-${version}-${platform}${platform.startsWith('win32-') ? '.zip' : '.tar.gz'}`;
export const engineArchiveFolder = (version, platform) => `konjugate-engine-${version}-${platform}`;

// Every file under `folder`, as [relative path with '/', absolute path, executable], sorted by path; a symbolic link is refused, since
// neither archive form here carries one and the engine's install makes none.
async function filesUnder(folder, prefix = '') {
    const listed = [];
    for (const name of (await readdir(folder)).sort()) {
        const path = join(folder, name);
        const relative = prefix ? `${prefix}/${name}` : name;
        const info = await lstat(path);
        if (info.isSymbolicLink()) throw new Error(`${path} is a symbolic link; the engine's archive carries files only.`);
        if (info.isDirectory()) listed.push({ relative, path, directory: true }, ...await filesUnder(path, relative));
        else listed.push({ relative, path, directory: false, executable: (info.mode & 0o111) !== 0 });
    }
    return listed;
}

// A POSIX ustar header: a name longer than 100 bytes is split at a '/' into the 155-byte prefix and the name.
function tarHeader({ name, size, mode, mtime, directory }) {
    const header = Buffer.alloc(512);
    let entryName = name;
    let prefix = '';
    if (Buffer.byteLength(entryName) > 100) {
        const cut = [...entryName.matchAll(/\//g)].map((match) => match.index).find((index) => index < entryName.length - 1 && Buffer.byteLength(entryName.slice(index + 1)) <= 100);
        if (cut === undefined || Buffer.byteLength(entryName.slice(0, cut)) > 155) throw new Error(`${name} is too long for a ustar archive.`);
        prefix = entryName.slice(0, cut);
        entryName = entryName.slice(cut + 1);
    }
    const field = (text, offset, length) => header.write(text, offset, length, 'utf8');
    const octal = (value, offset, length) => field(`${value.toString(8).padStart(length - 1, '0')}\0`, offset, length);
    field(entryName, 0, 100);
    octal(mode, 100, 8);
    octal(0, 108, 8);
    octal(0, 116, 8);
    octal(size, 124, 12);
    octal(mtime, 136, 12);
    header.fill(' ', 148, 156);
    field(directory ? '5' : '0', 156, 1);
    field('ustar\0', 257, 6);
    field('00', 263, 2);
    field(prefix, 345, 155);
    let sum = 0;
    for (const byte of header) sum += byte;
    field(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8);
    return header;
}

async function tarGz(entries, mtime) {
    const parts = [];
    for (const entry of entries) {
        if (entry.directory) {
            parts.push(tarHeader({ name: `${entry.name}/`, size: 0, mode: 0o755, mtime, directory: true }));
            continue;
        }
        const bytes = await readFile(entry.path);
        parts.push(tarHeader({ name: entry.name, size: bytes.length, mode: entry.executable ? 0o755 : 0o644, mtime, directory: false }), bytes);
        if (bytes.length % 512) parts.push(Buffer.alloc(512 - (bytes.length % 512)));
    }
    parts.push(Buffer.alloc(1024));
    return gzipSync(Buffer.concat(parts), { level: 9 });
}

async function zip(entries, mtime) {
    const files = {};
    for (const entry of entries) {
        if (!entry.directory) files[entry.name] = [new Uint8Array(await readFile(entry.path)), { level: 9, mtime: zipTime(mtime) }];
    }
    return Buffer.from(zipSync(files));
}

// The Date to give fflate for a zip entry's time: zip times are local times, which fflate reads with the local getters, so the time's UTC
// fields are put in a local Date for the same bytes in every time zone; and the earliest a zip can say is 1980-01-01 (fflate throws
// before it, SOURCE_DATE_EPOCH=0 among others).
export function zipTime(seconds) {
    const utc = new Date(Math.max(seconds, 315532800) * 1000);
    return new Date(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate(), utc.getUTCHours(), utc.getUTCMinutes(), utc.getUTCSeconds());
}

// One modification time for every entry: SOURCE_DATE_EPOCH, else the commit's (scripts/packEngineWheel.mjs uses it too).
export function modificationTime() {
    if (/^\d+$/.test(process.env.SOURCE_DATE_EPOCH ?? '')) return Number(process.env.SOURCE_DATE_EPOCH);
    try {
        return Number(execFileSync('git', ['log', '-1', '--format=%ct'], { cwd: root, encoding: 'utf8' }).trim());
    } catch {
        return Math.floor(Date.now() / 1000);
    }
}

function run(command, args, options = {}) {
    const result = spawnSync(command, args, { encoding: 'utf8', ...options });
    if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed:\n${result.stderr || result.stdout || result.error?.message}`);
    return result.stdout;
}

// Signs the Mach-O files of the folder (any library first, the binary last) and checks the signatures.
function signMacEngine(folder, binary, identity) {
    const libraries = readdirSync(folder).sort().filter((name) => name.endsWith('.dylib')).map((name) => join(folder, name));
    const developerId = ['--timestamp', '--options', 'runtime'];
    for (const library of libraries) run('codesign', ['--force', ...(identity ? developerId : []), '--sign', identity || '-', library]);
    run('codesign', ['--force', '--identifier', 'com.konjugate.engine', ...(identity ? [...developerId, '--entitlements', join(root, 'packaging/macos/engine.entitlements')] : []),
        '--sign', identity || '-', binary]);
    for (const file of [...libraries, binary]) run('codesign', ['--verify', '--strict', '--verbose=2', file]);
}

// Submits the signed folder, zipped, to Apple's notary service and waits; anything but Accepted fails, with the service's log.
async function notarize(folder, notary) {
    const scratch = await mkdtemp(join(tmpdir(), 'konjugateNotarize-'));
    try {
        const submission = join(scratch, 'engine.zip');
        run('ditto', ['-c', '-k', '--keepParent', folder, submission]);
        const credentials = notary.key ? ['--key', notary.key, '--key-id', notary.keyId, '--issuer', notary.issuer] : ['--keychain-profile', notary.profile];
        const answer = spawnSync('xcrun', ['notarytool', 'submit', submission, ...credentials, '--wait', '--output-format', 'json'], { encoding: 'utf8' });
        let outcome = {};
        try {
            outcome = JSON.parse(answer.stdout);
        } catch {
            // Said below.
        }
        if (outcome.status !== 'Accepted') {
            const log = outcome.id ? spawnSync('xcrun', ['notarytool', 'log', outcome.id, ...credentials], { encoding: 'utf8' }).stdout : '';
            throw new Error(`Notarization of the engine was not accepted (${outcome.status ?? 'no answer'}):\n${answer.stderr}${answer.stdout}\n${log}`);
        }
        console.log(`Notarized the engine (submission ${outcome.id}).`);
    } finally {
        await rm(scratch, { recursive: true, force: true });
    }
}

export async function packEngineArchive({ engine = join(root, 'out/packageResources/engine'), out = join(root, 'out/release'), version, platform = platformKey(),
    macSignIdentity = '', notary = null, staging = join(root, 'out/engineArchive') } = {}) {
    if (!version) version = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version;
    const windows = platform.startsWith('win32-');
    const engineName = windows ? 'konjugateEngine.exe' : 'konjugateEngine';
    const binaryName = windows ? 'konjugate.exe' : 'konjugate';
    await lstat(join(engine, engineName)).catch(() => { throw new Error(`No engine at ${join(engine, engineName)}: run make engine (node scripts/buildEngine.mjs --install) first.`); });
    const folderName = engineArchiveFolder(version, platform);
    const folder = join(staging, folderName);
    await rm(staging, { recursive: true, force: true });
    await mkdir(staging, { recursive: true });
    // The install tree as it is, but the engine named `konjugate` (the command the proposal names, open question 1) and no debug files.
    await cp(engine, folder, { recursive: true, filter: (source) => !/\.(pdb|dSYM)$/.test(source) && resolve(source) !== resolve(join(engine, engineName)) });
    await cp(join(engine, engineName), join(folder, binaryName));
    await cp(join(root, 'LICENSE'), join(folder, 'LICENSE'));
    await writeFile(join(folder, 'README.md'), (await readFile(join(root, 'packaging/engine/README.md'), 'utf8')).replace(/^<!--[^]*?-->\n\n/, ''));
    if (platform.startsWith('darwin-')) {
        if (process.platform !== 'darwin') throw new Error('The macOS engine is signed on a Mac.');
        signMacEngine(folder, join(folder, binaryName), macSignIdentity);
        if (notary) {
            if (!macSignIdentity) throw new Error('Notarizing the engine needs a Developer ID identity (--mac-sign-identity).');
            await notarize(folder, notary);
        }
    }
    const entries = (await filesUnder(folder, folderName)).map((entry) => ({ ...entry, name: entry.relative }));
    entries.unshift({ name: folderName, directory: true });
    const mtime = modificationTime();
    const bytes = windows ? await zip(entries, mtime) : await tarGz(entries, mtime);
    await mkdir(out, { recursive: true });
    const archive = join(out, engineArchiveName(version, platform));
    await writeFile(archive, bytes);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    return { archive, folder, sha256, size: bytes.length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const { values } = parseArgs({
        options: {
            engine: { type: 'string' }, out: { type: 'string' }, version: { type: 'string' }, platform: { type: 'string' },
            'mac-sign-identity': { type: 'string' }, 'notary-key': { type: 'string' }, 'notary-key-id': { type: 'string' }, 'notary-issuer': { type: 'string' },
            'notary-profile': { type: 'string' }
        }
    });
    const notary = values['notary-key'] ? { key: values['notary-key'], keyId: values['notary-key-id'], issuer: values['notary-issuer'] }
        : values['notary-profile'] ? { profile: values['notary-profile'] } : null;
    try {
        const { archive, sha256, size } = await packEngineArchive({
            ...(values.engine ? { engine: resolve(values.engine) } : {}), ...(values.out ? { out: resolve(values.out) } : {}),
            version: values.version, ...(values.platform ? { platform: values.platform } : {}), macSignIdentity: values['mac-sign-identity'] ?? '', notary
        });
        console.log(`Created ${archive} (${size} bytes, SHA-256 ${sha256})`);
    } catch (error) {
        console.error(error.message);
        process.exit(1);
    }
}
