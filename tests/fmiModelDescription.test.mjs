/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import test from 'node:test';
import { chosenFmuInterface, fmuInterfaces, interfaceModelIdentifier, parseModelDescription, parseOutputStartValues, FmiModelDescriptionError } from '../src/fmiModelDescription.mjs';

function fmi2Xml({ coSimulation = true, variables = '', fmiVersion = '2.0', guid = 'guid-1' } = {}) {
    return `<?xml version="1.0" encoding="UTF-8"?>
<fmiModelDescription fmiVersion="${fmiVersion}" modelName="TestModel" guid="${guid}" generationTool="Test">
    ${coSimulation ? `<CoSimulation modelIdentifier="testModel" canHandleVariableCommunicationStepSize="true" canGetAndSetFMUstate="true" canSerializeFMUstate="true"/>` : ''}
    <ModelVariables>
        ${variables}
    </ModelVariables>
</fmiModelDescription>`;
}

test('parses a well-formed FMI 2.0 Co-Simulation modelDescription', () => {
    const xml = fmi2Xml({
        variables: `
            <ScalarVariable name="x" valueReference="0" causality="output" variability="continuous" initial="exact">
                <Real start="0"/>
            </ScalarVariable>
            <ScalarVariable name="k" valueReference="1" causality="input" variability="continuous">
                <Real start="0.5"/>
            </ScalarVariable>
            <ScalarVariable name="c" valueReference="2" causality="parameter" variability="tunable">
                <Real start="1.5"/>
            </ScalarVariable>
        `
    });
    const description = parseModelDescription(xml);
    assert.equal(description.fmiVersion, '2.0');
    assert.equal(description.guid, 'guid-1');
    assert.equal(description.modelIdentifier, 'testModel');
    assert.equal(description.canGetAndSetFMUState, true);
    assert.equal(description.variables.length, 3);
    assert.deepEqual(description.variables[0], { name: 'x', valueReference: 0, causality: 'output', type: 'Real', variability: 'continuous', start: 0 });
    assert.equal(description.variables[1].causality, 'input');
    assert.equal(description.variables[2].causality, 'parameter');
    assert.equal(description.variables[2].start, 1.5);
});

test('a single ScalarVariable is still returned as an array entry, not collapsed', () => {
    const xml = fmi2Xml({ variables: `<ScalarVariable name="x" valueReference="0" causality="output"><Real start="0"/></ScalarVariable>` });
    const description = parseModelDescription(xml);
    assert.equal(description.variables.length, 1);
});

test('rejects an FMU with neither a CoSimulation nor a ModelExchange element', () => {
    const xml = fmi2Xml({ coSimulation: false });
    assert.throws(() => parseModelDescription(xml), FmiModelDescriptionError);
    assert.throws(() => parseModelDescription(xml), /neither Co-Simulation nor Model Exchange/);
});

test('skips variables whose causality is not input/output/parameter, even non-Real ones', () => {
    const xml = fmi2Xml({
        variables: `
            <ScalarVariable name="t" valueReference="0" causality="independent"><Real start="0"/></ScalarVariable>
            <ScalarVariable name="internalFlag" valueReference="1" causality="local"><Boolean start="true"/></ScalarVariable>
            <ScalarVariable name="x" valueReference="2" causality="output"><Real start="0"/></ScalarVariable>
        `
    });
    const description = parseModelDescription(xml);
    assert.equal(description.variables.length, 1);
    assert.equal(description.variables[0].name, 'x');
});

test('Integer, Boolean and Enumeration variables are ports with their type; a String is listed as not exposed', () => {
    const xml = fmi2Xml({
        variables: `
            <ScalarVariable name="mode" valueReference="0" causality="input"><Integer start="2"/></ScalarVariable>
            <ScalarVariable name="on" valueReference="1" causality="output" variability="discrete"><Boolean/></ScalarVariable>
            <ScalarVariable name="option" valueReference="2" causality="parameter" variability="fixed"><Enumeration declaredType="Option" start="1"/></ScalarVariable>
            <ScalarVariable name="label" valueReference="3" causality="input"><String start="x"/></ScalarVariable>
        `
    });
    const description = parseModelDescription(xml);
    assert.deepEqual(description.variables.map(({ name, type, start }) => ({ name, type, start })), [
        { name: 'mode', type: 'Integer', start: 2 }, { name: 'on', type: 'Boolean', start: undefined }, { name: 'option', type: 'Enumeration', start: 1 }
    ]);
    assert.deepEqual(description.notExposed, [{ name: 'label', causality: 'input', type: 'String' }]);
});

