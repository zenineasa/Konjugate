/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// Tests for `konjugate --cli cat <file.kjt>` (docs/proposals/largerProjects.md recommendation 18), which the engine runs since
// docs/proposals/engineCommandLine.md, stage 4 (engine/src/projectCat.cpp; tests/engine/projectCatParity.mjs compares it, byte for byte,
// with the app's JavaScript as it was, tests/engine/fixtures/projectCatReference.mjs, whose reading back of its lines these tests use).

import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { promisify } from 'node:util';
import electronPath from 'electron';
import { resolveEnginePath } from '../src/enginePath.mjs';
import { projectCatLines, reassembleProjectCatLines } from './engine/fixtures/projectCatReference.mjs';
import { decodeProjectBundle, encodeProjectFile } from '../src/projectFile.mjs';
import { packRelationshipArrays } from '../src/relationshipArrays.mjs';
import { allToAllFireflies } from './fixtures/relationshipArrayModels.mjs';

const execFileAsync = promisify(execFile);
// A git command (and the `--cli cat` it runs as a textconv) that does not end in a minute fails the test, rather than leave npm test
// waiting for ever.
const gitLimits = { timeout: 60000, killSignal: 'SIGKILL' };
const root = join(import.meta.dirname, '..');
const examplesDir = join(root, 'examples');
const olderVersionsDir = join(root, 'tests', 'fixtures', 'olderVersions');
let folder;

before(async () => { folder = await mkdtemp(join(tmpdir(), 'konjugate-cat-')); });
after(async () => { await rm(folder, { recursive: true, force: true }); });

async function findKjtFiles(directory) {
    const entries = await readdir(directory, { withFileTypes: true });
    const files = [];
    for (const entry of entries) {
        const fullPath = join(directory, entry.name);
        if (entry.isDirectory()) files.push(...await findKjtFiles(fullPath));
        else if (entry.name.endsWith('.kjt')) files.push(fullPath);
    }
    return files.sort();
}

// The engine's `cat` of a file: { code, stdout, stderr }.
async function captureCat(inputPath) {
    const engine = await resolveEnginePath({ applicationPath: root, resourcesPath: '', packaged: false });
    assert.ok(engine, 'The engine is built (npm run build:engine).');
    const { KONJUGATE_PASSWORD: unusedPassword, KONJUGATE_CLI_LAUNCHER: unusedLauncher, ...env } = process.env;
    return new Promise((resolve, reject) => {
        const child = spawn(engine, ['cat', inputPath], { env, stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = '';
        let stderr = '';
        child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
        child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
        child.once('error', reject);
        child.once('close', (code) => resolve({ code, stdout, stderr }));
    });
}

// The lines the engine's `cat` prints for a document, saved as a project.
let catted = 0;
async function catLines(document) {
    const path = join(folder, `lines-${catted += 1}.kjt`);
    await writeFile(path, await encodeProjectFile(JSON.stringify(document)));
    const { code, stdout, stderr } = await captureCat(path);
    assert.equal(code, 0, stderr);
    return stdout.slice(0, -1).split('\n');
}

function runElectronCat(args, { env = {}, timeout = 30000 } = {}) {
    const environment = {
        ...process.env,
        KONJUGATE_INTERACTION_USER_DATA: join(folder, 'profile'),
        ...env
    };
    delete environment.ELECTRON_RUN_AS_NODE;
    if (!('KONJUGATE_PASSWORD' in env)) delete environment.KONJUGATE_PASSWORD;
    return new Promise((resolve, reject) => {
        const child = spawn(electronPath, [root, '--cli', ...args], {
            cwd: root,
            env: environment,
            stdio: ['ignore', 'pipe', 'pipe']
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk) => { stdout += chunk; });
        child.stderr.on('data', (chunk) => { stderr += chunk; });
        const timer = setTimeout(() => {
            child.kill();
            reject(new Error(`konjugate --cli ${args.join(' ')} timed out.\n${stdout}\n${stderr}`));
        }, timeout);
        child.once('error', reject);
        // Without the lines Chromium writes of itself, such as a Linux machine's missing D-Bus ("[pid:date:ERROR:dbus/bus.cc:406] …"):
        // what the command says is what is tested.
        child.once('exit', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr: stderr.replace(/^\[\d+:\d+\/\d+\.\d+:(?:ERROR|WARNING|INFO|VERBOSE\d*):[^\]]*\].*\n?/gm, '') }); });
    });
}

