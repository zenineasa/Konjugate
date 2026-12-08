/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Invalid models (and one whose run is refused) whose problems span chunks (docs/proposals/largerProjects.md, recommendation 10): a node id repeated in two node chunks,
// relationships reaching both nodes' states; ids reused across chunks; references to nodes in later chunks and to a disabled node's state;
// arrays in their own chunk whose members reach nodes in several chunks and read shared parameters; stateless nodes reached by several
// relationships; and states with duplicated and invalid symbols. Each is written in forms 1, 2 and 3 (one node or relationship per chunk)
// and as the chunked protocol input, and every form's validation report must be byte for byte the report recorded from the engine before
// chunks (tests/engine/expected/crossChunkReports.json, recorded with --record from master's engine reading form 1).
//   node tests/engine/crossChunkValidation.mjs <konjugateEngine> [--record]

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeEngineInput, encodeProjectFile } from '../../src/projectFile.mjs';
import { packRelationshipArrays } from '../../src/relationshipArrays.mjs';
import { decodeValidationReport } from '../../src/reportProtocol.mjs';
import { allToAllFireflies } from '../fixtures/relationshipArrayModels.mjs';

const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');
const record = process.argv.includes('--record');
const expectedPath = new URL('./expected/crossChunkReports.json', import.meta.url);

function execute(args) {
    return new Promise((resolve, reject) => {
        const child = spawn(executable, args, { stdio: ['ignore', 'ignore', 'pipe'] });
        let diagnostics = '';
        child.stderr.on('data', (chunk) => { diagnostics += chunk; });
        child.once('error', reject);
        child.once('exit', (code) => resolve({ code, diagnostics }));
    });
}

const state = (id, symbol, extra = {}) => ({ id, name: symbol, symbol, initialValue: 1, unit: '', ...extra });
const node = (id, name, states, extra = {}) => ({ id, name, position: [0, 0, 0], numerics: { integration: 'explicit', substepsPerGlobalStep: 1 }, states, sourceTerms: [], ...extra });
// A relationship k·(a − b) from a source state to a target state, its bindings naming both.
const edge = (id, name, [sourceNode, sourceState], [targetNode, targetState], extra = {}) => ({
    id,
    name,
    source: { nodeId: sourceNode, stateId: sourceState },
    target: { nodeId: targetNode, stateId: targetState },
    directionality: 'directed',
    equation: 'k * (a - b)',
    equationModel: {
        latex: 'k \\cdot (a - b)',
        mathJson: ['Multiply', 'k', ['Add', 'a', ['Negate', 'b']]],
        bindings: [
            { kind: 'parameter', parameterId: id * 10 + 1, symbol: 'k' },
            { kind: 'state', nodeId: sourceNode, stateId: sourceState, symbol: 'a' },
            { kind: 'state', nodeId: targetNode, stateId: targetState, symbol: 'b' }
        ],
        output: { role: 'target', stateId: targetState }
    },
    parameters: [{ id: id * 10 + 1, name: 'Conductance', symbol: 'k', value: 0.1, unit: '', mode: 'constant' }],
    ...extra
});
const model = (nodes, edges, extra = {}) => ({
    format: 'konjugate',
    version: 1,
    activeRunConfigurationId: 900,
    runConfigurations: [{ id: 900, name: 'Default', targetTime: 1, globalTimeStep: 0.1, outputInterval: 0.1 }],
    sharedParameters: [],
    nodes,
    edges,
    ...extra
});

