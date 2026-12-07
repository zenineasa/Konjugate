/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultRunConfiguration, matchRunConfiguration, parseCliFlags, splitCliArgs } from '../src/cliArgs.mjs';

test('parseCliFlags reads --flag value pairs', () => {
    assert.deepEqual(parseCliFlags(['--target-time', '10', '--configuration', 'Default']), {
        'target-time': '10',
        configuration: 'Default'
    });
});

test('parseCliFlags treats a flag with no following value (or another flag next) as boolean true', () => {
    assert.deepEqual(parseCliFlags(['--verbose']), { verbose: true });
    assert.deepEqual(parseCliFlags(['--verbose', '--target-time', '10']), { verbose: true, 'target-time': '10' });
});

test('parseCliFlags and splitCliArgs keep boolean --record-array-parts from swallowing a following path', () => {
    assert.deepEqual(parseCliFlags(['--record-array-parts', 'project.kjt', '--target-time', '10']), {
        'record-array-parts': true,
        'target-time': '10'
    });
    assert.deepEqual(splitCliArgs(['--record-array-parts', 'project.kjt', '--target-time', '10']), {
        positionals: ['project.kjt'],
        flags: { 'record-array-parts': true, 'target-time': '10' }
    });
    assert.deepEqual(splitCliArgs(['project.kjt', '--target-time', '10', '--record-array-parts']), {
        positionals: ['project.kjt'],
        flags: { 'target-time': '10', 'record-array-parts': true }
    });
});

const runConfigurations = [
    { id: 1, name: 'Default', globalTimeStep: 0.01 },
    { id: 2, name: 'Fine', globalTimeStep: 0.001 }
];

test('matchRunConfiguration matches by name', () => {
    assert.equal(matchRunConfiguration(runConfigurations, 1, 'Fine'), runConfigurations[1]);
});

test('matchRunConfiguration falls back to numeric id when no name matches', () => {
    assert.equal(matchRunConfiguration(runConfigurations, 1, '2'), runConfigurations[1]);
});

test('matchRunConfiguration returns null for an unknown name/id', () => {
    assert.equal(matchRunConfiguration(runConfigurations, 1, 'Nonexistent'), null);
});

test('matchRunConfiguration defaults to the active configuration when nothing is requested', () => {
    assert.equal(matchRunConfiguration(runConfigurations, 2, undefined), runConfigurations[1]);
});

test('matchRunConfiguration falls back to the first configuration if the active id is stale', () => {
    assert.equal(matchRunConfiguration(runConfigurations, 999, undefined), runConfigurations[0]);
});

test('a project that keeps no run configuration runs with the one the app gives it, unless one was asked for by name', () => {
    assert.deepEqual(matchRunConfiguration([], 1, undefined), { ...defaultRunConfiguration });
    assert.equal(matchRunConfiguration([], 1, undefined).globalTimeStep, 0.01);
    assert.equal(matchRunConfiguration([], 1, 'Fine'), null);
});
