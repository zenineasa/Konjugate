/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A live twin's record (src/twinRecord.mjs): every reading the twin took and its model's line, written by its engine and read back, whatever
// happens to the engine meanwhile; and the twin's moves the same with a record as without, and when the record cannot be written.
//
// Run manually (after `npm run build:engine`):
//   node tests/engine/twinRecord.mjs [path/to/konjugateEngine]

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { ColumnCache } from '../../src/columnCache.mjs';
import { TwinRecord } from '../../src/twinRecord.mjs';
import { formatDataLog } from '../../src/dataLogFormat.mjs';
import { LiveTwin } from '../../src/liveTwinHost.mjs';
import { WindowSession } from '../../src/windowSession.mjs';
import { heaterPowerParameterId, tankRigProject } from '../../scripts/generateTankRigModel.mjs';

const root = join(import.meta.dirname, '..', '..');
const executable = process.argv[2] ?? join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
const engineParentDirectory = dirname(dirname(executable));
const engineOptions = basename(engineParentDirectory) === 'out'
    ? { applicationPath: dirname(engineParentDirectory), resourcesPath: '', packaged: false }
    : { applicationPath: '', resourcesPath: engineParentDirectory, packaged: true };
const directory = await mkdtemp(join(tmpdir(), 'konjugateTwinRecord-'));
const temperature = 2;
const heatLoss = 10;

const observation = (signal, time, value, extra = {}) => ({ signal, time: 1000 + time, value, quality: 'good', revision: 0, ...extra });
const readingsOf = (from, to) => Array.from({ length: to - from }, (_, index) => from + index).flatMap((time) => [
    observation('power', time, time % 700 < 300 ? 1500 : 0), observation('level', time + 0.25, 300 + Math.sin(time / 300) * 4 + (time === 2222 ? 90 : 0))
]);
const twin = (record, options = {}) => new WindowSession({
    document: tankRigProject(), header: { signals: [{ name: 'power', role: 'input', unit: 'W' }, { name: 'level', role: 'output', unit: 'K' }] },
    mapping: [{ signal: 'power', role: 'input', parameterId: heaterPowerParameterId }, { signal: 'level', role: 'output', stateId: temperature }],
    window: 120, stride: 20, horizon: 60, timeStep: 1, tolerances: { level: 1 }, engineOptions, record, ...options
});
const made = (base, onFailure = null) => new TwinRecord({ base: join(directory, base), signals: ['power', 'level'], cache: new ColumnCache(8 << 20), onFailure });
const outcome = (cycles) => cycles.map(({ index, anchor, now, restored, jumps, window, forecast, model, inferred, trends }) => ({ index, anchor, now, restored, jumps, window, forecast, model, inferred, trends }));

