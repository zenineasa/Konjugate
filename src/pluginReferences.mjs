/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// Where a model names an installed plugin's provider (`implementation.kind: "plugin"`, docs/projectSchema.md), without a disk: finding
// those references in a model, resolving each through a function the host supplies (the desktop reads the plugin's directory, the web
// edition its browser storage), and saying which plugins a model needs that are not available. pluginResolver.mjs (desktop) and
// webPackageStore.mjs (web) are the two hosts, so a reference means the same thing in both.

import { fittedInUse } from './fittedParts.mjs';
import { englishText } from './i18n.mjs';
import { packageKey } from './packageInspection.mjs';

export class PluginResolutionError extends Error {
    // `message`: the words, or messagePart(key, values), which .message holds in English and localizedMessage shows translated.
    constructor(message, code = 'PLUGIN_RESOLUTION_FAILED') {
        const part = typeof message === 'object' && typeof message?.messageKey === 'string';
        super(part ? englishText(message.messageKey, message.values) : message);
        if (part) {
            this.key = message.messageKey;
            this.values = message.values ?? {};
        }
        this.name = 'PluginResolutionError';
        this.code = code;
    }
}

export const pluginIdPattern = /^[a-z][A-Za-z0-9]*(?:\.[a-z][A-Za-z0-9]*)+$/;
export const pluginVersionPattern = /^[0-9A-Za-z][0-9A-Za-z.+-]*$/;

// Every implementation in a model that may name a plugin, with what it belongs to: a node's own program (a node provider,
// docs/proposals/solverPlugins.md, recommendation 1), nodes' source terms, edges and relationship arrays' definitions
// (src/relationshipArrays.mjs), which a file holds once for all their members.
export function* implementationsOf(document) {
    for (const node of document.nodes ?? []) {
        if (node.implementation) yield [node, node.implementation, { kind: 'node', node }];
        for (const term of node.sourceTerms ?? []) yield [term, term.implementation, { kind: 'sourceTerm', node }];
    }
    for (const edge of document.edges ?? []) yield [edge, edge.implementation, { kind: 'edge' }];
    for (const array of document.relationshipArrays ?? []) if (array?.definition) yield [array.definition, array.definition.implementation, { kind: 'array' }];
}

export const isPluginReference = (implementation) => implementation?.kind === 'plugin';
// A plugin reference a run needs the plugin for: one whose fitted version is in use runs as its equations, and the plugin is never loaded
// (docs/proposals/fittedParts.md, "Where live cannot run"), so the plugin need not be installed.
const neededReference = (implementation) => isPluginReference(implementation) && !fittedInUse(implementation);

// Replaces each plugin reference a run needs (not one whose fitted version is in use) in `content` (JSON text or an object) with what
// `resolveImplementation(reference, owner)` returns, `owner` saying what it belongs to ({ kind: 'node' | 'sourceTerm' | 'edge' | 'array',
// node }), awaiting them in turn. Returns the model as JSON text, and the text unchanged when it holds no reference. `owned`: `content` is the caller's own
// document, changed in place and given back as a document (a model too large for one text never becomes one: docs/proposals/largerProjects.md).
export async function resolveReferencesInDocument(content, resolveImplementation, { owned = false } = {}) {
    // Text naming no implementation is given back as it is, unread: a large model is not parsed for nothing.
    if (typeof content === 'string' && !content.includes('\\u') && !content.includes('"implementation"')) return content;
    const document = typeof content === 'string' ? JSON.parse(content) : owned ? content : structuredClone(content);
    let changed = false;
    for (const [holder, implementation, owner] of implementationsOf(document)) {
        // Only a plugin's resolved entry is read from a file (sourceIsEntryPath, set by the host's resolver): a model's own program saying
        // so (a file naming another file as its source) is given its source as text.
        if (implementation && Object.hasOwn(implementation, 'sourceIsEntryPath') && !neededReference(implementation)) {
            delete implementation.sourceIsEntryPath;
            changed = true;
        }
        if (!neededReference(implementation)) continue;
        changed = true;
        holder.implementation = await resolveImplementation(implementation, owner);
    }
    if (owned && typeof content !== 'string') return document;
    return changed ? JSON.stringify(document) : (typeof content === 'string' ? content : JSON.stringify(document));
}

// The plugins a model names: [{ pluginId, pluginVersion, providerIds }], one per plugin and version. `needed`: only those a run of it as
// saved needs, leaving out parts whose fitted version is in use.
export function pluginReferencesIn(document, { needed = false } = {}) {
    const found = new Map();
    for (const [, implementation] of implementationsOf(document)) {
        if (!(needed ? neededReference(implementation) : isPluginReference(implementation))) continue;
        const key = packageKey('plugin', implementation.pluginId, implementation.pluginVersion);
        const entry = found.get(key) ?? { pluginId: implementation.pluginId, pluginVersion: implementation.pluginVersion, providerIds: [] };
        if (implementation.providerId && !entry.providerIds.includes(implementation.providerId)) entry.providerIds.push(implementation.providerId);
        found.set(key, entry);
    }
    return [...found.values()];
}

// Of the plugins a run of the model as saved needs, those that cannot be used here, and why: `installed` is the Extensions list. A part
// whose fitted version is in use needs no plugin. `reason` is
// 'not-installed', 'other-version' (the plugin is installed, but not the version the model pins; `installedVersions` says which),
// 'disabled', or 'incompatible'.
export function missingPluginReferences(document, installed) {
    const plugins = installed.filter((entry) => entry.packageType === 'plugin');
    const missing = [];
    for (const reference of pluginReferencesIn(document, { needed: true })) {
        const sameVersion = plugins.find((entry) => entry.packageId === reference.pluginId && entry.version === reference.pluginVersion);
        if (sameVersion?.incompatible) missing.push({ ...reference, reason: 'incompatible' });
        else if (sameVersion && sameVersion.enabled === false) missing.push({ ...reference, reason: 'disabled' });
        else if (!sameVersion) {
            const installedVersions = plugins.filter((entry) => entry.packageId === reference.pluginId).map((entry) => entry.version);
            missing.push({ ...reference, reason: installedVersions.length ? 'other-version' : 'not-installed', installedVersions });
        }
    }
    return missing;
}
