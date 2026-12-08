/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The three file forms a project's model is saved in (docs/proposals/largerProjects.md, recommendation 9), shared between
// src/projectFile.mjs (Node) and src/browserProjectCodec.mjs (the web edition) so both write identical forms, and identical bytes
// under Node's CompressionStream:
//   1. Form 1: today's form (JSON indented by four spaces), written byte for byte whenever it fits in one JavaScript string.
//   2. Form 2: compact JSON in one gzip member, only when indented text would not fit in one string.
//   3. Form 3: chunked behind `requires: ["chunkedModel"]`, a sentinel relationship and a zero byte that stops released readers at the
//      minimal core, only when compact JSON would not fit either.
// Pure JavaScript (no node:* or DOM APIs): callers pass their own gzip, gunzip, sha256Hex and error constructor.

import { sentinelEdge, unknownProjectRequirement } from './projectRequirements.mjs';
import { isTooLongForText, maximumTextLength, megabytes } from './projectSize.mjs';

export const chunkedModelRequirement = 'chunkedModel';
// English in every language, since it is data; the version is the first release that reads chunked models.
export const chunkedModelSentinelName = 'Needs a newer Konjugate (2.4 or later): chunked models';
export const defaultModelChunkBytes = 8 * 1024 * 1024;
export const chunkedArrayFields = Object.freeze([
    'nodes',
    'edges',
    'relationshipArrays',
    'subsystemDefinitions',
    'resultComponents'
]);

const chunkParallelism = 8;
const decodeParallelism = 4;
const validChunkKinds = new Set(['core', ...chunkedArrayFields]);
const textEncoder = new TextEncoder();
const encryptedChunkFooterMagic = textEncoder.encode('KJTFCHK3');
const encryptedChunkFooterLength = 4 + encryptedChunkFooterMagic.length;
const commaByte = 44; // ','
const openBracketByte = 91; // '['
const closeBracketByte = 93; // ']'

export function documentCounts(document) {
    return {
        nodes: Array.isArray(document?.nodes) ? document.nodes.length : 0,
        relationships: Array.isArray(document?.edges) ? document.edges.length : 0
    };
}

// Stringifies `value` through the guarded path: returns `null` when `allowTooLongReturnNull` is true and the text exceeds `textLimit`
// or V8's string limit; otherwise throws `projectFile.tooLargeToSave` (never raw RangeError) or `projectFile.payloadDamaged` (never raw TypeError).
export function stringifyJsonChecked(value, { space = undefined, textLimit = maximumTextLength, allowTooLongReturnNull = false, createError, counts = { nodes: 0, relationships: 0 } }) {
    let text;
    try {
        text = JSON.stringify(value, null, space);
    } catch (error) {
        if (isTooLongForText(error)) {
            if (allowTooLongReturnNull) return null;
            throw createError('projectFile.tooLargeToSave', { limit: megabytes(textLimit), ...counts }, 'TOO_LARGE');
        }
        throw createError('projectFile.payloadDamaged', {}, 'CORRUPT_PAYLOAD');
    }
    if (text === undefined) {
        throw createError('projectFile.payloadDamaged', {}, 'CORRUPT_PAYLOAD');
    }
    const formatted = space ? `${text}\n` : text;
    if (formatted.length > textLimit) {
        if (allowTooLongReturnNull) return null;
        throw createError('projectFile.tooLargeToSave', { limit: megabytes(textLimit), ...counts }, 'TOO_LARGE');
    }
    return formatted;
}

export function concatUint8Arrays(arrays) {
    let total = 0;
    for (const array of arrays) total += array.length;
    const combined = new Uint8Array(total);
    let offset = 0;
    for (const array of arrays) {
        combined.set(array, offset);
        offset += array.length;
    }
    return combined;
}

function minimalSentinelDocument() {
    return {
        format: 'konjugate',
        version: 1,
        requires: [chunkedModelRequirement],
        nodes: [],
        edges: [sentinelEdge({ id: 1, name: chunkedModelSentinelName, requirement: chunkedModelRequirement })]
    };
}