test('an FMU offering only Model Exchange is read, its interface and identifier from <ModelExchange> (docs/proposals/modelExchange.md)', () => {
    const xml = fmi2Xml({ coSimulation: false }).replace('<ModelVariables>', '<ModelExchange modelIdentifier="m" completedIntegratorStepNotNeeded="true"/><ModelVariables>');
    const description = parseModelDescription(xml);
    assert.equal(description.coSimulation, undefined);
    assert.equal(description.modelIdentifier, 'm');
    assert.equal(description.modelExchange.modelIdentifier, 'm');
    assert.equal(description.modelExchange.needsCompletedIntegratorStep, false);
    assert.deepEqual(fmuInterfaces(description), ['modelExchange']);
    assert.equal(chosenFmuInterface(description, null), 'modelExchange');
});

test('Model Exchange: continuous states from <Derivatives>, their derivatives, the outputs\' dependencies and the event indicators, in FMI 2.0 and 3.0', () => {
    const fmi2 = `<?xml version="1.0"?><fmiModelDescription fmiVersion="2.0" modelName="Lag" guid="{g}" numberOfEventIndicators="0">
        <CoSimulation modelIdentifier="lagCs"/><ModelExchange modelIdentifier="lagMe"/>
        <ModelVariables>
            <ScalarVariable name="u" valueReference="0" causality="input"><Real start="0"/></ScalarVariable>
            <ScalarVariable name="x" valueReference="1" causality="output" initial="exact"><Real start="1" unit="m"/></ScalarVariable>
            <ScalarVariable name="der(x)" valueReference="2"><Real derivative="2"/></ScalarVariable>
            <ScalarVariable name="y" valueReference="3" causality="output"><Real/></ScalarVariable>
        </ModelVariables>
        <ModelStructure><Outputs><Unknown index="2"/><Unknown index="4" dependencies="1 2"/></Outputs><Derivatives><Unknown index="3" dependencies="1 2"/></Derivatives><InitialUnknowns/></ModelStructure>
    </fmiModelDescription>`;
    const description = parseModelDescription(fmi2);
    assert.equal(description.modelIdentifier, 'lagCs');
    assert.equal(interfaceModelIdentifier(description, 'modelExchange'), 'lagMe');
    assert.deepEqual(fmuInterfaces(description), ['coSimulation', 'modelExchange']);
    assert.equal(chosenFmuInterface(description, null), 'coSimulation');
    const [state] = description.modelExchange.continuousStates;
    assert.deepEqual([state.name, state.valueReference, state.derivativeName, state.derivativeValueReference, state.start], ['x', 1, 'der(x)', 2, 1]);
    assert.deepEqual(description.modelExchange.outputDependencies.y, ['u', 'x']);
    assert.equal(description.modelExchange.numberOfEventIndicators, 0);
    const fmi3 = `<?xml version="1.0"?><fmiModelDescription fmiVersion="3.0" modelName="D" instantiationToken="{t}">
        <ModelExchange modelIdentifier="d" needsCompletedIntegratorStep="false"/>
        <ModelVariables>
            <Float64 name="x" valueReference="1" causality="output" start="1"/>
            <Float64 name="der(x)" valueReference="2" derivative="1"/>
            <Float64 name="k" valueReference="3" causality="parameter" variability="fixed" start="1"/>
        </ModelVariables>
        <ModelStructure><Output valueReference="1"/><ContinuousStateDerivative valueReference="2"/><EventIndicator valueReference="1"/></ModelStructure>
    </fmiModelDescription>`;
    const three = parseModelDescription(fmi3);
    assert.deepEqual(fmuInterfaces(three), ['modelExchange']);
    assert.deepEqual(three.modelExchange.continuousStates.map((entry) => [entry.name, entry.derivativeValueReference]), [['x', 2]]);
    assert.equal(three.modelExchange.numberOfEventIndicators, 1);
    assert.equal(three.modelExchange.needsCompletedIntegratorStep, false);
});

