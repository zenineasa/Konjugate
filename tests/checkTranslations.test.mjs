/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The catalogs in src/locales/ are consistent (scripts/checkTranslations.mjs), and the check finds each kind of mistake.

import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { checkTranslations, duplicateKeys, readCatalog, reportTable, signOff } from '../scripts/checkTranslations.mjs';
import { catalogAreas, english, englishHash } from '../src/i18n.mjs';

test('the catalogs in src/locales/ have no errors', async () => {
    const { errors, report } = await checkTranslations();
    assert.deepEqual(errors, []);
    assert.ok(report.some((row) => row.code === 'de'));
});

test('the English src/i18n.mjs imports is every area file merged', async () => {
    const { messages } = await readCatalog(join(import.meta.dirname, '..', 'src', 'locales'), 'en');
    assert.deepEqual({ ...english }, messages);
    const { areas } = JSON.parse(await readFile(join(import.meta.dirname, '..', 'src', 'locales', 'areas.json'), 'utf8'));
    assert.deepEqual([...catalogAreas], areas.map((area) => area.name));
});

async function fixture(files) {
    const directory = await mkdtemp(join(tmpdir(), 'konjugate-locales-'));
    await mkdir(join(directory, 'src'));
    for (const [name, content] of Object.entries(files)) {
        await mkdir(dirname(join(directory, name)), { recursive: true });
        await writeFile(join(directory, name), typeof content === 'string' ? content : JSON.stringify(content));
    }
    return directory;
}
// A fixture's catalogs are checked against its own areas, not the app's.
const check = (directory) => checkTranslations({ localesDirectory: join(directory, 'locales'), sourceDirectory: join(directory, 'src'), importedAreas: null });

test('the check finds each kind of mistake in a catalog', async () => {
    const directory = await fixture({
        'locales/languages.json': { languages: [{ code: 'en', reviewed: true }, { code: 'fr', reviewed: false }, { code: 'ja', reviewed: false }] },
        'locales/areas.json': { areas: [{ name: 'main', prefixes: ['count', 'name', 'node', 'broken', 'extra', 'twice'] }, { name: 'more', prefixes: ['more'] }] },
        'locales/en/main.json': {
            count: '{count, plural, one {# state} other {# states}}',
            name: 'Hello {name}',
            node: 'Add a node',
            broken: 'Fine in English',
            twice: 'In one file',
            'more.misplaced': 'In the wrong area'
        },
        'locales/en/more.json': { 'more.ok': 'Fine', twice: 'And in another' },
        'locales/en/main.context.json': '{"gone": "A note for no key", "name": "A greeting", "name": "The same note kept twice"}',
        'locales/en/stray.json': {},
        'locales/en.json': { count: 'Left from before the catalogs were split' },
        'locales/glossary.json': { terms: [{ term: 'node', fr: 'nœud' }] },
        'locales/fr/main.json': {
            count: '{count, plural, one {# état} other {# états}}',
            name: 'Bonjour {nom}',
            node: 'Ajouter un sommet',
            broken: '{oops',
            extra: 'Pas en anglais'
        },
        'locales/ja/main.json': { count: '{count, plural, other {# 個}}' },
        'locales/ja/more.json': {},
        'locales/it/main.json': {},
        'locales/it/more.json': {},
        'src/view.mjs': "label.textContent = t('missing.key'); other.textContent = t('name');"
    });
    try {
        const { errors } = await check(directory);
        const expect = (fragment) => assert.ok(errors.some((error) => error.includes(fragment)), `expected an error with "${fragment}" in:\n${errors.join('\n')}`);
        expect('it/ is a catalog for a language languages.json does not list');
        expect('fr/main.json: broken:');
        expect('fr/main.json: extra is not in English');
        expect('en/main.context.json: gone is a note for no English message');
        expect('en/main.context.json: name appears more than once');
        expect('fr/main.json: name leaves out {name}');
        expect('fr/main.json: name has {nom}');
        expect("fr/main.json: count's {count, plural} has no many case");
        expect('fr/main.json: node translates "node" without the glossary\'s "nœud"');
        expect('src/view.mjs uses the key missing.key');
        expect('en/more.json: twice is in en/main.json too');
        expect('en/more.json: twice belongs in en/main.json, by its prefix');
        expect('en/main.json: more.misplaced belongs in en/more.json, by its prefix');
        expect('fr has no fr/more.json');
        expect('en/stray.json is no area\'s file');
        expect('en.json is not where a catalog goes');
        assert.ok(!errors.some((error) => error.startsWith('ja/')), `Japanese needs only other:\n${errors.join('\n')}`);
        assert.ok(!errors.some((error) => error.includes('en/main.json: count')), 'English has one and other');
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('a key named twice in one object is found, at any depth, and the same key in two objects is not', () => {
    assert.deepEqual(duplicateKeys('{"a": "x", "b": {"a": 1, "c": [ {"a": 2}, {"a": 3} ]}, "a": "y"}'), ['a']);
    assert.deepEqual(duplicateKeys('{"say \\"hi\\"": "a: b", "say \\"hi\\"": "again", "list": ["k", "k"]}'), ['say "hi"']);
    assert.deepEqual(duplicateKeys('{"a": {"b": 1, "b": 2}}'), ['b']);
});

test('a sign-off records the English each message was reviewed against, and a changed English makes it stale', async () => {
    const directory = await fixture({
        'locales/languages.json': { languages: [{ code: 'en', reviewed: true }, { code: 'de', reviewed: false }] },
        'locales/areas.json': { areas: [{ name: 'run', prefixes: ['a', 'b'] }, { name: 'pause', prefixes: ['c'] }] },
        'locales/en/run.json': { a: 'Run', b: 'Stop' },
        'locales/en/pause.json': { c: 'Pause' },
        'locales/de/run.json': { a: 'Ausführen', b: 'Anhalten' },
        'locales/de/pause.json': {}
    });
    const locales = join(directory, 'locales');
    try {
        let { report } = await check(directory);
        assert.deepEqual([report[0].reviewed, report[0].unreviewed, report[0].missing], [[], ['a', 'b'], ['c']]);
        assert.equal(await signOff('de', { localesDirectory: locales }), 2);
        assert.deepEqual(JSON.parse(await readFile(join(locales, 'de.sources.json'), 'utf8')), { a: englishHash('Run'), b: englishHash('Stop') });
        await writeFile(join(locales, 'en', 'run.json'), JSON.stringify({ a: 'Run', b: 'Stop now' }));
        ({ report } = await check(directory));
        assert.deepEqual([report[0].reviewed, report[0].stale, report[0].missing], [['a'], ['b'], ['c']]);
        assert.match(reportTable(report), /\| de \(unreviewed\) \| 3 \| 1 \| 0 \| 1 \| 1 \|/);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});
