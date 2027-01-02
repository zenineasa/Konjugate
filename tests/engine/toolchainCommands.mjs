/* Copyright © 2027 Zenin Easa Panthakkalakath */

// Konjugate's toolchains found and installed by the engine (docs/proposals/engineCommandLine.md, stage 3), offline:
//   - the release keys the engine carries are the app's (src/updateManifest.mjs), so it takes the manifests the app takes;
//   - `konjugate toolchains install` fetches the release's signed manifest and the toolchain archives it lists (from a folder given as a
//     file:// release, KONJUGATE_RELEASE_URL, signed with test keys, KONJUGATE_RELEASE_PUBLIC_KEYS), checks each against the manifest and
//     the manifest packed in it, and unpacks it where the app unpacks it; installed once, it is not unpacked again;
//   - a damaged archive, one whose files are not the ones its own manifest lists, a manifest signed with other keys or for another
//     version, a toolchain the release does not have, and a wrong command are each refused by code, with nothing unpacked;
//   - a run finds the compiler installed in its toolchains folder, or the one an installation carries packed beside the engine (unpacked
//     then, its progress said as JSON for the app), and builds a C++ program with it when the Settings choose Konjugate's compiler. The
//     compiler here is a stand-in named zig that hands the build to this computer's c++, so no real toolchain is unpacked;
//   - this computer's Python, when it is the one, is looked for once and remembered in the cache folder, and looked for again only when
//     the PATH or the program found changes.
//
//   node tests/engine/toolchainCommands.mjs <konjugateEngine>

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { generateKeyPairSync, createHash } from 'node:crypto';
import { chmod, copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { listTree, packToolchain } from '../../src/packedToolchains.mjs';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import { createUpdateManifest, releaseSigningPublicKeys, signUpdateManifest } from '../../src/updateManifest.mjs';

const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');
const root = fileURLToPath(new URL('../../', import.meta.url));
const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const platform = `${process.platform}-${process.arch === 'arm64' ? 'arm64' : 'x64'}`;
const directory = await mkdtemp(join(tmpdir(), 'konjugateToolchains-'));

function engine(args, environment = {}, program = executable) {
    return new Promise((resolve, reject) => {
        const env = { ...process.env, ...environment };
        for (const name of ['KONJUGATE_CLI_LAUNCHER', 'KONJUGATE_PROVIDER_SETTINGS', 'KONJUGATE_CXX', 'ZIG_GLOBAL_CACHE_DIR', 'ZIG_LOCAL_CACHE_DIR', 'KONJUGATE_PYTHON_HOME']) {
            if (!(name in environment)) delete env[name];
        }
        const child = spawn(program, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk) => { stdout += chunk; });
        child.stderr.on('data', (chunk) => { stderr += chunk; });
        child.once('error', reject);
        child.once('close', (code) => resolve({ code, stdout, stderr }));
    });
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const sha512 = (bytes) => createHash('sha512').update(bytes).digest('hex');
const pem = (key) => key.export({ type: key.type === 'public' ? 'spki' : 'pkcs8', format: 'pem' });
function keyPair() {
    const ecdsa = generateKeyPairSync('ec', { namedCurve: 'P-521' });
    const mlDsa = generateKeyPairSync('ml-dsa-87');
    return { privateKeys: [pem(ecdsa.privateKey), pem(mlDsa.privateKey)], publicKeys: [pem(ecdsa.publicKey), pem(mlDsa.publicKey)] };
}

// A stand-in for Zig: `zig c++ -target <t> …` handed to this computer's c++ without the target.
const zigStandIn = [
    '#!/bin/sh',
    '[ "$1" = "c++" ] && shift',
    'skip=0',
    'for argument do',
    '    shift',
    '    if [ $skip = 1 ]; then skip=0; continue; fi',
    '    if [ "$argument" = "-target" ]; then skip=1; continue; fi',
    '    set -- "$@" "$argument"',
    'done',
    'exec c++ "$@"',
    ''
].join('\n');

// A toolchain packed as scripts/packToolchains.mjs packs one: its tree, its manifest inside, and its descriptor beside it.
async function packed(name, toolchainVersion, files, out) {
    const tree = join(directory, `tree-${name}-${Math.random().toString(36).slice(2)}`);
    for (const [path, { text, executable: runs = false }] of Object.entries(files)) {
        await mkdir(join(tree, ...path.split('/').slice(0, -1)), { recursive: true });
        await writeFile(join(tree, ...path.split('/')), text);
        if (runs) await chmod(join(tree, ...path.split('/')), 0o755);
    }
    await mkdir(out, { recursive: true });
    return packToolchain(tree, await listTree(tree), join(out, `${name}-${toolchainVersion}-${platform}.tar.zst`),
        { name, version: toolchainVersion, platform, parts: name === 'zig' ? { darwinHeaders: true } : {} });
}

// A release folder: the archives named, and the manifest listing them, signed with `keys`, for `forVersion`.
async function release(folder, archives, keys, forVersion = version) {
    await mkdir(folder, { recursive: true });
    const files = [];
    for (const path of archives) {
        const bytes = await readFile(path);
        const name = path.split(/[\\/]/).at(-1);
        await writeFile(join(folder, name), bytes);
        files.push({ name, size: bytes.length, sha512: sha512(bytes) });
    }
    const manifestBytes = createUpdateManifest({ version: forVersion, files });
    await writeFile(join(folder, 'update-manifest.json'), manifestBytes);
    await writeFile(join(folder, 'update-manifest.sig.json'), signUpdateManifest(manifestBytes, keys.privateKeys));
    return pathToFileURL(folder).href;
}

try {
    // ---- The engine's keys are the app's ------------------------------------------------------------------------------------------------
    const source = await readFile(join(root, 'engine', 'src', 'toolchains.cpp'), 'utf8');
    const block = source.slice(source.indexOf('releaseSigningPublicKeys[] = {'), source.indexOf('};', source.indexOf('releaseSigningPublicKeys[] = {')));
    const engineKeys = block.split('"-----BEGIN PUBLIC KEY-----').slice(1)
        .map((part) => `-----BEGIN PUBLIC KEY-----${part.split('-----END PUBLIC KEY-----')[0]}-----END PUBLIC KEY-----\n`.replace(/\\n"\s*"/g, '\n').replace(/\\n/g, '\n'));
    assert.deepEqual(engineKeys.map((key) => key.trim()), releaseSigningPublicKeys.map((key) => key.trim()), 'The engine carries the release keys the app carries.');

    // ---- Installed from a release --------------------------------------------------------------------------------------------------------
    const keys = keyPair();
    const keysPath = join(directory, 'keys.pem');
    await writeFile(keysPath, keys.publicKeys.join(''));
    const packs = join(directory, 'packs');
    const zig = await packed('zig', '0.17.1', { zig: { text: zigStandIn, executable: true }, 'lib/readme.txt': { text: 'Zig, a stand-in.\n' } }, packs);
    const python = await packed('python', '3.13.13', { 'bin/python3': { text: '#!/bin/sh\nexit 1\n', executable: true } }, packs);
    const releaseUrl = await release(join(directory, 'release'), [join(packs, zig.file), join(packs, python.file)], keys);
    const toolchains = join(directory, 'toolchains');
    const offline = { KONJUGATE_RELEASE_URL: releaseUrl, KONJUGATE_RELEASE_PUBLIC_KEYS: keysPath };
    const installed = await engine(['toolchains', 'install', '--zig', '--toolchains', toolchains], offline);
    assert.equal(installed.code, 0, installed.stderr);
    const zigFolder = join(toolchains, `zig-0.17.1-${platform}-${zig.sha256.slice(0, 12)}`);
    assert.match(installed.stdout, /Installed Konjugate's compiler \(Zig\) 0\.17\.1 in /);
    assert.equal(await readFile(join(zigFolder, 'zig'), 'utf8'), zigStandIn, 'Unpacked where the app unpacks it, as it was packed.');
    assert.equal(await readFile(join(zigFolder, 'lib', 'readme.txt'), 'utf8'), 'Zig, a stand-in.\n');
    assert.equal((await readFile(join(zigFolder, '.konjugate-verified'), 'utf8')).trim(), zig.sha256, 'Marked checked, as the app marks it.');
    assert.ok(!(await readdir(toolchains)).some((name) => name.startsWith('python-')), 'Only what was asked for.');
    const again = await engine(['toolchains', 'install', '--zig', '--toolchains', toolchains], offline);
    assert.equal(again.code, 0, again.stderr);
    assert.match(again.stdout, /is installed in /, 'Installed once, it is not unpacked again.');
    const both = await engine(['toolchains', 'install', '--toolchains', join(directory, 'both')], offline);
    assert.equal(both.code, 0, both.stderr);
    assert.deepEqual((await readdir(join(directory, 'both'))).filter((name) => !['downloads'].includes(name) && !name.endsWith('.lock')).sort(),
        [`python-3.13.13-${platform}-${python.sha256.slice(0, 12)}`, `zig-0.17.1-${platform}-${zig.sha256.slice(0, 12)}`], 'Both, with neither named.');

    // ---- Refused, with nothing unpacked --------------------------------------------------------------------------------------------------
    const refused = async (name, args, environment, code, status) => {
        const folder = join(directory, `refused-${name}`);
        const answer = await engine(['toolchains', 'install', ...args, '--toolchains', folder], environment);
        assert.equal(answer.code, status, `${name}: ${answer.stderr}`);
        // Its code on the last line, after what it said it was doing.
        assert.match(answer.stderr, new RegExp(`(^|\\n)${code}: [^\\n]+\\n$`), `${name}: ${answer.stderr}`);
        const left = await readdir(folder).catch(() => []);
        assert.ok(!left.some((entry) => entry.startsWith('zig-') || entry.startsWith('python-')), `${name}: nothing is unpacked (${left.join(', ')}).`);
    };
    // A damaged archive: not the bytes the manifest lists.
    const damagedRelease = join(directory, 'damagedRelease');
    await release(damagedRelease, [join(packs, zig.file)], keys);
    const damagedBytes = await readFile(join(damagedRelease, zig.file));
    damagedBytes[damagedBytes.length >> 1] ^= 0xff;
    await writeFile(join(damagedRelease, zig.file), damagedBytes);
    await refused('damaged', ['--zig'], { ...offline, KONJUGATE_RELEASE_URL: pathToFileURL(damagedRelease).href }, 'TOOLCHAIN_DAMAGED', 3);
    // An archive the manifest vouches for whose files are not the ones packed in it: one changed after its manifest was written.
    const lying = join(directory, 'lyingTree');
    await mkdir(lying, { recursive: true });
    const packedTar = zlib.zstdDecompressSync(await readFile(join(packs, zig.file)), { params: { [zlib.constants.ZSTD_d_windowLogMax]: 31 } });
    await new Promise((resolve, reject) => {
        const child = spawn('tar', ['-x', '-C', lying], { stdio: ['pipe', 'ignore', 'pipe'] });
        child.once('close', (code) => (code === 0 ? resolve() : reject(new Error(`tar exited with ${code}`))));
        child.stdin.end(packedTar);
    });
    await writeFile(join(lying, 'lib', 'readme.txt'), 'Not what its manifest says.\n');
    const lyingTar = await new Promise((resolve, reject) => {
        const child = spawn('tar', ['-c', '-f', '-', '-C', lying, '.konjugate-toolchain.json', 'zig', 'lib'], { stdio: ['ignore', 'pipe', 'pipe'] });
        const chunks = [];
        child.stdout.on('data', (chunk) => chunks.push(chunk));
        child.once('close', (code) => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`tar exited with ${code}`))));
    });
    const lyingPacks = join(directory, 'lyingPacks');
    await mkdir(lyingPacks, { recursive: true });
    await writeFile(join(lyingPacks, zig.file), zlib.zstdCompressSync(lyingTar));
    await refused('lying', ['--zig'], { ...offline, KONJUGATE_RELEASE_URL: await release(join(directory, 'lyingRelease'), [join(lyingPacks, zig.file)], keys) }, 'TOOLCHAIN_DAMAGED', 3);
    // A manifest signed with keys that are not the release's, or for another version.
    await refused('otherKeys', ['--zig'], { KONJUGATE_RELEASE_URL: releaseUrl }, 'SIGNATURE_INVALID', 3);
    await refused('otherVersion', ['--zig'], { ...offline, KONJUGATE_RELEASE_URL: await release(join(directory, 'otherVersion'), [join(packs, zig.file)], keys, '0.0.1') }, 'SIGNATURE_INVALID', 3);
    // A toolchain the release does not have, a release that is not there, and a wrong command.
    await refused('notInRelease', ['--python'], { ...offline, KONJUGATE_RELEASE_URL: await release(join(directory, 'zigOnly'), [join(packs, zig.file)], keys) }, 'TOOLCHAIN_NOT_IN_RELEASE', 3);
    await refused('noRelease', ['--zig'], { ...offline, KONJUGATE_RELEASE_URL: pathToFileURL(join(directory, 'nowhere')).href }, 'DOWNLOAD_FAILED', 5);
    await refused('usage', ['--rust'], offline, 'INVALID_USAGE', 64);

    // ---- Found by a run ------------------------------------------------------------------------------------------------------------------
    // A C++ program, built with Konjugate's compiler when the Settings choose it: the one installed in the toolchains folder.
    const cppProgram = [
        '#include <konjugate/relationshipProvider.hpp>',
        '#include <memory>',
        'namespace {',
        'class Cooler final : public konjugate::sdk::v1::NodeProvider {',
        'public:',
        '    konjugate::sdk::v1::NodeProviderDescription describe() const override { return {"test.cooler", "Cooler", {{"drive", "Drive", "K"}}, {{"cold", "Cold", "W"}}}; }',
        '    void initialize(const konjugate::sdk::v1::InitializationContext&) override {}',
        '    void evaluate(const konjugate::sdk::v1::EvaluationContext&, konjugate::sdk::v1::NodeOutputCollector& outputs) override { outputs.addGradient("cold", -2.0); }',
        '    std::vector<std::byte> checkpoint() const override { return {}; }',
        '    void restore(std::span<const std::byte>) override {}',
        '};',
        '}',
        'std::unique_ptr<konjugate::sdk::v1::NodeProvider> createNodeProvider() { return std::make_unique<Cooler>(); }',
        ''
    ].join('\n');
    const projectPath = join(directory, 'cpp.kjt');
    await writeFile(projectPath, await encodeProjectFile(JSON.stringify({
        format: 'konjugate', version: 1, metadata: { units: 'SI' }, edges: [],
        runConfigurations: [{ id: 90, name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 }], activeRunConfigurationId: 90,
        nodes: [{
            id: 1, name: 'Cooler', type: 'Generic', position: [0, 0, 0], sourceTerms: [],
            states: [{ id: 11, name: 'Drive', symbol: 'drive', initialValue: 2, unit: 'K' }, { id: 12, name: 'Cold', symbol: 'cold', initialValue: 0 }],
            implementation: { kind: 'cpp', providerApiVersion: 1, source: cppProgram, bindings: [{ key: 'drive', kind: 'state', stateId: 11 }], outputs: [{ key: 'cold', stateId: 12 }] }
        }]
    })));
    const settingsPath = join(directory, 'toolchains.json');
    await writeFile(settingsPath, JSON.stringify({ version: 1, cpp: { compilerPath: '', choice: 'konjugate' }, python: { interpreterPath: '', use: '' } }));
    const library = join(directory, 'library');
    await mkdir(library, { recursive: true });
    const csvPath = join(directory, 'cpp.csv');
    // An installation: the engine with its SDK beside it (resources/engine), and, when `carried`, the compiler packed beside it
    // (resources/toolchains). Not the checkout's engine, which finds the real Zig this checkout packs.
    const installation = async (name, carried) => {
        const folder = join(directory, name);
        await mkdir(join(folder, 'engine'), { recursive: true });
        await copyFile(executable, join(folder, 'engine', 'konjugateEngine'));
        await chmod(join(folder, 'engine', 'konjugateEngine'), 0o755);
        for (const part of ['include', 'src', 'sdk']) await symlink(join(root, 'engine', part), join(folder, 'engine', part));
        if (carried) {
            await mkdir(join(folder, 'toolchains'), { recursive: true });
            await copyFile(join(packs, zig.file), join(folder, 'toolchains', zig.file));
            await copyFile(join(packs, `${zig.file}.json`), join(folder, 'toolchains', `${zig.file}.json`));
        }
        return join(folder, 'engine', 'konjugateEngine');
    };
    const app = { KONJUGATE_PROVIDER_SETTINGS: settingsPath, KONJUGATE_APP_EVENTS: 'json' };
    const runWith = (program, toolchainsFolder, cache) => engine(['run', projectPath, '--target-time', '0.5', '--output-csv', csvPath, '--library', library,
        '--toolchains', toolchainsFolder, '--cache', cache], app, program);
    const phasesOf = (stderr) => [...stderr.matchAll(/TOOLCHAIN_PROGRESS (\{.*\})/g)].map((match) => JSON.parse(match[1]).phase);

    // The one installed in the toolchains folder, for an engine that carries none.
    const withInstalled = await runWith(await installation('bare', false), toolchains, join(directory, 'cache'));
    assert.equal(withInstalled.code, 0, withInstalled.stderr);
    assert.ok((await readFile(csvPath, 'utf8')).trim().split('\n').at(-1).endsWith(',-1'), 'The program ran: cold falls by 2 W a second.');
    assert.deepEqual(phasesOf(withInstalled.stderr), ['warming', 'ready'], 'The compiler found is warmed once, said for the app.');
    assert.ok((await readdir(join(toolchains, 'zig-cache'))).some((name) => name.startsWith('.konjugate-warm-0.17.1-')), 'Warmed as the app warms it, its marker in the toolchains folder\'s zig-cache.');
    assert.ok((await readdir(join(directory, 'cache', 'programs'))).length > 0, 'The program is built in the cache folder.');
    // Choosing this computer's compiler, Konjugate's is not used.
    await writeFile(settingsPath, JSON.stringify({ version: 1, cpp: { compilerPath: '', choice: 'computer' }, python: { interpreterPath: '', use: '' } }));
    const computer = await runWith(await installation('bare2', false), join(directory, 'emptyToolchains'), join(directory, 'cacheComputer'));
    assert.equal(computer.code, 0, computer.stderr);
    assert.deepEqual(phasesOf(computer.stderr), []);
    await writeFile(settingsPath, JSON.stringify({ version: 1, cpp: { compilerPath: '', choice: 'konjugate' }, python: { interpreterPath: '', use: '' } }));

    // This computer's Python, looked for once and remembered in the cache folder (computerToolchains.json): not looked for again while
    // the PATH and the program found are the same, looked for again when either changes. The Python here is a stand-in that says each
    // time it is asked.
    const pythonFolder = join(directory, 'computerBin');
    const probes = join(directory, 'probes.log');
    await mkdir(pythonFolder, { recursive: true });
    const standInPython = async (extra = '') => {
        await writeFile(join(pythonFolder, 'python3'), `#!/bin/sh\necho "$@" >> '${probes}'\necho Python 3.12.0${extra}\n`);
        await chmod(join(pythonFolder, 'python3'), 0o755);
    };
    await standInPython();
    const pythonProject = join(directory, 'namesPython.kjt');
    await writeFile(pythonProject, await encodeProjectFile(JSON.stringify({
        format: 'konjugate', version: 1, metadata: { units: 'SI' }, edges: [],
        runConfigurations: [{ id: 90, name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 }], activeRunConfigurationId: 90,
        nodes: [{ id: 1, name: 'python tank', type: 'Generic', position: [0, 0, 0], sourceTerms: [], states: [{ id: 11, name: 'Level', symbol: 'h', initialValue: 1 }] }]
    })));
    await writeFile(settingsPath, JSON.stringify({ version: 1, cpp: { compilerPath: '', choice: 'computer' }, python: { interpreterPath: '', use: 'computer' } }));
    const probeCache = join(directory, 'probeCache');
    const probed = async (path) => {
        const result = await engine(['run', pythonProject, '--target-time', '0.2', '--output-csv', join(directory, 'python.csv'), '--library', library,
            '--toolchains', join(directory, 'emptyToolchains'), '--cache', probeCache], { ...app, PATH: path });
        assert.equal(result.code, 0, result.stderr);
        return (await readFile(probes, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).length;
    };
    const searchPath = `${pythonFolder}:${process.env.PATH}`;
    assert.equal(await probed(searchPath), 1, 'Looked for the first time.');
    assert.equal(await probed(searchPath), 1, 'Remembered: not looked for again.');
    assert.equal(JSON.parse(await readFile(join(probeCache, 'computerToolchains.json'), 'utf8')).python.program, 'python3');
    await standInPython(', another');
    assert.equal(await probed(searchPath), 2, 'The program found changed: looked for again.');
    assert.equal(await probed(searchPath), 2);
    assert.equal(await probed(`${pythonFolder}:${join(directory, 'nowhere')}:${process.env.PATH}`), 3, 'The PATH changed: looked for again.');
    await writeFile(settingsPath, JSON.stringify({ version: 1, cpp: { compilerPath: '', choice: 'konjugate' }, python: { interpreterPath: '', use: '' } }));

    // The one an installation carries, unpacked into the toolchains folder when first needed, its progress said as JSON for the app.
    // Unpacking it removes the other copies of the compiler only this installation, or installations no longer on this computer, used: not
    // one another installation still here (another engine sharing the folder) uses.
    const fresh = join(directory, 'freshToolchains');
    const carrying = await installation('carrying', true);
    const owner = await realpath(join(directory, 'carrying', 'toolchains'));
    const others = { 'zig-0.16.0-x-000000000000': [owner], 'zig-0.16.1-x-111111111111': [owner, await realpath(join(directory, 'bare'))],
        'zig-0.16.2-x-222222222222': [join(directory, 'uninstalled')], 'zig-0.16.3-x-333333333333': [] };
    for (const [name, owners] of Object.entries(others)) {
        await mkdir(join(fresh, name), { recursive: true });
        if (owners.length) await writeFile(join(fresh, name, '.konjugate-owners'), owners.map((line) => `${line}\n`).join(''));
    }
    const carried = await runWith(carrying, fresh, join(directory, 'cache2'));
    assert.equal(carried.code, 0, carried.stderr);
    const phases = phasesOf(carried.stderr);
    assert.ok(phases.includes('unpacking') && phases.includes('warming') && phases.at(-1) === 'ready', `Unpacked, warmed and ready, said as it went (${phases.join(', ')}).`);
    const unpacked = join(fresh, `zig-0.17.1-${platform}-${zig.sha256.slice(0, 12)}`);
    assert.equal((await readFile(join(unpacked, '.konjugate-verified'), 'utf8')).trim(), zig.sha256);
    assert.equal(sha256(await readFile(join(unpacked, 'zig'))), sha256(Buffer.from(zigStandIn)));
    assert.equal(await readFile(join(unpacked, '.konjugate-owners'), 'utf8'), `${owner}\n`, 'The copy names the installation that unpacked it.');
    assert.deepEqual((await readdir(fresh)).filter((name) => name.startsWith('zig-0.16')), ['zig-0.16.1-x-111111111111'], 'Only the copy another installation here uses is kept.');

    console.log(`✓ toolchains: the engine carries the app's release keys; toolchains install fetches, checks and unpacks a release's toolchains where the app does, once, and refuses a damaged or lying archive, another signer or version, a toolchain the release lacks, a missing release and a wrong command; a run finds the compiler installed in its toolchains folder, or packed beside the engine, and builds with it, removing other copies only it or a removed installation used; this computer's Python is looked for once until the PATH or the program changes.`);
} finally {
    await rm(directory, { recursive: true, force: true });
}
