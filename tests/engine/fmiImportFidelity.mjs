/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// End-to-end fidelity check for general FMI import (Phase 2 of the plan): exports a small
// single-state/single-live-parameter model as a real FMU (reusing the already-proven export
// path unchanged), installs it exactly like the Extensions UI would, then builds a SEPARATE host
// project that imports that FMU as a `kind: "fmi"` node -- and confirms the two run to matching
// numbers. This exercises the entire new stack in one pass: fmuPackage.mjs's install,
// fmiModelDescription.mjs's XML parsing, the engine's FMU resolver's codegen (engine/src/fmuResolution.cpp) (including the pseudo-derivative
// output trick -- see that file's header comment), real compilation through buildCppProvider, and
// real execution through engine/src/providerInProcessNodeShim.cpp.
//
// The host model's own "Level" state is deliberately given a DIFFERENT initial value than the
// exported model's (0 instead of 10), specifically to prove the pseudo-derivative feedback binding
// self-corrects to the FMU's real reported value starting from the very first substep, not just
// "eventually converges" -- a wrong feedback wiring would show up as a persistent offset instead.
//
// It then imports FMUs Konjugate did not write -- the FMI 2.0 Reference FMUs, every output at every
// communication point compared bit for bit with FMPy (fixtures/referenceFmuFidelity.mjs) -- and
// runs a C++ node program with two outputs, to show each output reaches its own state.

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateFmuPackage } from '../../src/fmiExport.mjs';
import { installFmuArchive } from '../../src/fmuPackage.mjs';
import { runWithEngine } from '../../src/engineAdapter.mjs';
import { closeEnough } from './fixtures/fmuFidelityFixture.mjs';
import { checkReferenceFmus } from './fixtures/referenceFmuFidelity.mjs';

const globalTimeStep = 0.1;
const targetTime = 1.0;
const decayRate = 0.3;
const absoluteTolerance = 1e-9;
const relativeTolerance = 1e-9;

const exportDocument = {
    format: 'konjugate', version: 1, metadata: { projectName: 'FMI import fixture: decay' },
    nodes: [{
        id: 1, name: 'Decay',
        states: [{ id: 11, name: 'Level', symbol: 'level', initialValue: 10, unit: '' }],
        numerics: { substepsPerGlobalStep: 1 },
        sourceTerms: [{
            id: 101, state: 'level', expression: '-k level',
            expressionModel: {
                latex: '-k x', bindings: [
                    { kind: 'state', nodeId: 1, stateId: 11, symbol: 'x' },
                    { kind: 'parameter', parameterId: 21, symbol: 'k' }
                ],
                output: { stateId: 11 }, mathJson: ['Multiply', ['Negate', 'k'], 'x']
            },
            parameters: [{ id: 21, name: 'Decay rate', symbol: 'k', value: decayRate, mode: 'live', control: { minimum: 0, maximum: 1, step: 0.01 } }]
        }]
    }],
    edges: [],
    runConfigurations: [{ id: 900, globalTimeStep, outputInterval: globalTimeStep }],
    activeRunConfigurationId: 900
};

function hostDocument({ fmuId, fmuVersion }) {
    return {
        format: 'konjugate', version: 1, metadata: { projectName: 'FMI import fixture: host' },
        nodes: [{
            id: 1, name: 'Imported',
            states: [
                { id: 11, name: 'K', symbol: 'k', initialValue: decayRate, unit: '' },
                // Deliberately mismatched vs. the exported model's initialValue (10) -- see file header.
                { id: 12, name: 'Level', symbol: 'level', initialValue: 0, unit: '' }
            ],
            numerics: { substepsPerGlobalStep: 1 },
            sourceTerms: [],
            implementation: {
                kind: 'fmi', fmuId, fmuVersion, providerApiVersion: 1,
                bindings: [{ key: 'k', kind: 'state', stateId: 11 }],
                // "Decay.Level" (the FMU's own variable name) sanitizes to "decayLevel" -- see
                // the FMU resolver's sanitizeToLowerCamelCase() (engine/src/fmuResolution.cpp), which every binding/output key
                // for an FMI implementation must be derived through, matching Konjugate's own
                // lower-camel-case requirement for provider port keys.
                outputs: [{ key: 'decayLevel', stateId: 12 }]
            }
        }],
        edges: [],
        runConfigurations: [{ id: 900, globalTimeStep, outputInterval: globalTimeStep }],
        activeRunConfigurationId: 900
    };
}

