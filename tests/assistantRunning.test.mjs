/* Copyright © 2026 Zenin Easa Panthakkalakath */

// How the model runs, through the assistant (docs/proposals/assistantDriftCheck.md, stage 4): the active run configuration's step, output
// interval, method, steps, tolerances, Jacobian and length, as the Run dialog saves them (withIntegrationMethod); a node's own integration,
// a state's own tolerance and a shared parameter's schedule, as their cards set them; and the scenarios tried in the live twin's sandbox,
// read and not made. What the model is told of a refusal is English whatever language the app is in.

import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { applyAssistantProposal, summarizeDocumentForAssistant } from '../src/assistantOperations.mjs';
import { loadCatalog, localizedMessage, setLanguage } from '../src/i18n.mjs';
import { integrationMethods, withIntegrationMethod } from '../src/integrationMethods.mjs';
import { nodeFromDocument, nodeToDocument } from '../src/modelCodec.mjs';
import { decodeProjectBundle, encodeProjectFile } from '../src/projectFile.mjs';
import { modelFingerprint } from '../src/scenarios.mjs';

const apply = (document, operations, options) => applyAssistantProposal(document, { proposalVersion: 1, operations }, options);
const refused = (document, operations, pattern) => assert.throws(() => apply(document, operations), (error) => error.name === 'AssistantProposalError' && pattern.test(error.message));

// A mass on a spring, its speed and position a Rate each, and a shared stiffness.
const spring = () => apply({ format: 'konjugate', version: 1, metadata: { units: 'SI' }, nodes: [], edges: [] }, [
    { kind: 'addNode', ref: 'mass', name: 'Mass', position: [0, 0, 0] },
    { kind: 'addState', ref: 'x', nodeRef: 'mass', name: 'Position', symbol: 'x', initialValue: 1, unit: 'm' },
    { kind: 'addState', ref: 'v', nodeRef: 'mass', name: 'Speed', symbol: 'v', initialValue: 0, unit: 'm/s' },
    { kind: 'addSharedParameter', ref: 'k', name: 'Stiffness', symbol: 'k', value: 4, unit: 'N/m' },
    { kind: 'addSourceTerm', ref: 'move', nodeRef: 'mass', outputStateRef: 'x', latex: '\\mathrm{v}' },
    { kind: 'addSourceTerm', ref: 'pull', nodeRef: 'mass', outputStateRef: 'v', latex: '-\\mathrm{k}\\cdot\\mathrm{x}', parameters: [{ name: 'Stiffness', symbol: 'k', value: 4, sharedParameterRef: 'k' }] }
]).document;
const mass = (document) => document.nodes[0];

test('the run settings change as the Run dialog saves them, and a model with none is given the app\'s default first', () => {
    const document = spring();
    assert.deepEqual(summarizeDocumentForAssistant(document).run, { globalTimeStep: 0.01, outputInterval: 0.1, method: 'nodeByNode' });
    const { document: rk, changes } = apply(document, [{ kind: 'updateRun', method: 'rungeKutta4', stepsPerGlobalStep: 4, globalTimeStep: 0.001, targetTime: 30 }]);
    const [configuration] = rk.runConfigurations;
    assert.equal(rk.activeRunConfigurationId, configuration.id);
    assert.deepEqual(configuration, { ...withIntegrationMethod({ id: configuration.id, name: 'Default', globalTimeStep: 0.001, outputInterval: 0.1 }, 'rungeKutta4', 4), targetTime: 30 });
    assert.equal(changes[0].label, 'Change the run settings “Default”');
    assert.deepEqual(summarizeDocumentForAssistant(rk).run, { globalTimeStep: 0.001, outputInterval: 0.1, method: 'rungeKutta4', stepsPerGlobalStep: 4, targetTime: 30 });
    // Another method keeps what goes with it: Stiff takes no steps, its tolerances and Jacobian only when they are not the defaults.
    const stiff = apply(rk, [{ kind: 'updateRun', method: 'rodas5p', tolerance: { relative: 1e-8 }, jacobian: 'check' }]).document.runConfigurations[0];
    assert.deepEqual([stiff.method, stiff.stepsPerGlobalStep, stiff.tolerance, stiff.jacobian], ['rodas5p', undefined, { relative: 1e-8 }, 'check']);
    const back = apply(rk, [{ kind: 'updateRun', method: 'nodeByNode', targetTime: null }]).document.runConfigurations[0];
    assert.deepEqual(Object.keys(back).sort(), ['globalTimeStep', 'id', 'name', 'outputInterval']);
    // The model's own configuration is the one changed; its execution settings are kept.
    const kept = structuredClone(document);
    kept.runConfigurations = [{ id: 50, name: 'Long', globalTimeStep: 0.1, outputInterval: 1, execution: { backend: 'serial' } }, { id: 51, name: 'Short', globalTimeStep: 0.01, outputInterval: 0.1 }];
    kept.activeRunConfigurationId = 51;
    const changed = apply(kept, [{ kind: 'updateRun', outputInterval: 0.5 }]).document;
    assert.deepEqual(changed.runConfigurations.map((item) => item.outputInterval), [1, 0.5]);
    assert.deepEqual(changed.runConfigurations[0], kept.runConfigurations[0]);
});

