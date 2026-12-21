/* Copyright © 2026 Zenin Easa Panthakkalakath */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { applyZsyncUpdate, md4Fallback, parseZsyncControl, rsumBlock } from '../src/zsyncUpdate.mjs';
import { control062, zsyncVersions } from './fixtures/zsyncData.mjs';

// The AppImage's zsync update (src/zsyncUpdate.mjs, docs/proposals/autoUpdates.md): a file brought to a new version from the blocks it
// already has and ranges fetched from a server, against a control file made by zsync's own zsyncmake (tests/fixtures/zsync/new.zsync) and
// against one in zsync 0.6.2's layout with paired 2-byte weak sums, which is what an AppImage's .zsync is.

const hex = (bytes) => Buffer.from(bytes).toString('hex');
const fixtureControl = () => readFile(join(import.meta.dirname, 'fixtures', 'zsync', 'new.zsync'));

test('MD4 is RFC 1320\'s, for the copies of Node that have none of their own', () => {
    for (const [text, digest] of [
        ['', '31d6cfe0d16ae931b73c59d7e0c089c0'], ['a', 'bde52cb31de33e46245e05fbdbd6fb24'], ['abc', 'a448017aaf21d8525fc10ae87aa6729d'],
        ['message digest', 'd9130a8164549fe818874806e1c7014b'], ['1234567890'.repeat(8), 'e33b4ddc9c38f2199c3e7b164fcc0536']
    ]) assert.equal(hex(md4Fallback(new TextEncoder().encode(text))), digest, JSON.stringify(text));
});

test('a control file made by zsyncmake is read: its header, and the first block\'s sums as zsync works them out', async () => {
    const control = parseZsyncControl(await fixtureControl());
    const { newer } = zsyncVersions();
    assert.deepEqual([control.blocksize, control.length, control.blockCount, control.seqMatches, control.rsumBytes, control.checksumBytes], [1024, newer.length, Math.ceil(newer.length / 1024), 1, 4, 16]);
    assert.deepEqual(control.fileDigest, { algorithm: 'sha256', hex: createHash('sha256').update(newer).digest('hex') });
    const { a, b } = rsumBlock(newer, 0, 1024);
    assert.deepEqual([control.weakA[0], control.weakB[0]], [a, b]);
    assert.equal(hex(control.strong.subarray(0, 16)), hex(md4Fallback(newer.subarray(0, 1024))));
});

