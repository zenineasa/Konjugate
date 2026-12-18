/* Copyright © 2026 Zenin Easa Panthakkalakath */
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { build } from 'esbuild';

const root = join(import.meta.dirname, '..');

// The packaged app's main process is one bundle (scripts/bundlePackagedApp.mjs), and the packages it carries are taken out of
// node_modules: a module that reaches a package by a path at run time (createRequire('@bacnet-js/client/dist/lib/npdu')) loads in a
// checkout and fails in the app, before the app has started. The device sources are bundled here as the app bundles them, and loaded
// from a folder with no node_modules beside them.
test('the device sources, and the simulated devices the interaction tests start, load from a bundle with no node_modules beside it, as in the packaged app', async (context) => {
    const directory = await mkdtemp(join(tmpdir(), 'konjugate-bundle-'));
    context.after(() => rm(directory, { recursive: true, force: true }));
    const entry = join(directory, 'entry.mjs');
    // With the simulated devices the interaction tests start, which the packaged app's interaction-test build bundles with its runner.
    const modules = [...['bacnetSource', 'modbusSource', 'twinDemoDevices'].map((name) => join(root, 'src', `${name}.mjs`)),
        ...['bacnetDevice', 'bacnetRouter', 'bacnetBbmd', 'modbusDevice'].map((name) => join(root, 'tests', 'fixtures', `${name}.mjs`))];
    await writeFile(entry, modules.map((path, index) => `export * as s${index} from ${JSON.stringify(path)};`).join('\n'));
    await build({
        entryPoints: [entry], outfile: join(directory, 'bundle.mjs'), bundle: true, format: 'esm', platform: 'node', target: 'node24', logLevel: 'error',
        // As the app's bundle: serialport is loaded at run time, only when a serial line is used.
        external: ['serialport'],
        banner: { js: "import{createRequire as __konjugateCreateRequire}from'node:module';const require=__konjugateCreateRequire(import.meta.url);" }
    });
    const loaded = await import(join(directory, 'bundle.mjs'));
    assert.equal(typeof loaded.s0.followBacnet, 'function');
    assert.equal(typeof loaded.s1.followModbus, 'function');
    assert.equal(typeof loaded.s2.startDemoDevice, 'function');
    assert.equal(typeof loaded.s3.startBacnetDevice, 'function');
    assert.equal(typeof loaded.s6.startModbusDevice, 'function');
});
