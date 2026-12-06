/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A relationship group whose definition has parameters (docs/edgeGroups.md): every member holds the group's parameters under the group's
// own ids, so one value and one live control reach them all. The engine is given the members with their groupId (stripEdgeGroups,
// src/edgeGroups.mjs) and takes such an id, repeated in members of the same group, for that one parameter: the model validates and runs,
// to the bit of the same model with a parameter of its own in every member. It used to be refused, every member's copy reported as a
// duplicate id. The same id in two relationships of no group, or of two groups, is still a duplicate.
//   node tests/engine/groupParameters.mjs <konjugateEngine>

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { decodeValidationReport } from '../../src/reportProtocol.mjs';
import { stripEdgeGroups } from '../../src/edgeGroups.mjs';
import { conductionGroup } from '../fixtures/relationshipArrayModels.mjs';

const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');

const directory = await mkdtemp(join(tmpdir(), 'konjugateGroupParameters-'));
const execute = (args) => new Promise((resolve, reject) => {
    const child = spawn(executable, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let diagnostics = '';
    child.stderr.on('data', (chunk) => { diagnostics += chunk; });
    child.once('error', reject);
    child.once('exit', (code) => resolve({ code, diagnostics }));
});
let files = 0;
async function validate(document) {
    const path = join(directory, `model${files++}.kjt`);
    await writeFile(path, await encodeProjectFile(JSON.stringify(document)));
    await execute(['validate', path, '--report', `${path}.report`]);
    return { path, report: decodeValidationReport(await readFile(`${path}.report`)) };
}
async function run(path, configuration) {
    await writeFile(`${path}.json`, JSON.stringify(configuration));
    const { code, diagnostics } = await execute(['run', path, '--configuration', `${path}.json`, '--output', `${path}.kjr`]);
    assert.equal(code, 0, diagnostics);
    return decodeResultFile(await readFile(`${path}.kjr`)).samples;
}

// Heat between five bodies, conducted at a rate the group's one parameter, conductance, gives.
function withConductance(document, { ownIds = false } = {}) {
    const parameter = { id: 700, name: 'Conductance', symbol: 'conductance', value: 0.3, unit: 'W/K', mode: 'constant' };
    document.edgeGroups[0].definition.parameters = [parameter];
    document.edges.forEach((edge, index) => {
        const own = { ...parameter, id: ownIds ? 5000 + index : parameter.id };
        edge.parameters = [own];
        edge.equation = edge.equation.replace('0.3', '\\mathrm{conductance}');
        edge.equationModel = {
            ...edge.equationModel, latex: edge.equation,
            bindings: [...edge.equationModel.bindings, { kind: 'parameter', parameterId: own.id, symbol: 'conductance' }],
            mathJson: JSON.parse(JSON.stringify(edge.equationModel.mathJson).replace('0.3', '"conductance"'))
        };
    });
    return document;
}

try {
    const shared = withConductance(conductionGroup().flat);
    const { path, report } = await validate(stripEdgeGroups(shared));
    assert.equal(report.valid, true, `A group with a parameter is refused: ${report.issues.map((issue) => `${issue.code} ${issue.message}`).join('; ')}`);
    // To the bit of the same model with a parameter of its own in every member.
    const own = withConductance(conductionGroup().flat, { ownIds: true });
    const separate = await validate(stripEdgeGroups(own));
    assert.equal(separate.report.valid, true);
    const configuration = { ...shared.runConfigurations[0], name: 'run' };
    const [a, b] = [await run(path, configuration), await run(separate.path, configuration)];
    assert.ok(a.length > 10);
    assert.deepEqual(a, b, 'The group\'s shared parameter does not give the numbers of a parameter in every member.');
    assert.ok(a.at(-1).states[0].value !== a[0].states[0].value, 'Nothing moved.');
    // The same id outside a group, or in two groups, is still a duplicate.
    for (const [name, change] of [
        ['relationships of no group', (edges) => edges.forEach((edge) => { delete edge.groupId; })],
        ['two groups', (edges) => { edges[1].groupId = 601; }]
    ]) {
        const document = stripEdgeGroups(withConductance(conductionGroup().flat));
        change(document.edges);
        const { report: refused } = await validate(document);
        assert.ok(refused.issues.some((issue) => issue.code === 'duplicateId'), `A parameter id repeated in ${name} is not refused.`);
    }
    console.log('✓ a relationship group\'s parameters: shared by its members, validated and run as one parameter in each; repeated elsewhere, a duplicate');
} finally {
    await rm(directory, { recursive: true, force: true });
}
