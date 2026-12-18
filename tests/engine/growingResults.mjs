/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A result of version 3, written as the run goes (docs/proposals/growingResults.md), against version 2, written whole at its end: the
// same runs of the examples give the same samples, parts, checkpoints, findings and changes, to the bit; a run extended from either into
// either is the same; a file cut anywhere, or left by an engine that was killed, opens up to its last whole frame; a spike of one sample
// is in what is drawn however few points are asked for; and the engine's memory does not grow with the length of the run.
//
// Run manually (after `npm run build:engine`):
//   node tests/engine/growingResults.mjs [path/to/konjugateEngine]

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { copyFile, mkdtemp, readdir, readFile, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { crc32 } from 'node:zlib';
import { basename, join } from 'node:path';
import { stripEdgeGroups } from '../../src/edgeGroups.mjs';
import { resultForProject, startEngineRun } from '../../src/engineAdapter.mjs';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { openGrowingResult } from '../../src/growingResultReader.mjs';
import { openIndexedResult } from '../../src/indexedResultReader.mjs';
import { decodeProjectBundle, encodeProjectFile } from '../../src/projectFile.mjs';
import { executionProjectDocument } from '../../src/subsystems.mjs';
import { tankRigProject } from '../../scripts/generateTankRigModel.mjs';

const root = join(import.meta.dirname, '..', '..');
const executable = process.argv[2] ?? join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
const directory = await mkdtemp(join(tmpdir(), 'konjugateGrowing-'));
let runs = 0;

async function prepared(document, configuration) {
    const name = `run${++runs}`;
    const paths = { input: join(directory, `${name}.kjt`), configuration: join(directory, `${name}.json`), output: join(directory, `${name}.bin`) };
    await writeFile(paths.input, await encodeProjectFile(JSON.stringify(document)));
    await writeFile(paths.configuration, JSON.stringify({ name: 'Run', execution: { backend: 'serial' }, ...configuration }));
    return paths;
}
async function run(document, configuration) {
    const paths = await prepared(document, configuration);
    const done = spawnSync(executable, ['run', paths.input, '--configuration', paths.configuration, '--output', paths.output], { encoding: 'utf8' });
    if (done.status !== 0) throw new Error(done.stderr);
    return paths.output;
}
const withoutUuid = ({ uuid: _uuid, ...rest }) => rest;
// What a run says of itself, less what is timed.
const said = (metadata) => {
    const { execution: _execution, resultVersion: _version, ...rest } = metadata;
    return rest;
};

// Everything version 2 gives, read from version 3.
async function same(wholePath, growingPath) {
    const { samples, checkpoints, stabilityFindings, interventions, sampleCount, parts, ...metadata } = decodeResultFile(await readFile(wholePath), { checkpoints: 'all' });
    const reader = await openGrowingResult(growingPath);
    const old = await openIndexedResult(wholePath);
    // As a project keeps it: turned into version 2, what version 2 is.
    const converted = `${growingPath}.2`;
    const done = spawnSync(executable, ['convert', growingPath, '--output', converted], { encoding: 'utf8' });
    assert.equal(done.status, 0, done.stderr);
    const turned = decodeResultFile(await readFile(converted), { checkpoints: 'all' });
    const plain = decodeResultFile(await readFile(wholePath), { checkpoints: 'all' });
    assert.deepEqual(turned.checkpoints.map(withoutUuid), plain.checkpoints.map(withoutUuid));
    const { checkpoints: _turnedCheckpoints, ...turnedRest } = turned;
    const { checkpoints: _plainCheckpoints, ...plainRest } = plain;
    assert.deepEqual({ ...turnedRest, execution: null }, { ...plainRest, execution: null });
    const kept = await openIndexedResult(converted);
    assert.equal(kept.metadata.resultVersion, 2);
    await kept.close();
    assert.equal(reader.complete, true);
    const read = reader.metadata;
    assert.equal(read.sampleCount, sampleCount);
    assert.deepEqual(await reader.readSamples(), samples);
    assert.deepEqual(read.parts, parts);
    assert.deepEqual(read.stabilityFindings, stabilityFindings);
    assert.deepEqual(read.interventions, interventions);
    const { samples: _samples, checkpoints: last, stabilityFindings: _findings, interventions: _interventions, sampleCount: _count, parts: _parts, ...own } = read;
    assert.deepEqual(said(own), said(metadata));
    assert.deepEqual(last.map(withoutUuid), checkpoints.slice(-1).map(withoutUuid));
    const uuids = new Set();
    for (const checkpoint of checkpoints) {
        const again = await reader.readCheckpoint(checkpoint.time);
        assert.deepEqual(withoutUuid(again), withoutUuid(checkpoint));
        assert.match(again.uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
        uuids.add(again.uuid);
    }
    assert.equal(uuids.size, checkpoints.length, 'Each with a uuid of its own.');
    // What the windows ask: a stretch, thinned, and the sample nearest a time.
    const [begin, end] = [samples[0].time, samples.at(-1).time];
    for (const options of [{ maximumSamples: 7 }, { maximumSamples: 1 }, { startTime: begin + (end - begin) / 3, endTime: begin + (end - begin) / 2 }, { startTime: end + 1 }]) {
        assert.deepEqual(await reader.readSamples(options), await old.readSamples(options));
    }
    for (const time of [begin - 1, begin + 0.4 * (end - begin), end + 1]) assert.deepEqual(await reader.readNearestSample(time), await old.readNearestSample(time));
    await reader.close();
    await old.close();
    return { samples: samples.length, checkpoints: checkpoints.length };
}

try {
    // ---- Every example, and every method ----
    let compared = { runs: 0, samples: 0 };
    const both = async (document, configuration) => {
        const result = await same(await run(document, configuration), await run(document, { ...configuration, resultVersion: 3 }));
        compared = { runs: compared.runs + 1, samples: compared.samples + result.samples };
    };
    const examples = (await readdir(join(root, 'examples'))).filter((name) => name.endsWith('.kjt'));
    for (const name of examples) {
        const project = JSON.parse((await decodeProjectBundle(await readFile(join(root, 'examples', name)))).content);
        const settings = project.runConfigurations?.find((entry) => entry.id === project.activeRunConfigurationId) ?? project.runConfigurations?.[0] ?? { globalTimeStep: 0.01 };
        const document = stripEdgeGroups(executionProjectDocument(project));
        const step = settings.globalTimeStep;
        const { providers: _providers, ...plain } = settings;
        try {
            await run(document, { ...plain, outputInterval: step, targetTime: 3 * step });
        } catch {
            continue; // needs a package that is not here
        }
        await both(document, { ...plain, outputInterval: step, targetTime: 150 * step });
        await both(document, { ...plain, outputInterval: 3 * step, targetTime: 100 * step });
    }
    assert.ok(compared.runs >= 2 * 10, `Enough of the examples run here (${compared.runs} runs).`);
    for (const method of ['nodeByNode', 'rungeKutta4', 'dormandPrince54', 'rodas4', 'rodas5p', 'bdf', 'tsit5']) {
        await both(tankRigProject(), { globalTimeStep: 10, outputInterval: 10, targetTime: 60000, ...(method === 'nodeByNode' ? {} : { method }) });
    }

    // ---- Extended, from either into either ----
    const tank = tankRigProject();
    const settings = { globalTimeStep: 10, outputInterval: 10, method: 'bdf' };
    const first = { 2: await run(tank, { ...settings, targetTime: 50000 }), 3: await run(tank, { ...settings, targetTime: 50000, resultVersion: 3 }) };
    const startCheckpoint = decodeResultFile(await readFile(first[2])).checkpoints.at(-1);
    const extended = (from, into) => run(tank, { ...settings, targetTime: 60000, startCheckpoint, continuesResult: first[from], resultVersion: into });
    const whole = await extended(2, 2);
    await same(whole, await extended(2, 3));
    await same(whole, await extended(3, 3));
    const back = decodeResultFile(await readFile(await extended(3, 2)), { checkpoints: 'all' });
    const reference = decodeResultFile(await readFile(whole), { checkpoints: 'all' });
    assert.deepEqual(back.samples, reference.samples);
    assert.deepEqual(back.checkpoints.map(withoutUuid), reference.checkpoints.map(withoutUuid));
    // A block frame of 8 bytes, shorter than the 12 the scan reads of it and the 24 of a block's head, its check sum right (a check sum
    // guards against a torn write, not a made file): refused in words when the engine reads it back to extend it. The engine refused it
    // before too, later (the block's size check); reading the head past the frame on the way there is what it now does not do, which
    // only a sanitizer build would see.
    const short = join(directory, 'shortBlock.bin');
    const payload = Buffer.alloc(8);
    payload.writeBigUInt64LE(5000n, 0);
    const head = Buffer.alloc(12);
    head.write('B', 0, 'latin1');
    head.writeUInt32LE(payload.length, 4);
    head.writeUInt32LE(crc32(payload, crc32(head.subarray(0, 8))), 8);
    // Before the finished file's 12-byte trailer, where the engine's scan of the frames ends.
    const finished = await readFile(first[3]);
    await writeFile(short, Buffer.concat([finished.subarray(0, -12), head, payload, finished.subarray(-12)]));
    await assert.rejects(run(tank, { ...settings, targetTime: 60000, startCheckpoint, continuesResult: short, resultVersion: 3 }), /cannot be read/);

    // ---- Cut short ----
    const long = await run(tank, { globalTimeStep: 1, outputInterval: 1, targetTime: 20000, resultVersion: 3 });
    const complete = await openGrowingResult(long);
    const all = await complete.readSamples();
    await complete.close();
    const bytes = await readFile(long);
    let cuts = 0;
    for (let length = bytes.length - 1; length > 400; length -= Math.ceil(bytes.length / 97)) {
        const cut = join(directory, 'cut.bin');
        await copyFile(long, cut);
        await truncate(cut, length);
        const reader = await openGrowingResult(cut);
        assert.equal(reader.complete, false);
        const some = await reader.readSamples();
        assert.deepEqual(some, all.slice(0, some.length), `Cut at ${length}.`);
        if (some.length) assert.equal((await reader.readCheckpoint(Infinity)).time, some.at(-1).time);
        await reader.close();
        cuts += 1;
    }
    // Its last bytes one by one.
    for (let length = bytes.length - 1; length > bytes.length - 40; length -= 1) {
        const cut = join(directory, 'cut.bin');
        await writeFile(cut, bytes.subarray(0, length));
        const reader = await openGrowingResult(cut);
        assert.equal((await reader.readSamples()).length, all.length);
        await reader.close();
    }
    // A byte spoiled: what comes before it is read, and nothing of the frame it is in.
    const spoiled = Buffer.from(bytes.subarray(0, bytes.length - 20));
    spoiled[Math.floor(bytes.length / 2)] ^= 1;
    await writeFile(join(directory, 'spoiled.bin'), spoiled);
    const partial = await openGrowingResult(join(directory, 'spoiled.bin'));
    const left = await partial.readSamples();
    assert.deepEqual(left, all.slice(0, left.length));
    assert.ok(left.length > 0 && left.length < all.length);
    await partial.close();

    // ---- Killed, and followed while it grows ----
    const endless = await prepared(tank, { globalTimeStep: 1, outputInterval: 1, targetTime: 1e9, resultVersion: 3 });
    const child = spawn(executable, ['run', endless.input, '--configuration', endless.configuration, '--output', endless.output], { stdio: 'ignore' });
    const ended = new Promise((resolve) => child.once('exit', resolve));
    let following = null;
    for (let tries = 0; tries < 100 && !following; tries += 1) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        following = await openGrowingResult(endless.output).catch(() => null);
    }
    const counts = [];
    for (let look = 0; look < 6; look += 1) {
        await following.refresh();
        counts.push(following.metadata.sampleCount);
        await new Promise((resolve) => setTimeout(resolve, 150));
    }
    assert.ok(counts.every((count, index) => !index || count >= counts[index - 1]) && counts.at(-1) > counts[0], `It grows: ${counts.join(', ')}.`);
    child.kill('SIGKILL');
    await ended;
    await following.refresh();
    const killed = await openGrowingResult(endless.output);
    assert.equal(killed.complete, false);
    assert.equal(killed.metadata.sampleCount, following.metadata.sampleCount, 'Followed or opened afresh, the same.');
    const times = (await killed.readSamples({ maximumSamples: 1000 })).map(({ time }) => time);
    assert.ok(killed.metadata.sampleCount > 10000 && times.every((time, index) => !index || time > times[index - 1]));
    assert.equal((await killed.readNearestSample(5000)).time, 5000);
    const killedSamples = killed.metadata.sampleCount;
    await killed.close();
    await following.close();

    // ---- A slow run: what there is of a block is written every second, and the whole of it takes its place ----
    const slow = { globalTimeStep: 1, outputInterval: 1, targetTime: 350 };
    const paced = { ...slow, resultVersion: 3, pacing: { mode: 'limitedRatio', simulationSecondsPerWallSecond: 100 } };
    const slowRun = await prepared(tank, paced);
    const slowChild = spawn(executable, ['run', slowRun.input, '--configuration', slowRun.configuration, '--output', slowRun.output], { stdio: 'ignore' });
    const slowEnded = new Promise((resolve) => slowChild.once('exit', resolve));
    let partsSeen = 0;
    for (let look = 0; look < 60 && !partsSeen; look += 1) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        const reader = await openGrowingResult(slowRun.output).catch(() => null);
        partsSeen = reader?.metadata.sampleCount ?? 0;
        await reader?.close();
    }
    assert.ok(partsSeen > 0 && partsSeen < 350, `Some of it is there before its end (${partsSeen} samples).`);
    assert.equal(await slowEnded, 0);
    const slowReader = await openGrowingResult(slowRun.output);
    const fast = decodeResultFile(await readFile(await run(tank, slow)));
    assert.deepEqual(await slowReader.readSamples(), fast.samples, 'Each sample once.');
    assert.equal(slowReader.metadata.sampleCount, 351);
    await slowReader.close();
    // Extended, the engine reads the parts it was written in, as they are superseded.
    const slowStart = fast.checkpoints.at(-1);
    await same(await run(tank, { ...slow, targetTime: 400, startCheckpoint: slowStart, continuesResult: await run(tank, slow) }),
        await run(tank, { ...slow, targetTime: 400, startCheckpoint: slowStart, continuesResult: slowRun.output, resultVersion: 3 }));
    // Without its end, only its parts are left, and are enough.
    const slowBytes = await readFile(slowRun.output);
    await writeFile(join(directory, 'slowCut.bin'), slowBytes.subarray(0, slowBytes.length - 2500 - 351 * 8 * (fast.parts.length + fast.samples[0].states.length + 1)));
    const slowCut = await openGrowingResult(join(directory, 'slowCut.bin'));
    const slowLeft = await slowCut.readSamples();
    assert.ok(slowLeft.length > 100 && slowLeft.length < 351, `${slowLeft.length} samples in its parts.`);
    assert.deepEqual(slowLeft, fast.samples.slice(0, slowLeft.length));
    await slowCut.close();

    // ---- A spike, however few points ----
    const drawn = await openGrowingResult(long);
    const column = 1;
    const stateId = drawn.stateIds[column];
    const values = all.map(({ states }) => states[column].value);
    const asBefore = await openIndexedResult(await run(tank, { globalTimeStep: 1, outputInterval: 1, targetTime: 20000 }));
    for (const [from, to] of [[0, 20000], [1234, 17777], [4000, 4300]]) {
        for (const each of [1, 7, 16, 48, 100, 256, 512, 4096]) {
            const series = await drawn.readStretches(column, each, { startTime: from, endTime: to });
            assert.deepEqual([series.times[0], series.endTimes.at(-1)], [from, to]);
            for (let point = 0; point < series.low.length; point += 1) {
                const part = values.slice(series.times[point], series.endTimes[point] + 1);
                assert.deepEqual([series.low[point], series.high[point]], [Math.min(...part), Math.max(...part)]);
                if (point) assert.equal(series.times[point], series.endTimes[point - 1] + 1, 'Every sample is in one of them.');
            }
        }
        for (const reader of [drawn, asBefore]) {
            for (const maxPoints of [10, 37, 100, 400, 1999, 5000, 30000, Infinity]) {
                const [{ signalId, samples }, unknown] = await reader.readSeries([stateId, 999], { startTime: from, endTime: to, maxPoints });
                assert.deepEqual([signalId, unknown], [stateId, { signalId: 999, samples: [] }]);
                const expected = values.slice(from, to + 1);
                assert.ok(samples.length <= maxPoints, `${samples.length} points for ${maxPoints}.`);
                if (expected.length <= maxPoints) assert.deepEqual(samples.map(({ value }) => value), expected);
                assert.equal(Math.min(...samples.map(({ value }) => value)), Math.min(...expected));
                assert.equal(Math.max(...samples.map(({ value }) => value)), Math.max(...expected));
                assert.deepEqual([samples[0], samples.at(-1)], [{ time: from, value: values[from] }, { time: to, value: values[to] }]);
                assert.ok(samples.every(({ time }, index) => !index || time >= samples[index - 1].time));
            }
        }
        const [part] = await drawn.readPartSeries([0], { startTime: from, endTime: to, maxPoints: Infinity });
        assert.deepEqual(part.samples, all.slice(from, to + 1).map(({ time, parts }) => ({ time, value: parts[0] })));
        assert.deepEqual(await asBefore.readPartSeries([0], { startTime: from, endTime: to, maxPoints: Infinity }), [part]);
    }
    await asBefore.close();
    await drawn.close();

    // ---- As the app runs it: shown as it goes, its result read from its file, and kept as version 2 ----
    const engineOptions = { applicationPath: root, resourcesPath: '', packaged: false };
    if (executable === join(root, 'out', 'engine', basename(executable))) {
        const updates = [];
        const execution = await startEngineRun(JSON.stringify(tank), { name: 'Run', globalTimeStep: 1, outputInterval: 1, targetTime: 6000, pacing: { mode: 'limitedRatio', simulationSecondsPerWallSecond: 4000 } }, engineOptions,
            { retainResult: true, growing: true, onUpdate: (result) => updates.push(result) });
        const shown = await execution.completion;
        assert.equal((await readFile(execution.resultPath)).subarray(0, 4).toString('latin1'), 'KJR\x03');
        assert.ok(updates.some((update) => update.lifecycle === 'running' && update.snapshotMode === 'live' && update.samples.length), 'Shown as it goes.');
        assert.deepEqual([shown.lifecycle, shown.sampleCount, shown.samples.length, shown.checkpoints.length, shown.samples.at(-1).time], ['completed', 6001, 4000, 1, 6000]);
        const kept = await resultForProject(execution.resultPath, engineOptions);
        assert.equal(kept.subarray(0, 4).toString('latin1'), 'KJR\x02');
        assert.equal(decodeResultFile(kept).samples.length, 6001);
        const again = join(directory, 'kept.bin');
        await writeFile(again, kept);
        assert.deepEqual(await resultForProject(again, engineOptions), kept, 'One of version 2 already is kept as it is.');
        await writeFile(join(directory, 'torn.bin'), 'KJR\x03torn');
        await assert.rejects(resultForProject(join(directory, 'torn.bin'), engineOptions), /could not be prepared for saving: .*header that cannot be read/);
        await execution.cleanup();

        // One that fails part way (x' = x²) has its results up to there: in a file that is whole, with the reason it failed.
        const square = {
            format: 'konjugate', version: 1, metadata: { units: 'SI' }, sharedParameters: [], edges: [],
            nodes: [{
                id: 1, name: 'Square', position: [0, 0, 0], states: [{ id: 2, name: 'X', symbol: 'x', initialValue: 1, unit: '' }],
                sourceTerms: [{
                    id: 3, state: 'x', expression: 'x*x', parameters: [],
                    expressionModel: { latex: 'x x', bindings: [{ kind: 'state', stateId: 2, symbol: 'x' }], output: { stateId: 2 }, mathJson: ['Multiply', 'x', 'x'] }
                }]
            }]
        };
        const failing = await startEngineRun(JSON.stringify(square), { name: 'Run', globalTimeStep: 0.01, outputInterval: 0.01, targetTime: 5 }, engineOptions, { retainResult: true, growing: true, onUpdate() {} });
        const failed = await failing.completion.then(() => null, (error) => error);
        assert.match(failed.message, /non-finite/);
        const { partial } = failed;
        const failedReader = await openGrowingResult(failing.resultPath);
        assert.equal(failedReader.complete, true);
        assert.deepEqual([partial.lifecycle, partial.sampleCount], ['stopped', failedReader.metadata.sampleCount]);
        assert.ok(partial.sampleCount > 100 && partial.availableResultTime > 1 && partial.availableResultTime < 2);
        assert.deepEqual([partial.samples.at(-1).time, partial.checkpoints[0].time], [partial.availableResultTime, partial.availableResultTime]);
        await failedReader.close();
        assert.equal(decodeResultFile(await resultForProject(failing.resultPath, engineOptions)).samples.length, partial.sampleCount);
        await failing.cleanup();

        // So has one whose engine was killed; and one that failed before it had any has nothing.
        const doomed = await startEngineRun(JSON.stringify(tank), { name: 'Run', globalTimeStep: 1, outputInterval: 1, targetTime: 1e9 }, engineOptions, { retainResult: true, growing: true, onUpdate() {} });
        await new Promise((resolve) => setTimeout(resolve, 1500));
        doomed.cancel();
        const cut = (await doomed.completion.then(() => null, (error) => error)).partial;
        assert.equal(cut.lifecycle, 'stopped');
        assert.ok(cut.sampleCount > 1000 && cut.availableResultTime === cut.sampleCount - 1 && cut.samples.length === 4000);
        const keptCut = decodeResultFile(await resultForProject(doomed.resultPath, engineOptions), { maximumSamples: 4000 });
        assert.deepEqual([keptCut.lifecycle, keptCut.availableResultTime, keptCut.sampleCount, keptCut.samples.at(-1).time], ['stopped', cut.availableResultTime, cut.sampleCount, cut.availableResultTime]);
        await doomed.cleanup();
        const none = await startEngineRun('{}', { name: 'Run', globalTimeStep: 1, outputInterval: 1, targetTime: 5 }, engineOptions, { retainResult: true, growing: true, onUpdate() {} });
        assert.equal((await none.completion.then(() => null, (error) => error)).partial, undefined);
    }

    // ---- Memory ----
    let memory = '';
    if (process.platform !== 'win32') {
        const peak = async (targetTime) => {
            const paths = await prepared(tank, { globalTimeStep: 1, outputInterval: 1, targetTime, resultVersion: 3 });
            const done = spawnSync('/usr/bin/time', [process.platform === 'darwin' ? '-l' : '-v', executable, 'run', paths.input, '--configuration', paths.configuration, '--output', paths.output], { encoding: 'utf8' });
            if (done.status !== 0) return null; // no such command here
            return process.platform === 'darwin' ? Number(done.stderr.match(/(\d+)\s+maximum resident/)[1]) / 1048576 : Number(done.stderr.match(/Maximum resident[^:]*: (\d+)/)[1]) / 1024;
        };
        const [short, longer] = [await peak(86400), await peak(604800)];
        if (short && longer) {
            assert.ok(longer < short * 1.1 + 2, `A day took ${short.toFixed(1)} MB, a week ${longer.toFixed(1)} MB.`);
            memory = `, a day in ${short.toFixed(0)} MB and a week in ${longer.toFixed(0)} MB`;
        }
    }
    console.log(`Growing results: ${compared.runs} runs the same as version 2 to the bit (${compared.samples} samples), extended from either into either, opened after ${cuts + 39} cuts and a kill (${killedSamples} samples)${memory}.`);
} finally {
    await rm(directory, { recursive: true, force: true });
}
