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
    return record;
}
