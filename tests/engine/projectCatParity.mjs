/* Copyright © 2027 Zenin Easa Panthakkalakath */

// The engine's `cat` prints what the app's `--cli cat` printed (docs/proposals/engineCommandLine.md, stage 4), to the byte: its standard
// output, its standard error and its exit status equal those of the app's JavaScript as it was (tests/engine/fixtures/projectCatReference.mjs,
// src/projectCat.mjs until this stage):
//   - for every project file in the repository (the examples, the benchmarks and the test fixtures);
//   - for documents made to find the corners: keys sorted by UTF-16 code units (astral characters, private use, lone surrogates), numbers
//     as JavaScript writes them, a key given twice, ids of every kind and entities that are not objects, unknown fields and lists, known
//     lists empty or not lists, every known requirement, in forms 1, 2 and 3;
//   - for encrypted projects, never decrypted, whatever their notice;
//   - for every way a file is not a project or is damaged that the app said in words: its container, its header (read with Number(),
//     truthiness and property reads as the app read it, a null header's TypeError included), its sections, its attachments, its gzip (a
//     second member, trailing zeros, trailing bytes, cut short), its chunks, its document and its requirements.
// Where the app differs, by design: a file that cannot be read at all is refused with INPUT_NOT_FOUND (exit 3; the app said the same
// sentence without the code, exit 1), and a model whose text is not JSON is said in the engine's words (the app said V8's).
//
//   node tests/engine/projectCatParity.mjs <konjugateEngine>

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { encodeEngineInput, encodeProjectFile } from '../../src/projectFile.mjs';
import { knownProjectRequirements } from '../../src/projectRequirements.mjs';
import { projectFilesIn } from '../fixtures/roundTripSaves.mjs';
import { runProjectCatCli } from './fixtures/projectCatReference.mjs';

const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');
const root = fileURLToPath(new URL('../../', import.meta.url));
const directory = await mkdtemp(join(tmpdir(), 'konjugateProjectCat-'));

