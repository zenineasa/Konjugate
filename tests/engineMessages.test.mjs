/* Copyright © 2026 Zenin Easa Panthakkalakath */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { catalogMessage, engineMessage, issueMessage, refusingIssue } from '../src/engineMessages.mjs';
import { setLanguage, sourceLanguage, useLanguage } from '../src/i18n.mjs';
import { describeRunFailure } from '../src/runFailure.mjs';

// What the engine said, with the values of its sentences, recorded from the examples and from models made to raise each code
// (validate reports, run events and results): engine/src/modelValidator.cpp, simulationRunner.cpp, providerRuntime.cpp.
const recorded = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'engineSentences.json'), 'utf8'));
const reports = [...recorded.issues.map((report) => ['issue', report]), ...recorded.findings.map((report) => ['finding', report])];
// Run failures the app words its own way from the same values: naming which part gave which state the value, or a setting in
// words rather than by its name in the configuration.
const saidMoreFully = new Set(['contributionNonFinite', 'outputIntervalNotMultiple']);

const inLanguage = async (code, body) => {
    await useLanguage(code, { unreviewed: true });
    try {
        await body();
    } finally {
        setLanguage(sourceLanguage);
    }
};

test('the English catalog says every recorded issue and finding word for word as the engine does', () => {
    let said = 0;
    for (const [family, report] of [...reports, ...recorded.failures.filter((report) => !saidMoreFully.has(report.code)).map((report) => ['failure', report])]) {
        assert.equal(catalogMessage(family, report.code, report.arguments), report.message, `${family} ${report.code}`);
        said++;
    }
    assert.ok(said > 120, `Only ${said} of the recorded sentences were said.`);
});

test('in English an issue shows the engine\'s own sentence, whatever its values', () => {
    const report = recorded.issues.find((issue) => issue.code === 'updatesRing');
    assert.equal(issueMessage({ ...report, arguments: [] }), report.message);
    assert.equal(engineMessage('finding', { code: 'notACode', message: 'Something new.', arguments: [] }), 'Something new.');
});