test('rejects malformed XML with a clear error, not a garbled parse', () => {
    assert.throws(() => parseModelDescription('<fmiModelDescription><CoSimulation></fmiModelDescription>'), FmiModelDescriptionError);
});

test('rejects an FMU missing a guid', () => {
    const xml = fmi2Xml({ guid: '' });
    assert.throws(() => parseModelDescription(xml), /guid/);
});

test('a "3.x" fmiVersion dispatches to the FMI3 parser, not the FMI2 one', () => {
    const xml = fmi2Xml({ fmiVersion: '3.0' });
    // fmi2Xml's shape (guid attribute, <ScalarVariable><Real/></ScalarVariable>) is FMI2-only --
    // the point here is just that a "3.x" version string dispatches to the FMI3 parser rather
    // than being misread as FMI2, so it should fail on the FMI3-specific instantiationToken check.
    assert.throws(() => parseModelDescription(xml), /instantiationToken/);
});

test('rejects an unsupported/missing fmiVersion', () => {
    const xml = fmi2Xml({ fmiVersion: '1.0' });
    assert.throws(() => parseModelDescription(xml), /Unsupported fmiVersion/);
});

function fmi3Xml({ coSimulation = true, variables = '', instantiationToken = 'token-1' } = {}) {
    return `<?xml version="1.0" encoding="UTF-8"?>
<fmiModelDescription fmiVersion="3.0" modelName="TestModel3" instantiationToken="${instantiationToken}">
    ${coSimulation ? `<CoSimulation modelIdentifier="testModel3" canHandleVariableCommunicationStepSize="true" canGetAndSetFMUState="true" canSerializeFMUState="true"/>` : ''}
    <ModelVariables>
        ${variables}
    </ModelVariables>
</fmiModelDescription>`;
}

test('parses a well-formed FMI 3.0 Co-Simulation modelDescription', () => {
    const xml = fmi3Xml({
        variables: `
            <Float64 name="x" valueReference="0" causality="output" variability="continuous" start="0"/>
            <Float64 name="k" valueReference="1" causality="input" variability="continuous" start="0.5"/>
            <Float64 name="c" valueReference="2" causality="parameter" variability="tunable" start="1.5"/>
        `
    });
    const description = parseModelDescription(xml);
    assert.equal(description.fmiVersion, '3.0');
    assert.equal(description.guid, 'token-1');
    assert.equal(description.modelIdentifier, 'testModel3');
    assert.equal(description.canGetAndSetFMUState, true);
    assert.equal(description.variables.length, 3);
    assert.deepEqual(description.variables[0], { name: 'x', valueReference: 0, causality: 'output', type: 'Float64', variability: 'continuous', start: 0 });
});

test('a single FMI3 Float64 variable is still returned as an array entry, not collapsed', () => {
    const xml = fmi3Xml({ variables: `<Float64 name="x" valueReference="0" causality="output" start="0"/>` });
    assert.equal(parseModelDescription(xml).variables.length, 1);
});

test('FMI3: rejects an FMU with no CoSimulation element', () => {
    const xml = fmi3Xml({ coSimulation: false });
    assert.throws(() => parseModelDescription(xml), /Co-Simulation/);
});

test('FMI3: skips variables whose causality is not input/output/parameter, even non-Float64 ones', () => {
    const xml = fmi3Xml({
        variables: `
            <Float64 name="t" valueReference="0" causality="independent"/>
            <Boolean name="internalFlag" valueReference="1" causality="local"/>
            <Float64 name="x" valueReference="2" causality="output"/>
        `
    });
    const description = parseModelDescription(xml);
    assert.equal(description.variables.length, 1);
    assert.equal(description.variables[0].name, 'x');
});

test('FMI3: integer, Float32 and Boolean variables are ports with their type, discrete unless they say otherwise', () => {
    const xml = fmi3Xml({ variables: `<Int32 name="mode" valueReference="0" causality="input"/><Float32 name="f" valueReference="1" causality="output"/><Boolean name="b" valueReference="2" causality="output"/>` });
    assert.deepEqual(parseModelDescription(xml).variables.map(({ name, type, variability }) => ({ name, type, variability })), [
        { name: 'f', type: 'Float32', variability: 'continuous' }, { name: 'mode', type: 'Int32', variability: 'discrete' }, { name: 'b', type: 'Boolean', variability: 'discrete' }
    ]);
});

