/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Structural unit tests for src/fmiCodeGen.mjs, mirroring tests/codeExport.test.mjs's style and
// scope: what a JS test can meaningfully check is shape and embedded-data correctness, not that
// the emitted C++ actually compiles and runs correctly against the real FMI 2.0 C API -- that is
// covered end-to-end by tests/engine/fmiExportFidelity.mjs (compiles the real shared library,
// drives it through fmiGlue.cpp, and via FMPy, comparing against the real engine).

import assert from 'node:assert/strict';
import test from 'node:test';
import { generateFmiModel } from '../src/fmiCodeGen.mjs';
import { generateStandaloneProgram } from '../src/codeExport.mjs';
import { executionProjectDocument } from '../src/subsystems.mjs';
import { olderNodeProgramDocument } from './engine/fixtures/olderNodeProgramFixture.mjs';

let nextId;
function id() { return nextId++; }

function baseDocument() {
    nextId = 1;
    return {
        format: 'konjugate', version: 1, metadata: { projectName: 'Test project' },
        runConfigurations: [{ id: 900, globalTimeStep: 0.1, outputInterval: 0.1 }],
        activeRunConfigurationId: 900,
        nodes: [], edges: []
    };
}

function balanced(source) {
    const opens = (source.match(/[{[(]/g) ?? []).length;
    const closes = (source.match(/[}\])]/g) ?? []).length;
    assert.equal(opens, closes, 'generated FMI model source has unbalanced delimiters.');
}

test('a state becomes an output valueReference and a live parameter becomes an input valueReference', () => {
    const document = baseDocument();
    const nodeId = id(); const stateId = id(); const parameterId = id();
    document.nodes.push({
        id: nodeId, name: 'Tank',
        states: [{ id: stateId, name: 'Pressure', symbol: 'pressure', initialValue: 100, unit: 'Pa' }],
        sourceTerms: [{
            id: id(), state: 'pressure', expression: '',
            expressionModel: {
                latex: '-k p', bindings: [
                    { kind: 'state', nodeId, stateId, symbol: 'p' },
                    { kind: 'parameter', parameterId, symbol: 'k' }
                ],
                output: { stateId }, mathJson: ['Multiply', ['Negate', 'k'], 'p']
            },
            parameters: [{ id: parameterId, name: 'Decay', symbol: 'k', value: 0.5, mode: 'live', control: { minimum: 0, maximum: 1, step: 0.01 } }]
        }]
    });
    const { source, stateVariables, parameterVariables } = generateFmiModel(document);
    // Each output also says which state of the model it is, so a run of the model can be compared with the FMU's (stage 7 of
    // docs/proposals/fmuImportWorkflow.md); that is not written into the FMU.
    assert.deepEqual(stateVariables, [{ valueReference: 0, causality: 'output', variability: 'continuous', name: 'Tank.Pressure', unit: 'Pa', start: 100, nodeId, stateId }]);
    assert.deepEqual(parameterVariables, [{ valueReference: 1, causality: 'input', variability: 'continuous', name: 'k', unit: '', start: 0.5 }]);
    // 0.5 legitimately appears once, as parameterValue_1's own default member value (used before
    // any fmi2SetReal call) -- the point of this assertion is that the *contribution expression*
    // itself references the parameter member, not a baked literal, unlike the plain export's
    // behavior.
    assert.match(source, /double parameterValue_1 = 0\.5;/);
    assert.match(source, /double contributionValue = KONJUGATE_AS_INTERPRETED\(\(\(-parameterValue_1\) \* state\[0\]\)\);/);
    balanced(source);
});

test('a constant parameter also becomes a real FMI variable, but tunable rather than a continuous input', () => {
    const document = baseDocument();
    const nodeId = id(); const stateId = id(); const parameterId = id();
    document.nodes.push({
        id: nodeId, name: 'Node', states: [{ id: stateId, name: 'X', symbol: 'x', initialValue: 0, unit: '' }],
        sourceTerms: [{
            id: id(), state: 'x', expression: '',
            expressionModel: { latex: 'k', bindings: [{ kind: 'parameter', parameterId, symbol: 'k' }], output: { stateId }, mathJson: 'k' },
            parameters: [{ id: parameterId, name: 'Gain', symbol: 'k', value: 7.5, mode: 'constant' }]
        }]
    });
    const { source, parameterVariables } = generateFmiModel(document);
    assert.deepEqual(parameterVariables, [{ valueReference: 1, causality: 'parameter', variability: 'tunable', name: 'k', unit: '', start: 7.5 }]);
    // Unlike the plain export (which always bakes a constant parameter as a literal, since a
    // standalone program has no runtime control stream), the FMU export makes every parameter --
    // live or not -- a real, settable member, so a host can tune it via fmi2SetReal.
    assert.match(source, /double contributionValue = parameterValue_1;/);
    assert.doesNotMatch(source, /double contributionValue = 7\.5;/);
});

