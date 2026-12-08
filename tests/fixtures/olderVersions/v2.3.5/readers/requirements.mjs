/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What the app released as v2.3.5 did with a file's top-level `requires`, so that tests can say how that release meets a feature this
// version writes (tests/releasedVersions.test.mjs). Its open path kept the list as the file said it (hydrateProjectDocument, in
// projectDocument.mjs beside this file); its Save wrote it back through the functions below; its engine refused, when it compiled a run,
// every name it did not know. Copied from the v2.3.5 tag, unchanged but for `export` where the release had none:
//   programSettlesUpdates, src/ratesAndUpdates.mjs line 179
//   fmuStartValuesRequirement ... documentRequires, src/nodeProgram.mjs lines 173-226
//   rootPortSignalsRequirement, src/components.mjs line 741; rootPortRequires, line 791
// and, ported from C++ word for word, checkRequiredFeatures, engine/src/wholeModelIntegration.cpp line 401.

export function programSettlesUpdates(node, updateStateIds = null) {
    if (node?.implementation?.updates !== 'settle' || node.implementation.kind === 'fmi') return false;
    const updates = updateStateIds ?? new Set((node.states ?? []).filter((state) => state.kind === 'update').map((state) => Number(state.id)));
    return (node.implementation.outputs ?? []).some((output) => output.setsValue === true || updates.has(Number(output.stateId)));
}

export const fmuStartValuesRequirement = 'fmuStartValues';
export const fmuAttachmentsRequirement = 'fmuAttachments';

export function fmuKeptInProject(implementation) {
    return implementation?.kind === 'fmi' && typeof implementation.fmuSha256 === 'string' && !implementation.fmuLink;
}

function fmuBindingTargeted(binding) {
    if (binding?.kind === 'value') return true;
    if (binding?.kind === 'parameter') return binding.sharedParameterId !== undefined && binding.sharedParameterId !== null;
    if (binding?.kind === 'state') return binding.stateId !== undefined && binding.stateId !== null;
    return false;
}

export function fmuUsesStartValues(implementation, ports = null) {
    if (implementation?.kind !== 'fmi') return false;
    const bindings = implementation.bindings ?? [];
    if (bindings.some((binding) => binding?.kind === 'value' || !fmuBindingTargeted(binding))) return true;
    const bound = new Set(bindings.map((binding) => binding?.key));
    return (ports?.inputs ?? []).some((port) => !bound.has(port.key));
}

export const settlingNodeProgramsRequirement = 'settlingNodePrograms';

export function documentRequires(previous, nodes, portsFor = () => null) {
    const others = (previous ?? []).filter((entry) => entry !== fmuStartValuesRequirement && entry !== fmuAttachmentsRequirement && entry !== settlingNodeProgramsRequirement);
    const settling = (nodes ?? []).some((node) => !node?.deleted && programSettlesUpdates(node));
    const fmuNodes = (nodes ?? []).filter((node) => node?.implementation?.kind === 'fmi');
    const needed = fmuNodes.some((node) => fmuUsesStartValues(node.implementation, portsFor(node.implementation)))
        || ((previous ?? []).includes(fmuStartValuesRequirement) && fmuNodes.length > 0);
    const kept = fmuNodes.some((node) => fmuKeptInProject(node.implementation));
    return [...others, ...(needed ? [fmuStartValuesRequirement] : []), ...(kept ? [fmuAttachmentsRequirement] : []), ...(settling ? [settlingNodeProgramsRequirement] : [])];
}

export const rootPortSignalsRequirement = 'rootPortSignals';

export function rootPortRequires(requires, component) {
    const others = (requires ?? []).filter((entry) => entry !== rootPortSignalsRequirement);
    return (component?.ports ?? []).some((port) => port.signal) ? [...others, rootPortSignalsRequirement] : others;
}

// The release's Save: `requires` as serializeProjectDocument wrote it (src/renderer/renderer.mjs line 12120), from the model as opened.
export function savedRequires(model, nodes = [], component = null) {
    return rootPortRequires(documentRequires(model.requires, nodes), component);
}

// The release's engine at compile: throws, naming the first feature it does not know, as the C++ does (CodedError requiresUnknownFeature).
export function checkRequiredFeatures(document) {
    const required = document?.requires;
    if (!required) return;
    const known = new Set(['settlingNodePrograms']);
    for (const name of required) {
        if (!known.has(name)) {
            const error = new Error(`This model requires "${name}", which this version of Konjugate does not know; open it in a newer version.`);
            error.code = 'requiresUnknownFeature';
            throw error;
        }
    }
}
