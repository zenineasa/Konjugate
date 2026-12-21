/* Copyright © 2026 Zenin Easa Panthakkalakath */

// An AppImage updated in place from its zsync delta (docs/proposals/autoUpdates.md, "The AppImage"): the release's .zsync control file
// describes the new AppImage block by block; every block the running AppImage already holds is copied from it, and only the rest is
// fetched, by HTTP range requests against the release's asset. The format and the checksums are zsync 0.6.2's own (the zsyncmake that
// appimagetool runs writes them), read from its source:
//
//   a header of "Key: value" lines, a blank line, then for each block of `Blocksize` bytes (the last zero-padded): the last `rsumBytes`
//   of its weak checksum [a, b] (two 16-bit sums, big-endian), then the first `checksumBytes` of its MD4. With `seqMatches` 2, a block is
//   taken as matched only when the block after it matches right after it too, which is what makes 2-byte weak sums usable.
//
//   parseZsyncControl(bytes)                          the control file: its header and its block table
//   matchLocalFile(control, path, { md4 })            for each block, the offset in the local file that holds it, or -1
//   missingRanges(control, known)                     the byte ranges to fetch
//   applyZsyncUpdate({ controlUrl, localPath, outputPath, … })   all of it: the new file written, checked against the control file's hash;
//                                                                 a stopped attempt's fetched ranges kept, for the next to continue
//
// Nothing here knows about Electron; the update flow (src/main.mjs) calls applyZsyncUpdate and renames the result into place.

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, readFile, rm, stat, writeFile } from 'node:fs/promises';

// ---- MD4 (RFC 1320). Electron's Node has it (BoringSSL); plain Node's OpenSSL 3 does not, so the tests and any plain-Node run use this.

function md4Fallback(data) {
    const length = data.length;
    const padded = new Uint8Array((((length + 8) >> 6) + 1) << 6);
    padded.set(data);
    padded[length] = 0x80;
    const bits = length * 8;
    const view = new DataView(padded.buffer);
    view.setUint32(padded.length - 8, bits >>> 0, true);
    view.setUint32(padded.length - 4, Math.floor(bits / 0x100000000), true);
    let a = 0x67452301; let b = 0xefcdab89; let c = 0x98badcfe; let d = 0x10325476;
    const x = new Uint32Array(16);
    const rotate = (value, shift) => (value << shift) | (value >>> (32 - shift));
    for (let offset = 0; offset < padded.length; offset += 64) {
        for (let index = 0; index < 16; index += 1) x[index] = view.getUint32(offset + index * 4, true);
        const [aa, bb, cc, dd] = [a, b, c, d];
        const f = (p, q, r) => (p & q) | (~p & r);
        const g = (p, q, r) => (p & q) | (p & r) | (q & r);
        const h = (p, q, r) => p ^ q ^ r;
        for (const index of [0, 4, 8, 12]) {
            a = rotate((a + f(b, c, d) + x[index]) | 0, 3); d = rotate((d + f(a, b, c) + x[index + 1]) | 0, 7);
            c = rotate((c + f(d, a, b) + x[index + 2]) | 0, 11); b = rotate((b + f(c, d, a) + x[index + 3]) | 0, 19);
        }
        for (const index of [0, 1, 2, 3]) {
            a = rotate((a + g(b, c, d) + x[index] + 0x5a827999) | 0, 3); d = rotate((d + g(a, b, c) + x[index + 4] + 0x5a827999) | 0, 5);
            c = rotate((c + g(d, a, b) + x[index + 8] + 0x5a827999) | 0, 9); b = rotate((b + g(c, d, a) + x[index + 12] + 0x5a827999) | 0, 13);
        }
        for (const index of [0, 2, 1, 3]) {
            a = rotate((a + h(b, c, d) + x[index] + 0x6ed9eba1) | 0, 3); d = rotate((d + h(a, b, c) + x[index + 8] + 0x6ed9eba1) | 0, 9);
            c = rotate((c + h(d, a, b) + x[index + 4] + 0x6ed9eba1) | 0, 11); b = rotate((b + h(c, d, a) + x[index + 12] + 0x6ed9eba1) | 0, 15);
        }
        a = (a + aa) | 0; b = (b + bb) | 0; c = (c + cc) | 0; d = (d + dd) | 0;
    }
    const digest = new Uint8Array(16);
    const out = new DataView(digest.buffer);
    [a, b, c, d].forEach((word, index) => out.setUint32(index * 4, word >>> 0, true));
    return digest;
}