test('setInput and getOutput switch on the assigned valueReferences, including a parameter\'s own readback', () => {
    const document = baseDocument();
    const nodeId = id(); const stateId = id(); const parameterId = id();
    document.nodes.push({
        id: nodeId, name: 'Node', states: [{ id: stateId, name: 'X', symbol: 'x', initialValue: 0, unit: '' }],
        sourceTerms: [{
            id: id(), state: 'x', expression: '',
            expressionModel: { latex: 'k', bindings: [{ kind: 'parameter', parameterId, symbol: 'k' }], output: { stateId }, mathJson: 'k' },
            parameters: [{ id: parameterId, name: 'Gain', symbol: 'k', value: 1, mode: 'live', control: { minimum: 0, maximum: 10, step: 1 } }]
        }]
    });
    const { source } = generateFmiModel(document);
    assert.match(source, /case 1: parameterValue_1 = value; break;/);
    assert.match(source, /case 0: return state_\[0\];/);
    // getOutput must also answer a parameter's own value reference (fmi2GetReal on an
    // input/parameter causality variable, e.g. reading back what fmi2SetReal just set) -- not
    // fall through to the hardcoded 0.0 default.
    assert.match(source, /case 1: return parameterValue_1;/);
    assert.match(source, /class GeneratedModel final : public konjugate::sdk::v1::SimulationModel/);
    assert.match(source, /std::unique_ptr<konjugate::sdk::v1::SimulationModel> konjugate::sdk::v1::createSimulationModel\(\)/);
});

