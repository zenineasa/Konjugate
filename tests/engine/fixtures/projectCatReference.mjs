/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// The app's `konjugate --cli cat <project.kjt>` as it was in JavaScript (src/projectCat.mjs; docs/proposals/largerProjects.md,
// recommendation 18), kept as the reference the engine's `cat` is compared with (tests/engine/projectCatParity.mjs; docs/proposals/
// engineCommandLine.md, stage 4), and for the tests that read its lines back (tests/projectCat.test.mjs). The app no longer runs it. It
// prints a project as canonical JSON for Git textconv: one header line per top-level field, one order line per non-empty known entity list,
// and one compact line per entity in deterministic id order.

import { readFile } from 'node:fs/promises';
import { englishText } from '../../../src/i18n.mjs';
import { decodeProjectBundle, inspectProjectFile } from '../../../src/projectFile.mjs';
import { unknownProjectRequirement } from '../../../src/projectRequirements.mjs';
import { canonicalJson } from '../../../src/relationshipArrays.mjs';

const headerFieldOrder = Object.freeze([
    'format',
    'version',
    'requires',
    'metadata',
    'ownership',
    'copyright',
    'activeRunConfigurationId',
    'component',
    'resultComponents',
    'addonData',
    'tuningSetup',
    'twin',
    'python'
]);
const knownHeaderFields = new Set(headerFieldOrder);

const entityListOrder = Object.freeze([
    'nodes',
    'edges',
    'relationshipArrays',
    'sharedParameters',
    'runConfigurations',
    'subsystems',
    'subsystemDefinitions',
    'edgeGroups',
    'scenarios'
]);
const knownEntityLists = new Set(entityListOrder);

function compareCodeUnits(a, b) {
    return a < b ? -1 : a > b ? 1 : 0;
}

function idRank(id) {
    if (typeof id === 'number' && !Number.isNaN(id)) return 0;
    if (typeof id === 'string') return 1;
    return 2;
}

function compareEntityIds(idA, idB) {
    const rankA = idRank(idA);
    const rankB = idRank(idB);
    if (rankA !== rankB) return rankA - rankB;
    if (rankA === 0 || rankA === 1) return compareCodeUnits(idA, idB);
    const keyA = idA === undefined ? 'undefined' : canonicalJson(idA);
    const keyB = idB === undefined ? 'undefined' : canonicalJson(idB);
    return compareCodeUnits(keyA, keyB);
}

function compareEntitiesById(a, b) {
    const byId = compareEntityIds(a?.id, b?.id);
    if (byId !== 0) return byId;
    return compareCodeUnits(canonicalJson(a), canonicalJson(b));
}

function entityIdLookupKey(id) {
    return id === undefined || id === null ? 'null' : canonicalJson(id);
}

export function* projectCatLines(document) {
    const headerKeys = [];
    const nonEmptyLists = new Set();
    for (const [key, value] of Object.entries(document)) {
        if (value === undefined) continue;
        if (knownEntityLists.has(key) && Array.isArray(value) && value.length > 0) nonEmptyLists.add(key);
        else headerKeys.push(key);
    }
    const orderedHeaderKeys = [
        ...headerFieldOrder.filter((key) => headerKeys.includes(key)),
        ...headerKeys.filter((key) => !knownHeaderFields.has(key)).sort(compareCodeUnits)
    ];
    for (const key of orderedHeaderKeys) {
        yield `{${JSON.stringify(key)}:${canonicalJson(document[key])}}`;
    }

    const orderedListKeys = entityListOrder.filter((key) => nonEmptyLists.has(key));
    for (const key of orderedListKeys) {
        const orderIds = document[key].map((entity) => (entity?.id === undefined ? null : entity.id));
        yield `{"order":{${JSON.stringify(key)}:${canonicalJson(orderIds)}}}`;
    }
    for (const key of orderedListKeys) {
        const prefix = `{${JSON.stringify(key)}:`;
        for (const entity of [...document[key]].sort(compareEntitiesById)) {
            yield `${prefix}${canonicalJson(entity)}}`;
        }
    }
}

