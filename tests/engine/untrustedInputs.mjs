// Copyright © 2027 Zenin Easa Panthakkalakath

// What the engine's command line does with files someone else may have made (docs/engineCli.md): a project, an FMU, a batch folder, a
// table, a cache. Each case is one a review of the command line found (an archive or a modelDescription.xml naming a path outside its
// folder, an archive that claims small sizes and unpacks large, nesting that would run out of stack, a batch.json with a row count no batch
// has, a merge that conflicts halfway), and each is answered by a refusal with its code, never a crash, a hang, or a file written outside
// the folder it belongs in.
//
// Run: node tests/engine/untrustedInputs.mjs out/engine/konjugateEngine

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import { unzipSync, zipSync } from 'fflate';
import { applyRootPortSignals } from '../../src/components.mjs';
import { engineDocument } from '../../src/edgeGroups.mjs';
import { platformTuple } from '../../src/fmiBinary.mjs';
import { installFmuArchive } from '../../src/fmuPackage.mjs';
import { decodeProjectBundle, encodeProjectFile } from '../../src/projectFile.mjs';
import { withArrayLiveLinked } from '../../src/relationshipArrays.mjs';
import { executionProjectDocument } from '../../src/subsystems.mjs';
import { diffusionArray } from '../fixtures/relationshipArrayModels.mjs';

const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');
const root = fileURLToPath(new URL('../../', import.meta.url));
const directory = await mkdtemp(join(tmpdir(), 'konjugateUntrusted-'));
const library = join(directory, 'library');
const cache = join(directory, 'cache');
const toolchains = join(directory, 'toolchains');
const folders = ['--library', library, '--cache', cache, '--toolchains', toolchains];
const extension = process.platform === 'darwin' ? '.dylib' : process.platform === 'win32' ? '.dll' : '.so';