const fixtures = {
    // Node 1 twice, in two node chunks: relationships reach the states of both, one by a reset; the last node's name and program are its.
    duplicateNodeIdAcrossChunks: model(
        [
            node(1, 'Tank A', [state(11, 'level')]),
            node(2, 'Tank B', [state(21, 'level')]),
            node(1, 'Tank A again', [state(12, 'volume')], { implementation: { kind: 'cpp', source: '' } }),
            node(3, 'Tank C', [state(31, 'level')])
        ],
        [
            edge(40, 'From the first', [1, 11], [2, 21]),
            edge(41, 'From the second', [1, 12], [2, 21]),
            edge(42, 'Into the first', [3, 31], [1, 11], {
                resets: [{ id: 421, stateId: 11, end: 'target', when: { latex: 'a > 2', mathJson: ['Greater', 'a', 2] }, value: { latex: '0', mathJson: 0 }, bindings: [] }]
            })
        ]
    ),
    // A relationship whose id is a node's in an earlier chunk, a state whose id is a shared parameter's, a parameter whose id is a later
    // node's, and a relationship reusing an earlier relationship's id.
    idsReusedAcrossChunks: model(
        [
            node(1, 'Tank A', [state(11, 'level')]),
            node(2, 'Tank B', [state(80, 'level')]),
            node(3, 'Tank C', [state(31, 'level')])
        ],
        [
            edge(2, 'Reuses node 2', [1, 11], [3, 31]),
            edge(44, 'Its parameter reuses node 3', [3, 31], [1, 11], {
                parameters: [{ id: 3, name: 'Conductance', symbol: 'k', value: 0.1, unit: '', mode: 'constant' }]
            }),
            edge(44, 'Reuses relationship 44', [1, 11], [3, 31])
        ],
        { sharedParameters: [{ id: 80, name: 'Ambient', symbol: 'ambient', value: 20, unit: '', mode: 'constant' }] }
    ),
    // Relationships to nodes in later chunks, one gone, one disabled; a node's program reading a state of a node in a later chunk that is
    // disabled, and one no node has.
    referencesToLaterChunks: model(
        [
            node(1, 'Reader', [state(11, 'level')], {
                implementation: {
                    kind: 'cpp',
                    source: '',
                    bindings: [
                        { kind: 'state', stateId: 51, symbol: 'far' },
                        { kind: 'state', stateId: 999, symbol: 'gone' }
                    ],
                    outputs: [{ key: 'level', stateId: 11 }]
                }
            }),
            node(2, 'Tank B', [state(21, 'level')]),
            node(5, 'Off', [state(51, 'level')], { enabled: false }),
            node(6, 'Last', [state(61, 'level')])
        ],
        [
            edge(40, 'To the last', [2, 21], [6, 61]),
            edge(41, 'To the disabled', [2, 21], [5, 51]),
            edge(42, 'To nowhere', [2, 21], [9999, 99]),
            edge(43, 'A state the last does not have', [6, 62], [2, 21])
        ]
    ),
    // Two relationships on one stateless node, then a third once a relationship's state check has looked it up; and a stateless node whose
    // own part names a state, before relationships reach it.
    statelessNodes: model(
        [
            node(1, 'Tank A', [state(11, 'level')]),
            node(3, 'Empty', []),
            node(4, 'Empty with a part', [], {
                sourceTerms: [{
                    id: 45,
                    state: 'level',
                    expression: '1',
                    expressionModel: { latex: '1', mathJson: 1, output: { stateId: 46 }, bindings: [] },
                    parameters: []
                }]
            })
        ],
        [
            edge(50, 'First on empty', [1, 11], [3, 0]),
            edge(51, 'Second on empty', [3, 0], [1, 11]),
            edge(52, 'Third on empty', [1, 11], [3, 0]),
            edge(53, 'On the empty with a part', [1, 11], [4, 0]),
            edge(54, 'And again', [4, 0], [1, 11])
        ].map((relationship) => {
            for (const end of ['source', 'target']) if (!relationship[end].stateId) delete relationship[end].stateId;
            return relationship;
        })
    ),
    // States with an invalid and duplicated symbol, an invalid kind and an invalid absolute tolerance, in the order today's engine says them;
    // and a node id repeated in another chunk with the same symbols.
    duplicateSymbols: model(
        [
            node(1, 'Tank A', [
                state(11, 'Level'),
                state(12, 'Level', { kind: 'sometimes', numerics: { absoluteTolerance: '-1' } }),
                state(13, 'level'),
                state(14, 'level', { tuning: { minimum: 2, maximum: 1 } })
            ]),
            node(2, 'Tank B', [state(21, 'level')]),
            node(1, 'Tank A again', [state(15, 'level')], { enabled: false }),
            node(1, 'Tank A third', [state(16, 'level')])
        ],
        [edge(40, 'Transfer', [1, 13], [2, 21])]
    ),
    // A disabled node without a states field at all, in a later chunk than the nodes compiled before it: valid, as before chunks, and its
    // run refused as before, when the plan is compiled.
    nodeWithoutStatesField: model(
        [node(1, 'Tank A', [state(11, 'level')]), node(2, 'Tank B', [state(21, 'level')]), (({ states: unusedStates, ...rest }) => rest)(node(3, 'Bare', [], { enabled: false }))],
        [edge(40, 'Transfer', [1, 11], [2, 21])]
    )
};