test('FMI3: an array, a String, a Binary or a Clock is not a port, and is listed as not exposed', () => {
    const xml = fmi3Xml({ variables: `
        <Float64 name="vector" valueReference="0" causality="input"><Dimension start="3"/></Float64>
        <String name="label" valueReference="1" causality="input"/>
        <Binary name="blob" valueReference="2" causality="output"/>
        <Float64 name="x" valueReference="3" causality="output"/>` });
    const description = parseModelDescription(xml);
    assert.deepEqual(description.variables.map((variable) => variable.name), ['x']);
    assert.deepEqual(description.notExposed, [
        { name: 'vector', causality: 'input', type: 'Float64 array' }, { name: 'label', causality: 'input', type: 'String' }, { name: 'blob', causality: 'output', type: 'Binary' }
    ]);
});

test('FMI3: rejects an FMU missing an instantiationToken', () => {
    const xml = fmi3Xml({ instantiationToken: '' });
    assert.throws(() => parseModelDescription(xml), /instantiationToken/);
});

// An FMU's start values are what an input or parameter left unbound keeps (docs/proposals/fmuImportWorkflow.md, stage 2).
test('start values are numbers: a Boolean\'s true or false as 1 or 0, and none where the text is not one number', () => {
    const fmi2 = parseModelDescription(`<?xml version="1.0"?>
<fmiModelDescription fmiVersion="2.0" modelName="M" guid="g"><CoSimulation modelIdentifier="m"/><ModelVariables>
    <ScalarVariable name="on" valueReference="1" causality="input"><Boolean start="true"/></ScalarVariable>
    <ScalarVariable name="off" valueReference="2" causality="input"><Boolean start="0"/></ScalarVariable>
    <ScalarVariable name="gain" valueReference="3" causality="parameter" variability="tunable"><Real start="-2.5e-3"/></ScalarVariable>
    <ScalarVariable name="count" valueReference="4" causality="input"><Integer start="7"/></ScalarVariable>
    <ScalarVariable name="free" valueReference="5" causality="input"><Real/></ScalarVariable>
</ModelVariables></fmiModelDescription>`);
    assert.deepEqual(fmi2.variables.map((variable) => [variable.name, variable.start]), [['on', 1], ['off', 0], ['gain', -0.0025], ['count', 7], ['free', undefined]]);
    const fmi3 = parseModelDescription(`<?xml version="1.0"?>
<fmiModelDescription fmiVersion="3.0" modelName="M" instantiationToken="g"><CoSimulation modelIdentifier="m"/><ModelVariables>
    <Boolean name="flag" valueReference="1" causality="input" start="false"/>
    <Float64 name="x" valueReference="2" causality="parameter" variability="fixed" start="1"/>
    <Float64 name="bad" valueReference="3" causality="input" start="1.5abc"/>
</ModelVariables></fmiModelDescription>`);
    // FMI 3.0 variables come grouped by their element's type.
    assert.deepEqual(Object.fromEntries(fmi3.variables.map((variable) => [variable.name, variable.start])), { flag: 0, x: 1, bad: undefined });
});

test('UnitDefinitions without BaseUnit omit baseUnit; explicit empty BaseUnit stays dimensionless', () => {
    const parsed = parseModelDescription(`<?xml version="1.0"?>
<fmiModelDescription fmiVersion="2.0" modelName="Units" guid="{1}">
  <CoSimulation modelIdentifier="Units"/>
  <UnitDefinitions>
    <Unit name="mystery"/>
    <Unit name="ratio"><BaseUnit/></Unit>
    <Unit name="mm"><BaseUnit m="1" factor="0.001"/></Unit>
  </UnitDefinitions>
  <ModelVariables>
    <ScalarVariable name="x" valueReference="1" causality="output"><Real/></ScalarVariable>
  </ModelVariables>
</fmiModelDescription>`);
    const mystery = parsed.units.find((unit) => unit.name === 'mystery');
    const ratio = parsed.units.find((unit) => unit.name === 'ratio');
    const mm = parsed.units.find((unit) => unit.name === 'mm');
    assert.equal('baseUnit' in mystery, false, 'Unit without BaseUnit must not get an empty baseUnit object');
    assert.deepEqual(ratio.baseUnit, {}, 'Explicit empty BaseUnit stays dimensionless {}');
    assert.deepEqual(mm.baseUnit, { m: 1, factor: 0.001 });
});