try {
    // ---- With a record, the moves are the same; and what is read back is what was read, and what the model did ----
    for (const options of [{}, { corrections: { level: { estimate: true, noise: 0.2 } } }]) {
        const name = options.corrections ? 'estimated' : 'plain';
        const plain = twin(null, options);
        const record = made(name);
        const recorded = twin(record, options);
        const last = options.corrections ? 1250 : 4000;
        for (let from = 0; from < last; from += 250) {
            for (const session of [plain, recorded]) {
                session.push(readingsOf(from, from + 250));
                await session.idle();
            }
        }
        assert.deepEqual(outcome(recorded.cycles), outcome(plain.cycles));
        const while_ = await record.readSeries(['level'], { maxPoints: Infinity });
        assert.equal(while_[0].samples.length, last, 'Read while it goes, what has not reached the file included.');
        await recorded.close();
        await plain.close();
        const [power, level, line] = await record.readSeries(['power', 'level', `model:${temperature}`], { maxPoints: Infinity });
        const all = readingsOf(0, last);
        assert.deepEqual(power.samples, all.filter(({ signal }) => signal === 'power').map(({ time, value }) => ({ time: time - 1000, value })));
        assert.deepEqual(level.samples, all.filter(({ signal }) => signal === 'level').map(({ time, value }) => ({ time: time - 1000, value })));
        // The model's line: the stretch each move added, as its move ran it.
        const expected = [];
        for (const cycle of recorded.cycles) for (const sample of cycle.model.level) if (sample.time > (expected.at(-1)?.time ?? 0) && sample.time <= cycle.now + 1e-9) expected.push(sample);
        assert.deepEqual(line.samples, expected);
        if (name === 'plain') {
            const [few] = await record.readSeries(['level'], { maxPoints: 100 });
            assert.ok(few.samples.length <= 100 && Math.max(...few.samples.map(({ value }) => value)) > 380, 'A spike of one reading is in what is drawn.');
            const [part] = await record.readSeries(['level'], { startTime: 1000, endTime: 1100, maxPoints: Infinity });
            assert.deepEqual(part.samples, level.samples.filter(({ time }) => time >= 1000 && time <= 1100));
            assert.deepEqual(await record.readSeries(['nothing', 'model:99']), [{ name: 'nothing', samples: [] }, { name: 'model:99', samples: [] }]);
        }
        assert.equal(record.paths.length, 1);
        assert.ok(await record.size() > 10000);
        await record.close();
    }

    // ---- Late, corrected, taken back and bad readings ----
    {
        const record = made('late');
        const session = twin(record);
        const all = readingsOf(0, 600).filter(({ signal, time }) => !(signal === 'level' && time === 1300.25));
        session.push(all);
        session.push([observation('level', 300.25, 5), observation('level', 400.25, 7, { revision: 1 }), observation('level', 450.25, 0, { quality: 'bad', revision: 1 }),
            observation('level', 460.1, 1, { quality: 'bad' }), ...readingsOf(600, 700)]);
        await session.idle();
        await session.close();
        const [level] = await record.readSeries(['level'], { maxPoints: Infinity });
        const at = (time) => level.samples.find((sample) => sample.time === time)?.value;
        assert.deepEqual([at(300.25), at(400.25), at(450.25), at(460.1)], [5, 7, undefined, undefined]);
        assert.ok(level.samples.every(({ time }, index) => !index || time > level.samples[index - 1].time));
        assert.equal(level.samples.length, 699, 'All of 700 but the one taken back.');
        await record.close();
    }

    // ---- Whatever happens to the engine: it dies, values are refitted, the model changes ----
    {
        const record = made('restarts');
        const session = twin(record);
        const plain = twin(null);
        const both = async (act) => { for (const each of [session, plain]) await act(each); };
        const feed = (from, to) => both(async (each) => { each.push(readingsOf(from, to)); await each.idle(); });
        await feed(0, 800);
        await both((each) => each.engine.kill());
        await feed(800, 1500);
        await both((each) => each.applyRefit({ values: [{ parameterId: heatLoss, value: 30 }], cycle: each.cycles.at(-1).index }));
        await feed(1500, 2200);
        const changed = tankRigProject();
        changed.nodes[0].states[0].initialValue += 1;
        await both((each) => each.applyModel(structuredClone(changed)));
        await feed(2200, 3000);
        assert.deepEqual(outcome(session.cycles), outcome(plain.cycles));
        await both((each) => each.close());
        assert.ok(record.paths.length >= 4, `A file for each engine (${record.paths.length}).`);
        const [power, level, line] = await record.readSeries(['power', 'level', `model:${temperature}`], { maxPoints: Infinity });
        assert.deepEqual(level.samples.map(({ time }) => time), readingsOf(0, 3000).filter(({ signal }) => signal === 'level').map(({ time }) => time - 1000), 'Every reading, once.');
        assert.equal(power.samples.length, 3000);
        assert.ok(line.samples.length > 2400 && line.samples.every(({ time }, index) => !index || time > line.samples[index - 1].time));
        await record.close();
    }

    // ---- When it cannot be written ----
    {
        const failures = [];
        const record = new TwinRecord({ base: join(directory, 'no such folder', 'record'), signals: ['power', 'level'], cache: new ColumnCache(1 << 20), onFailure: (message) => failures.push(message) });
        const session = twin(record);
        const plain = twin(null);
        for (const each of [session, plain]) {
            each.push(readingsOf(0, 600));
            await each.idle();
        }
        assert.deepEqual(outcome(session.cycles), outcome(plain.cycles), 'The twin runs on.');
        assert.equal(failures.length, 1);
        assert.match(failures[0], /could not be created/);
        assert.deepEqual(await record.readSeries(['level']), [{ name: 'level', samples: [] }]);
        for (const each of [session, plain]) await each.close();
        await record.close();
    }
    // ---- As the app keeps it: read once the twin has played its log, and let go of without a word to the window, which may have another ----
    {
        const events = [];
        const { window, stride, horizon, timeStep, tolerances, mapping } = twin(null);
        const log = formatDataLog({ header: { source: 'test', epoch: Date.parse('2026-12-01T00:00:00Z'), signals: [{ name: 'power', unit: 'W', role: 'input' }, { name: 'level', unit: 'K', role: 'output' }] },
            observations: readingsOf(0, 600).map((reading) => ({ ...reading, time: reading.time - 1000 })) });
        const live = new LiveTwin({ document: tankRigProject(), mapping, window, stride, horizon, timeStep, tolerances }, { kind: 'recording', content: log, speed: Infinity }, engineOptions,
            (event) => events.push(event), { base: join(directory, 'live'), cache: new ColumnCache(1 << 20) });
        for (let waited = 0; waited < 60000 && !events.some(({ type }) => type === 'ended' || type === 'error'); waited += 50) await new Promise((resolve) => setTimeout(resolve, 50));
        assert.deepEqual(events.filter(({ type }) => type !== 'cycle').map(({ type, reason }) => [type, reason]), [['ended', 'played']]);
        assert.equal((await live.record.readSeries(['level'], { maxPoints: Infinity }))[0].samples.length, 600);
        const said = events.length;
        await live.stop({ quiet: true });
        assert.equal(events.length, said, 'Let go of quietly.');
        assert.equal((await live.record.readSeries(['level'], { maxPoints: Infinity }))[0].samples.length, 600, 'Its record is still there to read.');
        await live.record.close();
    }
    console.log('Twin record: the moves are the same with one as without, estimated or not; every reading and the model\'s line read back, late and corrected ones in their place, over an engine that died, a refit and a changed model; and the twin runs on when it cannot be written.');
} finally {
    await rm(directory, { recursive: true, force: true });
}
