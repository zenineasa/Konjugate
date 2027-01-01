/* Copyright © 2027 Zenin Easa Panthakkalakath */

// Export CSV written by the engine (`konjugate resultCsv`, engine/src/commandLine.cpp; docs/engineCli.md) is the file the app wrote before
// it, byte for byte: for every bundled example without an FMU, run as a window runs it (startEngineRun, a result written as it grows), the
// CSV the engine writes from the result's file is the one the app made of it (its reader's readSeries up to the result's available time,
// then seriesToCsv with the headers of the project's nodes and states; tests/engine/fixtures/resultExportReference.mjs), from the file as it
// grew (version 3), as a project keeps it (version 2, `convert`), and as the web edition gives it (its columns made a result of version 2
// again, encodeResultSamplesFile in src/engineProtocol.mjs), by the desktop engine and, when it is built, by the WebAssembly one. Also a run recording its relationship arrays' parts (the parts are not
// columns), a project with two instances of one component (their headers told apart by path), headers that need quoting, and a result
// cut short at an earlier available time.
//
//   node tests/engine/resultCsvParity.mjs <konjugateEngine>

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { matchRunConfiguration } from '../../src/cliArgs.mjs';
import { decodeResultColumns, encodeResultSamplesFile } from '../../src/engineProtocol.mjs';
import { decodeProjectBundle } from '../../src/projectFile.mjs';
import { openResult } from '../../src/resultFile.mjs';
import { resultSignalSeries } from '../../src/resultSession.mjs';
import { projectDocumentSignals, seriesToCsv } from './fixtures/resultExportReference.mjs';
import { resultCsvWithWebEngine } from '../../src/webEngineAdapter.mjs';

const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');
process.env.KONJUGATE_ENGINE_PATH = executable;
const { exportResultCsvWithEngine, startEngineRun, validateWithEngine } = await import('../../src/engineAdapter.mjs');
const root = fileURLToPath(new URL('../../', import.meta.url));
const directory = await mkdtemp(join(tmpdir(), 'konjugateResultCsv-'));
const folders = { library: join(directory, 'library'), toolchains: join(directory, 'toolchains'), cache: join(directory, 'cache') };
await mkdir(folders.library, { recursive: true });
const toolchainSettings = { version: 1, cpp: { compilerPath: '', choice: 'computer' }, python: { interpreterPath: '', use: 'computer' }, executionMode: '' };
const options = { applicationPath: root, resourcesPath: '', packaged: false, folders, providerToolchains: { settings: toolchainSettings } };
// The WebAssembly engine, when it is built (npm run build:web): the web edition's Export CSV runs it over its columns.
const webEngine = join(root, 'out', 'engineWeb', 'konjugateEngine.js');
const webEngineUrl = existsSync(webEngine) ? pathToFileURL(webEngine).href : null;
let webCompared = 0;

function engine(args) {
    return new Promise((resolve, reject) => {
        const child = spawn(executable, args, { stdio: ['ignore', 'pipe', 'pipe'] });
        let stderr = '';
        child.stderr.on('data', (chunk) => { stderr += chunk; });
        child.once('error', reject);
        child.once('close', (code) => resolve({ code, stderr }));
    });
}

let made = 0;
// The CSV the app wrote before: the reader's series of every state up to `endTime`, headed by the project's nodes and states.
async function appCsv(resultPath, document, endTime) {
    const signals = projectDocumentSignals(document);
    const reader = await openResult(resultPath);
    try {
        const series = await reader.readSeries(signals.map((signal) => signal.signalId), { startTime: 0, endTime, maxPoints: Infinity });
        return seriesToCsv(series, signals);
    } finally {
        await reader.close();
    }
}

async function engineCsv(resultPath, content, endTime) {
    const outputPath = join(directory, `export${++made}.csv`);
    await exportResultCsvWithEngine({ resultPath, content, endTime, outputPath }, options);
    return readFile(outputPath, 'utf8');
}

