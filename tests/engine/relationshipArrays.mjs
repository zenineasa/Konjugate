/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A model with a relationship array runs exactly as the same model with the array expanded into ordinary relationships, bit for bit
// (docs/proposals/largerProjects.md, stage 1, recommendation 5): every sample's time and every state's value the same double, under
// Dormand–Prince with event location and under Euler node by node, for each model of tests/fixtures/relationshipArrayModels.mjs (pulses
// at crossings that add up as kicks, a sparse list of pairs, a pulse strength per member, detached members, pulses on a level, and a
// relationship group of equations). The array model is given to the engine as the app gives it (contentForEngine, src/components.mjs):
// the file as saved, its arrays packed; the expanded one as ordinary relationships. Both are validated as valid first. And the bundled
// Firefly Synchrony example stored as one array runs to the example's own bits.
// Given an engine from before arrays as well (one built from a commit before them: the released 2.x engines refuse the same way, their
// validation's missing-node check and checkRequiredFeatures being the same), that engine refuses the file and never runs it: as invalid,
// for the sentinel's missing node, and, given the file without its sentinel, by name when it compiles the run.
//   node tests/engine/relationshipArrays.mjs <konjugateEngine> [<engine from before arrays>]

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { decodeProjectBundle, encodeProjectFile } from '../../src/projectFile.mjs';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { decodeValidationReport } from '../../src/reportProtocol.mjs';
import { contentForEngine } from '../../src/components.mjs';
import { issueMessage } from '../../src/engineMessages.mjs';
import { expandRelationshipArrays, packRelationshipArrays, storeAsRelationshipArray } from '../../src/relationshipArrays.mjs';
import { allToAllFireflies, arrayModels } from '../fixtures/relationshipArrayModels.mjs';

const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');
const olderEngine = process.argv[3] ?? null;

function execute(args, engine = executable) {
    return new Promise((resolve, reject) => {
        const child = spawn(engine, args, { stdio: ['ignore', 'ignore', 'pipe'] });
        let diagnostics = '';
        child.stderr.on('data', (chunk) => { diagnostics += chunk; });
        child.once('error', reject);
        child.once('exit', (code) => resolve({ code, diagnostics }));
    });
}

const directory = await mkdtemp(join(tmpdir(), 'konjugateRelationshipArrays-'));
let files = 0;
async function engineFile(content) {
    const path = join(directory, `model${files++}.kjt`);
    await writeFile(path, await encodeProjectFile(contentForEngine(content)));
    return path;
}
async function validate(path) {
    const reportPath = `${path}.report`;
    const { code, diagnostics } = await execute(['validate', path, '--report', reportPath]);
    const report = decodeValidationReport(await readFile(reportPath));
    assert.ok(code === 0 && report.valid, `Not valid: ${diagnostics} ${report.issues.map((issue) => `${issue.code} ${JSON.stringify(issue.arguments ?? [])}`).join('; ')}`);
    return report;
}
async function run(path, configuration) {
    const configurationPath = `${path}.${configuration.name}.json`;
    const outputPath = `${path}.${configuration.name}.kjr`;
    await writeFile(configurationPath, JSON.stringify(configuration));
    const { code, diagnostics } = await execute(['run', path, '--configuration', configurationPath, '--output', outputPath]);
    assert.equal(code, 0, `The run must succeed: ${diagnostics}`);
    return decodeResultFile(await readFile(outputPath), { checkpoints: 'all' });
}

// Every sample's time and states as the bytes of their doubles, so -0 and 0, and every last bit, count.
function sampleDigest(result) {
    const hash = createHash('sha256');
    for (const sample of result.samples) {
        hash.update(new Uint8Array(new Float64Array([sample.time]).buffer));
        for (const state of sample.states) {
            hash.update(String(state.stateId));
            hash.update(new Uint8Array(new Float64Array([state.value]).buffer));
        }
    }
    return hash.digest('hex');
}

