/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Makes the diode ladder's reference for the comparisons (problems.mjs), committed as references/diodeLadder<size>.json, by hand and once:
// no session computes it. Julia (julia/diodeLadderReference.jl) solves the ladder's equations with a singular mass matrix by Radau IIA of
// order 5 at rtol 1e-12, restarted at every sample, and by Rodas5P the same way as a check; kept with it, how far the check is.
//
//   node benchmarks/comparisons/diodeLadderReference.mjs [--size 500]

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { errorMetrics } from '../lib/metrics.mjs';
import { comparisonProblems, diodeLadderReferencePath, toolSpecification } from './problems.mjs';
import { juliaArguments, juliaEnvironment, juliaLauncher } from './tools.mjs';

const { values: options } = parseArgs({ options: { size: { type: 'string', default: '500' } } });
const here = import.meta.dirname;
const size = Number(options.size);
const problem = comparisonProblems().find(({ id }) => id === `diodeLadder${size}`);
if (!problem) throw new Error(`No comparison problem diodeLadder${size} (problems.mjs).`);
const work = mkdtempSync(join(tmpdir(), 'konjugateLadderReference-'));
try {
    const specPath = join(work, 'spec.json');
    const outputPath = join(work, 'output.json');
    writeFileSync(specPath, JSON.stringify(toolSpecification(problem, { samples: [] })));
    const julia = spawnSync(juliaLauncher(), juliaArguments(`--project=${join(here, 'julia')}`, '--startup-file=no', join(here, 'julia', 'diodeLadderReference.jl'), specPath, outputPath),
        { env: juliaEnvironment(), stdio: ['ignore', 'inherit', 'inherit'] });
    if (julia.status !== 0) throw new Error(`Julia did not compute the reference (exit ${julia.status}).`);
    const { reference: radau, check, versions } = JSON.parse(readFileSync(outputPath, 'utf8'));
    const round = (samples) => samples.map((sample) => sample.map((value) => Number(value.toPrecision(15))));
    const reference = {
        source: 'Julia OrdinaryDiffEq RadauIIA5 with the exact sparse Jacobian and a singular mass matrix, rtol 1e-12, atol 1e-18 for every state, restarted at every sample, written to 15 digits (benchmarks/comparisons/diodeLadderReference.mjs)',
        times: problem.times,
        samples: round(radau),
        checkAgreement: { method: 'Julia OrdinaryDiffEq Rodas5P, the same way', relativeDifference: errorMetrics(check, radau).relativeError },
        versions
    };
    writeFileSync(diodeLadderReferencePath(size), `${JSON.stringify(reference)}\n`);
    console.log(`Wrote ${diodeLadderReferencePath(size)}: ${radau.length} samples; Rodas5P within ${reference.checkAgreement.relativeDifference.toExponential(2)}.`);
} finally {
    rmSync(work, { recursive: true, force: true });
}
