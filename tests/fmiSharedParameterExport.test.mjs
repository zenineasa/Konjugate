/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import test from 'node:test';
import { describeFmu, fmiVersions } from '../src/fmiExport.mjs';
import { parseModelDescription } from '../src/fmiModelDescription.mjs';
import { sharedParameterDocument, vInStart } from './engine/fixtures/fmuSharedParameterFixture.mjs';
import { portsDocument } from './engine/fixtures/fmuPortsFixture.mjs';
import { fmuExportInterface } from '../src/fmuInterface.mjs';

const variablesOf = (xml) => parseModelDescription(xml).variables.map(({ name, causality }) => ({ name, causality }));

for (const fmiVersion of fmiVersions) {
    test(`an FMI ${fmiVersion} export of a model without ports offers each shared parameter once, however many terms use it`, () => {
        const { xml, modelSource } = describeFmu(sharedParameterDocument, 'S2', { fmiVersion });
        assert.deepEqual(variablesOf(xml), [
            { name: 'Suspension and wheel.Chassis position', causality: 'output' },
            { name: 'Suspension and wheel.Wheel position', causality: 'output' },
            { name: 'Suspension and wheel.Wheel speed', causality: 'output' },
            { name: 'vIn', causality: 'input' },
            { name: 'k', causality: 'parameter' }
        ]);
        const vIn = parseModelDescription(xml).variables.find((variable) => variable.name === 'vIn');
        assert.equal(vIn.start, vInStart);
        // Every term reads the one member a host sets: the three terms' copies of vIn are all parameterValue_3, k's two parameterValue_4.
        assert.deepEqual([...new Set(modelSource.match(/parameterValue_\d+/g))].sort(), ['parameterValue_3', 'parameterValue_4']);
    });
}

test('a model with ports keeps the interface its ports and exposed parameters declare', () => {
    // The ports fixture's exposed parameter g is linked into two terms: one tunable parameter, as before.
    const { xml } = describeFmu(portsDocument, 'Ported controller', { fmuInterface: fmuExportInterface(portsDocument) });
    assert.deepEqual(variablesOf(xml).filter((variable) => variable.causality === 'parameter').map((variable) => variable.name), ['g']);
});
