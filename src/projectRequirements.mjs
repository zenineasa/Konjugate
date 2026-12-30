/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What a project file may say it needs in its top-level `requires` (docs/projectSchema.md), and the check this version makes when it opens
// one (docs/proposals/largerProjects.md, recommendation 4): a feature it does not know is refused at open, by name, so every later feature
// is refused in words by this version and every one after it, never half read. The engine refuses the same names when it compiles a run
// (checkRequiredFeatures, engine/src/wholeModelIntegration.cpp); some are the app's alone (an FMU's start values and kept files, a root
// port's test signal), handled before the engine sees the model.
//
// Each name is the constant of the module that writes it; tests/projectRequirements.test.mjs holds this list to them.
export const knownProjectRequirements = Object.freeze([
    'fmuStartValues', // src/nodeProgram.mjs
    'fmuAttachments', // src/nodeProgram.mjs
    'bindingTransforms', // src/nodeProgram.mjs
    'settlingNodePrograms', // src/nodeProgram.mjs
    'resets', // src/resets.mjs
    'resetCrossings', // src/resets.mjs
    'rootPortSignals', // src/components.mjs
    'relationshipArrays', // src/relationshipArrays.mjs
    'chunkedModel', // src/projectFileForms.mjs
    'equalityTolerance', // src/equalityTolerance.mjs
    'fittedParts', // src/fittedParts.mjs
    'fmiModelExchange', // src/nodeProgram.mjs
    'algebraicStates', // src/algebraicStates.mjs: balances, found states and conditions
    'solvedSettlingRings' // src/ratesAndUpdates.mjs: rings of settling Updates solved at once (numerics.settleRings)
]);

const known = new Set(knownProjectRequirements);

// The first thing `document.requires` names that this version does not know, as text, or null.
export function unknownProjectRequirement(document) {
    const required = document?.requires;
    if (!Array.isArray(required)) return null;
    const unknown = required.find((entry) => typeof entry !== 'string' || !known.has(entry));
    return unknown === undefined ? null : String(typeof unknown === 'string' ? unknown : JSON.stringify(unknown));
}

// Sentinel relationship placed first in a file that needs a feature released versions lack: its source node (0) does not exist, so
// every released app refuses the file at open, naming it, while this version recognises it by `sentinel`.
// Algebraic states' sentinel name (src/algebraicStates.mjs): English in every language, since it is data; the version is the first release
// that reads algebraic states. Here, with the notice a component's description starts with beside it, so that relationship arrays' held form
// (src/relationshipArrays.mjs, which algebraicStates.mjs's imports reach) takes that notice off as it takes off its own.
export const algebraicStatesSentinelName = 'Needs a newer Konjugate (3.2 or later): algebraic states';
export const algebraicStatesNotice = `${algebraicStatesSentinelName}.`;

export function sentinelEdge({ id, name, requirement }) {
    return {
        id,
        name,
        sentinel: requirement,
        source: { nodeId: 0 },
        target: { nodeId: 0 }
    };
}
