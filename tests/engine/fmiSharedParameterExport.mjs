/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A model with no ports whose shared parameters are used by several terms (fixtures/fmuSharedParameterFixture.mjs), exported as an
// FMU in FMI 2.0 and 3.0, installed as the Extensions UI installs one and imported back as a `kind: "fmi"` node: the FMU offers one
// input for the shared vIn (not one per term), a host's value for it reaches all three terms, and the imported node runs to the
// model's own numbers.

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateFmuPackage } from '../../src/fmiExport.mjs';
import { installFmuArchive } from '../../src/fmuPackage.mjs';
import { runWithEngine } from '../../src/engineAdapter.mjs';
import { closeEnough } from './fixtures/fmuFidelityFixture.mjs';
import { globalTimeStep, sharedIds, sharedParameterDocument, stateIds } from './fixtures/fmuSharedParameterFixture.mjs';

const targetTime = 2;
// Not the parameter's start (0.5): the host's value has to reach every term that reads vIn.
const hostVIn = 1.3;
const tolerance = 1e-9;
const runConfiguration = { targetTime, globalTimeStep, outputInterval: globalTimeStep, pacing: { mode: 'fastest' } };
const outputKeys = { chassis: 'suspensionAndWheelChassisPosition', wheel: 'suspensionAndWheelWheelPosition', wheelSpeed: 'suspensionAndWheelWheelSpeed' };

function hostDocument({ fmuId, fmuVersion }) {
    return {
        format: 'konjugate', version: 1, metadata: { projectName: 'Shared parameters: host' },
        nodes: [{
            id: 1, name: 'Imported S2',
            states: [
                { id: 21, name: 'Chassis speed', symbol: 'speed', initialValue: hostVIn, unit: 'm/s' },
                { id: 22, name: 'Chassis position', symbol: 'zc', initialValue: 0, unit: 'm' },
                { id: 23, name: 'Wheel position', symbol: 'zw', initialValue: 0, unit: 'm' },
                { id: 24, name: 'Wheel speed', symbol: 'vw', initialValue: 0, unit: 'm/s' }
            ],
            numerics: { substepsPerGlobalStep: 1 },
            sourceTerms: [],
            implementation: {
                kind: 'fmi', fmuId, fmuVersion, providerApiVersion: 1,
                bindings: [{ key: 'vIn', kind: 'state', stateId: 21 }],
                outputs: [{ key: outputKeys.chassis, stateId: 22 }, { key: outputKeys.wheel, stateId: 23 }, { key: outputKeys.wheelSpeed, stateId: 24 }]
            }
        }],
        edges: [],
        runConfigurations: [{ id: 900, globalTimeStep, outputInterval: globalTimeStep }],
        activeRunConfigurationId: 900
    };
}

const directory = await mkdtemp(join(tmpdir(), 'konjugateFmiSharedParameters-'));
try {
    const engineOptions = { applicationPath: join(import.meta.dirname, '..', '..'), resourcesPath: '', packaged: false };

    // The model itself, with vIn at the host's value.
    const reference = structuredClone(sharedParameterDocument);
    reference.sharedParameters.find((shared) => shared.id === sharedIds.vIn).value = hostVIn;
    const referenceRun = await runWithEngine(JSON.stringify(reference), runConfiguration, engineOptions);
    if (!referenceRun.available) throw new Error('The reference engine run was not available.');
    const referenceSamples = referenceRun.result.samples;

    for (const fmiVersion of ['2.0', '3.0']) {
        const packages = join(directory, `packages${fmiVersion}`);
        const fmu = await generateFmuPackage(sharedParameterDocument, { modelName: 'S2', engineOptions, fmiVersion });
        const installed = await installFmuArchive(fmu, { directory: packages, version: '1.0.0' });
        assert.equal(installed.description.fmiVersion, fmiVersion);
        const variables = installed.description.variables.map(({ name, causality }) => `${causality} ${name}`).sort();
        assert.deepEqual(variables, [
            'output Suspension and wheel.Chassis position', 'output Suspension and wheel.Wheel position', 'output Suspension and wheel.Wheel speed',
            'input vIn', 'parameter k'
        ].sort(), `FMI ${fmiVersion}: each shared parameter is one variable.`);

        const importRun = await runWithEngine(JSON.stringify(hostDocument({ fmuId: installed.guid, fmuVersion: installed.version })), runConfiguration,
            { ...engineOptions, fmuDirectory: packages, disabledFmuKeys: [] });
        if (!importRun.available) throw new Error(`The FMI ${fmiVersion} import run was not available.`);
        const importSamples = importRun.result.samples;
        assert.equal(importSamples.length, referenceSamples.length);
        const pairs = [[stateIds.chassis, 22], [stateIds.wheel, 23], [stateIds.wheelSpeed, 24]];
        for (let index = 0; index < referenceSamples.length; index += 1) {
            for (const [referenceId, importedId] of pairs) {
                const expected = referenceSamples[index].states.find((state) => state.stateId === referenceId).value;
                const actual = importSamples[index].states.find((state) => state.stateId === importedId).value;
                assert.ok(closeEnough(actual, expected, tolerance, tolerance),
                    `FMI ${fmiVersion}, t = ${referenceSamples[index].time}: state ${referenceId} is ${actual} imported, ${expected} in the model.`);
            }
        }
        const last = referenceSamples.at(-1).states.find((state) => state.stateId === stateIds.chassis).value;
        assert.ok(Math.abs(last) > 1, 'The fixture moves: its chassis position is not left near zero.');
        console.log(`✓ FMI ${fmiVersion}: one vIn input and one k parameter; imported back, the FMU matches the model over ${referenceSamples.length} samples with vIn = ${hostVIn}.`);
    }
} finally {
    await rm(directory, { recursive: true, force: true });
}