function engine(args) {
    return new Promise((resolve, reject) => {
        const env = { ...process.env, KONJUGATE_PASSWORD: 'secret' };
        delete env.KONJUGATE_CLI_LAUNCHER;
        const child = spawn(executable, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
        const stdout = [];
        let stderr = '';
        child.stdout.on('data', (chunk) => stdout.push(chunk));
        child.stderr.on('data', (chunk) => { stderr += chunk; });
        child.once('error', reject);
        child.once('close', (code) => resolve({ code, stdout: Buffer.concat(stdout), stderr }));
    });
}

async function byApp(path) {
    let stdout = '';
    let stderr = '';
    const sink = (toOut) => ({ write(chunk) { if (toOut) stdout += chunk; else stderr += chunk; return true; }, once() {}, off() {} });
    const code = await runProjectCatCli(path, { stdout: sink(true), stderr: sink(false) });
    return { code, stdout: Buffer.from(stdout, 'utf8'), stderr: Buffer.from(stderr, 'utf8').toString('utf8') };
}

let compared = 0;
const said = new Set();
async function same(path, label = relative(root, path)) {
    const [app, ours] = await Promise.all([byApp(path), engine(['cat', path])]);
    if (app.code === 1) {
        // Not read at all: the same sentence, said with its code.
        assert.equal(ours.code, 3, `${label}: exit ${ours.code}\n${ours.stderr}`);
        assert.equal(ours.stderr, `INPUT_NOT_FOUND: ${app.stderr}`, label);
        assert.equal(ours.stdout.length, 0, label);
    } else {
        assert.equal(app.code, 0, label);
        assert.equal(ours.code, 0, `${label}: exit ${ours.code}\n${ours.stderr}`);
        if (!ours.stdout.equals(app.stdout)) {
            const a = app.stdout.toString('utf8').split('\n');
            const b = ours.stdout.toString('utf8').split('\n');
            const at = a.findIndex((line, index) => line !== b[index]);
            assert.fail(`${label}: line ${at + 1} differs\n app:    ${a[at]?.slice(0, 400)}\n engine: ${b[at]?.slice(0, 400)}`);
        }
        assert.equal(ours.stderr, app.stderr, label);
        if (app.stderr) said.add(app.stderr.trim().replace(/^Could not read or decode "[^"]*": /, ''));
    }
    compared += 1;
    return ours;
}

let made = 0;
async function file(bytes, name = `made${made += 1}.kjt`) {
    const path = join(directory, name);
    await writeFile(path, bytes);
    return path;
}
const project = async (content, options = {}) => file(await encodeProjectFile(typeof content === 'string' ? content : JSON.stringify(content), options));

// A container written byte by byte: magic, version, flags, the header's length and text, the payload.
function container({ version = 1, flags = 1, header = { compression: 'gzip' }, payload = Buffer.alloc(0) } = {}) {
    const headerBytes = Buffer.from(typeof header === 'string' ? header : JSON.stringify(header), 'utf8');
    const fixed = Buffer.alloc(10);
    fixed.write('KJTF', 0, 'latin1');
    fixed[4] = version;
    fixed[5] = flags;
    fixed.writeUInt32BE(headerBytes.length, 6);
    return Buffer.concat([fixed, headerBytes, payload]);
}
const gz = (text) => gzipSync(Buffer.from(text, 'utf8'));
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const minimal = { format: 'konjugate', version: 1, metadata: { units: 'SI' }, nodes: [{ id: 1, name: 'A' }], edges: [] };
const minimalText = JSON.stringify(minimal);

// A chunked model (form 3) written by hand: its prelude, a zero byte, then each chunk gzipped, listed with its length and SHA-256.
function chunked({ prelude = { format: 'konjugate', version: 1, requires: ['chunkedModel'], nodes: [], edges: [] }, chunks, separator = 0, change = (entry) => entry } = {}) {
    const preludeBytes = gz(typeof prelude === 'string' ? prelude : JSON.stringify(prelude));
    const encoded = chunks.map(({ kind, text }) => ({ kind, bytes: gzipSync(Buffer.isBuffer(text) ? text : Buffer.from(text, 'utf8')) }));
    const modelChunks = encoded.map(({ kind, bytes }, index) => change({ kind, length: bytes.length, sha256: sha256(bytes) }, index));
    return container({
        header: { compression: 'gzip', modelPreludeLength: preludeBytes.length, modelChunks },
        payload: Buffer.concat([preludeBytes, Buffer.from([separator]), ...encoded.map(({ bytes }) => bytes)])
    });
}

try {
    // ---- Every project file in the repository -------------------------------------------------------------------------------------------
    const repositoryFiles = await projectFilesIn(root);
    assert.ok(repositoryFiles.length >= 100, `Expected the repository's project files (found ${repositoryFiles.length}).`);
    for (const path of repositoryFiles) await same(path);
    const repositoryCount = compared;

    // ---- Documents made to find the corners ---------------------------------------------------------------------------------------------
    const corners = {
        format: 'konjugate', version: 1,
        zeta: { b: 1, a: [3, { y: true, x: null }], '10': 'ten', '2': 'two', 'é': 1, '\u{1F600}': 2, '\uE000': 3, '\uFFFD': 4, '\uD800': 'lone', Z: 5 },
        numbers: [-0, 0.1, 1e21, 1e-7, 5e-324, 123456789012345680000, 1.7976931348623157e308, -2.5e-10, 100, 1e300 * 10],
        strings: ['\u2028\u2029', '\u0000\u001f"\\/', 'caf\u00e9', '\uDC00x\uD83D', '\u{10FFFF}'],
        metadata: { units: 'SI', description: 'Corners' }, ownership: { owner: 'Someone' }, requires: [...knownProjectRequirements],
        alpha: [{ id: 20 }, { id: 3 }], '\u{1F600}list': [], edgeGroups: [], subsystems: { notAList: true }, scenarios: 'not a list',
        nodes: [
            { id: 10, name: 'ten' }, { id: 2, name: 'two' }, { id: '1x' }, { id: 'b' }, { id: 'B' }, { id: '\u{1F600}' }, { id: '\uE000' },
            { id: null, name: 'null id' }, { name: 'no id' }, { id: { k: 1 } }, { id: [1] }, { id: true }, { id: 2, name: 'two again' },
            { id: 2, name: 'two' }, { id: -0 }, { id: 0 }, { id: 1.5 }, 5, 'text', null, [1, 2], { id: 'b', z: 1 }
        ],
        edges: [{ id: 5, parameters: [{ symbol: 'k', value: 1e-3 }] }],
        sharedParameters: [{ id: 'z' }, { id: 'a' }],
        runConfigurations: [{ id: 7, name: 'Run' }],
        relationshipArrays: [{ id: 1, definition: { appearance: { offset: 2 } } }]
    };
    await same(await project(corners), 'corners (form 1)');
    await same(await project(corners, { formLimits: { indented: 10 } }), 'corners (form 2)');
    await same(await project(corners, { formLimits: { indented: 10, compact: 10, chunkBytes: 64 } }), 'corners (form 3)');
    // A key given twice: JSON.parse keeps the last value, in the first one's place.
    await same(await project('{"format":"konjugate","version":1,"nodes":[{"id":1,"a":1,"a":2}],"edges":[],"x":1,"x":{"b":2,"a":1}}'), 'a key twice');
    // A project that keeps files (container version 2) and one with its results.
    await same(await project(minimal, { attachments: [{ kind: 'fmu', name: 'a.fmu', buffer: Buffer.from('an fmu') }] }), 'attachments');
    await same(await project(minimal, { result: Buffer.from('a result') }), 'a result');
    // A larger model.
    await same(await project({ ...minimal, nodes: Array.from({ length: 3000 }, (_, index) => ({ id: (index * 7919) % 3001, name: `n${index}` })) }), 'a larger model');

    // ---- Encrypted: never decrypted ------------------------------------------------------------------------------------------------------
    await same(await project(minimalText, { password: 'secret', scryptCost: 2 ** 14, publicNotice: 'Ask the owner' }), 'encrypted');
    await same(await project(minimalText, { password: 'secret', scryptCost: 2 ** 14 }), 'encrypted, no notice');
    for (const [index, publicNotice] of ['  padded  ', ' \n\t ', 5, `${'x'.repeat(299)}\u{1F600}tail`, 'é'.repeat(400), null].entries()) {
        await same(await file(container({ flags: 3, header: { compression: 'gzip', publicNotice }, payload: Buffer.from('ciphertext') })), `encrypted notice ${index}`);
    }
    await same(await file(container({ version: 2, flags: 2, header: 'null' })), 'encrypted, null header');

    // ---- Not a project, or damaged -------------------------------------------------------------------------------------------------------
    const valid = await encodeProjectFile(minimalText);
    const damaged = [
        ['not a project', Buffer.from('not a konjugate file')],
        ['too short', Buffer.from('KJTF')],
        ['version 99', container({ version: 99 })],
        ['version 0', container({ version: 0 })],
        ['header longer than the file', (() => { const bytes = container(); bytes.writeUInt32BE(1000, 6); return bytes; })()],
        ['header not JSON', container({ header: '{nope' })],
        ['header with a byte order mark', container({ header: '\uFEFF{"compression":"gzip"}' })],
        ['null header', container({ header: 'null', payload: gz(minimalText) })],
        ['null header, not gzip', container({ flags: 0, header: 'null' })],
        ['array header', container({ header: '[1]', payload: gz(minimalText) })],
        ['not gzip', await encodeEngineInput(minimalText)],
        ['gzip flag off', container({ flags: 0, payload: gz(minimalText) })],
        ['compression named otherwise', container({ header: { compression: 'zstd' }, payload: gz(minimalText) })],
        ['model length as text', container({ header: { compression: 'gzip', modelPayloadLength: ` ${gz(minimalText).length} ` }, payload: gz(minimalText) })],
        ['model length in hexadecimal', container({ header: { compression: 'gzip', modelPayloadLength: `0x${gz(minimalText).length.toString(16)}` }, payload: gz(minimalText) })],
        ['model length wrong', container({ header: { compression: 'gzip', modelPayloadLength: 3 }, payload: gz(minimalText) })],
        ['model length zero', container({ header: { compression: 'gzip', modelPayloadLength: 0 }, payload: gz(minimalText) })],
        ['model length [n]', container({ header: { compression: 'gzip', modelPayloadLength: [gz(minimalText).length] }, payload: gz(minimalText) })],
        ['model length an object', container({ header: { compression: 'gzip', modelPayloadLength: {} }, payload: gz(minimalText) })],
        ['a null result section', container({ header: { compression: 'gzip', resultSections: [null] }, payload: gz(minimalText) })],
        ['a result section as text', container({ header: { compression: 'gzip', modelPayloadLength: gz(minimalText).length, resultSections: ['abc'] }, payload: Buffer.concat([gz(minimalText), Buffer.from('xyz')]) })],
        ['a result length true', container({ header: { compression: 'gzip', modelPayloadLength: gz(minimalText).length, resultPayloadLength: true }, payload: Buffer.concat([gz(minimalText), Buffer.from('x')]) })],
        ['a result length "0"', container({ header: { compression: 'gzip', resultPayloadLength: '0' }, payload: gz(minimalText) })],
        ['a negative result section', container({ header: { compression: 'gzip', resultSections: [{ length: -1 }] }, payload: gz(minimalText) })],
        ['an attachment as text', container({ version: 2, header: { compression: 'gzip', modelPayloadLength: gz(minimalText).length, attachments: ['abcd'] }, payload: Buffer.concat([gz(minimalText), Buffer.from('abcd')]) })],
        ['a null attachment', container({ version: 2, header: { compression: 'gzip', attachments: [null] }, payload: gz(minimalText) })],
        ['cut short', valid.subarray(0, valid.length - 3)],
        ['payload flipped', (() => { const bytes = Buffer.from(valid); bytes[bytes.length - 5] ^= 0xff; bytes[bytes.length - 6] ^= 0xff; return bytes; })()],
        ['trailing zeros', container({ payload: Buffer.concat([gz(minimalText), Buffer.from([0, 7, 7])]) })],
        ['trailing bytes', container({ payload: Buffer.concat([gz(minimalText), Buffer.from([7, 7, 7])]) })],
        ['two gzip members', container({ payload: Buffer.concat([gz(minimalText.slice(0, 20)), gz(minimalText.slice(20))]) })],
        ['empty payload', container({ payload: Buffer.alloc(0) })],
        ['an empty model', container({ payload: gz('') })],
        ['a blank model', container({ payload: gz(' \n\t ') })],
        ['a null document', container({ payload: gz('null') })],
        ['an array document', container({ payload: gz('[]') })],
        ['another format', await encodeProjectFile(JSON.stringify({ format: 'other', version: 2 }))],
        ['version as text', await encodeProjectFile(JSON.stringify({ ...minimal, version: '1' }))],
        ['version 1.0', await encodeProjectFile('{"format":"konjugate","version":1.0,"nodes":[],"edges":[]}')],
        ['no nodes', await encodeProjectFile(JSON.stringify({ format: 'konjugate', version: 1, edges: [] }))],
        ['edges not a list', await encodeProjectFile(JSON.stringify({ ...minimal, edges: {} }))],
        ['an unknown requirement', await encodeProjectFile(JSON.stringify({ ...minimal, requires: ['relationshipArrays', 'futureFeature'] }))],
        ['a requirement that is an object', await encodeProjectFile(JSON.stringify({ ...minimal, requires: [{ b: 1, a: [2] }] }))],
        ['a requirement that is a number', await encodeProjectFile(JSON.stringify({ ...minimal, requires: [5] }))],
        ['a requirement with a lone surrogate', await encodeProjectFile(JSON.stringify({ ...minimal, requires: ['\uD800x'] }))],
        ['requires not a list', await encodeProjectFile(JSON.stringify({ ...minimal, requires: 'futureFeature' }))]
    ];
    for (const [name, raw] of [['name', 'a.fmu'], ['empty name', ''], ['name 0', 0], ['name 7', 7], ['name an object', { a: 1 }], ['name a list', [1, [2, null], 'x']], ['name true', true], ['name null', null]]) {
        const model = gz(minimalText);
        damaged.push([`attachment damaged, ${name}`, container({
            version: 2,
            header: { compression: 'gzip', modelPayloadLength: model.length, attachments: [{ kind: 'fmu', name: raw, length: 3, sha256: sha256(Buffer.from('abc')) }, { kind: 'fmu', name: raw, length: 3, sha256: 'wrong' }] },
            payload: Buffer.concat([model, Buffer.from('abcxyz')])
        })]);
    }
    // Chunked models written by hand.
    const core = JSON.stringify({ format: 'konjugate', version: 1, metadata: { units: 'SI' }, requires: ['chunkedModel', 'resets'], nodes: 'not yet a list', edges: [] });
    const nodeChunk = JSON.stringify([{ id: 2 }, { id: 1 }]);
    damaged.push(
        ['chunked', chunked({ chunks: [{ kind: 'core', text: core }, { kind: 'nodes', text: nodeChunk }, { kind: 'edges', text: '[{"id":9}]' }, { kind: 'nodes', text: '[{"id":0}]' }] })],
        ['chunked, prelude needing more', chunked({ prelude: { format: 'konjugate', version: 1, requires: ['chunkedModel', 'resets', 'relationshipArrays', 'resets'] }, chunks: [{ kind: 'core', text: core }] })],
        ['chunked, prelude needing the unknown', chunked({ prelude: { format: 'konjugate', version: 1, requires: ['chunkedModel', 'futureChunks'] }, chunks: [{ kind: 'core', text: core }] })],
        ['chunked, a chunk with a byte order mark', chunked({ chunks: [{ kind: 'core', text: Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(core)]) }] })],
        ['chunked, a future kind', chunked({ chunks: [{ kind: 'core', text: core }, { kind: 'future', text: '[]' }] })],
        ['chunked, core not first', chunked({ chunks: [{ kind: 'nodes', text: nodeChunk }, { kind: 'core', text: core }] })],
        ['chunked, a wrong SHA-256', chunked({ chunks: [{ kind: 'core', text: core }], change: (entry) => ({ ...entry, sha256: 'wrong' }) })],
        ['chunked, no SHA-256', chunked({ chunks: [{ kind: 'core', text: core }], change: ({ sha256: unused, ...entry }) => entry })],
        ['chunked, a length as text', chunked({ chunks: [{ kind: 'core', text: core }], change: (entry) => ({ ...entry, length: String(entry.length) }) })],
        ['chunked, not a zero between', chunked({ chunks: [{ kind: 'core', text: core }], separator: 1 })],
        ['chunked, core a list', chunked({ chunks: [{ kind: 'core', text: '[]' }] })],
        ['chunked, a chunk not a list', chunked({ chunks: [{ kind: 'core', text: core }, { kind: 'nodes', text: '{}' }] })],
        ['chunked, a chunk not JSON', chunked({ chunks: [{ kind: 'core', text: core }, { kind: 'nodes', text: '[nope' }] })],
        ['chunked, a prelude not an object', chunked({ prelude: '[1]', chunks: [{ kind: 'core', text: core }] })],
        ['chunked, no chunks', container({ header: { compression: 'gzip', modelPreludeLength: 5, modelChunks: [] }, payload: Buffer.alloc(6) })],
        ['chunked, a null prelude length', container({ header: { compression: 'gzip', modelPreludeLength: null }, payload: gz(minimalText) })]
    );
    for (const [name, bytes] of damaged) await same(await file(bytes), name);

    // A model whose text is not JSON: one line, said in the engine's words (the app said V8's), still exit 0.
    const notJson = await engine(['cat', await file(container({ payload: gz('{"format": nope}') }))]);
    assert.equal(notJson.code, 0, notJson.stderr);
    assert.match(notJson.stdout.toString('utf8'), /^Could not read or decode ".*": .+\n$/);
    assert.equal(notJson.stdout.toString('utf8'), notJson.stderr);

    // ---- Files that cannot be read, and usage ------------------------------------------------------------------------------------------
    await same(join(directory, 'missing.kjt'), 'a missing file');
    await same(directory, 'a folder');
    const usage = await engine(['cat']);
    assert.equal(usage.code, 64);
    // The usage names the engine as it was started (here the file's own name).
    assert.match(usage.stderr, new RegExp(`^INVALID_USAGE: .*Usage: ${basename(executable).replace(/\.exe$/i, '')} cat <project\\.kjt>`));
    assert.equal((await engine(['cat', repositoryFiles[0], 'extra'])).code, 64);

    // Every way of not reading a file the app said in words was said here.
    for (const sentence of ['This is not a Konjugate project file.', 'Konjugate project version 99 is not supported.', 'The project header is damaged.',
        'The project uses an unsupported compression method.', 'The project payload sections are damaged.', 'The project payload is damaged.',
        'This is not a supported Konjugate project document.', 'The project must contain node and relationship arrays.',
        "Cannot read properties of null (reading 'compression')", "Cannot read properties of null (reading 'length')", 'Unexpected end of JSON input']) {
        assert.ok(said.has(sentence), `Not compared: ${sentence}\n${[...said].join('\n')}`);
    }
    assert.ok([...said].some((sentence) => sentence.startsWith('The projects attachment ')));
    assert.ok([...said].some((sentence) => sentence.includes('futureFeature')) && [...said].some((sentence) => sentence.includes('futureChunks')));

    console.log(`✓ cat: ${compared} files printed by the engine as the app printed them, to the byte (${repositoryCount} of the repository's, the rest made for their corners, encrypted, damaged or not there), and a model that is not JSON said in one line.`);
} finally {
    await rm(directory, { recursive: true, force: true });
}
