/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import test from 'node:test';
import { detectInstabilityFingerprint, recommendedSubstepFixProposal } from '../src/postRunStabilityDiagnostics.mjs';
import { applyAssistantProposal } from '../src/assistantOperations.mjs';

// Synthesizes a result whose stateId=11 trajectory alternates sign and doubles in magnitude every
// sample -- the textbook Explicit Euler instability shape for a real negative eigenvalue past the
// `|1 + stepSize·λ| ≤ 1` boundary.
function growingSawtoothResult(sampleCount = 10) {
    const samples = [];
    let value = 1;
    for (let index = 0; index < sampleCount; index += 1) {
        samples.push({ time: index * 0.1, states: [{ stateId: 11, value }] });
        value *= -2;
    }
    return { samples };
}

function boundedOscillationResult(sampleCount = 10) {
    const samples = [];
    for (let index = 0; index < sampleCount; index += 1) {
        samples.push({ time: index * 0.1, states: [{ stateId: 11, value: Math.sin(index) }] });
    }
    return { samples };
}

function documentWithOneNode(substeps) {
    return {
        format: 'konjugate', version: 1,
        nodes: [{ id: 1, name: 'Node', states: [{ id: 11, name: 'X', symbol: 'x' }], sourceTerms: [], numerics: { substepsPerGlobalStep: substeps } }],
        edges: []
    };
}

test('detectInstabilityFingerprint flags a growing, sign-alternating trajectory on a single-substep node as the classic sawtooth', () => {
    const findings = detectInstabilityFingerprint(growingSawtoothResult(), documentWithOneNode(1));
    assert.equal(findings.length, 1);
    assert.equal(findings[0].nodeId, 1);
    assert.equal(findings[0].stateId, 11);
    assert.equal(findings[0].classicSawtoothFingerprint, true);
    assert.ok(findings[0].alternatingSignFraction > 0.9);
});

test('detectInstabilityFingerprint still flags growth on a multi-substep node, but not as the classic sawtooth', () => {
    const findings = detectInstabilityFingerprint(growingSawtoothResult(), documentWithOneNode(4));
    assert.equal(findings.length, 1);
    assert.equal(findings[0].classicSawtoothFingerprint, false,
        'The classic single-step sawtooth fingerprint should not be claimed for a node stepped internally more than once per recorded sample.');
});

test('detectInstabilityFingerprint reports nothing for a bounded, non-growing trajectory', () => {
    const findings = detectInstabilityFingerprint(boundedOscillationResult(), documentWithOneNode(1));
    assert.deepEqual(findings, []);
});

test('detectInstabilityFingerprint reports nothing when the result is too short to judge a sustained trend', () => {
    const findings = detectInstabilityFingerprint(growingSawtoothResult(3), documentWithOneNode(1));
    assert.deepEqual(findings, []);
});

// A trajectory sampled every 1 ms, as the quarter-car co-simulation example records one.
function sampledResult(valueAt, { duration = 4, interval = 0.001 } = {}) {
    const samples = [];
    for (let index = 0; index <= Math.round(duration / interval); index += 1) {
        const time = index * interval;
        samples.push({ time, states: [{ stateId: 11, value: valueAt(time) }] });
    }
    return { samples };
}

// The step response of a damped mass on a spring (natural frequency 10 rad/s, damping ratio 0.2): it starts from rest, so for its first
// samples each change is bigger than the last, and then it settles. This is what flagged every state of the quarter-car example.
const settlingStepResponse = (time) => 1 - Math.exp(-2 * time) * (Math.cos(9.8 * time) + (2 / 9.8) * Math.sin(9.8 * time));

test('detectInstabilityFingerprint reports nothing for a finely sampled run that accelerates from rest and then settles', () => {
    const result = sampledResult(settlingStepResponse);
    // The old rule's own signal is there: dozens of growing steps in a row at the start.
    const differences = result.samples.slice(1, 16).map((sample, index) => Math.abs(sample.states[0].value - result.samples[index].states[0].value));
    assert.ok(differences.every((difference, index) => index === 0 || difference > 1.05 * differences[index - 1]), 'The fixture must start by accelerating.');
    assert.deepEqual(detectInstabilityFingerprint(result, documentWithOneNode(1)), []);
});

test('detectInstabilityFingerprint reports nothing for a finely sampled bounded oscillation, nor for a settled run kicked again near its end', () => {
    assert.deepEqual(detectInstabilityFingerprint(sampledResult((time) => Math.sin(10 * time)), documentWithOneNode(1)), []);
    const kickedLate = (time) => settlingStepResponse(time) + (time > 3.7 ? settlingStepResponse(time - 3.7) : 0);
    assert.deepEqual(detectInstabilityFingerprint(sampledResult(kickedLate), documentWithOneNode(1)), []);
});

test('detectInstabilityFingerprint flags a finely sampled oscillation that keeps growing to the end of the run', () => {
    // Growing by 10% per sample at a 0.1 s output interval, the shape of Explicit Euler past its stability boundary on an oscillator.
    const result = sampledResult((time) => Math.exp(Math.log(1.1) * time / 0.1) * Math.sin(3 * time), { duration: 8, interval: 0.1 });
    const findings = detectInstabilityFingerprint(result, documentWithOneNode(1));
    assert.equal(findings.length, 1);
    assert.equal(findings[0].stateId, 11);
    assert.equal(findings[0].classicSawtoothFingerprint, false);
});

test('detectInstabilityFingerprint flags a state whose value stopped being finite', () => {
    const result = sampledResult((time) => (time < 2 ? settlingStepResponse(time) : Infinity));
    assert.equal(detectInstabilityFingerprint(result, documentWithOneNode(1)).length, 1);
});

test('recommendedSubstepFixProposal reuses the existing updateNode operation and actually applies through applyAssistantProposal', () => {
    const proposal = recommendedSubstepFixProposal(1, 16);
    assert.deepEqual(proposal, { proposalVersion: 1, operations: [{ kind: 'updateNode', nodeRef: 1, substepsPerGlobalStep: 16 }] });

    const { document } = applyAssistantProposal(documentWithOneNode(1), proposal);
    assert.equal(document.nodes[0].numerics.substepsPerGlobalStep, 16);
});
