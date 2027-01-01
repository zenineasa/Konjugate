/* Copyright © 2027 Zenin Easa Panthakkalakath */

// The engine's command line as a person or a script uses it (docs/engineCli.md; docs/proposals/engineCommandLine.md, stages 1 and 2):
//   - each refusal of `run` and `validate` with its code on standard error (`CODE: message`), its exit status, and the same code and values
//     in a --report; started by the app's launcher (KONJUGATE_CLI_LAUNCHER=1), a project the app still prepares is handed back with 75;
//   - the low-level forms the app's live runs and validations use, unchanged;
//   - for every bundled example, either the engine hands it back to the app, or it prepares it as the app did (`prepare`), and then the
//     engine's JSON report, CSV and written project are the app's to the byte (src/main.mjs runCliMode as it was: validateWithEngine,
//     startEngineRun with the document the app prepared, resultSignalsToCsv, stampProjectContent and encodeProjectFile);
//   - the same for a project made to test the writing of numbers, text and the ownership block, for one with subsystems, and for one that
//     keeps a file (container version 2), which the project written keeps as it was.
//
//   node tests/engine/portableCommandLine.mjs <konjugateEngine>

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { matchRunConfiguration } from '../../src/cliArgs.mjs';
import { applyRootPortSignals } from '../../src/components.mjs';
import { engineDocument } from '../../src/edgeGroups.mjs';
import { decodeResultColumns } from '../../src/engineProtocol.mjs';
import { decodeProjectBundle, encodeProjectFile } from '../../src/projectFile.mjs';
import { stampProjectContent } from '../../src/ownership.mjs';
import { withArrayLiveLinked } from '../../src/relationshipArrays.mjs';
import { decodeValidationReport } from '../../src/reportProtocol.mjs';
import { projectDocumentSignals, resultSignalsToCsv } from '../../src/resultExport.mjs';
import { executionProjectDocument } from '../../src/subsystems.mjs';

const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');
// The app's own path below runs this same engine.
process.env.KONJUGATE_ENGINE_PATH = executable;
const { startEngineRun, validateWithEngine } = await import('../../src/engineAdapter.mjs');
const root = fileURLToPath(new URL('../../', import.meta.url));
const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const options = { applicationPath: root, resourcesPath: '', packaged: false };
const directory = await mkdtemp(join(tmpdir(), 'konjugatePortableCli-'));

function engine(args, environment = {}) {
    return new Promise((resolve, reject) => {
        const env = { ...process.env, ...environment };
        delete env.KONJUGATE_PASSWORD;
        delete env.KONJUGATE_CLI_LAUNCHER;
        Object.assign(env, environment);
        const child = spawn(executable, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk) => { stdout += chunk; });
        child.stderr.on('data', (chunk) => { stderr += chunk; });
        child.once('error', reject);
        child.once('close', (code) => resolve({ code, stdout, stderr }));
    });
}

function model(change = () => {}) {
    const node = {
        id: 1, name: 'Node A', type: 'Generic', position: [0, 0, 0],
        states: [{ id: 2, name: 'x', symbol: 'x', initialValue: 1, unit: 'K' }],
        sourceTerms: [], appearance: { type: 'primitive', shape: 'box', color: '#2f6970' }
    };
    const document = { format: 'konjugate', version: 1, metadata: { units: 'SI' }, nodes: [node], edges: [] };
    change(document);
    return document;
}

let made = 0;
async function project(document, encodeOptions = {}) {
    const path = join(directory, `project${++made}.kjt`);
    await writeFile(path, await encodeProjectFile(typeof document === 'string' ? document : JSON.stringify(document), encodeOptions));
    return path;
}

// A refusal: its code first on standard error, its exit status, and with --report the same code and values as JSON.
async function refused(args, code, status, values = null, environment = {}) {
    const reportPath = join(directory, `refusal${++made}.json`);
    const { code: exit, stdout, stderr } = await engine([...args, '--report', reportPath], environment);
    assert.equal(exit, status, `${args.join(' ')} should exit ${status}, not ${exit}: ${stderr}`);
    assert.match(stderr, new RegExp(`^${code}: .+\\n$`), `${args.join(' ')} should be refused with ${code}: ${stderr}`);
    assert.ok(!stdout.includes('Wrote'), 'A refused run writes nothing.');
    const report = JSON.parse(await readFile(reportPath, 'utf8'));
    assert.equal(report.ok, false);
    assert.equal(report.code, code);
    assert.equal(`${report.code}: ${report.message}\n`, stderr);
    if (values) assert.deepEqual(report.values, values);
    return report;
}