// Arrays in their own chunk, their members reaching nodes in several chunks.
const fireflies = (count = 4) => packRelationshipArrays(allToAllFireflies(count, 1).arrayed);
const definitionOf = (document) => document.relationshipArrays[0].definition;
{
    // A shared parameter the definition reads that no model has, and one firefly without the state the members name.
    const document = fireflies();
    definitionOf(document).parameters[0].sharedParameterId = 777;
    fixtures.arrayReadsMissingSharedParameter = document;
}
{
    // A node id repeated in a later chunk, with a state the members name, so members reach states of both.
    const document = fireflies();
    const [first] = document.nodes;
    document.nodes.push({ ...structuredClone(first), name: 'Firefly again', states: first.states.map((entry) => ({ ...entry, id: entry.id + 500 })) });
    fixtures.arrayOverDuplicateNode = document;
}
{
    // A member's id is a node's, and a stateless node among the array's.
    const document = fireflies();
    document.relationshipArrays[0].memberIds = { ...document.relationshipArrays[0].memberIds, first: document.nodes[1].id };
    fixtures.arrayMemberIdIsANode = document;
}
{
    const document = fireflies();
    document.nodes[2].states = [];
    fixtures.arrayOverStatelessNode = document;
}
{
    // The members' resets naming their state by symbol, over a node with two states of that symbol in another chunk.
    const document = fireflies();
    definitionOf(document).resets.forEach((reset) => { delete reset.stateId; });
    document.nodes[3].states.push({ ...document.nodes[3].states[0], id: document.nodes[3].id + 9, name: 'Shadow' });
    fixtures.arrayOverDuplicateSymbol = document;
}

const forms = {
    form1: (content) => encodeProjectFile(content),
    form2: (content) => encodeProjectFile(content, { formLimits: { indented: 80, compact: 100000000 } }),
    form3: (content) => encodeProjectFile(content, { formLimits: { indented: 80, compact: 80, chunkBytes: 256, chunkSize: 1 } }),
    protocolChunked: (content) => encodeEngineInput(content, { formLimits: { indented: 80, compact: 80, chunkBytes: 256, chunkSize: 1 } })
};

const directory = await mkdtemp(join(tmpdir(), 'konjugateCrossChunk-'));
try {
    const expected = record ? {} : JSON.parse(await readFile(expectedPath, 'utf8'));
    let compared = 0;
    for (const [name, content] of Object.entries(fixtures)) {
        for (const [form, encode] of Object.entries(forms)) {
            if (record && form !== 'form1') continue;
            const path = join(directory, `${name}-${form}.kjt`);
            const encoded = await encode(JSON.parse(JSON.stringify(content)));
            if (form === 'form3' || form === 'protocolChunked') {
                const header = JSON.parse(encoded.subarray(10, 10 + encoded.readUInt32BE(6)).toString('utf8'));
                const kinds = header.modelChunks.map((chunk) => chunk.kind);
                assert.ok(kinds.filter((kind) => kind === 'nodes').length >= 3, `${name}: ${form} must hold its nodes in several chunks`);
            }
            await writeFile(path, encoded);
            const { code, diagnostics } = await execute(['validate', path, '--report', `${path}.report`]);
            const report = await readFile(`${path}.report`);
            const decoded = decodeValidationReport(report);
            assert.equal(decoded.valid, name === 'nodeWithoutStatesField', `${name} (${form}): ${decoded.valid ? 'valid' : 'invalid'}`);
            // Run too: refused, as the model is invalid or its plan cannot be made, in the same words.
            await writeFile(`${path}.run.json`, JSON.stringify({ targetTime: 1, globalTimeStep: 0.1, outputInterval: 0.1 }));
            const ran = await execute(['run', path, '--configuration', `${path}.run.json`, '--output', `${path}.kjr`]);
            if (record) {
                expected[name] = {
                    code, report: report.toString('base64'), issues: decoded.issues.map((issue) => `${issue.code} ${issue.location?.kind ?? ''} ${issue.location?.entityId ?? ''}`),
                    run: { code: ran.code, diagnostics: ran.diagnostics }
                };
                continue;
            }
            assert.deepEqual({ code: ran.code, diagnostics: ran.diagnostics }, expected[name].run, `${name} (${form}): the run is not refused as recorded`);
            assert.ok(expected[name], `${name}: no recorded report`);
            assert.equal(code, expected[name].code, `${name} (${form}): exit code ${code}, recorded ${expected[name].code}: ${diagnostics}`);
            const recorded = Buffer.from(expected[name].report, 'base64');
            if (!report.equals(recorded)) {
                assert.deepEqual(decoded, decodeValidationReport(recorded), `${name} (${form}): the report is not the one recorded from the engine before chunks`);
                assert.fail(`${name} (${form}): the report's bytes are not the recorded ones`);
            }
            compared += 1;
        }
    }
    if (record) {
        await writeFile(expectedPath, `${JSON.stringify(expected, null, 4)}\n`);
        console.log(`Recorded ${Object.keys(expected).length} reports.`);
    } else {
        console.log(`✓ ${compared} reports of ${Object.keys(fixtures).length} invalid models across chunks, every form, byte for byte the recorded ones`);
    }
} finally {
    await rm(directory, { recursive: true, force: true });
}