function parseJsonObject(text, createError) {
    try {
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error('Not a JSON object'); // i18n-ignore: caught at once and turned into projectFile.payloadDamaged
        }
        return parsed;
    } catch {
        throw createError('projectFile.payloadDamaged', {}, 'CORRUPT_PAYLOAD');
    }
}

function preChunkedCounts(content) {
    const counts = typeof content.core === 'object' && content.core ? documentCounts(content.core) : { nodes: 0, relationships: 0 };
    for (const chunk of content.chunks) {
        const field = chunk?.kind === 'nodes' ? 'nodes' : chunk?.kind === 'edges' ? 'relationships' : null;
        if (field) counts[field] += chunkItemCount(chunk.bytes ?? chunk.json ?? chunk.text);
    }
    return counts;
}

export function isPreChunkedModel(content) {
    return Boolean(
        content &&
        typeof content === 'object' &&
        !Array.isArray(content) &&
        !Array.isArray(content.nodes) &&
        !Array.isArray(content.edges) &&
        Array.isArray(content.chunks) &&
        content.core !== undefined
    );
}

// How many items a chunk's JSON array holds, read from its text (a string or its UTF-8 bytes) without parsing it: the commas at its top level,
// outside strings. An array given as it is, its length.
export function chunkItemCount(value) {
    if (Array.isArray(value)) return value.length;
    const text = typeof value === 'string' ? value : null;
    const length = text !== null ? text.length : value?.length ?? 0;
    const at = text !== null ? (index) => text.charCodeAt(index) : (index) => value[index];
    let depth = 0;
    let inString = false;
    let items = 0;
    let empty = true;
    for (let index = 0; index < length; ++index) {
        const code = at(index);
        if (inString) {
            if (code === 0x5c) ++index;
            else if (code === 0x22) inString = false;
            continue;
        }
        if (code === 0x22) inString = true;
        if (code === 0x5b || code === 0x7b) {
            if (depth === 1 && empty) empty = false;
            ++depth;
            continue;
        }
        if (code === 0x5d || code === 0x7d) {
            --depth;
            continue;
        }
        if (depth === 1 && code === 0x2c) ++items;
        else if (depth === 1 && empty && code > 0x20) empty = false;
    }
    return empty ? 0 : items + 1;
}

function encodePreChunkedBytes(value, textLimit, createError, counts) {
    if (value instanceof Uint8Array) return value;
    const text = typeof value === 'string'
        ? value
        : stringifyJsonChecked(value, { textLimit, createError, counts });
    return textEncoder.encode(text);
}

function joinEncodedArrayChunk(encodedItems) {
    let total = 2; // '[' and ']'
    for (let index = 0; index < encodedItems.length; ++index) {
        total += encodedItems[index].length + (index > 0 ? 1 : 0);
    }
    const bytes = new Uint8Array(total);
    bytes[0] = openBracketByte;
    let offset = 1;
    for (let index = 0; index < encodedItems.length; ++index) {
        if (index > 0) bytes[offset++] = commaByte;
        bytes.set(encodedItems[index], offset);
        offset += encodedItems[index].length;
    }
    bytes[offset] = closeBracketByte;
    return bytes;
}

