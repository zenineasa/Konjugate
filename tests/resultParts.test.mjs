/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The parts a result records (docs/proposals/unifiedEntityEditors.md, decision 11): what each term written as an equation added
// to, or gave, a state at each sample, read back by part, and the series a relationship's Results tab draws.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { t } from '../src/i18n.mjs';
import { withRecordArrayParts } from '../src/integrationMethods.mjs';
import { decodeProjectBundle, encodeProjectFile } from '../src/projectFile.mjs';
import { arrayPartsOmittedFor, partKey, relationshipPartSeries, relationshipResultsEmptyState, samplePartValues } from '../src/resultSession.mjs';

const result = {
    parts: [
        { sourceId: 30, stateId: 2, negated: false },
        { sourceId: 30, stateId: 5, negated: true },
        { sourceId: 41, stateId: 2, negated: false }
    ],
    samples: [
        { time: 0, states: [], parts: [1, -1, 0.5] },
        { time: 1, states: [], parts: [2, -2, Number.NaN] },
        { time: 2, states: [] }
    ]
};

test('a part is known by its term or relationship, the state it lands on, and whether it is the far end negated', () => {
    assert.equal(partKey(30, 2), '30:2:0');
    assert.equal(partKey('30', '5', true), '30:5:1');
});

test('a sample gives each recorded part its value, and none it could not work out or does not have', () => {
    assert.deepEqual([...samplePartValues(result, result.samples[0])], [['30:2:0', 1], ['30:5:1', -1], ['41:2:0', 0.5]]);
    assert.deepEqual([...samplePartValues(result, result.samples[1])], [['30:2:0', 2], ['30:5:1', -2]], 'A part that is NaN is unknown, not a value.');
    assert.equal(samplePartValues(result, result.samples[2]).size, 0, 'A sample without parts gives none.');
    assert.equal(samplePartValues({ samples: result.samples }, result.samples[0]).size, 0, 'A result made before parts were recorded gives none.');
});

test('a relationship\'s series is one line for each end it lands on, over the samples that recorded it', () => {
    const series = relationshipPartSeries(result, 30, (part) => ({ name: part.negated ? 'other end' : 'target' }));
    assert.deepEqual(series, [
        { name: 'target', partIndex: 0, samples: [{ time: 0, value: 1 }, { time: 1, value: 2 }] },
        { name: 'other end', partIndex: 1, samples: [{ time: 0, value: -1 }, { time: 1, value: -2 }] }
    ]);
    assert.deepEqual(relationshipPartSeries(result, 99, () => ({})), [], 'A relationship with no recorded part has no series.');
    assert.deepEqual(relationshipPartSeries({ samples: result.samples }, 30, () => ({})), [], 'A result made before parts were recorded has none.');
});

test('recordArrayParts round-trips through run-configuration helpers and .kjt save/open, omitted when false', async () => {
    const base = { id: 1, name: 'Default', globalTimeStep: 0.01, outputInterval: 0.1 };
    assert.deepEqual(withRecordArrayParts(base, false), base, 'Off by default leaves configuration unchanged.');
    const enabled = withRecordArrayParts(base, true);
    assert.equal(enabled.recordArrayParts, true);
    assert.deepEqual(withRecordArrayParts(enabled, false), base, 'Turning it off removes the property again.');

    const doc = { format: 'konjugate', version: 1, metadata: { units: 'SI' }, runConfigurations: [enabled], activeRunConfigurationId: 1, nodes: [], edges: [] };
    const encoded = await encodeProjectFile(JSON.stringify(doc));
    const decoded = JSON.parse((await decodeProjectBundle(encoded)).content);
    assert.equal(decoded.runConfigurations[0].recordArrayParts, true);
});

test('the app says in words when an array member\'s parts were not recorded, and offers the run-settings checkbox', async () => {
    const omittedResult = {
        parts: [{ sourceId: 888, stateId: 111, negated: false }],
        omittedArrayParts: [{ id: 90000, name: 'Conduction' }],
        samples: [{ time: 0, states: [], parts: [0] }]
    };
    const arrayMember = { id: 100000, arrayId: 90000 };
    const ordinary = { id: 888 };

    assert.equal(arrayPartsOmittedFor(omittedResult, arrayMember), true);
    assert.equal(arrayPartsOmittedFor(omittedResult, ordinary), false);

    const emptyArrayMember = relationshipResultsEmptyState(omittedResult, arrayMember);
    assert.equal(emptyArrayMember.titleKey, 'cards.edge.results.nothingRecorded');
    assert.equal(emptyArrayMember.messageKey, 'cards.edge.results.arrayOmitted');
    assert.match(t(emptyArrayMember.messageKey), /10,000/);
    assert.match(t(emptyArrayMember.messageKey), /largest/);
    assert.match(t(emptyArrayMember.messageKey), /Record array members' parts/);

    assert.equal(relationshipResultsEmptyState(omittedResult, arrayMember, { several: true }).messageKey, 'cards.edge.results.arrayOmitted');
    assert.equal(relationshipResultsEmptyState(omittedResult, arrayMember, { isProgram: true, several: true }).messageKey, 'cards.edge.results.program');
    assert.equal(relationshipResultsEmptyState(omittedResult, ordinary, { several: true }).messageKey, 'cards.edge.results.several');
    assert.equal(relationshipResultsEmptyState(omittedResult, ordinary).messageKey, 'cards.edge.results.notInRun');
    assert.equal(relationshipResultsEmptyState({ samples: [] }, arrayMember).messageKey, 'cards.edge.results.older');
    assert.deepEqual(relationshipResultsEmptyState(null, arrayMember), {
        titleKey: 'cards.edge.noSimulationResults',
        messageKey: 'cards.edge.runTheModelTo'
    });
    assert.match(t('results.execution.arrayPartsOmitted', { count: 1, names: 'Conduction' }), /the largest array \(Conduction\)/);
    assert.match(t('results.execution.arrayPartsOmitted', { count: 2, names: 'Conduction, Coupling' }), /the 2 largest arrays \(Conduction, Coupling\)/);

    const [html, renderer] = await Promise.all([
        readFile(new URL('../src/renderer/index.html', import.meta.url), 'utf8'),
        readFile(new URL('../src/renderer/renderer.mjs', import.meta.url), 'utf8')
    ]);
    assert.match(html, /id="runRecordArrayPartsField"[^>]*><input id="runRecordArrayParts" type="checkbox"/);
    assert.match(renderer, /#\s*runRecordArrayPartsField'\)\.hidden = !hasRelationshipArrays/);
    assert.match(renderer, /#runRecordArrayParts'\)\.checked = recordArrayPartsChecked/);
    assert.match(renderer, /#runRecordArrayParts'\)\.disabled = extending/);
    assert.match(renderer, /\.\.\.\(configuration\.recordArrayParts \? \{ recordArrayParts: true \} : \{\}\)/);
    assert.match(renderer, /relationshipResultsEmptyState/);
    assert.match(renderer, /results\.execution\.arrayPartsOmitted/);
    assert.match(renderer, /results\.partNotRecorded/);
});