test('run settings the engine would refuse are refused, with why', () => {
    const document = spring();
    refused(document, [{ kind: 'updateRun', outputInterval: 0.015 }], /whole number of global time steps/);
    refused(document, [{ kind: 'updateRun', globalTimeStep: 0.5 }], /whole number of global time steps/);
    refused(document, [{ kind: 'updateRun', method: 'euler' }], /method must be one of nodeByNode, rungeKutta4/);
    refused(document, [{ kind: 'updateRun', stepsPerGlobalStep: 2 }], /does not apply to the method nodeByNode/);
    refused(document, [{ kind: 'updateRun', method: 'tsit5', jacobian: 'check' }], /jacobian does not apply to the method tsit5/);
    refused(document, [{ kind: 'updateRun', method: 'rungeKutta4', tolerance: { relative: 1e-8 } }], /tolerance does not apply/);
    refused(document, [{ kind: 'updateRun', method: 'tsit5', tolerance: { relative: 2 } }], /run settings cannot be kept/);
    refused(document, [{ kind: 'updateRun', method: 'rungeKutta4', stepsPerGlobalStep: 20000 }], /run settings cannot be kept/);
    refused(document, [{ kind: 'updateRun', targetTime: 0.001 }], /shorter than one global time step/);
    refused(document, [{ kind: 'updateRun', globalTimeStep: -1 }], /above 0/);
    const set = apply(document, [{ kind: 'updateRun', targetTime: 10 }]).document;
    refused(set, [{ kind: 'updateRun', targetTime: 10 }], /must change at least one field/);
    // The schema offers exactly the app's methods.
    return readFile(new URL('../schemas/assistantOperations.schema.json', import.meta.url), 'utf8').then((text) => {
        assert.deepEqual(JSON.parse(text).$defs.updateRun.properties.method.enum.toSorted(), integrationMethods.map((method) => method.id).toSorted());
    });
});

test('a node\'s integration and a state\'s own tolerance are set and taken off as the Numerics tab does, and the codec keeps them', () => {
    const document = spring();
    const semi = apply(document, [{ kind: 'updateNode', nodeRef: mass(document).id, integration: 'semiImplicit' }]).document;
    assert.equal(mass(semi).numerics.integration, 'semiImplicit');
    assert.equal(summarizeDocumentForAssistant(semi).nodes[0].integration, 'semiImplicit');
    const explicit = apply(semi, [{ kind: 'updateNode', nodeRef: mass(document).id, integration: 'explicit' }]).document;
    assert.equal(mass(explicit).numerics.integration, undefined);
    refused(document, [{ kind: 'updateNode', nodeRef: mass(document).id, integration: 'leapfrog' }], /explicit, semiImplicit or verlet/);
    // Explicit on a node that says nothing is no change, whether or not it keeps numerics.
    const bare = structuredClone(document);
    delete mass(bare).numerics;
    refused(bare, [{ kind: 'updateNode', nodeRef: mass(document).id, integration: 'explicit' }], /must change at least one field/);
    const programmed = structuredClone(document);
    mass(programmed).implementation = { kind: 'cpp', providerApiVersion: 2, source: '', bindings: [], outputs: [] };
    refused(programmed, [{ kind: 'updateNode', nodeRef: mass(document).id, integration: 'verlet' }], /program of its own/);
    const x = mass(document).states[0].id;
    const tolerant = apply(semi, [{ kind: 'updateState', stateRef: x, absoluteTolerance: 1e-12 }]).document;
    assert.deepEqual(mass(tolerant).states[0].numerics, { absoluteTolerance: 1e-12 });
    assert.equal(summarizeDocumentForAssistant(tolerant).nodes[0].states[0].absoluteTolerance, 1e-12);
    const off = apply(tolerant, [{ kind: 'updateState', stateRef: x, absoluteTolerance: null }]);
    assert.equal(mass(off.document).states[0].numerics, undefined);
    assert.ok(off.changes[0].fields.some((field) => field.field === 'numerics'));
    refused(document, [{ kind: 'updateState', stateRef: x, absoluteTolerance: 0 }], /above 0/);
    const context = {
        geometryFromDocument: (mesh) => ({ mesh }), serializeGeometry: (geometry) => geometry.mesh, stateValueText: (value) => ({ text: String(value), exact: true }),
        transformOf: (definition) => ({ position: definition.position, rotation: definition.rotation, scale: definition.scale }), newId: () => 9999,
        sourceTermExpressionModel: (definition, term) => term.expressionModel ?? { latex: term.expression }, relationshipEquationModel: (definition) => definition.equationModel
    };
    const again = nodeToDocument(nodeFromDocument(mass(tolerant), context), context);
    assert.equal(again.numerics.integration, 'semiImplicit');
    assert.deepEqual(again.states[0].numerics, { absoluteTolerance: 1e-12 });
});