function shuffleArray(items) {
    const copy = [...items];
    for (let index = copy.length - 1; index > 0; index -= 1) {
        const swap = (index * 7 + 3) % (index + 1);
        [copy[index], copy[swap]] = [copy[swap], copy[index]];
    }
    if (copy.length > 1 && JSON.stringify(copy) === JSON.stringify(items)) copy.reverse();
    return copy;
}

function reverseKeysDeep(value) {
    if (Array.isArray(value)) return value.map(reverseKeysDeep);
    if (value && typeof value === 'object') {
        const reversed = {};
        for (const key of Object.keys(value).reverse()) reversed[key] = reverseKeysDeep(value[key]);
        return reversed;
    }
    return value;
}

function quoteShellArg(text) {
    return `'${String(text).replace(/'/g, `'\\''`)}'`;
}

function gitTestEnv(profileName) {
    const env = {
        ...process.env,
        GIT_AUTHOR_NAME: 'Test',
        GIT_AUTHOR_EMAIL: 'test@example.com',
        GIT_COMMITTER_NAME: 'Test',
        GIT_COMMITTER_EMAIL: 'test@example.com',
        KONJUGATE_INTERACTION_USER_DATA: join(folder, profileName)
    };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.KONJUGATE_PASSWORD;
    return env;
}

function diffChangeLines(diffOutput) {
    return diffOutput.split('\n').filter((line) => (
        (line.startsWith('-') && !line.startsWith('---'))
        || (line.startsWith('+') && !line.startsWith('+++'))
    ));
}

test('1. every bundled example and older-version fixture produces deterministic JSON lines and reassembles deep-equal to the opened model', async () => {
    const exampleFiles = await findKjtFiles(examplesDir);
    const fixtureFiles = await findKjtFiles(olderVersionsDir);
    const files = [...exampleFiles, ...fixtureFiles];
    assert.ok(exampleFiles.length >= 30, `Expected all bundled examples (found ${exampleFiles.length}).`);
    for (const required of [
        join(examplesDir, 'dataSources', 'smartHouse.kjt'),
        join(examplesDir, 'excavator.kjt'),
        join(olderVersionsDir, 'v1.4.15', 'examples', 'dataSources', 'smartHouse.kjt'),
        join(olderVersionsDir, 'v1.4.15', 'examples', 'excavator.kjt')
    ]) {
        assert.ok(files.includes(required), `Missing required fixture ${required}`);
    }
    for (const file of files) {
        const opened = JSON.parse((await decodeProjectBundle(await readFile(file))).content);
        const first = await captureCat(file);
        const second = await captureCat(file);
        assert.equal(first.code, 0, `${file}: ${first.stderr}`);
        assert.equal(first.stderr, '');
        assert.equal(first.stdout, second.stdout, `${file}: output was not deterministic`);
        assert.ok(first.stdout.endsWith('\n'));

        const lines = first.stdout.slice(0, -1).split('\n');
        assert.ok(lines.length >= 1);
        for (const line of lines) assert.doesNotThrow(() => JSON.parse(line), `${file}: invalid JSON line`);
        const reassembled = reassembleProjectCatLines(lines);
        assert.deepStrictEqual(reassembled, opened, `${file}: reassembly mismatch`);
    }
});

test('2. shuffling entity order gives identical entity lines and differs only in order lines; edge reorder in git shows one changed line', async () => {
    const source = join(examplesDir, 'papers', 'fireflySynchrony.kjt');
    const original = JSON.parse((await decodeProjectBundle(await readFile(source))).content);
    const shuffled = reverseKeysDeep({
        ...original,
        nodes: shuffleArray(original.nodes),
        edges: shuffleArray(original.edges),
        sharedParameters: shuffleArray(original.sharedParameters)
    });
    const pathA = join(folder, 'shuffled-a.kjt');
    const pathB = join(folder, 'shuffled-b.kjt');
    await writeFile(pathA, await encodeProjectFile(JSON.stringify(original)));
    await writeFile(pathB, await encodeProjectFile(JSON.stringify(shuffled)));

    const outA = await captureCat(pathA);
    const outB = await captureCat(pathB);
    assert.equal(outA.code, 0, outA.stderr);
    assert.equal(outB.code, 0, outB.stderr);

    const linesA = outA.stdout.slice(0, -1).split('\n');
    const linesB = outB.stdout.slice(0, -1).split('\n');
    assert.equal(linesA.length, linesB.length);
    const isOrderLine = (line) => Object.prototype.hasOwnProperty.call(JSON.parse(line), 'order');
    assert.deepStrictEqual(linesA.filter((line) => !isOrderLine(line)), linesB.filter((line) => !isOrderLine(line)));
    assert.notDeepStrictEqual(linesA.filter(isOrderLine), linesB.filter(isOrderLine));
    assert.deepStrictEqual(reassembleProjectCatLines(linesB), shuffled);

    // Reordering two edges in a real git repo shows as exactly one changed line (the edges order line).
    const repo = join(folder, 'git-edge-reorder');
    const gitEnv = gitTestEnv('git-edge-reorder-profile');
    const git = (args) => execFileAsync('git', args, { cwd: repo, env: gitEnv, ...gitLimits });
    await execFileAsync('git', ['init', repo], { env: gitEnv, ...gitLimits });
    await writeFile(join(repo, '.gitattributes'), '*.kjt diff=kjt\n', 'utf8');
    await git(['config', 'diff.kjt.textconv', `${quoteShellArg(electronPath)} ${quoteShellArg(root)} --cli cat`]);

    const modelPath = join(repo, 'fireflySynchrony.kjt');
    await writeFile(modelPath, await readFile(source));
    await git(['add', '.gitattributes', 'fireflySynchrony.kjt']);
    await git(['commit', '-m', 'Add firefly model']);

    const reordered = structuredClone(original);
    assert.ok(reordered.edges.length >= 2);
    [reordered.edges[0], reordered.edges[1]] = [reordered.edges[1], reordered.edges[0]];
    await writeFile(modelPath, await encodeProjectFile(JSON.stringify(reordered)));
    await git(['add', 'fireflySynchrony.kjt']);
    await git(['commit', '-m', 'Reorder first two edges']);

    const { stdout } = await git(['diff', 'HEAD~1', '--', 'fireflySynchrony.kjt']);
    const changes = diffChangeLines(stdout);
    const removed = changes.filter((line) => line.startsWith('-'));
    const added = changes.filter((line) => line.startsWith('+'));
    assert.equal(removed.length, 1, `Expected 1 removed line in:\n${stdout}`);
    assert.equal(added.length, 1, `Expected 1 added line in:\n${stdout}`);
    assert.match(removed[0], /^-\{"order":\{"edges":\[/);
    assert.match(added[0], /^\+\{"order":\{"edges":\[/);
});

test('3. real temp git repo with .gitattributes and textconv shows exactly one changed entity line on parameter edit', async () => {
    const repo = join(folder, 'git-proof');
    const gitEnv = gitTestEnv('git-profile');
    const git = (args) => execFileAsync('git', args, { cwd: repo, env: gitEnv, ...gitLimits });

    await execFileAsync('git', ['init', repo], { env: gitEnv, ...gitLimits });
    await writeFile(join(repo, '.gitattributes'), '*.kjt diff=kjt\n', 'utf8');
    await git(['config', 'diff.kjt.textconv', `${quoteShellArg(electronPath)} ${quoteShellArg(root)} --cli cat`]);

    const exampleBytes = await readFile(join(examplesDir, 'thermalEquilibrium.kjt'));
    const modelPath = join(repo, 'thermalEquilibrium.kjt');
    await writeFile(modelPath, exampleBytes);
    await git(['add', '.gitattributes', 'thermalEquilibrium.kjt']);
    await git(['commit', '-m', 'Add thermal equilibrium model']);

    const document = JSON.parse((await decodeProjectBundle(exampleBytes)).content);
    const edge = document.edges.find((item) => item.id === 5);
    edge.parameters[0].value = 75;
    await writeFile(modelPath, await encodeProjectFile(JSON.stringify(document)));
    await git(['add', 'thermalEquilibrium.kjt']);
    await git(['commit', '-m', 'Change conductance parameter']);

    const { stdout } = await git(['diff', 'HEAD~1', '--', 'thermalEquilibrium.kjt']);
    const hunkLines = diffChangeLines(stdout);
    const removed = hunkLines.filter((line) => line.startsWith('-'));
    const added = hunkLines.filter((line) => line.startsWith('+'));
    assert.equal(removed.length, 1, `Expected 1 removed line in:\n${stdout}`);
    assert.equal(added.length, 1, `Expected 1 added line in:\n${stdout}`);
    assert.match(removed[0], /^-\{"edges":.*"id":5.*"value":50/);
    assert.match(added[0], /^\+\{"edges":.*"id":5.*"value":75/);
});

test('4. a relationship array prints as a single line, and changing its definition shows as one changed line', async () => {
    const { arrayed } = allToAllFireflies(10, 3);
    const packed = packRelationshipArrays(arrayed);
    const arrayPathA = join(folder, 'array-a.kjt');
    const arrayPathB = join(folder, 'array-b.kjt');
    await writeFile(arrayPathA, await encodeProjectFile(JSON.stringify(packed)));

    const edited = structuredClone(packed);
    edited.relationshipArrays[0].definition.appearance.offset = 12;
    await writeFile(arrayPathB, await encodeProjectFile(JSON.stringify(edited)));

    const outA = await captureCat(arrayPathA);
    const outB = await captureCat(arrayPathB);
    assert.equal(outA.code, 0, outA.stderr);
    assert.equal(outB.code, 0, outB.stderr);

    const linesA = outA.stdout.slice(0, -1).split('\n');
    const linesB = outB.stdout.slice(0, -1).split('\n');
    const arrayLinesA = linesA.filter((line) => line.startsWith('{"relationshipArrays":'));
    assert.equal(arrayLinesA.length, 1, 'Relationship array should print as a single line.');
    assert.equal(linesA.length, linesB.length);

    const changedIndices = linesA.map((line, index) => (line === linesB[index] ? -1 : index)).filter((index) => index >= 0);
    assert.equal(changedIndices.length, 1, 'Only the relationship array line should change.');
    assert.match(linesA[changedIndices[0]], /^\{"relationshipArrays":/);
    assert.match(linesB[changedIndices[0]], /"offset":12/);

    // Verify in real git diff as well.
    const repo = join(folder, 'git-array');
    const gitEnv = gitTestEnv('git-array-profile');
    const git = (args) => execFileAsync('git', args, { cwd: repo, env: gitEnv, ...gitLimits });
    await execFileAsync('git', ['init', repo], { env: gitEnv, ...gitLimits });
    await writeFile(join(repo, '.gitattributes'), '*.kjt diff=kjt\n', 'utf8');
    await git(['config', 'diff.kjt.textconv', `${quoteShellArg(electronPath)} ${quoteShellArg(root)} --cli cat`]);
    await writeFile(join(repo, 'fireflies.kjt'), await readFile(arrayPathA));
    await git(['add', '.gitattributes', 'fireflies.kjt']);
    await git(['commit', '-m', 'Add arrayed model']);
    await writeFile(join(repo, 'fireflies.kjt'), await readFile(arrayPathB));
    await git(['add', 'fireflies.kjt']);
    await git(['commit', '-m', 'Change array definition']);

    const { stdout: diffOutput } = await git(['diff', 'HEAD~1', '--', 'fireflies.kjt']);
    const changes = diffChangeLines(diffOutput);
    const removed = changes.filter((line) => line.startsWith('-'));
    const added = changes.filter((line) => line.startsWith('+'));
    assert.equal(removed.length, 1);
    assert.equal(added.length, 1);
    assert.match(removed[0], /^-\{"relationshipArrays":/);
    assert.match(added[0], /^\+\{"relationshipArrays":.*"offset":12/);
    assert.deepStrictEqual(projectCatLines(packed).next().value, linesA[0]);
});

test('5. encrypted files never decrypt even with KONJUGATE_PASSWORD set; unreadable files print one stdout line + stderr and exit 0; usage errors exit 2', async () => {
    const content = await readFile(join(examplesDir, 'thermalEquilibrium.kjt'));
    const decoded = (await decodeProjectBundle(content)).content;
    const encryptedPath = join(folder, 'encrypted.kjt');
    await writeFile(encryptedPath, await encodeProjectFile(decoded, {
        password: 'correct horse',
        scryptCost: 2 ** 14,
        publicNotice: 'Ask Alice for the password'
    }));

    for (const env of [{}, { KONJUGATE_PASSWORD: 'correct horse' }]) {
        const encrypted = await runElectronCat(['cat', encryptedPath], { env });
        assert.equal(encrypted.code, 0, encrypted.stderr);
        assert.equal(encrypted.stderr, '');
        const encryptedLines = encrypted.stdout.trim().split('\n');
        assert.equal(encryptedLines.length, 1);
        const parsedHeader = JSON.parse(encryptedLines[0]);
        assert.equal(parsedHeader.encrypted, true);
        assert.equal(parsedHeader.format, 'kjt');
        assert.equal(parsedHeader.version, 1);
        assert.equal(parsedHeader.publicNotice, 'Ask Alice for the password');
    }

    const expectUnreadableOk = async (filePath, expectedPattern) => {
        const result = await runElectronCat(['cat', filePath]);
        assert.equal(result.code, 0, `Expected exit 0 for ${filePath}, got ${result.code}\n${result.stderr}`);
        const outLines = result.stdout.slice(0, -1).split('\n');
        assert.equal(outLines.length, 1, `Expected 1 stdout line for ${filePath}:\n${result.stdout}`);
        assert.match(outLines[0], expectedPattern);
        assert.match(result.stderr, expectedPattern);
    };

    // Damaged non-project file
    const damagedText = join(folder, 'notProject.kjt');
    await writeFile(damagedText, 'not a konjugate file');
    await expectUnreadableOk(damagedText, /This is not a Konjugate project file\./);

    // Damaged payload inside valid KJTF header
    const validBytes = Buffer.from(await encodeProjectFile(decoded));
    validBytes[validBytes.length - 5] ^= 0xff;
    validBytes[validBytes.length - 6] ^= 0xff;
    const damagedPayload = join(folder, 'damagedPayload.kjt');
    await writeFile(damagedPayload, validBytes);
    await expectUnreadableOk(damagedPayload, /The project payload is damaged\./);

    // Unsupported container compression
    const unsupportedContainer = join(folder, 'unsupportedCompression.kjt');
    await writeFile(unsupportedContainer, await encodeProjectFile(decoded, { compression: 'none' }));
    await expectUnreadableOk(unsupportedContainer, /The project uses an unsupported compression method\./);

    // Unsupported container version
    const futureContainer = Buffer.from(await encodeProjectFile(decoded));
    futureContainer[4] = 99;
    const futureContainerPath = join(folder, 'futureVersion.kjt');
    await writeFile(futureContainerPath, futureContainer);
    await expectUnreadableOk(futureContainerPath, /Konjugate project version 99 is not supported\./);

    // Unsupported document `requires` feature
    const futureDoc = JSON.parse(decoded);
    futureDoc.requires = ['futureFeature'];
    const futureDocPath = join(folder, 'futureFeature.kjt');
    await writeFile(futureDocPath, await encodeProjectFile(JSON.stringify(futureDoc)));
    await expectUnreadableOk(futureDocPath, /This project needs “futureFeature”, which this version of Konjugate does not know\./);

    // Non-Konjugate JSON document
    const foreignDocPath = join(folder, 'foreignDoc.kjt');
    await writeFile(foreignDocPath, await encodeProjectFile(JSON.stringify({ format: 'other', version: 2 })));
    await expectUnreadableOk(foreignDocPath, /This is not a supported Konjugate project document\./);

    // Usage errors still exit 2
    const noFile = await runElectronCat(['cat']);
    assert.equal(noFile.code, 2);
    assert.match(noFile.stderr, /Usage: konjugate cat <project\.kjt>/);
    const extraArg = await runElectronCat(['cat', encryptedPath, 'extra']);
    assert.equal(extraArg.code, 2);
});

test('6. mixed id types (2, 10, "1x") sort with a deterministic total order across all 6 input permutations', async () => {
    const nodesById = new Map([
        [2, { id: 2, name: 'Two' }],
        [10, { id: 10, name: 'Ten' }],
        ['1x', { id: '1x', name: 'OneX' }]
    ]);
    const permutations = [
        [2, 10, '1x'],
        [2, '1x', 10],
        [10, 2, '1x'],
        [10, '1x', 2],
        ['1x', 2, 10],
        ['1x', 10, 2]
    ];
    let expectedEntityLines = null;
    for (const ids of permutations) {
        const doc = {
            format: 'konjugate',
            version: 1,
            metadata: { units: 'SI' },
            nodes: ids.map((id) => nodesById.get(id)),
            edges: []
        };
        const lines = await catLines(doc);
        const entityLines = lines.filter((line) => Object.prototype.hasOwnProperty.call(JSON.parse(line), 'nodes'));
        assert.deepStrictEqual(entityLines.map((line) => JSON.parse(line).nodes.id), [2, 10, '1x']);
        if (!expectedEntityLines) expectedEntityLines = entityLines;
        else assert.deepStrictEqual(entityLines, expectedEntityLines);
        assert.deepStrictEqual(reassembleProjectCatLines(lines), doc);
    }
});

test('7. header emits one line per top-level field so changing ownership.lastSavedAt or metadata changes only its own line', async () => {
    const base = {
        format: 'konjugate',
        version: 1,
        metadata: { units: 'SI' },
        ownership: { owner: 'Alice', lastSavedAt: '2026-01-01T00:00:00Z' },
        nodes: [{ id: 1, name: 'A' }],
        edges: []
    };
    const stampChanged = structuredClone(base);
    stampChanged.ownership.lastSavedAt = '2026-01-02T00:00:00Z';
    const metaChanged = structuredClone(base);
    metaChanged.metadata.units = 'imperial';

    const linesBase = await catLines(base);
    const linesStamp = await catLines(stampChanged);
    const linesMeta = await catLines(metaChanged);
    assert.equal(linesBase.length, linesStamp.length);
    assert.equal(linesBase.length, linesMeta.length);

    const diffIndexes = (a, b) => a.map((line, i) => (line === b[i] ? -1 : i)).filter((i) => i >= 0);
    const stampDiff = diffIndexes(linesBase, linesStamp);
    const metaDiff = diffIndexes(linesBase, linesMeta);
    assert.equal(stampDiff.length, 1);
    assert.equal(metaDiff.length, 1);
    assert.notEqual(stampDiff[0], metaDiff[0]);
    assert.match(linesStamp[stampDiff[0]], /^\{"ownership":/);
    assert.match(linesMeta[metaDiff[0]], /^\{"metadata":/);
});

test('8. unknown top-level lists print in stored order as header-style lines and are never sorted', async () => {
    const doc = {
        format: 'konjugate',
        version: 1,
        metadata: { units: 'SI' },
        nodes: [{ id: 1, name: 'A' }],
        edges: [],
        futureSequence: [{ id: 20, label: 'first' }, { id: 3, label: 'second' }]
    };
    const lines = await catLines(doc);
    const futureLines = lines.filter((line) => Object.prototype.hasOwnProperty.call(JSON.parse(line), 'futureSequence'));
    assert.equal(futureLines.length, 1);
    assert.deepStrictEqual(JSON.parse(futureLines[0]), {
        futureSequence: [{ id: 20, label: 'first' }, { id: 3, label: 'second' }]
    });
    assert.equal(lines.some((line) => line.includes('"order":{"futureSequence"')), false);
    assert.deepStrictEqual(reassembleProjectCatLines(lines), doc);
});

// `--cli cat` ends on its own whatever else is running: here with another instance of the app open (the agents' server, which runs until
// its input closes), as git diff runs it for each side of a change.
test('9. git diff runs cat to the end while another instance of the app is open', async () => {
    const environment = { ...gitTestEnv('another-instance-profile') };
    const other = spawn(electronPath, [root, '--cli', 'mcp'], { cwd: root, env: environment, stdio: ['pipe', 'pipe', 'pipe'] });
    other.stdout.resume();
    other.stderr.resume();
    try {
        // The other instance is up: it answers the agents' protocol's first message.
        await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('The other instance did not start.')), 30000);
            other.stdout.once('data', () => { clearTimeout(timer); resolve(); });
            other.once('exit', (code) => { clearTimeout(timer); reject(new Error(`The other instance ended (${code}).`)); });
            other.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } })}\n`);
        });
        const repo = join(folder, 'git-another-instance');
        const gitEnv = gitTestEnv('git-another-instance-profile');
        const git = (args) => execFileAsync('git', args, { cwd: repo, env: gitEnv, ...gitLimits });
        await execFileAsync('git', ['init', repo], { env: gitEnv, ...gitLimits });
        await writeFile(join(repo, '.gitattributes'), '*.kjt diff=kjt\n', 'utf8');
        await git(['config', 'diff.kjt.textconv', `${quoteShellArg(electronPath)} ${quoteShellArg(root)} --cli cat`]);
        const source = join(examplesDir, 'papers', 'fireflySynchrony.kjt');
        const original = JSON.parse((await decodeProjectBundle(await readFile(source))).content);
        await writeFile(join(repo, 'model.kjt'), await readFile(source));
        await git(['add', '.']);
        await git(['commit', '-m', 'Add']);
        const changed = structuredClone(original);
        changed.metadata = { ...changed.metadata, description: 'changed' };
        await writeFile(join(repo, 'model.kjt'), await encodeProjectFile(JSON.stringify(changed)));
        const started = Date.now();
        const { stdout } = await git(['diff', '--', 'model.kjt']);
        assert.ok(diffChangeLines(stdout).some((line) => line.includes('changed')), `The diff does not show the change:\n${stdout}`);
        assert.ok(Date.now() - started < 60000);
        assert.equal(other.exitCode, null, 'The other instance was ended by cat.');
    } finally {
        other.stdin.end();
        other.kill();
    }
});