// Encodes `content` (a JSON string, a project document object, or a pre-chunked `{ core, chunks }` descriptor) in the first form that fits `formLimits`:
// returns { form, modelPayload, modelMetadata, counts }.
// `compressed: false` produces temporary engine input (`"compression": "none"`), omitting gzip and prelude/SHA-256 on chunked payloads.
export async function encodeModelSection(content, { formLimits = null, compressed = true, gzip, sha256Hex, createError }) {
    const indentedLimit = formLimits?.indented ?? maximumTextLength;
    const compactLimit = formLimits?.compact ?? maximumTextLength;
    const chunkBytes = formLimits?.chunkBytes ?? defaultModelChunkBytes;
    const chunkSize = formLimits?.chunkSize ?? Infinity;
    const chunkTextLimit = formLimits?.chunkTextLimit ?? maximumTextLength;
    if (!Number.isSafeInteger(chunkBytes) || chunkBytes < 1) {
        throw new RangeError('chunkBytes must be a positive integer.'); // i18n-ignore: for the code calling it, not for a person
    }
    if (chunkSize !== Infinity && (!Number.isSafeInteger(chunkSize) || chunkSize < 1)) {
        throw new RangeError('chunkSize must be a positive integer.'); // i18n-ignore: for the code calling it, not for a person
    }

    const preChunked = isPreChunkedModel(content);
    if (!preChunked) {
        if (typeof content === 'string') {
            const stringLimit = compressed ? indentedLimit : compactLimit;
            if (content.length <= stringLimit) {
                return {
                    form: 1,
                    modelPayload: compressed ? await gzip(textEncoder.encode(content), 9) : textEncoder.encode(content),
                    modelMetadata: {},
                    counts: null
                };
            }
            content = parseJsonObject(content, createError);
        } else if (!content || typeof content !== 'object' || Array.isArray(content)) {
            throw createError('projectFile.payloadDamaged', {}, 'CORRUPT_PAYLOAD');
        }
    }

    // A pre-chunked model's counts are its core's and its chunks' items: a kind's chunks follow any items the core holds for it, as the
    // readers take them (decodeChunkedModelSection, and the engine's ChunkedModelSource).
    const counts = preChunked ? preChunkedCounts(content) : documentCounts(content);

    if (!preChunked) {
        if (compressed) {
            const indented = stringifyJsonChecked(content, {
                space: 4, textLimit: indentedLimit, allowTooLongReturnNull: true, createError, counts
            });
            if (indented !== null) {
                return { form: 1, modelPayload: await gzip(textEncoder.encode(indented), 9), modelMetadata: {}, counts };
            }
        }

        const compact = stringifyJsonChecked(content, {
            textLimit: compactLimit, allowTooLongReturnNull: true, createError, counts
        });
        if (compact !== null) {
            return {
                form: compressed ? 2 : 1,
                modelPayload: compressed ? await gzip(textEncoder.encode(compact), 6) : textEncoder.encode(compact),
                modelMetadata: {},
                counts
            };
        }
    }

    // Form 3 (or uncompressed chunked engine input): core + byte-bounded array chunks.
    const finalizeChunk = async ({ kind, rawBytes }) => {
        if (!compressed) return { kind, bytes: rawBytes, length: rawBytes.length };
        const bytes = await gzip(rawBytes, 6);
        return { kind, bytes, length: bytes.length, sha256: await sha256Hex(bytes) };
    };

    if (preChunked) {
        const rawChunks = [
            { kind: 'core', rawBytes: encodePreChunkedBytes(content.core, chunkTextLimit, createError, counts) }
        ];
        for (const chunk of content.chunks) {
            if (!chunk || !chunkedArrayFields.includes(chunk.kind)) {
                throw createError('projectFile.payloadDamaged', {}, 'CORRUPT_PAYLOAD');
            }
            const payload = chunk.bytes ?? chunk.json ?? chunk.text;
            rawChunks.push({ kind: chunk.kind, rawBytes: encodePreChunkedBytes(payload, chunkTextLimit, createError, counts) });
        }
        const encodedChunks = await Promise.all(rawChunks.map(finalizeChunk));
        const preludeBytes = compressed
            ? await gzip(textEncoder.encode(stringifyJsonChecked(minimalSentinelDocument(), { textLimit: chunkTextLimit, createError, counts })), 6)
            : null;
        const modelPayload = concatUint8Arrays(
            compressed
                ? [preludeBytes, new Uint8Array([0]), ...encodedChunks.map((chunk) => chunk.bytes)]
                : encodedChunks.map((chunk) => chunk.bytes)
        );
        return {
            form: 3,
            modelPayload,
            modelMetadata: {
                ...(compressed ? { modelPreludeLength: preludeBytes.length } : {}),
                modelChunks: encodedChunks.map(({ kind, length, sha256 }) => (sha256 ? { kind, length, sha256 } : { kind, length }))
            },
            counts
        };
    }

    const core = { ...content };
    for (const field of chunkedArrayFields) {
        if (Array.isArray(content[field])) core[field] = [];
    }
    const coreText = stringifyJsonChecked(core, { textLimit: chunkTextLimit, createError, counts });
    const encodedChunks = [await finalizeChunk({ kind: 'core', rawBytes: textEncoder.encode(coreText) })];
    let preludeCompressed = null;
    if (compressed) {
        const preludeText = stringifyJsonChecked(minimalSentinelDocument(), { textLimit: chunkTextLimit, createError, counts });
        preludeCompressed = await gzip(textEncoder.encode(preludeText), 6);
    }

    // Stream chunks in small parallel batches so large models never materialize all uncompressed chunk buffers at once.
    let pendingBatch = [];
    const flushBatch = async () => {
        if (!pendingBatch.length) return;
        const done = await Promise.all(pendingBatch.map(finalizeChunk));
        encodedChunks.push(...done);
        pendingBatch = [];
    };
    const pushChunk = async (kind, encodedItems) => {
        pendingBatch.push({ kind, rawBytes: joinEncodedArrayChunk(encodedItems) });
        if (pendingBatch.length >= chunkParallelism) await flushBatch();
    };

    for (const field of chunkedArrayFields) {
        const items = content[field];
        if (!Array.isArray(items) || !items.length) continue;
        let batchItems = [];
        let batchBytes = 0;
        let batchChars = 0;
        for (const item of items) {
            const itemText = item === undefined
                ? 'null'
                : stringifyJsonChecked(item, { textLimit: chunkTextLimit, createError, counts });
            if (itemText.length + 2 > chunkTextLimit) {
                throw createError('projectFile.tooLargeToSave', { limit: megabytes(chunkTextLimit), ...counts }, 'TOO_LARGE');
            }
            const itemBytes = textEncoder.encode(itemText);
            if (!batchItems.length) {
                batchItems = [itemBytes];
                batchBytes = 2 + itemBytes.length;
                batchChars = 2 + itemText.length;
                continue;
            }
            const nextBytes = batchBytes + 1 + itemBytes.length;
            const nextChars = batchChars + 1 + itemText.length;
            if (nextBytes <= chunkBytes && batchItems.length < chunkSize && nextChars <= chunkTextLimit) {
                batchItems.push(itemBytes);
                batchBytes = nextBytes;
                batchChars = nextChars;
            } else {
                await pushChunk(field, batchItems);
                batchItems = [itemBytes];
                batchBytes = 2 + itemBytes.length;
                batchChars = 2 + itemText.length;
            }
        }
        if (batchItems.length) await pushChunk(field, batchItems);
    }
    await flushBatch();

    const modelPayload = concatUint8Arrays(
        compressed
            ? [preludeCompressed, new Uint8Array([0]), ...encodedChunks.map((chunk) => chunk.bytes)]
            : encodedChunks.map((chunk) => chunk.bytes)
    );
    return {
        form: 3,
        modelPayload,
        modelMetadata: compressed
            ? {
                modelPreludeLength: preludeCompressed.length,
                modelChunks: encodedChunks.map(({ kind, length, sha256 }) => ({ kind, length, sha256 }))
            }
            : {
                modelChunks: encodedChunks.map(({ kind, length }) => ({ kind, length }))
            },
        counts
    };
}

