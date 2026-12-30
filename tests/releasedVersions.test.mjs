/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Released versions refuse by name, one of the standing checks (docs/standingChecks.md): for every name this version may write in a file's
// `requires` (src/projectRequirements.mjs), what each kept release does with a file that needs it, said below and proved against the
// release's own code (tests/fixtures/olderVersions/<tag>/readers):
//   - refusedAtOpen: its app refuses the file when it is opened, naming the feature (the sentinel relationship, docs/proposals/largerProjects.md);
//   - refusedAtRun: its app opens the file and keeps `requires` at its next save; its engine refuses every run, naming the feature;
//   - refusedByContainer: its app refuses the file when it is opened, by the container's version number, not by name;
//   - known: the release knows the feature;
//   - notRefused: the release opens and runs the file without the feature, which is said, with why, so that it is a choice made once.
// A name added to src/projectRequirements.mjs without a row here fails, so every new feature says how released versions meet it before it
// ships. v1.4.15 stands for 1.x, whose apps and engines read no `requires`; v2.3.5 for 2.x, the last release.

import assert from 'node:assert/strict';
import test from 'node:test';
import { algebraicStatesRequirement, algebraicStatesSentinelName } from '../src/algebraicStates.mjs';
import { encodeProjectFile } from '../src/projectFile.mjs';
import { chunkedModelRequirement, chunkedModelSentinelName } from '../src/projectFileForms.mjs';
import { knownProjectRequirements } from '../src/projectRequirements.mjs';
import { packRelationshipArrays, relationshipArraysRequirement, relationshipArraysSentinelName } from '../src/relationshipArrays.mjs';
import { fireflySynchronyProject } from '../scripts/generateFireflySynchronyExample.mjs';
import { allToAllFireflies } from './fixtures/relationshipArrayModels.mjs';
import { diodeClamp } from './engine/fixtures/algebraicModels.mjs';
import * as v1File from './fixtures/olderVersions/v1.4.15/readers/projectFile.mjs';
import { hydrateProjectDocument as openInV1 } from './fixtures/olderVersions/v1.4.15/readers/projectDocument.mjs';
import * as v2File from './fixtures/olderVersions/v2.3.5/readers/projectFile.mjs';
import { hydrateProjectDocument as openInV2 } from './fixtures/olderVersions/v2.3.5/readers/projectDocument.mjs';
import { checkRequiredFeatures as runInV2, savedRequires as savedInV2 } from './fixtures/olderVersions/v2.3.5/readers/requirements.mjs';

const oneX = '1.x reads no `requires`: its app drops the list at its next save and its engine runs the model without the feature.';

// Each name: how v1.4.15 and v2.3.5 meet a file that needs it, and why where it is not refused by name.
const released = {
    fmuStartValues: { 'v1.4.15': 'notRefused', 'v2.3.5': 'known', why: oneX },
    fmuAttachments: { 'v1.4.15': 'refusedByContainer', 'v2.3.5': 'known', why: 'Kept FMUs need container version 2, which 1.x refuses by its number.' },
    bindingTransforms: { 'v1.4.15': 'notRefused', 'v2.3.5': 'refusedAtRun', why: oneX },
    settlingNodePrograms: { 'v1.4.15': 'notRefused', 'v2.3.5': 'known', why: oneX },
    resets: { 'v1.4.15': 'notRefused', 'v2.3.5': 'refusedAtRun', why: oneX },
    resetCrossings: { 'v1.4.15': 'notRefused', 'v2.3.5': 'refusedAtRun', why: oneX },
    rootPortSignals: { 'v1.4.15': 'notRefused', 'v2.3.5': 'known', why: oneX },
    [relationshipArraysRequirement]: { 'v1.4.15': 'refusedAtOpen', 'v2.3.5': 'refusedAtOpen', sentinel: relationshipArraysSentinelName },
    [chunkedModelRequirement]: { 'v1.4.15': 'refusedAtOpen', 'v2.3.5': 'refusedAtOpen', sentinel: chunkedModelSentinelName },
    fittedParts: { 'v1.4.15': 'notRefused', 'v2.3.5': 'refusedAtRun', why: oneX },
    fmiModelExchange: { 'v1.4.15': 'notRefused', 'v2.3.5': 'refusedAtRun', why: '1.x reads no `requires`: its app drops the list at its next save, and runs an FMU that offers Co-Simulation as Co-Simulation whatever its node says (one offering only Model Exchange it refuses by name).' },
    [algebraicStatesRequirement]: { 'v1.4.15': 'refusedAtOpen', 'v2.3.5': 'refusedAtOpen', sentinel: algebraicStatesSentinelName },
    // A ring of settling Updates solved at once (numerics.settleRings "solve", docs/proposals/algebraicConstraints.md, Settled Updates solved by
    // Newton): 2.x keeps the name and its engine refuses the run; 1.x drops it and sweeps the ring, with the numbers sweeping gives.
    solvedSettlingRings: { 'v1.4.15': 'notRefused', 'v2.3.5': 'refusedAtRun', why: '1.x reads no `requires` and no `numerics.settleRings`: its app drops the list at its next save, and its engine sweeps the ring as it always did, with the numbers sweeping gives (or the ring not settled where sweeping never settles).' },
    equalityTolerance: { 'v1.4.15': 'notRefused', 'v2.3.5': 'refusedAtRun', why: '1.x reads no `requires`: its app drops the list at its next save, and its engine refuses an = or ≠ with a tolerance of its own as an operation it does not know.' }
};

