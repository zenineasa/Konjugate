/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The project's list of documents the assistant is pointed at (docs/projectSchema.md, `documents`; docs/proposals/assistantDocuments.md),
// and the rules for it that hold in any window: each document's id, name, link, fingerprint, size, pages and where it may be sent; which
// documents a request may send to a provider; the values taken from each; and a value's source after it is changed by hand.

import { staysOffInternet } from './endpointReach.mjs';

// The list as a project holds it, each entry checked, unknown fields kept for a newer Konjugate; an entry without an id or a link is
// left out.
export function normalizeDocuments(documents) {
    if (!Array.isArray(documents)) return [];
    const seen = new Set();
    const kept = [];
    for (const item of documents) {
        if (!item || typeof item !== 'object' || !Number.isInteger(item.id) || item.id < 1 || seen.has(item.id)) continue;
        if (!item.link || (typeof item.link.path !== 'string' && typeof item.link.relativePath !== 'string')) continue;
        seen.add(item.id);
        kept.push({
            ...item,
            name: String(item.name ?? '').trim() || String(item.link.relativePath ?? item.link.path).split(/[\\/]/).pop(),
            link: { ...(typeof item.link.path === 'string' ? { path: item.link.path } : {}), ...(typeof item.link.relativePath === 'string' ? { relativePath: item.link.relativePath } : {}) },
            sendTo: item.sendTo === 'hosted' ? 'hosted' : 'local'
        });
    }
    return kept;
}

// A document pointed to, as the project keeps it: never its text or its first lines, which are read again from the file.
export function documentEntry(id, described) {
    return {
        id, name: described.name, link: described.link, sha256: described.sha256, size: described.size, pages: described.pages, sendTo: 'local'
    };
}

export const nextDocumentId = (documents) => Math.max(0, ...documents.map((item) => item.id)) + 1;

// The same file pointed to again (by its fingerprint), so it is not listed twice.
export const sameDocument = (documents, described) => documents.find((item) => item.sha256 === described.sha256) ?? null;

// Every value of a project document taken from a document: { documentId, kind ('parameter' | 'state'), id, owner, symbol, value, unit,
// source }, a value changed by hand since included (its source says so).
export function citedValues(document) {
    const found = [];
    const parameter = (item, owner) => { if (item?.source) found.push({ kind: 'parameter', id: item.id, owner, symbol: item.symbol, value: item.value, unit: item.unit ?? '', source: item.source, documentId: item.source.documentId }); };
    for (const node of document?.nodes ?? []) {
        for (const state of node.states ?? []) if (state.source) found.push({ kind: 'state', id: state.id, owner: node.name, symbol: state.symbol, value: state.initialValue, unit: state.unit ?? '', source: state.source, documentId: state.source.documentId });
        for (const term of node.sourceTerms ?? []) for (const item of term.parameters ?? []) parameter(item, node.name);
        for (const reset of node.resets ?? []) for (const item of reset.parameters ?? []) parameter(item, node.name);
    }
    for (const edge of document?.edges ?? []) {
        for (const item of edge.parameters ?? []) parameter(item, edge.name);
        for (const reset of edge.resets ?? []) for (const item of reset.parameters ?? []) parameter(item, edge.name);
    }
    for (const item of document?.sharedParameters ?? []) parameter(item, '');
    return found;
}

// A source after its value is changed by hand: the document it came from, said, and no page or quote, which no longer hold.
export const sourceChangedByHand = (source) => (source && !source.changedByHand ? { documentId: source.documentId, changedByHand: true } : source);

// Which documents a request may send pages of (decision 4): to a model on this computer or this network, all; elsewhere, those the person
// allowed hosted models for, the others asked about (`ask`); and for a confidential project only to the person's own vendor account
// (Claude Code, Copilot, Antigravity) besides a model on this computer, none to another hosted provider (`refused`).
export function documentsSendable(documents, { provider = null, endpoint = '', confidential = false } = {}) {
    const ids = documents.map((item) => item.id);
    // A provider not known (not in the catalogue) is taken to be online and not the person's own account: nothing is sent it unasked.
    if (provider && staysOffInternet(provider.locality, endpoint)) return { allowed: ids, ask: [], refused: [] };
    if (confidential && !provider?.vendorTool) return { allowed: [], ask: [], refused: ids };
    return {
        allowed: documents.filter((item) => item.sendTo === 'hosted').map((item) => item.id),
        ask: documents.filter((item) => item.sendTo !== 'hosted').map((item) => item.id),
        refused: []
    };
}

// A hand edit (a card, the Parameters table) that changed a sourced value or its unit leaves the source saying it was changed by hand
// (docs/proposals/assistantDocuments.md). `before` and `after` are snapshots of any part of the model; holders are matched by id, a
// parameter's value being `value` and a state's `initialValue`. Mutates `after`; returns whether anything was marked.
export function markSourcesChangedByHand(before, after) {
    const held = new Map();
    const collect = (item, into) => {
        if (Array.isArray(item)) { item.forEach((entry) => collect(entry, into)); return; }
        if (!item || typeof item !== 'object') return;
        if (item.source && typeof item.source === 'object' && 'documentId' in item.source && item.id !== undefined) into.push(item);
        for (const [key, value] of Object.entries(item)) if (key !== 'source' && value && typeof value === 'object') collect(value, into);
    };
    const earlier = [];
    collect(before, earlier);
    for (const holder of earlier) held.set(`${holder.id}`, holder);
    const later = [];
    collect(after, later);
    let marked = false;
    for (const holder of later) {
        if (holder.source.changedByHand) continue;
        const was = held.get(`${holder.id}`);
        if (!was) continue;
        const field = 'initialValue' in holder ? 'initialValue' : 'value';
        if (was[field] !== holder[field] || (was.unit ?? '') !== (holder.unit ?? '')) {
            holder.source = sourceChangedByHand(holder.source);
            marked = true;
        }
    }
    return marked;
}

// A picture document (a photo of a nameplate, a scan saved as an image): one page with no text, sent as a picture (stage 2). By its name,
// as src/documentText.mjs reads it.
export const isPictureDocument = (item) => /\.(jpe?g|png|webp|gif|bmp)$/i.test(String(item?.name ?? ''));
