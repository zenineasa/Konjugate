/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { decodeProjectBundle, inspectProjectFile } from '../src/projectFile.mjs';
import { exampleCatalogEntry, exampleCollections, listExampleFiles } from '../src/exampleCatalog.mjs';

const examplesDirectory = join(import.meta.dirname, '..', 'examples');

test('every bundled example has one companion guide', async () => {
    const files = await readdir(examplesDirectory);
    const exampleStems = files.filter((file) => file.endsWith('.kjt')).map((file) => file.replace(/\.kjt$/, '')).sort();
    const guideStems = files.filter((file) => file.endsWith('.md')).map((file) => file.replace(/\.md$/, '')).sort();
    assert.deepEqual(guideStems, exampleStems);

    // A collection's examples (examples/papers/) follow the same rule in their own folder, and are listed as the app lists them.
    for (const collection of exampleCollections) {
        const names = await readdir(join(examplesDirectory, collection));
        const kjt = names.filter((file) => file.endsWith('.kjt')).map((file) => `${collection}/${file.replace(/\.kjt$/, '')}`).sort();
        const md = names.filter((file) => file.endsWith('.md')).map((file) => `${collection}/${file.replace(/\.md$/, '')}`).sort();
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