function engine(args, { environment = {}, timeout = 120000 } = {}) {
    return new Promise((resolve, reject) => {
        const env = { ...process.env };
        for (const key of ['KONJUGATE_PASSWORD', 'KONJUGATE_PROVIDER_SETTINGS', 'KONJUGATE_BATCH_PROCESSES']) delete env[key];
        Object.assign(env, environment);
        for (const [key, value] of Object.entries(environment)) if (value === undefined) delete env[key];
        const child = spawn(executable, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = '';
        let stderr = '';
        const timer = setTimeout(() => child.kill('SIGKILL'), timeout);
        child.stdout.on('data', (chunk) => { stdout += chunk; });
        child.stderr.on('data', (chunk) => { stderr += chunk; });
        child.on('error', reject);
        child.on('close', (code, signal) => {
            clearTimeout(timer);
            resolve({ code, signal, stdout, stderr });
        });
    });
}

// A refusal: its exit status and its code first on standard error (never a signal: a crash, or the test's own kill of a hang).
function assertRefused(answer, code, status, what) {
    assert.equal(answer.signal, null, `${what}: the engine ended by ${answer.signal}: ${answer.stderr}`);
    assert.equal(answer.code, status, `${what}: exit ${answer.code}, not ${status}: ${answer.stderr}`);
    assert.match(answer.stderr, new RegExp(`^${code}: `, 'm'), `${what}: ${answer.stderr}`);
}

let made = 0;
async function project(document) {
    const path = join(directory, `project${++made}.kjt`);
    await writeFile(path, await encodeProjectFile(JSON.stringify(document)));
    return path;
}
const thermal = join(root, 'examples', 'thermalEquilibrium.kjt');
const thermalDocument = JSON.parse((await decodeProjectBundle(await readFile(thermal))).content);

// A zip written byte by byte: `entries` in the central directory as given ({ name, method, size, compressedSize, offset }), over `data`
// (the local headers and their contents, made by `local`).
function local(name, bytes, method = 0) {
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(method, 8);
    header.writeUInt32LE(bytes.length, 18);
    header.writeUInt32LE(bytes.length, 22);
    header.writeUInt16LE(Buffer.byteLength(name), 26);
    return Buffer.concat([header, Buffer.from(name), bytes]);
}
function zipOf(data, entries) {
    const central = entries.map(({ name, method = 0, size, compressedSize, offset }) => {
        const header = Buffer.alloc(46);
        header.writeUInt32LE(0x02014b50, 0);
        header.writeUInt16LE(20, 4);
        header.writeUInt16LE(20, 6);
        header.writeUInt16LE(method, 10);
        header.writeUInt32LE(compressedSize, 20);
        header.writeUInt32LE(size, 24);
        header.writeUInt16LE(Buffer.byteLength(name), 28);
        header.writeUInt32LE(offset, 42);
        return Buffer.concat([header, Buffer.from(name)]);
    });
    const directoryBytes = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(directoryBytes.length, 12);
    end.writeUInt32LE(data.length, 16);
    return Buffer.concat([data, directoryBytes, end]);
}

// The most memory a command took, in bytes, where the system's time(1) says it (macOS, Linux); null elsewhere.
function peakMemory(args) {
    const flag = process.platform === 'darwin' ? '-l' : process.platform === 'linux' ? '-v' : null;
    if (!flag || !existsSync('/usr/bin/time')) return null;
    const answer = spawnSync('/usr/bin/time', [flag, executable, ...args], { encoding: 'utf8' });
    const darwin = /(\d+)\s+maximum resident set size/.exec(answer.stderr);
    if (darwin) return { bytes: Number(darwin[1]), answer };
    const linux = /Maximum resident set size \(kbytes\): (\d+)/.exec(answer.stderr);
    return linux ? { bytes: Number(linux[1]) * 1024, answer } : null;
}

const pidArchive = await readFile(join(root, 'examples', 'pidController', 'PidController.fmu'));
const pidFiles = unzipSync(new Uint8Array(pidArchive));
const withModelIdentifier = (identifier) => {
    const files = { ...pidFiles };
    files['modelDescription.xml'] = new TextEncoder().encode(new TextDecoder().decode(pidFiles['modelDescription.xml']).replaceAll('modelIdentifier="PidController"', `modelIdentifier="${identifier}"`));
    return files;
};
try {
    await mkdir(library, { recursive: true });

    // ---- Archives ----------------------------------------------------------------------------------------------------------------------
    // A name with a drive or a stream in it (on Windows, `C:/x` would be unpacked outside the cache).
    for (const name of ['C:/Users/evil.dll', 'sources/name:stream.c']) {
        const archive = join(directory, `colon${++made}.fmu`);
        await writeFile(archive, zipSync({ ...pidFiles, [name]: new TextEncoder().encode('x') }));
        const answer = await engine(['describeFmu', archive, ...folders]);
        assertRefused(answer, 'FMU_ARCHIVE_INVALID', 3, `an entry named ${name}`);
        assert.match(answer.stderr, /unsafe entry path/i);
    }
    // Entries that claim no size and share one stored megabyte: a stored entry holds what its size says, so the first is refused, never
    // holding all 450 MB.
    {
        const megabyte = Buffer.alloc(1 << 20, 0x61);
        const data = local('shared', megabyte);
        const entries = Array.from({ length: 450 }, (unused, index) => ({ name: `file${index}`, size: 0, compressedSize: megabyte.length, offset: 0 }));
        const archive = join(directory, 'overlapping.fmu');
        await writeFile(archive, zipOf(data, entries));
        const measured = peakMemory(['describeFmu', archive, ...folders]);
        const answer = measured ? { code: measured.answer.status, signal: measured.answer.signal, stderr: measured.answer.stderr } : await engine(['describeFmu', archive, ...folders]);
        assertRefused(answer, 'FMU_ARCHIVE_INVALID', 3, 'overlapping stored entries');
        assert.match(answer.stderr, /a stored entry's sizes differ/);
        if (measured) assert.ok(measured.bytes < 340 * (1 << 20), `overlapping stored entries took ${Math.round(measured.bytes / (1 << 20))} MB`);
        // The same with deflated entries that claim nothing and inflate to 60 MB each.
        const inflating = deflateRawSync(Buffer.alloc(60 << 20));
        const deflated = local('inflating', inflating, 8);
        const bombs = Array.from({ length: 6 }, (unused, index) => ({ name: `bomb${index}`, method: 8, size: 0, compressedSize: inflating.length, offset: 0 }));
        const bomb = join(directory, 'bomb.fmu');
        await writeFile(bomb, zipOf(deflated, bombs));
        const bombAnswer = await engine(['describeFmu', bomb, ...folders]);
        assertRefused(bombAnswer, 'FMU_ARCHIVE_INVALID', 3, 'entries that inflate past what they claim');
        assert.match(bombAnswer.stderr, /an entry holds more than the size it gives/);
    }
    // A zip64 extra field too short for the sizes it should hold.
    {
        const data = local('a', Buffer.from('x'));
        const shortExtra = zipOf(data, [{ name: 'a', size: 0xFFFFFFFF, compressedSize: 1, offset: 0 }]);
        // Give the central entry an extra field of id 1 and length 0.
        const at = data.length;
        const patched = Buffer.concat([shortExtra.subarray(0, at + 46 + 1), Buffer.from([1, 0, 0, 0]), shortExtra.subarray(at + 46 + 1)]);
        patched.writeUInt16LE(4, at + 30);
        patched.writeUInt32LE(46 + 1 + 4, patched.length - 22 + 12);
        const archive = join(directory, 'zip64.fmu');
        await writeFile(archive, patched);
        const answer = await engine(['describeFmu', archive, ...folders]);
        assertRefused(answer, 'FMU_ARCHIVE_INVALID', 3, 'a short zip64 field');
        // Said as what it is, not read from the bytes after the field (the end record, taken for a size of petabytes).
        assert.match(answer.stderr, /invalid zip64 data/);
    }

    // One deflated stream of 64 MB named 200 times, each entry claiming nothing: refused at the first, as an entry that holds more than
    // its size, and a name given twice is refused too, as are names that differ only in case (one file on macOS and Windows).
    {
        const inflating = deflateRawSync(Buffer.alloc(64 << 20));
        const data = local('modelDescription.xml', inflating, 8);
        const repeated = Array.from({ length: 200 }, () => ({ name: 'modelDescription.xml', method: 8, size: 0, compressedSize: inflating.length, offset: 0 }));
        const archive = join(directory, 'repeated.fmu');
        await writeFile(archive, zipOf(data, repeated));
        const started = Date.now();
        assertRefused(await engine(['describeFmu', archive, ...folders]), 'FMU_ARCHIVE_INVALID', 3, 'one stream named 200 times');
        assert.ok(Date.now() - started < 5000, `the repeated stream took ${Date.now() - started} ms`);
        const small = Buffer.from('<fmiModelDescription/>');
        const twice = join(directory, 'twice.fmu');
        await writeFile(twice, zipOf(Buffer.concat([local('a.txt', small)]), [{ name: 'a.txt', size: small.length, compressedSize: small.length, offset: 0 },
            { name: 'a.txt', size: small.length, compressedSize: small.length, offset: 0 }]));
        const twiceAnswer = await engine(['describeFmu', twice, ...folders]);
        assertRefused(twiceAnswer, 'FMU_ARCHIVE_INVALID', 3, 'a name given twice');
        assert.match(twiceAnswer.stderr, /the name a\.txt is given to two entries/);
        const cased = join(directory, 'cased.fmu');
        await writeFile(cased, zipSync({ ...pidFiles, 'resources/Data.txt': new Uint8Array([1]), 'resources/data.TXT': new Uint8Array([2]) }));
        const casedAnswer = await engine(['describeFmu', cased, ...folders]);
        assertRefused(casedAnswer, 'FMU_ARCHIVE_INVALID', 3, 'names that differ only in case');
        assert.match(casedAnswer.stderr, /is given to two entries/);
        await assert.rejects(installFmuArchive(Buffer.from(zipSync({ ...pidFiles, 'resources/Data.txt': new Uint8Array([1]), 'resources/data.TXT': new Uint8Array([2]) })),
            { directory: join(directory, 'casedLibrary'), version: '1.0.0' }), (error) => error.code === 'INVALID_ARCHIVE', 'the app installs no archive with names that differ only in case');
    }
    // An element with 200,000 attributes, and an FMU with 100,000 variables, read in linear time (each took 20 s or more once).
    {
        const attributes = Array.from({ length: 200000 }, (unused, index) => `a${index}="1"`).join(' ');
        const variables = Array.from({ length: 100000 }, (unused, index) => `<ScalarVariable name="v${index}" valueReference="${index}" causality="${index % 2 ? 'output' : 'input'}"><Real ${index % 2 ? '' : 'start="0"'}/></ScalarVariable>`).join('');
        const description = (extra, body) => new TextEncoder().encode(`<?xml version="1.0"?><fmiModelDescription fmiVersion="2.0" modelName="big" guid="g-1" ${extra}><CoSimulation modelIdentifier="big"/><ModelVariables>${body}</ModelVariables><ModelStructure/></fmiModelDescription>`);
        for (const [name, bytes] of [['attributes', description(attributes, '')], ['variables', description('', variables)]]) {
            const archive = join(directory, `${name}.fmu`);
            await writeFile(archive, zipSync({ 'modelDescription.xml': bytes, 'binaries/x/big.so': new Uint8Array([0]) }));
            const started = Date.now();
            const answer = await engine(['describeFmu', archive, ...folders], { timeout: 30000 });
            assert.equal(answer.signal, null, `${name}: ${answer.stderr}`);
            assert.ok(Date.now() - started < 5000, `an FMU with many ${name} took ${Date.now() - started} ms`);
        }
    }

    // ---- What an FMU says, used as a path ----------------------------------------------------------------------------------------------
    // A modelIdentifier leading out of an installed FMU's folder: no binary is read from outside it.
    {
        const installed = await installFmuArchive(Buffer.from(zipSync(withModelIdentifier('../../../escaped'))), { directory: library, version: '9.0.0' });
        const folder = installed.installPath;
        // binaries/<platform>/../../../escaped: beside the FMU's own folder.
        await writeFile(join(dirname(folder), `escaped${extension}`), 'not a library');
        const answer = await engine(['describeFmu', folder, ...folders]);
        assert.equal(answer.code, 0, answer.stderr);
        const described = JSON.parse(answer.stdout);
        assert.notEqual(described.binary.message, 'fmiBinary.runs', `a binary outside the FMU was taken: ${JSON.stringify(described.binary)}`);
        assert.doesNotMatch(JSON.stringify(described.binary), /escaped/);
        // Nor is a library built under that name: refused before anything compiles, nothing written beside the builds.
        // (With the computer's own compiler named, so no toolchain is unpacked for it.)
        if (process.platform !== 'win32') {
            const built = await engine(['buildFmu', folder, '--confirmed', '--compiler', 'cc', '--report', join(directory, 'build.json'), ...folders]);
            assert.notEqual(built.code, 0, built.stdout);
            assert.match(await readFile(join(directory, 'build.json'), 'utf8'), /not a path inside its sources/);
            const builds = join(library, 'fmuBuilds');
            assert.ok(!existsSync(join(builds, `escaped${extension}`)) && !existsSync(join(library, `escaped${extension}`)), 'no library written outside the build');
        }
    }
    // A guid that is a path: `a/../b` lands inside the library, on another FMU's folder.
    {
        const document = structuredClone(thermalDocument);
        document.nodes[0].implementation = { kind: 'fmi', fmuId: 'someone/../else', fmuVersion: '1.0.0', bindings: [], outputs: [] };
        const modelPath = join(directory, 'guidPath.json');
        await writeFile(modelPath, JSON.stringify(document));
        assertRefused(await engine(['resolveFmus', modelPath, '--output', join(directory, 'resolved.json'), ...folders]), 'FMU_REFERENCE_INVALID', 3, 'a guid with a path in it');
    }
    // A build record naming a library outside its folder is not believed.
    {
        const sourcesOnly = Object.fromEntries(Object.entries(pidFiles).filter(([name]) => !name.startsWith('binaries/')));
        const archiveBytes = Buffer.from(zipSync(sourcesOnly));
        const archive = join(directory, 'sourcesOnly.fmu');
        await writeFile(archive, archiveBytes);
        const archiveSha256 = createHash('sha256').update(archiveBytes).digest('hex');
        const outside = join(directory, `outside${extension}`);
        await writeFile(outside, 'not a library either');
        const key = 'a'.repeat(64);
        const builds = join(cache, 'fmuBuilds');
        await mkdir(join(builds, 'byArchive'), { recursive: true });
        await mkdir(join(builds, key), { recursive: true });
        await writeFile(join(builds, 'byArchive', `${archiveSha256}.json`), JSON.stringify({ key, byIdentifier: { PidController: key } }));
        await writeFile(join(builds, key, 'build.json'), JSON.stringify({ key, archiveSha256, tuple: platformTuple(), modelIdentifier: 'PidController', library: `../../../outside${extension}`,
            librarySha256: createHash('sha256').update('not a library either').digest('hex') }));
        const answer = await engine(['describeFmu', archive, ...folders]);
        assert.equal(answer.code, 0, answer.stderr);
        const { about } = JSON.parse(answer.stdout);
        assert.deepEqual([about.runsHere, about.buildKept], [false, undefined], 'a build record pointing outside its folder was believed');
    }

    // ---- Nesting ---------------------------------------------------------------------------------------------------------------------
    {
        const deep = structuredClone(thermalDocument);
        deep.subsystems = [];
        deep.metadata = { ...(deep.metadata ?? {}), nested: JSON.parse(`${'['.repeat(200)}${']'.repeat(200)}`) };
        const text = JSON.stringify(deep).replace('"nested":[', `"nested":${'['.repeat(60000)}[`).replace(`${']'.repeat(200)}`, `${']'.repeat(200)}${']'.repeat(60000)}`);
        const path = join(directory, 'deep.kjt');
        await writeFile(path, await encodeProjectFile(text));
        for (const args of [['cat', path], ['validate', path, ...folders], ['prepare', path, '--output', join(directory, 'deep.json')]]) {
            const answer = await engine(args);
            assert.equal(answer.signal, null, `${args[0]} of a deeply nested project ended by ${answer.signal}`);
            assert.ok(answer.code !== null && answer.code < 128, `${args[0]} of a deeply nested project: exit ${answer.code}`);
            // cat says why it cannot read a project and exits 0, as the app's did; the others refuse it.
            if (args[0] === 'cat') assert.match(answer.stdout, /nests deeper than 1000 levels/, answer.stdout);
            else assert.notEqual(answer.code, 0, `${args[0]} of a deeply nested project`);
        }
        const xmlFiles = { ...pidFiles, 'modelDescription.xml': new TextEncoder().encode(`<?xml version="1.0"?>${'<a>'.repeat(100000)}${'</a>'.repeat(100000)}`) };
        const archive = join(directory, 'deepXml.fmu');
        await writeFile(archive, zipSync(xmlFiles));
        const answer = await engine(['describeFmu', archive, ...folders]);
        assert.equal(answer.signal, null, `a deeply nested modelDescription.xml ended the engine by ${answer.signal}`);
        assert.equal(answer.code, 3, answer.stderr);
        assert.match(answer.stderr, /nests elements deeper than 256 levels/);
    }
    // A long run of digits where a number is read (Number(text), here an array's first member id given as text): read in one pass, as
    // JSON.parse and Number would read it, not refused by std::regex's complexity limit (about a thousand digits).
    {
        const digits = structuredClone(thermalDocument);
        digits.requires = [...(digits.requires ?? []), 'relationshipArrays'];
        const [first, second] = digits.nodes.map((node) => node.id);
        digits.relationshipArrays = [{ id: 900, name: 'Pairs', members: { pattern: 'pairs', pairs: [[first, second]] }, memberIds: { first: `${'1'.repeat(5000)}x`, step: 1 },
            definition: { id: 'member+1', parameters: [], sourceTerms: [] } }];
        digits.edges.push({ ...structuredClone(digits.edges[0]), id: 100000, arrayId: 900 });
        const path = await project(digits);
        const prepared = join(directory, 'digits.json');
        const answer = await engine(['prepare', path, '--output', prepared]);
        assert.equal(answer.code, 0, answer.stderr);
        const byApp = JSON.stringify(engineDocument(executionProjectDocument(applyRootPortSignals(withArrayLiveLinked(structuredClone(digits))))));
        assert.equal(await readFile(prepared, 'utf8'), byApp, 'prepared as the app prepares it');
    }
    // A relationship array of all ordered pairs of 10,000 nodes: 99,990,000 members, refused before any is listed.
    {
        const pairs = structuredClone(thermalDocument);
        pairs.requires = [...(pairs.requires ?? []), 'relationshipArrays'];
        pairs.relationshipArrays = [{ id: 900, name: 'All pairs', members: { pattern: 'orderedPairs', nodes: { list: Array.from({ length: 10000 }, (unused, index) => index + 1) } },
            memberIds: { first: 100000, step: 1 }, definition: { id: 'member+1', parameters: [], sourceTerms: [] } }];
        // A relationship saved as one of its members (the unpacked form): the array is packed, so its members are listed.
        pairs.edges.push({ ...structuredClone(pairs.edges[0]), id: 100000, arrayId: 900 });
        const path = await project(pairs);
        const measured = peakMemory(['prepare', path, '--output', join(directory, 'pairs.json')]);
        const answer = measured ? { code: measured.answer.status, signal: measured.answer.signal, stdout: measured.answer.stdout, stderr: measured.answer.stderr }
            : await engine(['prepare', path, '--output', join(directory, 'pairs.json')]);
        assert.equal(answer.signal, null);
        assert.notEqual(answer.code, 0);
        assert.match(answer.stderr, /99,?990,?000 members|99990000 members/, answer.stderr);
        if (measured) assert.ok(measured.bytes < 500 * (1 << 20), `the array took ${Math.round(measured.bytes / (1 << 20))} MB before it was refused`);
    }

    // ---- Batch folders and tables ---------------------------------------------------------------------------------------------------
    const table = join(directory, 'table.csv');
    await writeFile(table, 'Conduction.conductance\n20\n45\n70\n80\n');
    const batchFolder = join(directory, 'batch');
    const full = await engine(['batch', thermal, '--parameters', table, '--target-time', '2', '--output-dir', batchFolder, ...folders]);
    assert.equal(full.code, 0, full.stderr);
    const identity = JSON.parse(await readFile(join(batchFolder, 'batch.json'), 'utf8'));
    for (const [what, change] of [
        ['a row count that is not whole', (json) => { json.rows = 1.5; }],
        ['a negative row count', (json) => { json.rows = -1; }],
        ['a row count no batch has', (json) => { json.rows = 1e30; }],
        ['a column that is not a name', (json) => { json.columns = [1]; }],
        ['a summary output that is not a name', (json) => { json.summary = [null]; }]
    ]) {
        const folder = join(directory, `tampered${++made}`);
        await mkdir(folder, { recursive: true });
        const json = structuredClone(identity);
        change(json);
        await writeFile(join(folder, 'batch.json'), JSON.stringify(json));
        await writeFile(join(folder, 'parameters.csv'), await readFile(join(batchFolder, 'parameters.csv')));
        const merged = join(directory, `merged${made}`);
        const answer = await engine(['batch-merge', folder, '--output-dir', merged]);
        assertRefused(answer, 'BATCH_NOT_FOUND', 3, what);
        assert.ok(!existsSync(join(merged, 'batch.json')), `${what}: nothing merged`);
    }
    // A merge that conflicts on its last row copies none of the others.
    {
        const halves = [join(directory, 'sliceOne'), join(directory, 'sliceTwo')];
        for (const [index, folder] of halves.entries()) {
            const answer = await engine(['batch', thermal, '--parameters', table, '--target-time', '2', '--output-dir', folder, '--slice', `${index + 1}/2`, ...folders]);
            assert.equal(answer.code, 0, answer.stderr);
        }
        const other = join(directory, 'conflicting');
        const answer = await engine(['batch', thermal, '--parameters', table, '--target-time', '2', '--output-dir', other, ...folders]);
        assert.equal(answer.code, 0, answer.stderr);
        await writeFile(join(other, 'runs', 'row-4.csv'), 'changed\n');
        const merged = join(directory, 'conflictMerged');
        assertRefused(await engine(['batch-merge', ...halves, other, '--output-dir', merged]), 'BATCH_CONFLICT', 3, 'a row that differs');
        const left = existsSync(join(merged, 'runs')) ? await readdir(join(merged, 'runs')) : [];
        assert.deepEqual(left, [], 'a merge refused for a conflict leaves no rows behind');
        // Folders of batches whose parameters.csv differ are not one batch.
        await writeFile(join(halves[1], 'parameters.csv'), (await readFile(join(halves[1], 'parameters.csv'), 'utf8')).replace('80', '81'));
        assertRefused(await engine(['batch-merge', ...halves, '--output-dir', join(directory, 'otherParameters')]), 'BATCH_MISMATCH', 3, 'another parameters.csv');
    }
    // A table whose quotes are not RFC 4180's.
    for (const [what, text] of [['text after a closing quote', '"Conduction.conductance"x\n20\n'], ['a quote inside a field', 'Conduction."conductance"\n20\n']]) {
        const path = join(directory, `quotes${++made}.csv`);
        await writeFile(path, text);
        assertRefused(await engine(['batch', thermal, '--parameters', path, '--target-time', '1', '--output-dir', join(directory, `quoted${made}`), ...folders]), 'TABLE_INVALID', 3, what);
    }
    // Ranges that sample nothing: an infinite bound, or one named as parameters.csv numbers its rows.
    for (const [what, ranges] of [['an infinite bound', null], ['a range named row', [{ key: 'row', minimum: 0, maximum: 1 }]]]) {
        const path = join(directory, `ranges${++made}.json`);
        await writeFile(path, ranges ? JSON.stringify(ranges) : '[{"key":"Conduction.conductance","minimum":0,"maximum":1e400}]');
        assertRefused(await engine(['designPoints', '--ranges', path, '--samples', '4', '--seed', '1']), 'RANGES_INVALID', 3, what);
    }
    // A design of more values than a batch holds in memory.
    {
        const path = join(directory, `ranges${++made}.json`);
        await writeFile(path, JSON.stringify(Array.from({ length: 20 }, (unused, index) => ({ key: `P${index}.x`, minimum: 0, maximum: 1 }))));
        assertRefused(await engine(['designPoints', '--ranges', path, '--samples', '10000000', '--seed', '1']), 'INVALID_USAGE', 64, 'a design of 200 million values');
    }
    // --summary takes a value, not the option after it.
    assertRefused(await engine(['batch', thermal, '--parameters', table, '--target-time', '1', '--output-dir', join(directory, 'noSummary'), ...folders, '--summary', '--no-fmus']),
        'INVALID_USAGE', 64, '--summary followed by an option');

    // ---- Exit statuses and routes --------------------------------------------------------------------------------------------------
    // A plugin refused in a low-level run is the input's (3), as in a portable one.
    {
        const document = structuredClone(thermalDocument);
        document.nodes[0].implementation = { kind: 'plugin', pluginId: 'example.heater', pluginVersion: '1.0.0', providerId: 'example.heater', providerKind: 'computationalNode' };
        const path = await project(document);
        const configuration = join(directory, 'lowLevel.json');
        await writeFile(configuration, JSON.stringify({ name: 'Low level', targetTime: 1, globalTimeStep: 0.1, outputInterval: 0.5 }));
        assertRefused(await engine(['run', path, '--configuration', configuration, '--output', join(directory, 'lowLevel.bin'), ...folders]), 'PLUGIN_NOT_INSTALLED', 3, 'a low-level run with a plugin not installed');
    }
    // The last --report decides which validate it is, as it decides where the report goes.
    {
        const binary = join(directory, 'first.bin');
        const json = join(directory, 'last.json');
        const answer = await engine(['validate', thermal, '--report', binary, '--report', json, ...folders]);
        assert.equal(answer.code, 0, answer.stderr);
        assert.equal(JSON.parse(await readFile(json, 'utf8')).valid, true);
        assert.ok(!existsSync(binary), 'the first --report is not written');
    }
    // A name holding a carriage return is quoted in a CSV (batch-merge reads one as a line's end).
    {
        const document = structuredClone(thermalDocument);
        document.nodes[0].name = 'Hot\rbody';
        const path = await project(document);
        const csv = join(directory, 'carriage.csv');
        const answer = await engine(['run', path, '--target-time', '1', '--output-csv', csv, ...folders]);
        assert.equal(answer.code, 0, answer.stderr);
        assert.match((await readFile(csv, 'utf8')).split('\n')[0], /"Hot\rbody[^"]*"/);
    }

    // ---- The cache when none is named ----------------------------------------------------------------------------------------------
    if (process.platform !== 'win32') {
        const temporary = join(directory, 'temporary');
        await mkdir(temporary, { recursive: true });
        const environment = { HOME: undefined, XDG_CONFIG_HOME: undefined, TMPDIR: temporary };
        const answer = await engine(['describeFmu', join(root, 'examples', 'pidController', 'PidController.fmu')], { environment });
        assert.equal(answer.code, 0, answer.stderr);
        const own = join(temporary, `konjugate-engine-cache-${process.getuid()}`);
        assert.ok(existsSync(own), `the cache is ${own}: ${await readdir(temporary)}`);
        assert.equal(statSync(own).mode & 0o077, 0, 'no one else may read or write it');
        // One another user made first (here: one anyone may write in) is not used.
        await chmod(own, 0o777);
        assertRefused(await engine(['describeFmu', join(root, 'examples', 'pidController', 'PidController.fmu')], { environment }), 'ENGINE_FAILURE', 5, 'a shared cache folder');
    }

    // ---- A toolchains folder that cannot be written in is said, not waited for ----------------------------------------------------
    // Konjugate's compiler, packed beside this engine, is unpacked into the toolchains folder under a lock: one that cannot be made there
    // is a failure at once, not 15 minutes of waiting for someone to let it go. (The cache is read-only too, so nothing is compiled.)
    if (process.platform !== 'win32' && process.getuid() !== 0) {
        const sourcesOnly = Object.fromEntries(Object.entries(pidFiles).filter(([name]) => !name.startsWith('binaries/')));
        const installed = await installFmuArchive(Buffer.from(zipSync(sourcesOnly)), { directory: library, version: '10.0.0' });
        const readOnly = join(directory, 'readOnly');
        await mkdir(join(readOnly, 'toolchains'), { recursive: true });
        await mkdir(join(readOnly, 'cache', 'fmuBuilds'), { recursive: true });
        const locked = [join(readOnly, 'toolchains'), join(readOnly, 'cache', 'fmuBuilds')];
        for (const folder of locked) await chmod(folder, 0o555);
        const started = Date.now();
        const answer = await engine(['buildFmu', installed.installPath, '--confirmed', '--library', join(directory, 'otherLibrary'), '--cache', join(readOnly, 'cache'),
            '--toolchains', join(readOnly, 'toolchains')], { timeout: 60000 });
        for (const folder of locked) await chmod(folder, 0o755);
        assert.equal(answer.signal, null, `a read-only toolchains folder was waited on until the test stopped it after ${Date.now() - started} ms`);
        assert.notEqual(answer.code, 0);
    }

    // ---- A kept FMU holding a file of Konjugate's name -------------------------------------------------------------------------------
    // An archive with its own fmuMeta.json: the copy unpacked into the cache is Konjugate's record, found whole on the next run, not unpacked
    // again (and taken from under another engine) every time.
    {
        const heated = await decodeProjectBundle(await readFile(join(root, 'examples', 'pidController', 'HeatedRoomPid.kjt')));
        const bytes = Buffer.from(zipSync({ ...unzipSync(new Uint8Array(heated.attachments[0].buffer)), 'fmuMeta.json': new TextEncoder().encode('{"archiveSha256":"mine"}') }));
        const sha256 = createHash('sha256').update(bytes).digest('hex');
        const document = JSON.parse(heated.content);
        for (const node of document.nodes) if (node.implementation?.kind === 'fmi') node.implementation.fmuSha256 = sha256;
        const path = join(directory, 'ownMeta.kjt');
        await writeFile(path, await encodeProjectFile(JSON.stringify(document), { attachments: [{ ...heated.attachments[0], sha256, buffer: bytes }] }));
        const ownCache = join(directory, 'ownMetaCache');
        const first = await engine(['validate', path, '--library', library, '--cache', ownCache, '--toolchains', toolchains]);
        assert.equal(first.code, 0, first.stderr);
        const unpacked = join(ownCache, 'fmus', sha256);
        const before = statSync(unpacked).ino;
        const second = await engine(['validate', path, '--library', library, '--cache', ownCache, '--toolchains', toolchains]);
        assert.equal(second.code, 0, second.stderr);
        assert.equal(statSync(unpacked).ino, before, 'the kept FMU was unpacked again');
        assert.equal(JSON.parse(await readFile(join(unpacked, 'fmuMeta.json'), 'utf8')).archiveSha256, sha256);
    }

    // ---- A cache others may write in, and a cache kept from growing -------------------------------------------------------------------
    if (process.platform !== 'win32') {
        const heatedRoom = join(root, 'examples', 'pidController', 'HeatedRoomPid.kjt');
        const shared = join(directory, 'sharedCache');
        await mkdir(shared);
        await chmod(shared, 0o777);
        const refused = await engine(['validate', heatedRoom, '--library', library, '--cache', shared, '--toolchains', toolchains]);
        assertRefused(refused, 'ENGINE_FAILURE', 5, 'a cache anyone may write in');
        assert.match(refused.stderr, /cannot be trusted: anyone may write in it/);
        assert.deepEqual(await readdir(shared), [], 'nothing was unpacked into it');
        // Program builds, unpacked FMUs and FMU builds not used for 30 days go, and what a killed engine left half made after two days; once a
        // day, so a stale folder made after the pruning stays until the next.
        const pruned = join(directory, 'prunedCache');
        const old = new Date(Date.now() - 40 * 86400000);
        const made = async (folder, when = old) => { await mkdir(folder, { recursive: true }); await utimes(folder, when, when); return folder; };
        const stale = [await made(join(pruned, 'programs', 'a'.repeat(64))), await made(join(pruned, 'fmus', 'b'.repeat(64))), await made(join(pruned, 'fmuBuilds', 'c'.repeat(64))),
            await made(join(pruned, 'fmuBuilds', 'building-0a1b2c')), await made(join(pruned, 'fmus', `${'d'.repeat(64)}.0a1b2c.tmp`))];
        const fresh = [await made(join(pruned, 'programs', 'e'.repeat(64)), new Date()), await made(join(pruned, 'fmuBuilds', 'building-3d4e5f'), new Date(Date.now() - 3600000))];
        const answer = await engine(['validate', heatedRoom, '--library', library, '--cache', pruned, '--toolchains', toolchains]);
        assert.equal(answer.code, 0, answer.stderr);
        for (const folder of stale) assert.ok(!existsSync(folder), `${folder} was kept`);
        for (const folder of fresh) assert.ok(existsSync(folder), `${folder} was taken`);
        assert.ok(existsSync(join(pruned, '.konjugate-pruned')));
        const later = await made(join(pruned, 'programs', 'f'.repeat(64)));
        assert.equal((await engine(['validate', heatedRoom, '--library', library, '--cache', pruned, '--toolchains', toolchains])).code, 0);
        assert.ok(existsSync(later), 'pruned again the same day');
    }

    // ---- The temporary folders of killed runs ------------------------------------------------------------------------------------------
    // A run's temporary folder names its engine's process: the next engine takes away one whose process has ended, never one still running.
    if (process.platform !== 'win32') {
        const temporary = join(directory, 'runTemporary');
        await mkdir(temporary);
        const ended = spawn(process.execPath, ['-e', '']);
        await new Promise((done) => ended.once('close', done));
        const leftover = join(temporary, `konjugateRun-${ended.pid}-0a1b`);
        const running = join(temporary, `konjugateRun-${process.pid}-0a1b`);
        const older = join(temporary, 'konjugateRun-0a1b2c3d');
        for (const folder of [leftover, running, older]) await mkdir(folder);
        await utimes(older, new Date(Date.now() - 2 * 86400000), new Date(Date.now() - 2 * 86400000));
        const answer = await engine(['run', thermal, '--target-time', '1', '--output-csv', join(directory, 'swept.csv'), ...folders], { environment: { TMPDIR: temporary } });
        assert.equal(answer.code, 0, answer.stderr);
        assert.deepEqual((await readdir(temporary)).sort(), [basename(running)], 'the killed run\'s folder and a day-old one of an older engine are taken, the running one kept');
    }

    // ---- A project the preparation cannot read, and a model that does not pass validation -----------------------------------------
    // A relationship array naming a state its nodes lack is the input's (3, RELATIONSHIP_ARRAY_INVALID), in every command, with the app's
    // sentence's key for the app (PREPARATION_REFUSED); a model that does not pass validation is refused with its errors.
    {
        const arrayed = diffusionArray().arrayed;
        const broken = JSON.parse(JSON.stringify(arrayed).replaceAll('source.temperature', 'source.pressure'));
        const path = await project(broken);
        const validated = await engine(['validate', path, ...folders]);
        assertRefused(validated, 'RELATIONSHIP_ARRAY_INVALID', 3, 'validate of a damaged array');
        assert.match(validated.stderr, /The relationship array “Diffusion” cannot be read \(Body 1 has no state pressure\)/);
        assertRefused(await engine(['run', path, '--target-time', '1', ...folders]), 'RELATIONSHIP_ARRAY_INVALID', 3, 'run of a damaged array');
        const lowLevel = await engine(['validate', path, '--report', join(directory, 'array.bin'), ...folders], { environment: { KONJUGATE_APP_EVENTS: 'json' } });
        assertRefused(lowLevel, 'RELATIONSHIP_ARRAY_INVALID', 3, 'low-level validate of a damaged array');
        const event = JSON.parse(/^PREPARATION_REFUSED (.*)$/m.exec(lowLevel.stderr)[1]);
        assert.deepEqual(event, { code: 'relationshipArrayInvalid', values: { name: 'Diffusion', messageKey: 'projectFile.document.relationshipArrayInvalid' } });
        const table = join(directory, 'arrayTable.csv');
        await writeFile(table, 'Body 1.temperature\n40\n');
        assertRefused(await engine(['batch', path, '--parameters', table, '--target-time', '1', '--output-dir', join(directory, 'arrayBatch'), ...folders]), 'RELATIONSHIP_ARRAY_INVALID', 3, 'batch of a damaged array');

        const invalid = structuredClone(thermalDocument);
        invalid.edges[0].target.nodeId = 424242;
        const invalidPath = await project(invalid);
        const report = join(directory, 'invalid.json');
        const ran = await engine(['run', invalidPath, '--target-time', '1', '--report', report, ...folders]);
        assertRefused(ran, 'MODEL_INVALID', 2, 'a run of a model that does not pass validation');
        assert.match(ran.stderr, /^MODEL_INVALID: The model must pass validation before it can run: Relationship target node no longer exists\./m);
        const said = JSON.parse(await readFile(report, 'utf8'));
        assert.equal(said.values.issues[0].code, 'edgeTargetMissing');
        assert.deepEqual(said.values.issues[0].location, { kind: 'edge', entityId: String(invalid.edges[0].id), field: 'target' });
    }

    // ---- A project's run configuration does not choose the programs' compiler or Python ------------------------------------------------
    // What a configuration stored in the project names under providers (a compiler, an interpreter) is not run: the programs are built and run
    // with this computer's toolchains, found as the app finds them.
    if (process.platform !== 'win32') {
        const programs = await decodeProjectBundle(await readFile(join(root, 'tests', 'engine', 'fixtures', 'engineArchivePrograms.kjt')));
        const document = JSON.parse(programs.content);
        const marker = join(directory, 'providersRan');
        const impostor = join(directory, 'impostor.sh');
        await writeFile(impostor, `#!/bin/sh\ntouch '${marker}'\nexit 1\n`);
        await chmod(impostor, 0o755);
        for (const configuration of document.runConfigurations) configuration.providers = { cpp: { compiler: impostor }, python: { interpreter: impostor } };
        const path = await project(document);
        const answer = await engine(['run', path, '--output-csv', join(directory, 'providers.csv'), ...folders], { timeout: 300000 });
        assert.equal(answer.code, 0, answer.stderr);
        assert.ok(!existsSync(marker), 'a compiler or interpreter the project named was run');
    }

    // ---- A run refused for one output writes none --------------------------------------------------------------------------------
    // The project is written first: with the CSV's folder missing, the run is refused (OUTPUT_UNWRITABLE) and no project is left without
    // its CSV, nor a temporary file beside either.
    {
        const outputs = join(directory, 'outputs');
        await mkdir(outputs);
        const answer = await engine(['run', thermal, '--target-time', '1', '--output-kjt', join(outputs, 'result.kjt'), '--output-csv', join(outputs, 'missing', 'result.csv')]);
        assertRefused(answer, 'OUTPUT_UNWRITABLE', 5, 'a run whose CSV cannot be written');
        assert.deepEqual(await readdir(outputs), [], 'a refused run wrote its project');
    }

    console.log('✓ untrusted inputs: unsafe archive names, archives that unpack past their claims, a short zip64 field, a modelIdentifier, a guid and a build record leading out of their folders, nesting past 1,000 levels (JSON) and 256 (XML), a long number, an array of 10^8 members, tampered batch.json files, a merge that conflicts, malformed tables and ranges, a low-level plugin refusal (3), the last --report, a carriage return in a name, a private cache folder, a read-only toolchains folder, repeated and case-folded zip names, 200,000 attributes and 100,000 variables in linear time, a kept FMU with its own fmuMeta.json, a cache anyone may write in, a pruned cache, the folders of killed runs, a damaged relationship array (3), the errors of an invalid model, providers named in a project, a run with an unwritable output: each refused with its code, nothing crashed, hung or written outside its folder.');
} finally {
    await rm(directory, { recursive: true, force: true });
}