export function isChunkedModelHeader(metadata) {
    return metadata?.modelChunks !== undefined || metadata?.modelPreludeLength !== undefined;
}

// For encrypted Form 3 files, appends the chunk table inside the encrypted plaintext (`[modelPayload][tableJson][uint32BE len]["KJTFCHK3"]`)
// so the readable container header reveals no per-chunk lengths, kinds, or hashes.
export function packEncryptedChunkedModel(modelPayload, modelMetadata) {
    const tableBytes = textEncoder.encode(JSON.stringify(modelMetadata));
    const footer = new Uint8Array(encryptedChunkFooterLength);
    new DataView(footer.buffer).setUint32(0, tableBytes.length, false);
    footer.set(encryptedChunkFooterMagic, 4);
    return concatUint8Arrays([modelPayload, tableBytes, footer]);
}

// Extracts an encrypted Form 3 chunk table from the decrypted model payload, or returns `null` for encrypted Form 1/2 payloads.
export function unpackEncryptedChunkedModel(modelSection) {
    if (modelSection.length < encryptedChunkFooterLength) return null;
    const magicStart = modelSection.length - encryptedChunkFooterMagic.length;
    for (let index = 0; index < encryptedChunkFooterMagic.length; ++index) {
        if (modelSection[magicStart + index] !== encryptedChunkFooterMagic[index]) return null;
    }
    const tableLength = new DataView(
        modelSection.buffer,
        modelSection.byteOffset + modelSection.length - encryptedChunkFooterLength,
        4
    ).getUint32(0, false);
    if (tableLength === 0 || tableLength + encryptedChunkFooterLength >= modelSection.length) return null;
    const tableStart = modelSection.length - encryptedChunkFooterLength - tableLength;
    try {
        const table = JSON.parse(new TextDecoder('utf-8').decode(modelSection.subarray(tableStart, tableStart + tableLength)));
        if (!table || typeof table !== 'object' || Array.isArray(table) || !isChunkedModelHeader(table)) return null;
        return { modelSection: modelSection.subarray(0, tableStart), modelMetadata: table };
    } catch {
        return null;
    }
}