test('a shared parameter follows a schedule, made or taken off as its card does; only a shared one has one', async () => {
    const document = spring();
    const shared = document.sharedParameters[0];
    shared.tuning = { minimum: 1, maximum: 10 };
    const scheduled = apply(document, [{ kind: 'updateParameter', parameterRef: shared.id, schedule: { interpolation: 'hold', samples: [[0, 4], [5, 6]] } }]);
    const [parameter] = scheduled.document.sharedParameters;
    assert.deepEqual(parameter.schedule, { interpolation: 'hold', samples: [[0, 4], [5, 6]] });
    assert.equal(parameter.tuning, undefined, 'A scheduled parameter is not a fitting target.');
    assert.ok(scheduled.changes[0].fields.some((field) => field.field === 'tuning'));
    const described = summarizeDocumentForAssistant(scheduled.document);
    assert.deepEqual(described.sharedParameters[0].schedule, parameter.schedule);
    assert.equal(described.nodes[0].sourceTerms[1].parameters[0].scheduled, true);
    const off = apply(scheduled.document, [{ kind: 'updateParameter', parameterRef: shared.id, schedule: null }]).document;
    assert.equal(off.sharedParameters[0].schedule, undefined);
    assert.equal(off.sharedParameters[0].value, 4);
    const added = apply(document, [{ kind: 'addSharedParameter', ref: 'f', name: 'Force', symbol: 'force', value: 0, schedule: { interpolation: 'linear', samples: [[0, 0], [1, 2]] } }]).document;
    assert.equal(added.sharedParameters[1].schedule.interpolation, 'linear');
    const own = mass(document).sourceTerms[1].parameters[0].id;
    refused(document, [{ kind: 'updateParameter', parameterRef: own, schedule: { interpolation: 'hold', samples: [[0, 1]] } }], /Only a shared parameter follows a schedule/);
    refused(document, [{ kind: 'updateParameter', parameterRef: shared.id, schedule: { interpolation: 'hold', samples: [[5, 1], [2, 3]] } }], /schedule cannot be kept/);
    // Long schedules are described in part.
    const long = apply(document, [{ kind: 'updateParameter', parameterRef: shared.id, schedule: { interpolation: 'linear', samples: Array.from({ length: 100 }, (_, index) => [index, index]) } }]).document;
    assert.deepEqual(summarizeDocumentForAssistant(long).sharedParameters[0].schedule, { interpolation: 'linear', count: 100, first: Array.from({ length: 10 }, (_, index) => [index, index]), last: [99, 99] });
    const text = `${JSON.stringify(long, null, 4)}\n`;
    assert.deepEqual(JSON.parse((await decodeProjectBundle(await encodeProjectFile(text))).content), JSON.parse(text));
});

test('scenarios tried in the live twin are read, with whether the model has changed since; no operation makes one', () => {
    const document = spring();
    document.scenarios = [
        { id: 70, name: 'Stiffer', createdAt: '2026-12-19T10:00:00.000Z', logFileName: 'log.csv', startedAt: 10, ranFor: 20, settings: { window: 5, stride: 1, horizon: 10 },
            tried: [{ time: 12, signal: 'k', value: 8 }], modelFingerprint: modelFingerprint(document) }
    ];
    assert.deepEqual(summarizeDocumentForAssistant(document).scenarios, [{ name: 'Stiffer', startedAt: 10, ranFor: 20, tried: [{ time: 12, signal: 'k', value: 8 }] }]);
    const changed = apply(document, [{ kind: 'updateParameter', parameterRef: document.sharedParameters[0].id, value: 8 }]).document;
    assert.equal(summarizeDocumentForAssistant(changed).scenarios[0].modelChangedSince, true);
    assert.deepEqual(changed.scenarios, document.scenarios);
    // The host's own fingerprint, of the document as it keeps the scenarios, is the one compared.
    assert.equal(summarizeDocumentForAssistant(changed, { modelFingerprint: modelFingerprint(document) }).scenarios[0].modelChangedSince, undefined);
});

test('what the model is told of a refusal is English in any language, and the person reads it in theirs', async () => {
    try {
        setLanguage('de', (await loadCatalog('de')).messages);
        const document = spring();
        let caught;
        try {
            apply(document, [{ kind: 'updateParameter', parameterRef: document.sharedParameters[0].id, schedule: { interpolation: 'hold', samples: [[5, 1], [2, 3]] } }]);
        } catch (error) {
            caught = error;
        }
        assert.match(caught.message, /^Operation 1: The schedule cannot be kept: .*increase/i);
        assert.notEqual(localizedMessage(caught), caught.message);
        try {
            apply(document, [{ kind: 'updateRun', method: 'tsit5', tolerance: { relative: 2 } }]);
        } catch (error) {
            caught = error;
        }
        assert.match(caught.message, /^Operation 1: The run settings cannot be kept: [A-Z][a-z]/);
    } finally {
        setLanguage('en');
    }
});
