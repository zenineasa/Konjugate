/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The catalogs in src/locales/ are consistent (scripts/checkTranslations.mjs), and the check finds each kind of mistake.

import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkTranslations, duplicateKeys, reportTable, signOff } from '../scripts/checkTranslations.mjs';
import { englishHash } from '../src/i18n.mjs';

test('the catalogs in src/locales/ have no errors', async () => {
    const { errors, report } = await checkTranslations();
    assert.deepEqual(errors, []);
    assert.ok(report.some((row) => row.code === 'de'));
});

async function fixture(files) {
    const directory = await mkdtemp(join(tmpdir(), 'konjugate-locales-'));
    await mkdir(join(directory, 'locales'));
    await mkdir(join(directory, 'src'));
    for (const [name, content] of Object.entries(files)) {
        await writeFile(join(directory, name), typeof content === 'string' ? content : JSON.stringify(content));
    }
    return directory;
}

test('the check finds each kind of mistake in a catalog', async () => {
    const directory = await fixture({
        'locales/languages.json': { languages: [{ code: 'en', reviewed: true }, { code: 'fr', reviewed: false }, { code: 'ja', reviewed: false }] },
        'locales/en.json': {
            count: '{count, plural, one {# state} other {# states}}',
            name: 'Hello {name}',
            node: 'Add a node',
            broken: 'Fine in English'
        },
        'locales/en.context.json': '{"gone": "A note for no key", "name": "A greeting", "name": "The same note kept twice"}',
        'locales/glossary.json': { terms: [{ term: 'node', fr: 'nœud' }] },
        'locales/fr.json': {
            count: '{count, plural, one {# état} other {# états}}',
            name: 'Bonjour {nom}',
            node: 'Ajouter un sommet',
            broken: '{oops',
            extra: 'Pas en anglais'
        },
        'locales/ja.json': { count: '{count, plural, other {# 個}}' },
        'locales/it.json': {},
        'src/view.mjs': "label.textContent = t('missing.key'); other.textContent = t('name');"
    });
    try {
        const { errors } = await checkTranslations({ localesDirectory: join(directory, 'locales'), sourceDirectory: join(directory, 'src') });
        const expect = (fragment) => assert.ok(errors.some((error) => error.includes(fragment)), `expected an error with "${fragment}" in:\n${errors.join('\n')}`);
        expect("it.json is a catalog for a language languages.json does not list");
        expect('fr.json: broken:');
        expect('fr.json: extra is not in en.json');
        expect('en.context.json: gone is not in en.json');
        expect('en.context.json: name appears more than once');
        expect('fr.json: name leaves out {name}');
        expect('fr.json: name has {nom}');
        expect("fr.json: count's {count, plural} has no many case");
        expect('fr.json: node translates "node" without the glossary\'s "nœud"');
        expect('src/view.mjs uses the key missing.key');
        assert.ok(!errors.some((error) => error.startsWith('ja.json')), `Japanese needs only other:\n${errors.join('\n')}`);
        assert.ok(!errors.some((error) => error.includes('en.json: count')), 'English has one and other');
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
        'locales/en.json': { a: 'Run', b: 'Stop', c: 'Pause' },
        'locales/de.json': { a: 'Ausführen', b: 'Anhalten' }
    });
    const locales = join(directory, 'locales');
    try {
        let { report } = await checkTranslations({ localesDirectory: locales, sourceDirectory: join(directory, 'src') });
        assert.deepEqual([report[0].reviewed, report[0].unreviewed, report[0].missing], [[], ['a', 'b'], ['c']]);
        assert.equal(await signOff('de', { localesDirectory: locales }), 2);
        assert.deepEqual(JSON.parse(await readFile(join(locales, 'de.sources.json'), 'utf8')), { a: englishHash('Run'), b: englishHash('Stop') });
        await writeFile(join(locales, 'en.json'), JSON.stringify({ a: 'Run', b: 'Stop now', c: 'Pause' }));
        ({ report } = await checkTranslations({ localesDirectory: locales, sourceDirectory: join(directory, 'src') }));
        assert.deepEqual([report[0].reviewed, report[0].stale, report[0].missing], [['a'], ['b'], ['c']]);
        assert.match(reportTable(report), /\| de \(unreviewed\) \| 3 \| 1 \| 0 \| 1 \| 1 \|/);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});