// Reassembles a Form 3 model section without ever forming one string of the whole document.
export async function decodeChunkedModelSection(modelSection, metadata, { gunzip, sha256Hex, createError }) {
    const preludeLength = Number(metadata.modelPreludeLength);
    const chunks = metadata.modelChunks;
    if (!Number.isSafeInteger(preludeLength) || preludeLength <= 0 || !Array.isArray(chunks) || !chunks.length) {
        throw createError('projectFile.sectionsDamaged', {}, 'CORRUPT_PAYLOAD');
    }
    let chunkTotal = 0;
    for (const [index, entry] of chunks.entries()) {
        const length = Number(entry?.length);
        if (!entry || typeof entry.kind !== 'string' || !entry.kind || (index === 0) !== (entry.kind === 'core') ||
            !Number.isSafeInteger(length) || length <= 0 || typeof entry.sha256 !== 'string') {
            throw createError('projectFile.sectionsDamaged', {}, 'CORRUPT_PAYLOAD');
        }
        chunkTotal += length;
    }
    if (preludeLength + 1 + chunkTotal !== modelSection.length) {
        throw createError('projectFile.sectionsDamaged', {}, 'CORRUPT_PAYLOAD');
    }
    if (modelSection[preludeLength] !== 0) {
        throw createError('projectFile.payloadDamaged', {}, 'CORRUPT_PAYLOAD');
    }

    const decoder = new TextDecoder('utf-8');
    const parseGzipJson = async (slice) => {
        const inflated = await gunzip(slice);
        let text;
        try {
            text = decoder.decode(inflated);
        } catch (error) {
            if (isTooLongForText(error) || error instanceof RangeError) {
                throw createError('projectFile.tooLargeToOpen', { megabytes: megabytes(inflated.byteLength), limit: megabytes(maximumTextLength) }, 'TOO_LARGE');
            }
            throw error;
        }
        return JSON.parse(text);
    };

    let prelude;
    try {
        prelude = await parseGzipJson(modelSection.subarray(0, preludeLength));
    } catch (error) {
        if (error?.code === 'TOO_LARGE') throw error;
        throw createError('projectFile.payloadDamaged', {}, 'CORRUPT_PAYLOAD');
    }
    if (!prelude || typeof prelude !== 'object' || Array.isArray(prelude)) {
        throw createError('projectFile.payloadDamaged', {}, 'CORRUPT_PAYLOAD');
    }

    // Any future chunk kind must be listed in the prelude's `requires`, so older readers name the needed feature instead of saying damaged.
    const unknownPreludeRequirement = unknownProjectRequirement(prelude);
    if (unknownPreludeRequirement !== null) {
        throw createError('projectFile.document.unknownRequirement', { feature: unknownPreludeRequirement }, 'UNKNOWN_REQUIREMENT');
    }
    if (chunks.some((entry) => !validChunkKinds.has(entry.kind))) {
        throw createError('projectFile.sectionsDamaged', {}, 'CORRUPT_PAYLOAD');
    }

    // Verify all chunk SHA-256s before decompressing any chunk, and collect slices.
    let offset = preludeLength + 1;
    const chunkSlices = [];
    for (const entry of chunks) {
        const length = Number(entry.length);
        const slice = modelSection.subarray(offset, offset + length);
        offset += length;
        if (await sha256Hex(slice) !== entry.sha256) {
            throw createError('projectFile.payloadDamaged', {}, 'CORRUPT_PAYLOAD');
        }
        chunkSlices.push({ kind: entry.kind, slice });
    }

    // Decode in small batches so inflated strings and buffers are freed between batches.
    let document = null;
    for (let start = 0; start < chunkSlices.length; start += decodeParallelism) {
        const batch = chunkSlices.slice(start, start + decodeParallelism);
        const decoded = await Promise.all(batch.map(async ({ kind, slice }) => {
            try {
                return { kind, value: await parseGzipJson(slice) };
            } catch (error) {
                if (error?.code === 'TOO_LARGE') throw error;
                throw createError('projectFile.payloadDamaged', {}, 'CORRUPT_PAYLOAD');
            }
        }));
        for (const { kind, value } of decoded) {
            if (kind === 'core') {
                if (!value || typeof value !== 'object' || Array.isArray(value)) {
                    throw createError('projectFile.payloadDamaged', {}, 'CORRUPT_PAYLOAD');
                }
                document = value;
            } else {
                if (!Array.isArray(value)) {
                    throw createError('projectFile.payloadDamaged', {}, 'CORRUPT_PAYLOAD');
                }
                const target = Array.isArray(document[kind]) ? document[kind] : (document[kind] = []);
                for (const item of value) target.push(item);
            }
        }
    }

    // Preserve any requirement a future version might place in the prelude besides chunkedModel.
    const extraPreludeRequirements = (Array.isArray(prelude.requires) ? prelude.requires : [])
        .filter((entry) => entry !== chunkedModelRequirement);
    if (extraPreludeRequirements.length) {
        const existing = Array.isArray(document.requires) ? document.requires : [];
        document.requires = [...new Set([...existing, ...extraPreludeRequirements])];
    }

    return document;
}

export function attachLazyContent(bundle, document) {
    let cached;
    Object.defineProperty(bundle, 'content', {
        enumerable: true,
        configurable: true,
        get() {
            if (cached === undefined) {
                try {
                    cached = JSON.stringify(document) ?? null;
                } catch (error) {
                    if (isTooLongForText(error)) cached = null;
                    else throw error;
                }
            }
            return cached;
        },
        set(value) {
            cached = value;
        }
    });
    return bundle;
}

// In this slice, the app's save and open paths still pass whole-model strings over IPC (recommendation 11 comes later),
// so the app cannot open chunked (form 3) files yet and refuses them clearly rather than saying too large or damaged.
export function requireAppBundleContent(bundle, createError) {
    if (bundle.form === 3) {
        throw createError('projectFile.chunkedNotSupported', {}, 'CHUNKED_NOT_SUPPORTED');
    }
    if (bundle.content === null) {
        throw createError('projectFile.tooLargeToOpenOver', { limit: megabytes(maximumTextLength) }, 'TOO_LARGE');
    }
    return bundle.content;
}
