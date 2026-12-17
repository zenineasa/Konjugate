/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Makes Robertson's reference for the comparisons (problems.mjs), committed as references/robertson.json, by hand and once: no session
// computes it. Robertson's committed reference (chemistry/robertson/reference.json) holds only checkpoints, so the samples the comparisons
// need are solved here by Julia (julia/robertsonReference.jl): Radau IIA of adaptive order with the exact Jacobian at rtol 1e-14 and atol
// 1e-26, restarted at every sample, and Radau IIA of order 9 the same way as a check. Kept with it: how far the check is from it, how far
// the committed checkpoints it shares are, and, with --against <file>, how far an earlier reference is (the SciPy Radau one the comparisons computed until December 2026).
//
//   node benchmarks/comparisons/robertsonReference.mjs [--against <earlier reference.json>]

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { errorMetrics } from '../lib/metrics.mjs';
import { comparisonProblems, robertsonReferencePath, toolSpecification } from './problems.mjs';
import { juliaArguments, juliaEnvironment, juliaLauncher } from './tools.mjs';

const { values: options } = parseArgs({ options: { against: { type: 'string' } } });
const here = import.meta.dirname;
const problem = comparisonProblems().find(({ id }) => id === 'robertson');
const work = mkdtempSync(join(tmpdir(), 'konjugateRobertsonReference-'));
try {
    const specPath = join(work, 'spec.json');
    const outputPath = join(work, 'output.json');
    writeFileSync(specPath, JSON.stringify(toolSpecification(problem, problem.reference)));
    const julia = spawnSync(juliaLauncher(), juliaArguments(`--project=${join(here, 'julia')}`, '--startup-file=no', join(here, 'julia', 'robertsonReference.jl'), specPath, outputPath),
        { env: juliaEnvironment(), stdio: ['ignore', 'inherit', 'inherit'] });
    if (julia.status !== 0) throw new Error(`Julia did not compute the reference (exit ${julia.status}).`);
    const { reference: radau, check, versions } = JSON.parse(readFileSync(outputPath, 'utf8'));
    const relative = (samples) => errorMetrics(samples, radau).relativeError;
    // The committed checkpoints at the sample times they share, each state relative to its own value.
    const { times: checkpointTimes, states } = problem.reference.checkpoints;
    const against = checkpointTimes.map((time, index) => [problem.times.indexOf(time), states[index]]).filter(([sample]) => sample >= 0)
        .map(([sample, state]) => Math.max(...state.map((value, k) => Math.abs(radau[sample][k] - value) / Math.max(Math.abs(value), 1e-300))));
    const earlier = options.against ? JSON.parse(readFileSync(options.against, 'utf8')) : null;
    const reference = {
        source: 'Julia OrdinaryDiffEq AdaptiveRadau (Radau IIA of adaptive order) with the exact Jacobian, rtol 1e-14, atol 1e-26, restarted at every sample (benchmarks/comparisons/robertsonReference.mjs)',
        times: problem.times,
        samples: radau,
        checkAgreement: { method: 'Julia OrdinaryDiffEq RadauIIA9, the same way', relativeDifference: relative(check) },
        largestRelativeDifferenceFromCommittedCheckpoints: against.length ? Math.max(...against) : null,
        checkpointsCompared: against.length,
        ...(earlier ? { earlierReference: { source: earlier.source, versions: earlier.versions ?? null, relativeDifference: relative(earlier.samples) } } : {}),
        versions
    };
    writeFileSync(robertsonReferencePath, `${JSON.stringify(reference, null, 1)}\n`);
    console.log(`Wrote ${robertsonReferencePath}: ${radau.length} samples; RadauIIA9 within ${reference.checkAgreement.relativeDifference.toExponential(2)}, `
        + `${against.length} committed checkpoints within ${reference.largestRelativeDifferenceFromCommittedCheckpoints?.toExponential(2)}`
        + `${earlier ? `, the earlier reference within ${reference.earlierReference.relativeDifference.toExponential(2)}` : ''}.`);
} finally {
    rmSync(work, { recursive: true, force: true });
}