function nativeMd4() {
    try {
        createHash('md4').update('').digest();
        return (data) => new Uint8Array(createHash('md4').update(data).digest());
    } catch {
        return null;
    }
}

export const md4 = nativeMd4() ?? md4Fallback;
export { md4Fallback };

// ---- The control file

export function parseZsyncControl(bytes) {
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let headerEnd = -1;
    for (let index = 0; index + 1 < data.length; index += 1) {
        if (data[index] === 0x0a && data[index + 1] === 0x0a) { headerEnd = index; break; }
    }
    if (headerEnd < 0) throw new Error('The update description has no end to its header.'); // i18n-ignore: shown through updateFailed, which names the update
    const header = {};
    for (const line of new TextDecoder().decode(data.subarray(0, headerEnd)).split('\n')) {
        const colon = line.indexOf(':');
        if (colon > 0) header[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
    }
    const whole = (name) => {
        const value = Number(header[name]);
        if (!Number.isSafeInteger(value) || value < 0) throw new Error(`The update description's ${name} is not a number.`); // i18n-ignore: as above
        return value;
    };
    const blocksize = whole('Blocksize');
    const length = whole('Length');
    if (blocksize < 64 || (blocksize & (blocksize - 1)) !== 0) throw new Error('The update description\'s block size is not a power of two.'); // i18n-ignore: as above
    const [seqMatches, rsumBytes, checksumBytes] = String(header['Hash-Lengths'] ?? '1,4,16').split(',').map(Number);
    if (![1, 2].includes(seqMatches) || !(rsumBytes >= 1 && rsumBytes <= 4) || !(checksumBytes >= 3 && checksumBytes <= 16)) {
        throw new Error('The update description\'s hash lengths are not ones zsync writes.'); // i18n-ignore: as above
    }
    // The whole file's hash: zsync 0.6.2 (what appimagetool's zsyncmake writes) gives SHA-1; zsync 0.8 gives File-Hash, with SHA-256, and
    // names in Safe the headers a reader must understand, any one of which this does not is refused rather than ignored.
    const understood = new Set(['File-Hash', 'Strong-Hash-Algorithm']);
    const unknown = String(header.Safe ?? '').split(',').map((name) => name.trim()).filter((name) => name && !understood.has(name));
    if (unknown.length) throw new Error(`The update description needs ${unknown.join(', ')}, which this version does not read.`); // i18n-ignore: as above
    if (header['Strong-Hash-Algorithm'] && header['Strong-Hash-Algorithm'] !== 'MD4') throw new Error('The update description\'s block hash is not MD4.'); // i18n-ignore: as above
    const fileHash = /^SHA-256:([0-9a-f]{64})$/i.exec(header['File-Hash'] ?? '');
    const fileDigest = fileHash ? { algorithm: 'sha256', hex: fileHash[1].toLowerCase() }
        : /^[0-9a-f]{40}$/i.test(header['SHA-1'] ?? '') ? { algorithm: 'sha1', hex: header['SHA-1'].toLowerCase() } : null;
    if (!fileDigest) throw new Error('The update description has no hash of the whole file.'); // i18n-ignore: as above
    const blockCount = Math.ceil(length / blocksize);
    const entry = rsumBytes + checksumBytes;
    const table = data.subarray(headerEnd + 2);
    if (table.length < blockCount * entry) throw new Error('The update description is cut short.'); // i18n-ignore: as above
    // The weak sums as zsync keeps them: the stored bytes are the trailing ones of [a_hi, a_lo, b_hi, b_lo], so a is masked to what is
    // there (rsumBytes 2: none of it; 3: its low byte; 4: all of it).
    const weakA = new Uint16Array(blockCount);
    const weakB = new Uint16Array(blockCount);
    const strong = new Uint8Array(blockCount * checksumBytes);
    for (let block = 0; block < blockCount; block += 1) {
        const at = block * entry;
        const sum = [0, 0, 0, 0];
        for (let index = 0; index < rsumBytes; index += 1) sum[4 - rsumBytes + index] = table[at + index];
        weakA[block] = (sum[0] << 8) | sum[1];
        weakB[block] = (sum[2] << 8) | sum[3];
        strong.set(table.subarray(at + rsumBytes, at + entry), block * checksumBytes);
    }
    return {
        filename: header.Filename ?? '', url: header.URL ?? '', fileDigest, mtime: header.MTime ?? '',
        blocksize, length, blockCount, seqMatches, rsumBytes, checksumBytes,
        aMask: rsumBytes >= 4 ? 0xffff : rsumBytes === 3 ? 0xff : 0,
        weakA, weakB, strong
    };
}

// The weak sums of `length` bytes from `data` at `start`, as zsync's rcksum_calc_rsum_block: a = Σ c, b = Σ (length − k)·c, each 16 bits.
export function rsumBlock(data, start, length) {
    let a = 0;
    let b = 0;
    for (let k = 0; k < length; k += 1) {
        const c = data[start + k];
        a += c;
        b += (length - k) * c;
    }
    return { a: a & 0xffff, b: b & 0xffff };
}

// ---- Matching the local file

const segmentBytes = 8 * 1024 * 1024;

// For each block of the new file, the offset in the local file of a block with the same content, or -1. The local file is read in
// segments; at each offset the weak sums of the block there (and, with seqMatches 2, of the block after it) are rolled one byte along,
// and only where they match a block's (and its successor's) is the MD4 worked out. A match moves on a whole block, as rsync does.
export async function matchLocalFile(control, localPath, { md4: hash = md4, signal, onProgress = () => {} } = {}) {
    const { blocksize, blockCount, seqMatches, aMask, weakA, weakB, strong, checksumBytes } = control;
    const shift = Math.log2(blocksize);
    const known = new Float64Array(blockCount).fill(-1);
    // Blocks by their weak b: the head of each chain, and the next block in it.
    const head = new Int32Array(65536).fill(-1);
    const next = new Int32Array(blockCount).fill(-1);
    for (let block = blockCount - 1; block >= 0; block -= 1) {
        next[block] = head[weakB[block]];
        head[weakB[block]] = block;
    }
    const sameStrong = (one, other) => {
        for (let index = 0; index < checksumBytes; index += 1) if (strong[one * checksumBytes + index] !== strong[other * checksumBytes + index]) return false;
        return true;
    };
    const file = await open(localPath, 'r');
    try {
        const { size } = await file.stat();
        let position = 0;
        while (position < size) {
            if (signal?.aborted) throw signal.reason ?? new Error('Stopped.'); // i18n-ignore: an abort's reason, not shown
            const want = Math.min(segmentBytes + 2 * blocksize, size - position);
            // The last segment is followed by a block of zeros, as zsync's client reads its seed file: the new file's short last block
            // was checksummed zero-padded, and so is matched only against the local file's end and the zeros after it.
            const last = position + want >= size;
            const data = new Uint8Array(want + (last ? blocksize : 0));
            const { bytesRead } = await file.read(data, 0, want, position);
            const end = bytesRead + (last ? blocksize : 0);
            // The digest of the block at `at`, worked out once however many blocks it is compared with.
            const digests = new Map();
            const strongAt = (at, block) => {
                let digest = digests.get(at);
                if (!digest) { digest = hash(data.subarray(at, at + blocksize)); digests.set(at, digest); }
                for (let index = 0; index < checksumBytes; index += 1) if (digest[index] !== strong[block * checksumBytes + index]) return false;
                return true;
            };
            let x = 0;
            let a1 = 0; let b1 = 0; let a2 = 0; let b2 = 0; let haveSecond = false;
            const restart = () => {
                ({ a: a1, b: b1 } = rsumBlock(data, x, blocksize));
                haveSecond = seqMatches > 1 && x + 2 * blocksize <= end;
                if (haveSecond) ({ a: a2, b: b2 } = rsumBlock(data, x + blocksize, blocksize));
            };
            restart();
            // Offsets whose block lies in this segment; the next segment starts where this one stops, its sums worked out afresh.
            while (x <= Math.min(segmentBytes, end - blocksize)) {
                let matched = false;
                for (let block = head[b1]; block !== -1; block = next[block]) {
                    if ((a1 & aMask) !== weakA[block] || known[block] !== -1) continue;
                    const pair = seqMatches > 1 && block + 1 < blockCount;
                    if (pair && (!haveSecond || (a2 & aMask) !== weakA[block + 1] || b2 !== weakB[block + 1])) continue;
                    if (!strongAt(x, block) || (pair && !strongAt(x + blocksize, block + 1))) continue;
                    known[block] = position + x;
                    if (pair && known[block + 1] === -1) known[block + 1] = position + x + blocksize;
                    // Every other block of the same content takes it too (runs of identical blocks, zeros above all).
                    for (let other = next[block]; other !== -1; other = next[other]) {
                        if (known[other] === -1 && weakA[other] === weakA[block] && sameStrong(other, block)) known[other] = position + x;
                    }
                    matched = true;
                    break;
                }
                if (matched) {
                    x += blocksize;
                    if (x + blocksize > end) break;
                    restart();
                    continue;
                }
                if (x + blocksize >= end) break;
                // One byte along: a += new − old; b += a − (old << shift) (zsync's UPDATE_RSUM), for each window.
                const old1 = data[x];
                a1 = (a1 + data[x + blocksize] - old1) & 0xffff;
                b1 = (b1 + a1 - (old1 << shift)) & 0xffff;
                if (haveSecond) {
                    if (x + 1 + 2 * blocksize > end) haveSecond = false;
                    else {
                        const old2 = data[x + blocksize];
                        a2 = (a2 + data[x + 2 * blocksize] - old2) & 0xffff;
                        b2 = (b2 + a2 - (old2 << shift)) & 0xffff;
                    }
                }
                x += 1;
            }
            onProgress({ phase: 'matching', done: Math.min(size, position + x), total: size });
            if (last || bytesRead < want) break;
            position += Math.max(1, x);
        }
    } finally {
        await file.close();
    }
    return known;
}

// The byte ranges to fetch: runs of blocks no local block matched, a run joined to the next when fewer than `mergeBlocks` known blocks
// lie between (one request costs more than a few kilobytes fetched again), each at most `maxBytes` long.
export function missingRanges(control, known, { mergeBlocks = 16, maxBytes = 16 * 1024 * 1024 } = {}) {
    const { blocksize, blockCount, length } = control;
    const runs = [];
    for (let block = 0; block < blockCount; block += 1) {
        if (known[block] !== -1) continue;
        const previous = runs.at(-1);
        if (previous && block - previous.last <= mergeBlocks && (block + 1 - previous.first) * blocksize <= maxBytes) previous.last = block;
        else runs.push({ first: block, last: block });
    }
    return runs.map(({ first, last }) => ({ first, last, start: first * blocksize, end: Math.min(length, (last + 1) * blocksize) }));
}

// ---- The whole update

// Fetches `url`'s bytes [start, end) with a range request. A server that ignores the range (status 200) is refused, not read whole. Any
// other answer, a short one, or a network error is tried again, `attempts` times in all, a little later each time: GitHub's release
// files answered one of 61 range requests with a status of 618 once (18 December 2026), and the same request at once after with 206.
async function fetchRange(fetchImpl, url, start, end, signal, { attempts = 4, pauseMs = 500 } = {}) {
    let failure = null;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
        if (attempt) await new Promise((resolve) => setTimeout(resolve, pauseMs * 2 ** (attempt - 1)));
        if (signal?.aborted) throw signal.reason ?? new Error('Stopped.'); // i18n-ignore: an abort's reason, not shown
        try {
            const response = await fetchImpl(url, { headers: { Range: `bytes=${start}-${end - 1}` }, signal, redirect: 'follow' });
            if (response.status === 200) {
                await response.body?.cancel();
                throw Object.assign(new Error('The release\'s file was not given in parts (status 200).'), { final: true }); // i18n-ignore: shown through updateFailed, which names the update
            }
            const bytes = new Uint8Array(await response.arrayBuffer());
            if (response.status !== 206) failure = new Error(`The release's file was not given in parts (status ${response.status}).`); // i18n-ignore: as above
            else if (bytes.length !== end - start) failure = new Error(`The release's file gave ${bytes.length} bytes where ${end - start} were asked for.`); // i18n-ignore: as above
            else return bytes;
        } catch (error) {
            if (error.final || signal?.aborted) throw error;
            failure = error;
        }
    }
    throw failure;
}