test('FMI 2.0 and 3.0 Enumeration type definitions are parsed with items and attached to variables', () => {
    const fmi2 = parseModelDescription(`<?xml version="1.0" encoding="UTF-8"?>
<fmiModelDescription fmiVersion="2.0" modelName="Enum2" guid="g2">
  <TypeDefinitions>
    <SimpleType name="ModeType">
      <Enumeration>
        <Item name="Idle" value="0"/>
        <Item name="Active" value="2"/>
      </Enumeration>
    </SimpleType>
  </TypeDefinitions>
  <CoSimulation modelIdentifier="enum2"/>
  <ModelVariables>
    <ScalarVariable name="mode" valueReference="0" causality="input" variability="discrete">
      <Enumeration declaredType="ModeType" start="2"/>
    </ScalarVariable>
  </ModelVariables>
</fmiModelDescription>`);
    assert.deepEqual(fmi2.enumerations, [{ name: 'ModeType', items: [{ name: 'Idle', value: '0' }, { name: 'Active', value: '2' }] }]);
    assert.equal(fmi2.variables[0].enumeration, 'ModeType');

    const fmi3 = parseModelDescription(`<?xml version="1.0" encoding="UTF-8"?>
<fmiModelDescription fmiVersion="3.0" modelName="Enum3" instantiationToken="t3">
  <TypeDefinitions>
    <EnumerationType name="StateKind">
      <Item name="Big" value="9007199254740993"/>
    </EnumerationType>
  </TypeDefinitions>
  <CoSimulation modelIdentifier="enum3"/>
  <ModelVariables>
    <Enumeration name="state" valueReference="1" causality="output" declaredType="StateKind" start="0"/>
  </ModelVariables>
</fmiModelDescription>`);
    assert.deepEqual(fmi3.enumerations, [{ name: 'StateKind', items: [{ name: 'Big', value: '9007199254740993' }] }]);
    assert.equal(fmi3.variables[0].enumeration, 'StateKind');
});

test('parseOutputStartValues extracts output start values from Model Exchange only FMUs', () => {
    const me2 = `<?xml version="1.0" encoding="UTF-8"?>
<fmiModelDescription fmiVersion="2.0" modelName="MeOnly" guid="gm2">
  <ModelExchange modelIdentifier="meOnly"/>
  <ModelVariables>
    <ScalarVariable name="u" valueReference="0" causality="input"><Real start="5"/></ScalarVariable>
    <ScalarVariable name="y" valueReference="1" causality="output"><Real start="7.5"/></ScalarVariable>
    <ScalarVariable name="flag" valueReference="2" causality="output"><Boolean start="true"/></ScalarVariable>
  </ModelVariables>
</fmiModelDescription>`;
    assert.deepEqual(parseOutputStartValues(me2), { y: 7.5, flag: 1 });
    const me3 = `<?xml version="1.0" encoding="UTF-8"?>
<fmiModelDescription fmiVersion="3.0" modelName="MeOnly3" instantiationToken="tm3">
  <ModelExchange modelIdentifier="meOnly3"/>
  <ModelVariables>
    <Float64 name="y" valueReference="1" causality="output" start="3.25"/>
  </ModelVariables>
</fmiModelDescription>`;
    assert.deepEqual(parseOutputStartValues(me3), { y: 3.25 });
});

test('a value reference beyond 32 bits (fmi2ValueReference / fmi3ValueReference) is refused, in FMI 2.0 and 3.0', () => {
    const two = fmi2Xml({ variables: '<ScalarVariable name="y" valueReference="4294967296" causality="output"><Real/></ScalarVariable>' });
    assert.throws(() => parseModelDescription(two), (error) => error instanceof FmiModelDescriptionError && error.key === 'fmiModelDescription.invalidValueReference');
    const three = fmi3Xml({ variables: '<Float64 name="y" valueReference="4294967296" causality="output"/>' });
    assert.throws(() => parseModelDescription(three), (error) => error instanceof FmiModelDescriptionError && error.key === 'fmiModelDescription.invalidValueReference');
    const largest = fmi2Xml({ variables: '<ScalarVariable name="y" valueReference="4294967295" causality="output"><Real/></ScalarVariable>' });
    assert.equal(parseModelDescription(largest).variables[0].valueReference, 4294967295);
});
