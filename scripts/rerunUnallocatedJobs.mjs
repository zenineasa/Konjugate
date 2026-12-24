/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Re-runs the jobs of a finished workflow run that GitHub never gave a runner. When GitHub has too few runners of a kind (macOS on
// Apple silicon, December 2026), it cancels a job it could not place after about 15 minutes, with the annotation "The job was not
// acquired by Runner of type hosted even after multiple attempts": the job has no runner and ran no step, so nothing of Konjugate's
// failed. Run by .github/workflows/rerunUnallocatedJobs.yml when a Release, Cross-platform verification, Tests or Test coverage run
// ends in failure, this asks GitHub to run that run's failed jobs again (with the jobs that need them), but only when every failed job
// is one that got no runner: a run with a real failure is left as it is, for a person to read, and the summary names the jobs that got
// no runner. The workflows run their re-run attempts on macos-15 where the first attempt asked for macos-latest (their runs-on), so a
// re-run also tries other Mac runners; how many attempts are made is capped in rerunUnallocatedJobs.yml.
//
//     GH_TOKEN=… GITHUB_REPOSITORY=owner/name RUN_ID=… RUN_ATTEMPT=… node scripts/rerunUnallocatedJobs.mjs [--dry-run]
//
// --dry-run says what it would do and asks GitHub for nothing but the run's jobs and their annotations.

import { appendFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export const unallocatedMessage = /not acquired by Runner/i;
const failedConclusions = new Set(['failure', 'cancelled', 'timed_out', 'startup_failure']);

// A job GitHub never placed: no runner, no step run, and GitHub's own annotation saying so.
export function isUnallocated(job, annotations = []) {
    return !job.runner_id && (job.steps ?? []).length === 0 && annotations.some((annotation) => unallocatedMessage.test(annotation.message ?? ''));
}

// What to do with a run's jobs: { rerun, unallocated, otherFailures }, each list of job names. `annotationsOf(job)` gives the job's
// check-run annotations.
export function decide(jobs, annotationsOf) {
    const failed = jobs.filter((job) => failedConclusions.has(job.conclusion));
    const unallocated = failed.filter((job) => isUnallocated(job, annotationsOf(job)));
    const otherFailures = failed.filter((job) => !unallocated.includes(job));
    return { rerun: unallocated.length > 0 && otherFailures.length === 0, unallocated: unallocated.map((job) => job.name), otherFailures: otherFailures.map((job) => job.name) };
}

async function github(path, { method = 'GET' } = {}) {
    const response = await fetch(`https://api.github.com${path}`, {
        method,
        headers: { authorization: `Bearer ${process.env.GH_TOKEN}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' }
    });
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
    return response.status === 204 || response.status === 201 ? null : response.json();
}

async function main() {
    const { GITHUB_REPOSITORY: repository, RUN_ID: runId, RUN_ATTEMPT: attempt } = process.env;
    if (!process.env.GH_TOKEN || !repository || !runId || !attempt) throw new Error('GH_TOKEN, GITHUB_REPOSITORY, RUN_ID and RUN_ATTEMPT are needed');
    const jobs = [];
    for (let page = 1; ; page += 1) {
        const { jobs: some } = await github(`/repos/${repository}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100&page=${page}`);
        jobs.push(...some);
        if (some.length < 100) break;
    }
    const annotations = new Map();
    for (const job of jobs) {
        if (failedConclusions.has(job.conclusion) && !job.runner_id && (job.steps ?? []).length === 0) {
            annotations.set(job.id, await github(`/repos/${repository}/check-runs/${job.id}/annotations`));
        }
    }
    const { rerun, unallocated, otherFailures } = decide(jobs, (job) => annotations.get(job.id) ?? []);
    const lines = [`Run ${runId}, attempt ${attempt}.`];
    if (unallocated.length) lines.push(`Got no runner: ${unallocated.join(', ')}.`);
    if (otherFailures.length) lines.push(`Failed otherwise: ${otherFailures.join(', ')}.`);
    if (rerun && process.argv.includes('--dry-run')) {
        lines.push('Would ask GitHub to run the failed jobs again (--dry-run).');
    } else if (rerun) {
        await github(`/repos/${repository}/actions/runs/${runId}/rerun-failed-jobs`, { method: 'POST' });
        lines.push('Asked GitHub to run the failed jobs again (attempt ' + (Number(attempt) + 1) + ').');
    } else {
        lines.push(unallocated.length ? 'Not re-run: a job failed for another reason, so a person should look first.' : 'Nothing to re-run: every failed job had a runner.');
    }
    console.log(lines.join('\n'));
    if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, lines.map((line) => `${line}\n`).join('\n'));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    main().catch((error) => {
        console.error(error.message);
        process.exitCode = 1;
    });
}