// A main process that cannot load (here a module it imports is missing, as in a checkout whose generated files were not made) makes
// `--cli cat` say why and exit with 1, rather than wait on Electron's error box for a click (src/mainEntry.mjs). `cat` loads the engine's
// launcher (src/cliLauncher.mjs), not the app, so the launcher here is the one that cannot load.
test('10. cat exits with the reason when the main process cannot load, never waiting on an error box', async () => {
    const app = join(folder, 'unloadable');
    const { mkdir, copyFile } = await import('node:fs/promises');
    await mkdir(join(app, 'src'), { recursive: true });
    await writeFile(join(app, 'package.json'), JSON.stringify({ name: 'konjugate-unloadable', main: 'src/mainEntry.mjs' }), 'utf8');
    await copyFile(join(root, 'src', 'mainEntry.mjs'), join(app, 'src', 'mainEntry.mjs'));
    await writeFile(join(app, 'src', 'main.mjs'), "import './generated/missing.mjs';\n", 'utf8');
    await writeFile(join(app, 'src', 'cliLauncher.mjs'), "import './generated/missing.mjs';\n", 'utf8');
    const environment = { ...process.env, KONJUGATE_INTERACTION_USER_DATA: join(folder, 'unloadable-profile') };
    delete environment.ELECTRON_RUN_AS_NODE;
    const outcome = await new Promise((resolve, reject) => {
        const child = spawn(electronPath, [app, '--cli', 'cat', join(examplesDir, 'papers', 'fireflySynchrony.kjt')], { env: environment, stdio: ['ignore', 'pipe', 'pipe'] });
        let stderr = '';
        child.stdout.resume();
        child.stderr.on('data', (chunk) => { stderr += chunk; });
        const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`cat did not end on its own:\n${stderr}`)); }, 30000);
        child.once('exit', (code) => { clearTimeout(timer); resolve({ code, stderr }); });
    });
    assert.equal(outcome.code, 1);
    assert.match(outcome.stderr, /Konjugate could not start: .*missing\.mjs/s);
});