// One run of `content` as a window runs it, its CSV compared in the three forms a result takes. Returns the number of data rows.
async function compare(name, content, configuration, { cutAt = null } = {}) {
    const document = JSON.parse(content);
    const execution = await startEngineRun(content, configuration, options, { retainResult: true, growing: true });
    const result = await execution.completion;
    try {
        const endTime = cutAt ?? result.availableResultTime ?? Infinity;
        const expected = await appCsv(execution.resultPath, document, endTime);
        assert.equal(await engineCsv(execution.resultPath, content, endTime), expected, `${name}: the CSV of the result as it grew differs.`);
        // As a project keeps it: version 2.
        const keptPath = join(directory, `kept${++made}.bin`);
        const converted = await engine(['convert', execution.resultPath, '--output', keptPath]);
        assert.equal(converted.code, 0, converted.stderr);
        assert.equal(await appCsv(keptPath, document, endTime), expected, `${name}: the app's CSV of the kept result differs from that of the growing one.`);
        assert.equal(await engineCsv(keptPath, content, endTime), expected, `${name}: the CSV of the kept result differs.`);
        // As the web edition gives it: its columns as a result of version 2 again, and its old writer over those columns.
        const columns = decodeResultColumns(await readFile(keptPath));
        const signals = projectDocumentSignals(document);
        const webExpected = seriesToCsv(resultSignalSeries(columns, signals.map((signal) => signal.signalId), { startTime: 0, endTime, maxPoints: Infinity }), signals);
        assert.equal(webExpected, expected, `${name}: the web edition's CSV differed from the desktop's.`);
        const webPath = join(directory, `web${++made}.bin`);
        await writeFile(webPath, encodeResultSamplesFile(columns));
        assert.equal(await engineCsv(webPath, content, endTime), expected, `${name}: the CSV of the web edition's result differs.`);
        if (webEngineUrl) {
            const bytes = await resultCsvWithWebEngine(webEngineUrl, columns, content, endTime);
            assert.equal(new TextDecoder().decode(bytes), expected, `${name}: the WebAssembly engine's CSV differs.`);
            webCompared += 1;
        }
        return expected.split('\n').length - 1;
    } finally {
        await execution.cleanup();
    }
}

const examples = async (folder) => {
    const found = [];
    for (const entry of await readdir(folder, { withFileTypes: true })) {
        const path = join(folder, entry.name);
        if (entry.isDirectory()) found.push(...await examples(path));
        else if (entry.name.endsWith('.kjt')) found.push(path);
    }
    return found.sort();
};

