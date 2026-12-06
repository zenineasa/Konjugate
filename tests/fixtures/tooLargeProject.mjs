/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Run in a child process by tests/projectFile.test.mjs, with its JavaScript heap capped: makes a project file whose model is longer
// than one string can hold, without ever holding it as one (its JSON is written to gzip a megabyte at a time), opens it as the app
// does, and prints what opening said and the most memory it took, as JSON.
//
//   node --max-old-space-size=256 tests/fixtures/tooLargeProject.mjs [desktop|browser] [characters]
//
// desktop opens it with src/projectFile.mjs, browser with the web edition's src/browserProjectCodec.mjs.

import { createGzip } from 'node:zlib';
import { decodeProjectContent } from '../../src/browserProjectCodec.mjs';
import { decodeProjectBundle } from '../../src/projectFile.mjs';
import { maximumTextLength } from '../../src/projectSize.mjs';

const reader = process.argv[2] === 'browser' ? decodeProjectContent : decodeProjectBundle;
const characters = Number(process.argv[3] ?? maximumTextLength + 4e6);

// A relationship as the Firefly Synchrony example writes one (scripts/generateFireflySynchronyExample.mjs), its id counting up: written
// once, and the id put in for each, since a million JSON.stringify calls would be most of the test's time.
const [before, after] = JSON.stringify({
    id: 0, name: 'Pulses', source: { nodeId: 100, stateId: 101 }, target: { nodeId: 110, stateId: 111 }, directionality: 'directed', enabled: true,
    equation: '', equationModel: { latex: '', output: { role: 'target', stateId: 111 }, bindings: [], mathJson: null },
    parameters: [{ id: 1, name: 'Pulse strength', symbol: 'epsilon', displaySymbol: '\\varepsilon', value: 0.1, unit: '', mode: 'constant', sharedParameterId: 12 }],
    resets: [], appearance: { color: '#d9b43c', offset: 0 }
}).split('"id":0');
const relationship = (id) => `${before}"id":${id}${after}`;

const head = '{"format":"konjugate","version":1,"metadata":{"units":"SI"},"nodes":[],"edges":[';
const gzip = createGzip({ level: 1 });
const compressed = [];
gzip.on('data', (chunk) => compressed.push(chunk));
const finished = new Promise((resolve) => gzip.on('end', resolve));
const write = (text) => new Promise((resolve) => (gzip.write(text) ? resolve() : gzip.once('drain', resolve)));
let written = 0;
let id = 10000;
let piece = head;
while (written + piece.length < characters) {
    if (piece.length >= 1e6) {
        await write(piece);
        written += piece.length;
        piece = '';
    }
    piece += `${id > 10000 ? ',' : ''}${relationship(id)}`;
    id += 10;
}
await write(`${piece}]}`);
written += piece.length + 2;
gzip.end();
await finished;
const model = Buffer.concat(compressed);

// A version 1 container around it, as src/projectFile.mjs writes one.
const header = Buffer.from(JSON.stringify({ compression: 'gzip', modelPayloadLength: model.length, resultPayloadLength: 0 }));
const prefix = Buffer.alloc(10);
prefix.write('KJTF');
prefix[4] = 1;
prefix[5] = 1;
prefix.writeUInt32BE(header.length, 6);
const file = Buffer.concat([prefix, header, model]);

let outcome;
try {
    await reader(file);
    outcome = { opened: true };
} catch (error) {
    outcome = { opened: false, code: error.code, key: error.key, values: error.values, message: error.message };
}
console.log(JSON.stringify({ ...outcome, characters: written, fileBytes: file.length, relationships: (id - 10000) / 10, maximumResidentBytes: process.resourceUsage().maxRSS * 1024 }));
