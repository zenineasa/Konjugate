// Copyright © 2027 Zenin Easa Panthakkalakath

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

// The engine's zip archive (Windows) and wheel are the same bytes wherever they are packed: fflate writes a zip entry's time from the
// local getters, so the same SOURCE_DATE_EPOCH must give the same entry in every time zone, and one before 1980 the earliest a zip says.
const entryTime = (zone, seconds) => spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { zipSync, unzipSync } from 'fflate';
    import { zipTime } from './scripts/packEngineArchive.mjs';
    const bytes = zipSync({ a: [new Uint8Array([1]), { mtime: zipTime(${seconds}) }] });
    process.stdout.write(Buffer.from(bytes.subarray(10, 14)).toString('hex'));
`], { cwd: new URL('..', import.meta.url), encoding: 'utf8', env: { ...process.env, TZ: zone } });

test('a zip entry\'s time is the same in every time zone, and SOURCE_DATE_EPOCH=0 packs', () => {
    const times = ['UTC', 'Pacific/Kiritimati', 'America/Los_Angeles'].map((zone) => entryTime(zone, 1767225600));
    for (const time of times) assert.equal(time.status, 0, time.stderr);
    assert.equal(new Set(times.map((time) => time.stdout)).size, 1);
    // 2026-01-01 00:00:00: DOS time 0, date ((2026 - 1980) << 9) | (1 << 5) | 1.
    assert.equal(times[0].stdout, Buffer.from([0, 0, ...new Uint8Array(new Uint16Array([(46 << 9) | (1 << 5) | 1]).buffer)]).toString('hex'));
    const earliest = entryTime('America/Los_Angeles', 0);
    assert.equal(earliest.status, 0, earliest.stderr);
    assert.equal(earliest.stdout, Buffer.from([0, 0, ...new Uint8Array(new Uint16Array([(0 << 9) | (1 << 5) | 1]).buffer)]).toString('hex'));
});
