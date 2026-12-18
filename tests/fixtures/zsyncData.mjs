/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Two versions of a file for the zsync client's tests (tests/zsyncUpdate.test.mjs), made from a fixed seed so that the control file made
// once from the new one with zsync's own zsyncmake (tests/fixtures/zsync/new.zsync) describes exactly what the tests make again. The new
// version has what a new AppImage has against an old one: bytes inserted (every later block shifted), a stretch replaced, bytes removed,
// new bytes at the end, and a run of zeros (many identical blocks); its length is not a whole number of blocks.
//
// To make the control file again, after changing anything here:
//   node -e "import('./tests/fixtures/zsyncData.mjs').then(({ zsyncVersions }) => require('fs').writeFileSync('/tmp/new.bin', zsyncVersions().newer))"
//   zsyncmake -b 1024 -u new.bin -o tests/fixtures/zsync/new.zsync /tmp/new.bin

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
