/* Copyright © 2026 Zenin Easa Panthakkalakath */

// An SSP package's system reduced to what the round trip promises to keep (docs/proposals/ssp.md, The round trip: "the same
// components with the same FMUs, the same connector names and kinds, the same connections and transformations, the same parameter
// values with their units, the same nesting, and the layout"), for tests/engine/sspRoundTrip.mjs and tests/engine/sspExport.mjs to
// compare a package with its export. Not the bytes: annotations, notes, waypoints and icons are left out, as the export's result says.

import { createHash } from 'node:crypto';
import { readPackageSsd, readPackageText } from '../src/sspPackage.mjs';
import { parseSsb, resolveParameterValues } from '../src/sspModel.mjs';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const round = (value) => (value === undefined ? undefined : Math.round(Number(value) * 1e6) / 1e6);
const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
const typeShape = (type) => {
    if (!type) return null;
    // 1.0's Real is 2.0's Float64; an SSP 1.0 file read back as 2.0 says the same.
    const name = type.name === 'Real' ? 'Float64' : type.name;
    return { name, ...(type.unit !== undefined ? { unit: type.unit } : {}), ...(type.enumeration !== undefined ? { enumeration: type.enumeration } : {}) };
};
const connectorShape = (connector) => ({
    name: connector.name, kind: connector.kind, type: typeShape(connector.type),
    ...(connector.description !== undefined ? { description: connector.description } : {}),
    ...(connector.dimensions?.length ? { dimensions: connector.dimensions } : {}),
    ...(connector.geometry ? { geometry: Object.fromEntries(Object.entries(connector.geometry).map(([key, value]) => [key, round(value)])) } : {})
});
const geometryShape = (geometry) => (geometry ? { x1: round(geometry.x1), y1: round(geometry.y1), x2: round(geometry.x2), y2: round(geometry.y2), ...(geometry.rotation ? { rotation: round(geometry.rotation) } : {}) } : null);

// { system, values } of the package's chosen SSD: `system` the nested shape, `values` the parameter values resolved with SSP's
// priority, by hierarchical name. `pkg` is a package as src/sspPackage.mjs reads one; `leave(path, what, name)` says what to leave
// out of the original (what the import refused), true to leave it.
export function sspShape(pkg, { ssdName = pkg.ssds[0], leave = () => false } = {}) {
    const ssd = readPackageSsd(pkg, ssdName);
    const fileSha = (source) => {
        const bytes = source ? pkg.read(source.replace(/^\.\//, '')) : null;
        return bytes ? sha256(bytes) : null;
    };
    const systemShape = (system, path) => {
        const where = (name) => [...path, name].join('.');
        const elements = [];
        for (const element of system.elements ?? []) {
            if (leave(where(element.name), 'component', element.name)) continue;
            const connectors = (element.connectors ?? []).filter((connector) => !leave(`${where(element.name)}.${connector.name}`, 'connector')).map(connectorShape).sort(byName);
            if (element.kind === 'system') { elements.push({ kind: 'system', name: element.name, geometry: geometryShape(element.geometry), ...systemShape(element, [...path, element.name]) }); continue; }
            if (element.kind === 'signalDictionaryReference') { elements.push({ kind: 'signalDictionaryReference', name: element.name, dictionary: element.dictionary, connectors }); continue; }
            elements.push({
                kind: 'component', name: element.name, connectors, geometry: geometryShape(element.geometry),
                ...(element.source !== undefined ? { fmuSha256: fileSha(element.source), type: element.type ?? 'application/x-fmu-sharedlibrary', implementation: element.implementation ?? 'any' } : { abstract: true })
            });
        }
        const label = (element, connector) => (element ? `${element}.${connector}` : connector);
        const connections = (system.connections ?? []).filter((connection) => !leave(path.length ? `${path.join('.')}.${label(connection.startElement, connection.startConnector)} → ${label(connection.endElement, connection.endConnector)}` : `${label(connection.startElement, connection.startConnector)} → ${label(connection.endElement, connection.endConnector)}`, 'connection'))
            .map((connection) => ({
                start: label(connection.startElement || null, connection.startConnector), end: label(connection.endElement || null, connection.endConnector),
                transformation: connection.transformation ?? null, ...(connection.suppressUnitConversion ? { suppressUnitConversion: true } : {})
            }))
            .sort((a, b) => `${a.start}>${a.end}`.localeCompare(`${b.start}>${b.end}`));
        return {
            connectors: (system.connectors ?? []).filter((connector) => !leave(where(connector.name), 'connector')).map(connectorShape).sort(byName),
            elements: elements.sort(byName), connections,
            // Each dictionary with its entries (name, type and unit), inline or in its own .ssb file.
            signalDictionaries: (system.signalDictionaries ?? []).map((dictionary) => {
                const content = dictionary.inline ?? (dictionary.source ? parseSsb(readPackageText(pkg, dictionary.source, where(dictionary.name)), dictionary.source) : null);
                return { name: dictionary.name, entries: (content?.entries ?? []).map((entry) => ({ name: entry.name, type: typeShape(entry.type) })).sort(byName) };
            }).sort(byName)
        };
    };
    const readFile = (source, where) => readPackageText(pkg, source, where);
    const resolved = resolveParameterValues(ssd.system, { readFile, units: ssd.units ?? [], enumerations: ssd.enumerations ?? [] });
    const values = {};
    for (const [name, entry] of resolved.values) {
        if (leave(name, 'parameter')) continue;
        const parameter = entry.parameter;
        values[name] = { type: parameter.type === 'Real' ? 'Float64' : parameter.type, value: parameter.values?.length === 1 ? parameter.values[0] : parameter.values, ...(parameter.unit !== undefined ? { unit: parameter.unit } : {}) };
    }
    const enumerations = (ssd.enumerations ?? []).map((enumeration) => ({ name: enumeration.name, items: (enumeration.items ?? []).map((item) => ({ name: item.name, value: String(item.value) })) })).sort(byName);
    return { system: systemShape(ssd.system, []), values, enumerations, units: (ssd.units ?? []).map((unit) => ({ name: unit.name, baseUnit: unit.baseUnit })).sort(byName), experiment: ssd.defaultExperiment ? { startTime: ssd.defaultExperiment.startTime ?? 0, stopTime: ssd.defaultExperiment.stopTime } : null };
}

// The differences between two shapes, as paths with both sides: [] when they are the same.
// Numbers are compared exactly, but for geometry, which goes through the canvas's units (5 mm a canvas unit) and is rounded to a
// millionth by sspShape.
export function shapeDifferences(a, b, path = '') {
    if (Object.is(a, b)) return [];
    if (typeof a === 'number' && typeof b === 'number' && /\.geometry(\.|$)/.test(path) && Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a))) return [];
    // Numbers written as text in a parameter set compare by value.
    if (typeof a === 'string' && typeof b === 'string' && a.trim() !== '' && Number.isFinite(Number(a)) && Number(a) === Number(b)) return [];
    if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return [{ path, a, b }];
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    if (Array.isArray(a) && a.length !== b.length) return [{ path: `${path}.length`, a: a.length, b: b.length, aItems: a.map((item) => item?.name ?? item?.start ?? item), bItems: b.map((item) => item?.name ?? item?.start ?? item) }];
    return [...keys].flatMap((key) => shapeDifferences(a[key], b[key], `${path}.${key}`));
}