// Every checkpoint but its id, new at every run: its states, and the method's solver state, every switching function's latch and arming
// among it, unless the array's one-ended conditions share their functions node by node (recommendation 20, reported as the execution's
// evaluatedSwitchingFunctions), which keeps that state once per node: then all of the checkpoint but the solver state's bytes.
function checkpointsOf(result, sharing) {
    return (result.checkpoints ?? []).map(({ uuid: unusedId, solver, ...checkpoint }) => {
        if (!sharing) return { ...checkpoint, solver };
        const { state: unusedState, ...kind } = solver;
        return { ...checkpoint, solver: kind };
    });
}

// The result's header, every reset and event it lists with the reset and state it names, and the switching conditions it counts, but for
// the execution's timings and counts.
function headerOf(result) {
    const { samples: unusedSamples, checkpoints: unusedCheckpoints, execution: unusedExecution, ...header } = result;
    return header;
}

// An array's run against its expanded model's: the same bits in every sample, checkpoint and header. With `sharing`, the array's one-ended
// conditions must share their switching functions (fewer evaluated than the expanded model's).
function assertSameRun(fromArray, fromExpanded, label, { sharing = false } = {}) {
    const shared = fromArray.execution?.evaluatedSwitchingFunctions;
    assert.equal(fromExpanded.execution?.evaluatedSwitchingFunctions, undefined, `${label}: the expanded model shares a switching function`);
    if (sharing) assert.ok(shared < fromArray.integration.switchingConditions, `${label}: no switching function is shared (${shared} of ${fromArray.integration?.switchingConditions})`);
    assert.equal(fromArray.samples.length, fromExpanded.samples.length, `${label}: the sample counts differ`);
    assert.equal(sampleDigest(fromArray), sampleDigest(fromExpanded), `${label}: the samples are not the expanded model's, bit for bit`);
    assert.deepEqual(checkpointsOf(fromArray, shared !== undefined), checkpointsOf(fromExpanded, shared !== undefined), `${label}: the checkpoints differ`);
    assert.deepEqual(headerOf(fromArray), headerOf(fromExpanded), `${label}: the result headers differ`);
}

// A run continued from a checkpoint gives the uninterrupted run's samples from it on, bit for bit, wherever the expanded model's does (a
// continued Dormand–Prince run can count its time from the checkpoint a rounding off the uninterrupted run's, 1.63 for 1.6300000000000001,
// and land its steps there: as the expanded model does, which assertSameRun compares it with).
function assertContinues(resumed, uninterrupted, resumedExpanded, uninterruptedExpanded, checkpoint, label) {
    const after = (result) => ({ samples: result.samples.filter((sample) => sample.time > checkpoint.time) });
    assert.ok(after(resumed).samples.length > 0, `${label}: nothing was run after the checkpoint`);
    if (sampleDigest(after(resumedExpanded)) !== sampleDigest(after(uninterruptedExpanded))) return false;
    assert.equal(sampleDigest(after(resumed)), sampleDigest(after(uninterrupted)), `${label}: continued from its checkpoint, the run is not the uninterrupted one, bit for bit`);
    return true;
}