// A small model that both releases open, needing `name` (and only it).
function needing(name) {
    const document = fireflySynchronyProject({ count: 2 });
    document.requires = [name];
    return document;
}

// The file this version writes for a model that needs `name`, as bytes: an array and a chunked model are written by their own writers.
async function fileNeeding(name) {
    if (name === relationshipArraysRequirement) return encodeProjectFile(`${JSON.stringify(packRelationshipArrays(allToAllFireflies(3, 1).arrayed), null, 4)}\n`);
    if (name === algebraicStatesRequirement) return encodeProjectFile(`${JSON.stringify(diodeClamp().document, null, 4)}\n`);
    if (name === chunkedModelRequirement) return encodeProjectFile(fireflySynchronyProject({ count: 4 }), { formLimits: { indented: 100, compact: 100, chunkBytes: 4096 } });
    const attachments = name === 'fmuAttachments' ? [{ kind: 'fmu', name: 'a'.repeat(64), buffer: Buffer.from('an FMU archive') }] : null;
    return encodeProjectFile(`${JSON.stringify(needing(name), null, 4)}\n`, { attachments });
}

const releases = {
    'v1.4.15': { file: v1File, open: openInV1, keepsRequires: false,
        refusedNaming: (message, name) => [`Edge “${name}” references a missing node.`, `Edge “${name}” references a missing source state.`].includes(message) },
    'v2.3.5': { file: v2File, open: openInV2, keepsRequires: true,
        refusedNaming: (message, name) => [`The relationship “${name}” references a missing node.`, `The relationship “${name}” references a missing state at its from end.`].includes(message) }
};

test('every name this version may require says how each kept release meets a file that needs it', () => {
    assert.deepEqual(Object.keys(released).sort(), [...knownProjectRequirements].sort(), 'Add a row to `released` for each name in src/projectRequirements.mjs, and only those.');
    for (const [name, row] of Object.entries(released)) {
        for (const tag of Object.keys(releases)) assert.ok(['refusedAtOpen', 'refusedAtRun', 'refusedByContainer', 'known', 'notRefused'].includes(row[tag]), `${name}, ${tag}: ${row[tag]}`);
        if (Object.keys(releases).some((tag) => row[tag] === 'notRefused' || row[tag] === 'refusedByContainer')) assert.ok(row.why, `${name}: say why a release does not refuse it by name.`);
    }
});

for (const [name, row] of Object.entries(released)) {
    for (const [tag, release] of Object.entries(releases)) {
        test(`${tag} meets a file needing ${name} as said: ${row[tag]}`, async () => {
            const bytes = await fileNeeding(name);
            if (row[tag] === 'refusedByContainer') {
                await assert.rejects(release.file.decodeProjectFile(bytes), { code: 'UNSUPPORTED_VERSION' });
                return;
            }
            const document = JSON.parse(await release.file.decodeProjectFile(bytes));
            if (row[tag] === 'refusedAtOpen') {
                assert.ok(row.sentinel, `${name}: a feature refused at open names itself by its sentinel.`);
                // Its sentinel relationship reads a node or a state that is not there: refused, naming the sentinel.
                assert.throws(() => release.open(document), (error) => release.refusedNaming(error.message, row.sentinel));
                return;
            }
            // Opened: the model loads.
            const model = release.open(structuredClone(document));
            assert.ok(model.nodes.length > 0, `${tag} opened nothing`);
            if (row[tag] === 'notRefused') {
                assert.equal(release.keepsRequires, false, `${tag} keeps requires: say how it refuses ${name} instead`);
                assert.equal(model.requires, undefined, `${tag} kept requires after all`);
                return;
            }
            // 2.x: the list kept as the file says it. A name the release knows it works out again from the model at its next save; one it
            // does not know it writes back as it was, and its engine refuses every run, naming it.
            assert.deepEqual(model.requires, document.requires);
            if (row[tag] === 'refusedAtRun') {
                const saved = { requires: savedInV2(model, document.nodes, document.component ?? null) };
                assert.ok(saved.requires.includes(name), `${tag} drops ${name} at its next save`);
                assert.throws(() => runInV2(saved), { code: 'requiresUnknownFeature', message: new RegExp(`"${name}"`) });
            } else if (!['fmuStartValues', 'fmuAttachments', 'rootPortSignals'].includes(name)) {
                // Known to its engine (the other three its app handles before the engine sees the model).
                assert.doesNotThrow(() => runInV2(document));
            }
        });
    }
}
