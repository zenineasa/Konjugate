/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The record an SSP import keeps with the project (docs/projectSchema.md, `sspImport`; docs/proposals/ssp.md, stage 1): which file and
// system it came from, the names Konjugate had to change (each with the original, for export to write the original back) and what
// was not brought in, by name and why. Read when a project opens, as every field beside the model is: what cannot be used is dropped,
// never guessed at. No DOM and no dependencies, so the canvas and `npm test` both use it.

export const sspReportKinds = Object.freeze(['refused', 'placeholder', 'notYet', 'notice', 'notKept']);
const renamedKinds = new Set(['node', 'port', 'subsystem']);
const text = (value, limit = 2000) => (typeof value === 'string' ? value.slice(0, limit) : null);

// The record as the project keeps it, or null when there is none or it cannot be read.
export function normalizeSspImport(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || value.version !== 1) return null;
    const record = { version: 1 };
    for (const key of ['file', 'ssd', 'sspVersion', 'name', 'system', 'generationTool']) {
        const kept = text(value[key]);
        if (kept !== null) record[key] = kept;
    }
    const renamed = (Array.isArray(value.renamed) ? value.renamed : [])
        .filter((item) => item && renamedKinds.has(item.kind) && Number.isSafeInteger(item.id) && item.id > 0 && text(item.original) !== null && text(item.name) !== null)
        .map((item) => ({ kind: item.kind, id: item.id, original: text(item.original), name: text(item.name) }));
    if (renamed.length) record.renamed = renamed;
    const unitConversions = (Array.isArray(value.unitConversions) ? value.unitConversions : [])
        .filter((item) => item && text(item.name) !== null && text(item.from, 100) !== null && text(item.to, 100) !== null && typeof item.factor === 'number' && Number.isFinite(item.factor) && typeof item.offset === 'number' && Number.isFinite(item.offset))
        .slice(0, 5000)
        .map((item) => ({ name: text(item.name), from: text(item.from, 100), to: text(item.to, 100), factor: item.factor, offset: item.offset }));
    if (unitConversions.length) record.unitConversions = unitConversions;
    record.notBroughtIn = (Array.isArray(value.notBroughtIn) ? value.notBroughtIn : [])
        .filter((item) => item && sspReportKinds.includes(item.kind) && text(item.what) !== null && text(item.name) !== null && text(item.reason, 100) !== null)
        .slice(0, 5000)
        .map((item) => ({
            kind: item.kind, what: text(item.what, 100), name: text(item.name), reason: text(item.reason, 100),
            ...(Number.isInteger(item.stage) ? { stage: item.stage } : {}), ...(text(item.detail) !== null ? { detail: text(item.detail) } : {}),
            ...(Number.isInteger(item.count) ? { count: item.count } : {}), ...(text(item.origin) !== null ? { origin: text(item.origin) } : {})
        }));
    const otherVariants = (Array.isArray(value.otherVariants) ? value.otherVariants : []).map((item) => text(item, 400)).filter((item) => item !== null).slice(0, 100);
    if (otherVariants.length) record.otherVariants = otherVariants;
    for (const key of ['foreignAnnotations', 'extraFiles']) if (Number.isSafeInteger(value[key]) && value[key] > 0) record[key] = value[key];
    const foreignAnnotationTypes = (Array.isArray(value.foreignAnnotationTypes) ? value.foreignAnnotationTypes : []).map((item) => text(item, 200)).filter((item) => item !== null).slice(0, 20);
    if (record.foreignAnnotations && foreignAnnotationTypes.length) record.foreignAnnotationTypes = foreignAnnotationTypes;
    const kept = normalizeSspKept(value.kept);
    if (kept) record.kept = kept;
    return record;
}

// What an import kept of a system for export to write it back as it came (src/sspImport.mjs, `kept`; a component definition's
// `sspOrigin.kept` has the same shape): plain data in a few lists, taken when it is that shape and not too large, else dropped
// whole, so an export of a damaged record writes what Konjugate has instead of guessing.
const keptLimitBytes = 8 * 1024 * 1024;
const keptLists = ['elements', 'connectors', 'connections', 'dictionaryReferences', 'signalDictionaries', 'units', 'enumerations', 'renamed'];
export function normalizeSspKept(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    let copy;
    try {
        const json = JSON.stringify(value);
        if (json.length > keptLimitBytes) return null;
        copy = JSON.parse(json);
    } catch {
        return null;
    }
    const kept = {};
    if (Array.isArray(copy.middle) && copy.middle.length === 2 && copy.middle.every((item) => typeof item === 'number' && Number.isFinite(item))) kept.middle = copy.middle;
    if (typeof copy.millimetresPerCanvasUnit === 'number' && Number.isFinite(copy.millimetresPerCanvasUnit) && copy.millimetresPerCanvasUnit > 0) kept.millimetresPerCanvasUnit = copy.millimetresPerCanvasUnit;
    if (copy.systemGeometry && typeof copy.systemGeometry === 'object' && !Array.isArray(copy.systemGeometry)) kept.systemGeometry = copy.systemGeometry;
    for (const key of keptLists) {
        if (!Array.isArray(copy[key])) continue;
        const items = copy[key].filter((item) => item && typeof item === 'object' && !Array.isArray(item) && (key !== 'elements' || (Number.isSafeInteger(item.id) && typeof item.name === 'string')));
        if (items.length) kept[key] = items;
    }
    return kept;
}
