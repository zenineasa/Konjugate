/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Two versions of a file for the zsync client's tests (tests/zsyncUpdate.test.mjs), made from a fixed seed so that the control file made
// once from the new one with zsync's own zsyncmake (tests/fixtures/zsync/new.zsync) describes exactly what the tests make again. The new
// version has what a new AppImage has against an old one: bytes inserted (every later block shifted), a stretch replaced, bytes removed,
// new bytes at the end, and a run of zeros (many identical blocks); its length is not a whole number of blocks.
//
// To make the control file again, after changing anything here:
//   node -e "import('./tests/fixtures/zsyncData.mjs').then(({ zsyncVersions }) => require('fs').writeFileSync('/tmp/new.bin', zsyncVersions().newer))"
//   zsyncmake -b 1024 -u new.bin -o tests/fixtures/zsync/new.zsync /tmp/new.bin

import { createHash } from 'node:crypto';
import { md4Fallback, rsumBlock } from '../../src/zsyncUpdate.mjs';

function bytesFrom(seed, length) {
    let state = seed >>> 0 || 1;
    const bytes = new Uint8Array(length);
    for (let index = 0; index < length; index += 1) {
        state ^= state << 13; state >>>= 0;
        state ^= state >>> 17;
        state ^= state << 5; state >>>= 0;
        bytes[index] = state & 0xff;
    }
    return bytes;
}

export function zsyncVersions() {
    const older = bytesFrom(1, 1_000_000);
    older.fill(0, 300_000, 340_000);
    const parts = [
        older.subarray(0, 100_000), bytesFrom(2, 777), older.subarray(100_000, 400_000), bytesFrom(3, 5_000),
        older.subarray(405_000, 600_000), older.subarray(603_000), bytesFrom(4, 12_345)
    ];
    const newer = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of parts) { newer.set(part, at); at += part.length; }
    return { older, newer };
}

// zsync 0.6.2's layout, as make.c writes it, for a test of the AppImage's case: the last `rsumBytes` of [a, b] and the first
// `checksumBytes` of the MD4 of each block, the last one zero-padded, and the whole file's SHA-1.
export function control062(data, { blocksize, seqMatches, rsumBytes, checksumBytes, url = 'new.bin' }) {
    const header = `zsync: 0.6.2\nFilename: new.bin\nBlocksize: ${blocksize}\nLength: ${data.length}\nHash-Lengths: ${seqMatches},${rsumBytes},${checksumBytes}\nURL: ${url}\nSHA-1: ${createHash('sha1').update(data).digest('hex')}\n\n`;
    const blocks = Math.ceil(data.length / blocksize);
    const table = new Uint8Array(blocks * (rsumBytes + checksumBytes));
    for (let block = 0; block < blocks; block += 1) {
        const padded = new Uint8Array(blocksize);
        padded.set(data.subarray(block * blocksize, (block + 1) * blocksize));
        const { a, b } = rsumBlock(padded, 0, blocksize);
        const sum = [a >> 8, a & 0xff, b >> 8, b & 0xff];
        const at = block * (rsumBytes + checksumBytes);
        table.set(sum.slice(4 - rsumBytes), at);
        table.set(md4Fallback(padded).subarray(0, checksumBytes), at + rsumBytes);
    }
    return Buffer.concat([Buffer.from(header), table]);
}
