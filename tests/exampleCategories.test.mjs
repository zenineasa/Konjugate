/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import english from '../src/locales/en.json' with { type: 'json' };
import { t } from '../src/i18n.mjs';
import {
    categoriesOf, exampleCategoryDescription, exampleCategoryName, exampleDomains, examplesInCategory, exampleTopics, searchExamples
} from '../src/exampleCategories.mjs';

const manifest = JSON.parse(await readFile(new URL('../examples/manifest.json', import.meta.url), 'utf8'));

test('every bundled example names its domains and topics, each one the explorer knows', () => {
    for (const example of manifest.examples) {
        assert.ok(Array.isArray(example.domains) && example.domains.length, `${example.id} has a domain`);
        assert.ok(Array.isArray(example.topics), `${example.id} lists its topics`);
        for (const domain of example.domains) assert.ok(exampleDomains.includes(domain), `${example.id}'s domain ${domain} is one of exampleDomains`);
        for (const topic of example.topics) assert.ok(exampleTopics.includes(topic), `${example.id}'s topic ${topic} is one of exampleTopics`);
        assert.equal(new Set(example.domains).size, example.domains.length);
        assert.equal(new Set(example.topics).size, example.topics.length);
    }
});

test('every known domain and topic has a name and a description in English', () => {
    for (const domain of exampleDomains) {
        assert.equal(typeof english[`library.domain.${domain}`], 'string', domain);
        assert.equal(typeof english[`examples.domain.${domain}.description`], 'string', domain);
    }
    for (const topic of exampleTopics) {
        assert.equal(typeof english[`examples.topic.${topic}`], 'string', topic);
        assert.equal(typeof english[`examples.topic.${topic}.description`], 'string', topic);
    }
    assert.equal(exampleCategoryName(t, 'domains', 'thermal'), 'Thermal');
    assert.equal(exampleCategoryName(t, 'topics', 'driveItLive'), 'Drive it live');
    assert.equal(exampleCategoryName(t, 'all', 'all'), 'All examples');
    // A value only an add-on uses is its own word, capitalised, with no description.
    assert.equal(exampleCategoryName(t, 'topics', 'finance'), 'Finance');
    assert.equal(exampleCategoryDescription(t, 'domains', 'banking'), '');
});

const examples = [
    { id: 'a.kjt', label: 'Heated Tank', description: 'Water warmed by a heater.', domains: ['thermal'], topics: ['firstSteps'] },
    { id: 'b.kjt', label: 'Arm', description: 'Two joints.', domains: ['mechanical', 'robotics'], topics: ['driveItLive'] },
    { id: 'c.kjt', label: 'Rig', description: 'A tank fitted to a log.', domains: ['thermal'], topics: ['dataCalibration', 'firstSteps'] },
    { id: 'd.kjt', label: 'Ledger', description: 'From an add-on.', domains: ['finance'] }
];

test('an example is in every category it names; categories come in their order, an add-on\'s own after them', () => {
    assert.deepEqual(categoriesOf(examples, 'domains').map((category) => [category.id, category.examples.map((example) => example.id)]),
        [['mechanical', ['b.kjt']], ['thermal', ['a.kjt', 'c.kjt']], ['robotics', ['b.kjt']], ['finance', ['d.kjt']]]);
    assert.deepEqual(categoriesOf(examples, 'topics').map((category) => [category.id, category.examples.length]),
        [['firstSteps', 2], ['driveItLive', 1], ['dataCalibration', 1]]);
    assert.deepEqual(examplesInCategory(examples, { facet: 'topics', id: 'firstSteps' }).map((example) => example.id), ['a.kjt', 'c.kjt']);
    assert.equal(examplesInCategory(examples, { facet: 'all' }).length, 4);
    assert.equal(examplesInCategory(examples, null).length, 4);
});

test('search and chips look across every example: any chip of a facet, every facet chosen, every word typed', () => {
    const ids = (options) => searchExamples(examples, { labelOf: (facet, id) => exampleCategoryName(t, facet, id), ...options }).map((example) => example.id);
    assert.deepEqual(ids({}), ['a.kjt', 'b.kjt', 'c.kjt', 'd.kjt']);
    assert.deepEqual(ids({ query: 'tank' }), ['a.kjt', 'c.kjt']);
    assert.deepEqual(ids({ query: 'tank fitted' }), ['c.kjt']);
    // By a category's name as people see it, not only its id.
    assert.deepEqual(ids({ query: 'drive it live' }), ['b.kjt']);
    assert.deepEqual(ids({ chosen: { domains: new Set(['thermal', 'robotics']) } }), ['a.kjt', 'b.kjt', 'c.kjt']);
    assert.deepEqual(ids({ chosen: { domains: new Set(['thermal']), topics: new Set(['dataCalibration']) } }), ['c.kjt']);
    assert.deepEqual(ids({ chosen: { domains: new Set(['thermal']) }, query: 'heater' }), ['a.kjt']);
});
