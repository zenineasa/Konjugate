/* Copyright © 2026 Zenin Easa Panthakkalakath */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { readDataLog } from '../src/dataLog.mjs';
import { decodeProjectBundle } from '../src/projectFile.mjs';
import { twinDemonstrations, twinDemonstrationVariants } from '../src/twinDemonstrations.mjs';
import { normalizeTwinSetup } from '../src/twinSetup.mjs';

const root = join(import.meta.dirname, '..');
const project = async (path) => JSON.parse((await decodeProjectBundle(await readFile(join(root, 'examples', path)))).content);

// The live twin's demonstrations (src/twinDemonstrations.mjs): what the twin window offers, what the app opens for each, and what it
// plays to the twin, agree.
test('the twin window offers a button for each demonstration, and only those', async () => {
    const html = await readFile(join(root, 'src', 'twinWindow', 'index.html'), 'utf8');
    const buttons = [...html.matchAll(/data-demo="([^"]+)"/g)].map((match) => match[1]);
    assert.deepEqual([...buttons].sort(), [...twinDemonstrationVariants].sort());
});

test('each demonstration opens a model that has its marker and plays a recording that reads', async () => {
    const messages = JSON.parse(await readFile(join(root, 'src', 'locales', 'en', 'twin.json'), 'utf8'));
    for (const variant of twinDemonstrationVariants) {
        const demo = twinDemonstrations[variant];
        const document = await project(demo.project);
        const labels = document.nodes.flatMap((node) => (node.states ?? []).map((state) => `${node.name} · ${state.name}`));
        assert.ok(labels.includes(demo.marker), `${variant}: its model has ${demo.marker}, by which the twin window knows it is open.`);
        const log = readDataLog(await readFile(join(root, 'examples', 'dataSources', demo.log), 'utf8'));
        assert.ok(log.header.signals.length > 0 && log.observations.length > 0, `${variant}: ${demo.log} reads as a data log.`);
        assert.ok(demo.speed === 'Infinity' || Number(demo.speed) > 0, `${variant}: it plays at a pace the twin offers.`);
        // The model's name in the messages that say it is being opened.
        for (const key of ['twin.setup.demo.openModel', 'twin.setup.demo.opening', 'twin.setup.demo.reopening']) {
            assert.ok(demo.whose === 'rig' || messages[key].includes(` ${demo.whose} {${demo.whose}}`), `${variant}: ${key} names its ${demo.whose}.`);
        }
    }
});

// The chaotic ring opens with the setup its example keeps (examples/papers/lorenz96Ring.md): every site of the recording estimated with its
// noise by forty members, a move at every reading, as in the twin experiment its guide reports.
test('the chaotic ring\'s example keeps the twin setup its recording needs', async () => {
    const demo = twinDemonstrations.ring;
    const document = await project(demo.project);
    const setup = normalizeTwinSetup(document.twin);
    assert.deepEqual(setup, document.twin, 'The kept setup is used as it is written.');
    assert.equal(setup.source.fileName, demo.log);
    const log = readDataLog(await readFile(join(root, 'examples', 'dataSources', demo.log), 'utf8'));
    const signals = log.header.signals.map((signal) => signal.name);
    assert.equal(signals.length, 40);
    assert.deepEqual(setup.mapping.map((entry) => entry.source).sort(), [...signals].sort(), 'Every signal of the recording is mapped.');
    const values = new Set(document.nodes.map((node) => node.states.find((state) => state.symbol === 'x').id));
    assert.ok(setup.mapping.every((entry) => entry.role === 'output' && values.has(entry.target.id)), 'Each reading is of a site\'s value.');
    assert.ok(signals.every((name) => setup.live.corrections[name]?.estimate === true && setup.live.corrections[name].noise === 1), 'Every site is estimated with its noise.');
    assert.equal(setup.live.members, 40);
    assert.equal(setup.live.stride, 0.05);
    // No drift warning: on a chaotic ring the model by itself leaves the readings within a second or two, so it would always be on.
    assert.equal(setup.live.alertRate, 0);
    assert.ok(log.observations.every((reading) => Math.abs(reading.time / 0.05 - Math.round(reading.time / 0.05)) < 1e-9), 'A reading every 0.05, a move at each.');
});