try {
    for (const { name, arrayed } of arrayModels()) {
        const file = `${JSON.stringify(packRelationshipArrays(arrayed), null, 4)}\n`;
        const expanded = `${JSON.stringify(expandRelationshipArrays(JSON.parse(file)), null, 4)}\n`;
        const arrayPath = await engineFile(file);
        const expandedPath = await engineFile(expanded);
        // Validated, the same: every issue, error or warning, in the same order and words.
        const arrayReport = await validate(arrayPath);
        const expandedReport = await validate(expandedPath);
        assert.deepEqual(arrayReport.issues, expandedReport.issues, `${name}: validation says otherwise of the array than of its expanded model`);
        const [configuration] = arrayed.runConfigurations;
        for (const method of [configuration, { ...configuration, name: 'Euler', method: undefined, tolerance: undefined }]) {
            const settings = { ...method, name: method.name.replace(/\W/g, '') };
            const fromArray = await run(arrayPath, settings);
            const fromExpanded = await run(expandedPath, settings);
            assert.ok(fromArray.samples.length > 10, `${name}: too few samples`);
            assertSameRun(fromArray, fromExpanded, `${name}, ${settings.name}`);
            assert.ok(fromArray.samples.at(-1).states.some((state) => state.value !== fromArray.samples[0].states.find((first) => first.stateId === state.stateId).value), `${name}: nothing moved`);
            if (fromArray.checkpoints?.length >= 3) {
                const mid = Math.floor(fromArray.checkpoints.length / 2);
                const contArray = await run(arrayPath, { ...settings, name: `${settings.name}Cont`, startCheckpoint: fromArray.checkpoints[mid] });
                const contExpanded = await run(expandedPath, { ...settings, name: `${settings.name}Cont`, startCheckpoint: fromExpanded.checkpoints[mid] });
                assertSameRun(contArray, contExpanded, `${name}, ${settings.name} continuation`);
                assertContinues(contArray, fromArray, contExpanded, fromExpanded, fromArray.checkpoints[mid], `${name}, ${settings.name}`);
            }
        }
        console.log(`✓ ${name}: the same bits as its expanded model`);
    }
    // The bundled Firefly Synchrony example, its 45 pulses stored as one array, runs its own configuration to the bits of the example as
    // it ships.
    const { content } = await decodeProjectBundle(await readFile(new URL('../../examples/papers/fireflySynchrony.kjt', import.meta.url)));
    const example = JSON.parse(content);
    const { document } = storeAsRelationshipArray(example, example.edges.map((edge) => edge.id), { id: 90000 });
    const packed = packRelationshipArrays(document);
    assert.equal(packed.edges.length, 1, 'Every pulse of the example is the array\'s.');
    const configuration = example.runConfigurations.find((entry) => entry.id === example.activeRunConfigurationId);
    const fromArray = await run(await engineFile(`${JSON.stringify(packed, null, 4)}\n`), { ...configuration, name: 'example' });
    const fromExample = await run(await engineFile(content), { ...configuration, name: 'example' });
    assertSameRun(fromArray, fromExample, 'the Firefly Synchrony example', { sharing: true });
    console.log(`✓ the Firefly Synchrony example as one array: the example's bits, ${fromExample.samples.length} samples, ${fromArray.execution.evaluatedSwitchingFunctions} switching functions evaluated for its ${fromArray.integration.switchingConditions}`);

    // Validation reads a member from its array alone only where that provably gives what validating its relationship would; every input
    // the review of stage 1b named, each validated as an array and expanded: the same report, issue for issue, in the same order and words.
    // Expanded array by array, so two arrays whose ids meet (which the app refuses at open) give the relationships they stand for.
    const expandEach = (document) => {
        const relationships = document.relationshipArrays.flatMap((array) => expandRelationshipArrays({ ...document, relationshipArrays: [array] }).edges);
        return { ...expandRelationshipArrays({ ...document, relationshipArrays: [] }), edges: relationships };
    };
    const sameReport = async (label, document) => {
        const reports = [];
        for (const content of [document, expandEach(document)]) {
            const path = join(directory, `report${files++}.kjt`);
            await writeFile(path, await encodeProjectFile(JSON.stringify(content)));
            await execute(['validate', path, '--report', `${path}.report`]);
            reports.push(decodeValidationReport(await readFile(`${path}.report`)));
        }
        assert.deepEqual(reports[0], reports[1], `${label}: validation says otherwise of the array than of its expanded model`);
        return reports[0];
    };
    const small = (count = 3) => packRelationshipArrays(allToAllFireflies(count, 1).arrayed);
    const definitionOf = (document) => document.relationshipArrays[0].definition;
    const cases = [];
    {
        // A group's members share its parameter's id.
        const document = small();
        document.relationshipArrays[0].definition = JSON.parse(JSON.stringify(definitionOf(document)).replaceAll('"member+1"', '500'));
        definitionOf(document).groupId = 900;
        cases.push(['a group\'s shared parameter', document, true]);
    }
    {
        // Two arrays whose ids meet.
        const document = small();
        document.relationshipArrays.push({ ...structuredClone(document.relationshipArrays[0]), id: 90005, memberIds: { first: 10010, step: 10 } });
        cases.push(['two arrays whose ids meet', document, false]);
    }
    {
        const document = small();
        definitionOf(document).resets[0].id = 'member+1';
        cases.push(['an offset twice in one definition', document, false]);
    }
    {
        const document = small();
        definitionOf(document).resets[0].id = 'abc';
        cases.push(['an id that is not one', document, false]);
    }
    {
        const document = small();
        definitionOf(document).resets[0].stateId = '101';
        cases.push(['a state named by its id, not by its end', document, false]);
    }
    {
        // Resets naming their state by symbol, and one firefly's x made an Update by a term that sets its value.
        const document = small();
        definitionOf(document).resets.forEach((reset) => { delete reset.stateId; });
        cases.push(['resets naming their state by symbol', structuredClone(document), true]);
        document.nodes[2].sourceTerms[0].setsValue = true;
        cases.push(['a reset into a state a term sets', document, false]);
    }
    {
        // An issue of the definition's, which every member reports in its own words, not the first member of a kind of ends alone. (Nodes
        // without the states a definition names make an array that cannot be read, refused as such above, with no expanded model.)
        const document = small(4);
        definitionOf(document).parameters[0].mode = 'sometimes';
        cases.push(['an issue every member has', document, false]);
    }
    {
        // A shared parameter whose id is made from the member's: only the first member's exists (the re-review's blocker 1).
        const document = small();
        document.sharedParameters.push({ id: 10001, name: 'g', symbol: 'g', value: 1, unit: '', mode: 'constant' });
        const [parameter] = definitionOf(document).parameters;
        parameter.sharedParameterId = 'member+1';
        parameter.id = 'member+4';
        definitionOf(document).resets.forEach((reset) => reset.bindings.forEach((binding) => { if (binding.kind === 'parameter') binding.parameterId = 'member+4'; }));
        cases.push(['a shared parameter id made from the member\'s', document, false]);
    }
    {
        // Two states of one symbol on every node, the second an Update, and resets naming their state by symbol (should-fix 3).
        const document = small();
        document.nodes.forEach((node) => node.states.push({ id: node.id + 9, name: 'Shadow', symbol: 'x', initialValue: 0, unit: '', kind: 'update' }));
        definitionOf(document).resets.forEach((reset) => { delete reset.stateId; });
        cases.push(['two states of one symbol', document, false]);
    }
    for (const [label, document, valid] of cases) {
        const report = await sameReport(label, document);
        assert.equal(report.valid, valid, `${label}: ${valid ? 'refused' : 'taken'} (${report.issues.map((issue) => issue.code).join(', ')})`);
    }
    console.log(`✓ validation reports the same of an array as of its expanded model, issue for issue, on ${cases.length} inputs the review named`);

    // An array with no member, before another: the second's members compile and run as theirs, every one (the re-review's blocker 2).
    {
        const document = small();
        const empty = structuredClone(document.relationshipArrays[0]);
        Object.assign(empty, { id: 90007, members: { pattern: 'pairs', pairs: [[100, 110]] }, memberIds: { first: 30000, step: 10 }, detached: [30000] });
        empty.definition.enabled = false;
        document.relationshipArrays.unshift(empty);
        await sameReport('an array with no member before another', document);
        const arrayPath = await engineFile(JSON.stringify(document));
        const expandedPath = await engineFile(JSON.stringify(expandEach(document)));
        const settings = { ...document.runConfigurations[0], name: 'afterEmpty' };
        const fromArray = await run(arrayPath, settings);
        assertSameRun(fromArray, await run(expandedPath, settings), 'an array after one with no member', { sharing: true });
        assert.ok(fromArray.integration.resets > 0, 'No pulse fired.');
        console.log('✓ an array after one with no member runs every member, as its relationships, bits included');
    }
    // A first id that is not a positive whole number: the array cannot be read, and validation says so, naming it.
    {
        const document = small();
        document.relationshipArrays[0].memberIds = { first: -1, step: 10 };
        const path = join(directory, `negative${files++}.kjt`);
        await writeFile(path, await encodeProjectFile(JSON.stringify(document)));
        assert.equal((await execute(['validate', path, '--report', `${path}.report`])).code, 2);
        const [issue] = decodeValidationReport(await readFile(`${path}.report`)).issues;
        assert.equal(issueMessage(issue), 'The relationship array "Pulses" cannot be read.');
    }

    // A member whose resets compile otherwise than the first's is compiled as its relationship: two members joining the same two fireflies
    // each way, each reset adding to its own end what the other end's named state holds (a kick that strips a different named state in each).
    {
        const document = small();
        const array = document.relationshipArrays[0];
        array.members = { pattern: 'orderedPairs', nodes: { list: [100, 110] } };
        const [reset] = array.definition.resets;
        reset.bindings.push({ kind: 'state', role: 'source', nodeId: '100', stateId: '101', symbol: 'a' }, { kind: 'state', role: 'target', nodeId: '110', stateId: '111', symbol: 'b' });
        reset.value = { latex: '\\mathrm{a} + \\mathrm{b}', mathJson: ['Add', 'a', 'b'] };
        await sameReport('a kick stripping another state in each member', document);
        const arrayPath = await engineFile(JSON.stringify(document));
        const expandedPath = await engineFile(JSON.stringify(expandRelationshipArrays(document)));
        const settings = { ...document.runConfigurations[0], name: 'unlike' };
        assertSameRun(await run(arrayPath, settings), await run(expandedPath, settings), 'an unlike member');
        // A reset with an id of its own, not the member's plus an offset, in a one-member array.
        const single = small();
        single.relationshipArrays[0].members = { pattern: 'pairs', pairs: [[100, 110]] };
        definitionOf(single).resets[0].id = 500;
        await sameReport('a reset id of its own', single);
        const singlePath = await engineFile(JSON.stringify(single));
        const singleExpanded = await engineFile(JSON.stringify(expandRelationshipArrays(single)));
        assertSameRun(await run(singlePath, settings), await run(singleExpanded, settings), 'a reset id of its own');
        console.log('✓ a member unlike the first, and a reset id of its own, run as their relationships, bits included');
    }

    // Equation arrays (recommendation 20): with one-ended and two-ended conditions, the one-ended sharing a switching function per node and
    // the two-ended per member; with a term reading the source alone, worked out once for every member sharing it; with one reading the
    // target alone, once in its node. Every method gives its expanded model's bits, continued from a checkpoint too.
    for (const variant of ['both ends', 'the source alone', 'the target alone']) {
        const cg = arrayModels().find((entry) => entry.name.includes('equation')).flat;
        const flat = structuredClone(cg);
        flat.edgeGroups = [];
        flat.edges.forEach((edge) => {
            delete edge.groupId;
            const s = edge.equationModel.bindings.find((binding) => binding.nodeId === edge.source.nodeId).symbol;
            const t = edge.equationModel.bindings.find((binding) => binding.nodeId === edge.target.nodeId).symbol;
            const [equation, mathJson] = variant === 'both ends'
                ? [`Which(${s} > 55, 0.1 * ${s}, 0) + Which(${s} > ${t}, 0.05, 0) + 0.02 * ${s}`,
                    ['Add', ['Which', ['Greater', s, '55'], ['Multiply', '0.1', s], 'True', '0'], ['Which', ['Greater', s, t], '0.05', 'True', '0'], ['Multiply', '0.02', s]]]
                : variant === 'the source alone'
                    ? [`Which(${s} > 55, 0.1 * ${s}, 0) + 0.02 * ${s}`, ['Add', ['Which', ['Greater', s, '55'], ['Multiply', '0.1', s], 'True', '0'], ['Multiply', '0.02', s]]]
                    : [`Which(${t} > 55, -0.1 * ${t}, 0) - 0.02 * ${t}`, ['Add', ['Which', ['Greater', t, '55'], ['Multiply', '-0.1', t], 'True', '0'], ['Multiply', '-0.02', t]]];
            edge.equation = equation;
            edge.equationModel.latex = equation;
            edge.equationModel.mathJson = mathJson;
        });
        const { document: arrayedEq } = storeAsRelationshipArray(flat, flat.edges.map((edge) => edge.id), { id: 90008 });
        const eqArrayPath = await engineFile(JSON.stringify(packRelationshipArrays(arrayedEq)));
        const eqExpandedPath = await engineFile(JSON.stringify(flat));
        const baseCfg = flat.runConfigurations[0];
        const counts = [];
        for (const method of ['dormandPrince54', 'rungeKutta4', 'rodas4', 'bdf', 'nodeByNode']) {
            const settings = { ...baseCfg, name: `eq_${method}`, method: method === 'nodeByNode' ? undefined : method, tolerance: method === 'nodeByNode' ? undefined : baseCfg.tolerance };
            const fromArray = await run(eqArrayPath, settings);
            const fromExpanded = await run(eqExpandedPath, settings);
            const label = `an equation array reading ${variant}, ${method}`;
            assertSameRun(fromArray, fromExpanded, label, { sharing: method !== 'nodeByNode' });
            const { evaluatedSwitchingFunctions, sharedArrayTerms, nodeSharedTerms } = fromArray.execution;
            if (variant === 'both ends' && method !== 'nodeByNode') assert.equal(evaluatedSwitchingFunctions, 25, `${label}: switching functions`);
            if (variant === 'the source alone') assert.ok(sharedArrayTerms > 0, `${label}: no term is shared across nodes`);
            if (variant === 'the target alone') assert.ok(nodeSharedTerms > 0 || sharedArrayTerms > 0, `${label}: no term is shared in its node`);
            counts.push(`${method} ${evaluatedSwitchingFunctions ?? '-'}/${fromArray.integration?.switchingConditions ?? '-'} functions, ${sharedArrayTerms ?? 0} shared + ${nodeSharedTerms ?? 0} in a node`);
            const mid = Math.floor(fromArray.checkpoints.length / 2);
            const contArray = await run(eqArrayPath, { ...settings, name: `${settings.name}Cont`, startCheckpoint: fromArray.checkpoints[mid] });
            const contExpanded = await run(eqExpandedPath, { ...settings, name: `${settings.name}Cont`, startCheckpoint: fromExpanded.checkpoints[mid] });
            assertSameRun(contArray, contExpanded, `${label}, continued`);
            assertContinues(contArray, fromArray, contExpanded, fromExpanded, fromArray.checkpoints[mid], label);
        }
        console.log(`✓ an equation array reading ${variant}: its expanded model's bits under every method, continued too (${counts.join('; ')})`);
    }

    // A kick that is not finite stops the run, naming the member whose kick it is, as the relationship it stands for would.
    const { arrayed: kicking } = allToAllFireflies(6, 1);
    kicking.edges.filter((edge) => edge.arrayId != null).forEach((edge) => {
        edge.resets.forEach((reset) => { reset.value = { latex: '\\mathrm{targetX} + \\mathrm{epsilon} \\cdot 10^{308}', mathJson: ['Add', 'targetX', ['Multiply', 'epsilon', 1e308]] }; });
        edge.parameters = [{ ...edge.parameters[0], value: 10 }];
        delete edge.parameters[0].sharedParameterId;
    });
    const failures = [];
    for (const content of [packRelationshipArrays(kicking), expandRelationshipArrays(packRelationshipArrays(kicking))]) {
        const path = await engineFile(JSON.stringify(content));
        await writeFile(`${path}.json`, JSON.stringify({ ...kicking.runConfigurations[0], name: 'kick' }));
        const { code, diagnostics } = await execute(['run', path, '--configuration', `${path}.json`, '--output', `${path}.kjr`]);
        failures.push({ code, diagnostics: diagnostics.trim() });
    }
    assert.notEqual(failures[0].code, 0, 'A kick that is not finite did not stop the run.');
    assert.deepEqual(failures[0], failures[1], 'The array\'s member is not named as the relationship it stands for is.');
    assert.match(failures[0].diagnostics, /Pulses \d–\d/, `It does not name a pulse: ${failures[0].diagnostics}`);
    console.log(`✓ a kick that is not finite stops the run naming the member, as its relationship would: ${failures[0].diagnostics.slice(0, 80)}`);

    // An array whose definition reads a state its members' nodes do not have cannot be read: validation says so, naming the array.
    const broken = structuredClone(packed);
    broken.relationshipArrays[0].definition.resets[0].stateId = 'target.y';
    const brokenPath = await engineFile(JSON.stringify(broken));
    const brokenReport = `${brokenPath}.report`;
    assert.equal((await execute(['validate', brokenPath, '--report', brokenReport])).code, 2);
    const [issue] = decodeValidationReport(await readFile(brokenReport)).issues;
    assert.equal(issue.code, 'modelCompileFailed');
    assert.equal(issueMessage(issue), 'The relationship array "Pulses" cannot be read.');
    console.log('✓ an array that cannot be read is refused by validation, named');

    // Validation checks a member whole once for each pair of ends like it, and only the ids of the others: a member whose id is a node's
    // (member 3 of ids 70, 80, … is 100, Firefly 1) is still refused as a duplicate.
    const clashing = structuredClone(packed);
    clashing.relationshipArrays[0].memberIds = { first: 70, step: 10 };
    const clashingPath = await engineFile(JSON.stringify(clashing));
    assert.equal((await execute(['validate', clashingPath, '--report', `${clashingPath}.report`])).code, 2);
    const clashes = decodeValidationReport(await readFile(`${clashingPath}.report`)).issues.filter((entry) => entry.code === 'duplicateId');
    assert.ok(clashes.some((entry) => entry.location.entityId === '100'), `The member whose id is a node's is not refused: ${JSON.stringify(clashes.map((entry) => entry.location))}`);
    console.log('✓ a member whose id is another\'s is refused, though only its ids are checked');

    if (olderEngine) {
        const path = await engineFile(`${JSON.stringify(packed, null, 4)}\n`);
        const reportPath = `${path}.older.report`;
        const validation = await execute(['validate', path, '--report', reportPath], olderEngine);
        const report = decodeValidationReport(await readFile(reportPath));
        assert.equal(validation.code, 2);
        assert.equal(report.valid, false, 'An engine from before arrays takes the file for valid.');
        assert.ok(report.issues.some((issue) => issue.code === 'edgeSourceMissing' && issue.location.entityId === String(packed.edges[0].id)), 'Its refusal is not the sentinel\'s.');
        const configurationPath = `${path}.older.json`;
        await writeFile(configurationPath, JSON.stringify({ ...configuration, name: 'older' }));
        const ran = await execute(['run', path, '--configuration', configurationPath, '--output', `${path}.older.kjr`], olderEngine);
        assert.notEqual(ran.code, 0, 'An engine from before arrays runs the file.');
        // Without its sentinel, it refuses the array by name when it compiles the run.
        const unguarded = join(directory, 'unguarded.kjt');
        await writeFile(unguarded, await encodeProjectFile(JSON.stringify({ ...packed, edges: [] })));
        const refused = await execute(['run', unguarded, '--configuration', configurationPath, '--output', `${unguarded}.older.kjr`], olderEngine);
        assert.notEqual(refused.code, 0);
        assert.match(refused.diagnostics, /relationshipArrays/, `It does not name the feature: ${refused.diagnostics}`);
        console.log('✓ an engine from before arrays refuses the file, as invalid for its sentinel, and by name without it');
    }
} finally {
    await rm(directory, { recursive: true, force: true });
}
console.log('Relationship arrays run as their expanded models, bit for bit.');
