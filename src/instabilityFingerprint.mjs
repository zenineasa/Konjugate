/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The pure, dependency-free half of src/postRunStabilityDiagnostics.mjs's post-run phase, split
// into its own module specifically so it can be imported directly from the renderer
// (contextIsolation: true, nodeIntegration: false -- no node: builtins available there), unlike
// postRunStabilityDiagnostics.mjs itself, which pulls in node:fs/node:child_process for
// checkSubstepConvergence()'s real engine re-runs. postRunStabilityDiagnostics.mjs re-exports both
// of these, so every existing import of them from there keeps working unchanged.

function nodeContainingState(document, stateId) {
    return document.nodes.find((node) => node.states.some((state) => state.id === stateId));
}

// The largest |difference| in each of the last three windows of `differences`, each window a sixth
// of them (at least one), must exceed the previous window's by `growthRatioThreshold` per sample.
function stillGrowingAtEnd(differences, growthRatioThreshold, negligibleDifference) {
    const width = Math.max(1, Math.floor(differences.length / 6));
    if (differences.length < 3 * width) return false;
    const peak = (end) => {
        let largest = 0;
        for (let index = end - width; index < end; index += 1) largest = Math.max(largest, Math.abs(differences[index]));
        return largest;
    };
    const end = differences.length;
    const [early, middle, late] = [peak(end - 2 * width), peak(end - width), peak(end)];
    if (!(early > negligibleDifference)) return false;
    const required = growthRatioThreshold ** width;
    return middle > required * early && late > required * middle;
}

// The classic Explicit Euler instability fingerprint -- a first difference that grows AND
// alternates sign every step, from an eigenvalue past the `|1 + stepSize·λ| ≤ 1` boundary on the
// negative side -- is only a meaningful read on a node stepped once per recorded output sample.
// A node substepped internally (numerics.substepsPerGlobalStep > 1) can still be genuinely
// unstable at the substep level without that alternation surviving into its once-per-global-step
// recorded output, so this function reports growth generally (the substep-count-agnostic signal)
// and only additionally claims the specific "classic sawtooth" fingerprint when substeps === 1.
// Sustained growth alone cannot distinguish a numerically-unstable-but-physically-stable model
// from a model whose underlying physics is genuinely, correctly unstable (an inverted pendulum
// falling over is not a numerics bug) -- this is a heuristic finding, not a diagnosis, exactly
// like the pre-run phase's own Jacobian check in the parent proposal.
// A run of consecutive growing steps alone is not growth: sampled finely, any smooth start (a
// mass pulled off from rest, each swing of a damped oscillation) grows its first difference for
// dozens of samples in a row, then settles. So a state is reported only when its growth is still
// going on as the run ends: the largest first difference in each of the run's last three windows
// (a sixth of the run each) exceeds the one before at the same per-sample rate. A run that settles
// shrinks there, a bounded one (a limit cycle, chaos) stays level, and a settled run kicked late
// grows in one window only. A state whose value stops being finite is reported as well.
export function detectInstabilityFingerprint(result, document, {
    minimumConsecutiveGrowthSteps = 4,
    growthRatioThreshold = 1.05,
    negligibleDifference = 1e-9,
    sawtoothSignFlipFraction = 0.7
} = {}) {
    if (result.samples.length < minimumConsecutiveGrowthSteps + 2) return [];
    const stateIds = result.samples[0].states.map((state) => state.stateId);
    const findings = [];
    for (const stateId of stateIds) {
        const allValues = result.samples.map((sample) => sample.states.find((state) => state.stateId === stateId).value);
        const firstNonFinite = allValues.findIndex((value) => !Number.isFinite(value));
        const diverged = firstNonFinite >= 0;
        const values = diverged ? allValues.slice(0, firstNonFinite) : allValues;
        const differences = [];
        for (let index = 1; index < values.length; index += 1) differences.push(values[index] - values[index - 1]);

        let longestGrowthRun = 0;
        let currentGrowthRun = 0;
        let signFlips = 0;
        let comparableSteps = 0;
        for (let index = 1; index < differences.length; index += 1) {
            const previous = differences[index - 1];
            const current = differences[index];
            if (Math.abs(previous) < negligibleDifference) { currentGrowthRun = 0; continue; }
            comparableSteps += 1;
            if (Math.sign(current) !== 0 && Math.sign(current) !== Math.sign(previous)) signFlips += 1;
            if (Math.abs(current) > growthRatioThreshold * Math.abs(previous)) {
                currentGrowthRun += 1;
                longestGrowthRun = Math.max(longestGrowthRun, currentGrowthRun);
            } else {
                currentGrowthRun = 0;
            }
        }
        if (!diverged && (longestGrowthRun < minimumConsecutiveGrowthSteps
            || !stillGrowingAtEnd(differences, growthRatioThreshold, negligibleDifference))) continue;

        const node = nodeContainingState(document, stateId);
        const substeps = node?.numerics?.substepsPerGlobalStep ?? 1;
        const alternatingSignFraction = comparableSteps ? signFlips / comparableSteps : 0;
        findings.push({
            nodeId: node?.id ?? null,
            stateId,
            longestGrowthRun,
            alternatingSignFraction,
            classicSawtoothFingerprint: substeps === 1 && alternatingSignFraction >= sawtoothSignFlipFraction
        });
    }
    return findings;
}

// The "auto-apply the fix" step deliberately reuses assistantOperations.mjs's existing
// `updateNode` operation kind (already the mechanism the AI assistant and any future UI use to
// change a node's substepsPerGlobalStep) rather than inventing a parallel mutation path -- pass
// the result to applyAssistantProposal(document, proposal) for the same undo-tracked application
// every other assistant-driven edit already gets, for free.
export function recommendedSubstepFixProposal(nodeId, substeps) {
    return { proposalVersion: 1, operations: [{ kind: 'updateNode', nodeRef: nodeId, substepsPerGlobalStep: substeps }] };
}
