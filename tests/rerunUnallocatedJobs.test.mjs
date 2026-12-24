/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { decide, isUnallocated } from '../scripts/rerunUnallocatedJobs.mjs';

const workflows = join(import.meta.dirname, '..', '.github', 'workflows');
const notAcquired = [{ message: 'The job was not acquired by Runner of type hosted even after multiple attempts' }, { message: 'Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times.' }];
// As GitHub reported the arm64 build of release run 51423536798.
const unplaced = { id: 1, name: 'build (macos-latest)', conclusion: 'cancelled', runner_id: 0, steps: [] };
const annotationsOf = (job) => (job.id === 1 || job.id === 4 ? notAcquired : []);

describe('re-running jobs that got no runner', () => {
    test('a job with no runner, no step and GitHub\'s annotation got no runner', () => {
        assert.equal(isUnallocated(unplaced, notAcquired), true);
        assert.equal(isUnallocated({ ...unplaced, runner_id: null }, notAcquired), true);
    });

    test('a job cancelled another way, or one that ran, did not', () => {
        assert.equal(isUnallocated(unplaced, []), false, 'cancelled by a person before it started: no annotation');
        assert.equal(isUnallocated({ ...unplaced, runner_id: 7 }, notAcquired), false);
        assert.equal(isUnallocated({ ...unplaced, steps: [{ name: 'Set up job' }] }, notAcquired), false);
    });

    test('a run whose only failures got no runner is re-run', () => {
        const jobs = [unplaced, { id: 2, name: 'build (ubuntu-22.04)', conclusion: 'success', runner_id: 3, steps: [{}] }, { id: 3, name: 'release', conclusion: 'skipped', runner_id: 0, steps: [] }, { id: 4, name: 'crossBuiltFmuChecks (macos-latest)', conclusion: 'cancelled', runner_id: 0, steps: [] }];
        assert.deepEqual(decide(jobs, annotationsOf), { rerun: true, unallocated: ['build (macos-latest)', 'crossBuiltFmuChecks (macos-latest)'], otherFailures: [] });
    });

    test('a run with a real failure is left for a person', () => {
        const jobs = [unplaced, { id: 2, name: 'releaseChecks (windows-latest)', conclusion: 'failure', runner_id: 3, steps: [{}] }];
        assert.deepEqual(decide(jobs, annotationsOf), { rerun: false, unallocated: ['build (macos-latest)'], otherFailures: ['releaseChecks (windows-latest)'] });
    });

    test('a run with nothing failed is not re-run', () => {
        assert.equal(decide([{ id: 2, name: 'test', conclusion: 'success', runner_id: 3, steps: [{}] }], annotationsOf).rerun, false);
    });

    test('every workflow that asks for macos-latest is watched, and asks for macos-15 when re-run', () => {
        const watcher = readFileSync(join(workflows, 'rerunUnallocatedJobs.yml'), 'utf8');
        const watched = watcher.match(/workflows: \[(.*)\]/)[1].split(',').map((name) => name.trim());
        const names = new Map(readdirSync(workflows).filter((file) => file.endsWith('.yml')).map((file) => [file, readFileSync(join(workflows, file), 'utf8')]));
        const titles = [...names.values()].map((text) => text.match(/^name: (.*)$/m)?.[1]);
        for (const name of watched) assert.ok(titles.includes(name), `${name} is the name of a workflow`);
        for (const [file, text] of names) {
            if (!/runs-on:.*macos-latest|os: \[.*macos-latest/.test(text)) continue;
            assert.ok(watched.includes(text.match(/^name: (.*)$/m)[1]), `${file} is watched`);
            for (const line of text.split('\n').filter((l) => /runs-on: \$\{\{ matrix\.os/.test(l))) {
                assert.match(line, /matrix\.os == 'macos-latest' && github\.run_attempt != '1' && 'macos-15' \|\| matrix\.os/, `${file}: ${line.trim()}`);
            }
        }
    });
});
