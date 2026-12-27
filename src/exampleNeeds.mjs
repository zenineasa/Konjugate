/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What in a model the web edition cannot do, so a person who opened it there from an "Open this example" link is told plainly, with
// the download beside it (docs/proposals/openExampleLinks.md, "Examples that need the desktop"). Read from the model itself, with the
// fields docs/projectSchema.md defines, and worked out twice: by scripts/buildWebShell.mjs into the web manifest (so the Examples dialog
// can say it on a card), and on the model as it loads, which is the answer that counts. What a model cannot show (an example whose guide
// is about the assistant) is written in examples/manifest.json as "needs". No DOM and no Node.
//
// Not on the list: an FMU or a C++ program with a fitted version (the web edition runs that in its place and says so), Python programs (the web edition runs them, through Pyodide), gamepads and MIDI controllers (the browser's own
// Gamepad and Web MIDI, which the web edition uses and, where a browser lacks one, says so), and input bindings (kept per person, not
// in the model).

// In the order they are said.
export const exampleNeedCodes = Object.freeze(['fmu', 'cppProgram', 'liveTwin', 'assistant']);

// The codes a model needs, in exampleNeedCodes' order: `fmu` for an FMU anywhere (an implementation or provider of kind "fmi", in a
// node, an edge or a component definition), `cppProgram` for a C++ program (kind "cpp"), `liveTwin` for a twin set up on the model (its
// window, and a live source's connection, are the desktop's). `declared` adds what examples/manifest.json says beyond the model.
export function exampleNeeds(projectDocument, declared = []) {
    const needs = new Set(declared.filter((code) => exampleNeedCodes.includes(code)));
    const seen = new Set();
    const walk = (value) => {
        if (!value || typeof value !== 'object' || seen.has(value)) return;
        seen.add(value);
        if (Array.isArray(value)) {
            value.forEach(walk);
            return;
        }
        // A part with a fitted version runs as it where it cannot run live (docs/proposals/fittedParts.md), so it needs nothing.
        const fittedStandIn = Boolean(value.fitted?.outputs?.length) && value.fitted.outputs.every((output) => output?.equation?.mathJson !== undefined);
        if (value.kind === 'fmi' && ('fmuId' in value || 'fmuSha256' in value) && !fittedStandIn) needs.add('fmu');
        if (value.kind === 'cpp' && ('source' in value || 'providerApiVersion' in value) && !fittedStandIn) needs.add('cppProgram');
        Object.values(value).forEach(walk);
    };
    walk(projectDocument?.nodes);
    walk(projectDocument?.edges);
    // A relationship array's program, written once for every member (docs/relationshipArrays.md).
    walk(projectDocument?.relationshipArrays);
    walk(projectDocument?.subsystemDefinitions);
    if (projectDocument?.twin?.source?.kind) needs.add('liveTwin');
    return exampleNeedCodes.filter((code) => needs.has(code));
}