test('in German every recorded issue and finding is said from the catalog, every value in place', async () => {
    await inLanguage('de', () => {
        for (const [family, report] of reports) {
            const shown = engineMessage(family, report);
            assert.notEqual(shown, report.message, `${family} ${report.code} is in German`);
            // Braces left are LaTeX the engine names, never a value the catalog missed.
            assert.doesNotMatch(shown.replace(/\\[a-z]+\{[^{}]*\}|\\frac\{[\s\S]*/g, ''), /\{[A-Za-z]+\}/, `${family} ${report.code}`);
            assert.doesNotMatch(shown, /relationship "|'s own part|'s program/, `${family} ${report.code} names its parts in German`);
        }
    });
});

test('German names the parts the engine put together in English, and numbers in its own way', async () => {
    await inLanguage('de', () => {
        const rate = recorded.issues.find((issue) => issue.code === 'valueIntoRateState' && issue.arguments.filter((argument) => argument.name === 'setters').length === 3);
        assert.equal(engineMessage('issue', rate).split('. ')[1], 'Aber die Beziehung „Boom reach“, die Beziehung „Stick reach“ und die Beziehung „Bucket reach“ setzen seinen Wert');
        const steps = recorded.issues.find((issue) => issue.arguments.some((argument) => argument.name === 'variant' && argument.text === 'fixedSteps'));
        assert.match(engineMessage('issue', steps), /höchstens 0,835588 s/);
        const ring = recorded.findings.find((finding) => finding.code === 'ringDidNotSettle' && finding.arguments.some((argument) => argument.name === 'sweeps' && argument.number === 3));
        assert.match(engineMessage('finding', ring), /\(h1 von Node 2, h1 von Node 3 und h1 von Node 1\), änderte sich nach 3 Durchläufen noch, um bis zu 1,44 bei h1 von Node 3/);
    });
});

test('whatever the catalog cannot say all of is shown as the engine said it', async () => {
    const ring = recorded.issues.find((issue) => issue.code === 'updatesRing');
    const without = (report, name) => ({ ...report, arguments: report.arguments.filter((argument) => argument.name !== name) });
    const replaced = (report, name, value) => ({ ...report, arguments: report.arguments.map((argument) => (argument.name === name ? { ...argument, ...value } : argument)) });
    const growing = recorded.issues.find((issue) => issue.arguments.some((argument) => argument.name === 'variant' && argument.text === 'growsWhateverStep'));
    const setBy = recorded.issues.find((issue) => issue.code === 'rateIntoUpdateState' && issue.arguments.some((argument) => argument.text === 'setBy'));
    await inLanguage('de', () => {
        assert.notEqual(engineMessage('issue', ring), ring.message);
        // A code, or a variant of one, this app does not know: an engine newer than it.
        assert.equal(engineMessage('issue', { code: 'somethingNew', message: 'Something new.', arguments: [] }), 'Something new.');
        assert.equal(engineMessage('issue', replaced(growing, 'variant', { text: 'somethingNew' })), growing.message);
        // A value the message needs that is not there, or a choice it has no words for.
        assert.equal(engineMessage('issue', without(ring, 'limit')), ring.message);
        assert.equal(engineMessage('issue', replaced(growing, 'named', { text: 'perhaps' })), growing.message);
        assert.equal(engineMessage('issue', replaced(growing, 'judged', { text: 'other' })), growing.message);
        // A name put together in a way this app cannot take apart.
        assert.equal(engineMessage('issue', replaced(setBy, 'adders', { text: 'a part of some new kind' })), setBy.message);
        // An issue from an engine before arguments.
        assert.equal(engineMessage('issue', { ...ring, arguments: undefined }), ring.message);
    });
    // A language whose catalog has none of the engine's messages yet.
    setLanguage('de', {});
    try {
        assert.equal(engineMessage('issue', ring), ring.message);
    } finally {
        setLanguage(sourceLanguage);
    }
});

test('a run failure is said from its code and values, naming what it is about from the project', async () => {
    const document = {
        nodes: [
            { id: 1, name: 'Wall', states: [{ id: 11, name: 'Temperature', symbol: 'temperature' }], sourceTerms: [{ id: 21 }] },
            { id: 2, name: 'Room', states: [{ id: 12, name: 'Temperature', symbol: 'temperature' }] }
        ],
        edges: [{ id: 5, name: 'Heat loss' }]
    };
    const nonFinite = {
        code: 'relationshipNonFinite', message: 'The relationship 5 produced a non-finite value for state 12 at 1.500000 s.',
        arguments: [{ name: 'relationship', text: '', entityKind: 'edge', entityId: '5' }, { name: 'state', text: '', entityKind: 'state', entityId: '12' }, { name: 'time', number: 1.5 }]
    };
    const english = describeRunFailure(`ENGINE_FAILURE: ${nonFinite.message}`, document, {}, nonFinite);
    assert.equal(english.title, 'The run stopped: The relationship "Heat loss" gave Room · Temperature a value that is infinite or not a number at t = 1.5 s.');
    assert.equal(english.lines.length, 1, 'With the hint for a value that is not a number.');
    const contribution = { code: 'contributionNonFinite', message: 'A contribution task produced a non-finite derivative.', arguments: [{ name: 'source', text: '', entityKind: 'part', entityId: '21' }, { name: 'state', text: '', entityKind: 'state', entityId: '11' }] };
    assert.equal(describeRunFailure(contribution.message, document, {}, contribution).title, 'The run stopped: Wall\'s own part gave Wall · Temperature a rate that is infinite or not a number.');
    const program = recorded.failures.find((failure) => failure.code === 'programFailed');
    assert.equal(describeRunFailure(program.message, document, {}, program).title, `The run stopped: ${program.message}.`);
    await inLanguage('de', () => {
        assert.match(describeRunFailure(nonFinite.message, document, {}, nonFinite).title, /Die Beziehung „Heat loss“ gab Room · Temperature bei t = 1,5 s einen Wert/);
        for (const failure of recorded.failures.filter((report) => !saidMoreFully.has(report.code))) {
            const shown = catalogMessage('failure', failure.code, failure.arguments);
            assert.ok(shown && shown !== failure.message, `${failure.code} is said in German`);
            assert.doesNotMatch(shown, /\{[A-Za-z]+\}/, failure.code);
        }
        assert.match(catalogMessage('failure', 'programOutOfDomain', recorded.failures.find((failure) => failure.code === 'programOutOfDomain').arguments), /^Decay auf dem eigenen Anteil des Knotens Store lehnte seine Eingänge bei t = 0,05 s ab \(Stufe 2 von 4, Runge–Kutta 4\)/);
        assert.match(describeRunFailure(program.message, document, {}, program).title, /Conduction auf der Beziehung Wall → Room schlug in evaluate\(\) fehl bei t = 0 s: ZeroDivisionError: float division by zero \(Zeile 18\)\. Eingänge: hot = 310 K, cold = 295 K/);
    });
    // Named by an id the project does not have: the engine's sentence, read as before codes.
    const unknown = { ...nonFinite, arguments: nonFinite.arguments.map((argument) => (argument.name === 'state' ? { ...argument, entityId: '99' } : argument)) };
    assert.equal(describeRunFailure(unknown.message, document, {}, unknown).title, 'The run stopped: The relationship \'Heat loss\' produced a non-finite value for state 12 at 1.500000 s.');
});

test('an FMU\'s refusal is read from its values, and the node the engine names is the one named', () => {
    const document = {
        nodes: [
            { id: 3, name: 'Left', states: [], implementation: { kind: 'fmi', bindings: [], outputs: [] } },
            { id: 4, name: 'Right', states: [], implementation: { kind: 'fmi', bindings: [], outputs: [] } }
        ]
    };
    const refusal = {
        code: 'fmuRefused', message: 'A node program failed: The FMU \'Feedthrough\' refused fmi3SetInt64 (setting \'Enumeration_input\') at t = 0.5: logStatusError: 0 is not a legal value.',
        arguments: [
            { name: 'model', text: 'Feedthrough' }, { name: 'fatal', text: 'false' }, { name: 'call', text: 'fmi3SetInt64' },
            { name: 'doing', text: 'setting' }, { name: 'variable', text: 'Enumeration_input' }, { name: 'timed', text: 'true' }, { name: 'time', number: 0.5 },
            { name: 'said', text: 'true' }, { name: 'reason', text: 'logStatusError: 0 is not a legal value.' }, { name: 'node', text: '', entityKind: 'node', entityId: '4' }
        ]
    };
    // Both nodes run the FMU: the engine's node says which.
    const ports = { name: 'Feedthrough', inputs: [], outputs: [] };
    const failure = describeRunFailure('A node program failed: something the sentence alone would not say', document, { 3: ports, 4: ports }, refusal);
    assert.equal(failure.title, 'The run stopped at t = 0.5 s: the FMU in \'Right\' refused the value given to Enumeration_input.');
    assert.deepEqual(failure.lines, ['It said: 0 is not a legal value.']);
    assert.deepEqual(failure.nodeIds, [4]);
    // A refused step, with no reason given, read from its values alone.
    const stepValues = refusal.arguments.filter((argument) => !['call', 'doing', 'variable', 'said', 'reason', 'node'].includes(argument.name));
    const step = describeRunFailure('', document, {}, { ...refusal, arguments: [...stepValues, { name: 'call', text: 'fmi3DoStep' }, { name: 'doing', text: 'step' }, { name: 'step', number: 0.01 }, { name: 'said', text: 'false' }, { name: 'reason', text: '' }] });
    assert.equal(step.title, 'The run stopped at t = 0.5 s: the FMU \'Feedthrough\' refused its step (a step of 0.01 s).');
    assert.deepEqual(step.lines, []);
});

test('an export refuses a model its validation refuses, with the engine\'s own first error, and not one with warnings alone', () => {
    const recordedIssue = (code, severity) => ({ ...recorded.issues.find((report) => report.code === code), severity });
    const parts = recordedIssue('foundStateHasParts', 'error');
    const issues = [recordedIssue('constraintIndexTooHigh', 'warning'), parts, recordedIssue('resetOnAlgebraicState', 'error')];
    assert.equal(refusingIssue(issues), parts);
    assert.equal(issueMessage(refusingIssue(issues)), parts.message, 'Said as the engine says it.');
    assert.equal(refusingIssue([recordedIssue('constraintIndexTooHigh', 'warning')]), null);
    assert.equal(refusingIssue([]), null);
    assert.equal(refusingIssue(undefined), null);
});
