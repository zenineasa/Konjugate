/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The release's crossBuiltFmus reports gathered into what the export dialog says (scripts/everyPlatformChecks.mjs).

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { gatherReports, markdownTable, moduleSource, summarize } from '../scripts/everyPlatformChecks.mjs';

const reports = [
    { platform: 'darwin-arm64', verdict: 'matched', largestRelative: 0, cases: [{ name: 'A', fmiVersion: '2.0', matched: true }] },
    { platform: 'linux-x64', verdict: 'differs', largestRelative: 2.2e-16, cases: [{ name: 'Fixture_bdf', fmiVersion: '3.0', matched: false }] },
    { platform: 'win32-x64', verdict: 'notRun', skipped: 'fmpy is not importable', cases: [] }
];

test('each runner\'s verdict, a skipped one left out, and the cases that differed', () => {
    const table = gatherReports(reports, { release: 'v9.9.9', checked: '2026-12-05' });
    assert.deepEqual(table.platforms, { 'darwin-arm64': 'matched', 'linux-x64': 'differs' });
    assert.deepEqual(table.cases['linux-x64'], ['Fixture_bdf FMI 3.0']);
    const markdown = markdownTable(table);
    assert.match(markdown, /\| darwin-arm64 \| matched \|/);
    assert.match(markdown, /\| linux-x64 \| differs \(≤ 2\.20e-16 relative; Fixture_bdf FMI 3\.0\) \|/);
    assert.match(markdown, /\| win32-arm64 \| built, not run \|/);
});

test('the module the export dialog reads, written from the table', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'konjugateEveryPlatformChecks-'));
    try {
        const path = join(directory, 'everyPlatformChecks.mjs');
        await writeFile(path, moduleSource(gatherReports(reports, { release: 'v9.9.9', checked: '2026-12-05' })));
        const { everyPlatformChecks } = await import(pathToFileURL(path).href);
        assert.equal(everyPlatformChecks.release, 'v9.9.9');
        assert.deepEqual(everyPlatformChecks.platforms, { 'darwin-arm64': 'matched', 'linux-x64': 'differs' });
        assert.equal(everyPlatformChecks.cases, undefined, 'The case names stay in the job summary.');
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('until a release has checked them, the app has no table', async () => {
    const { everyPlatformChecks } = await import('../src/everyPlatformChecks.mjs');
    assert.ok(everyPlatformChecks === null || typeof everyPlatformChecks.platforms === 'object');
});

test('no report at all (the FMUs not built, no check started): said, nothing written, no failure', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'konjugateEveryPlatformChecks-'));
    try {
        const modulePath = join(directory, 'everyPlatformChecks.mjs');
        for (const folder of [join(directory, 'missing'), directory]) {
            const { markdown, written } = await summarize({ folder, release: 'v9.9.9', write: true, modulePath });
            assert.equal(written, false);
            assert.match(markdown, /Not run: no runner reported/);
            assert.ok(!existsSync(modulePath), 'Nothing is written without a report.');
        }
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('the reports as the artifacts download, one folder per runner, an unreadable one counted as not run', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'konjugateEveryPlatformChecks-'));
    try {
        for (const [index, report] of reports.entries()) {
            await mkdir(join(directory, `cross-built-checks-${index}`));
            await writeFile(join(directory, `cross-built-checks-${index}`, 'report.json'), JSON.stringify(report));
        }
        await mkdir(join(directory, 'cross-built-checks-broken'));
        await writeFile(join(directory, 'cross-built-checks-broken', 'report.json'), '{ not json');
        const modulePath = join(directory, 'everyPlatformChecks.mjs');
        const { table, written } = await summarize({ folder: directory, release: 'v9.9.9', write: true, modulePath });
        assert.equal(written, true);
        assert.deepEqual(table.platforms, { 'darwin-arm64': 'matched', 'linux-x64': 'differs' });
        const { everyPlatformChecks } = await import(pathToFileURL(modulePath).href);
        assert.equal(everyPlatformChecks.release, 'v9.9.9');
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});
