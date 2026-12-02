/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { decodeProjectBundle, inspectProjectFile } from '../src/projectFile.mjs';
import { exampleCatalogEntry, exampleCollections, exampleDescription, listExampleFiles, readExampleGuide } from '../src/exampleCatalog.mjs';
import { guideFileNames, isTranslatedGuide } from '../src/exampleGuide/guideLanguage.mjs';

const examplesDirectory = join(import.meta.dirname, '..', 'examples');

test('every bundled example has one companion guide', async () => {
    const files = await readdir(examplesDirectory);
    const exampleStems = files.filter((file) => file.endsWith('.kjt')).map((file) => file.replace(/\.kjt$/, '')).sort();
    // A guide's translations (heatedWaterTank.de.md) are checked against it below.
    const guideStems = files.filter((file) => file.endsWith('.md') && !isTranslatedGuide(file)).map((file) => file.replace(/\.md$/, '')).sort();
    assert.deepEqual(guideStems, exampleStems);

    // A collection's examples (examples/papers/) follow the same rule in their own folder, and are listed as the app lists them.
    for (const collection of exampleCollections) {
        const names = await readdir(join(examplesDirectory, collection));
        const kjt = names.filter((file) => file.endsWith('.kjt')).map((file) => `${collection}/${file.replace(/\.kjt$/, '')}`).sort();
        const md = names.filter((file) => file.endsWith('.md') && !isTranslatedGuide(file)).map((file) => `${collection}/${file.replace(/\.md$/, '')}`).sort();
        assert.deepEqual(md, kjt, `examples/${collection}/ should have one guide per example.`);
        guideStems.push(...md);
    }
    assert.deepEqual(guideStems.map((stem) => `${stem}.kjt`), await listExampleFiles(examplesDirectory));

    for (const stem of guideStems) {
        const example = await readFile(join(examplesDirectory, `${stem}.kjt`));
        assert.deepEqual(inspectProjectFile(example), { format: 'kjt', encrypted: false, version: 1 });
        const bundle = await decodeProjectBundle(example);
        assert.equal(bundle.result, null, `${stem}.kjt should be a model-only example.`);
        assert.equal(JSON.parse(bundle.content).format, 'konjugate');
        const guide = await readFile(join(examplesDirectory, `${stem}.md`), 'utf8');
        assert.match(guide, /^<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->/);
        for (const heading of ['Overview', 'Model structure', 'Expected behaviour', 'Simplifications']) {
            assert.match(guide, new RegExp(`^## ${heading}$`, 'm'), `${stem}.md is missing its ${heading} section.`);
        }
    }
});

test('an example in a collection is listed by its folder and named and saved by its own name', async () => {
    const files = await listExampleFiles(examplesDirectory);
    assert.ok(files.includes('papers/phantomTrafficJam.kjt'));
    assert.ok(files.includes('heatedWaterTank.kjt'));
    assert.ok(!files.some((file) => file.startsWith('dataSources/') || file.startsWith('pidController/')), 'Only collections are listed, not the files tutorials use.');
    const manifest = new Map(JSON.parse(await readFile(join(examplesDirectory, 'manifest.json'), 'utf8')).examples.map((entry) => [entry.id, entry]));
    const paper = await exampleCatalogEntry(examplesDirectory, 'papers/phantomTrafficJam.kjt', manifest);
    assert.equal(paper.label, 'Phantom Traffic Jam');
    assert.equal(paper.suggestedFilename, 'phantomTrafficJam.kjt');
    assert.match(paper.description, /^Twenty-two cars/);
    for (const file of files) assert.ok(manifest.has(file.replace(/\.kjt$/, '')), `${file} should be in examples/manifest.json.`);
});

// docs/proposals/i18n.md, stage 4: a guide's translation sits beside it as <name>.<code>.md and says the same, with the same
// sections, equations, names and code; only the prose is in its language.
test('every translated guide mirrors its English guide', async () => {
    const translations = [];
    for (const folder of ['', ...exampleCollections]) {
        const names = await readdir(join(examplesDirectory, folder));
        translations.push(...names.filter(isTranslatedGuide).map((name) => (folder ? `${folder}/${name}` : name)));
    }
    assert.ok(translations.length >= 16, 'Every bundled guide has its German translation.');
    const lines = (text, pattern) => text.split('\n').filter((line) => pattern.test(line));
    for (const translation of translations) {
        const englishName = translation.replace(/\.[a-z]{2}(-[A-Za-z]+)?\.md$/, '.md');
        const english = await readFile(join(examplesDirectory, englishName), 'utf8');
        const translated = await readFile(join(examplesDirectory, translation), 'utf8');
        assert.equal(translated.split('\n')[0], english.split('\n')[0], `${translation} keeps the copyright line.`);
        // The title is the example's name, which is not translated (open question 7).
        assert.deepEqual(lines(translated, /^# /), lines(english, /^# /), `${translation} keeps the example's name as its title.`);
        assert.equal(lines(translated, /^#{2,3} /).length, lines(english, /^#{2,3} /).length, `${translation} has the same sections.`);
        assert.equal(lines(translated, /^\s*(-|\d+\.) /).length, lines(english, /^\s*(-|\d+\.) /).length, `${translation} has the same list items.`);
        const equation = (line) => line.replace(/\\text\{.*\}\$\$$/, '\\text{}$$');
        assert.deepEqual(lines(translated, /^\$\$/).map(equation), lines(english, /^\$\$/).map(equation), `${translation} keeps every equation.`);
        const code = (text) => [...new Set(text.match(/`[^`\n]+`/g) ?? [])].sort();
        assert.deepEqual(code(translated), code(english), `${translation} keeps every name in code.`);
        assert.equal(translated.match(/```[\s\S]*?```/g)?.join(''), english.match(/```[\s\S]*?```/g)?.join(''), `${translation} keeps its data blocks.`);
    }
});

test('a guide opens in the chosen language where it has a translation, else in English', async () => {
    assert.deepEqual(guideFileNames('heatedWaterTank', 'de'), ['heatedWaterTank.de.md', 'heatedWaterTank.md']);
    assert.deepEqual(guideFileNames('papers/phantomTrafficJam', 'de'), ['papers/phantomTrafficJam.de.md', 'papers/phantomTrafficJam.md']);
    assert.deepEqual(guideFileNames('heatedWaterTank', 'en'), ['heatedWaterTank.md']);
    assert.deepEqual(guideFileNames('heatedWaterTank', 'x-dot'), ['heatedWaterTank.md'], 'A pseudo-language shows the English guide.');
    assert.equal(isTranslatedGuide('heatedWaterTank.de.md'), true);
    assert.equal(isTranslatedGuide('heatedWaterTank.md'), false);

    const german = await readExampleGuide(examplesDirectory, 'heatedWaterTank', 'de');
    assert.equal(german.translated, true);
    assert.match(german.markdown, /^## Überblick$/m);
    // A language with no translation of a guide gets the English one.
    const absent = await readExampleGuide(examplesDirectory, 'heatedWaterTank', 'xx');
    assert.equal(absent.translated, false);
    assert.match(absent.markdown, /^## Overview$/m);

    // The Examples explorer's description follows: the translated guide's first section, or the English Overview.
    assert.match(await exampleDescription(examplesDirectory, 'heatedWaterTank', 'de'), /^Ein konzentriertes Wasservolumen/);
    assert.match(await exampleDescription(examplesDirectory, 'heatedWaterTank', 'xx'), /^A 100 kg lumped water volume/);
    assert.match(await exampleDescription(examplesDirectory, 'heatedWaterTank'), /^A 100 kg lumped water volume/);
});