export function reassembleProjectCatLines(lines) {
    const list = Array.isArray(lines) ? lines : String(lines).split('\n').filter(Boolean);
    if (!list.length) return null;
    const document = {};
    const orders = new Map();
    const entitiesByList = new Map();
    for (const line of list) {
        const entry = JSON.parse(line);
        const [[key, value]] = Object.entries(entry);
        if (key === 'order' && value && typeof value === 'object' && !Array.isArray(value)) {
            for (const [listKey, ids] of Object.entries(value)) {
                if (Array.isArray(ids)) orders.set(listKey, ids);
            }
        } else if (knownEntityLists.has(key) && value && typeof value === 'object' && !Array.isArray(value)) {
            let bucket = entitiesByList.get(key);
            if (!bucket) {
                bucket = [];
                entitiesByList.set(key, bucket);
            }
            bucket.push(value);
        } else {
            document[key] = value;
        }
    }
    for (const [key, entities] of entitiesByList) {
        const orderIds = orders.get(key);
        if (!orderIds) {
            document[key] = entities;
            continue;
        }
        const queues = new Map();
        for (const entity of entities) {
            const lookupKey = entityIdLookupKey(entity?.id);
            let queue = queues.get(lookupKey);
            if (!queue) {
                queue = [];
                queues.set(lookupKey, queue);
            }
            queue.push(entity);
        }
        const ordered = [];
        for (const id of orderIds) {
            const queue = queues.get(entityIdLookupKey(id));
            if (queue?.length) ordered.push(queue.shift());
        }
        for (const queue of queues.values()) {
            ordered.push(...queue);
        }
        document[key] = ordered;
    }
    return document;
}

async function writeLine(stream, line) {
    const text = `${line}\n`;
    if (!stream.write(text, 'utf8')) {
        await new Promise((resolve, reject) => {
            const onDrain = () => { cleanup(); resolve(); };
            const onError = (error) => { cleanup(); reject(error); };
            const cleanup = () => {
                stream.off('drain', onDrain);
                stream.off('error', onError);
            };
            stream.once('drain', onDrain);
            stream.once('error', onError);
        });
    }
}

async function flushStream(stream) {
    if (stream === process.stdout || stream === process.stderr) {
        await new Promise((resolve) => stream.write('', resolve));
    }
}

async function writeStdoutLines(lines, { stdout, stderr }) {
    try {
        for (const line of lines) {
            await writeLine(stdout, line);
        }
        await flushStream(stdout);
        return 0;
    } catch (error) {
        if (error?.code === 'EPIPE') return 0;
        await writeLine(stderr, `Could not write output: ${error.message}`);
        await flushStream(stderr);
        return 1;
    }
}

async function reportUnreadableFile(message, { stdout, stderr }) {
    const singleLine = String(message).replace(/[\r\n]+/g, ' ').trim();
    await writeLine(stderr, singleLine);
    await flushStream(stderr);
    return writeStdoutLines([singleLine], { stdout, stderr });
}

export async function runProjectCatCli(inputPath, {
    stdout = process.stdout,
    stderr = process.stderr
} = {}) {
    let bytes;
    try {
        bytes = await readFile(inputPath);
    } catch (error) {
        await writeLine(stderr, `Could not read or decode "${inputPath}": ${error.message}`);
        await flushStream(stderr);
        return 1;
    }

    let inspection;
    try {
        inspection = inspectProjectFile(bytes);
    } catch (error) {
        return reportUnreadableFile(`Could not read or decode "${inputPath}": ${error.message}`, { stdout, stderr });
    }

    // Git runs textconv without a terminal and must never expose encrypted models: report only the readable header metadata.
    if (inspection.encrypted) {
        return writeStdoutLines([canonicalJson(inspection)], { stdout, stderr });
    }

    let bundle;
    try {
        bundle = await decodeProjectBundle(bytes);
    } catch (error) {
        return reportUnreadableFile(`Could not read or decode "${inputPath}": ${error.message}`, { stdout, stderr });
    }

    let document;
    try {
        document = bundle.document ?? JSON.parse(bundle.content);
    } catch (error) {
        return reportUnreadableFile(`Could not read or decode "${inputPath}": ${error.message}`, { stdout, stderr });
    }

    if (document?.format !== 'konjugate' || document.version !== 1) {
        return reportUnreadableFile(englishText('projectFile.document.notDocument'), { stdout, stderr });
    }
    if (!Array.isArray(document.nodes) || !Array.isArray(document.edges)) {
        return reportUnreadableFile(englishText('projectFile.document.noArrays'), { stdout, stderr });
    }
    const unknownRequirement = unknownProjectRequirement(document);
    if (unknownRequirement !== null) {
        return reportUnreadableFile(englishText('projectFile.document.unknownRequirement', { feature: unknownRequirement }), { stdout, stderr });
    }

    return writeStdoutLines(projectCatLines(document), { stdout, stderr });
}
