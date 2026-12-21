/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The coverage reports: which of the engine's files its report counts (scripts/engineCoverage.mjs), how it reads llvm-cov's export, and
// the page published at web.konjugate.com/coverage/ (scripts/coveragePage.mjs), which shows what was measured and says what was not.

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { relativeLinks } from '../benchmarks/pages.mjs';
import { engineSummary, isCountedSource, reportText } from '../scripts/engineCoverage.mjs';
import { overall, renderPage, writeCoverageSite } from '../scripts/coveragePage.mjs';
import { engineTestScripts } from '../scripts/engineTestScripts.mjs';

const root = '/repository';
const file = (path, lines, functions, branches) => ({
    filename: `${root}/${path}`,
    summary: { lines: { count: lines[0], covered: lines[1] }, functions: { count: functions[0], covered: functions[1] }, branches: { count: branches[0], covered: branches[1] } }
});

test('the engine report counts the engine\'s own sources, not its tests, the vendored FMI headers or anything outside engine/', () => {
    for (const path of ['engine/src/executionPlan.cpp', 'engine/include/executionPlan.hpp', 'engine/include/konjugate/simulationModel.hpp', 'engine/sdk/konjugate.hpp']) assert.ok(isCountedSource(path), path);
    for (const path of ['engine/tests/executionPlanTests.cpp', 'engine/include/fmi2/fmi2Functions.h', 'engine/include/fmi3/fmi3Functions.h', 'engine/include/fmiStandard/fmi2/fmi2Functions.h',
        'engine/CMakeLists.txt', 'engine/src/notes.md', 'src/main.mjs', 'out/engine-coverage/vcpkg_installed/include/zlib.h']) assert.ok(!isCountedSource(path), path);
});

test('the engine summary keeps the counted files, sums them itself and names the source files no executable built in, not headers without code', () => {
    const exported = { data: [{ files: [
        file('engine/src/b.cpp', [100, 80], [10, 9], [40, 20]),
        file('engine/src/a.cpp', [50, 10], [5, 1], [0, 0]),
        file('engine/tests/aTests.cpp', [500, 500], [50, 50], [10, 10]),
        file('engine/include/fmi2/fmi2Functions.h', [3, 0], [1, 0], [0, 0])
    ], totals: { lines: { count: 653, covered: 590 } } }] };
    const summary = engineSummary(exported, root, ['engine/src/a.cpp', 'engine/src/b.cpp', 'engine/src/fmiGlue.cpp', 'engine/include/declarationsOnly.hpp', 'engine/tests/aTests.cpp', 'engine/CMakeLists.txt']);
    assert.deepEqual(summary.files.map(({ file: path }) => path), ['engine/src/a.cpp', 'engine/src/b.cpp']);
    assert.deepEqual(summary.totals, { lines: { count: 150, covered: 90 }, functions: { count: 15, covered: 10 }, branches: { count: 40, covered: 20 } });
    assert.deepEqual(summary.notBuiltIn, ['engine/src/fmiGlue.cpp']);

    const text = reportText({ ...summary, failed: ['ctest'] });
    assert.match(text, /all of the engine\s+60%\s+67%\s+50%\s+60/);
    assert.match(text, /90 of 150 lines run\./);
    assert.match(text, /Tests that failed[^\n]*\n {2}ctest/);
    assert.match(text, /Not in any executable measured[^\n]*\n {2}engine\/src\/fmiGlue\.cpp/);
});

test('the engine\'s coverage runs the same scripts as npm run test:engine, each once', () => {
    const scripts = engineTestScripts.map(({ script }) => script);
    assert.equal(new Set(scripts).size, scripts.length);
    for (const script of scripts) assert.ok(existsSync(join(import.meta.dirname, '..', script)), `${script} is not there`);
    assert.ok(!scripts.includes('scripts/buildEngine.mjs'));
    assert.ok(engineTestScripts.find(({ script }) => script === 'tests/engine/resetCrossings.mjs').withEngine);
    assert.ok(!engineTestScripts.find(({ script }) => script === 'scripts/checkNodeProviderExample.mjs').withEngine);
});

// Each engine script runs somewhere: in npm run test:engine (and so in the coverage run), in the release checks (also run by the coverage
// run), or it is named here with where it runs instead. A script added to tests/engine/ and to none of these fails this test, rather than
// waiting unrun for someone to remember it.
const engineScriptsRunElsewhere = {
    'tests/engine/liveRun.mjs': 'a helper the live-run scripts import, not a test',
    'tests/engine/crossBuiltFmus.mjs': 'release.yml, against the FMUs cross-built on each runner',
    'tests/engine/konjugatePython.mjs': 'npm run test:konjugatePython: it downloads Python and NumPy',
    'tests/engine/executionBenchmark.mjs': 'a timing benchmark, run by hand',
    'tests/engine/providerExecutionBenchmark.mjs': 'a timing benchmark, run by hand',
    'tests/engine/sspFmpyDrivetrain.mjs': 'npm run test:sspFmpyDrivetrain: it downloads FMPy\'s controlled drivetrain, whose FMUs run on x86-64 only',
    'tests/engine/sspOmsimulator.mjs': 'npm run test:sspOmsimulator, by hand: it runs OMSimulator (GPL, never shipped), installed apart and named by KONJUGATE_OMSIMULATOR_PYTHON',
    'tests/engine/sspScilab.mjs': 'npm run test:sspScilab, by hand: it runs Scilab (CeCILL, never shipped), installed apart and named by KONJUGATE_SCILAB'
};