try {
    let compared = 0;
    let rows = 0;
    for (const path of await examples(join(root, 'examples'))) {
        const name = relative(root, path);
        const { content } = await decodeProjectBundle(await readFile(path));
        const document = JSON.parse(content);
        if ((document.nodes ?? []).some((node) => node.implementation?.kind === 'fmi')) continue;
        const runConfiguration = matchRunConfiguration(document.runConfigurations ?? [], document.activeRunConfigurationId, undefined);
        const targetTime = 10 * (Number(runConfiguration.outputInterval) || 0.1);
        // A model that does not pass validation is not run, in the app either.
        if (!(await validateWithEngine(content, options)).report.valid) continue;
        rows += await compare(name, content, { ...runConfiguration, targetTime, pacing: { mode: 'fastest' } });
        compared += 1;
    }
    assert.ok(compared >= 30, `Only ${compared} examples were compared.`);
    const lines = [`${compared} bundled examples, ${rows} rows, the same from the growing result, the kept one and the web edition's`];

    // Relationship arrays with their parts recorded: the parts are in the result's samples, never in the CSV.
    const arrays = join(root, 'examples', 'papers', 'spikingNeuronNetwork.kjt');
    {
        const { content } = await decodeProjectBundle(await readFile(arrays));
        const document = JSON.parse(content);
        assert.ok(document.relationshipArrays?.length, 'The example has relationship arrays.');
        const runConfiguration = matchRunConfiguration(document.runConfigurations ?? [], document.activeRunConfigurationId, undefined);
        const execution = await startEngineRun(content, { ...runConfiguration, targetTime: 5 * (Number(runConfiguration.outputInterval) || 0.1), pacing: { mode: 'fastest' }, recordArrayParts: true }, options, { retainResult: true, growing: true });
        const result = await execution.completion;
        try {
            assert.ok(result.parts?.length > 0, 'The run recorded parts.');
            const expected = await appCsv(execution.resultPath, document, result.availableResultTime ?? Infinity);
            assert.equal(await engineCsv(execution.resultPath, content, result.availableResultTime ?? Infinity), expected, 'Array parts recorded: the CSV differs.');
        } finally {
            await execution.cleanup();
        }
        lines.push('a spiking network with its arrays\' parts recorded');
    }

    // Two instances of one component, headers with commas, quotes and a line break, a node without states, and a result cut short.
    const node = (id, name, subsystemId, stateName, unit) => ({
        id, name, type: 'Generic', position: [id, 0, 0], ...(subsystemId === null ? {} : { subsystemId }),
        states: stateName === null ? [] : [{ id: id + 1000, name: stateName, symbol: `s${id}`, initialValue: id, unit }],
        sourceTerms: [],
        appearance: { type: 'primitive', shape: 'box', color: '#2f6970' }
    });
    const componentModel = {
        format: 'konjugate', version: 1, metadata: { units: 'SI' },
        nodes: [node(1, 'Impeller', 10, 'Speed', 'rad/s'), node(2, 'Impeller', 11, 'Speed', 'rad/s'), node(3, 'Tank, "big"', null, 'Level\nnow', 'm'), node(4, 'Empty', null, null, '')],
        edges: [],
        subsystems: [{ id: 10, name: 'Pump 1', parentSubsystemId: null, position: [0, 0, 0] }, { id: 11, name: 'Pump 2', parentSubsystemId: null, position: [5, 0, 0] }]
    };
    const madeContent = JSON.stringify(componentModel);
    const configuration = { name: 'Default', globalTimeStep: 0.01, outputInterval: 0.1, targetTime: 2, pacing: { mode: 'fastest' } };
    const check = await validateWithEngine(madeContent, options);
    assert.ok(check.report.valid, JSON.stringify(check.report.issues.filter((issue) => issue.severity === 'error')));
    const full = await compare('components', madeContent, configuration);
    const header = (await (async () => {
        const execution = await startEngineRun(madeContent, configuration, options, { retainResult: true, growing: true });
        const result = await execution.completion;
        try {
            return (await engineCsv(execution.resultPath, madeContent, result.availableResultTime)).split('\n')[0];
        } finally {
            await execution.cleanup();
        }
    })());
    assert.equal(header, 'time (s),Pump 1 / Impeller — Speed (rad/s),Pump 2 / Impeller — Speed (rad/s),"Tank, ""big"" — Level', 'The headers (the line break is inside the quoted field).');
    const cut = await compare('components cut short', madeContent, configuration, { cutAt: 1 });
    assert.ok(cut < full && cut > 0, `A result cut short at 1 s has fewer rows (${cut} of ${full}).`);
    lines.push('two instances of one component, quoted headers and a result cut short');

    // Refusals.
    const missing = await engine(['resultCsv', join(directory, 'none.bin'), '--project', join(directory, 'none.kjt'), '--output', join(directory, 'x.csv')]);
    assert.equal(missing.code, 3, missing.stderr);
    assert.match(missing.stderr, /^(INPUT_NOT_FOUND|UNSUPPORTED_FILE_FORMAT): /);
    const usage = await engine(['resultCsv', 'a.bin']);
    assert.equal(usage.code, 64);
    assert.match(usage.stderr, /^INVALID_USAGE: /);
    lines.push('refusals');
    lines.push(webEngineUrl ? `the WebAssembly engine's CSV the same for ${webCompared} results` : 'the WebAssembly engine not built here (npm run build:web), so not compared');
    console.log(`✓ resultCsv: ${lines.join('; ')}.`);
} finally {
    await rm(directory, { recursive: true, force: true });
}
