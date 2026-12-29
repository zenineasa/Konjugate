/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Structural tests of the Model Exchange FMU export (src/fmiModelExchangeCodeGen.mjs, src/fmiExport.mjs; docs/proposals/modelExchange.md,
// Export), without a compiler: what modelDescription.xml declares, what a program or model is refused for, and that the Co-Simulation
// export is written as before. tests/engine/fmiModelExchangeExport.mjs builds the FMUs and checks their numbers.

import assert from 'node:assert/strict';
import test from 'node:test';
import { describeFmu, sourcesReadme, buildDescriptionXml, fmuSourceEntries } from '../src/fmiExport.mjs';
import { generateFmiModelExchangeModel } from '../src/fmiModelExchangeCodeGen.mjs';
import { recogniseExporter } from '../src/fmuBuildInformation.mjs';
import { executionProjectDocument } from '../src/subsystems.mjs';
import { olderNodeProgramDocument } from './engine/fixtures/olderNodeProgramFixture.mjs';
import { document as programDocument, example, latched, pid, pidCpp } from './engine/fixtures/programModels.mjs';
import { addScheduledNode } from './engine/fixtures/scheduledNodeFixture.mjs';

const run = (globalTimeStep = 0.1, method = 'rungeKutta4') => ({ runConfigurations: [{ id: 900, globalTimeStep, outputInterval: globalTimeStep, method }], activeRunConfigurationId: 900 });

// A falling ball bouncing with restitution e: h' = v, v' = -g while h > 0 or v > 0, and v reset to -e v when h < 0.
function ball(method = 'rungeKutta4') {
    return {
        format: 'konjugate', version: 1, metadata: { projectName: 'Ball' }, ...run(0.01, method), edges: [],
        nodes: [{
            id: 1, name: 'Ball',
            states: [{ id: 2, name: 'Height', symbol: 'height', initialValue: 1, unit: 'm' }, { id: 3, name: 'Velocity', symbol: 'velocity', initialValue: 0, unit: 'm/s' }],
            sourceTerms: [
                { id: 4, state: 'height', expression: 'v', expressionModel: { latex: '', output: { stateId: 2 }, mathJson: 'v', bindings: [{ kind: 'state', nodeId: 1, stateId: 3, symbol: 'v' }] } },
                {
                    id: 5, state: 'velocity', expression: '', parameters: [{ id: 6, name: 'Gravity', symbol: 'g', value: 9.81, unit: 'm/s^2', mode: 'constant' }],
                    expressionModel: {
                        latex: '', output: { stateId: 3 },
                        mathJson: ['Which', ['Or', ['Greater', 'h', 0], ['Greater', 'v', 0]], ['Negate', 'g'], 'True', 0],
                        bindings: [{ kind: 'state', nodeId: 1, stateId: 2, symbol: 'h' }, { kind: 'state', nodeId: 1, stateId: 3, symbol: 'v' }, { kind: 'parameter', parameterId: 6, symbol: 'g' }]
                    }
                }
            ],
            resets: [{
                id: 7, state: 'velocity', stateId: 3, when: { latex: '', mathJson: ['Less', 'h', 0] },
                value: { latex: '', mathJson: ['Negate', ['Multiply', 'e', 'v']] },
                bindings: [{ kind: 'state', nodeId: 1, stateId: 2, symbol: 'h' }, { kind: 'state', nodeId: 1, stateId: 3, symbol: 'v' }, { kind: 'parameter', parameterId: 8, symbol: 'e' }],
                parameters: [{ id: 8, name: 'Restitution', symbol: 'e', value: 0.8, unit: '', mode: 'live' }]
            }]
        }]
    };
}

test('a Model Exchange description: continuous states with derivatives, event indicators, dependencies, no Co-Simulation', () => {
    const fmi2 = describeFmu(ball(), 'Ball', { modelExchange: true });
    assert.match(fmi2.xml, /<ModelExchange modelIdentifier="Ball" completedIntegratorStepNotNeeded="true"/);
    assert.doesNotMatch(fmi2.xml, /<CoSimulation/);
    assert.match(fmi2.xml, /numberOfEventIndicators="3"/, 'h > 0 and v > 0 in the rate, h < 0 in the reset.');
    assert.match(fmi2.xml, /name="Ball.Height" valueReference="0" causality="output" variability="continuous"/);
    assert.match(fmi2.xml, /name="e" valueReference="3" causality="input" variability="continuous"/, 'The live parameter is an input.');
    // der(x) after the states and parameters (and "time", value reference 4, which FMI 3.0 adds).
    assert.match(fmi2.xml, /name="der\(Ball.Height\)" valueReference="5" causality="local" variability="continuous">\s*<Real derivative="1"\/>/);
    assert.match(fmi2.xml, /<Derivatives>\s*<Unknown index="5" dependencies="2"\/>\s*<Unknown index="6" dependencies="1 2"\/>/);
    assert.match(fmi2.xml, /<InitialUnknowns>\s*<Unknown index="5"\/>\s*<Unknown index="6"\/>/);
    assert.match(fmi2.xml, /providesDirectionalDerivative="true"/);
    assert.match(fmi2.xml, /<Tool name="Konjugate">\s*<Konjugate globalTimeStep="0.01"\/>\s*<\/Tool>/, 'The global step said in a vendor annotation, in an element named for Konjugate (VDMCheck 2 reads <ModelExchange> there as the standard\'s).');
    assert.doesNotMatch(fmi2.xml, /<ModelExchange globalTimeStep/);
    const fmi3 = describeFmu(ball(), 'Ball', { fmiVersion: '3.0', modelExchange: true });
    assert.match(fmi3.xml, /<ModelExchange modelIdentifier="Ball" needsCompletedIntegratorStep="false"/);
    assert.doesNotMatch(fmi3.xml, /VendorAnnotations/, 'FMI 3.0 Model Exchange writes no vendor annotation.');
    assert.match(fmi3.xml, /<Float64 name="time" valueReference="4" causality="independent"/);
    assert.match(fmi3.xml, /<Float64 name="der\(Ball.Velocity\)" valueReference="6" causality="local" variability="continuous" unit="m\/s\/s" derivative="1"\/>/);
    assert.equal((fmi3.xml.match(/<EventIndicator valueReference="(7|8|9)"\/>/g) ?? []).length, 3);
    assert.match(fmi3.xml, /<ContinuousStateDerivative valueReference="6" dependencies="0 1"\/>/);
    assert.notEqual(fmi3.source, fmi2.source, 'Each version its own identity.');
    assert.match(fmi3.source, /fmi3InstantiationToken/);
});

test('the generated model: derivatives from the stage evaluation, indicators on FMI\'s domains, resets at events, Updates as time events', () => {
    const { source, stepEvents, derivativeVariables, indicatorVariables } = generateFmiModelExchangeModel(executionProjectDocument(ball()));
    assert.match(source, /class GeneratedModel final : public konjugate::sdk::v1::ModelExchangeModel/);
    assert.match(source, /konjugate::sdk::v1::createModelExchangeModel\(\)/);
    assert.match(source, /const auto stageNode0 = \[&\]\(\) \{/, 'The stage evaluation code export writes.');
    assert.match(source, /switching.latches\[0\] \|\| switching.latches\[1\]/, 'The rate reads its conditions latched.');
    // Exactly on zero, the side the condition is on there (a strict comparison does not hold at zero, a non-strict one does): below zero.
    assert.match(source, /out\[index\] = z != 0.0 \? z : -std::numeric_limits<double>::min\(\);/);
    assert.match(source, /applyWholeResets\(time_, state_\)/, 'Resets applied at a state event.');
    assert.equal(stepEvents, false, 'No Update and no clock: no time event every global step.');
    assert.equal(derivativeVariables.length, 2);
    assert.equal(indicatorVariables.length, 3);
    const room = generateFmiModelExchangeModel(executionProjectDocument({ ...pid('cpp', pidCpp), ...run(0.005) }));
    assert.equal(room.stepEvents, true, 'An Update and a clock: a time event at every global step.');
    assert.match(room.source, /double nextStepTime\(\) const \{ return startTime_ \+ static_cast<double>\(step_ \+ 1\) \* 0.005; \}/);
    const scheduled = addScheduledNode({ format: 'konjugate', version: 1, metadata: { projectName: 'S' }, nodes: [], edges: [], ...run(0.03) },
        { nodeId: 1, stateIds: { inflow: 11, level: 12, drift: 13 }, termIds: { inflow: 101, level: 102, drift: 103 }, parameterIds: { rate: 201, ramp: 202, rampAgain: 203 } });
    const withSchedule = generateFmiModelExchangeModel(executionProjectDocument(scheduled));
    assert.equal(withSchedule.scheduleCorners, true);
    assert.match(withSchedule.source, /for \(const auto& schedule : parameterSchedules\)/, 'A schedule\'s corners are time events.');
});

test('refused by name: memory advanced after every step, programs in the older format', () => {
    assert.throws(() => describeFmu(executionProjectDocument(latched('cpp')), 'M', { modelExchange: true }),
        (error) => error.key === 'fmiExport.modelExchange.advancesEachStep' && /Room/.test(error.message));
    assert.throws(() => describeFmu(executionProjectDocument(olderNodeProgramDocument({ method: 'rungeKutta4' })), 'M', { modelExchange: true }),
        (error) => error.key === 'fmiExport.modelExchange.olderNodeProgram' && /Controller/.test(error.message));
    const older = ball();
    older.nodes[0].sourceTerms[0] = {
        id: 4, state: 'height', expression: '',
        implementation: {
            kind: 'cpp', providerApiVersion: 1, bindings: [], output: { key: 'output', stateId: 2 },
            source: '#include <konjugate/relationshipProvider.hpp>\n\nnamespace {\nclass P final : public konjugate::sdk::v1::RelationshipProvider {\npublic:\n    konjugate::sdk::v1::RelationshipDescription describe() const override { return {"p", "P", {}, konjugate::sdk::v1::ScalarPort{"output", "output", ""}}; }\n    void evaluate(const konjugate::sdk::v1::EvaluationContext&, konjugate::sdk::v1::OutputCollector& output) override { output.addGradient(1.0); }\n};\n}\n\nstd::unique_ptr<konjugate::sdk::v1::RelationshipProvider> createRelationshipProvider() { return std::make_unique<P>(); }\n'
        }
    };
    assert.throws(() => describeFmu(executionProjectDocument(older), 'M', { modelExchange: true }), (error) => error.key === 'fmiExport.modelExchange.olderProgram');
});

test('node by node in the Run settings does not stop a Model Exchange export, and a program at stages is written', async () => {
    assert.doesNotThrow(() => describeFmu(executionProjectDocument(ball('nodeByNode')), 'M', { modelExchange: true }));
    const conduction = generateFmiModelExchangeModel(executionProjectDocument({ ...programDocument('cpp', await example('conduction.cpp'), 'K', 290), ...run(0.01) }));
    assert.match(conduction.source, /namespace provider0 \{/);
    assert.equal(conduction.providesDirectionalDerivatives, false, 'A program\'s column is differenced: no directional derivatives.');
});

test('the Co-Simulation export is written as before, and its sources too', () => {
    const plain = describeFmu(ball('nodeByNode'), 'Ball');
    assert.match(plain.xml, /<CoSimulation modelIdentifier="Ball"/);
    assert.doesNotMatch(plain.xml, /ModelExchange/);
    assert.match(buildDescriptionXml('M', '2.0'), /<SourceFile name="fmiGlue.cpp"\/>/);
    assert.match(buildDescriptionXml('M', '2.0', true), /<SourceFile name="fmi2ModelExchangeGlue.cpp"\/>/);
    assert.match(buildDescriptionXml('M', '3.0', true), /<SourceFile name="fmi3ModelExchangeGlue.cpp"\/>/);
    assert.match(sourcesReadme({ modelIdentifier: 'M', fmiVersion: '2.0' }), /konjugate\/simulationModel.hpp, fmiGlue.cpp/);
    assert.match(sourcesReadme({ modelIdentifier: 'M', fmiVersion: '2.0', modelExchange: true }), /konjugate\/modelExchangeModel.hpp, fmi2ModelExchangeGlue.cpp/);
    const entries = fmuSourceEntries({ modelIdentifier: 'M', fmiVersion: '3.0', source: '', glueSource: '', simulationModelHeader: '', modelExchange: true });
    assert.ok(entries['sources/konjugate/modelExchangeModel.hpp'] && entries['sources/fmi3ModelExchangeGlue.cpp']);
    const sourced = describeFmu(ball(), 'Ball', { modelExchange: true, includeSources: true });
    assert.match(sourced.xml, /<ModelExchange [^>]*>\s*<SourceFiles>\s*<File name="model.cpp"\/>\s*<File name="fmi2ModelExchangeGlue.cpp"\/>/);
});

test('a Model Exchange FMU Konjugate exported with its sources is recognised as Konjugate\'s', () => {
    assert.deepEqual(recogniseExporter({ generationTool: 'Konjugate' }, ['sources/model.cpp', 'sources/konjugate/modelExchangeModel.hpp']), { id: 'konjugate', name: 'Konjugate', version: '1' });
    assert.equal(recogniseExporter({ generationTool: 'Konjugate' }, ['sources/model.cpp']), null);
});

test('every log category the glue reports through declares itself in the description, Model Exchange and Co-Simulation', async () => {
    const { readFile } = await import('node:fs/promises');
    const glue = async (name) => [...new Set([...(await readFile(new URL(`../engine/src/${name}`, import.meta.url), 'utf8')).matchAll(/"(log[A-Z][A-Za-z]*)"/g)].map((match) => match[1]))];
    const declared = (xml) => [...xml.matchAll(/<Category name="([^"]+)"/g)].map((match) => match[1]);
    for (const [fmiVersion, modelExchange, file] of [['2.0', true, 'fmi2ModelExchangeGlue.cpp'], ['3.0', true, 'fmi3ModelExchangeGlue.cpp'], ['2.0', false, 'fmiGlue.cpp'], ['3.0', false, 'fmi3Glue.cpp']]) {
        const xml = describeFmu(ball(modelExchange ? 'rungeKutta4' : 'nodeByNode'), 'Ball', { fmiVersion, modelExchange }).xml;
        const used = await glue(file);
        assert.ok(used.length > 0, `${file} logs through a category.`);
        // FMI 2.0 Co-Simulation declares none, which leaves the categories to the FMU (FMI 2.0.4 §2.2.4); once declared, every one used is.
        if (fmiVersion === '2.0' && !modelExchange && !xml.includes('<LogCategories>')) continue;
        for (const category of used) assert.ok(declared(xml).includes(category), `FMI ${fmiVersion} ${modelExchange ? 'Model Exchange' : 'Co-Simulation'} declares ${category} (${declared(xml)}).`);
    }
});
