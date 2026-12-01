/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A control room's tabs (docs/proposals/twinFollowedStates.md, "Step 5: tabs"): what a person wants to see together, each a name and the
// signals in it, by their names in the twin (measured ones and inputs). Kept with the setup as `layout.tabs`. A room of up to
// tabsAbove measured signals has none unless they are arranged; above it they are suggested, from the first of these that gives more
// than one: the model's top-level subsystems, the source's own paths, and else one tab.

// Above how many measured signals a room is given tabs to start with (open decision 5).
export const tabsAbove = 8;
const mostTabs = 50;
const mostName = 60;

// The tabs kept with a setup, of the signals it has (`names`): each with a name and what is in it, in order; null for none.
export function normalizeTabs(raw, names) {
    if (!Array.isArray(raw)) return null;
    const known = new Set(names);
    const taken = new Set();
    const tabs = [];
    for (const tab of raw.slice(0, mostTabs)) {
        const name = typeof tab?.name === 'string' ? tab.name.trim().slice(0, mostName) : '';
        if (!name || taken.has(name)) continue;
        taken.add(name);
        tabs.push({ name, items: [...new Set((Array.isArray(tab.items) ? tab.items : []).filter((item) => known.has(item)))] });
    }
    return tabs.length ? tabs : null;
}

// The top-level subsystem a node is in, by its name; null at the top level.
function topSubsystem(document, nodeId) {
    const subsystems = new Map((document.subsystems ?? []).map((subsystem) => [subsystem.id, subsystem]));
    let current = subsystems.get(document.nodes?.find((node) => node.id === nodeId)?.subsystemId);
    const seen = new Set();
    while (current?.parentSubsystemId && subsystems.has(current.parentSubsystemId) && !seen.has(current.id)) {
        seen.add(current.id);
        current = subsystems.get(current.parentSubsystemId);
    }
    return current?.name ?? null;
}

// The nodes that read a shared parameter, by its id: through a term's own parameter that takes its value from it, or a relationship's.
function readersOf(document, parameterId) {
    const takes = (parameters) => (parameters ?? []).some((parameter) => parameter.sharedParameterId === parameterId);
    return new Set([
        ...(document.nodes ?? []).filter((node) => (node.sourceTerms ?? []).some((term) => takes(term.parameters))).map((node) => node.id),
        ...(document.edges ?? []).filter((edge) => takes(edge.parameters)).flatMap((edge) => [edge.source?.nodeId, edge.target?.nodeId])
    ]);
}

// The tabs to start with, or null where the room keeps one column. `mapping`: the setup's, [{ name, source, role, target }], `target`
// a state's or a shared parameter's id by its kind.
export function suggestTabs({ document, mapping, projectName = 'Signals' }) {
    const mapped = mapping.filter((entry) => entry.target && entry.role);
    const measured = mapped.filter((entry) => entry.role === 'output' && entry.target.kind === 'state');
    const inputs = mapped.filter((entry) => entry.role === 'input');
    if (measured.length <= tabsAbove) return null;
    const nodeOf = (stateId) => (document.nodes ?? []).find((node) => (node.states ?? []).some((state) => state.id === stateId))?.id;
    const grouped = (groupOf) => {
        const groups = new Map();
        for (const entry of measured) {
            const group = groupOf(entry) ?? projectName;
            if (!groups.has(group)) groups.set(group, []);
            groups.get(group).push(entry.name);
        }
        return groups;
    };
    // 1. The model's subsystems, an input in each whose nodes read its shared parameter (in every tab when none does).
    const bySubsystem = grouped((entry) => topSubsystem(document, nodeOf(entry.target.id)));
    if (bySubsystem.size > 1) {
        return [...bySubsystem].map(([name, items]) => {
            const there = (input) => {
                const readers = readersOf(document, input.target.id);
                const anywhere = [...bySubsystem.keys()].some((group) => [...readers].some((nodeId) => (topSubsystem(document, nodeId) ?? projectName) === group));
                return !anywhere || [...readers].some((nodeId) => (topSubsystem(document, nodeId) ?? projectName) === name);
            };
            return { name, items: [...items, ...inputs.filter(there).map((input) => input.name)] };
        });
    }
    // 2. The source's own paths (plant/line2/valve, ns=2;s=Line2.Valve): the first part of the path that differs.
    const parts = (entry) => String(entry.source ?? entry.name).split(/[/.:;\\]+/).filter(Boolean);
    const paths = measured.map(parts);
    const depth = Math.min(...paths.map((path) => path.length)) - 1;
    for (let level = 0; level < depth; level += 1) {
        const byPath = grouped((entry) => parts(entry)[level]);
        if (byPath.size <= 1) continue;
        if (byPath.size > Math.min(mostTabs, measured.length / 2)) break;
        return [...byPath].map(([name, items]) => {
            const own = inputs.filter((input) => parts(input)[level] === name);
            const elsewhere = (input) => ![...byPath.keys()].includes(parts(input)[level]);
            return { name, items: [...items, ...own.map((input) => input.name), ...inputs.filter(elsewhere).map((input) => input.name)] };
        });
    }
    // 3. One tab: signals are not cut into eights under names that mean nothing.
    return [{ name: projectName, items: [...measured, ...inputs].map((entry) => entry.name) }];
}