// A server for the new file and its control file, which answers a range request as GitHub's release assets do (206 and the bytes), and
// counts the bytes of the file it sent.
async function serve(files, { ignoreRanges = false, failFirst = 0 } = {}) {
    let sent = 0;
    let failures = failFirst;
    const server = createServer((request, response) => {
        // A release's files are redirected elsewhere, as GitHub's are: the new file's address is the control file's, not the redirect's.
        if (request.url.startsWith('/releases/')) { response.writeHead(302, { Location: `/signed/${request.url.slice('/releases/'.length)}?token=1` }); response.end(); return; }
        // A signed address is good only as the redirect gave it, with its token; a name put beside it is not a file there.
        const signed = /^\/signed(\/[^?]+)\?token=1$/.exec(request.url);
        const body = request.url.startsWith('/signed/') ? (signed ? files[signed[1]] : null) : files[request.url];
        if (!body && request.url.startsWith('/signed/')) { response.writeHead(618); response.end(); return; }
        // The first `failFirst` range requests answered with a status no server should send, as GitHub's file servers once did.
        if (request.headers.range && failures > 0) { failures -= 1; response.writeHead(618); response.end('try again'); return; }
        if (!body) { response.writeHead(404); response.end(); return; }
        const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? '');
        if (range && !ignoreRanges) {
            const part = body.subarray(Number(range[1]), Number(range[2]) + 1);
            sent += part.length;
            response.writeHead(206, { 'Content-Range': `bytes ${range[1]}-${range[2]}/${body.length}`, 'Content-Length': part.length });
            response.end(part);
            return;
        }
        if (!request.url.endsWith('.zsync')) sent += body.length;
        response.writeHead(200, { 'Content-Length': body.length });
        response.end(body);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return { base: `http://127.0.0.1:${server.address().port}`, get sent() { return sent; }, close: () => new Promise((resolve) => server.close(resolve)) };
}

async function update(localBytes, files, options = {}) {
    const directory = await mkdtemp(join(tmpdir(), 'konjugate-zsync-'));
    const server = await serve(files, options);
    try {
        const localPath = join(directory, 'old.bin');
        const outputPath = join(directory, 'new.bin.part');
        await writeFile(localPath, localBytes);
        const result = await applyZsyncUpdate({ controlUrl: `${server.base}${options.redirected ? '/releases' : ''}/new.zsync`, localPath, outputPath, md4: md4Fallback, retry: { attempts: 4, pauseMs: 5 } });
        return { result, output: new Uint8Array(await readFile(outputPath)), sent: server.sent };
    } finally {
        await server.close();
        await rm(directory, { recursive: true, force: true });
    }
}

test('the old version is brought to the new one from its own blocks and a few ranges, with zsyncmake\'s control file', async () => {
    const { older, newer } = zsyncVersions();
    const { result, output, sent } = await update(older, { '/new.zsync': await fixtureControl(), '/new.bin': newer });
    assert.ok(Buffer.from(output).equals(Buffer.from(newer)), 'The new file, byte for byte.');
    assert.equal(sent, result.fetched, 'Only what it said it fetched was sent.');
    assert.ok(result.fetched < newer.length * 0.1, `${result.fetched} of ${newer.length} bytes fetched`);
});

test('in zsync 0.6.2\'s layout with paired 2-byte weak sums, as an AppImage\'s is, the same', async () => {
    const { older, newer } = zsyncVersions();
    const control = control062(newer, { blocksize: 1024, seqMatches: 2, rsumBytes: 2, checksumBytes: 5 });
    assert.deepEqual(Object.values((({ seqMatches, rsumBytes, checksumBytes, aMask }) => ({ seqMatches, rsumBytes, checksumBytes, aMask }))(parseZsyncControl(control))), [2, 2, 5, 0]);
    const { result, output } = await update(older, { '/new.zsync': control, '/new.bin': newer });
    assert.ok(Buffer.from(output).equals(Buffer.from(newer)));
    assert.ok(result.fetched < newer.length * 0.1, `${result.fetched} of ${newer.length} bytes fetched`);
});

test('a file already the new version fetches nothing; an unrelated one fetches all but the blocks of zeros; both end as the new version', async () => {
    const { newer } = zsyncVersions();
    const files = { '/new.zsync': await fixtureControl(), '/new.bin': newer };
    const same = await update(newer, files);
    assert.equal(same.result.fetched, 0);
    assert.ok(Buffer.from(same.output).equals(Buffer.from(newer)));
    // Everything is fetched but the new file's blocks of zeros, which the zeros read after the local file's end supply (as zsync's do).
    const unrelated = await update(new Uint8Array(200_000).fill(7), files);
    let zeroBlocks = 0;
    for (let block = 0; block * 1024 < newer.length; block += 1) if (newer.subarray(block * 1024, (block + 1) * 1024).every((byte) => byte === 0)) zeroBlocks += 1;
    assert.ok(zeroBlocks > 30);
    assert.equal(unrelated.result.fetched, newer.length - zeroBlocks * 1024);
    assert.ok(Buffer.from(unrelated.output).equals(Buffer.from(newer)));
});

test('a server that ignores the range is refused, not downloaded whole; a file that does not match its hash is refused', async () => {
    const { older, newer } = zsyncVersions();
    await assert.rejects(update(older, { '/new.zsync': await fixtureControl(), '/new.bin': newer }, { ignoreRanges: true }), /not given in parts/);
    // A byte in the new bytes at the end, which the old version does not have and so must be fetched.
    const spoiled = Uint8Array.from(newer);
    spoiled[newer.length - 5_000] ^= 0xff;
    await assert.rejects(update(older, { '/new.zsync': await fixtureControl(), '/new.bin': spoiled }), /does not match the release's checksum/);
});

test('through a redirect, as GitHub serves a release\'s files, the new file is asked for beside the control file\'s address, not the redirect\'s', async () => {
    const { older, newer } = zsyncVersions();
    const control = Buffer.from(Buffer.from(await fixtureControl()).toString('latin1').replace('URL: new.bin', 'URL: wanted.bin'), 'latin1');
    // Only /releases/wanted.bin (redirected to /signed/wanted.bin) is the new file; /signed/new.zsync's sibling would be a wrong guess.
    const { output } = await update(older, { '/new.zsync': control, '/wanted.bin': newer }, { redirected: true });
    assert.ok(Buffer.from(output).equals(Buffer.from(newer)));
});

test('a range answered with an odd status is asked again, and the update completes; one that keeps failing is refused', async () => {
    const { older, newer } = zsyncVersions();
    const files = { '/new.zsync': await fixtureControl(), '/new.bin': newer };
    const recovered = await update(older, files, { failFirst: 2 });
    assert.ok(Buffer.from(recovered.output).equals(Buffer.from(newer)));
    await assert.rejects(update(older, files, { failFirst: 1_000 }), /status 618/);
});

test('a control file that is cut short, or that needs what this does not read, is refused in words', async () => {
    const control = await fixtureControl();
    assert.throws(() => parseZsyncControl(control.subarray(0, control.length - 100)), /cut short/);
    const text = Buffer.from(control).toString('latin1').replace('Safe: File-Hash,Strong-Hash-Algorithm', 'Safe: File-Hash,Strong-Hash-Algorithm,Zmap');
    assert.throws(() => parseZsyncControl(Buffer.from(text, 'latin1')), /needs Zmap/);
});

// ---- An update stopped part way, and continued (as `wget -c` does)

test('an update stopped after some ranges keeps them, and the next attempt fetches only the rest and ends as the new file', async (context) => {
    const { newer } = zsyncVersions();
    // Unrelated to the new file, so there are many ranges to fetch, one at a time here.
    const older = new Uint8Array(200_000).fill(7);
    const directory = await mkdtemp(join(tmpdir(), 'konjugate-zsync-'));
    const server = await serve({ '/new.zsync': await fixtureControl(), '/new.bin': newer });
    context.after(async () => { await server.close(); await rm(directory, { recursive: true, force: true }); });
    const localPath = join(directory, 'old.bin');
    const outputPath = join(directory, 'new.bin.part');
    await writeFile(localPath, older);
    const options = { controlUrl: `${server.base}/new.zsync`, localPath, outputPath, md4: md4Fallback, concurrency: 1, retry: { attempts: 1, pauseMs: 1 } };
    const controller = new AbortController();
    let stoppedAt = 0;
    await assert.rejects(applyZsyncUpdate({ ...options, signal: controller.signal, onProgress: ({ phase, done }) => {
        if (phase === 'downloading' && done > 0 && !controller.signal.aborted) { stoppedAt = done; controller.abort(); }
    } }));
    assert.ok(stoppedAt > 0);
    const record = JSON.parse(await readFile(`${outputPath}.ranges`, 'utf8'));
    assert.equal(record.done.length, 1, 'the range that came is recorded');
    const sentBefore = server.sent;
    const progress = [];
    const result = await applyZsyncUpdate({ ...options, onProgress: (step) => progress.push(step) });
    assert.ok(Buffer.from(await readFile(outputPath)).equals(Buffer.from(newer)), 'The new file, byte for byte.');
    assert.equal(server.sent - sentBefore, result.fetched - stoppedAt, 'Only the rest was fetched.');
    assert.deepEqual(progress.find((step) => step.phase === 'downloading'), { phase: 'downloading', done: stoppedAt, total: result.fetched }, 'Progress starts where it stopped.');
    await assert.rejects(readFile(`${outputPath}.ranges`), { code: 'ENOENT' }, 'the record goes once the file is whole');
});

test('ranges kept for another release are not used, and a continued file that does not match its hash is marked corrupt', async (context) => {
    const { older, newer } = zsyncVersions();
    const directory = await mkdtemp(join(tmpdir(), 'konjugate-zsync-'));
    const server = await serve({ '/new.zsync': await fixtureControl(), '/new.bin': newer });
    context.after(async () => { await server.close(); await rm(directory, { recursive: true, force: true }); });
    const localPath = join(directory, 'old.bin');
    const outputPath = join(directory, 'new.bin.part');
    await writeFile(localPath, older);
    const options = { controlUrl: `${server.base}/new.zsync`, localPath, outputPath, md4: md4Fallback, retry: { attempts: 1, pauseMs: 1 } };
    // A record of another control file: every range is fetched afresh.
    await writeFile(outputPath, new Uint8Array(newer.length).fill(9));
    await writeFile(`${outputPath}.ranges`, JSON.stringify({ control: 'another release', done: ['0-1024'] }));
    const fresh = await applyZsyncUpdate(options);
    assert.equal(server.sent, fresh.fetched);
    assert.ok(Buffer.from(await readFile(outputPath)).equals(Buffer.from(newer)));
    // A record that claims every range of this release, over bytes that are not them: the hash catches it.
    const control = await fixtureControl();
    const missing = await (async () => {
        const { parseZsyncControl: parse, missingRanges, matchLocalFile } = await import('../src/zsyncUpdate.mjs');
        const parsed = parse(control);
        return missingRanges(parsed, await matchLocalFile(parsed, localPath, { md4: md4Fallback }));
    })();
    await writeFile(outputPath, new Uint8Array(newer.length).fill(9));
    await writeFile(`${outputPath}.ranges`, JSON.stringify({ control: createHash('sha256').update(control).digest('hex'), done: missing.map((range) => `${range.start}-${range.end}`) }));
    const sentBefore = server.sent;
    await assert.rejects(applyZsyncUpdate(options), (error) => error.corrupt === true && /does not match the release's checksum/.test(error.message));
    assert.equal(server.sent, sentBefore, 'nothing was fetched for it');
});
