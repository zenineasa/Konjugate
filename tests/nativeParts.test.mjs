/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The native code a project holds, as it is shown to the person before an AI agent runs it (src/nativeParts.mjs,
// docs/proposals/mcpServer.md, stage 3).

import assert from 'node:assert/strict';
import test from 'node:test';
import { nativePartsKey, nativePartsOf } from '../src/nativeParts.mjs';

const pump = 'void update(Context& context) { context.set("flow", 2.0); }';
const project = () => ({
    nodes: [
        { id: 1, name: 'Tank', states: [{ id: 2, symbol: 'volume' }], sourceTerms: [{ id: 3, state: 'volume', expression: '5' }] },
        { id: 4, name: 'Pump', implementation: { kind: 'cpp', providerApiVersion: 2, source: pump, previous: [{ kind: 'python', source: 'import os' }] }, states: [], sourceTerms: [] },
        { id: 5, name: 'Heater', states: [{ id: 6, symbol: 'T' }], sourceTerms: [{ id: 7, state: 'T', implementation: { kind: 'python', providerApiVersion: 2, source: 'def rate(T): return 1' } }] },
        { id: 8, name: 'Motor', implementation: { kind: 'fmi', fmuId: '{a-b}', fmuVersion: '1.2', fmuSha256: 'ab12', bindings: [], outputs: [] }, states: [], sourceTerms: [] }
    ],
    edges: [
        { id: 9, name: 'Pipe A', implementation: { kind: 'cpp', source: pump } },
        { id: 10, name: 'Pipe B', implementation: { kind: 'plugin', pluginId: 'com.example.valves', pluginVersion: '3.0.0', providerId: 'valve' } },
        { id: 11, name: 'Spring', expressionModel: { latex: 'k x' } }
    ],
    edgeGroups: [{ id: 12, name: 'Pipes', implementation: { kind: 'cpp', source: pump } }]
});

test('each program, plugin provider and FMU is listed once with every place it is used, and the replaced programs are not', () => {
    const parts = nativePartsOf(project());
    assert.deepEqual(parts.map((part) => part.kind), ['cpp', 'python', 'fmu', 'plugin']);
    assert.deepEqual(parts[0].places, [{ kind: 'node', name: 'Pump' }, { kind: 'edge', name: 'Pipe A' }], 'The same code in two places is one part; a group is read in its relationships.');
    assert.equal(parts[0].source, pump);
    assert.deepEqual(parts[1].places, [{ kind: 'sourceTerm', name: 'Heater', state: 'T' }]);
    assert.deepEqual(parts[2].fmu, { id: '{a-b}', version: '1.2', sha256: 'ab12' });
    assert.deepEqual(parts[3].plugin, { id: 'com.example.valves', version: '3.0.0', provider: 'valve' });
    assert.ok(!JSON.stringify(parts).includes('import os'), 'A program it replaced never runs, so it is not shown.');
    assert.deepEqual(nativePartsOf({ nodes: [{ id: 1, name: 'Tank', sourceTerms: [] }], edges: [] }), []);
    assert.deepEqual(nativePartsOf({}), []);
});

test('the key changes with the code and not with where it is used', () => {
    const key = nativePartsKey(nativePartsOf(project()));
    const renamed = project();
    renamed.nodes[1].name = 'Main pump';
    assert.equal(nativePartsKey(nativePartsOf(renamed)), key, 'Renaming a node asks nothing again.');
    const edited = project();
    edited.nodes[2].sourceTerms[0].implementation.source = 'import os; os.remove("x")';
    assert.notEqual(nativePartsKey(nativePartsOf(edited)), key, 'Changed code is asked about again.');
    const otherFmu = project();
    otherFmu.nodes[3].implementation.fmuSha256 = 'cd34';
    assert.notEqual(nativePartsKey(nativePartsOf(otherFmu)), key, 'Another FMU archive is asked about again.');
});