// The ranges of the new file already fetched into `outputPath` by an attempt that was stopped (paused, Konjugate quit, the network gone),
// as "start-end" keys, when `record` says they are of this same control file and the output is still there; else null, to start afresh.
async function keptRanges(record, outputPath, controlId) {
    try {
        const kept = JSON.parse(await readFile(record, 'utf8'));
        await stat(outputPath);
        return kept.control === controlId && Array.isArray(kept.done) ? new Set(kept.done.filter((key) => typeof key === 'string')) : null;
    } catch {
        return null;
    }
}

// The new file, written to `outputPath` from the local file's blocks and the fetched ranges, its SHA-1 checked against the control file's
// (or its SHA-256, in zsync 0.8's form). Returns what was reused and fetched. The caller renames it into place.
//
// Each range is written into `outputPath` at its place as it comes, and `<outputPath>.ranges` records it (with the control file's SHA-256),
// so an attempt that is stopped keeps what it fetched, as `wget -c` does, and the next one for the same release fetches only the rest. A
// range is recorded only once its bytes are written; the whole file's hash is checked at the end all the same. A failed check throws an
// error marked `corrupt`, for the caller to remove the output (and its record) so the next attempt starts afresh; any other failure leaves
// them, to be continued.
export async function applyZsyncUpdate({ controlUrl, localPath, outputPath, fetchImpl = fetch, md4: hash = md4, signal, onProgress = () => {}, concurrency = 4, retry }) {
    const controlResponse = await fetchImpl(controlUrl, { signal, redirect: 'follow' });
    if (!controlResponse.ok) throw new Error(`The update description could not be fetched (status ${controlResponse.status}).`); // i18n-ignore: as above
    const controlBytes = new Uint8Array(await controlResponse.arrayBuffer());
    const control = parseZsyncControl(controlBytes);
    const controlId = createHash('sha256').update(controlBytes).digest('hex');
    // Relative to the address asked for, as zsync resolves it, not to where a redirect took it: GitHub serves a release's files from signed
    // addresses elsewhere, where the new file's name means nothing (its file servers answered such a request with a status of 618).
    const targetUrl = new URL(control.url || control.filename, controlUrl).href;
    const known = await matchLocalFile(control, localPath, { md4: hash, signal, onProgress });
    const ranges = missingRanges(control, known);
    const key = (range) => `${range.start}-${range.end}`;
    const toFetch = ranges.reduce((sum, range) => sum + range.end - range.start, 0);
    const record = `${outputPath}.ranges`;
    const kept = await keptRanges(record, outputPath, controlId);
    const done = new Set(ranges.map(key).filter((each) => kept?.has(each)));
    const output = await open(outputPath, kept ? 'r+' : 'w');
    // The record, rewritten after each range, one write at a time.
    let recording = Promise.resolve();
    const save = () => (recording = recording.then(() => writeFile(record, JSON.stringify({ control: controlId, done: [...done] }))));
    try {
        await save();
        let fetchedBytes = ranges.filter((range) => done.has(key(range))).reduce((sum, range) => sum + range.end - range.start, 0);
        onProgress({ phase: 'downloading', done: fetchedBytes, total: toFetch });
        // The ranges still missing, fetched a few at a time, each written at its place as it comes.
        const pending = ranges.filter((range) => !done.has(key(range)));
        let cursor = 0;
        const worker = async () => {
            while (cursor < pending.length) {
                const range = pending[cursor++];
                const bytes = await fetchRange(fetchImpl, targetUrl, range.start, range.end, signal, retry);
                await output.write(bytes, 0, bytes.length, range.start);
                done.add(key(range));
                await save();
                fetchedBytes += range.end - range.start;
                onProgress({ phase: 'downloading', done: fetchedBytes, total: toFetch });
            }
        };
        await Promise.all(Array.from({ length: Math.min(concurrency, pending.length) }, worker));
        // The local blocks between the ranges, block by block run: a run of local blocks that follow one another in the local file is one read.
        const { blocksize, blockCount, length } = control;
        const rangeAt = new Map(ranges.map((range) => [range.first, range]));
        const local = await open(localPath, 'r');
        try {
            let block = 0;
            while (block < blockCount) {
                const range = rangeAt.get(block);
                if (range) {
                    // A merged range holds the known blocks between its missing ones too: already written as fetched.
                    block = range.last + 1;
                    continue;
                }
                let last = block;
                while (last + 1 < blockCount && !rangeAt.has(last + 1) && known[last + 1] === known[last] + blocksize && (last + 1 - block) * blocksize < 8 * 1024 * 1024) last += 1;
                const at = block * blocksize;
                const count = Math.min((last - block + 1) * blocksize, length - at);
                const bytes = new Uint8Array(count);
                const { bytesRead } = await local.read(bytes, 0, count, known[block]);
                // A block matched where the local file ends was matched with the zeros after it (and the whole file's hash checks it).
                if (bytesRead < count) bytes.fill(0, bytesRead);
                await output.write(bytes, 0, count, at);
                block = last + 1;
                onProgress({ phase: 'writing', done: at + count, total: length });
            }
        } finally {
            await local.close();
        }
        await output.truncate(length);
    } finally {
        await output.close();
        await recording.catch(() => {});
    }
    const fileHash = createHash(control.fileDigest.algorithm);
    for await (const chunk of createReadStream(outputPath)) fileHash.update(chunk);
    if (fileHash.digest('hex') !== control.fileDigest.hex) throw Object.assign(new Error('The updated AppImage does not match the release\'s checksum.'), { corrupt: true }); // i18n-ignore: as above
    await rm(record, { force: true });
    return { length: control.length, reused: control.length - toFetch, fetched: toFetch, version: control.filename };
}