const thermal = join(root, 'examples', 'thermalEquilibrium.kjt');
const thermalDocument = JSON.parse((await decodeProjectBundle(await readFile(thermal))).content);

try {
    // ---- Refusals, each with its code and exit status --------------------------------------------------------------------------------
    const plain = await project(model());
    await refused(['run', plain, '--target-time', '1', '--bogus', 'x'], 'INVALID_USAGE', 64, { option: '--bogus' });
    await refused(['run', plain, '--output-csv'], 'INVALID_USAGE', 64, { option: '--output-csv' });
    await refused(['run', '--target-time', '1'], 'INVALID_USAGE', 64, {});
    await refused(['run', plain, plain, '--target-time', '1'], 'INVALID_USAGE', 64, { argument: plain });
    await refused(['validate', plain, '--target-time', '1'], 'INVALID_USAGE', 64, { option: '--target-time' });
    const notKjt = join(directory, 'model.json');
    await writeFile(notKjt, JSON.stringify(model()));
    await refused(['run', notKjt, '--target-time', '1'], 'UNSUPPORTED_FILE_FORMAT', 3, { path: notKjt });
    const missing = join(directory, 'missing.kjt');
    await refused(['validate', missing], 'INPUT_NOT_FOUND', 3, { path: missing });
    const notes = join(directory, 'notes.kjt');
    await writeFile(notes, 'not a project');
    await refused(['validate', notes], 'INVALID_FORMAT', 3, { path: notes });
    const locked = await project(model(), { password: 'correct horse', scryptCost: 2 ** 14 });
    await refused(['validate', locked], 'PASSWORD_REQUIRED', 4, { path: locked });
    await refused(['run', locked, '--target-time', '1'], 'DECRYPTION_FAILED', 4, { path: locked }, { KONJUGATE_PASSWORD: 'wrong' });
    const unlocked = await engine(['validate', locked], { KONJUGATE_PASSWORD: 'correct horse' });
    assert.equal(unlocked.code, 0, unlocked.stderr);
    const keepsFiles = await project(model(), { attachments: [{ kind: 'fmu', name: 'Some.fmu', buffer: Buffer.from('an archive') }] });
    const damaged = await readFile(keepsFiles);
    damaged[damaged.length - 1] ^= 1;
    const damagedPath = join(directory, 'damaged.kjt');
    await writeFile(damagedPath, damaged);
    await refused(['validate', damagedPath], 'CORRUPT_PAYLOAD', 3);
    const withSubsystem = await project(model((document) => {
        document.subsystems = [{ id: 9, name: 'Inner' }];
        document.nodes[0].subsystemId = 9;
    }));
    const withProgram = await project(model((document) => {
        document.nodes[0].implementation = { kind: 'python', source: 'x = 1' };
    }));
    await refused(['validate', withProgram], 'NEEDS_PREPARATION', 3, { path: withProgram, feature: 'programs' });
    // Started by the app's launcher, the engine hands such a project back to it without a word.
    for (const handedBack of [withProgram, notKjt]) {
        const answer = await engine(['validate', handedBack], { KONJUGATE_CLI_LAUNCHER: '1' });
        assert.deepEqual([answer.code, answer.stdout, answer.stderr], [75, '', ''], `${handedBack} should be handed back to the app.`);
    }
    const futureFeature = await project(model((document) => { document.requires = ['teleportation']; }));
    await refused(['validate', futureFeature], 'UNKNOWN_REQUIREMENT', 3, { feature: 'teleportation' });
    await refused(['run', plain, '--target-time', '1', '--configuration', 'Nonexistent'], 'CONFIGURATION_NOT_FOUND', 64, { configuration: 'Nonexistent' });
    const badConfiguration = join(directory, 'bad.json');
    await writeFile(badConfiguration, 'not json');
    await refused(['run', plain, '--target-time', '1', '--configuration', badConfiguration], 'CONFIGURATION_UNREADABLE', 3);
    await refused(['run', plain], 'TARGET_TIME_REQUIRED', 64, { configuration: 'Default' });
    for (const given of ['-1', '0', 'soon', 'Infinity']) await refused(['run', plain, '--target-time', given], 'TARGET_TIME_INVALID', 64, { given });
    const broken = await project(((document) => {
        const copy = structuredClone(document);
        copy.edges[0].equation = String.raw`\mathrm{noSuchState}`;
        delete copy.edges[0].equationModel;
        return copy;
    })(thermalDocument));
    await refused(['run', broken, '--target-time', '1'], 'MODEL_INVALID', 2, {});
    const coarse = await project(model((document) => { document.runConfigurations = [{ id: 50, name: 'Coarse', globalTimeStep: 1, outputInterval: 1 }];
        document.activeRunConfigurationId = 50;
    }));
    const failure = await refused(['run', coarse, '--target-time', '0.5'], 'ENGINE_FAILURE', 5);
    assert.ok(failure.values.reason, 'An engine failure says why.');
    await refused(['run', plain, '--target-time', '1', '--output-csv', join(directory, 'no such folder', 'result.csv')], 'OUTPUT_UNWRITABLE', 5);

    // A validation that finds errors is not a refusal: its report, and exit status 2.
    const validation = await engine(['validate', broken]);
    assert.equal(validation.code, 2);
    assert.equal(JSON.parse(validation.stdout).valid, false);
    assert.ok(validation.stdout.includes('noSuchState'));

    // A configuration by name, by id, or from a file, and its own target time when --target-time is not given.
    const configured = await project(model((document) => {
        document.runConfigurations = [
            { id: 60, name: 'Short', globalTimeStep: 0.1, outputInterval: 0.5, targetTime: 2 },
            { id: 61, name: '62', globalTimeStep: 0.1, outputInterval: 0.1 }
        ];
        document.activeRunConfigurationId = 61;
    }));
    const byName = await engine(['run', configured, '--configuration', 'Short']);
    assert.equal(byName.code, 0, byName.stderr);
    assert.match(byName.stdout, /with configuration "Short" for 2s of simulated time/);
    assert.match((await engine(['run', configured, '--configuration', '60'])).stdout, /configuration "Short" for 2s/);
    assert.match((await engine(['run', configured, '--target-time', '1'])).stdout, /configuration "62" for 1s/, 'With none named, the active one.');
    assert.match((await engine(['run', configured, '--configuration', '62', '--target-time', '1'])).stdout, /configuration "62"/, 'A name is matched before an id.');
    const configurationFile = join(directory, 'run.json');
    await writeFile(configurationFile, JSON.stringify({ name: 'From a file', globalTimeStep: 0.25, outputInterval: 0.5, targetTime: 1.5 }));
    const fromFile = await engine(['run', configured, '--configuration', configurationFile, '--output-csv', join(directory, 'fromFile.csv')]);
    assert.equal(fromFile.code, 0, fromFile.stderr);
    assert.match(fromFile.stdout, /configuration "From a file" for 1\.5s/);
    assert.equal((await readFile(join(directory, 'fromFile.csv'), 'utf8')).split('\n').length, 5, 'Samples at 0, 0.5, 1 and 1.5 s, under the header.');

    // ---- The low-level forms, unchanged ----------------------------------------------------------------------------------------------
    const lowLevelConfiguration = join(directory, 'lowLevel.json');
    await writeFile(lowLevelConfiguration, JSON.stringify({ name: 'Low level', targetTime: 1, globalTimeStep: 0.1, outputInterval: 0.5 }));
    const lowLevelResult = join(directory, 'lowLevel.bin');
    const lowLevel = await engine(['run', plain, '--configuration', lowLevelConfiguration, '--output', lowLevelResult]);
    assert.deepEqual([lowLevel.code, lowLevel.stdout], [0, ''], lowLevel.stderr);
    assert.equal(decodeResultColumns(await readFile(lowLevelResult)).sampleCount, 3);
    const binaryReport = join(directory, 'validation.bin');
    assert.equal((await engine(['validate', plain, '--report', binaryReport])).code, 0);
    assert.equal(decodeValidationReport(await readFile(binaryReport)).valid, true, 'A report that is not .json is the protobuf the app reads.');

    // ---- The app's results, to the byte ----------------------------------------------------------------------------------------------
    // What the app's --cli wrote for a project (src/main.mjs runCliMode before the engine did it), and what the engine writes now.
    async function compareWithApp(path, name, { targetTime } = {}) {
        const bundle = await decodeProjectBundle(await readFile(path));
        const document = JSON.parse(bundle.content);

        const appValidation = await validateWithEngine(bundle.content, options);
        const engineValidation = await engine(['validate', path]);
        assert.equal(engineValidation.stdout, `${JSON.stringify(appValidation.report, null, 2)}\n`, `${name}: the validation report differs.`);
        if (!appValidation.report.valid) return 'invalid';

        const runConfiguration = matchRunConfiguration(document.runConfigurations ?? [], document.activeRunConfigurationId, undefined);
        const time = targetTime ?? 10 * (Number(runConfiguration.outputInterval) || 0.1);
        const execution = await startEngineRun(
            JSON.stringify(engineDocument(executionProjectDocument(applyRootPortSignals(withArrayLiveLinked(document))))),
            { ...runConfiguration, targetTime: time, pacing: { mode: 'fastest' } }, options, { retainResult: true, shape: 'columns', checkpoints: 'none' });
        const result = await execution.completion;
        const appCsv = resultSignalsToCsv(result, projectDocumentSignals(document));
        const appResult = decodeResultColumns(await readFile(execution.resultPath));
        await execution.cleanup();

        const csvPath = join(directory, `${made}.csv`);
        const kjtPath = join(directory, `${++made}.kjt`);
        const run = await engine(['run', path, '--target-time', String(time), '--output-csv', csvPath, '--output-kjt', kjtPath]);
        assert.equal(run.code, 0, `${name}: ${run.stderr}`);
        assert.equal(await readFile(csvPath, 'utf8'), appCsv, `${name}: the CSV differs.`);

        const written = await decodeProjectBundle(await readFile(kjtPath));
        // The project as the app's stampProjectContent writes it at the second the engine wrote it.
        const now = JSON.parse(written.content).ownership.lastSavedAt;
        assert.equal(written.content, stampProjectContent(bundle.content, { version, now }), `${name}: the project written differs.`);
        const engineResult = decodeResultColumns(written.result);
        assert.deepEqual(engineResult.stateIds, appResult.stateIds, `${name}: the result's states differ.`);
        assert.ok(Buffer.from(engineResult.times.buffer).equals(Buffer.from(appResult.times.buffer)), `${name}: the result's times differ.`);
        assert.ok(Buffer.from(engineResult.values.buffer).equals(Buffer.from(appResult.values.buffer)), `${name}: the result's values differ.`);
        return 'same';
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
    const taken = [];
    const handedBack = [];
    for (const path of await examples(join(root, 'examples'))) {
        const name = relative(root, path);
        const answer = await engine(['validate', path], { KONJUGATE_CLI_LAUNCHER: '1' });
        if (answer.code === 75) {
            handedBack.push(name);
            continue;
        }
        const bundle = await decodeProjectBundle(await readFile(path));
        const preparedPath = join(directory, `prepared${++made}.json`);
        const prepare = await engine(['prepare', path, '--output', preparedPath]);
        assert.equal(prepare.code, 0, prepare.stderr);
        assert.equal(await readFile(preparedPath, 'utf8'), JSON.stringify(engineDocument(executionProjectDocument(applyRootPortSignals(withArrayLiveLinked(JSON.parse(bundle.content)))))),
            `${name}: the engine prepares the project as the app did.`);
        assert.equal(await compareWithApp(path, name), 'same', `${name} should run.`);
        taken.push(name);
    }
    assert.ok(taken.length >= 30, `Most bundled examples run through the engine alone (${taken.length}).`);

    // Numbers, text and the ownership block written as JavaScript writes them.
    const awkward = await project(model((document) => {
        document.nodes[0].name = 'Tank, "main"\nnorth';
        document.nodes[0].states = [
            { id: 2, name: 'tiny', symbol: 'a', initialValue: 1e-7, unit: 'm' },
            { id: 3, name: 'small', symbol: 'b', initialValue: 0.000001, unit: '' },
            { id: 4, name: 'huge', symbol: 'c', initialValue: 1.5e21, unit: 'J' },
            { id: 5, name: 'long', symbol: 'd', initialValue: 123456789012345680000, unit: 0 },
            { id: 6, name: 'least', symbol: 'e', initialValue: 5e-324 },
            { id: 7, name: 'third', symbol: 'f', initialValue: 1 / 3, unit: 'K' },
            { id: 8, name: 'negative', symbol: 'g', initialValue: -2.5e-9, unit: 'Pa' },
            { id: 9, name: 'öäü 日本 🙂', symbol: 'h', initialValue: 0.1 + 0.2, unit: 'm/s²' }
        ];
        document.metadata = { units: 'SI', b: 1, 10: 'ten', 2: 'two', '02': 'not an index', 4294967295: 'not an index either', text: 'tab\tbell\u0007 line\u2028 quote" back\\' };
        document.ownership = {
            owner: '   Someone   ', copyright: 'Copyright © {year} Someone', license: { text: 'Do as you like.' },
            title: `${'x'.repeat(499)}🙂`, revision: 7, firstSavedAt: '2026-11-05T09:14:02.123Z', savedWith: 'an older one'
        };
    }));
    // Escapes JSON.parse reads and JSON.stringify writes back its own way (a surrogate pair, an escaped slash and letter), numbers as written,
    // keys that are array indexes (written first, in their order) and a key given twice (the last value, in the first place).
    const awkwardText = (await decodeProjectBundle(await readFile(awkward))).content
        .replace('"units":"SI"', '"units":"S\\u0049","pair":"\\ud83d\\ude00","slash":"\\/","written":[1.0,1e2,-0,0.10,1E-7,2e-7,12345678901234567890123],"order":{"b":1,"10":2,"2":3,"dup":4,"c":5,"dup":6}');
    assert.ok(awkwardText.includes('"dup":6'), 'The awkward text is written into the project.');
    await compareWithApp(await project(awkwardText), 'awkward', { targetTime: 1 });
    await compareWithApp(await project(model((document) => { document.copyright = 'Copyright © 2025 Someone'; })), 'legacy copyright', { targetTime: 1 });
    await compareWithApp(withSubsystem, 'a subsystem', { targetTime: 1 });
    // A project that keeps a file: the same outputs, and the project written keeps it, as the app's encodeProjectFile wrote it.
    await compareWithApp(keepsFiles, 'keeps a file', { targetTime: 1 });
    const keptPath = join(directory, 'kept.kjt');
    assert.equal((await engine(['run', keepsFiles, '--target-time', '1', '--output-kjt', keptPath])).code, 0);
    const keptBytes = await readFile(keptPath);
    const kept = await decodeProjectBundle(keptBytes);
    const keptByApp = await encodeProjectFile(kept.content, { result: kept.result, attachments: (await decodeProjectBundle(await readFile(keepsFiles))).attachments });
    // The same container but for the gzip stream of the model, whose bytes zlib's builds may write differently for the same text.
    const header = (bytes) => ({ ...JSON.parse(bytes.subarray(10, 10 + bytes.readUInt32BE(6)).toString('utf8')), modelPayloadLength: 0 });
    const resultAndFile = (bytes) => bytes.subarray(bytes.length - kept.result.length - 10);
    assert.equal(keptBytes[4], 2, 'A project that keeps a file is written as container version 2.');
    assert.deepEqual(header(keptBytes), header(keptByApp), 'The project written lists its file as the app lists it.');
    assert.ok(resultAndFile(keptBytes).equals(resultAndFile(keptByApp)), 'The project written keeps its result and its file as the app writes them, to the byte.');
    await compareWithApp(await project(model((document) => { document.copyright = 'Copyright © 2026 Zenin Easa Panthakkalakath'; document.ownership = null; })), 'automatic copyright', { targetTime: 1 });

    console.log(`✓ portable command line: every refusal with its code and exit status; the low-level forms unchanged; ${taken.length} bundled examples give the app's report, CSV and project to the byte (${handedBack.length} handed back to the app: ${handedBack.join(', ')}).`);
} finally {
    await rm(directory, { recursive: true, force: true });
}