test('a providerless model supports state capture (rollback); one with a provider does not', () => {
    const withoutProvider = baseDocument();
    const nodeId1 = id(); const stateId1 = id();
    withoutProvider.nodes.push({ id: nodeId1, name: 'Node', states: [{ id: stateId1, name: 'X', symbol: 'x', initialValue: 0, unit: '' }], sourceTerms: [] });
    const { source: sourceWithoutProvider, supportsStateCapture: withoutProviderSupport } = generateFmiModel(withoutProvider);
    assert.equal(withoutProviderSupport, true);
    assert.match(sourceWithoutProvider, /bool supportsStateCapture\(\) const override \{ return true; \}/);
    assert.match(sourceWithoutProvider, /std::vector<double> captureState\(\) const override \{/);
    assert.match(sourceWithoutProvider, /void restoreState\(const std::vector<double>& snapshot\) override \{/);
    balanced(sourceWithoutProvider);

    const withProvider = baseDocument();
    const nodeId2 = id(); const stateId2 = id();
    withProvider.nodes.push({
        id: nodeId2, name: 'Node', states: [{ id: stateId2, name: 'X', symbol: 'x', initialValue: 0, unit: '' }],
        sourceTerms: [{
            id: id(), state: 'x', expression: '',
            implementation: {
                kind: 'cpp', providerApiVersion: 1,
                source: '#include <konjugate/relationshipProvider.hpp>\n\nnamespace {\nclass P final : public konjugate::sdk::v1::RelationshipProvider {\npublic:\n    konjugate::sdk::v1::RelationshipDescription describe() const override { return {"p", "P", {}, konjugate::sdk::v1::ScalarPort{"output", "output", ""}}; }\n    void evaluate(const konjugate::sdk::v1::EvaluationContext&, konjugate::sdk::v1::OutputCollector& output) override { output.addGradient(1.0); }\n};\n}\n\nstd::unique_ptr<konjugate::sdk::v1::RelationshipProvider> createRelationshipProvider() { return std::make_unique<P>(); }\n',
                bindings: [], output: { key: 'output', stateId: stateId2 }
            }
        }]
    });
    const { source: sourceWithProvider, supportsStateCapture: withProviderSupport } = generateFmiModel(withProvider);
    assert.equal(withProviderSupport, false);
    assert.doesNotMatch(sourceWithProvider, /supportsStateCapture/, 'A model with a provider should not override supportsStateCapture -- it inherits the base class default (false).');
});

test('globalTimeStep is read from the active run configuration', () => {
    const document = baseDocument();
    document.runConfigurations = [{ id: 900, globalTimeStep: 0.02, outputInterval: 0.02 }];
    const { source } = generateFmiModel(document);
    assert.match(source, /double globalTimeStep\(\) const override \{ return 0\.02; \}/);
});

test('a same-language (C++) relationship provider is embedded and callable', () => {
    const document = baseDocument();
    const nodeAId = id(); const stateAId = id();
    const nodeBId = id(); const stateBId = id();
    document.nodes.push(
        { id: nodeAId, name: 'A', states: [{ id: stateAId, name: 'X', symbol: 'x', initialValue: 1, unit: '' }], sourceTerms: [] },
        { id: nodeBId, name: 'B', states: [{ id: stateBId, name: 'Y', symbol: 'y', initialValue: 0, unit: '' }], sourceTerms: [] }
    );
    document.edges.push({
        id: id(), name: 'Coupling', source: { nodeId: nodeAId, stateId: stateAId }, target: { nodeId: nodeBId, stateId: stateBId },
        directionality: 'directed',
        implementation: {
            kind: 'cpp', providerApiVersion: 1,
            source: '#include <konjugate/relationshipProvider.hpp>\n\nnamespace {\nclass Doubler final : public konjugate::sdk::v1::RelationshipProvider {\npublic:\n    konjugate::sdk::v1::RelationshipDescription describe() const override {\n        return {"d", "D", {konjugate::sdk::v1::ScalarPort{"input", "input", ""}}, konjugate::sdk::v1::ScalarPort{"output", "output", ""}};\n    }\n    void evaluate(const konjugate::sdk::v1::EvaluationContext& context, konjugate::sdk::v1::OutputCollector& output) override {\n        output.addGradient(2.0 * context.inputs.at("input"));\n    }\n};\n}\n\nstd::unique_ptr<konjugate::sdk::v1::RelationshipProvider> createRelationshipProvider() {\n    return std::make_unique<Doubler>();\n}\n',
            bindings: [{ key: 'input', kind: 'state', nodeId: nodeAId, stateId: stateAId }],
            output: { key: 'output', role: 'target', stateId: stateBId }
        },
        parameters: []
    });
    const { source } = generateFmiModel(document);
    assert.match(source, /namespace provider0 \{/);
    assert.match(source, /class Doubler final/);
    assert.match(source, /provider0Instance->evaluate\(/);
    balanced(source);
});

test('a Python provider blocks FMU export -- an FMU is a compiled binary, C++ only', () => {
    const document = baseDocument();
    const nodeId = id(); const stateId = id();
    document.nodes.push({
        id: nodeId, name: 'Controller', states: [{ id: stateId, name: 'X', symbol: 'x', initialValue: 0, unit: '' }],
        sourceTerms: [{
            id: id(), state: 'x', expression: '',
            implementation: { kind: 'python', providerApiVersion: 1, source: 'from konjugate import RelationshipProvider\n', bindings: [], output: { key: 'output', stateId } }
        }]
    });
    assert.throws(() => generateFmiModel(document), /"Controller"[\s\S]*Python[\s\S]*C\+\+/);
});

test('a Python node program blocks FMU export as a program in another language, never as one C++ lacks', () => {
    const document = baseDocument();
    const nodeId = id(); const stateId = id();
    document.nodes.push({
        id: nodeId, name: 'Controlled', states: [{ id: stateId, name: 'Level', symbol: 'level', initialValue: 0, unit: '' }],
        sourceTerms: [],
        implementation: {
            kind: 'python', providerApiVersion: 1,
            source: 'from konjugate import NodeProvider\n', bindings: [{ key: 'level', kind: 'state', stateId }], outputs: [{ key: 'rate', stateId }]
        }
    });
    assert.throws(() => generateFmiModel(document), (error) => error.key === 'fmiExport.pythonProgram' && /Controlled/.test(error.message) && /one compiled library/.test(error.message)
        && /Write it in C\+\+/.test(error.message) && error.values.targetType === 'node' && error.values.nodeId === nodeId);
});

test('a C++ node program in the older format is written into an FMU under Euler, node by node, as the engine runs it, and declines rollback', () => {
    const { source, supportsStateCapture, parameterVariables } = generateFmiModel(executionProjectDocument(olderNodeProgramDocument()));
    balanced(source);
    assert.equal(supportsStateCapture, false, 'Its own state is not one an FMU state carries.');
    // The node half of the SDK and its factory, one instance initialized as code export initializes a program.
    assert.match(source, /class NodeProvider \{/);
    assert.match(source, /std::unique_ptr<konjugate::sdk::v1::NodeProvider> createNodeProvider\(\);/);
    assert.match(source, /provider0Instance = provider0::createNodeProvider\(\);\n\s*provider0Instance->initialize\(\{\}\);/);
    // At every substep: evaluated with the substep's time and size, its rate added and the value it sets written before the states move.
    assert.match(source, /provider0Instance->evaluate\(\{stepTime, nodeTimeStep, konjugate::sdk::v1::InputView\(inputValues, inputKeys\)\}, nodeOutputs\);/);
    assert.match(source, /if \(nodeOutputReported0\) derivative\[0\] \+= nodeOutput0;/);
    assert.match(source, /if \(nodeOutputReported1\) state\[1\] = nodeOutput1;/);
    assert.match(source, /undeclared output key/);
    // Its outputs before the first step, after the Updates are settled, again whenever a host sets a value before it.
    assert.match(source, /settle\(\);\n\s*applyInitialNodeOutputs\(\);/);
    // At the run's start time, 0 unless a host gives another (startAt).
    assert.match(source, /provider0Instance->initialOutputs\(\{startTime_, 0\.0,/);
    // The live shared parameter it reads is an input of the FMU, read by the program from the member a host sets.
    const gain = parameterVariables.find((variable) => variable.name === 'gain');
    assert.equal(gain?.causality, 'input');
    assert.match(source, new RegExp(`const double inputValues\\[\\] = \\{ snapshot\\[0\\], state\\[0\\], parameterValue_${gain.valueReference} \\};`));
});

test('under a whole-model method an FMU refuses a C++ node program in the older format, saying how to convert it', () => {
    for (const method of ['rodas4', 'bdf']) {
        assert.throws(() => generateFmiModel(executionProjectDocument(olderNodeProgramDocument({ method }))), (error) => {
            assert.equal(error.key, 'fmiExport.olderNodeProgramUnder');
            // The node's id travels with the message, for the export dialog's Convert to version 2.
            assert.equal(error.values.nodeId, 2);
            assert.match(error.message, /Node "Controller" is a program in the older format, which an FMU cannot step under .*Convert it to the current format/);
            return true;
        }, method);
    }
});

test('a C++ export says a node program in the older format is not written yet, and how to export it, rather than that the engine lacks it', () => {
    assert.throws(() => generateStandaloneProgram(executionProjectDocument(olderNodeProgramDocument()), 'cpp'), (error) => {
        assert.equal(error.key, 'codeExport.noCppEquivalent');
        assert.equal(error.values.nodeId, 2);
        assert.match(error.message, /Node "Controller" is a C\+\+ program in the older format, which a C\+\+ export does not write yet/);
        assert.doesNotMatch(error.message, /no C\+\+ equivalent/);
        return true;
    });
});

test('a bidirectional edge negates the contribution on its other endpoint', () => {
    const document = baseDocument();
    const nodeAId = id(); const stateAId = id();
    const nodeBId = id(); const stateBId = id();
    document.nodes.push(
        { id: nodeAId, name: 'A', states: [{ id: stateAId, name: 'X', symbol: 'x', initialValue: 1, unit: '' }], sourceTerms: [] },
        { id: nodeBId, name: 'B', states: [{ id: stateBId, name: 'Y', symbol: 'y', initialValue: 0, unit: '' }], sourceTerms: [] }
    );
    document.edges.push({
        id: id(), name: 'Coupling', source: { nodeId: nodeAId, stateId: stateAId }, target: { nodeId: nodeBId, stateId: stateBId },
        directionality: 'bidirectional',
        equationModel: {
            latex: 'x', bindings: [{ kind: 'state', role: 'source', nodeId: nodeAId, stateId: stateAId, symbol: 'x' }],
            output: { role: 'target', stateId: stateBId }, mathJson: 'x'
        },
        parameters: []
    });
    const { source } = generateFmiModel(document);
    const negations = (source.match(/contributionValue = -contributionValue/g) ?? []).length;
    assert.equal(negations, 1);
});

test('a parameter that follows a stored schedule is computed inside the FMU, not exposed as a variable', () => {
    const document = {
        format: 'konjugate', version: 1, metadata: {}, runConfigurations: [{ id: 1, globalTimeStep: 0.1 }], edges: [],
        sharedParameters: [{ id: 500, name: 'Rate', symbol: 'rate', value: 9, mode: 'live', schedule: { interpolation: 'linear', samples: [[0, 0], [2, 4]] } }],
        nodes: [{
            id: 1, name: 'Tank', states: [{ id: 2, name: 'Level', symbol: 'level', initialValue: 0, unit: '' }],
            sourceTerms: [{ id: 3, state: 'level', expression: '', parameters: [{ id: 4, name: 'Rate', symbol: 'r', value: 0, mode: 'constant', sharedParameterId: 500 }],
                expressionModel: { latex: '', bindings: [{ kind: 'parameter', parameterId: 4, symbol: 'r' }], output: { stateId: 2 }, mathJson: 'r' } }]
        }]
    };
    const generated = generateFmiModel(document);
    assert.deepEqual(generated.parameterVariables, []);
    assert.match(generated.source, /double contributionValue = scheduleValue\(0, stepTime\);/);
    assert.match(generated.source, /inline double scheduleValue\(std::size_t index, double time\)/);
});

test('FMU export under Runge–Kutta 4 and Adaptive takes each global step inside doStep with code export\'s integrators, keeping their memory between steps', () => {
    const decay = (run, piecewise = false) => {
        const document = baseDocument();
        document.runConfigurations = [{ id: 900, globalTimeStep: 0.1, outputInterval: 0.1, ...run }];
        const nodeId = id(); const stateId = id();
        const mathJson = piecewise ? ['Which', ['Greater', 'y', '0.5'], ['Negate', 'y'], 'True', ['Multiply', '-2', 'y']] : ['Negate', 'y'];
        document.nodes.push({ id: nodeId, name: 'Decay', states: [{ id: stateId, name: 'Y', symbol: 'y', initialValue: 1, unit: '' }],
            sourceTerms: [{ id: id(), state: 'y', expression: '', expressionModel: { latex: '', bindings: [{ kind: 'state', nodeId, stateId, symbol: 'y' }],
                output: { stateId }, mathJson } }] });
        return generateFmiModel(document);
    };
    const rungeKutta4 = decay({ method: 'rungeKutta4', stepsPerGlobalStep: 4 });
    balanced(rungeKutta4.source);
    assert.match(rungeKutta4.source, /constexpr std::size_t stepsPerGlobalStep = 4;/);
    assert.match(rungeKutta4.source, /konjugate::integrators::rungeKutta4GlobalStep\(currentTime, globalTimeStep, stepsPerGlobalStep, globalState, integrated, evaluateStage\);/);
    assert.equal(rungeKutta4.supportsStateCapture, true, 'Under a whole-model method the FMU state carries the solver\'s memory, so rollback is offered.');
    for (const method of ['dormandPrince54', 'tsit5']) {
        const { source } = decay({ method, tolerance: { relative: 1e-8, absolute: 1e-10 } });
        balanced(source);
        assert.match(source, new RegExp(`konjugate::integrators::${method}GlobalStep\\(currentTime, endTime, globalState, integrated, errorGroups, tolerance,`));
        assert.match(source, /DormandPrince54Tolerance tolerance\{ [^,]+, \{ [^}]+ \} \};/);
        // The controller's memory, the stiffness test and the work done are the model's own, kept from one global step to the next.
        assert.match(source, /konjugate::integrators::DormandPrince54Controller controller_;/);
        assert.match(source, /fixedSteps, controller_, stiffness_, statistics_,/);
    }
    // A condition is located as the engine locates it, its latch kept between global steps; with the error control off, not located.
    const located = decay({ method: 'tsit5' }, true).source;
    assert.match(located, /konjugate::integrators::tsit5GlobalStepWithEvents\(/);
    assert.match(located, /latches_ = switching\.latches;/);
    assert.match(located, /if \(established_\) \{\n\s*switching\.latches = latches_;/);
    assert.match(decay({ method: 'rungeKutta4' }, true).source, /konjugate::integrators::rungeKutta4GlobalStepWithEvents\(/);
    assert.doesNotMatch(decay({ method: 'tsit5', stepsPerGlobalStep: 3 }, true).source, /konjugate::integrators::tsit5GlobalStepWithEvents\(/);
});

test('FMU export refuses a method this version does not know by name, as code export does', () => {
    const document = { format: 'konjugate', version: 1, runConfigurations: [{ id: 900, globalTimeStep: 0.1, outputInterval: 0.1, method: 'leapfrog9' }], activeRunConfigurationId: 900, nodes: [], edges: [] };
    assert.throws(() => generateFmiModel(document), (error) => error.key === 'codeExport.unknownMethod' && /leapfrog9/.test(error.message));
});

test('under Runge–Kutta 4 and Adaptive an FMU refuses a node program in the older format by name', () => {
    for (const method of ['rungeKutta4', 'tsit5']) {
        assert.throws(() => generateFmiModel(executionProjectDocument(olderNodeProgramDocument({ method }))), (error) => error.key === 'fmiExport.olderNodeProgramUnder', method);
    }
});

test('programs in the current format, a term\'s and a node\'s, are written under every whole-model method as code export writes them', async () => {
    const { fouled, latched, methods } = await import('./engine/fixtures/programModels.mjs');
    const under = (model, settings) => executionProjectDocument({ ...model, runConfigurations: [{ ...model.runConfigurations[0], ...settings }] });
    for (const settings of methods) {
        for (const [name, model] of [['thermostat (a node\'s program)', latched('cpp')], ['fouling (a two-way term\'s program)', fouled('cpp')]]) {
            const { source, supportsStateCapture } = generateFmiModel(under(model, settings));
            balanced(source);
            const label = `${name}, ${settings.method}`;
            // Advanced after every step the method accepts, through its events; evaluated at every stage with the method's rejection.
            assert.match(source, /const auto advancePrograms = \[&\]\(double time, double size, const std::vector<double>& reached\)/, label);
            if (settings.method === 'rungeKutta4') assert.match(source, /if \(programsAdvanceEachStep\) \{/, label);
            else assert.match(source, /ProgramStepEvents<std::remove_reference_t<decltype\(\w+\)>, decltype\(advancePrograms\)> programEvents\{/, label);
            if (settings.method !== 'rungeKutta4') assert.match(source, /GlobalStepWithEvents\([\s\S]*programEvents,/, label);
            // The run's start and each global step's end, as under Euler: the programs started, their clocks and Updates at the instant.
            assert.match(source, /void startPrograms\(\)/, label);
            assert.equal(supportsStateCapture, true, `${label}: rollback is offered, the programs' and the solver's memory in the FMU state.`);
        }
    }
    // BDF starts its table again after a clock changed a program's memory, kept across global steps in the model's member.
    const bdf = generateFmiModel(under(latched('cpp'), { method: 'bdf' })).source;
    assert.match(bdf, /bool programMemoryTicked_ = false;/);
    assert.match(bdf, /\|\| programMemoryTicked;\n\s*programMemoryTicked = false;/);
});

test('under a whole-model method an FMU never calls a program in the current format an older one, and refuses what code export refuses', async () => {
    const { latched, pid, pidCpp } = await import('./engine/fixtures/programModels.mjs');
    const under = (model, settings) => executionProjectDocument({ ...model, runConfigurations: [{ ...model.runConfigurations[0], ...settings }] });
    // A node program in the current format under Stiff is written, not refused as one in the older format.
    assert.doesNotThrow(() => generateFmiModel(under(latched('cpp'), { method: 'rodas4' })));
    // Its own jacobian() under Stiff or BDF, as in code export.
    const jacobian = pidCpp.replace(/void advance\(/, 'void jacobian(const k::Inputs&, k::Jacobian&) const override {}\n    void advance(');
    assert.throws(() => generateFmiModel(under(pid('cpp', jacobian), { method: 'bdf' })), (error) => error.key === 'codeExport.ownJacobian');
});

test('FMU export under Stiff takes each global step inside doStep with Rodas4 or BDF, keeping the solver\'s memory between steps', () => {
    for (const method of ['rodas4', 'bdf']) {
        const document = baseDocument();
        document.runConfigurations = [{ id: 900, globalTimeStep: 0.1, outputInterval: 0.1, method }];
        const nodeId = id(); const stateId = id();
        document.nodes.push({ id: nodeId, name: 'Decay', states: [{ id: stateId, name: 'Y', symbol: 'y', initialValue: 1, unit: '' }],
            sourceTerms: [{ id: id(), state: 'y', expression: '', expressionModel: { latex: '', bindings: [{ kind: 'state', nodeId, stateId, symbol: 'y' }],
                output: { stateId }, mathJson: ['Multiply', '-1000', 'y'] } }] });
        const { source, supportsStateCapture } = generateFmiModel(document);
        assert.match(source, method === 'bdf' ? /konjugate::integrators::bdfGlobalStep\(currentTime, endTime, globalState, system/ : /konjugate::integrators::rodas4GlobalStep\(currentTime, endTime, globalState, system/);
        assert.match(source, method === 'bdf' ? /konjugate::integrators::BdfHistory history_;/ : /konjugate::integrators::Rodas4Controller controller_;/);
        assert.match(source, /system\.exact = /, 'The exact Jacobian, as the engine works it out.');
        assert.equal(supportsStateCapture, true, 'The solver\'s memory is in the captured state, so rollback is offered.');
        // Written after the states and parameters, and read back in the same order.
        assert.match(source, method === 'bdf' ? /snapshot\.push_back\(static_cast<double>\(history_\.order\)\);/ : /snapshot\.push_back\(static_cast<double>\(controller_\.previousStep\)\);/);
        assert.match(source, method === 'bdf' ? /history_\.differences\.resize\(static_cast<std::size_t>\(snapshot\[cursor\+\+\]\)\);/ : /controller_\.previousStep = static_cast<double>\(snapshot\[cursor\+\+\]\);/);
    }
});

test('FMU export writes a Verlet node as code export does', async () => {
    const { verletDocument } = await import('./engine/fixtures/verletFixture.mjs');
    const document = { ...verletDocument(), runConfigurations: [{ id: 900, globalTimeStep: 0.1, outputInterval: 0.1 }], activeRunConfigurationId: 900 };
    const { source } = generateFmiModel(document);
    assert.match(source, /const double halfStep = 0\.5 \* nodeTimeStep;/);
    assert.match(source, /const double stepTime = startTime \+ halfStep;/);
});

test('two parameters with the same symbol are named by their relationships, so every FMI variable name is unique', () => {
    const document = baseDocument();
    const support = id(); const supportPosition = id(); const mass = id(); const position = id(); const velocity = id();
    document.nodes.push(
        { id: support, name: 'Support', states: [{ id: supportPosition, name: 'Position', symbol: 'x', initialValue: 0, unit: 'm' }], sourceTerms: [] },
        { id: mass, name: 'Mass', states: [{ id: position, name: 'Position', symbol: 'x', initialValue: 0.1, unit: 'm' }, { id: velocity, name: 'Velocity', symbol: 'v', initialValue: 0, unit: 'm/s' }], sourceTerms: [] }
    );
    const force = (name, coefficient, symbol, value) => {
        const coefficientId = id(); const massId = id();
        document.edges.push({
            id: id(), name, source: { nodeId: support, stateId: supportPosition }, target: { nodeId: mass, stateId: velocity }, directionality: 'directed',
            equationModel: {
                output: { role: 'target', stateId: velocity }, mathJson: ['Divide', ['Multiply', symbol, ['Add', 'xs', ['Negate', 'xt']]], 'm'],
                bindings: [
                    { kind: 'state', role: 'source', nodeId: support, stateId: supportPosition, symbol: 'xs' },
                    { kind: 'state', role: 'target', nodeId: mass, stateId: position, symbol: 'xt' },
                    { kind: 'parameter', parameterId: coefficientId, symbol }, { kind: 'parameter', parameterId: massId, symbol: 'm' }
                ]
            },
            parameters: [{ id: coefficientId, name: coefficient, symbol, value, mode: 'constant' }, { id: massId, name: 'Mass', symbol: 'mass', value: 1, mode: 'constant' }]
        });
    };
    force('Spring force', 'Stiffness', 'stiffness', 4);
    force('Damper force', 'Damping', 'damping', 0.4);
    // The two edges' "m" binding symbols resolve to two different parameters whose own symbol is "mass".
    document.edges.forEach((edge) => { edge.equationModel.bindings[3].symbol = 'm'; });
    const { parameterVariables } = generateFmiModel(document);
    assert.deepEqual(parameterVariables.map((variable) => variable.name).sort(), ['Damper force.mass', 'Spring force.mass', 'damping', 'stiffness']);
});