async function main() {
    const directory = await mkdtemp(join(tmpdir(), 'konjugateFmiImportFidelity-'));
    try {
        const engineOptions = { applicationPath: join(import.meta.dirname, '..', '..'), resourcesPath: '', packaged: false };

        const fmuBuffer = await generateFmuPackage(exportDocument, { modelName: 'decayFixture', engineOptions });
        const installed = await installFmuArchive(fmuBuffer, { directory: join(directory, 'packages'), version: '1.0.0' });
        assert.equal(installed.description.fmiVersion, '2.0');
        assert.deepEqual(installed.description.variables.map((v) => v.name).sort(), ['Decay.Level', 'k']);

        const referenceRun = await runWithEngine(JSON.stringify(exportDocument), { targetTime, globalTimeStep, outputInterval: globalTimeStep, pacing: { mode: 'fastest' } }, engineOptions);
        if (!referenceRun.available) throw new Error('The reference (non-FMU) engine run was not available.');

        const importRun = await runWithEngine(
            JSON.stringify(hostDocument({ fmuId: installed.guid, fmuVersion: installed.version })),
            { targetTime, globalTimeStep, outputInterval: globalTimeStep, pacing: { mode: 'fastest' } },
            { ...engineOptions, fmuDirectory: join(directory, 'packages'), disabledFmuKeys: [] }
        );
        if (!importRun.available) throw new Error('The FMI-import engine run was not available.');

        const referenceSamples = referenceRun.result.samples;
        const importSamples = importRun.result.samples;
        assert.equal(importSamples.length, referenceSamples.length, 'The imported-FMU run produced a different number of samples than the reference run.');

        const referenceLevelOf = (sample) => sample.states.find((state) => state.stateId === 11).value;
        const importedLevelOf = (sample) => sample.states.find((state) => state.stateId === 12).value;

        // From sample 0: though the host's own initial value is deliberately mismatched (see above), the FMU's output, once
        // it is initialized, is the state's value at t = 0 too (FMI review #6).
        let compared = 0;
        for (let index = 0; index < referenceSamples.length; index += 1) {
            const referenceValue = referenceLevelOf(referenceSamples[index]);
            const importedValue = importedLevelOf(importSamples[index]);
            assert.ok(
                closeEnough(importedValue, referenceValue, absoluteTolerance, relativeTolerance),
                `Sample ${index} (t=${referenceSamples[index].time}): imported FMU level ${importedValue} did not match the reference ${referenceValue}.`
            );
            compared += 1;
        }
        assert.ok(compared > 5, 'Test setup produced too few samples to be a meaningful comparison.');

        // The first sample, at t = 0, is the strongest proof the output reaches its state before anything is recorded: the
        // host's own initial value (0) is nowhere close to the FMU's (10), so recording it before the FMU had run shows here first.
        assert.ok(
            Object.is(importedLevelOf(importSamples[0]), referenceLevelOf(referenceSamples[0])),
            `The imported FMU's output at t = 0 is ${importedLevelOf(importSamples[0])}, not the FMU's ${referenceLevelOf(referenceSamples[0])}: the host's initial value was recorded.`
        );

        console.log(`✓ FMI import fidelity: imported-FMU run matched the reference engine run across ${compared} samples, including t = 0, where the host's own initial value is mismatched.`);

        console.log(`✓ ${await checkReferenceFmus('2.0', join(directory, 'referencePackages'))}`);
        await checkNodeProgramOutputs(engineOptions);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

// A C++ node program reporting two values each step, 10 + n and 20 + n after n steps: each must reach its own state.
async function checkNodeProgramOutputs(engineOptions) {
    const source = `#include <konjugate/relationshipProvider.hpp>
#include <cstring>
class TwoOutputs final : public konjugate::sdk::v1::NodeProvider {
public:
    konjugate::sdk::v1::NodeProviderDescription describe() const override {
        return {"twoOutputs", "Two outputs", {{"constant", "constant", ""}}, {{"first", "first", ""}, {"second", "second", ""}}};
    }
    void evaluate(const konjugate::sdk::v1::EvaluationContext&, konjugate::sdk::v1::NodeOutputCollector& outputs) override {
        steps_ += 1;
        outputs.addGradient("first", 10.0 + steps_);
        outputs.addGradient("second", 20.0 + steps_);
    }
    std::vector<std::byte> checkpoint() const override {
        std::vector<std::byte> bytes(sizeof steps_);
        std::memcpy(bytes.data(), &steps_, sizeof steps_);
        return bytes;
    }
    void restore(std::span<const std::byte> payload) override { std::memcpy(&steps_, payload.data(), sizeof steps_); }
private:
    double steps_ = 0;
};
std::unique_ptr<konjugate::sdk::v1::NodeProvider> createNodeProvider() { return std::make_unique<TwoOutputs>(); }
`;
    const document = {
        format: 'konjugate', version: 1, metadata: { projectName: 'Node program with two outputs' },
        nodes: [{
            id: 1, name: 'Two outputs',
            states: [
                { id: 11, name: 'Constant', symbol: 'c', initialValue: 5, unit: '' },
                { id: 12, name: 'First', symbol: 'first', initialValue: 0, unit: '' },
                { id: 13, name: 'Second', symbol: 'second', initialValue: 0, unit: '' }
            ],
            numerics: { substepsPerGlobalStep: 1 },
            sourceTerms: [],
            implementation: {
                kind: 'cpp', providerApiVersion: 1, source,
                bindings: [{ key: 'constant', kind: 'state', stateId: 11 }],
                outputs: [{ key: 'first', stateId: 12, setsValue: true }, { key: 'second', stateId: 13, setsValue: true }]
            }
        }],
        edges: [],
        runConfigurations: [{ id: 900, globalTimeStep: 0.25, outputInterval: 0.25 }],
        activeRunConfigurationId: 900
    };
    const run = await runWithEngine(JSON.stringify(document), { targetTime: 2, globalTimeStep: 0.25, outputInterval: 0.25, pacing: { mode: 'fastest' } }, engineOptions);
    const samples = run.result.samples;
    assert.equal(samples.length, 9);
    for (let index = 1; index < samples.length; index += 1) {
        const value = (stateId) => samples[index].states.find((state) => state.stateId === stateId).value;
        assert.equal(value(12), 10 + index, `The node program's first output at sample ${index} is ${value(12)}.`);
        assert.equal(value(13), 20 + index, `The node program's second output at sample ${index} is ${value(13)}, not 20 + ${index}.`);
    }
    console.log('✓ A node program\'s two outputs each reach their own state at every sample.');
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