test('every engine script runs in npm run test:engine, in the release checks, or is named with where it runs', () => {
    const root = join(import.meta.dirname, '..');
    const listed = new Set(engineTestScripts.map(({ script }) => script));
    const releaseChecks = readFileSync(join(root, 'scripts', 'runReleaseChecks.mjs'), 'utf8');
    const unrun = readdirSync(join(root, 'tests', 'engine'), { withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith('.mjs'))
        .map((entry) => `tests/engine/${entry.name}`)
        .filter((script) => !listed.has(script) && !releaseChecks.includes(`'${script}'`) && !(script in engineScriptsRunElsewhere));
    assert.deepEqual(unrun, []);
    for (const script of Object.keys(engineScriptsRunElsewhere)) assert.ok(existsSync(join(root, script)), `${script} is not there`);
});

const javaScript = {
    generatedAt: '2026-12-18T10:00:00.000Z', commit: '0123456789abcdef', version: '3.0.1', platform: 'linux-x64',
    suites: { unit: 'ran', interaction: 'failed', web: 'notRun' },
    totals: { lines: 200, unit: 100, interaction: 60, either: 120 },
    files: [{ file: 'src/a.mjs', lines: 200, unit: 100, interaction: 60, either: 120 }]
};
const engine = {
    generatedAt: '2026-12-18T10:00:00.000Z', commit: '0123456789abcdef', version: '3.0.1', platform: 'linux-x64', compiler: 'clang version 18.1.3',
    failed: ['tests/engine/liveTwinMqtt.mjs'], notBuiltIn: ['engine/src/fmiGlue.cpp'],
    totals: { lines: { count: 300, covered: 240 }, functions: { count: 30, covered: 27 }, branches: { count: 100, covered: 50 } },
    files: [{ file: 'engine/src/a.cpp', lines: { count: 300, covered: 240 }, functions: { count: 30, covered: 27 }, branches: { count: 100, covered: 50 } }]
};

test('the overall figure is the JavaScript\'s and the engine\'s lines together, and only when both were measured', () => {
    assert.equal(overall(javaScript, engine), (120 + 240) / (200 + 300));
    assert.equal(overall(javaScript, null), null);
    assert.equal(overall(null, engine), null);
});

test('the coverage page shows both parts and says which suites failed or did not run, and what was not built in', () => {
    const html = renderPage(javaScript, engine);
    assert.match(html, /72\.0%<\/span><\/span> <span>of all 500 lines measured/);
    assert.match(html, /60\.0%<\/span><\/span> <span>of 200 lines of code run by the tests/);
    assert.match(html, /80\.0%<\/span><\/span> <span>of 300 lines run by the tests/);
    assert.match(html, /ran, with failures \(what ran is counted\)/);
    assert.match(html, /The web edition's interaction tests: not run in this report/);
    assert.match(html, /Tests that failed in this run[^<]*<code>tests\/engine\/liveTwinMqtt\.mjs<\/code>/);
    assert.match(html, /<code>engine\/src\/fmiGlue\.cpp<\/code>/);
    assert.match(html, /blob\/0123456789abcdef\/engine\/src\/a\.cpp/);

    const unitOnly = renderPage({ ...javaScript, suites: { unit: 'ran', interaction: 'notRun', web: 'notRun' } }, null);
    assert.match(unitOnly, /the command line: <span class="meter">.*?<span class="value">—<\/span><\/span> not run in this report/);

    const onlyEngine = renderPage(null, engine);
    assert.match(onlyEngine, /<h2>JavaScript \(src\/\)<\/h2><p class="missing">Not measured in this report\./);
    assert.doesNotMatch(onlyEngine, /of all \d+ lines measured/);
});

test('the coverage site is written from the summaries, its links resolve, and it stops when there is nothing to show', (t) => {
    const work = mkdtempSync(join(tmpdir(), 'konjugate-coverage-page-'));
    t.after(() => rmSync(work, { recursive: true, force: true }));
    const folder = join(work, 'coverage');
    mkdirSync(join(folder, 'engine'), { recursive: true });
    assert.throws(() => writeCoverageSite(folder, join(work, 'site')), /No coverage summaries/);

    writeFileSync(join(folder, 'summary.json'), JSON.stringify(javaScript));
    writeFileSync(join(folder, 'engine', 'summary.json'), JSON.stringify(engine));
    const site = join(work, 'site');
    assert.deepEqual(writeCoverageSite(folder, site), ['index.html', 'javascript.json', 'engine.json']);
    assert.deepEqual(JSON.parse(readFileSync(join(site, 'engine.json'), 'utf8')), engine);
    for (const link of relativeLinks(readFileSync(join(site, 'index.html'), 'utf8'))) assert.ok(existsSync(join(site, link)), `index.html links to ${link}, which is not on the site`);
});
