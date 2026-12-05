/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import test from 'node:test';
import { fitArguments } from '../src/fitArguments.mjs';

const paths = { inputPath: 'in.kjt', csvPath: 'm.csv', reportPath: 'r.bin' };

test('a plain fit has only its files and the options that were chosen', () => {
    assert.deepEqual(fitArguments(paths), ['fit', 'in.kjt', 'm.csv', '--report', 'r.bin']);
    assert.deepEqual(fitArguments(paths, { backend: 'nlopt-bobyqa', maxIterations: 50, maxSeconds: 0 }), ['fit', 'in.kjt', 'm.csv', '--report', 'r.bin', '--backend', 'nlopt-bobyqa', '--max-iterations', '50']);
});

test('the desktop engine is also asked for progress and given a stop file, and a time limit is passed on', () => {
    assert.deepEqual(fitArguments({ ...paths, stopPath: 'stop', progress: true }, { maxSeconds: 90 }),
        ['fit', 'in.kjt', 'm.csv', '--report', 'r.bin', '--progress-stream', '--stop-file', 'stop', '--max-seconds', '90']);
});

test('an objective is always passed as a file, in either edition, and cannot be forgotten', () => {
    const args = fitArguments({ ...paths, objectivePath: 'o.json' }, { objective: { expression: 'final(a)' } });
    assert.deepEqual(args.slice(-2), ['--objective-file', 'o.json']);
    assert.throws(() => fitArguments(paths, { objective: { expression: 'final(a)' } }), /somewhere to write the objective/);
});

test('a fit can be asked to difference every gradient, and is not by default', () => {
    assert.deepEqual(fitArguments(paths, { gradient: 'differences' }).slice(-2), ['--gradient', 'differences']);
    assert.ok(!fitArguments(paths, { gradient: 'exact' }).includes('--gradient'));
});

test('the toolchains a model\'s programs and FMUs run with are passed as a run configuration, when given', () => {
    assert.deepEqual(fitArguments({ ...paths, configurationPath: 'run.json' }), ['fit', 'in.kjt', 'm.csv', '--report', 'r.bin', '--configuration', 'run.json']);
});

test('a gradient check fits nothing and is given its points', () => {
    assert.deepEqual(fitArguments({ ...paths, checkPointsPath: 'p.json' }, { gradient: 'check' }).slice(-4), ['--gradient', 'check', '--check-points', 'p.json']);
});
