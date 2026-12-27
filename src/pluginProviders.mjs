/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The providers installed plugins contribute, as choices for an edge's, a source term's or a node's implementation (`kind: "plugin"`,
// see docs/projectSchema.md): pinned to the plugin's installed version. Pure functions.

// From the Extensions list: [{ value, label, reference: { pluginId, pluginVersion, providerId } }]. `nodes`: the node providers, for a node's
// own program, each with its `settings` declarations; otherwise the relationship providers. A node provider runs a node, never an edge or
// a node's own part (docs/proposals/solverPlugins.md, recommendation 1).
export function pluginProviderChoices(entries = [], { nodes = false } = {}) {
    const choices = [];
    for (const entry of entries) {
        if (entry.packageType !== 'plugin' || entry.enabled === false) continue;
        for (const contribution of entry.manifest?.contributes ?? []) {
            if (!contribution.providerId || (contribution.kind && contribution.kind !== 'provider')) continue;
            if ((contribution.providerKind === 'computationalNode') !== nodes) continue;
            // An entry that says which runtimes can run here (the web edition's) offers only those.
            if (entry.runnableRuntimes && !entry.runnableRuntimes.includes(contribution.runtime)) continue;
            const reference = { pluginId: entry.packageId, pluginVersion: entry.version, providerId: contribution.providerId };
            choices.push({
                value: pluginProviderValue(reference),
                label: `${entry.name ?? entry.packageId} ${entry.version}: ${contribution.providerId}${contribution.runtime ? ` (${contribution.runtime === 'cpp' ? 'C++' : 'Python'})` : ''}`,
                reference,
                ...(nodes ? { settings: contribution.settings ?? [], name: contribution.name ?? contribution.providerId, pluginName: entry.name ?? entry.packageId } : {})
            });
        }
    }
    return choices;
}

export function pluginProviderValue(implementation) {
    return implementation?.pluginId ? JSON.stringify([implementation.pluginId, implementation.pluginVersion, implementation.providerId]) : '';
}
